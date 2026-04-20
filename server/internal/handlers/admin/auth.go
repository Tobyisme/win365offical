package admin

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"win369/server/internal/agentline"
	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// clientIPString returns the best-guess client IP as a plain string suitable
// for the admin_refresh_tokens.ip TEXT column (distinct from audit_write.go's
// clientIP which returns *netip.Addr for the audit INET column). Reads the
// first X-Forwarded-For entry if present, otherwise r.RemoteAddr with the
// port stripped.
func clientIPString(r *http.Request) string {
	if r == nil {
		return ""
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		first := strings.TrimSpace(strings.SplitN(xff, ",", 2)[0])
		if first != "" {
			return first
		}
	}
	if r.RemoteAddr == "" {
		return ""
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// validate is a package-local validator instance. Shared, goroutine-safe.
var validate = validator.New(validator.WithRequiredStructEnabled())

// adminLoginRequest is the payload accepted by POST /api/v1/admin/auth/login.
type adminLoginRequest struct {
	Username string `json:"username" validate:"required,min=1,max=64"`
	Password string `json:"password" validate:"required,min=1,max=200"`
}

// adminLoginResponse is the JSON shape returned on a successful login.
type adminLoginResponse struct {
	Token string         `json:"token"`
	Admin adminLoginUser `json:"admin"`
}

type adminLoginUser struct {
	ID          string     `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	Scope       string     `json:"scope"`
	AgentLineID *uuid.UUID `json:"agent_line_id"`
}

// Login authenticates an admin via username + password and returns a JWT.
//
// Security:
//   - Unknown username, wrong password, and disabled account all return an
//     identical 401 UNAUTHORIZED so callers cannot enumerate accounts.
//   - For agent_line-scope admins, the request MUST have landed on that
//     agent's subdomain (enforced by the subdomain middleware). This stops
//     A001's admin from logging in on A002's subdomain.
//   - Platform-scope admins MUST land on the platform subdomain (or, in dev,
//     the bare base domain i.e. no agent_line context).
func Login(w http.ResponseWriter, r *http.Request) {
	var req adminLoginRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("invalid json body"))
		return
	}
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	if err := validate.Struct(&req); err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("invalid input", err.Error()))
		return
	}

	ctx := r.Context()

	user, err := app.Queries.GetAdminUserByUsername(ctx, req.Username)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, httpx.ErrUnauthorized("invalid credentials"))
			return
		}
		slog.ErrorContext(ctx, "admin login: db lookup failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("login failed"))
		return
	}

	if !user.Enabled {
		// Same 401 to avoid enumeration.
		httpx.Error(w, r, httpx.ErrUnauthorized("invalid credentials"))
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(req.Password)); err != nil {
		httpx.Error(w, r, httpx.ErrUnauthorized("invalid credentials"))
		return
	}

	// Subdomain / scope cross-check.
	reqScope := agentline.ScopeFromContext(ctx)
	switch user.Scope {
	case sqlcgen.AdminScopePlatform:
		if reqScope == agentline.ScopeAgentLine {
			// Platform admin must not log in via an agent-line subdomain.
			httpx.Error(w, r, httpx.ErrForbidden("wrong subdomain for platform admin"))
			return
		}
	case sqlcgen.AdminScopeAgentLine:
		if user.AgentLineID == nil {
			// Shouldn't happen (DB CHECK constraint ensures it) — defensive.
			httpx.Error(w, r, httpx.ErrInternal("admin user misconfigured"))
			return
		}
		al, ok := agentline.FromContext(ctx)
		if !ok || al == nil {
			httpx.Error(w, r, httpx.ErrForbidden("agent line context required"))
			return
		}
		if al.ID != *user.AgentLineID {
			httpx.Error(w, r, httpx.ErrForbidden("agent line mismatch"))
			return
		}
	default:
		httpx.Error(w, r, httpx.ErrInternal("unknown admin scope"))
		return
	}

	token, err := app.JWT.SignAdmin(user.ID, string(user.Scope), user.AgentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "admin login: sign token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("login failed"))
		return
	}

	// Best-effort last-login update; don't fail the login on this.
	if err := app.Queries.UpdateAdminUserLastLogin(ctx, user.ID); err != nil {
		slog.WarnContext(ctx, "admin login: update last_login_at failed", slog.Any("err", err))
	}

	// Audit the successful login. writeAudit reads the admin identity from
	// context, which Login() doesn't set (the JWT middleware runs BEFORE auth
	// routes on other endpoints but this one is public). Attach it manually
	// so the audit row carries the correct admin_id + scope + agent_line_id.
	authedCtx := auth.WithAdmin(ctx, &auth.AdminIdentity{
		ID:          user.ID,
		Username:    user.Username,
		Scope:       string(user.Scope),
		AgentLineID: user.AgentLineID,
	})
	writeAudit(authedCtx, r, "admin.login", "admin", user.ID.String(), nil, map[string]any{
		"username":      user.Username,
		"display_name":  user.DisplayName,
		"scope":         string(user.Scope),
		"agent_line_id": user.AgentLineID,
	})

	// Mint + persist the opaque refresh token. Failure here is fatal to the
	// login: without an RT the client would be kicked back to login as soon
	// as its 30-minute access token expires, defeating the refactor.
	rt, err := auth.GenerateRefreshToken()
	if err != nil {
		slog.ErrorContext(ctx, "admin login: generate refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to mint refresh token"))
		return
	}
	if _, err := app.Queries.CreateAdminRefreshToken(ctx, sqlcgen.CreateAdminRefreshTokenParams{
		AdminID:   user.ID,
		TokenHash: auth.HashRefreshToken(rt),
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(app.AdminRefreshTTL), Valid: true},
		UserAgent: r.UserAgent(),
		Ip:        clientIPString(r),
	}); err != nil {
		slog.ErrorContext(ctx, "admin login: persist refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to mint refresh token"))
		return
	}

	// Issue access + refresh cookies. The JSON body keeps the token field
	// for backward compatibility with pre-migration callers reading it out
	// of localStorage.
	auth.SetAccessCookie(w, r, token, app.JWT.AccessTTL())
	auth.SetRefreshCookie(w, r, rt, app.AdminRefreshTTL)

	httpx.JSON(w, r, http.StatusOK, adminLoginResponse{
		Token: token,
		Admin: adminLoginUser{
			ID:          user.ID.String(),
			Username:    user.Username,
			DisplayName: user.DisplayName,
			Scope:       string(user.Scope),
			AgentLineID: user.AgentLineID,
		},
	})

	// Presence-based concurrent-login kick: after a successful login, tell
	// every currently-open admin SSE subscriber for this admin id to clear
	// state and route back to login. The tab doing the login hasn't opened
	// its EventSource yet, so it doesn't kick itself. We do NOT revoke
	// refresh tokens — an idle browser with a valid cookie can still
	// auto-login later. Failure is non-fatal.
	if app.Pool != nil {
		if _, err := app.Pool.Exec(r.Context(), "SELECT pg_notify('admin_login_kicked', $1)", user.ID.String()); err != nil {
			slog.WarnContext(r.Context(), "pg_notify admin_login_kicked failed",
				slog.String("admin_id", user.ID.String()),
				slog.Any("err", err),
			)
		}
	}
}

// Logout clears the session cookie. JWTs are stateless so we do NOT revoke
// server-side — the cookie deletion + client-side localStorage clear is
// sufficient for the browser to forget the session. A compromised token
// remains usable until natural TTL; this matches prior behaviour.
//
// Endpoint is intentionally anonymous: it has nothing to authorise (the
// worst a caller can do is overwrite their own cookie with a tombstone).
func Logout(w http.ResponseWriter, r *http.Request) {
	// Best-effort RT revocation: if the caller presented one, mark it
	// revoked so a stolen cookie can't be replayed post-logout. Errors are
	// logged and swallowed — cookie tombstoning is the primary effect.
	if raw := auth.RefreshCookieTokenFromRequest(r); raw != "" {
		if err := app.Queries.RevokeAdminRefreshTokenByHash(r.Context(), auth.HashRefreshToken(raw)); err != nil {
			slog.WarnContext(r.Context(), "admin logout: revoke refresh token failed", slog.Any("err", err))
		}
	}
	auth.ClearAuthCookies(w, r)
	w.WriteHeader(http.StatusNoContent)
}

// refreshGraceWindow is the grace period for concurrent /admin/auth/refresh
// calls carrying the same (now-revoked) wk_rt. Mirrors the user-side value
// in handlers.refreshGraceWindow; kept local so the admin package doesn't
// take a dependency on the user handlers.
const refreshGraceWindow = 10 * time.Second

// Refresh rotates the admin's refresh token and mints a fresh access JWT.
//
// Anonymous by route — the RT cookie IS the credential. Rate-limited at the
// router to blunt brute force. All branches that reject clear BOTH cookies
// so a browser stuck with stale material can't get wedged into a loop.
//
// Concurrency: a refresh token that was rotated within the last
// refreshGraceWindow is NOT treated as reuse. The handler follows
// rotated_to to the child row, reads the stashed raw token
// (grace_child_token), and replies with the same wk_at / wk_rt pair the
// winning concurrent caller received. See tryServeAdminGraceHit.
//
// Re-runs the same subdomain/scope gate as Login so moving a tab between
// agent-line subdomains forces a re-login instead of silently keeping the
// old scope. Also re-checks admin.enabled + agent_line.enabled to match
// RequireAdmin's live-revocation behaviour on bearer-auth routes.
func Refresh(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	raw := auth.RefreshCookieTokenFromRequest(r)
	if raw == "" {
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_MISSING"))
		return
	}

	row, err := app.Queries.GetAdminRefreshTokenByHash(ctx, auth.HashRefreshToken(raw))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_INVALID"))
			return
		}
		slog.ErrorContext(ctx, "admin refresh: lookup failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	// Reuse detection with grace window: an already-revoked RT is only
	// treated as theft if it wasn't rotated-by-us in the last few seconds.
	if row.RevokedAt.Valid {
		if tryServeAdminGraceHit(ctx, w, r, row) {
			return
		}
		// Genuine reuse: nuke the entire family so the attacker (and the
		// legitimate owner) both get bounced to the login page.
		if err := app.Queries.RevokeAllAdminRefreshTokens(ctx, row.AdminID); err != nil {
			slog.ErrorContext(ctx, "admin refresh: revoke-all on reuse failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_REUSED"))
		return
	}

	if row.ExpiresAt.Time.Before(time.Now()) {
		// Defensive revoke so an expired row can't later be misread as a
		// reuse if clock skew flips the comparison.
		if err := app.Queries.RevokeAdminRefreshTokenByHash(ctx, row.TokenHash); err != nil {
			slog.WarnContext(ctx, "admin refresh: revoke expired failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_EXPIRED"))
		return
	}

	admin, err := app.Queries.GetAdminUserByID(ctx, row.AdminID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if err := app.Queries.RevokeAllAdminRefreshTokens(ctx, row.AdminID); err != nil {
				slog.WarnContext(ctx, "admin refresh: revoke-all on missing admin failed", slog.Any("err", err))
			}
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("ADMIN_NOT_FOUND"))
			return
		}
		slog.ErrorContext(ctx, "admin refresh: load admin failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	if !admin.Enabled {
		if err := app.Queries.RevokeAllAdminRefreshTokens(ctx, admin.ID); err != nil {
			slog.WarnContext(ctx, "admin refresh: revoke-all on disabled admin failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("ADMIN_DISABLED"))
		return
	}

	// Subdomain / scope re-check (mirrors Login). Moving tabs between
	// subdomains re-authenticates rather than silently rescoping.
	reqScope := agentline.ScopeFromContext(ctx)
	switch admin.Scope {
	case sqlcgen.AdminScopePlatform:
		if reqScope == agentline.ScopeAgentLine {
			httpx.Error(w, r, httpx.ErrForbidden("WRONG_SUBDOMAIN"))
			return
		}
	case sqlcgen.AdminScopeAgentLine:
		if admin.AgentLineID == nil {
			httpx.Error(w, r, httpx.ErrInternal("admin user misconfigured"))
			return
		}
		al, ok := agentline.FromContext(ctx)
		if !ok || al == nil || al.ID != *admin.AgentLineID {
			httpx.Error(w, r, httpx.ErrForbidden("WRONG_AGENT_LINE"))
			return
		}
		// Enforce live agent-line enablement too — matches the platform/agent
		// DisableAgentLine cascade so a disabled line can't extend its
		// admins' sessions via refresh.
		line, err := app.Queries.GetAgentLineByID(ctx, *admin.AgentLineID)
		if err != nil {
			slog.ErrorContext(ctx, "admin refresh: load agent line failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
			return
		}
		if !line.Enabled {
			if err := app.Queries.RevokeAllAdminRefreshTokens(ctx, admin.ID); err != nil {
				slog.WarnContext(ctx, "admin refresh: revoke-all on disabled line failed", slog.Any("err", err))
			}
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("AGENT_LINE_DISABLED"))
			return
		}
	default:
		httpx.Error(w, r, httpx.ErrInternal("unknown admin scope"))
		return
	}

	// Rotate: mint + persist the child first, then atomically mark the
	// parent as rotated-into-child with the raw token stashed for the
	// grace window. Child must exist before rotated_to is set (FK).
	newRT, err := auth.GenerateRefreshToken()
	if err != nil {
		slog.ErrorContext(ctx, "admin refresh: generate failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}
	child, err := app.Queries.CreateAdminRefreshToken(ctx, sqlcgen.CreateAdminRefreshTokenParams{
		AdminID:   admin.ID,
		TokenHash: auth.HashRefreshToken(newRT),
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(app.AdminRefreshTTL), Valid: true},
		UserAgent: r.UserAgent(),
		Ip:        clientIPString(r),
	})
	if err != nil {
		slog.ErrorContext(ctx, "admin refresh: persist new failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}
	childID := child.ID
	if err := app.Queries.MarkAdminRefreshTokenRotated(ctx, sqlcgen.MarkAdminRefreshTokenRotatedParams{
		ID:              row.ID,
		RotatedTo:       &childID,
		GraceChildToken: pgtype.Text{String: newRT, Valid: true},
	}); err != nil {
		slog.ErrorContext(ctx, "admin refresh: mark rotated failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	newJWT, err := app.JWT.SignAdmin(admin.ID, string(admin.Scope), admin.AgentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "admin refresh: sign access token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	auth.SetAccessCookie(w, r, newJWT, app.JWT.AccessTTL())
	auth.SetRefreshCookie(w, r, newRT, app.AdminRefreshTTL)

	adminID := admin.ID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := app.Queries.ClearExpiredAdminRefreshTokenGracePayloads(ctx, adminID); err != nil {
			app.Logger.Warn("clear expired grace payloads failed", slog.Any("err", err), slog.String("admin_id", adminID.String()))
		}
		if err := app.Queries.DeleteStaleAdminRefreshTokens(ctx, adminID); err != nil {
			app.Logger.Warn("refresh cleanup failed", slog.Any("err", err), slog.String("admin_id", adminID.String()))
		}
	}()

	httpx.JSON(w, r, http.StatusOK, adminLoginResponse{
		Token: newJWT,
		Admin: adminLoginUser{
			ID:          admin.ID.String(),
			Username:    admin.Username,
			DisplayName: admin.DisplayName,
			Scope:       string(admin.Scope),
			AgentLineID: admin.AgentLineID,
		},
	})
}

// tryServeAdminGraceHit mirrors tryServeUserGraceHit for the admin RT path.
// If the presented (revoked) row was rotated-by-us within
// refreshGraceWindow, we hand the slow caller the child's cookies instead
// of tripping reuse detection. Returns true when the response has been
// written; false means "fall through to reuse handling".
//
// Important differences from the user path: admins additionally have a
// subdomain/scope guard at Login and Refresh. We RE-RUN those checks on
// the grace hit because a tab that has wandered to a different agent-line
// subdomain must not silently keep the old scope.
func tryServeAdminGraceHit(ctx context.Context, w http.ResponseWriter, r *http.Request, row sqlcgen.AdminRefreshToken) bool {
	if row.RotatedTo == nil || !row.RotatedAt.Valid {
		return false
	}
	if time.Since(row.RotatedAt.Time) > refreshGraceWindow {
		return false
	}
	if !row.GraceChildToken.Valid || row.GraceChildToken.String == "" {
		return false
	}
	child, err := app.Queries.GetAdminRefreshTokenByID(ctx, *row.RotatedTo)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.ErrorContext(ctx, "admin grace hit: load child failed", slog.Any("err", err))
		}
		return false
	}
	if child.RevokedAt.Valid || child.ExpiresAt.Time.Before(time.Now()) {
		return false
	}
	admin, err := app.Queries.GetAdminUserByID(ctx, child.AdminID)
	if err != nil {
		slog.ErrorContext(ctx, "admin grace hit: load admin failed", slog.Any("err", err))
		return false
	}
	if !admin.Enabled {
		return false
	}
	// Subdomain / scope re-check — a grace hit on the wrong subdomain
	// should NOT succeed, otherwise a tab moved across agent lines could
	// briefly extend its session under the old scope.
	reqScope := agentline.ScopeFromContext(ctx)
	switch admin.Scope {
	case sqlcgen.AdminScopePlatform:
		if reqScope == agentline.ScopeAgentLine {
			return false
		}
	case sqlcgen.AdminScopeAgentLine:
		if admin.AgentLineID == nil {
			return false
		}
		al, ok := agentline.FromContext(ctx)
		if !ok || al == nil || al.ID != *admin.AgentLineID {
			return false
		}
		line, err := app.Queries.GetAgentLineByID(ctx, *admin.AgentLineID)
		if err != nil || !line.Enabled {
			return false
		}
	default:
		return false
	}
	newJWT, err := app.JWT.SignAdmin(admin.ID, string(admin.Scope), admin.AgentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "admin grace hit: sign jwt failed", slog.Any("err", err))
		return false
	}
	auth.SetAccessCookie(w, r, newJWT, app.JWT.AccessTTL())
	auth.SetRefreshCookie(w, r, row.GraceChildToken.String, app.AdminRefreshTTL)
	slog.InfoContext(ctx, "admin refresh grace hit",
		slog.String("admin_id", admin.ID.String()),
		slog.String("parent_rt_id", row.ID.String()),
		slog.String("child_rt_id", child.ID.String()),
	)
	httpx.JSON(w, r, http.StatusOK, adminLoginResponse{
		Token: newJWT,
		Admin: adminLoginUser{
			ID:          admin.ID.String(),
			Username:    admin.Username,
			DisplayName: admin.DisplayName,
			Scope:       string(admin.Scope),
			AgentLineID: admin.AgentLineID,
		},
	})
	return true
}

// Me returns the current admin's profile. Used by the back-office bootstrap
// after a page reload to fill the top-right display name when only the JWT
// survived in localStorage. The RequireAdmin("") guard already verified that
// the token is valid, the account is enabled, and the subdomain matches the
// token's scope — so here we only need to fetch the latest row to pick up
// name changes done via platform admin editing.
func Me(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	ident, ok := auth.AdminFromContext(ctx)
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}
	user, err := app.Queries.GetAdminUserByID(ctx, ident.ID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, httpx.ErrUnauthorized("admin account not found"))
			return
		}
		slog.ErrorContext(ctx, "admin me: db lookup failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("me failed"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, adminLoginUser{
		ID:          user.ID.String(),
		Username:    user.Username,
		DisplayName: user.DisplayName,
		Scope:       string(user.Scope),
		AgentLineID: user.AgentLineID,
	})
}
