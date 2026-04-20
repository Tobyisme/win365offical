package admin

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---- Constants --------------------------------------------------------------

const (
	maxBannerTitleLen     = 256
	maxBannerURLLen       = 2048
	bannerUploadsPrefix   = "/api/v1/uploads/"
	bannerResourceType    = "banner"
	bannerActionCreate    = "banner.create"
	bannerActionUpdate    = "banner.update"
	bannerActionDelete    = "banner.delete"
	maxBannerAgentLineIDs = 50
)

// ---- Handler ----------------------------------------------------------------

// BannersHandler groups the platform-scope admin CRUD endpoints for banners.
// Every write path writes an audit row via writeAudit so operators can trace
// who changed what and when.
type BannersHandler struct {
	Pool    *pgxpool.Pool
	Queries *sqlcgen.Queries
}

// NewBannersHandler constructs a BannersHandler.
func NewBannersHandler(pool *pgxpool.Pool) *BannersHandler {
	return &BannersHandler{Pool: pool, Queries: sqlcgen.New(pool)}
}

// ---- DTOs -------------------------------------------------------------------

// adminBannerView is the full-fidelity DTO admins see. It mirrors sqlcgen.Banner
// but renders timestamps/nullables in the shape documented to front-end agents.
type adminBannerView struct {
	ID           uuid.UUID   `json:"id"`
	Title        string      `json:"title"`
	ImageURL     string      `json:"image_url"`
	TargetURL    string      `json:"target_url"`
	TargetBlank  bool        `json:"target_blank"`
	Position     int32       `json:"position"`
	Enabled      bool        `json:"enabled"`
	StartsAt     *time.Time  `json:"starts_at"`
	EndsAt       *time.Time  `json:"ends_at"`
	AgentLineIDs []uuid.UUID `json:"agent_line_ids"`
	CreatedAt    time.Time   `json:"created_at"`
	UpdatedAt    time.Time   `json:"updated_at"`
}

func toAdminBannerView(b sqlcgen.Banner) adminBannerView {
	// Normalise nil slice → [] so JSON always emits an array, never null. The
	// front-end distinguishes "empty = global" from "non-empty = restricted"
	// by length; a null would needlessly complicate the TS type.
	agentLineIDs := b.AgentLineIds
	if agentLineIDs == nil {
		agentLineIDs = []uuid.UUID{}
	}
	v := adminBannerView{
		ID:           b.ID,
		Title:        b.Title,
		ImageURL:     b.ImageUrl,
		TargetURL:    b.TargetUrl,
		TargetBlank:  b.TargetBlank,
		Position:     b.Position,
		Enabled:      b.Enabled,
		AgentLineIDs: agentLineIDs,
	}
	if b.StartsAt.Valid {
		t := b.StartsAt.Time
		v.StartsAt = &t
	}
	if b.EndsAt.Valid {
		t := b.EndsAt.Time
		v.EndsAt = &t
	}
	if b.CreatedAt.Valid {
		v.CreatedAt = b.CreatedAt.Time
	}
	if b.UpdatedAt.Valid {
		v.UpdatedAt = b.UpdatedAt.Time
	}
	return v
}

// createBannerReq matches the DTO contract handed to the front-end agents.
// All fields except image_url are optional; the zero values in the JSON body
// map to the column defaults in the INSERT.
type createBannerReq struct {
	Title        *string     `json:"title,omitempty"`
	ImageURL     string      `json:"image_url"`
	TargetURL    *string     `json:"target_url,omitempty"`
	TargetBlank  *bool       `json:"target_blank,omitempty"`
	Position     *int32      `json:"position,omitempty"`
	Enabled      *bool       `json:"enabled,omitempty"`
	StartsAt     *time.Time  `json:"starts_at,omitempty"`
	EndsAt       *time.Time  `json:"ends_at,omitempty"`
	AgentLineIDs []uuid.UUID `json:"agent_line_ids,omitempty"`
}

// updateBannerReq models a PATCH body. Every field is optional; nil means
// "leave unchanged". For the nullable timestamptz columns and the array column
// we also need to distinguish "omitted" from "set to null / clear"; we use the
// explicit *Set flags (StartsAtSet / EndsAtSet / AgentLineIDsSet) populated by
// UnmarshalJSON below.
type updateBannerReq struct {
	Title       *string `json:"title,omitempty"`
	ImageURL    *string `json:"image_url,omitempty"`
	TargetURL   *string `json:"target_url,omitempty"`
	TargetBlank *bool   `json:"target_blank,omitempty"`
	Position    *int32  `json:"position,omitempty"`
	Enabled     *bool   `json:"enabled,omitempty"`

	StartsAt        *time.Time  `json:"-"`
	EndsAt          *time.Time  `json:"-"`
	StartsAtSet     bool        `json:"-"`
	EndsAtSet       bool        `json:"-"`
	AgentLineIDs    []uuid.UUID `json:"-"`
	AgentLineIDsSet bool        `json:"-"`
}

// UnmarshalJSON lets us tell whether starts_at / ends_at were present in the
// PATCH body (even when explicitly null) vs. absent. Without this, "omit =>
// clear" and "omit => leave alone" would collapse together and admins could
// never clear a schedule window once set.
func (u *updateBannerReq) UnmarshalJSON(data []byte) error {
	type rawBody struct {
		Title        *string         `json:"title,omitempty"`
		ImageURL     *string         `json:"image_url,omitempty"`
		TargetURL    *string         `json:"target_url,omitempty"`
		TargetBlank  *bool           `json:"target_blank,omitempty"`
		Position     *int32          `json:"position,omitempty"`
		Enabled      *bool           `json:"enabled,omitempty"`
		StartsAt     json.RawMessage `json:"starts_at,omitempty"`
		EndsAt       json.RawMessage `json:"ends_at,omitempty"`
		AgentLineIDs json.RawMessage `json:"agent_line_ids,omitempty"`
	}
	var raw rawBody
	dec := json.NewDecoder(strings.NewReader(string(data)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&raw); err != nil {
		return err
	}
	u.Title = raw.Title
	u.ImageURL = raw.ImageURL
	u.TargetURL = raw.TargetURL
	u.TargetBlank = raw.TargetBlank
	u.Position = raw.Position
	u.Enabled = raw.Enabled

	if len(raw.StartsAt) > 0 {
		u.StartsAtSet = true
		if !bytesIsJSONNull(raw.StartsAt) {
			var t time.Time
			if err := json.Unmarshal(raw.StartsAt, &t); err != nil {
				return err
			}
			u.StartsAt = &t
		}
	}
	if len(raw.EndsAt) > 0 {
		u.EndsAtSet = true
		if !bytesIsJSONNull(raw.EndsAt) {
			var t time.Time
			if err := json.Unmarshal(raw.EndsAt, &t); err != nil {
				return err
			}
			u.EndsAt = &t
		}
	}
	if len(raw.AgentLineIDs) > 0 {
		u.AgentLineIDsSet = true
		// Treat both `null` and an explicit `[]` as "clear to global".
		if !bytesIsJSONNull(raw.AgentLineIDs) {
			var ids []uuid.UUID
			if err := json.Unmarshal(raw.AgentLineIDs, &ids); err != nil {
				return err
			}
			u.AgentLineIDs = ids
		}
	}
	return nil
}

func bytesIsJSONNull(b []byte) bool {
	trimmed := strings.TrimSpace(string(b))
	return trimmed == "null"
}

// ---- Validation -------------------------------------------------------------

// validateImageURL permits one of two shapes:
//
//  1. An absolute https:// URL (no http — banners render inside LIFF which is
//     always https, and mixed content would be blocked anyway).
//  2. A relative path beginning with "/uploads/" — the output of the existing
//     platform upload endpoint.
//
// Anything else is refused so an admin token cannot plant a javascript: or
// data: URL that the LIFF UI would obediently render.
func validateBannerImageURL(raw string) error {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return httpx.ErrBadRequest("image_url is required")
	}
	if len(raw) > maxBannerURLLen {
		return httpx.ErrBadRequest("image_url is too long")
	}
	if strings.HasPrefix(raw, bannerUploadsPrefix) {
		// Reject traversal attempts — the upload handler rejects them at write
		// time but defence in depth doesn't hurt.
		if strings.Contains(raw, "..") {
			return httpx.ErrBadRequest("image_url contains disallowed path segments")
		}
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil {
		return httpx.ErrBadRequest("image_url is not a valid URL")
	}
	if strings.ToLower(u.Scheme) != "https" {
		return httpx.ErrBadRequest("image_url must be https or start with /uploads/")
	}
	if u.Host == "" {
		return httpx.ErrBadRequest("image_url must include a host")
	}
	return nil
}

// validateTargetURL accepts the empty string (meaning "not clickable") or an
// absolute https:// URL. Explicitly refuses javascript:/data: and friends.
func validateBannerTargetURL(raw string) error {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if len(raw) > maxBannerURLLen {
		return httpx.ErrBadRequest("target_url is too long")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return httpx.ErrBadRequest("target_url is not a valid URL")
	}
	if strings.ToLower(u.Scheme) != "https" {
		return httpx.ErrBadRequest("target_url must use https scheme")
	}
	if u.Host == "" {
		return httpx.ErrBadRequest("target_url must include a host")
	}
	return nil
}

// validateBannerTitle caps the title at 256 chars. Empty is fine (the column
// defaults to ” and the LIFF UI can render an image-only banner).
func validateBannerTitle(title string) error {
	if len(title) > maxBannerTitleLen {
		return httpx.ErrBadRequest("title is too long")
	}
	return nil
}

// validateBannerWindow requires starts_at < ends_at when both are present.
func validateBannerWindow(starts, ends *time.Time) error {
	if starts == nil || ends == nil {
		return nil
	}
	if !starts.Before(*ends) {
		return httpx.ErrBadRequest("starts_at must be earlier than ends_at")
	}
	return nil
}

// normalizeBannerAgentLineIDs caps the list length and de-duplicates entries
// so the stored uuid[] never grows unbounded and every existence lookup is a
// single round-trip. The zero-uuid is refused defensively — it can't appear in
// agent_lines.id (the column uses gen_random_uuid()) so accepting it would
// either silently make the banner unreachable or, at best, fail the existence
// check with a noisy 400 later. Reject here with a clearer message.
func normalizeBannerAgentLineIDs(ids []uuid.UUID) ([]uuid.UUID, error) {
	if len(ids) == 0 {
		return []uuid.UUID{}, nil
	}
	if len(ids) > maxBannerAgentLineIDs {
		return nil, httpx.ErrBadRequest("agent_line_ids exceeds the maximum of 50 entries")
	}
	seen := make(map[uuid.UUID]struct{}, len(ids))
	out := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if id == uuid.Nil {
			return nil, httpx.ErrBadRequest("agent_line_ids contains an invalid zero uuid")
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

// verifyBannerAgentLinesExist ensures every referenced agent line is present in
// agent_lines. Runs a single query so the check cost is constant regardless of
// the array length.
func verifyBannerAgentLinesExist(
	ctx context.Context,
	q *sqlcgen.Queries,
	ids []uuid.UUID,
) error {
	if len(ids) == 0 {
		return nil
	}
	existing, err := q.ListAgentLinesByIDs(ctx, ids)
	if err != nil {
		return httpx.ErrInternal("failed to verify agent lines")
	}
	if len(existing) == len(ids) {
		return nil
	}
	// Return a 400 without leaking WHICH id was bad — the admin UI already
	// picks from a live list, so a mismatch is a race / stale state, not
	// something they'd repair by inspecting a specific id.
	return httpx.ErrBadRequest("one or more agent_line_ids does not exist")
}

// ---- Helpers ----------------------------------------------------------------

func parseBannerID(r *http.Request) (uuid.UUID, error) {
	raw := chi.URLParam(r, "id")
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, httpx.ErrBadRequest("invalid banner id")
	}
	return id, nil
}

func loadBanner(ctx context.Context, q *sqlcgen.Queries, id uuid.UUID) (sqlcgen.Banner, error) {
	row, err := q.GetBannerByID(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return sqlcgen.Banner{}, httpx.ErrNotFound("banner not found")
		}
		return sqlcgen.Banner{}, httpx.ErrInternal("failed to load banner")
	}
	return row, nil
}

func pgTimePtr(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{Valid: false}
	}
	return pgtype.Timestamptz{Time: *t, Valid: true}
}

func pgTextPtr(s *string) pgtype.Text {
	if s == nil {
		return pgtype.Text{Valid: false}
	}
	return pgtype.Text{String: *s, Valid: true}
}

func pgBoolPtr(b *bool) pgtype.Bool {
	if b == nil {
		return pgtype.Bool{Valid: false}
	}
	return pgtype.Bool{Bool: *b, Valid: true}
}

func pgInt4Ptr(v *int32) pgtype.Int4 {
	if v == nil {
		return pgtype.Int4{Valid: false}
	}
	return pgtype.Int4{Int32: *v, Valid: true}
}

// ---- Endpoints --------------------------------------------------------------

// List GET /api/v1/admin/banners — returns every banner regardless of the
// enabled flag or schedule window so admins can inspect/edit drafts.
func (h *BannersHandler) List(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	rows, err := h.Queries.ListAllBanners(ctx)
	if err != nil {
		slog.ErrorContext(ctx, "list all banners failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to list banners"))
		return
	}
	out := make([]adminBannerView, 0, len(rows))
	for _, row := range rows {
		out = append(out, toAdminBannerView(row))
	}
	httpx.JSON(w, r, http.StatusOK, map[string]any{"data": out})
}

// Get GET /api/v1/admin/banners/{id}
func (h *BannersHandler) Get(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id, err := parseBannerID(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	row, err := loadBanner(ctx, h.Queries, id)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, toAdminBannerView(row))
}

// Create POST /api/v1/admin/banners
func (h *BannersHandler) Create(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	var req createBannerReq
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("invalid json: "+err.Error()))
		return
	}

	// Normalise + validate. The frontend shouldn't, but might, send whitespace.
	req.ImageURL = strings.TrimSpace(req.ImageURL)
	if req.TargetURL != nil {
		trimmed := strings.TrimSpace(*req.TargetURL)
		req.TargetURL = &trimmed
	}
	if req.Title != nil {
		if err := validateBannerTitle(*req.Title); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if err := validateBannerImageURL(req.ImageURL); err != nil {
		httpx.Error(w, r, err)
		return
	}
	if req.TargetURL != nil {
		if err := validateBannerTargetURL(*req.TargetURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if err := validateBannerWindow(req.StartsAt, req.EndsAt); err != nil {
		httpx.Error(w, r, err)
		return
	}
	agentLineIDs, err := normalizeBannerAgentLineIDs(req.AgentLineIDs)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	if err := verifyBannerAgentLinesExist(ctx, h.Queries, agentLineIDs); err != nil {
		httpx.Error(w, r, err)
		return
	}

	params := sqlcgen.CreateBannerParams{
		ImageUrl:     req.ImageURL,
		Title:        pgTextPtr(req.Title),
		TargetUrl:    pgTextPtr(req.TargetURL),
		TargetBlank:  pgBoolPtr(req.TargetBlank),
		Position:     pgInt4Ptr(req.Position),
		Enabled:      pgBoolPtr(req.Enabled),
		StartsAt:     pgTimePtr(req.StartsAt),
		EndsAt:       pgTimePtr(req.EndsAt),
		AgentLineIds: agentLineIDs,
	}

	row, err := h.Queries.CreateBanner(ctx, params)
	if err != nil {
		slog.ErrorContext(ctx, "create banner failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to create banner"))
		return
	}

	view := toAdminBannerView(row)
	writeAudit(ctx, r, bannerActionCreate, bannerResourceType, row.ID.String(), nil, view)
	httpx.JSON(w, r, http.StatusCreated, view)
}

// Update PATCH /api/v1/admin/banners/{id}
func (h *BannersHandler) Update(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parseBannerID(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	var req updateBannerReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("invalid json: "+err.Error()))
		return
	}

	// Per-field validation. The handlers normalise whitespace to match Create.
	if req.Title != nil {
		if err := validateBannerTitle(*req.Title); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if req.ImageURL != nil {
		trimmed := strings.TrimSpace(*req.ImageURL)
		req.ImageURL = &trimmed
		if err := validateBannerImageURL(*req.ImageURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}
	if req.TargetURL != nil {
		trimmed := strings.TrimSpace(*req.TargetURL)
		req.TargetURL = &trimmed
		if err := validateBannerTargetURL(*req.TargetURL); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}

	before, err := loadBanner(ctx, h.Queries, id)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Effective window after the patch, for cross-field validation.
	effectiveStarts := req.StartsAt
	if !req.StartsAtSet && before.StartsAt.Valid {
		t := before.StartsAt.Time
		effectiveStarts = &t
	}
	effectiveEnds := req.EndsAt
	if !req.EndsAtSet && before.EndsAt.Valid {
		t := before.EndsAt.Time
		effectiveEnds = &t
	}
	if err := validateBannerWindow(effectiveStarts, effectiveEnds); err != nil {
		httpx.Error(w, r, err)
		return
	}

	// Only normalise + existence-check when the caller actually asked to
	// change the scope. "Omitted" leaves the stored array alone.
	var normalizedAgentLineIDs []uuid.UUID
	if req.AgentLineIDsSet {
		normalizedAgentLineIDs, err = normalizeBannerAgentLineIDs(req.AgentLineIDs)
		if err != nil {
			httpx.Error(w, r, err)
			return
		}
		if err := verifyBannerAgentLinesExist(ctx, h.Queries, normalizedAgentLineIDs); err != nil {
			httpx.Error(w, r, err)
			return
		}
	}

	params := sqlcgen.UpdateBannerParams{
		ID:              id,
		Title:           pgTextPtr(req.Title),
		ImageUrl:        pgTextPtr(req.ImageURL),
		TargetUrl:       pgTextPtr(req.TargetURL),
		TargetBlank:     pgBoolPtr(req.TargetBlank),
		Position:        pgInt4Ptr(req.Position),
		Enabled:         pgBoolPtr(req.Enabled),
		StartsAtSet:     req.StartsAtSet,
		StartsAt:        pgTimePtr(req.StartsAt),
		EndsAtSet:       req.EndsAtSet,
		EndsAt:          pgTimePtr(req.EndsAt),
		AgentLineIdsSet: req.AgentLineIDsSet,
		AgentLineIds:    normalizedAgentLineIDs,
	}

	row, err := h.Queries.UpdateBanner(ctx, params)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Caller lost a race against a concurrent delete — surface 404.
			httpx.Error(w, r, httpx.ErrNotFound("banner not found"))
			return
		}
		slog.ErrorContext(ctx, "update banner failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to update banner"))
		return
	}

	after := toAdminBannerView(row)
	writeAudit(ctx, r, bannerActionUpdate, bannerResourceType, row.ID.String(), toAdminBannerView(before), after)
	httpx.JSON(w, r, http.StatusOK, after)
}

// Delete DELETE /api/v1/admin/banners/{id}
func (h *BannersHandler) Delete(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parseBannerID(r)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	before, err := loadBanner(ctx, h.Queries, id)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}

	if err := h.Queries.DeleteBanner(ctx, id); err != nil {
		slog.ErrorContext(ctx, "delete banner failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to delete banner"))
		return
	}

	writeAudit(ctx, r, bannerActionDelete, bannerResourceType, id.String(), toAdminBannerView(before), nil)
	httpx.NoContent(w)
}
