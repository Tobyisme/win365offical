package admin

import (
	"log/slog"
	"net/http"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---------- DTOs ----------

type adminUserView struct {
	ID          string     `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	Scope       string     `json:"scope"`
	AgentLineID *uuid.UUID `json:"agent_line_id"`
	Enabled     bool       `json:"enabled"`
	LastLoginAt *string    `json:"last_login_at,omitempty"`
	CreatedAt   string     `json:"created_at"`
	UpdatedAt   string     `json:"updated_at"`
}

func toAdminUserView(row sqlcgen.AdminUser) adminUserView {
	v := adminUserView{
		ID:          row.ID.String(),
		Username:    row.Username,
		DisplayName: row.DisplayName,
		Scope:       string(row.Scope),
		AgentLineID: row.AgentLineID,
		Enabled:     row.Enabled,
		CreatedAt:   row.CreatedAt.Time.Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:   row.UpdatedAt.Time.Format("2006-01-02T15:04:05Z07:00"),
	}
	if row.LastLoginAt.Valid {
		s := row.LastLoginAt.Time.Format("2006-01-02T15:04:05Z07:00")
		v.LastLoginAt = &s
	}
	return v
}

// username: [a-z0-9][a-z0-9_]{2,63}
var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_]{2,63}$`)

type createAdminReq struct {
	Username    string  `json:"username"`
	Password    string  `json:"password"`
	DisplayName string  `json:"display_name"`
	Scope       string  `json:"scope"`
	AgentLineID *string `json:"agent_line_id,omitempty"`
}

func (req *createAdminReq) validate() (username string, scope sqlcgen.AdminScope, agentLineID *uuid.UUID, hash string, err error) {
	username = strings.ToLower(strings.TrimSpace(req.Username))
	if !usernamePattern.MatchString(username) {
		return "", "", nil, "", httpx.ErrBadRequest("username must be 3-64 chars, lowercase letters/digits/underscore, start with letter or digit")
	}
	if len(req.Password) < 8 || len(req.Password) > 128 {
		return "", "", nil, "", httpx.ErrBadRequest("password must be 8-128 chars")
	}
	if strings.TrimSpace(req.DisplayName) == "" {
		return "", "", nil, "", httpx.ErrBadRequest("display_name is required")
	}
	if len(req.DisplayName) > 128 {
		return "", "", nil, "", httpx.ErrBadRequest("display_name must be at most 128 chars")
	}
	switch sqlcgen.AdminScope(req.Scope) {
	case sqlcgen.AdminScopePlatform:
		scope = sqlcgen.AdminScopePlatform
		if req.AgentLineID != nil && strings.TrimSpace(*req.AgentLineID) != "" {
			return "", "", nil, "", httpx.ErrBadRequest("platform admin must not have agent_line_id")
		}
	case sqlcgen.AdminScopeAgentLine:
		scope = sqlcgen.AdminScopeAgentLine
		if req.AgentLineID == nil || strings.TrimSpace(*req.AgentLineID) == "" {
			return "", "", nil, "", httpx.ErrBadRequest("agent_line admin requires agent_line_id")
		}
		id, parseErr := uuid.Parse(strings.TrimSpace(*req.AgentLineID))
		if parseErr != nil {
			return "", "", nil, "", httpx.ErrBadRequest("agent_line_id must be a uuid")
		}
		agentLineID = &id
	default:
		return "", "", nil, "", httpx.ErrBadRequest("scope must be 'platform' or 'agent_line'")
	}

	h, hashErr := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if hashErr != nil {
		return "", "", nil, "", httpx.ErrInternal("password hashing failed")
	}
	return username, scope, agentLineID, string(h), nil
}

type updateAdminReq struct {
	DisplayName *string `json:"display_name,omitempty"`
	Password    *string `json:"password,omitempty"`
	Enabled     *bool   `json:"enabled,omitempty"`
}

// ---------- handlers ----------

// ListAdmins GET /api/v1/admin/admins?scope=&agent_line_id=&q=&limit=&cursor=
func (h *PlatformHandler) ListAdmins(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	params := sqlcgen.ListAdminUsersParams{
		Lim: int32(pageLimit(r)),
		Off: int32(pageOffset(r)),
	}

	if raw := strings.TrimSpace(r.URL.Query().Get("scope")); raw != "" {
		switch sqlcgen.AdminScope(raw) {
		case sqlcgen.AdminScopePlatform, sqlcgen.AdminScopeAgentLine:
			params.Scope = sqlcgen.NullAdminScope{AdminScope: sqlcgen.AdminScope(raw), Valid: true}
		default:
			httpx.Error(w, r, httpx.ErrBadRequest("invalid scope"))
			return
		}
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("agent_line_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("invalid agent_line_id"))
			return
		}
		params.AgentLineID = &id
	}
	if q := strings.TrimSpace(r.URL.Query().Get("q")); q != "" {
		params.Search = pgtype.Text{String: q, Valid: true}
	}

	rows, err := h.Queries.ListAdminUsers(ctx, params)
	if err != nil {
		slog.ErrorContext(ctx, "list admins failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list admins"))
		return
	}

	out := make([]adminUserView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toAdminUserView(row))
	}

	var nextCursor *int
	if len(rows) == int(params.Lim) {
		next := int(params.Off) + len(rows)
		nextCursor = &next
	}

	resp := map[string]any{"data": out}
	if nextCursor != nil {
		resp["next_cursor"] = *nextCursor
	} else {
		resp["next_cursor"] = nil
	}
	httpx.JSON(w, r, http.StatusOK, resp)
}

// CreateAdmin POST /api/v1/admin/admins
func (h *PlatformHandler) CreateAdmin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	actorID, _ := adminIdentity(r)

	var req createAdminReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	username, scope, agentLineID, hash, err := req.validate()
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if scope == sqlcgen.AdminScopeAgentLine && agentLineID != nil {
		if _, gErr := h.Queries.GetAgentLineByID(ctx, *agentLineID); gErr != nil {
			if isNoRows(gErr) {
				httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
				return
			}
			slog.ErrorContext(ctx, "verify agent line (create admin) failed", slog.Any("err", gErr))
			httpx.Error(w, r, httpx.ErrInternal("failed to create admin"))
			return
		}
	}

	row, err := h.Queries.CreateAdminUser(ctx, sqlcgen.CreateAdminUserParams{
		Username:     username,
		PasswordHash: hash,
		DisplayName:  strings.TrimSpace(req.DisplayName),
		Scope:        scope,
		AgentLineID:  agentLineID,
	})
	if err != nil {
		if isUniqueViolation(err) {
			httpx.Error(w, r, httpx.ErrConflict("username already exists"))
			return
		}
		slog.ErrorContext(ctx, "create admin failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create admin"))
		return
	}

	slog.InfoContext(ctx, "admin created",
		slog.String("actor_id", actorID.String()),
		slog.String("admin_id", row.ID.String()),
		slog.String("username", row.Username),
		slog.String("scope", string(row.Scope)),
	)

	// Audit with the view DTO so password_hash never lands in the audit log,
	// even if the sanitiser regresses. Belt-and-braces.
	writeAudit(ctx, r, "admin.create", "admin", row.ID.String(), nil, toAdminUserView(row))
	httpx.JSON(w, r, http.StatusCreated, toAdminUserView(row))
}

// GetAdmin GET /api/v1/admin/admins/{id}
func (h *PlatformHandler) GetAdmin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	row, err := h.Queries.GetAdminUserByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("admin not found"))
			return
		}
		slog.ErrorContext(ctx, "get admin failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to get admin"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, toAdminUserView(row))
}

// UpdateAdmin PATCH /api/v1/admin/admins/{id}
// Updates any subset of: display_name, password, enabled.
func (h *PlatformHandler) UpdateAdmin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	actorID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req updateAdminReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	if req.DisplayName == nil && req.Password == nil && req.Enabled == nil {
		httpx.Error(w, r, httpx.ErrBadRequest("no fields to update"))
		return
	}

	if req.DisplayName != nil {
		name := strings.TrimSpace(*req.DisplayName)
		if name == "" {
			httpx.Error(w, r, httpx.ErrBadRequest("display_name must not be empty"))
			return
		}
		if len(name) > 128 {
			httpx.Error(w, r, httpx.ErrBadRequest("display_name must be at most 128 chars"))
			return
		}
		req.DisplayName = &name
	}
	if req.Password != nil {
		if len(*req.Password) < 8 || len(*req.Password) > 128 {
			httpx.Error(w, r, httpx.ErrBadRequest("password must be 8-128 chars"))
			return
		}
	}
	if req.Enabled != nil && !*req.Enabled && id == actorID {
		httpx.Error(w, r, httpx.ErrBadRequest("cannot disable yourself"))
		return
	}

	beforeAdmin, err := h.Queries.GetAdminUserByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("admin not found"))
			return
		}
		slog.ErrorContext(ctx, "get admin (update) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update admin"))
		return
	}

	// Apply profile update (display_name / enabled) first if requested.
	if req.DisplayName != nil || req.Enabled != nil {
		params := sqlcgen.UpdateAdminUserProfileParams{ID: id}
		if req.DisplayName != nil {
			params.DisplayName = pgtype.Text{String: *req.DisplayName, Valid: true}
		}
		if req.Enabled != nil {
			params.Enabled = pgtype.Bool{Bool: *req.Enabled, Valid: true}
		}
		if _, err := h.Queries.UpdateAdminUserProfile(ctx, params); err != nil {
			slog.ErrorContext(ctx, "update admin profile failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to update admin"))
			return
		}
	}

	if req.Password != nil {
		hash, hErr := bcrypt.GenerateFromPassword([]byte(*req.Password), bcrypt.DefaultCost)
		if hErr != nil {
			httpx.Error(w, r, httpx.ErrInternal("password hashing failed"))
			return
		}
		if err := h.Queries.UpdateAdminUserPassword(ctx, sqlcgen.UpdateAdminUserPasswordParams{
			ID:           id,
			PasswordHash: string(hash),
		}); err != nil {
			slog.ErrorContext(ctx, "update admin password failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to update admin"))
			return
		}
	}

	row, err := h.Queries.GetAdminUserByID(ctx, id)
	if err != nil {
		slog.ErrorContext(ctx, "reload admin after update failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update admin"))
		return
	}

	// If this update transitioned enabled → false, revoke every admin RT so
	// the disabled admin can't silently refresh past the 30-min access TTL.
	// Logged-and-swallowed: the DB flip is the authoritative effect.
	if req.Enabled != nil && !*req.Enabled && beforeAdmin.Enabled {
		if err := h.Queries.RevokeAllAdminRefreshTokens(ctx, id); err != nil {
			slog.ErrorContext(ctx, "revoke admin refresh tokens (admin disable) failed",
				slog.String("admin_id", id.String()),
				slog.Any("err", err),
			)
		}
		notifyAdminKicked(ctx, id)
	}

	slog.InfoContext(ctx, "admin updated",
		slog.String("actor_id", actorID.String()),
		slog.String("admin_id", row.ID.String()),
		slog.Bool("password_changed", req.Password != nil),
	)

	// Use view DTOs (no password_hash) for the audit snapshot.
	writeAudit(ctx, r, "admin.update", "admin", row.ID.String(),
		toAdminUserView(beforeAdmin),
		toAdminUserView(row),
	)
	httpx.JSON(w, r, http.StatusOK, toAdminUserView(row))
}

// DeleteAdmin DELETE /api/v1/admin/admins/{id}
//
// admin_refresh_tokens has FK ON DELETE CASCADE on admin_id, so the row
// delete below also wipes every live refresh token for this admin — no
// explicit RevokeAllAdminRefreshTokens call is needed here.
func (h *PlatformHandler) DeleteAdmin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	actorID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if id == actorID {
		httpx.Error(w, r, httpx.ErrBadRequest("cannot delete yourself"))
		return
	}

	beforeAdmin, err := h.Queries.GetAdminUserByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("admin not found"))
			return
		}
		slog.ErrorContext(ctx, "get admin (delete) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete admin"))
		return
	}

	if err := h.Queries.DeleteAdminUser(ctx, id); err != nil {
		slog.ErrorContext(ctx, "delete admin failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete admin"))
		return
	}

	slog.InfoContext(ctx, "admin deleted",
		slog.String("actor_id", actorID.String()),
		slog.String("admin_id", id.String()),
	)

	notifyAdminKicked(ctx, id)
	writeAudit(ctx, r, "admin.delete", "admin", id.String(), toAdminUserView(beforeAdmin), nil)
	httpx.NoContent(w)
}
