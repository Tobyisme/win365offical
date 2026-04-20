package handlers

import (
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// MeHandler implements GET /api/v1/me — the "current user" profile endpoint.
type MeHandler struct {
	Queries *sqlcgen.Queries
}

// NewMeHandler constructs a MeHandler.
func NewMeHandler(pool *pgxpool.Pool) *MeHandler {
	return &MeHandler{Queries: sqlcgen.New(pool)}
}

// meResponse is the body of GET /me. AgentLine* fields are null when the user
// has not yet been bound to an agent line.
type meResponse struct {
	ID            uuid.UUID  `json:"id"`
	LineUserID    string     `json:"line_user_id"`
	DisplayName   string     `json:"display_name"`
	PictureURL    string     `json:"picture_url"`
	// Enabled is false when a platform admin has disabled this user. LIFF uses
	// this to gate the whole UI behind a "contact your agent" modal — we keep
	// the session valid so the user can still see their agent info and log
	// out, instead of forcing a silent logout they can't reason about.
	Enabled       bool       `json:"enabled"`
	AgentLineID   *uuid.UUID `json:"agent_line_id"`
	AgentLineCode *string    `json:"agent_line_code"`
	AgentLineName *string    `json:"agent_line_name"`
	BoundAt       *time.Time `json:"bound_at"`
}

// Me returns the current user's profile plus (when bound) the agent line
// identity. Two queries worst-case: one GetUserByID, one GetAgentLineByID.
func (h *MeHandler) Me(w http.ResponseWriter, r *http.Request) {
	ident, ok := auth.UserFromContext(r.Context())
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}

	user, err := h.Queries.GetUserByID(r.Context(), ident.ID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// JWT references a user row that no longer exists (e.g. admin
			// purged the agent line and cascaded the user). Surface as 401
			// so the client drops the stale token and falls back to LINE
			// login, where UpsertLineUser will recreate the row.
			httpx.Error(w, r, httpx.ErrUnauthorized("SESSION_INVALID"))
			return
		}
		slog.ErrorContext(r.Context(), "get user by id failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("lookup failed"))
		return
	}

	resp := meResponse{
		ID:          user.ID,
		LineUserID:  user.LineUserID,
		DisplayName: pgTextValue(user.DisplayName),
		PictureURL:  pgTextValue(user.PictureUrl),
		Enabled:     user.Enabled,
		AgentLineID: user.AgentLineID,
	}

	if user.AgentLineID != nil {
		al, err := h.Queries.GetAgentLineByID(r.Context(), *user.AgentLineID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			slog.ErrorContext(r.Context(), "get agent line failed", slog.Any("err", err))
			httpx.Error(w, r, httpx.ErrInternal("lookup failed"))
			return
		}
		if err == nil {
			code := al.Code
			name := al.Name
			resp.AgentLineCode = &code
			resp.AgentLineName = &name
			if user.BoundAt.Valid {
				t := user.BoundAt.Time
				resp.BoundAt = &t
			}
		}
	}

	httpx.JSON(w, r, http.StatusOK, resp)
}
