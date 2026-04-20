package admin

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/app"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// notifyUserKicked emits a pg_notify on the "user_kicked" channel so every
// live LIFF SSE subscriber for this user id flushes a "kicked" event. Failure
// is non-fatal — the disable itself already succeeded, and the SSE event is
// only a latency hint on top of the authoritative /me check.
func notifyUserKicked(ctx context.Context, userID uuid.UUID) {
	if app.Pool == nil {
		return
	}
	if _, err := app.Pool.Exec(ctx, "SELECT pg_notify('user_kicked', $1)", userID.String()); err != nil {
		slog.WarnContext(ctx, "pg_notify user_kicked failed",
			slog.String("user_id", userID.String()),
			slog.Any("err", err),
		)
	}
}

// notifyAdminKicked is the admin-side counterpart to notifyUserKicked.
func notifyAdminKicked(ctx context.Context, adminID uuid.UUID) {
	if app.Pool == nil {
		return
	}
	if _, err := app.Pool.Exec(ctx, "SELECT pg_notify('admin_kicked', $1)", adminID.String()); err != nil {
		slog.WarnContext(ctx, "pg_notify admin_kicked failed",
			slog.String("admin_id", adminID.String()),
			slog.Any("err", err),
		)
	}
}

// platformUserView is the flattened DTO returned by /admin/platform/users*
// handlers. Mirrors adminUserView's shape: stringified ids, optional timestamps
// as *string, joined agent_line code/name denormalised for the UI.
type platformUserView struct {
	ID             string     `json:"id"`
	LineUserID     string     `json:"line_user_id"`
	DisplayName    string     `json:"display_name"`
	PictureURL     string     `json:"picture_url"`
	AgentLineID    *uuid.UUID `json:"agent_line_id"`
	AgentLineCode  string     `json:"agent_line_code"`
	AgentLineName  string     `json:"agent_line_name"`
	Enabled        bool       `json:"enabled"`
	BoundAt        *string    `json:"bound_at"`
	CreatedAt      string     `json:"created_at"`
	UpdatedAt      string     `json:"updated_at"`
}

func userFromJoined(u sqlcgen.User, code, name string) platformUserView {
	v := platformUserView{
		ID:            u.ID.String(),
		LineUserID:    u.LineUserID,
		AgentLineID:   u.AgentLineID,
		AgentLineCode: code,
		AgentLineName: name,
		Enabled:       u.Enabled,
		CreatedAt:     u.CreatedAt.Time.Format(time.RFC3339Nano),
		UpdatedAt:     u.UpdatedAt.Time.Format(time.RFC3339Nano),
	}
	if u.DisplayName.Valid {
		v.DisplayName = u.DisplayName.String
	}
	if u.PictureUrl.Valid {
		v.PictureURL = u.PictureUrl.String
	}
	if u.BoundAt.Valid {
		s := u.BoundAt.Time.Format(time.RFC3339Nano)
		v.BoundAt = &s
	}
	return v
}

// updatePlatformUserReq is the PATCH body for /admin/platform/users/{id}.
// Only `enabled` is mutable via this endpoint; identity fields originate from
// LIFF upsert and must stay read-only here.
type updatePlatformUserReq struct {
	Enabled *bool `json:"enabled,omitempty"`
}

// ListUsers GET /api/v1/admin/platform/users
// Platform-scope: returns users across every agent line.
// Query params: agent_line_id?, enabled? (true|false), search?, cursor?, limit?.
func (h *PlatformHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	limit, err := parsePlatformUserLimit(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	cursorTs, cursorID, err := parsePlatformUserCursor(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	params := sqlcgen.ListUsersPlatformParams{
		Lim:             pgtype.Int4{Int32: limit, Valid: true},
		CursorCreatedAt: cursorTs,
		CursorID:        cursorID,
	}

	if raw := strings.TrimSpace(r.URL.Query().Get("agent_line_id")); raw != "" {
		id, pErr := uuid.Parse(raw)
		if pErr != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("invalid agent_line_id"))
			return
		}
		params.AgentLineID = &id
	}

	if raw := strings.TrimSpace(r.URL.Query().Get("enabled")); raw != "" {
		b, bErr := strconv.ParseBool(raw)
		if bErr != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("enabled must be true|false"))
			return
		}
		params.Enabled = pgtype.Bool{Bool: b, Valid: true}
	}

	if raw := strings.TrimSpace(r.URL.Query().Get("search")); raw != "" {
		params.Search = pgtype.Text{String: raw, Valid: true}
	}

	rows, err := h.Queries.ListUsersPlatform(ctx, params)
	if err != nil {
		slog.ErrorContext(ctx, "list platform users failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list users"))
		return
	}

	out := make([]platformUserView, 0, len(rows))
	for _, row := range rows {
		out = append(out, userFromJoined(row.User, row.AgentLineCode, row.AgentLineName))
	}

	resp := map[string]any{"data": out, "next_cursor": nil}
	if int32(len(rows)) == limit && len(rows) > 0 {
		last := rows[len(rows)-1].User
		resp["next_cursor"] = encodePlatformUserCursor(last.CreatedAt.Time, last.ID)
	}
	httpx.JSON(w, r, http.StatusOK, resp)
}

// GetUser GET /api/v1/admin/platform/users/{id}
func (h *PlatformHandler) GetUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	row, err := h.Queries.GetUserPlatformByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("user not found"))
			return
		}
		slog.ErrorContext(ctx, "get platform user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to load user"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, userFromJoined(row.User, row.AgentLineCode, row.AgentLineName))
}

// UpdateUser PATCH /api/v1/admin/platform/users/{id}
// Currently accepts only `enabled`; returns the re-read flattened user.
func (h *PlatformHandler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req updatePlatformUserReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if req.Enabled == nil {
		httpx.Error(w, r, httpx.ErrBadRequest("no fields to update"))
		return
	}

	if _, err := h.Queries.GetUserByID(ctx, id); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("user not found"))
			return
		}
		slog.ErrorContext(ctx, "get user (update) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update user"))
		return
	}

	// Grab a pre-change snapshot so the audit record can show what flipped.
	beforeRow, beforeErr := h.Queries.GetUserPlatformByID(ctx, id)

	if *req.Enabled {
		err = h.Queries.EnableUser(ctx, id)
	} else {
		err = h.Queries.DisableUser(ctx, id)
	}
	if err != nil {
		slog.ErrorContext(ctx, "toggle platform user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update user"))
		return
	}

	row, err := h.Queries.GetUserPlatformByID(ctx, id)
	if err != nil {
		slog.ErrorContext(ctx, "reload platform user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update user"))
		return
	}

	slog.InfoContext(ctx, "platform user updated",
		slog.String("actor_id", adminID.String()),
		slog.String("user_id", id.String()),
		slog.Bool("enabled", *req.Enabled),
	)

	// SSE kick on enabled true→false transition so live LIFF tabs bounce to the
	// DisabledUserModal without waiting for the next /me probe or page nav.
	if !*req.Enabled && beforeErr == nil && beforeRow.User.Enabled {
		notifyUserKicked(ctx, id)
	}

	var beforeSnap any
	if beforeErr == nil {
		beforeSnap = userFromJoined(beforeRow.User, beforeRow.AgentLineCode, beforeRow.AgentLineName)
	}
	afterSnap := userFromJoined(row.User, row.AgentLineCode, row.AgentLineName)
	writeAudit(ctx, r, "user.update", "user", id.String(), beforeSnap, afterSnap)

	httpx.JSON(w, r, http.StatusOK, afterSnap)
}

// DisableUser POST /api/v1/admin/platform/users/{id}/disable
// Shortcut for PATCH enabled=false — returns 204 on success.
func (h *PlatformHandler) DisableUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	beforeUser, err := h.Queries.GetUserByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("user not found"))
			return
		}
		slog.ErrorContext(ctx, "get user (disable) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable user"))
		return
	}

	if err := h.Queries.DisableUser(ctx, id); err != nil {
		slog.ErrorContext(ctx, "disable platform user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable user"))
		return
	}
	// Defence-in-depth: revoke the user's refresh tokens so their already-
	// issued access JWT can't outlive the 30-min TTL via silent refresh.
	// Failure here does NOT roll back the disable — the user row flip is
	// the authoritative effect; RT revocation just shortens the grace window.
	if err := h.Queries.RevokeAllUserRefreshTokens(ctx, id); err != nil {
		slog.ErrorContext(ctx, "revoke user refresh tokens (platform disable) failed",
			slog.String("user_id", id.String()),
			slog.Any("err", err),
		)
	}
	slog.InfoContext(ctx, "platform user disabled",
		slog.String("actor_id", adminID.String()),
		slog.String("user_id", id.String()),
	)
	notifyUserKicked(ctx, id)
	writeAudit(ctx, r, "user.disable", "user", id.String(), beforeUser, nil)
	httpx.NoContent(w)
}

// DeleteUser DELETE /api/v1/admin/platform/users/{id}
//
// HARD-deletes the user row plus all related rows (service_access_log via
// explicit tx step, user_service_access via FK cascade). Irreversible; audit
// trail for this user is lost, matching the product decision to prioritise
// removability over retention.
func (h *PlatformHandler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	user, err := h.Queries.GetUserByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("user not found"))
			return
		}
		slog.ErrorContext(ctx, "get user (pre-delete) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete user"))
		return
	}

	tx, err := h.Pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		slog.ErrorContext(ctx, "begin tx (delete user) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete user"))
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := h.Queries.WithTx(tx)
	// 1. Clear audit log (RESTRICT FK blocks the user delete otherwise).
	if err := qtx.DeleteServiceAccessLogsByUser(ctx, id); err != nil {
		slog.ErrorContext(ctx, "delete access logs (user) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete user"))
		return
	}
	// 2. Delete the user (cascades to user_service_access).
	if err := qtx.HardDeleteUser(ctx, id); err != nil {
		slog.ErrorContext(ctx, "hard delete user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete user"))
		return
	}
	if err := tx.Commit(ctx); err != nil {
		slog.ErrorContext(ctx, "commit tx (delete user) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete user"))
		return
	}

	slog.InfoContext(ctx, "platform user deleted",
		slog.String("actor_id", adminID.String()),
		slog.String("user_id", id.String()),
		slog.String("line_user_id", user.LineUserID),
	)
	notifyUserKicked(ctx, id)
	writeAudit(ctx, r, "user.delete", "user", id.String(), user, nil)
	httpx.NoContent(w)
}

// ---------- cursor + limit helpers ----------

// parsePlatformUserLimit clamps ?limit to [1, 200] with a default of 50.
// Platform user listing uses a higher max than the generic pageLimit because
// ops teams routinely audit larger batches across all agent lines.
func parsePlatformUserLimit(r *http.Request) (int32, error) {
	raw := strings.TrimSpace(r.URL.Query().Get("limit"))
	if raw == "" {
		return 50, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return 0, httpx.ErrBadRequest("invalid limit")
	}
	if v > 200 {
		v = 200
	}
	return int32(v), nil
}

// encodePlatformUserCursor / parsePlatformUserCursor use "<rfc3339Nano>|<uuid>"
// so pagination remains stable even when many users share a created_at value.
func encodePlatformUserCursor(ts time.Time, id uuid.UUID) string {
	return ts.UTC().Format(time.RFC3339Nano) + "|" + id.String()
}

func parsePlatformUserCursor(r *http.Request) (pgtype.Timestamptz, *uuid.UUID, error) {
	raw := strings.TrimSpace(r.URL.Query().Get("cursor"))
	if raw == "" {
		return pgtype.Timestamptz{}, nil, nil
	}
	parts := strings.SplitN(raw, "|", 2)
	if len(parts) != 2 {
		return pgtype.Timestamptz{}, nil, httpx.ErrBadRequest("invalid cursor")
	}
	t, err := time.Parse(time.RFC3339Nano, parts[0])
	if err != nil {
		return pgtype.Timestamptz{}, nil, httpx.ErrBadRequest("invalid cursor timestamp")
	}
	id, err := uuid.Parse(parts[1])
	if err != nil {
		return pgtype.Timestamptz{}, nil, httpx.ErrBadRequest("invalid cursor id")
	}
	return pgtype.Timestamptz{Time: t, Valid: true}, &id, nil
}
