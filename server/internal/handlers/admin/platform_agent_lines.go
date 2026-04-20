package admin

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---------- DTOs: agent line ----------

// CreateAgentLineReq is the JSON body for POST /admin/agent-lines.
type CreateAgentLineReq struct {
	Code    string  `json:"code"`
	Name    string  `json:"name"`
	Contact *string `json:"contact,omitempty"`
	Enabled *bool   `json:"enabled,omitempty"`
}

func (req CreateAgentLineReq) validate() error {
	if strings.TrimSpace(req.Code) == "" {
		return httpx.ErrBadRequest("code is required")
	}
	if !codePattern.MatchString(req.Code) {
		return httpx.ErrBadRequest("code must be alphanumeric")
	}
	if len(req.Code) < 2 || len(req.Code) > 32 {
		return httpx.ErrBadRequest("code length must be 2-32")
	}
	if strings.TrimSpace(req.Name) == "" {
		return httpx.ErrBadRequest("name is required")
	}
	if len(req.Name) > 128 {
		return httpx.ErrBadRequest("name must be at most 128 chars")
	}
	if req.Contact != nil && len(*req.Contact) > 128 {
		return httpx.ErrBadRequest("contact must be at most 128 chars")
	}
	return nil
}

// UpdateAgentLineReq is the JSON body for PATCH /admin/agent-lines/{id}.
type UpdateAgentLineReq struct {
	Name    *string `json:"name,omitempty"`
	Contact *string `json:"contact,omitempty"`
	Enabled *bool   `json:"enabled,omitempty"`
}

func (req UpdateAgentLineReq) validate() error {
	if req.Name != nil {
		if strings.TrimSpace(*req.Name) == "" {
			return httpx.ErrBadRequest("name cannot be empty")
		}
		if len(*req.Name) > 128 {
			return httpx.ErrBadRequest("name must be at most 128 chars")
		}
	}
	if req.Contact != nil && len(*req.Contact) > 128 {
		return httpx.ErrBadRequest("contact must be at most 128 chars")
	}
	return nil
}

// ---------- DTOs: entitlement ----------

// UpsertEntitlementReq is the JSON body for POST /admin/agent-lines/{id}/services.
type UpsertEntitlementReq struct {
	ServiceID string  `json:"service_id"`
	Enabled   *bool   `json:"enabled,omitempty"`
	Notes     *string `json:"notes,omitempty"`
}

func (req UpsertEntitlementReq) validate() (uuid.UUID, error) {
	if strings.TrimSpace(req.ServiceID) == "" {
		return uuid.Nil, httpx.ErrBadRequest("service_id is required")
	}
	id, err := uuid.Parse(req.ServiceID)
	if err != nil {
		return uuid.Nil, httpx.ErrBadRequest("service_id must be a uuid")
	}
	if req.Notes != nil && len(*req.Notes) > 1024 {
		return uuid.Nil, httpx.ErrBadRequest("notes must be at most 1024 chars")
	}
	return id, nil
}

// ---------- agent line endpoints ----------

// ListAgentLines returns a paginated list of agent lines.
// Supports ?q=<search>, ?enabled=<bool>, ?cursor=<offset>, ?limit=<n>.
func (h *PlatformHandler) ListAgentLines(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	params := sqlcgen.ListAgentLinesParams{
		Lim: int4Val(int32(pageLimit(r))),
		Off: int4Val(int32(pageOffset(r))),
	}
	if q := strings.TrimSpace(r.URL.Query().Get("q")); q != "" {
		params.Search = textVal(q)
	}
	if e := strings.TrimSpace(r.URL.Query().Get("enabled")); e != "" {
		if b, err := strconv.ParseBool(e); err == nil {
			params.Enabled = pgtype.Bool{Bool: b, Valid: true}
		}
	}

	rows, err := h.Queries.ListAgentLines(ctx, params)
	if err != nil {
		slog.ErrorContext(ctx, "list agent lines failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list agent lines"))
		return
	}

	resp := map[string]any{"data": rows}
	if len(rows) == int(params.Lim.Int32) {
		resp["next_cursor"] = strconv.Itoa(int(params.Off.Int32) + len(rows))
	}
	httpx.JSON(w, r, http.StatusOK, resp)
}

// CreateAgentLine creates a new agent line.
func (h *PlatformHandler) CreateAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	var req CreateAgentLineReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	req.Code = strings.ToUpper(strings.TrimSpace(req.Code))
	if err := req.validate(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	row, err := h.Queries.CreateAgentLine(ctx, sqlcgen.CreateAgentLineParams{
		Code:    req.Code,
		Name:    req.Name,
		Contact: textPtr(req.Contact),
		Enabled: boolPtr(req.Enabled),
	})
	if err != nil {
		if isUniqueViolation(err) {
			httpx.Error(w, r, httpx.ErrConflict("code already exists"))
			return
		}
		slog.ErrorContext(ctx, "create agent line failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create agent line"))
		return
	}

	slog.InfoContext(ctx, "agent line created",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", row.ID.String()),
		slog.String("code", row.Code),
	)
	writeAudit(ctx, r, "agent_line.create", "agent_line", row.ID.String(), nil, row)
	httpx.JSON(w, r, http.StatusCreated, row)
}

// GetAgentLine returns a single agent line.
func (h *PlatformHandler) GetAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	row, err := h.Queries.GetAgentLineByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to load agent line"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, row)
}

// UpdateAgentLine patches an agent line.
func (h *PlatformHandler) UpdateAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req UpdateAgentLineReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if err := req.validate(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Before-snapshot so the audit row shows what changed. Failure here is
	// non-fatal — we still proceed with the update and audit with nil before.
	beforeRow, beforeErr := h.Queries.GetAgentLineByID(ctx, id)

	row, err := h.Queries.UpdateAgentLine(ctx, sqlcgen.UpdateAgentLineParams{
		ID:      id,
		Name:    textPtr(req.Name),
		Contact: textPtr(req.Contact),
		Enabled: boolPtr(req.Enabled),
	})
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "update agent line failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update agent line"))
		return
	}
	slog.InfoContext(ctx, "agent line updated",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", row.ID.String()),
	)
	var beforeSnap any
	if beforeErr == nil {
		beforeSnap = beforeRow
	}
	writeAudit(ctx, r, "agent_line.update", "agent_line", row.ID.String(), beforeSnap, row)
	httpx.JSON(w, r, http.StatusOK, row)
}

// DeleteAgentLine soft-disables an agent line (enabled=false).
// Aliased as DisableAgentLine in the spec, with a distinct audit action name
// so operators can filter "explicit deletes" from routine disables.
func (h *PlatformHandler) DeleteAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	before, err := h.Queries.GetAgentLineByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (pre-delete) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete agent line"))
		return
	}

	if err := h.Queries.DisableAgentLine(ctx, id); err != nil {
		slog.ErrorContext(ctx, "delete agent line (soft) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete agent line"))
		return
	}
	slog.InfoContext(ctx, "agent line deleted (soft)",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", id.String()),
	)
	writeAudit(ctx, r, "agent_line.delete", "agent_line", id.String(), before, nil)
	httpx.NoContent(w)
}

// DisableAgentLine flips enabled=false for the given agent line.
func (h *PlatformHandler) DisableAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Verify it exists first so we can 404 cleanly (DisableAgentLine is :exec
	// and returns no rows, so we can't distinguish "not found" from "already
	// disabled" based on the exec alone).
	before, err := h.Queries.GetAgentLineByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (pre-disable) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable agent line"))
		return
	}

	if err := h.Queries.DisableAgentLine(ctx, id); err != nil {
		slog.ErrorContext(ctx, "disable agent line failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable agent line"))
		return
	}
	// Cascade refresh-token revocation so every bound user AND the line's
	// own admins lose their sessions within the 30-min access-token grace
	// window. Log-on-error: the DB flag flip is authoritative; a missed
	// RT revoke only delays the forced re-login.
	if err := h.Queries.RevokeUserRefreshTokensByAgentLine(ctx, &id); err != nil {
		slog.ErrorContext(ctx, "revoke user refresh tokens by agent line failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}
	if err := h.Queries.RevokeAdminRefreshTokensByAgentLine(ctx, &id); err != nil {
		slog.ErrorContext(ctx, "revoke admin refresh tokens by agent line failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}
	// Fan-out SSE kicks to every bound user and every agent-line admin so
	// open LIFF + back-office tabs bounce within ms instead of waiting on
	// the next API call to hit the 401 revocation gate.
	if err := h.Queries.NotifyUsersOfAgentLineKicked(ctx, &id); err != nil {
		slog.WarnContext(ctx, "notify users of agent line kicked failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}
	if err := h.Queries.NotifyAdminsOfAgentLineKicked(ctx, &id); err != nil {
		slog.WarnContext(ctx, "notify admins of agent line kicked failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}
	slog.InfoContext(ctx, "agent line disabled",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", id.String()),
	)
	writeAudit(ctx, r, "agent_line.disable", "agent_line", id.String(), before, nil)
	httpx.NoContent(w)
}

// PurgeAgentLineReq is the JSON body for POST /admin/agent-lines/{id}/purge.
// The caller must echo the agent line's code as a second-factor confirmation.
type PurgeAgentLineReq struct {
	ConfirmCode string `json:"confirm_code"`
}

// PurgeAgentLine HARD-deletes an agent line and everything beneath it:
// service_access_log rows, users (cascades to user_service_access),
// admin_users scoped to the line, and the agent_line row itself (cascades to
// agent_line_services). All work runs in a single transaction.
//
// This is irreversible and intentionally separate from the soft-disable
// DeleteAgentLine endpoint.
func (h *PlatformHandler) PurgeAgentLine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req PurgeAgentLineReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if strings.TrimSpace(req.ConfirmCode) == "" {
		httpx.Error(w, r, httpx.ErrBadRequest("confirm_code is required"))
		return
	}

	// Look up outside the tx so we can 404 cleanly and compare confirm_code.
	line, err := h.Queries.GetAgentLineByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (pre-purge) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}
	if req.ConfirmCode != line.Code {
		httpx.Error(w, r, httpx.ErrBadRequest("confirm_code does not match agent line code"))
		return
	}

	// Fire SSE kicks BEFORE the purge tx: once the user / admin rows are gone
	// the SELECT in NotifyUsersOfAgentLineKicked / NotifyAdminsOfAgentLineKicked
	// would find no targets. Using the pool directly (outside the tx) means
	// pg_notify delivers immediately; if the tx then fails, the worst case is
	// a spurious kick — the client's /me re-probe will still return sensible
	// state.
	if err := h.Queries.NotifyUsersOfAgentLineKicked(ctx, &id); err != nil {
		slog.WarnContext(ctx, "notify users of agent line kicked (purge) failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}
	if err := h.Queries.NotifyAdminsOfAgentLineKicked(ctx, &id); err != nil {
		slog.WarnContext(ctx, "notify admins of agent line kicked (purge) failed",
			slog.String("agent_line_id", id.String()),
			slog.Any("err", err),
		)
	}

	tx, err := h.Pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		slog.ErrorContext(ctx, "begin tx (purge agent line) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := h.Queries.WithTx(tx)
	agentLineIDPtr := &id

	// 1. Clear audit log (RESTRICT FK blocks later deletes otherwise).
	if err := qtx.DeleteServiceAccessLogsByAgentLine(ctx, id); err != nil {
		slog.ErrorContext(ctx, "delete access logs (purge) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}
	// 2. Delete users (cascades to user_service_access).
	if err := qtx.DeleteUsersByAgentLine(ctx, agentLineIDPtr); err != nil {
		slog.ErrorContext(ctx, "delete users (purge) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}
	// 3. Delete admin accounts scoped to this agent line.
	if err := qtx.DeleteAdminUsersByAgentLine(ctx, agentLineIDPtr); err != nil {
		slog.ErrorContext(ctx, "delete admin users (purge) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}
	// 4. Delete the agent line itself (cascades to agent_line_services).
	if err := qtx.HardDeleteAgentLine(ctx, id); err != nil {
		slog.ErrorContext(ctx, "hard delete agent line (purge) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}

	if err := tx.Commit(ctx); err != nil {
		slog.ErrorContext(ctx, "commit tx (purge agent line) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to purge agent line"))
		return
	}

	slog.InfoContext(ctx, "agent line purged",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", id.String()),
		slog.String("code", line.Code),
	)
	writeAudit(ctx, r, "agent_line.purge", "agent_line", id.String(), line, nil)
	httpx.NoContent(w)
}

// ---------- entitlement endpoints ----------

// ListAgentLineEntitlements returns the services entitled to an agent line,
// joined with the service catalog row for convenience.
func (h *PlatformHandler) ListAgentLineEntitlements(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if _, err := h.Queries.GetAgentLineByID(ctx, id); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (entitlements) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list entitlements"))
		return
	}

	rows, err := h.Queries.ListAgentLineServices(ctx, id)
	if err != nil {
		slog.ErrorContext(ctx, "list agent line entitlements failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list entitlements"))
		return
	}
	flat := make([]sqlcgen.AgentLineService, 0, len(rows))
	for _, row := range rows {
		flat = append(flat, row.AgentLineService)
	}
	httpx.JSON(w, r, http.StatusOK, map[string]any{"data": flat})
}

// UpsertAgentLineEntitlement grants or updates an entitlement row.
// Also serves as GrantAgentLineService for the router's existing route name.
func (h *PlatformHandler) UpsertAgentLineEntitlement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	agentLineID, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req UpsertEntitlementReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	var serviceID uuid.UUID
	if raw := chi.URLParam(r, "serviceID"); raw != "" {
		serviceID, err = uuid.Parse(raw)
		if err != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("serviceID must be a uuid"))
			return
		}
	} else {
		serviceID, err = req.validate()
		if err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if req.Notes != nil && len(*req.Notes) > 1024 {
		httpx.Error(w, r, httpx.ErrBadRequest("notes must be at most 1024 chars"))
		return
	}

	// Verify both parent rows exist so we surface 404 instead of an opaque FK
	// violation.
	if _, err := h.Queries.GetAgentLineByID(ctx, agentLineID); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (upsert entitlement) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to upsert entitlement"))
		return
	}
	if _, err := h.Queries.GetServiceByID(ctx, serviceID); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (upsert entitlement) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to upsert entitlement"))
		return
	}

	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	var grantedBy *uuid.UUID
	if adminID != uuid.Nil {
		grantedBy = &adminID
	}

	row, err := h.Queries.UpsertAgentLineService(ctx, sqlcgen.UpsertAgentLineServiceParams{
		AgentLineID: agentLineID,
		ServiceID:   serviceID,
		Enabled:     enabled,
		GrantedBy:   grantedBy,
		Notes:       textPtr(req.Notes),
	})
	if err != nil {
		slog.ErrorContext(ctx, "upsert agent line service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to upsert entitlement"))
		return
	}
	slog.InfoContext(ctx, "agent line entitlement upserted",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", agentLineID.String()),
		slog.String("service_id", serviceID.String()),
		slog.Bool("enabled", enabled),
	)
	// Distinguish first-grant vs. subsequent-update by inspecting granted_at:
	// an upsert that created the row has granted_at == created_at. This lets
	// the UI filter "new grants" separately from "toggle notes/enabled" edits.
	auditAction := "agent_line_service.update"
	if row.GrantedAt.Valid && row.CreatedAt.Valid && row.GrantedAt.Time.Equal(row.CreatedAt.Time) {
		auditAction = "agent_line_service.grant"
	}
	writeAudit(ctx, r, auditAction, "agent_line_service", row.ID.String(), nil, row)
	httpx.JSON(w, r, http.StatusOK, row)
}

// GrantAgentLineService is the legacy name used by the existing router for the
// upsert endpoint. It delegates to UpsertAgentLineEntitlement so we don't need
// to touch router.go.
func (h *PlatformHandler) GrantAgentLineService(w http.ResponseWriter, r *http.Request) {
	h.UpsertAgentLineEntitlement(w, r)
}

// RemoveAgentLineEntitlement deletes an entitlement row.
func (h *PlatformHandler) RemoveAgentLineEntitlement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	agentLineID, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	serviceID, err := parsePlatformID(r, "serviceID")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if err := h.Queries.DeleteAgentLineService(ctx, sqlcgen.DeleteAgentLineServiceParams{
		AgentLineID: agentLineID,
		ServiceID:   serviceID,
	}); err != nil {
		slog.ErrorContext(ctx, "delete agent line service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to remove entitlement"))
		return
	}
	slog.InfoContext(ctx, "agent line entitlement removed",
		slog.String("admin_id", adminID.String()),
		slog.String("agent_line_id", agentLineID.String()),
		slog.String("service_id", serviceID.String()),
	)
	writeAudit(ctx, r, "agent_line_service.remove", "agent_line_service", "", nil, map[string]any{
		"agent_line_id": agentLineID.String(),
		"service_id":    serviceID.String(),
	})
	httpx.NoContent(w)
}
