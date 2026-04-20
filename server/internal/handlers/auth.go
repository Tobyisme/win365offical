package handlers

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// AuthHandler groups LIFF user authentication endpoints:
//
//   - POST /api/v1/auth/line/login   verify LIFF id_token → mint our JWT
//   - POST /api/v1/auth/bind-agent   attach an agent line to the current user
type AuthHandler struct {
	JWT     *auth.JWTManager
	LINE    auth.LINEVerifier
	Queries *sqlcgen.Queries
}

// NewAuthHandler wires an AuthHandler with its dependencies. Pool is reduced
// to a sqlcgen.Queries so handlers never see raw SQL.
func NewAuthHandler(jwtm *auth.JWTManager, line auth.LINEVerifier, pool *pgxpool.Pool) *AuthHandler {
	return &AuthHandler{
		JWT:     jwtm,
		LINE:    line,
		Queries: sqlcgen.New(pool),
	}
}

// --- request / response DTOs -----------------------------------------------

type lineLoginReq struct {
	IDToken string `json:"id_token" validate:"required,min=4,max=4096"`
}

type bindAgentReq struct {
	AgentCode string `json:"agent_code" validate:"required,alphanum,min=2,max=32"`
}

type userView struct {
	ID          uuid.UUID  `json:"id"`
	LineUserID  string     `json:"line_user_id"`
	DisplayName string     `json:"display_name"`
	PictureURL  string     `json:"picture_url"`
	AgentLineID *uuid.UUID `json:"agent_line_id"`
}

type authResp struct {
	Token string   `json:"token"`
	User  userView `json:"user"`
}

func toUserView(u sqlcgen.User) userView {
	return userView{
		ID:          u.ID,
		LineUserID:  u.LineUserID,
		DisplayName: pgTextValue(u.DisplayName),
		PictureURL:  pgTextValue(u.PictureUrl),
		AgentLineID: u.AgentLineID,
	}
}

// --- LineLogin --------------------------------------------------------------

// LineLogin accepts a LIFF id_token, verifies it against LINE, upserts the
// user row, and returns a signed app JWT + user profile.
//
// Anonymous endpoint: no prior auth required.
func (h *AuthHandler) LineLogin(w http.ResponseWriter, r *http.Request) {
	var req lineLoginReq
	if err := decodeJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// 1. verify id_token with LINE
	profile, err := h.LINE.Verify(r.Context(), strings.TrimSpace(req.IDToken))
	if err != nil {
		slog.WarnContext(r.Context(), "line verify failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrUnauthorized("INVALID_ID_TOKEN"))
		return
	}
	if profile == nil || profile.UserID == "" {
		httpx.Error(w, r, httpx.ErrUnauthorized("INVALID_ID_TOKEN"))
		return
	}

	// 2. upsert user. New rows have no agent line yet (nullable column).
	user, err := h.Queries.UpsertLineUser(r.Context(), sqlcgen.UpsertLineUserParams{
		LineUserID:  profile.UserID,
		DisplayName: pgText(profile.Name),
		PictureUrl:  pgText(profile.Picture),
		AgentLineID: nil,
	})
	if err != nil {
		slog.ErrorContext(r.Context(), "upsert user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to persist user"))
		return
	}

	// 3. sign app JWT carrying (possibly-nil) agent_line_id
	token, err := h.JWT.SignUser(user.ID, user.LineUserID, user.AgentLineID)
	if err != nil {
		slog.ErrorContext(r.Context(), "sign user jwt failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to sign token"))
		return
	}

	// Mirror the access token into wk_at. Body still carries the JWT for
	// legacy localStorage clients; new cookie-driven clients ignore it.
	auth.SetAccessCookie(w, r, token, h.JWT.AccessTTL())

	// 4. mint + persist an opaque refresh token. Only the hash lives in the
	//    DB so a read-only leak cannot replay.
	rt, err := auth.GenerateRefreshToken()
	if err != nil {
		slog.ErrorContext(r.Context(), "generate refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to mint refresh token"))
		return
	}
	if _, err := h.Queries.CreateUserRefreshToken(r.Context(), sqlcgen.CreateUserRefreshTokenParams{
		UserID:    user.ID,
		TokenHash: auth.HashRefreshToken(rt),
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(app.UserRefreshTTL), Valid: true},
		UserAgent: r.UserAgent(),
		Ip:        clientIPString(r),
	}); err != nil {
		slog.ErrorContext(r.Context(), "persist refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to mint refresh token"))
		return
	}
	auth.SetRefreshCookie(w, r, rt, app.UserRefreshTTL)

	httpx.JSON(w, r, http.StatusOK, authResp{Token: token, User: toUserView(user)})

	// Presence-based concurrent-login kick: after a successful login, tell
	// every currently-open SSE subscriber for this user id to clear state
	// and route back to login. The tab doing the login just completed the
	// POST and hasn't opened its EventSource yet, so it won't kick itself.
	// We do NOT revoke refresh tokens — an idle browser with a valid cookie
	// can still auto-login later. Failure is non-fatal.
	if app.Pool != nil {
		if _, err := app.Pool.Exec(r.Context(), "SELECT pg_notify('user_login_kicked', $1)", user.ID.String()); err != nil {
			slog.WarnContext(r.Context(), "pg_notify user_login_kicked failed",
				slog.String("user_id", user.ID.String()),
				slog.Any("err", err),
			)
		}
	}
}

// --- Logout -----------------------------------------------------------------

// Logout clears the LIFF user session cookies and revokes the presented
// refresh token. Logout must always succeed from the client's point of view,
// so revocation errors are logged and swallowed.
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if raw := auth.RefreshCookieTokenFromRequest(r); raw != "" {
		if err := h.Queries.RevokeUserRefreshTokenByHash(r.Context(), auth.HashRefreshToken(raw)); err != nil {
			slog.ErrorContext(r.Context(), "revoke user refresh token failed", slog.Any("err", err))
		}
	}
	auth.ClearAuthCookies(w, r)
	w.WriteHeader(http.StatusNoContent)
}

// --- BindAgent --------------------------------------------------------------

// BindAgent binds the currently-authenticated user to an agent line identified
// by `agent_code`. Binding is one-way: once set the user cannot re-bind from
// this endpoint (admins use AdminRebindUser elsewhere).
//
//	409 CONFLICT         — user already bound
//	404 NOT_FOUND        — agent_code does not exist
//	400 AGENT_LINE_DISABLED — found but enabled=false
func (h *AuthHandler) BindAgent(w http.ResponseWriter, r *http.Request) {
	ident, ok := auth.UserFromContext(r.Context())
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}

	var req bindAgentReq
	if err := decodeJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// 1. application-level guard: already bound?
	if ident.AgentLineID != nil {
		httpx.Error(w, r, httpx.ErrConflict("ALREADY_BOUND"))
		return
	}

	// 2. resolve agent line by code
	agentLine, err := h.Queries.GetAgentLineByCode(r.Context(), req.AgentCode)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, httpx.ErrNotFound("AGENT_LINE_NOT_FOUND"))
			return
		}
		slog.ErrorContext(r.Context(), "get agent line by code failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("lookup failed"))
		return
	}
	if !agentLine.Enabled {
		httpx.Error(w, r, httpx.ErrBadRequest("AGENT_LINE_DISABLED"))
		return
	}

	// 3. atomic bind: the query only fires when agent_line_id IS NULL. If the
	//    user was bound concurrently between the context check and here,
	//    pgx.ErrNoRows comes back and we report CONFLICT.
	alID := agentLine.ID
	user, err := h.Queries.BindUserToAgentLine(r.Context(), sqlcgen.BindUserToAgentLineParams{
		ID:          ident.ID,
		AgentLineID: &alID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, httpx.ErrConflict("ALREADY_BOUND"))
			return
		}
		slog.ErrorContext(r.Context(), "bind user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("bind failed"))
		return
	}

	// 4. re-sign JWT so the new token carries the agent_line_id claim.
	token, err := h.JWT.SignUser(user.ID, user.LineUserID, user.AgentLineID)
	if err != nil {
		slog.ErrorContext(r.Context(), "sign user jwt failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to sign token"))
		return
	}

	// Refresh only the access cookie — same user + refresh family, just a
	// new claim set. Rotating the refresh token here would churn sessions
	// needlessly.
	auth.SetAccessCookie(w, r, token, h.JWT.AccessTTL())

	httpx.JSON(w, r, http.StatusOK, authResp{Token: token, User: toUserView(user)})
}

// --- Refresh ----------------------------------------------------------------

// refreshGraceWindow is the tolerance for concurrent /auth/refresh calls
// carrying the same (now-revoked) wk_rt. When two LIFF tabs in the same
// browser both 401 on the same access token, they both race to POST /refresh
// with the identical cookie. The first rotates successfully; the second
// would otherwise trip reuse detection and kick the user out. A window of
// 10 seconds easily covers LIFF's typical inter-request jitter without
// giving a real attacker meaningful replay time.
const refreshGraceWindow = 10 * time.Second

// Refresh rotates an opaque refresh token into a new access JWT + a new
// refresh token (rotation on every use).
//
// Concurrency: a refresh token that was rotated within the last
// refreshGraceWindow is NOT treated as reuse. Instead the handler follows
// the parent's rotated_to pointer to the child row, reads the child's
// stashed raw token (grace_child_token) and replies with the same wk_at /
// wk_rt pair the first caller received. This prevents the classic
// "two tabs, same stale cookie" race from false-positiving as theft.
//
// Error codes are surfaced in the response message so the frontend can
// distinguish "retry with /login" (REFRESH_MISSING, REFRESH_INVALID,
// REFRESH_EXPIRED) from "hard stop" (REFRESH_REUSED, USER_DISABLED,
// AGENT_LINE_DISABLED, USER_NOT_FOUND).
//
// Anonymous endpoint — the wk_rt cookie itself is the credential.
func (h *AuthHandler) Refresh(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	raw := auth.RefreshCookieTokenFromRequest(r)
	if raw == "" {
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_MISSING"))
		return
	}
	hash := auth.HashRefreshToken(raw)

	row, err := h.Queries.GetUserRefreshTokenByHash(ctx, hash)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_INVALID"))
			return
		}
		slog.ErrorContext(ctx, "lookup refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	// Grace-window check: a revoked token can still be accepted if it was
	// rotated-by-us moments ago and we still hold the child's raw token.
	// Anything else on a revoked row is genuine reuse.
	if row.RevokedAt.Valid {
		if h.tryServeUserGraceHit(ctx, w, r, row) {
			return
		}
		// Reuse of an already-revoked token is a strong theft signal — nuke
		// the whole family so the attacker and the legitimate client both
		// lose access.
		if err := h.Queries.RevokeAllUserRefreshTokens(ctx, row.UserID); err != nil {
			slog.ErrorContext(ctx, "revoke-all on reuse failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_REUSED"))
		return
	}

	if row.ExpiresAt.Time.Before(time.Now()) {
		// Defensive: mark it revoked so a later presentation takes the
		// REFRESH_INVALID path rather than tripping the reuse detector.
		if err := h.Queries.RevokeUserRefreshTokenByHash(ctx, hash); err != nil {
			slog.ErrorContext(ctx, "revoke expired refresh token failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("REFRESH_EXPIRED"))
		return
	}

	user, err := h.Queries.GetUserByID(ctx, row.UserID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if err := h.Queries.RevokeAllUserRefreshTokens(ctx, row.UserID); err != nil {
				slog.ErrorContext(ctx, "revoke-all on missing user failed", slog.Any("err", err))
			}
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("USER_NOT_FOUND"))
			return
		}
		slog.ErrorContext(ctx, "get user by id failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	if !user.Enabled {
		if err := h.Queries.RevokeAllUserRefreshTokens(ctx, user.ID); err != nil {
			slog.ErrorContext(ctx, "revoke-all on disabled user failed", slog.Any("err", err))
		}
		auth.ClearAuthCookies(w, r)
		httpx.Error(w, r, httpx.ErrUnauthorized("USER_DISABLED"))
		return
	}

	if user.AgentLineID != nil {
		al, err := h.Queries.GetAgentLineByID(ctx, *user.AgentLineID)
		if err != nil || !al.Enabled {
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				slog.ErrorContext(ctx, "get agent line failed", slog.Any("err", err))
			}
			if revErr := h.Queries.RevokeAllUserRefreshTokens(ctx, user.ID); revErr != nil {
				slog.ErrorContext(ctx, "revoke-all on disabled agent line failed", slog.Any("err", revErr))
			}
			auth.ClearAuthCookies(w, r)
			httpx.Error(w, r, httpx.ErrUnauthorized("AGENT_LINE_DISABLED"))
			return
		}
	}

	// Rotate: mint the child, persist it, then atomically mark the parent as
	// rotated-into-child (revoked_at + rotated_to + rotated_at + raw-token
	// stash for the grace window). Ordering matters: the child must exist
	// before we point rotated_to at it (FK constraint).
	newRT, err := auth.GenerateRefreshToken()
	if err != nil {
		slog.ErrorContext(ctx, "generate refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}
	child, err := h.Queries.CreateUserRefreshToken(ctx, sqlcgen.CreateUserRefreshTokenParams{
		UserID:    user.ID,
		TokenHash: auth.HashRefreshToken(newRT),
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(app.UserRefreshTTL), Valid: true},
		UserAgent: r.UserAgent(),
		Ip:        clientIPString(r),
	})
	if err != nil {
		slog.ErrorContext(ctx, "persist rotated refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}
	childID := child.ID
	if err := h.Queries.MarkUserRefreshTokenRotated(ctx, sqlcgen.MarkUserRefreshTokenRotatedParams{
		ID:              row.ID,
		RotatedTo:       &childID,
		GraceChildToken: pgtype.Text{String: newRT, Valid: true},
	}); err != nil {
		slog.ErrorContext(ctx, "mark rotated refresh token failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}
	newJWT, err := h.JWT.SignUser(user.ID, user.LineUserID, user.AgentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "sign user jwt failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("refresh failed"))
		return
	}

	auth.SetAccessCookie(w, r, newJWT, h.JWT.AccessTTL())
	auth.SetRefreshCookie(w, r, newRT, app.UserRefreshTTL)

	userID := user.ID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		// Wipe out-of-window grace payloads so a DB snapshot can't replay a
		// dormant child token long after the race that created it.
		if err := h.Queries.ClearExpiredUserRefreshTokenGracePayloads(ctx, userID); err != nil {
			slog.Warn("clear expired grace payloads failed", slog.Any("err", err), slog.String("user_id", userID.String()))
		}
		if err := h.Queries.DeleteStaleUserRefreshTokens(ctx, userID); err != nil {
			slog.Warn("refresh cleanup failed", slog.Any("err", err), slog.String("user_id", userID.String()))
		}
	}()

	httpx.JSON(w, r, http.StatusOK, authResp{Token: newJWT, User: toUserView(user)})
}

// tryServeUserGraceHit inspects an already-revoked refresh-token row to see
// if it was rotated within the grace window. If so, it re-issues the child's
// cookies and writes a successful response, returning true. Callers treat a
// false return as "this was not a grace hit — proceed to reuse handling".
//
// The child's raw refresh token lives in grace_child_token for ~10 seconds
// after rotation, specifically so a slow concurrent tab can be handed the
// exact same wk_rt the winning tab received. After the window we clear
// grace_child_token so a leaked DB snapshot can't replay the token.
func (h *AuthHandler) tryServeUserGraceHit(ctx context.Context, w http.ResponseWriter, r *http.Request, row sqlcgen.UserRefreshToken) bool {
	if row.RotatedTo == nil || !row.RotatedAt.Valid {
		return false
	}
	if time.Since(row.RotatedAt.Time) > refreshGraceWindow {
		return false
	}
	if !row.GraceChildToken.Valid || row.GraceChildToken.String == "" {
		return false
	}
	child, err := h.Queries.GetUserRefreshTokenByID(ctx, *row.RotatedTo)
	if err != nil {
		// Child missing / DB error — fall back to reuse handling so we
		// don't silently accept a dangling parent pointer.
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.ErrorContext(ctx, "grace hit: load child failed", slog.Any("err", err))
		}
		return false
	}
	// Child must still be a usable refresh token. If the child itself was
	// already revoked or expired we can't serve it — bail to reuse handling.
	if child.RevokedAt.Valid || child.ExpiresAt.Time.Before(time.Now()) {
		return false
	}
	user, err := h.Queries.GetUserByID(ctx, child.UserID)
	if err != nil {
		slog.ErrorContext(ctx, "grace hit: load user failed", slog.Any("err", err))
		return false
	}
	// Re-sign the JWT on the fly so the grace-hit response carries a fresh
	// access token with the current claim set. Signing is stateless; this
	// does not count as "rotation".
	newJWT, err := h.JWT.SignUser(user.ID, user.LineUserID, user.AgentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "grace hit: sign jwt failed", slog.Any("err", err))
		return false
	}
	auth.SetAccessCookie(w, r, newJWT, h.JWT.AccessTTL())
	auth.SetRefreshCookie(w, r, row.GraceChildToken.String, app.UserRefreshTTL)
	slog.InfoContext(ctx, "refresh grace hit",
		slog.String("user_id", user.ID.String()),
		slog.String("parent_rt_id", row.ID.String()),
		slog.String("child_rt_id", child.ID.String()),
	)
	httpx.JSON(w, r, http.StatusOK, authResp{Token: newJWT, User: toUserView(user)})
	return true
}

// clientIPString extracts the best-effort remote IP as a plain string,
// suitable for refresh-token audit columns (stored as TEXT, not inet).
// Trusts X-Forwarded-For first since the deployment terminates TLS at
// Nginx Proxy Manager upstream.
func clientIPString(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		if i := strings.IndexByte(xff, ','); i >= 0 {
			return strings.TrimSpace(xff[:i])
		}
		return strings.TrimSpace(xff)
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

