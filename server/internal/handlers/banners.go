package handlers

import (
	"log/slog"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// BannersHandler serves the public-facing banner feed rendered on the LIFF
// landing page. The public view hides anything operational (position, enabled,
// schedule windows) — those are internal knobs owned by the admin UI.
type BannersHandler struct {
	Queries *sqlcgen.Queries
}

// NewBannersHandler constructs a BannersHandler.
func NewBannersHandler(pool *pgxpool.Pool) *BannersHandler {
	return &BannersHandler{Queries: sqlcgen.New(pool)}
}

// publicBannerView is the trimmed projection returned to anonymous callers.
// Intentionally does NOT include position / enabled / starts_at / ends_at —
// those are operational metadata, not part of the public contract.
type publicBannerView struct {
	ID          uuid.UUID `json:"id"`
	Title       string    `json:"title"`
	ImageURL    string    `json:"image_url"`
	TargetURL   string    `json:"target_url"`
	TargetBlank bool      `json:"target_blank"`
}

// publicBannerResp is the envelope for GET /api/v1/banners.
type publicBannerResp struct {
	Data []publicBannerView `json:"data"`
}

// List returns the active banners the public UI should render. "Active" means
// enabled AND within the optional [starts_at, ends_at) window AND visible to
// this caller's agent line (banner.agent_line_ids is either empty — global —
// or contains the caller's line). The SQL layer applies the filters using the
// database's now() / the authenticated agent line id so clients cannot
// influence what they see by fudging their clock or the request body.
//
// Unauthenticated callers and bound-to-no-line callers pass nil for the agent
// line id; the SQL predicate then matches only global banners.
func (h *BannersHandler) List(w http.ResponseWriter, r *http.Request) {
	// Best-effort caller agent-line resolution. The public endpoint is
	// anonymous, so we never reject here — we just narrow the result set
	// when a user session is present and already bound to an agent line.
	var agentLineID *uuid.UUID
	if ident, ok := auth.UserFromContext(r.Context()); ok && ident != nil {
		agentLineID = ident.AgentLineID
	}

	rows, err := h.Queries.ListActiveBanners(r.Context(), agentLineID)
	if err != nil {
		slog.ErrorContext(r.Context(), "list active banners failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("banners unavailable"))
		return
	}

	out := make([]publicBannerView, 0, len(rows))
	for _, row := range rows {
		out = append(out, publicBannerView{
			ID:          row.ID,
			Title:       row.Title,
			ImageURL:    row.ImageUrl,
			TargetURL:   row.TargetUrl,
			TargetBlank: row.TargetBlank,
		})
	}
	httpx.JSON(w, r, http.StatusOK, publicBannerResp{Data: out})
}
