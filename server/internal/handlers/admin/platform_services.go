package admin

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---------- DTOs: service ----------

// CreateServiceReq is the JSON body for POST /admin/services.
type CreateServiceReq struct {
	Code        string  `json:"code"`
	Name        string  `json:"name"`
	Description *string `json:"description,omitempty"`
	ServiceType string  `json:"service_type"`
	SSOMode     string  `json:"sso_mode"`
	LaunchURL   string  `json:"launch_url"`
	IconURL     *string `json:"icon_url,omitempty"`
	Enabled     *bool   `json:"enabled,omitempty"`
	SortOrder   *int32  `json:"sort_order,omitempty"`
	Maintenance *bool   `json:"maintenance,omitempty"`
	// Admin-proxy configuration (optional, off by default). When HasAgentAdmin
	// is true, the upstream admin base URL must be provided. The auth token is
	// optional — some upstreams don't require bearer auth.
	HasAgentAdmin        *bool   `json:"has_agent_admin,omitempty"`
	AgentAdminBaseURL    *string `json:"agent_admin_base_url,omitempty"`
	AgentAdminAuthToken  *string `json:"agent_admin_auth_token,omitempty"`
	AgentAdminAuthScheme *string `json:"agent_admin_auth_scheme,omitempty"`
}

func (req CreateServiceReq) validate() error {
	if strings.TrimSpace(req.Code) == "" {
		return httpx.ErrBadRequest("code is required")
	}
	if !codePattern.MatchString(req.Code) {
		return httpx.ErrBadRequest("code must be alphanumeric")
	}
	if len(req.Code) < 2 || len(req.Code) > 64 {
		return httpx.ErrBadRequest("code length must be 2-64")
	}
	if strings.TrimSpace(req.Name) == "" {
		return httpx.ErrBadRequest("name is required")
	}
	if len(req.Name) > 128 {
		return httpx.ErrBadRequest("name must be at most 128 chars")
	}
	if strings.TrimSpace(req.LaunchURL) == "" {
		return httpx.ErrBadRequest("launch_url is required")
	}
	if !isValidServiceType(req.ServiceType) {
		return httpx.ErrBadRequest("invalid service_type")
	}
	if !isValidSSOMode(req.SSOMode) {
		return httpx.ErrBadRequest("invalid sso_mode")
	}
	// has_agent_admin defaults to false; only enforce the URL rule when it is
	// explicitly turned on.
	if req.HasAgentAdmin != nil && *req.HasAgentAdmin {
		if req.AgentAdminBaseURL == nil || strings.TrimSpace(*req.AgentAdminBaseURL) == "" {
			return httpx.ErrBadRequest("agent_admin_base_url is required when has_agent_admin is true")
		}
	}
	if req.AgentAdminAuthScheme != nil && !isValidAuthScheme(*req.AgentAdminAuthScheme) {
		return httpx.ErrBadRequest("invalid agent_admin_auth_scheme")
	}
	return nil
}

// UpdateServiceReq is the JSON body for PATCH /admin/services/{id}.
type UpdateServiceReq struct {
	Name        *string `json:"name,omitempty"`
	Description *string `json:"description,omitempty"`
	ServiceType *string `json:"service_type,omitempty"`
	SSOMode     *string `json:"sso_mode,omitempty"`
	LaunchURL   *string `json:"launch_url,omitempty"`
	IconURL     *string `json:"icon_url,omitempty"`
	Enabled     *bool   `json:"enabled,omitempty"`
	SortOrder   *int32  `json:"sort_order,omitempty"`
	Maintenance *bool   `json:"maintenance,omitempty"`
	// Admin-proxy configuration. All optional on PATCH; callers may send any
	// subset. The base URL is validated when has_agent_admin is being turned on
	// (either via this patch or already-true on the row).
	HasAgentAdmin        *bool   `json:"has_agent_admin,omitempty"`
	AgentAdminBaseURL    *string `json:"agent_admin_base_url,omitempty"`
	AgentAdminAuthToken  *string `json:"agent_admin_auth_token,omitempty"`
	AgentAdminAuthScheme *string `json:"agent_admin_auth_scheme,omitempty"`
}

func (req UpdateServiceReq) validate() error {
	if req.Name != nil {
		if strings.TrimSpace(*req.Name) == "" {
			return httpx.ErrBadRequest("name cannot be empty")
		}
		if len(*req.Name) > 128 {
			return httpx.ErrBadRequest("name must be at most 128 chars")
		}
	}
	if req.LaunchURL != nil && strings.TrimSpace(*req.LaunchURL) == "" {
		return httpx.ErrBadRequest("launch_url cannot be empty")
	}
	if req.ServiceType != nil && !isValidServiceType(*req.ServiceType) {
		return httpx.ErrBadRequest("invalid service_type")
	}
	if req.SSOMode != nil && !isValidSSOMode(*req.SSOMode) {
		return httpx.ErrBadRequest("invalid sso_mode")
	}
	if req.AgentAdminAuthScheme != nil && !isValidAuthScheme(*req.AgentAdminAuthScheme) {
		return httpx.ErrBadRequest("invalid agent_admin_auth_scheme")
	}
	return nil
}

// ---------- response serialisation ----------

// ServiceResponse is the JSON shape we return for service rows. It is a
// stable copy of the sqlcgen.Service fields except that agent_admin_auth_token
// is NEVER exposed (too sensitive — it authenticates Win369 against the
// upstream admin API). Instead we surface a boolean indicator so the UI can
// show "(已設定)" / "(未設定)" without ever handling the raw token value.
type ServiceResponse struct {
	ID                     uuid.UUID              `json:"id"`
	Code                   string                 `json:"code"`
	Name                   string                 `json:"name"`
	Description            pgtype.Text            `json:"description"`
	ServiceType            sqlcgen.ServiceType    `json:"service_type"`
	SSOMode                sqlcgen.SsoMode        `json:"sso_mode"`
	LaunchURL              string                 `json:"launch_url"`
	IconURL                pgtype.Text            `json:"icon_url"`
	Enabled                bool                   `json:"enabled"`
	SortOrder              int32                  `json:"sort_order"`
	CreatedAt              pgtype.Timestamptz     `json:"created_at"`
	UpdatedAt              pgtype.Timestamptz     `json:"updated_at"`
	Maintenance            bool                   `json:"maintenance"`
	DeletedAt              pgtype.Timestamptz     `json:"deleted_at"`
	SsoSecret              string                 `json:"sso_secret"`
	HasAgentAdmin          bool                             `json:"has_agent_admin"`
	AgentAdminBaseURL      pgtype.Text                      `json:"agent_admin_base_url"`
	AgentAdminAuthTokenSet bool                             `json:"agent_admin_auth_token_set"`
	AgentAdminAuthScheme   sqlcgen.ServiceAdminAuthScheme   `json:"agent_admin_auth_scheme"`
}

// toServiceResponse converts a sqlcgen.Service to the redacted JSON shape.
func toServiceResponse(s sqlcgen.Service) ServiceResponse {
	return ServiceResponse{
		ID:                     s.ID,
		Code:                   s.Code,
		Name:                   s.Name,
		Description:            s.Description,
		ServiceType:            s.ServiceType,
		SSOMode:                s.SsoMode,
		LaunchURL:              s.LaunchUrl,
		IconURL:                s.IconUrl,
		Enabled:                s.Enabled,
		SortOrder:              s.SortOrder,
		CreatedAt:              s.CreatedAt,
		UpdatedAt:              s.UpdatedAt,
		Maintenance:            s.Maintenance,
		DeletedAt:              s.DeletedAt,
		SsoSecret:              s.SsoSecret,
		HasAgentAdmin:          s.HasAgentAdmin,
		AgentAdminBaseURL:      s.AgentAdminBaseUrl,
		AgentAdminAuthTokenSet: s.AgentAdminAuthToken.Valid && s.AgentAdminAuthToken.String != "",
		AgentAdminAuthScheme:   s.AgentAdminAuthScheme,
	}
}

func toServiceResponses(list []sqlcgen.Service) []ServiceResponse {
	out := make([]ServiceResponse, 0, len(list))
	for _, s := range list {
		out = append(out, toServiceResponse(s))
	}
	return out
}

func isValidServiceType(s string) bool {
	switch sqlcgen.ServiceType(s) {
	case sqlcgen.ServiceTypeAnalysis,
		sqlcgen.ServiceTypePrediction,
		sqlcgen.ServiceTypeData,
		sqlcgen.ServiceTypeOther:
		return true
	}
	return false
}

func isValidSSOMode(s string) bool {
	switch sqlcgen.SsoMode(s) {
	case sqlcgen.SsoModePublic,
		sqlcgen.SsoModeQueryToken,
		sqlcgen.SsoModeSignedUrl,
		sqlcgen.SsoModeInternalJwt:
		return true
	}
	return false
}

// isValidAuthScheme gates the agent_admin_auth_scheme input against the DB
// enum. Empty string is rejected here; callers should short-circuit nil
// (field omitted) before invoking.
func isValidAuthScheme(s string) bool {
	switch sqlcgen.ServiceAdminAuthScheme(s) {
	case sqlcgen.ServiceAdminAuthSchemeBearer,
		sqlcgen.ServiceAdminAuthSchemeInternalToken:
		return true
	}
	return false
}

// ---------- service catalog endpoints ----------

// ListServices returns all services (optionally filtered by ?enabled).
func (h *PlatformHandler) ListServices(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	var enabledFilter pgtype.Bool
	if e := strings.TrimSpace(r.URL.Query().Get("enabled")); e != "" {
		if b, err := strconv.ParseBool(e); err == nil {
			enabledFilter = pgtype.Bool{Bool: b, Valid: true}
		}
	}

	rows, err := h.Queries.ListServices(ctx, enabledFilter)
	if err != nil {
		slog.ErrorContext(ctx, "list services failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list services"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, map[string]any{"data": toServiceResponses(rows)})
}

// CreateService creates a new service entry in the catalog.
//
// When sso_mode is query_token or internal_jwt, a fresh 32-byte hex secret is
// auto-generated server-side so the super-admin UI can display + copy it
// immediately to hand to the downstream service's developer. public and
// signed_url modes receive an empty sso_secret (the column defaults to '').
func (h *PlatformHandler) CreateService(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	var req CreateServiceReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if err := req.validate(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Whitelist URL schemes server-side (defence in depth — the admin UI also
	// blocks non-http(s) schemes, but we must never trust the client).
	if err := validatePublicURL("launch_url", req.LaunchURL); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if req.IconURL != nil && *req.IconURL != "" {
		if err := validateIconURL(*req.IconURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	// Validate the upstream admin URL early (before touching DB) when the
	// caller opts into the proxy config. Empty / absent when has_agent_admin
	// is false — in that case the PATCH we'd otherwise need is skipped.
	wantsAgentAdmin := req.HasAgentAdmin != nil && *req.HasAgentAdmin
	if wantsAgentAdmin {
		if err := validatePublicURL("agent_admin_base_url", strings.TrimSpace(*req.AgentAdminBaseURL)); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}

	ssoMode := sqlcgen.SsoMode(req.SSOMode)
	var ssoSecret string
	if ssoModeNeedsSecret(ssoMode) {
		s, err := generateSSOSecret()
		if err != nil {
			slog.ErrorContext(ctx, "generate sso secret failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to create service"))
			return
		}
		ssoSecret = s
	}

	// Use a single transaction so a mid-flight failure after the INSERT
	// doesn't leave a half-configured service behind — either both the row
	// and its agent-admin config land, or neither does.
	tx, err := h.Pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		slog.ErrorContext(ctx, "begin tx (create service) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create service"))
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := h.Queries.WithTx(tx)

	row, err := qtx.CreateService(ctx, sqlcgen.CreateServiceParams{
		Code:        req.Code,
		Name:        req.Name,
		Description: textPtr(req.Description),
		ServiceType: sqlcgen.ServiceType(req.ServiceType),
		SsoMode:     ssoMode,
		LaunchUrl:   req.LaunchURL,
		IconUrl:     textPtr(req.IconURL),
		SsoSecret:   ssoSecret,
		Enabled:     boolPtr(req.Enabled),
		SortOrder:   int4Ptr(req.SortOrder),
		Maintenance: boolPtr(req.Maintenance),
	})
	if err != nil {
		if isUniqueViolation(err) {
			httpx.Error(w, r, httpx.ErrConflict("code already exists"))
			return
		}
		slog.ErrorContext(ctx, "create service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create service"))
		return
	}

	// Apply the agent-admin fields in the same transaction if requested. The
	// sqlc CreateService query doesn't carry these columns, so we set them
	// via a follow-up UPDATE. auth_token is optional — empty string means
	// "upstream doesn't need bearer auth".
	if wantsAgentAdmin {
		base := strings.TrimSpace(*req.AgentAdminBaseURL)
		var tokenPtr pgtype.Text
		if req.AgentAdminAuthToken != nil {
			tokenPtr = pgtype.Text{String: *req.AgentAdminAuthToken, Valid: true}
		} else {
			tokenPtr = pgtype.Text{String: "", Valid: true}
		}
		var schemePtr sqlcgen.NullServiceAdminAuthScheme
		if req.AgentAdminAuthScheme != nil {
			schemePtr = sqlcgen.NullServiceAdminAuthScheme{
				ServiceAdminAuthScheme: sqlcgen.ServiceAdminAuthScheme(*req.AgentAdminAuthScheme),
				Valid:                  true,
			}
		}
		row, err = qtx.UpdateService(ctx, sqlcgen.UpdateServiceParams{
			ID:                   row.ID,
			HasAgentAdmin:        pgtype.Bool{Bool: true, Valid: true},
			AgentAdminBaseUrl:    pgtype.Text{String: base, Valid: true},
			AgentAdminAuthToken:  tokenPtr,
			AgentAdminAuthScheme: schemePtr,
		})
		if err != nil {
			slog.ErrorContext(ctx, "apply agent-admin fields (create) failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to create service"))
			return
		}
	}

	if err := tx.Commit(ctx); err != nil {
		slog.ErrorContext(ctx, "commit tx (create service) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create service"))
		return
	}

	slog.InfoContext(ctx, "service created",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", row.ID.String()),
		slog.String("code", row.Code),
		slog.Bool("sso_secret_generated", ssoSecret != ""),
		slog.Bool("has_agent_admin", row.HasAgentAdmin),
	)
	// Audit: snapshot the created service. writeAudit's sanitiser strips
	// sso_secret and auth_token automatically, so we can pass the row whole.
	writeAudit(ctx, r, "service.create", "service", row.ID.String(), nil, row)
	httpx.JSON(w, r, http.StatusCreated, toServiceResponse(row))
}

// GetService returns a single service by id.
func (h *PlatformHandler) GetService(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	row, err := h.Queries.GetServiceByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to load service"))
		return
	}
	httpx.JSON(w, r, http.StatusOK, toServiceResponse(row))
}

// UpdateService patches a service entry.
//
// If the patch moves sso_mode from a "no-secret" mode (public / signed_url)
// into a "needs-secret" mode (query_token / internal_jwt) AND the service
// currently has an empty sso_secret, a fresh one is generated server-side so
// downstream launches won't fail with "no sso_secret configured". We do NOT
// rotate on every edit — that would silently break already-deployed downstream
// services.
func (h *PlatformHandler) UpdateService(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req UpdateServiceReq
	if err := decodePlatformJSON(r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if err := req.validate(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Whitelist URL schemes for any provided URL fields. Nil = field omitted;
	// empty string on icon_url is allowed (means "no icon") and skips the check.
	if req.LaunchURL != nil {
		if err := validatePublicURL("launch_url", *req.LaunchURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if req.IconURL != nil && *req.IconURL != "" {
		if err := validateIconURL(*req.IconURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}

	// Before-snapshot so the audit shows the diff. Failure is non-fatal.
	beforeRow, beforeErr := h.Queries.GetServiceByID(ctx, id)

	// Agent-admin proxy rules:
	//   - If has_agent_admin is being flipped to true (explicitly in the patch,
	//     or already true with no override), agent_admin_base_url must be set
	//     and must be a valid http(s) URL.
	//   - If has_agent_admin is being flipped to false, we don't force clearing
	//     the base URL / token (operator may want to re-enable later without
	//     retyping). The proxy middleware gates on has_agent_admin so the
	//     residual config is harmless.
	resultingHasAgentAdmin := false
	if beforeErr == nil {
		resultingHasAgentAdmin = beforeRow.HasAgentAdmin
	}
	if req.HasAgentAdmin != nil {
		resultingHasAgentAdmin = *req.HasAgentAdmin
	}
	if resultingHasAgentAdmin {
		// Pick the effective base URL after the patch would apply. If the patch
		// supplies one, use that; otherwise fall back to the before-row value.
		effectiveBase := ""
		if req.AgentAdminBaseURL != nil {
			effectiveBase = strings.TrimSpace(*req.AgentAdminBaseURL)
		} else if beforeErr == nil && beforeRow.AgentAdminBaseUrl.Valid {
			effectiveBase = strings.TrimSpace(beforeRow.AgentAdminBaseUrl.String)
		}
		if effectiveBase == "" {
			httpx.Error(w, r, httpx.ErrBadRequest("agent_admin_base_url is required when has_agent_admin is true"))
			return
		}
		// If the patch supplies the URL, validate it; if it's only the stored
		// one (already sanitised on its own insert path), re-validation is a
		// defensive no-op against someone poking the DB directly.
		if err := validatePublicURL("agent_admin_base_url", effectiveBase); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}

	params := sqlcgen.UpdateServiceParams{
		ID:                  id,
		Name:                textPtr(req.Name),
		Description:         textPtr(req.Description),
		LaunchUrl:           textPtr(req.LaunchURL),
		IconUrl:             textPtr(req.IconURL),
		Enabled:             boolPtr(req.Enabled),
		SortOrder:           int4Ptr(req.SortOrder),
		Maintenance:         boolPtr(req.Maintenance),
		HasAgentAdmin:       boolPtr(req.HasAgentAdmin),
		AgentAdminBaseUrl:   textPtr(req.AgentAdminBaseURL),
		AgentAdminAuthToken: textPtr(req.AgentAdminAuthToken),
	}
	if req.AgentAdminAuthScheme != nil {
		params.AgentAdminAuthScheme = sqlcgen.NullServiceAdminAuthScheme{
			ServiceAdminAuthScheme: sqlcgen.ServiceAdminAuthScheme(*req.AgentAdminAuthScheme),
			Valid:                  true,
		}
	}
	if req.ServiceType != nil {
		params.ServiceType = sqlcgen.NullServiceType{
			ServiceType: sqlcgen.ServiceType(*req.ServiceType),
			Valid:       true,
		}
	}
	if req.SSOMode != nil {
		params.SsoMode = sqlcgen.NullSsoMode{
			SsoMode: sqlcgen.SsoMode(*req.SSOMode),
			Valid:   true,
		}
	}

	row, err := h.Queries.UpdateService(ctx, params)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "update service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update service"))
		return
	}

	// Post-update: auto-seed a secret when the new mode needs one and the row
	// doesn't already have one. This only fires on first transition; we don't
	// rotate an existing secret just because someone re-saved the form.
	if ssoModeNeedsSecret(row.SsoMode) && row.SsoSecret == "" {
		secret, err := generateSSOSecret()
		if err != nil {
			slog.ErrorContext(ctx, "generate sso secret (update) failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to update service"))
			return
		}
		row, err = h.Queries.SetServiceSSOSecret(ctx, sqlcgen.SetServiceSSOSecretParams{
			ID:        id,
			SsoSecret: secret,
		})
		if err != nil {
			slog.ErrorContext(ctx, "set sso secret (update) failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("failed to update service"))
			return
		}
	}

	slog.InfoContext(ctx, "service updated",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", row.ID.String()),
	)
	var beforeSnap any
	if beforeErr == nil {
		beforeSnap = beforeRow
	}
	writeAudit(ctx, r, "service.update", "service", row.ID.String(), beforeSnap, row)

	// Extra audit row when has_agent_admin actually flipped. The main update
	// audit already captures the before/after, but emitting a dedicated line
	// for this specific transition makes grant-related super-admin decisions
	// easy to search (filter by action="service.set_agent_admin").
	if beforeErr == nil && req.HasAgentAdmin != nil && beforeRow.HasAgentAdmin != row.HasAgentAdmin {
		writeAudit(ctx, r, "service.set_agent_admin", "service", row.ID.String(),
			map[string]any{"has_agent_admin": beforeRow.HasAgentAdmin},
			map[string]any{
				"has_agent_admin":      row.HasAgentAdmin,
				"agent_admin_base_url": row.AgentAdminBaseUrl.String,
			},
		)
	}

	httpx.JSON(w, r, http.StatusOK, toServiceResponse(row))
}

// RegenerateServiceSSOSecret rotates the SSO signing secret for a service.
// Platform-scope only. After calling this, the downstream service's developer
// must update their WIN369_SSO_SECRET env var and redeploy; otherwise users
// will fail to sign in.
//
// Returns the full Service row (including the new sso_secret) so the caller UI
// can copy it immediately.
func (h *PlatformHandler) RegenerateServiceSSOSecret(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Pre-check so we can 404 cleanly instead of returning an opaque
	// "no rows in result set" from the UPDATE ... RETURNING.
	svc, err := h.Queries.GetServiceByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (regenerate) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to regenerate sso secret"))
		return
	}
	if !ssoModeNeedsSecret(svc.SsoMode) {
		httpx.Error(w, r, httpx.ErrBadRequest("sso_mode does not use a secret"))
		return
	}

	row, err := h.Queries.RegenerateServiceSSOSecret(ctx, id)
	if err != nil {
		slog.ErrorContext(ctx, "regenerate sso secret failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to regenerate sso secret"))
		return
	}
	slog.InfoContext(ctx, "service sso secret regenerated",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", row.ID.String()),
		slog.String("code", row.Code),
	)
	// Audit: never persist the rotated secret. Record only the fact of rotation
	// and the service identity; the sanitiser would scrub sso_secret anyway but
	// being explicit makes the intent unambiguous in code review.
	writeAudit(ctx, r, "service.regenerate_sso_secret", "service", row.ID.String(), nil, map[string]any{
		"service_id":   row.ID.String(),
		"service_code": row.Code,
		"sso_secret":   "rotated",
	})
	httpx.JSON(w, r, http.StatusOK, toServiceResponse(row))
}

// DisableService soft-disables a service (enabled=false).
func (h *PlatformHandler) DisableService(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	before, err := h.Queries.GetServiceByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (pre-disable) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable service"))
		return
	}

	if err := h.Queries.DisableService(ctx, id); err != nil {
		slog.ErrorContext(ctx, "disable service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to disable service"))
		return
	}
	slog.InfoContext(ctx, "service disabled",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", id.String()),
	)
	writeAudit(ctx, r, "service.disable", "service", id.String(), before, nil)
	httpx.NoContent(w)
}

// DeleteService soft-deletes a service by setting deleted_at (and enabled=false).
// Hard delete is not possible because service_access_log has an ON DELETE
// RESTRICT foreign key reference to services.id.
func (h *PlatformHandler) DeleteService(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	adminID, _ := adminIdentity(r)

	id, err := parsePlatformID(r, "id")
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	before, err := h.Queries.GetServiceByID(ctx, id)
	if err != nil {
		if isNoRows(err) {
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return
		}
		slog.ErrorContext(ctx, "get service (pre-delete) failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete service"))
		return
	}

	if err := h.Queries.SoftDeleteService(ctx, id); err != nil {
		slog.ErrorContext(ctx, "soft delete service failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete service"))
		return
	}
	slog.InfoContext(ctx, "service deleted",
		slog.String("admin_id", adminID.String()),
		slog.String("service_id", id.String()),
	)
	writeAudit(ctx, r, "service.delete", "service", id.String(), before, nil)
	httpx.NoContent(w)
}
