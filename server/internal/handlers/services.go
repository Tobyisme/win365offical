package handlers

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ServicesHandler implements the user-facing service catalog + launch flow.
//
// Three-layer whitelist: a service is available to a user only when
//   (1) services.enabled                            — catalog layer
//   (2) agent_line_services.enabled for their line  — agent layer
//   (3) user_service_access.enabled (+ not expired) — user layer
type ServicesHandler struct {
	Queries    *sqlcgen.Queries
	JWT        *auth.JWTManager
	HMACSecret []byte
}

// NewServicesHandler constructs a ServicesHandler. HMACSecret is used for the
// signed_url SSO mode; when empty the handler falls back to an empty key.
func NewServicesHandler(pool *pgxpool.Pool, jwtm *auth.JWTManager, hmacSecret []byte) *ServicesHandler {
	return &ServicesHandler{
		Queries:    sqlcgen.New(pool),
		JWT:        jwtm,
		HMACSecret: hmacSecret,
	}
}

// --- response DTOs ----------------------------------------------------------

type serviceView struct {
	ID           uuid.UUID `json:"id"`
	Code         string    `json:"code"`
	Name         string    `json:"name"`
	Description  string    `json:"description"`
	IconURL      string    `json:"icon_url"`
	ServiceType  string    `json:"service_type"`
	EnabledForMe bool      `json:"enabled_for_me"`
	Maintenance  bool      `json:"maintenance"`
}

type listServicesResp struct {
	Data []serviceView `json:"data"`
}

type launchResp struct {
	LaunchURL string `json:"launch_url"`
}

// --- helpers ---------------------------------------------------------------

// loadUserAllow builds the set of service IDs the user has active entitlement
// for (user_service_access.enabled and not expired). Used by List to annotate
// each agent-line service with a per-user flag.
func (h *ServicesHandler) loadUserAllow(
	ctx context.Context,
	userID uuid.UUID,
) (map[uuid.UUID]bool, error) {
	rows, err := h.Queries.ListUserServiceAccess(ctx, userID)
	if err != nil {
		return nil, err
	}
	allow := make(map[uuid.UUID]bool, len(rows))
	for _, row := range rows {
		if !row.UserServiceAccess.Enabled {
			continue
		}
		if row.UserServiceAccess.ExpiresAt.Valid &&
			row.UserServiceAccess.ExpiresAt.Time.Before(nowUTC()) {
			continue
		}
		allow[row.Service.ID] = true
	}
	return allow, nil
}

// --- List -------------------------------------------------------------------

// List returns every service the user's agent line currently offers (both
// catalog-enabled and agent_line-enabled), each annotated with whether the
// bound user has personally been granted access (user_service_access).
//
// The LIFF UI renders the full agent-line catalog so members can see what's
// available; un-granted entries surface a "聯繫代理開通" CTA instead of
// launching. Services the agent line doesn't offer are never returned — we
// don't leak the platform-wide catalog to users.
func (h *ServicesHandler) List(w http.ResponseWriter, r *http.Request) {
	ident, ok := auth.UserFromContext(r.Context())
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}
	if ident.AgentLineID == nil {
		httpx.Error(w, r, httpx.ErrForbidden("user not bound to an agent line"))
		return
	}

	agentRows, err := h.Queries.ListAgentLineServices(r.Context(), *ident.AgentLineID)
	if err != nil {
		slog.ErrorContext(r.Context(), "list agent-line services failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("catalog unavailable"))
		return
	}

	userAllow, err := h.loadUserAllow(r.Context(), ident.ID)
	if err != nil {
		slog.ErrorContext(r.Context(), "load user entitlements failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("catalog unavailable"))
		return
	}

	out := make([]serviceView, 0, len(agentRows))
	for _, row := range agentRows {
		if !row.AgentLineService.Enabled || !row.Service.Enabled {
			continue
		}
		svc := row.Service
		out = append(out, serviceView{
			ID:           svc.ID,
			Code:         svc.Code,
			Name:         svc.Name,
			Description:  pgTextValue(svc.Description),
			IconURL:      pgTextValue(svc.IconUrl),
			ServiceType:  string(svc.ServiceType),
			EnabledForMe: userAllow[svc.ID],
			Maintenance:  svc.Maintenance,
		})
	}
	httpx.JSON(w, r, http.StatusOK, listServicesResp{Data: out})
}

// --- Launch -----------------------------------------------------------------

// Launch validates the three-layer whitelist for the target service and
// returns a mode-specific launch URL. Every outcome (success or failure) is
// recorded in service_access_log so admins can audit access attempts.
func (h *ServicesHandler) Launch(w http.ResponseWriter, r *http.Request) {
	ident, ok := auth.UserFromContext(r.Context())
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}
	if ident.AgentLineID == nil {
		httpx.Error(w, r, httpx.ErrForbidden("user not bound to an agent line"))
		return
	}

	svcID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("invalid service id"))
		return
	}

	service, err := h.Queries.GetServiceByID(r.Context(), svcID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(r.Context(), "get service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("lookup failed"))
		return
	}
	if !service.Enabled {
		h.logAccess(r, ident, service, false, "SERVICE_DISABLED", "catalog disabled")
		httpx.Error(w, r, httpx.ErrForbidden("FORBIDDEN"))
		return
	}
	if service.Maintenance {
		h.logAccess(r, ident, service, false, "SERVICE_MAINTENANCE", "catalog under maintenance")
		httpx.Error(w, r, httpx.ErrForbidden("SERVICE_MAINTENANCE"))
		return
	}

	// Agent-line layer.
	agentOK, err := h.Queries.IsServiceEnabledForAgentLine(r.Context(),
		sqlcgen.IsServiceEnabledForAgentLineParams{
			AgentLineID: *ident.AgentLineID,
			ServiceID:   service.ID,
		})
	if err != nil {
		slog.ErrorContext(r.Context(), "agent allow check failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
		return
	}
	if !agentOK {
		h.logAccess(r, ident, service, false, "AGENT_LINE_DENIED", "agent line not entitled")
		httpx.Error(w, r, httpx.ErrForbidden("FORBIDDEN"))
		return
	}

	// User layer.
	userOK, err := h.Queries.IsServiceEnabledForUser(r.Context(),
		sqlcgen.IsServiceEnabledForUserParams{
			UserID:    ident.ID,
			ServiceID: service.ID,
		})
	if err != nil {
		slog.ErrorContext(r.Context(), "user allow check failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("authorization check failed"))
		return
	}
	if !userOK {
		h.logAccess(r, ident, service, false, "USER_DENIED", "user not entitled")
		httpx.Error(w, r, httpx.ErrForbidden("FORBIDDEN"))
		return
	}

	// Load the user row for the SSO claim enrichment (name etc).
	user, err := h.Queries.GetUserByID(r.Context(), ident.ID)
	if err != nil {
		slog.ErrorContext(r.Context(), "get user failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("lookup failed"))
		return
	}

	agentCode, agentName := "", ""
	if al, err := h.Queries.GetAgentLineByID(r.Context(), *ident.AgentLineID); err == nil {
		agentCode, agentName = al.Code, al.Name
	}

	launchURL, err := BuildSSOURL(ssoContext{
		User:          user,
		Service:       service,
		AgentLineCode: agentCode,
		AgentLineName: agentName,
		JWT:           h.JWT,
		HMACSecret:    h.HMACSecret,
	})
	if err != nil {
		slog.ErrorContext(r.Context(), "build sso url failed", slog.Any("err", err))
		h.logAccess(r, ident, service, false, "SSO_BUILD_FAILED", err.Error())
		httpx.Error(w, r, httpx.ErrInternal("failed to build launch url"))
		return
	}

	h.logAccess(r, ident, service, true, "", "")
	httpx.JSON(w, r, http.StatusOK, launchResp{LaunchURL: launchURL})
}

// logAccess persists a service_access_log row and swallows failures — audit
// logging must never block the critical path (we already have slog.Error for
// on-call visibility).
func (h *ServicesHandler) logAccess(
	r *http.Request,
	ident *auth.UserIdentity,
	svc sqlcgen.Service,
	success bool,
	errorCode, errorMsg string,
) {
	if ident == nil || ident.AgentLineID == nil {
		return
	}
	ip := clientIP(r)
	params := sqlcgen.InsertServiceAccessLogParams{
		UserID:      ident.ID,
		ServiceID:   svc.ID,
		AgentLineID: *ident.AgentLineID,
		Ip:          ip,
		UserAgent:   pgText(r.UserAgent()),
		Success:     success,
		ErrorCode:   pgText(errorCode),
		ErrorMsg:    pgText(errorMsg),
	}
	if _, err := h.Queries.InsertServiceAccessLog(r.Context(), params); err != nil {
		slog.WarnContext(r.Context(), "insert access log failed", slog.Any("err", err))
	}
}

// clientIP extracts a best-effort client IP for audit logging. Supports the
// X-Forwarded-For / X-Real-IP headers commonly set by reverse proxies.
func clientIP(r *http.Request) *netip.Addr {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		// X-Forwarded-For: client, proxy1, proxy2 — the leftmost is what we want.
		if comma := strings.IndexByte(xff, ','); comma > 0 {
			xff = xff[:comma]
		}
		xff = strings.TrimSpace(xff)
		if addr, err := netip.ParseAddr(xff); err == nil {
			return &addr
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		if addr, err := netip.ParseAddr(xri); err == nil {
			return &addr
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		return &addr
	}
	return nil
}
