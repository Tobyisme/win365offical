package admin

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---------- DTOs: admin-proxy grants ----------

// CreateGrantReq is the body for POST /admin/services/{id}/admin-grants.
// Identifies the agent line by UUID; the service id is taken from the URL.
type CreateGrantReq struct {
	AgentLineID string  `json:"agent_line_id"`
	Notes       *string `json:"notes,omitempty"`
}

func (req CreateGrantReq) validate() (uuid.UUID, error) {
	if strings.TrimSpace(req.AgentLineID) == "" {
		return uuid.Nil, httpx.ErrBadRequest("agent_line_id is required")
	}
	id, err := uuid.Parse(req.AgentLineID)
	if err != nil {
		return uuid.Nil, httpx.ErrBadRequest("agent_line_id must be a uuid")
	}
	if req.Notes != nil && len(*req.Notes) > 1024 {
		return uuid.Nil, httpx.ErrBadRequest("notes must be at most 1024 chars")
	}
	return id, nil
}

// ServiceAdminGrantView is the response shape for a single grant row with the
// joined agent line metadata. We flatten the sqlc embed because the frontend
// only needs a handful of agent-line fields (code/name/enabled) and having the
// whole nested object bloats the payload.
type ServiceAdminGrantView struct {
	ID            uuid.UUID          `json:"id"`
	ServiceID     uuid.UUID          `json:"service_id"`
	AgentLineID   uuid.UUID          `json:"agent_line_id"`
	AgentLineCode string             `json:"agent_line_code"`
	AgentLineName string             `json:"agent_line_name"`
	AgentEnabled  bool               `json:"agent_enabled"`
	GrantedBy     *uuid.UUID         `json:"granted_by"`
	GrantedAt     pgtype.Timestamptz `json:"granted_at"`
	Notes         pgtype.Text        `json:"notes"`
	CreatedAt     pgtype.Timestamptz `json:"created_at"`
	UpdatedAt     pgtype.Timestamptz `json:"updated_at"`
}

func toGrantView(row sqlcgen.ListServiceAdminGrantsByServiceRow) ServiceAdminGrantView {
	return ServiceAdminGrantView{
		ID:            row.ServiceAgentAdminGrant.ID,
		ServiceID:     row.ServiceAgentAdminGrant.ServiceID,
		AgentLineID:   row.ServiceAgentAdminGrant.AgentLineID,
		AgentLineCode: row.AgentLine.Code,
		AgentLineName: row.AgentLine.Name,
		AgentEnabled:  row.AgentLine.Enabled,
		GrantedBy:     row.ServiceAgentAdminGrant.GrantedBy,
		GrantedAt:     row.ServiceAgentAdminGrant.GrantedAt,
		Notes:         row.ServiceAgentAdminGrant.Notes,
		CreatedAt:     row.ServiceAgentAdminGrant.CreatedAt,
		UpdatedAt:     row.ServiceAgentAdminGrant.UpdatedAt,
	}
}

// ---------- handlers ----------

// ListServiceAdminGrants returns every agent line that has an admin-proxy grant
// for the given service. Shape:
//
//	{ "data": [ { service_id, agent_line_id, agent_line_code, ... } ] }
//
// Empty list (never nil) if there are no grants — clients can iterate
// unconditionally. 404 if the service itself is missing / soft-deleted.
func (h *PlatformHandler) ListServiceAdminGrants(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	serviceID, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// 404 the grants endpoint when the parent service doesn't exist so callers
	// don't get a confusing empty list for a typo'd ID.
	if _, err := h.Queries.GetServiceByID(ctx, serviceID); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (list grants) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list admin grants"))
		return
	}

	rows, err := h.Queries.ListServiceAdminGrantsByService(ctx, serviceID)
	if err != nil {
		slog.ErrorContext(ctx, "list service admin grants failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list admin grants"))
		return
	}
	views := make([]ServiceAdminGrantView, 0, len(rows))
	for _, row := range rows {
		views = append(views, toGrantView(row))
	}
	httpx.JSON(w, r, http.StatusOK, map[string]any{"data": views})
}

// CreateServiceAdminGrant upserts a grant row for (service_id, agent_line_id).
// Idempotent — re-POSTing for the same pair refreshes granted_at / granted_by
// and overwrites notes. Returns 201 with the sqlcgen row shape.
func (h *PlatformHandler) CreateServiceAdminGrant(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	serviceID, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req CreateGrantReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	agentLineID, err := req.validate()
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Surface 404s cleanly instead of relying on FK violation strings.
	svc, err := h.Queries.GetServiceByID(ctx, serviceID)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (create grant) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create admin grant"))
		return
	}
	// Guard against granting admin access to a service that isn't configured
	// for the proxy. Not a hard FK constraint, but a super-admin safety rail —
	// if has_agent_admin is false, the proxy middleware will deny anyway, so
	// we prevent a misleading "granted but useless" row.
	if !svc.HasAgentAdmin {
		httpx.Error(w, r, httpx.ErrBadRequest("service has_agent_admin is false; enable it before granting"))
		return
	}
	if _, err := h.Queries.GetAgentLineByID(ctx, agentLineID); err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
			return
		}
		slog.ErrorContext(ctx, "get agent line (create grant) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create admin grant"))
		return
	}

	var grantedBy *uuid.UUID
	if adminID != uuid.Nil {
		id := adminID
		grantedBy = &id
	}

	row, err := h.Queries.UpsertServiceAdminGrant(ctx, sqlcgen.UpsertServiceAdminGrantParams{
		AgentLineID: agentLineID,
		ServiceID:   serviceID,
		GrantedBy:   grantedBy,
		Notes:       textPtr(req.Notes),
	})
	if err != nil {
		slog.ErrorContext(ctx, "upsert service admin grant failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create admin grant"))
		return
	}
	slog.InfoContext(ctx, "service admin grant upserted",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", serviceID.String()),
		slog.String("agent_line_id", agentLineID.String()),
	)
	// Distinguish a brand-new grant from a notes update the same way we do for
	// agent_line_service: granted_at == created_at means this was an insert.
	action := "service_admin_grant.update"
	if row.GrantedAt.Valid && row.CreatedAt.Valid && row.GrantedAt.Time.Equal(row.CreatedAt.Time) {
		action = "service_admin_grant.create"
	}
	writeAudit(ctx, r, action, "service_admin_grant", row.ID.String(), nil, row)
	httpx.JSON(w, r, http.StatusCreated, row)
}

// DeleteServiceAdminGrant removes a grant row. Idempotent: 204 on both
// delete-of-existing and delete-of-missing, matching the feel of DELETE
// /agent-lines/{id}/services/{serviceID}.
func (h *PlatformHandler) DeleteServiceAdminGrant(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	serviceID, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	agentLineID, err := parsePlatformID(r, "agent_line_id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if err := h.Queries.DeleteServiceAdminGrant(ctx, sqlcgen.DeleteServiceAdminGrantParams{
		AgentLineID: agentLineID,
		ServiceID:   serviceID,
	}); err != nil {
		slog.ErrorContext(ctx, "delete service admin grant failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete admin grant"))
		return
	}
	slog.InfoContext(ctx, "service admin grant removed",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", serviceID.String()),
		slog.String("agent_line_id", agentLineID.String()),
	)
	writeAudit(ctx, r, "service_admin_grant.delete", "service_admin_grant", "", nil, map[string]any{
		"service_id":    serviceID.String(),
		"agent_line_id": agentLineID.String(),
	})
	httpx.NoContent(w)
}
