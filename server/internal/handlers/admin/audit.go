package admin

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/agentline"
	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---- Audit log DTOs ---------------------------------------------------------

// accessLogView is the flattened shape sent to the frontend. The generated
// sqlc row uses sqlc.embed so it serialises the log under a nested key; this
// wrapper flattens it so clients don't have to reach into ".service_access_log".
type accessLogView struct {
	ID              string    `json:"id"`
	UserID          string    `json:"user_id"`
	AgentLineID     string    `json:"agent_line_id"`
	ServiceID       string    `json:"service_id"`
	LaunchedAt      time.Time `json:"launched_at"`
	IP              *string   `json:"ip"`
	UserAgent       *string   `json:"user_agent"`
	Success         bool      `json:"success"`
	ErrorCode       *string   `json:"error_code"`
	ErrorMsg        *string   `json:"error_msg"`
	SSOMode         string    `json:"sso_mode"`
	UserDisplayName string    `json:"user_display_name"`
	UserLineUserID  string    `json:"user_line_user_id"`
	AgentLineCode   string    `json:"agent_line_code"`
	AgentLineName   string    `json:"agent_line_name"`
	ServiceCode     string    `json:"service_code"`
	ServiceName     string    `json:"service_name"`
}

func toAccessLogView(row sqlcgen.ListServiceAccessLogsRow) accessLogView {
	out := accessLogView{
		ID:              strconv.FormatInt(row.ServiceAccessLog.ID, 10),
		UserID:          row.ServiceAccessLog.UserID.String(),
		AgentLineID:     row.ServiceAccessLog.AgentLineID.String(),
		ServiceID:       row.ServiceAccessLog.ServiceID.String(),
		LaunchedAt:      row.ServiceAccessLog.LaunchedAt.Time,
		Success:         row.ServiceAccessLog.Success,
		SSOMode:         row.ServiceSsoMode,
		UserDisplayName: row.UserDisplayName,
		UserLineUserID:  row.UserLineUserID,
		AgentLineCode:   row.AgentLineCode,
		AgentLineName:   row.AgentLineName,
		ServiceCode:     row.ServiceCode,
		ServiceName:     row.ServiceName,
	}
	if row.ServiceAccessLog.Ip != nil {
		s := row.ServiceAccessLog.Ip.String()
		out.IP = &s
	}
	if row.ServiceAccessLog.UserAgent.Valid {
		s := row.ServiceAccessLog.UserAgent.String
		out.UserAgent = &s
	}
	if row.ServiceAccessLog.ErrorCode.Valid {
		s := row.ServiceAccessLog.ErrorCode.String
		out.ErrorCode = &s
	}
	if row.ServiceAccessLog.ErrorMsg.Valid {
		s := row.ServiceAccessLog.ErrorMsg.String
		out.ErrorMsg = &s
	}
	return out
}

// ---- Cursor encoding --------------------------------------------------------

// accessLogCursor is the (launched_at, id) pair encoded into the next_cursor
// string. Encoded as base64("<rfc3339Nano>|<id>").
type accessLogCursor struct {
	LaunchedAt time.Time
	ID         int64
}

func encodeAccessLogCursor(c accessLogCursor) string {
	raw := c.LaunchedAt.UTC().Format(time.RFC3339Nano) + "|" + strconv.FormatInt(c.ID, 10)
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeAccessLogCursor(raw string) (accessLogCursor, error) {
	if raw == "" {
		return accessLogCursor{}, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return accessLogCursor{}, errors.New("invalid cursor")
	}
	parts := strings.SplitN(string(b), "|", 2)
	if len(parts) != 2 {
		return accessLogCursor{}, errors.New("invalid cursor")
	}
	t, err := time.Parse(time.RFC3339Nano, parts[0])
	if err != nil {
		return accessLogCursor{}, errors.New("invalid cursor")
	}
	id, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil {
		return accessLogCursor{}, errors.New("invalid cursor")
	}
	return accessLogCursor{LaunchedAt: t, ID: id}, nil
}

// ---- Filter parsing ---------------------------------------------------------

// accessLogFilters are the query-string filters shared by both platform and
// agent-line handlers. agent_line_id is intentionally excluded here — each
// scope pins it differently.
type accessLogFilters struct {
	UserID    *uuid.UUID
	ServiceID *uuid.UUID
	Success   pgtype.Bool
	SSOMode   sqlcgen.NullSsoMode
	FromTs    pgtype.Timestamptz
	ToTs      pgtype.Timestamptz
	Cursor    accessLogCursor
	Limit     int32
}

const (
	accessLogDefaultLimit = 50
	accessLogMaxLimit     = 200
)

func parseAccessLogFilters(r *http.Request) (accessLogFilters, error) {
	q := r.URL.Query()
	out := accessLogFilters{Limit: accessLogDefaultLimit}

	if raw := strings.TrimSpace(q.Get("user_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid user_id")
		}
		out.UserID = &id
	}
	if raw := strings.TrimSpace(q.Get("service_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid service_id")
		}
		out.ServiceID = &id
	}
	if raw := strings.TrimSpace(q.Get("success")); raw != "" && raw != "all" {
		switch raw {
		case "true", "success":
			out.Success = pgtype.Bool{Bool: true, Valid: true}
		case "false", "failure":
			out.Success = pgtype.Bool{Bool: false, Valid: true}
		default:
			return out, httpx.ErrBadRequest("success must be true|false|all")
		}
	}
	if raw := strings.TrimSpace(q.Get("sso_mode")); raw != "" {
		if !isValidSSOMode(raw) {
			return out, httpx.ErrBadRequest("invalid sso_mode")
		}
		out.SSOMode = sqlcgen.NullSsoMode{SsoMode: sqlcgen.SsoMode(raw), Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("from")); raw != "" {
		t, err := parseFilterTime(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid from (want RFC3339)")
		}
		out.FromTs = pgtype.Timestamptz{Time: t, Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("to")); raw != "" {
		t, err := parseFilterTime(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid to (want RFC3339)")
		}
		out.ToTs = pgtype.Timestamptz{Time: t, Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("cursor")); raw != "" {
		c, err := decodeAccessLogCursor(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid cursor")
		}
		out.Cursor = c
	}
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return out, httpx.ErrBadRequest("invalid limit")
		}
		if n > accessLogMaxLimit {
			n = accessLogMaxLimit
		}
		out.Limit = int32(n)
	}
	return out, nil
}

// parseFilterTime accepts RFC3339 timestamps and bare YYYY-MM-DD dates (treated
// as UTC midnight) so the date-picker on the frontend can submit either form.
func parseFilterTime(raw string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return t, nil
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t, nil
	}
	if t, err := time.Parse("2006-01-02", raw); err == nil {
		return t, nil
	}
	return time.Time{}, errors.New("invalid time")
}

// buildAccessLogParams composes the sqlc params from parsed filters and the
// caller-specific agent-line pin.
func buildAccessLogParams(f accessLogFilters, agentLinePin *uuid.UUID) sqlcgen.ListServiceAccessLogsParams {
	params := sqlcgen.ListServiceAccessLogsParams{
		AgentLineID: agentLinePin,
		UserID:      f.UserID,
		ServiceID:   f.ServiceID,
		Success:     f.Success,
		SsoMode:     f.SSOMode,
		FromTs:      f.FromTs,
		ToTs:        f.ToTs,
		Lim:         pgtype.Int4{Int32: f.Limit + 1, Valid: true},
	}
	if !f.Cursor.LaunchedAt.IsZero() {
		params.AfterTs = pgtype.Timestamptz{Time: f.Cursor.LaunchedAt, Valid: true}
		params.AfterID = pgtype.Int8{Int64: f.Cursor.ID, Valid: true}
	}
	return params
}

// runAccessLogListing executes the query, handles the limit+1 trick, and
// writes the response envelope.
func runAccessLogListing(ctx context.Context, w http.ResponseWriter, r *http.Request, q *sqlcgen.Queries, params sqlcgen.ListServiceAccessLogsParams, limit int32) {
	rows, err := q.ListServiceAccessLogs(ctx, params)
	if err != nil {
		slog.ErrorContext(ctx, "list access logs failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list access logs"))
		return
	}

	// limit+1 trick: if we got one extra row, there is a next page.
	var nextCursor string
	if int32(len(rows)) > limit {
		last := rows[limit-1]
		nextCursor = encodeAccessLogCursor(accessLogCursor{
			LaunchedAt: last.ServiceAccessLog.LaunchedAt.Time,
			ID:         last.ServiceAccessLog.ID,
		})
		rows = rows[:limit]
	}

	out := make([]accessLogView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toAccessLogView(row))
	}

	resp := map[string]any{
		"data":        out,
		"next_cursor": nullableString(nextCursor),
	}
	httpx.JSON(w, r, http.StatusOK, resp)
}

// nullableString returns nil when s is empty, matching the TS type
// `next_cursor: string | null`.
func nullableString(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// ---- Platform handler -------------------------------------------------------

// ListAccessLogs GET /api/v1/admin/audit/access-logs
// Platform scope: accepts an optional ?agent_line_id filter; if omitted, all
// agent lines are visible.
func (h *PlatformHandler) ListAccessLogs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	filters, err := parseAccessLogFilters(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var agentLinePin *uuid.UUID
	if raw := strings.TrimSpace(r.URL.Query().Get("agent_line_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			httpx.Error(w, r, httpx.ErrBadRequest("invalid agent_line_id"))
			return
		}
		agentLinePin = &id
	}

	params := buildAccessLogParams(filters, agentLinePin)
	runAccessLogListing(ctx, w, r, h.Queries, params, filters.Limit)
}

// ---- Agent-line handler -----------------------------------------------------

// ListAccessLogs GET /api/v1/admin/agent/audit/access-logs
// Agent-line scope: agent_line_id is forced from the auth context; callers
// must not pass it explicitly (400 if they do) to surface misuse loudly.
func (h *AgentLineHandler) ListAccessLogs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	_, agentLineID, err := resolveAgentLineScope(ctx)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if strings.TrimSpace(r.URL.Query().Get("agent_line_id")) != "" {
		httpx.Error(w, r, httpx.ErrBadRequest("agent_line_id is not allowed on this endpoint"))
		return
	}

	filters, err := parseAccessLogFilters(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	pin := agentLineID
	params := buildAccessLogParams(filters, &pin)
	runAccessLogListing(ctx, w, r, h.q(), params, filters.Limit)
}

// ---- Admin action audit (Phase 2) -------------------------------------------

// auditActionView is the flattened shape returned by ListAuditActions. JSONB
// columns (before / after) are re-decoded so the JSON encoder emits them as
// objects rather than base64-encoded byte arrays.
type auditActionView struct {
	ID               int64     `json:"id"`
	CreatedAt        time.Time `json:"created_at"`
	AdminID          string    `json:"admin_id"`
	AdminUsername    string    `json:"admin_username"`
	AdminDisplayName string    `json:"admin_display_name"`
	ActorScope       string    `json:"actor_scope"`
	AgentLineID      *string   `json:"agent_line_id"`
	AgentLineCode    *string   `json:"agent_line_code"`
	AgentLineName    *string   `json:"agent_line_name"`
	Action           string    `json:"action"`
	ResourceType     string    `json:"resource_type"`
	ResourceID       *string   `json:"resource_id"`
	Before           any       `json:"before"`
	After            any       `json:"after"`
	IP               *string   `json:"ip"`
	UserAgent        *string   `json:"user_agent"`
	RequestID        *string   `json:"request_id"`
}

func toAuditActionView(row sqlcgen.ListAdminActionAuditsRow) auditActionView {
	v := auditActionView{
		ID:               row.ID,
		CreatedAt:        row.CreatedAt.Time,
		AdminID:          row.AdminID.String(),
		AdminUsername:    row.AdminUsername,
		AdminDisplayName: row.AdminDisplayName,
		ActorScope:       row.ActorScope,
		Action:           row.Action,
		ResourceType:     row.ResourceType,
	}
	if row.AgentLineID != nil {
		s := row.AgentLineID.String()
		v.AgentLineID = &s
		if row.AgentLineCode != "" {
			code := row.AgentLineCode
			v.AgentLineCode = &code
		}
		if row.AgentLineName != "" {
			name := row.AgentLineName
			v.AgentLineName = &name
		}
	}
	if row.ResourceID.Valid {
		s := row.ResourceID.String
		v.ResourceID = &s
	}
	if len(row.Before) > 0 {
		var decoded any
		if err := json.Unmarshal(row.Before, &decoded); err == nil {
			v.Before = decoded
		}
	}
	if len(row.After) > 0 {
		var decoded any
		if err := json.Unmarshal(row.After, &decoded); err == nil {
			v.After = decoded
		}
	}
	if row.Ip != nil {
		s := row.Ip.String()
		v.IP = &s
	}
	if row.UserAgent.Valid {
		s := row.UserAgent.String
		v.UserAgent = &s
	}
	if row.RequestID.Valid {
		s := row.RequestID.String
		v.RequestID = &s
	}
	return v
}

// auditActionFilters bundles parsed query-string filters for ListAuditActions.
type auditActionFilters struct {
	AdminID     *uuid.UUID
	AgentLineID *uuid.UUID
	Action      pgtype.Text
	Since       pgtype.Timestamptz
	Until       pgtype.Timestamptz
	Limit       int32
	Offset      int32
}

const (
	auditActionDefaultLimit = 50
	auditActionMaxLimit     = 200
)

// parseAuditActionFilters reads the query params accepted by
// GET /api/v1/admin/audit/actions and returns a filter struct.
func parseAuditActionFilters(r *http.Request) (auditActionFilters, error) {
	q := r.URL.Query()
	out := auditActionFilters{Limit: auditActionDefaultLimit}

	if raw := strings.TrimSpace(q.Get("admin_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid admin_id")
		}
		out.AdminID = &id
	}
	if raw := strings.TrimSpace(q.Get("agent_line_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid agent_line_id")
		}
		out.AgentLineID = &id
	}
	if raw := strings.TrimSpace(q.Get("action")); raw != "" {
		if len(raw) > 128 {
			return out, httpx.ErrBadRequest("action must be at most 128 chars")
		}
		out.Action = pgtype.Text{String: raw, Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("since")); raw != "" {
		t, err := parseFilterTime(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid since (want RFC3339)")
		}
		out.Since = pgtype.Timestamptz{Time: t, Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("until")); raw != "" {
		t, err := parseFilterTime(raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid until (want RFC3339)")
		}
		out.Until = pgtype.Timestamptz{Time: t, Valid: true}
	}
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return out, httpx.ErrBadRequest("invalid limit")
		}
		if n > auditActionMaxLimit {
			n = auditActionMaxLimit
		}
		out.Limit = int32(n)
	}
	if raw := strings.TrimSpace(q.Get("offset")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return out, httpx.ErrBadRequest("invalid offset")
		}
		out.Offset = int32(n)
	}
	return out, nil
}

// ListAuditActions GET /api/v1/admin/audit/actions
//
// Platform-scope only. Returns a page of admin_action_audit rows plus the
// total count for the same filter set so the UI can render pagination. The
// router-level middleware already enforces ScopePlatform; we re-check here
// defensively so a router regression can't leak the full audit stream to
// agent-line admins.
func (h *PlatformHandler) ListAuditActions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// Defensive scope check. Router's RequireAdmin("platform") already gates
	// this, but duplicating it keeps the handler self-contained.
	admin, ok := auth.AdminFromContext(ctx)
	if !ok || admin == nil {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}
	if admin.Scope != string(agentline.ScopePlatform) {
		httpx.Error(w, r, httpx.ErrForbidden("platform scope required"))
		return
	}

	filters, err := parseAuditActionFilters(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	listParams := sqlcgen.ListAdminActionAuditsParams{
		AdminID:     filters.AdminID,
		AgentLineID: filters.AgentLineID,
		Action:      filters.Action,
		Since:       filters.Since,
		Until:       filters.Until,
		Off:         filters.Offset,
		Lim:         filters.Limit,
	}
	rows, err := h.Queries.ListAdminActionAudits(ctx, listParams)
	if err != nil {
		slog.ErrorContext(ctx, "list admin action audits failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list audit actions"))
		return
	}

	countParams := sqlcgen.CountAdminActionAuditsParams{
		AdminID:     filters.AdminID,
		AgentLineID: filters.AgentLineID,
		Action:      filters.Action,
		Since:       filters.Since,
		Until:       filters.Until,
	}
	total, err := h.Queries.CountAdminActionAudits(ctx, countParams)
	if err != nil {
		slog.ErrorContext(ctx, "count admin action audits failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to count audit actions"))
		return
	}

	out := make([]auditActionView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toAuditActionView(row))
	}

	httpx.JSON(w, r, http.StatusOK, map[string]any{
		"data":  out,
		"total": total,
	})
}
