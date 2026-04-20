package admin

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/app"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// AgentLineHandler groups all agent_line-scope admin endpoints — the surface
// an agent uses to manage their own users and service entitlements. Every
// handler on this type MUST enforce single-agent-line isolation; see
// resolveAgentLineScope + the filter comments on each handler.
//
// The handler keeps an optional per-instance *sqlcgen.Queries for unit tests
// that want to inject a fake (tests can construct the handler with a
// transaction-scoped Queries). In production we always fall back to
// app.Queries so request paths share the process-wide pool/prepared cache.
type AgentLineHandler struct {
	Pool    *pgxpool.Pool
	Queries *sqlcgen.Queries
}

// NewAgentLineHandler constructs an AgentLineHandler. We keep the pool on the
// struct so tests can still wire their own Queries; handlers themselves read
// through q() which prefers the per-instance Queries but falls back to the
// global app.Queries installed by main.go.
func NewAgentLineHandler(pool *pgxpool.Pool) *AgentLineHandler {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	return &AgentLineHandler{Pool: pool, Queries: q}
}

// q returns the effective Queries instance. Prefers per-handler overrides (for
// tests), otherwise defers to the process-wide app.Queries.
func (h *AgentLineHandler) q() *sqlcgen.Queries {
	if h != nil && h.Queries != nil {
		return h.Queries
	}
	return app.Queries
}

// rfc3339Nano is the cursor wire format used by list endpoints.
const rfc3339Nano = "2006-01-02T15:04:05.999999999Z07:00"

// ---- Users ------------------------------------------------------------------

// ListUsers GET /api/v1/admin/users?q=&status=&cursor=&limit=
// Returns users scoped to the caller's agent line only.
func (h *AgentLineHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	lp, err := parseListParams(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var search pgtype.Text
	if q := r.URL.Query().Get("q"); q != "" {
		search = pgtype.Text{String: q, Valid: true}
	}

	var enabled pgtype.Bool
	switch r.URL.Query().Get("status") {
	case "enabled":
		enabled = pgtype.Bool{Bool: true, Valid: true}
	case "disabled":
		enabled = pgtype.Bool{Bool: false, Valid: true}
	case "", "all":
		// leave invalid → NULL filter
	default:
		httpx.Error(w, r, httpx.ErrBadRequest("status must be enabled|disabled"))
		return
	}

	rows, err := h.q().ListUsersByAgentLine(ctx, sqlcgen.ListUsersByAgentLineParams{
		AgentLineID:     &agentLineID,
		Search:          search,
		Enabled:         enabled,
		CursorCreatedAt: lp.Cursor,
		Lim:             lp.Limit,
	})
	if err != nil {
		slog.ErrorContext(ctx, "list users failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("list users"))
		return
	}

	var nextCursor string
	if lp.Limit.Valid && int32(len(rows)) == lp.Limit.Int32 && len(rows) > 0 {
		nextCursor = rows[len(rows)-1].CreatedAt.Time.Format(rfc3339Nano)
	}

	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{
		"data":        rows,
		"next_cursor": nextCursor,
	})
}

// GetUser GET /api/v1/admin/users/{id}
func (h *AgentLineHandler) GetUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	user, err := h.loadUserInScope(ctx, userID, agentLineID)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, user)
}

// UpdateUser PATCH /api/v1/admin/users/{id}
// Body: { "enabled": true|false }. Only the `enabled` field is mutable for
// agent-line admins; LIFF-managed fields stay read-only here.
func (h *AgentLineHandler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req UpdateUserReq
	if err := decodeJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if req.Enabled == nil {
		httpx.Error(w, r, httpx.ErrBadRequest("enabled field is required"))
		return
	}

	// Scope check FIRST so we return 404 without mutating anything. The
	// returned row doubles as our before-snapshot for the audit log.
	beforeUser, err := h.loadUserInScope(ctx, userID, agentLineID)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if *req.Enabled {
		err = h.q().EnableUser(ctx, userID)
	} else {
		err = h.q().DisableUser(ctx, userID)
	}
	if err != nil {
		slog.ErrorContext(ctx, "toggle user enabled failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("update user"))
		return
	}

	user, err := h.q().GetUserByID(ctx, userID)
	if err != nil {
		slog.ErrorContext(ctx, "re-read user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("update user"))
		return
	}
	// SSE kick on enabled true→false transition so any live LIFF tab for this
	// user gets the disabled modal without waiting on page-nav re-probing.
	if !*req.Enabled && beforeUser.Enabled {
		notifyUserKicked(ctx, userID)
	}
	writeAudit(ctx, r, "user.update", "user", userID.String(), beforeUser, user)
	httpx.JSON(w, r, http.StatusOK, user)
}

// DisableUser DELETE /api/v1/admin/users/{id}
// Soft-delete → just disables the user. Equivalent to PATCH enabled=false.
func (h *AgentLineHandler) DisableUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	beforeUser, err := h.loadUserInScope(ctx, userID, agentLineID)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if err := h.q().DisableUser(ctx, userID); err != nil {
		slog.ErrorContext(ctx, "disable user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("disable user"))
		return
	}
	// Defence-in-depth: wipe the user's refresh tokens so a disabled user
	// can't extend their session past the 30-min access-token TTL. Log on
	// error but don't fail — the disable itself already succeeded.
	if err := h.q().RevokeAllUserRefreshTokens(ctx, userID); err != nil {
		slog.ErrorContext(ctx, "revoke user refresh tokens (agent disable) failed",
			slog.String("user_id", userID.String()),
			slog.Any("err", err),
		)
	}
	notifyUserKicked(ctx, userID)
	writeAudit(ctx, r, "user.disable", "user", userID.String(), beforeUser, nil)
	httpx.NoContent(w)
}

// agentServiceView is the narrowed projection of a service catalog row exposed
// to agent-line admins. Only fields safe for tenant-level visibility are
// listed — critically, sso_secret is deliberately NOT included. The platform
// super-admin API still returns the full sqlcgen.Service; this DTO is scoped
// to the agent_line surface.
type agentServiceView struct {
	ID          uuid.UUID   `json:"id"`
	Code        string      `json:"code"`
	Name        string      `json:"name"`
	Description pgtype.Text `json:"description"`
	ServiceType string      `json:"service_type"`
	SsoMode     string      `json:"sso_mode"`
	LaunchUrl   string      `json:"launch_url"`
	IconUrl     pgtype.Text `json:"icon_url"`
	Enabled     bool        `json:"enabled"`
	SortOrder   int32       `json:"sort_order"`
	CreatedAt   pgtype.Timestamptz `json:"created_at"`
	UpdatedAt   pgtype.Timestamptz `json:"updated_at"`
	Maintenance bool        `json:"maintenance"`
}

// toAgentServiceView strips sso_secret (and any other platform-only field that
// may be added later) from a sqlcgen.Service before handing it to agent-line
// callers.
func toAgentServiceView(s sqlcgen.Service) agentServiceView {
	return agentServiceView{
		ID:          s.ID,
		Code:        s.Code,
		Name:        s.Name,
		Description: s.Description,
		ServiceType: string(s.ServiceType),
		SsoMode:     string(s.SsoMode),
		LaunchUrl:   s.LaunchUrl,
		IconUrl:     s.IconUrl,
		Enabled:     s.Enabled,
		SortOrder:   s.SortOrder,
		CreatedAt:   s.CreatedAt,
		UpdatedAt:   s.UpdatedAt,
		Maintenance: s.Maintenance,
	}
}

// toAgentServiceViews maps a slice of services through toAgentServiceView.
func toAgentServiceViews(svcs []sqlcgen.Service) []agentServiceView {
	out := make([]agentServiceView, len(svcs))
	for i, s := range svcs {
		out[i] = toAgentServiceView(s)
	}
	return out
}

// ListAgentLineServices GET /api/v1/admin/agent/services
// Returns the catalog of services this agent line is currently granted (and
// that are still platform-enabled). Used by the agent-line admin UI to build
// the per-user entitlement matrix without typing UUIDs.
//
// Response is filtered through agentServiceView so sso_secret never leaves the
// platform surface.
func (h *AgentLineHandler) ListAgentLineServices(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	rows, err := h.q().ListEnabledServicesForAgentLine(ctx, agentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "list agent line services failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("list services"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{"data": toAgentServiceViews(rows)})
}

// adminProxyServiceView is the narrow projection returned to the agent admin
// UI for services the caller's agent line can administer via the upstream
// proxy. Only fields needed to render the sidebar entry (icon + label +
// ordering) are included. Critically:
//
//   - agent_admin_base_url and agent_admin_auth_token are NEVER exposed — both
//     are server-side secrets used only by the proxy middleware to forward
//     admin calls. Leaking them would let the browser bypass the proxy.
//   - sso_secret is also omitted (same reasoning as agentServiceView).
//
// Keep this DTO tight: the frontend should not grow a dependency on fields it
// doesn't strictly need, so the blast radius of future schema changes stays
// small.
type adminProxyServiceView struct {
	ID        uuid.UUID `json:"id"`
	Code      string    `json:"code"`
	Name      string    `json:"name"`
	IconURL   string    `json:"icon_url"`
	SortOrder int32     `json:"sort_order"`
}

// ListMyAdminServices GET /api/agent/me/services
//
// Returns the services the logged-in agent admin can administer via the
// upstream admin-proxy. Derived from service_agent_admin_grants joined to
// services where has_agent_admin=true AND deleted_at IS NULL (see
// ListServiceAdminGrantsByAgentLine). Used by AgentShell to render the
// "管理服務" sidebar section.
//
// Scope: auth.RequireAdmin("agent_line") is already on the route; the handler
// still calls resolveAgentLineScope to double-check the admin token's bound
// agent line matches the subdomain-resolved one (defence in depth — any
// future middleware regression fails closed here instead of leaking grants
// across tenants).
//
// The response intentionally strips agent_admin_base_url / auth_token; the
// frontend must route admin traffic through /api/agent/services/:code/* so
// the Go backend can inject those secrets.
func (h *AgentLineHandler) ListMyAdminServices(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	rows, err := h.q().ListServiceAdminGrantsByAgentLine(ctx, agentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "list admin-proxy services failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("list services"))
		return
	}

	out := make([]adminProxyServiceView, 0, len(rows))
	for _, row := range rows {
		out = append(out, adminProxyServiceView{
			ID:        row.Service.ID,
			Code:      row.Service.Code,
			Name:      row.Service.Name,
			IconURL:   pgTextToString(row.Service.IconUrl),
			SortOrder: row.Service.SortOrder,
		})
	}
	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{"services": out})
}

// pgTextToString returns the text value or an empty string when NULL. Avoids
// leaking `{"icon_url":null}` which the frontend would then have to
// special-case — all other *_url fields on the agent surface are always
// strings.
func pgTextToString(t pgtype.Text) string {
	if !t.Valid {
		return ""
	}
	return t.String
}

// ---- User entitlements ------------------------------------------------------

// ListUserEntitlements GET /api/v1/admin/users/{id}/services
func (h *AgentLineHandler) ListUserEntitlements(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if _, err := h.loadUserInScope(ctx, userID, agentLineID); err != nil {
		httpx.Error(w, r, err)
		return
	}

	rows, err := h.q().ListUserServiceAccess(ctx, userID)
	if err != nil {
		slog.ErrorContext(ctx, "list user entitlements failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("list entitlements"))
		return
	}
	// Flatten the JOIN result — the frontend only needs user_service_access
	// fields; service metadata is fetched separately via /admin/agent/services.
	out := make([]sqlcgen.UserServiceAccess, len(rows))
	for i, row := range rows {
		out[i] = row.UserServiceAccess
	}
	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{"data": out})
}

// UpsertUserEntitlement POST /api/v1/admin/users/{id}/services
//
// Enforces the two-level hierarchical whitelist:
//  1. User MUST belong to the caller's agent line (loadUserInScope).
//  2. Service MUST already be granted+enabled to the caller's agent line via
//     agent_line_services — platform-denied services stay denied to users
//     even if the agent-line admin tries to grant directly.
func (h *AgentLineHandler) UpsertUserEntitlement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req UpsertUserEntitlementReq
	if err := decodeJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if err := req.validate(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	if _, err := h.loadUserInScope(ctx, userID, agentLineID); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ok, err := h.q().IsServiceEnabledForAgentLine(ctx, sqlcgen.IsServiceEnabledForAgentLineParams{
		AgentLineID: agentLineID,
		ServiceID:   req.ServiceID,
	})
	if err != nil {
		slog.ErrorContext(ctx, "check agent line service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("check agent line service"))
		return
	}
	if !ok {
		httpx.Error(w, r, httpx.ErrForbidden("service not available to this agent line"))
		return
	}

	grantedBy := adminID
	out, err := h.q().UpsertUserServiceAccess(ctx, sqlcgen.UpsertUserServiceAccessParams{
		UserID:    userID,
		ServiceID: req.ServiceID,
		Enabled:   req.Enabled,
		GrantedBy: &grantedBy,
		ExpiresAt: expiresToPgTs(req.ExpiresAt),
		Notes:     notesToPgText(req.Notes),
	})
	if err != nil {
		slog.ErrorContext(ctx, "upsert user entitlement failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("grant user service"))
		return
	}
	writeAudit(ctx, r, "user_service.grant", "user_service_access", out.ID.String(), nil, out)
	httpx.JSON(w, r, http.StatusOK, out)
}

// GrantUserService is an alias for UpsertUserEntitlement — retained so the
// existing router keeps compiling while the route table is migrated to the
// new endpoint names defined in the spec.
func (h *AgentLineHandler) GrantUserService(w http.ResponseWriter, r *http.Request) {
	h.UpsertUserEntitlement(w, r)
}

// RemoveUserEntitlement DELETE /api/v1/admin/users/{id}/services/{serviceID}
func (h *AgentLineHandler) RemoveUserEntitlement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	userID, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	serviceID, err := parseUUIDParam(r, "serviceID")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if _, err := h.loadUserInScope(ctx, userID, agentLineID); err != nil {
		httpx.Error(w, r, err)
		return
	}

	if err := h.q().DeleteUserServiceAccess(ctx, sqlcgen.DeleteUserServiceAccessParams{
		UserID:    userID,
		ServiceID: serviceID,
	}); err != nil {
		slog.ErrorContext(ctx, "delete user entitlement failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("remove entitlement"))
		return
	}
	writeAudit(ctx, r, "user_service.remove", "user_service_access", "", nil, map[string]any{
		"user_id":    userID.String(),
		"service_id": serviceID.String(),
	})
	httpx.NoContent(w)
}

// ---- Activity + dashboard ---------------------------------------------------

// ListActivity GET /api/v1/admin/activity?user_id=&service_id=&cursor=&limit=
// Always scoped to the caller's agent line. If user_id is supplied the user
// must also belong to this agent line (else 404 to avoid enumeration).
func (h *AgentLineHandler) ListActivity(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	lp, err := parseListParams(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	serviceFilter := r.URL.Query().Get("service_id")

	if raw := r.URL.Query().Get("user_id"); raw != "" {
		userID, parseErr := uuid.Parse(raw)
		if parseErr != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("invalid user_id"))
			return
		}
		if _, err := h.loadUserInScope(ctx, userID, agentLineID); err != nil {
			httpx.Error(w, r, err)
			return
		}
		rows, err := h.q().ListRecentLogsByUser(ctx, sqlcgen.ListRecentLogsByUserParams{
			UserID:           userID,
			CursorLaunchedAt: lp.Cursor,
			Lim:              lp.Limit,
		})
		if err != nil {
			slog.ErrorContext(ctx, "list logs by user failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("list activity"))
			return
		}
		// Defensive cross-check: user_id alone wouldn't leak (user already
		// confirmed in-scope) but we still drop any anomalous rows whose
		// agent_line_id differs. This guards against data-races during admin
		// rebinds.
		rows = filterLogsByAgentLine(rows, agentLineID)
		rows = filterLogsByService(rows, serviceFilter)
		writeActivity(w, r, rows, lp.Limit)
		return
	}

	rows, err := h.q().ListRecentLogsByAgentLine(ctx, sqlcgen.ListRecentLogsByAgentLineParams{
		AgentLineID:      agentLineID,
		CursorLaunchedAt: lp.Cursor,
		Lim:              lp.Limit,
	})
	if err != nil {
		slog.ErrorContext(ctx, "list logs by agent line failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("list activity"))
		return
	}
	rows = filterLogsByService(rows, serviceFilter)
	writeActivity(w, r, rows, lp.Limit)
}

// AgentLineDashboard GET /api/v1/admin/dashboard
// Aggregate stats for the caller's agent line.
func (h *AgentLineHandler) AgentLineDashboard(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// user_count: count by listing with a generous cap. We lack a dedicated
	// COUNT query today; adding one would touch sqlcgen (banned). In the
	// expected scale this is fine and trivially replaceable later.
	allUsers, err := h.q().ListUsersByAgentLine(ctx, sqlcgen.ListUsersByAgentLineParams{
		AgentLineID: &agentLineID,
		Lim:         pgtype.Int4{Int32: 10000, Valid: true},
	})
	if err != nil {
		slog.ErrorContext(ctx, "dashboard count users failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("dashboard"))
		return
	}

	alServices, err := h.q().ListAgentLineServices(ctx, agentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "dashboard list services failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("dashboard"))
		return
	}
	activeCount := 0
	for _, s := range alServices {
		if s.AgentLineService.Enabled && s.Service.Enabled {
			activeCount++
		}
	}

	todayCount, err := h.q().CountLaunchesByAgentLineToday(ctx, agentLineID)
	if err != nil {
		slog.ErrorContext(ctx, "dashboard count launches failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("dashboard"))
		return
	}

	recent, err := h.q().ListRecentLogsByAgentLine(ctx, sqlcgen.ListRecentLogsByAgentLineParams{
		AgentLineID: agentLineID,
		Lim:         pgtype.Int4{Int32: 10, Valid: true},
	})
	if err != nil {
		slog.ErrorContext(ctx, "dashboard recent launches failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("dashboard"))
		return
	}

	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{
		"user_count":           len(allUsers),
		"active_service_count": activeCount,
		"today_launches":       todayCount,
		"recent_launches":      recent,
	})
}

// ---- Internals --------------------------------------------------------------

// loadUserInScope fetches a user by id and verifies it belongs to the caller's
// agent line. Returns httpx 404 on miss OR mismatch to avoid cross-tenant
// enumeration.
func (h *AgentLineHandler) loadUserInScope(ctx context.Context, userID, agentLineID uuid.UUID) (sqlcgen.User, error) {
	user, err := h.q().GetUserByID(ctx, userID)
	if err != nil {
		if errIsNoRows(err) {
			return sqlcgen.User{}, httpx.ErrNotFound("user not found")
		}
		slog.ErrorContext(ctx, "load user failed", slog.Any("err", err))
		return sqlcgen.User{}, httpx.ErrInternal("load user")
	}
	if user.AgentLineID == nil || *user.AgentLineID != agentLineID {
		// Cross-agent-line lookup (or unbound user) — masquerade as 404 so an
		// attacker can't discover another tenant's user ids.
		return sqlcgen.User{}, httpx.ErrNotFound("user not found")
	}
	return user, nil
}

// filterLogsByService keeps only logs whose service_id matches the raw query
// param (if any). Raw invalid UUIDs cause the filter to drop everything —
// callers validate upstream if they want a 400 instead.
func filterLogsByService(rows []sqlcgen.ServiceAccessLog, raw string) []sqlcgen.ServiceAccessLog {
	if raw == "" {
		return rows
	}
	want, err := uuid.Parse(raw)
	if err != nil {
		return rows[:0]
	}
	out := rows[:0]
	for _, r := range rows {
		if r.ServiceID == want {
			out = append(out, r)
		}
	}
	return out
}

// filterLogsByAgentLine is a defensive safety net: the underlying queries
// already filter by agent_line_id, but we double-check so a future query
// regression can't leak rows across tenants.
func filterLogsByAgentLine(rows []sqlcgen.ServiceAccessLog, agentLineID uuid.UUID) []sqlcgen.ServiceAccessLog {
	out := rows[:0]
	for _, r := range rows {
		if r.AgentLineID == agentLineID {
			out = append(out, r)
		}
	}
	return out
}

// writeActivity emits the list response with a next_cursor when a full page
// was returned.
func writeActivity(w http.ResponseWriter, r *http.Request, rows []sqlcgen.ServiceAccessLog, lim pgtype.Int4) {
	var nextCursor string
	if lim.Valid && int32(len(rows)) == lim.Int32 && len(rows) > 0 {
		nextCursor = rows[len(rows)-1].LaunchedAt.Time.Format(rfc3339Nano)
	}
	httpx.JSON(w, r, http.StatusOK, map[string]interface{}{
		"data":        rows,
		"next_cursor": nextCursor,
	})
}
