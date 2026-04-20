package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"win369/server/internal/agentline"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// RevocationQuerier is the tiny slice of sqlcgen.Queries the Require* guards
// need to perform live "is this principal still enabled?" checks. Declaring an
// interface (rather than importing app.Queries directly) keeps this package
// free of the import cycle app → auth, and makes the middleware trivially
// mockable in unit tests.
type RevocationQuerier interface {
	GetAdminUserByID(ctx context.Context, id uuid.UUID) (sqlcgen.AdminUser, error)
	GetUserByID(ctx context.Context, id uuid.UUID) (sqlcgen.User, error)
	GetAgentLineByID(ctx context.Context, id uuid.UUID) (sqlcgen.AgentLine, error)
}

// revocationQ is the process-wide querier used by RequireAdmin / RequireUserBound
// to perform DB-side enabled checks. main.go wires it via SetRevocationQuerier
// after app.Init runs. It's left nil in tests that don't exercise revocation;
// when nil the guards fall back to token-only validation (the pre-fix
// behaviour) to avoid breaking unrelated tests.
var revocationQ RevocationQuerier

// SetRevocationQuerier installs the DB accessor used by the Require* guards
// for live enabled checks. Call exactly once at startup, after app.Init.
func SetRevocationQuerier(q RevocationQuerier) {
	revocationQ = q
}

// --- Identities in context --------------------------------------------------

// AdminIdentity is what downstream handlers get when the request carries a
// valid admin JWT. Username is filled in by handlers that care (the middleware
// itself leaves it empty — decoding a token doesn't hit the DB).
type AdminIdentity struct {
	ID          uuid.UUID
	Username    string
	Scope       string // "platform" | "agent_line"
	AgentLineID *uuid.UUID
}

// UserIdentity is what downstream handlers get when the request carries a
// valid user JWT. AgentLineID is nil when the user hasn't been bound yet.
type UserIdentity struct {
	ID          uuid.UUID
	LineUserID  string
	AgentLineID *uuid.UUID
}

type ctxKey int

const (
	ctxKeyAdmin ctxKey = iota
	ctxKeyUser
	ctxKeyClaims // legacy
)

// WithAdmin attaches an admin identity to a context.
func WithAdmin(ctx context.Context, a *AdminIdentity) context.Context {
	return context.WithValue(ctx, ctxKeyAdmin, a)
}

// AdminFromContext returns the admin identity if present.
func AdminFromContext(ctx context.Context) (*AdminIdentity, bool) {
	v, ok := ctx.Value(ctxKeyAdmin).(*AdminIdentity)
	return v, ok && v != nil
}

// WithUser attaches a user identity to a context.
func WithUser(ctx context.Context, u *UserIdentity) context.Context {
	return context.WithValue(ctx, ctxKeyUser, u)
}

// UserFromContext returns the user identity if present.
func UserFromContext(ctx context.Context) (*UserIdentity, bool) {
	v, ok := ctx.Value(ctxKeyUser).(*UserIdentity)
	return v, ok && v != nil
}

// WithClaims / ClaimsFromContext are legacy helpers retained so existing
// callers compile; new code should use AdminFromContext / UserFromContext.
func WithClaims(ctx context.Context, c *Claims) context.Context {
	return context.WithValue(ctx, ctxKeyClaims, c)
}

// ClaimsFromContext returns the legacy Claims attached to the context.
func ClaimsFromContext(ctx context.Context) (*Claims, bool) {
	v, ok := ctx.Value(ctxKeyClaims).(*Claims)
	return v, ok && v != nil
}

// --- Authenticator ----------------------------------------------------------

// Authenticator parses the session token if present and attaches either an
// AdminIdentity or a UserIdentity to the request context. It never rejects
// anonymous requests — downstream guards enforce that.
//
// Token lookup order: HttpOnly session cookie first, then Authorization:
// Bearer. The cookie is preferred so that a browser that has already been
// upgraded to the cookie flow doesn't keep exposing the token via JS; the
// bearer fallback remains so pre-migration clients (old localStorage users,
// curl, server-to-server callers) keep working without a flag day.
func Authenticator(jwtm *JWTManager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token := sessionCookieToken(r)
			if token == "" {
				token = bearerToken(r)
			}
			if token == "" {
				next.ServeHTTP(w, r)
				return
			}
			ctx := r.Context()

			// Try admin first; if kind mismatch, fall through to user.
			if ac, err := jwtm.ParseAdmin(token); err == nil {
				id, perr := uuid.Parse(ac.Subject)
				if perr != nil {
					httpx.Error(w, r, httpx.ErrUnauthorized("invalid token subject"))
					return
				}
				ident := &AdminIdentity{
					ID:          id,
					Scope:       ac.Scope,
					AgentLineID: ac.AgentLineID,
				}
				next.ServeHTTP(w, r.WithContext(WithAdmin(ctx, ident)))
				return
			} else if !errors.Is(err, ErrWrongTokenKind) {
				// signature/expiry/etc — don't silently eat it
				httpx.Error(w, r, httpx.ErrUnauthorized("invalid token"))
				return
			}

			if uc, err := jwtm.ParseUser(token); err == nil {
				id, perr := uuid.Parse(uc.Subject)
				if perr != nil {
					httpx.Error(w, r, httpx.ErrUnauthorized("invalid token subject"))
					return
				}
				ident := &UserIdentity{
					ID:          id,
					LineUserID:  uc.LineUserID,
					AgentLineID: uc.AgentLineID,
				}
				next.ServeHTTP(w, r.WithContext(WithUser(ctx, ident)))
				return
			} else if errors.Is(err, ErrWrongTokenKind) {
				httpx.Error(w, r, httpx.ErrUnauthorized("unknown token kind"))
				return
			} else {
				httpx.Error(w, r, httpx.ErrUnauthorized("invalid token"))
				return
			}
		})
	}
}

func bearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if h == "" {
		return ""
	}
	parts := strings.SplitN(h, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}

// --- Guards -----------------------------------------------------------------

// RequireAdmin enforces that the request carries an admin JWT matching the
// given scope. For agent_line scope it ALSO enforces that the subdomain
// middleware resolved an AgentLine whose ID matches the JWT's agent_line_id
// (defence in depth against token reuse across tenants).
//
// Passing scope == "" means "any admin scope" — the guard accepts both
// platform and agent_line admins, and runs the subdomain + revocation checks
// that match the token's own scope. Used by shared endpoints like
// /admin/auth/me where the caller could be either flavour of admin.
//
// In addition to JWT signature/scope validation, this middleware performs a
// live DB check that the admin account (and, for agent_line scope, the owning
// agent line) is still `enabled = true`. This guards against the window
// between token issuance and the natural TTL (up to 24h) during which a
// disabled admin could otherwise keep using their token. One SELECT per
// request is acceptable at our expected traffic; caching is explicitly out of
// scope to keep revocation instant.
func RequireAdmin(scope string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			admin, ok := AdminFromContext(ctx)
			if !ok {
				httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
				return
			}
			if scope != "" && admin.Scope != scope {
				httpx.Error(w, r, httpx.ErrForbidden("insufficient scope"))
				return
			}

			// Subdomain / tenant checks follow the TOKEN's scope, not the
			// required scope — when scope == "" we still need to enforce that
			// e.g. an agent_line admin's token is being used on its own
			// subdomain.
			switch admin.Scope {
			case string(agentline.ScopePlatform):
				// Require the request to have landed on the platform subdomain.
				if agentline.ScopeFromContext(ctx) != agentline.ScopePlatform {
					httpx.Error(w, r, httpx.ErrForbidden("wrong subdomain for this endpoint"))
					return
				}
			case string(agentline.ScopeAgentLine):
				al, ok := agentline.FromContext(ctx)
				if !ok || al == nil {
					httpx.Error(w, r, httpx.ErrForbidden("agent line context required"))
					return
				}
				if admin.AgentLineID == nil || *admin.AgentLineID != al.ID {
					httpx.Error(w, r, httpx.ErrForbidden("agent line mismatch"))
					return
				}
			default:
				httpx.Error(w, r, httpx.ErrForbidden("unknown admin scope"))
				return
			}

			// Live revocation check: confirm the admin row is still enabled.
			// An agent_line admin is ALSO revoked transitively if the owning
			// agent line is disabled — the same disabled flag that gates the
			// user launch path should gate its admin console.
			if revocationQ != nil {
				row, err := revocationQ.GetAdminUserByID(ctx, admin.ID)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						httpx.Error(w, r, httpx.ErrUnauthorized("admin account not found"))
						return
					}
					slog.ErrorContext(ctx, "admin enabled check failed", slog.Any("err", err))
					httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
					return
				}
				if !row.Enabled {
					httpx.Error(w, r, httpx.ErrUnauthorized("admin account disabled"))
					return
				}
				if admin.Scope == string(agentline.ScopeAgentLine) && admin.AgentLineID != nil {
					al, err := revocationQ.GetAgentLineByID(ctx, *admin.AgentLineID)
					if err != nil {
						if errors.Is(err, pgx.ErrNoRows) {
							httpx.Error(w, r, httpx.ErrUnauthorized("agent line not found"))
							return
						}
						slog.ErrorContext(ctx, "agent line enabled check failed", slog.Any("err", err))
						httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
						return
					}
					if !al.Enabled {
						httpx.Error(w, r, httpx.ErrUnauthorized("agent line disabled"))
						return
					}
				}
			}

			next.ServeHTTP(w, r)
		})
	}
}

// RequireUser enforces that the request carries a valid user JWT (bound or
// unbound).
func RequireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := UserFromContext(r.Context()); !ok {
			httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireUserBound enforces that the request carries a user JWT AND that the
// user is bound to an agent line (AgentLineID != nil).
//
// Also performs live-revocation checks against the DB so that disabling a
// user — or the user's agent line — takes effect immediately instead of
// waiting out the JWT TTL (up to 24h). Two short SELECTs per request are an
// acceptable cost for instant revocation on sensitive hot paths like service
// launches; caching is deliberately avoided for simplicity.
func RequireUserBound(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		u, ok := UserFromContext(ctx)
		if !ok {
			httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
			return
		}
		if u.AgentLineID == nil {
			httpx.Error(w, r, httpx.ErrForbidden("user not bound to an agent line"))
			return
		}

		if revocationQ != nil {
			dbUser, err := revocationQ.GetUserByID(ctx, u.ID)
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					httpx.Error(w, r, httpx.ErrUnauthorized("user not found"))
					return
				}
				slog.ErrorContext(ctx, "user enabled check failed", slog.Any("err", err))
				httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
				return
			}
			if !dbUser.Enabled {
				httpx.Error(w, r, httpx.ErrUnauthorized("user disabled"))
				return
			}

			al, err := revocationQ.GetAgentLineByID(ctx, *u.AgentLineID)
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					httpx.Error(w, r, httpx.ErrUnauthorized("agent line not found"))
					return
				}
				slog.ErrorContext(ctx, "agent line enabled check failed", slog.Any("err", err))
				httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
				return
			}
			if !al.Enabled {
				httpx.Error(w, r, httpx.ErrUnauthorized("agent line disabled"))
				return
			}
		}

		next.ServeHTTP(w, r)
	})
}
