package admin

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/agentline"
	"win369/server/internal/auth"
	"win369/server/internal/httpx"
)

// ---- Request DTOs -----------------------------------------------------------

// UpdateUserReq is the body of PATCH /admin/users/{id}. Only the `enabled`
// toggle is accepted — other fields come from LIFF flow and must not be
// mutable by agent-line admins.
type UpdateUserReq struct {
	Enabled *bool `json:"enabled"`
}

// UpsertUserEntitlementReq is the body of POST /admin/users/{id}/services.
// ServiceID and Enabled are required; ExpiresAt/Notes are optional.
type UpsertUserEntitlementReq struct {
	ServiceID uuid.UUID  `json:"service_id"`
	Enabled   bool       `json:"enabled"`
	ExpiresAt *time.Time `json:"expires_at,omitempty"`
	Notes     string     `json:"notes,omitempty"`
}

// validate returns an API error describing the first invalid field, or nil.
func (r UpsertUserEntitlementReq) validate() error {
	if r.ServiceID == uuid.Nil {
		return httpx.ErrBadRequest("service_id is required")
	}
	if len(r.Notes) > 500 {
		return httpx.ErrBadRequest("notes must be <= 500 characters")
	}
	if r.ExpiresAt != nil && !r.ExpiresAt.IsZero() && r.ExpiresAt.Before(time.Now()) {
		return httpx.ErrBadRequest("expires_at must be in the future")
	}
	return nil
}

// ---- Helpers ----------------------------------------------------------------

// decodeJSON reads the request body into v. Rejects unknown fields to catch
// client typos early and provide clear 400s.
func decodeJSON(r *http.Request, v interface{}) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return httpx.ErrBadRequest("invalid json body: " + err.Error())
	}
	return nil
}

// parseUUIDParam reads a chi URL param and parses it as a UUID, returning a
// 404 (not 400) on failure to avoid leaking existence of entities.
func parseUUIDParam(r *http.Request, name string) (uuid.UUID, error) {
	raw := chi.URLParam(r, name)
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, httpx.ErrNotFound("not found")
	}
	return id, nil
}

// listParams bundles the common cursor/limit params used by list endpoints.
type listParams struct {
	Cursor pgtype.Timestamptz
	Limit  pgtype.Int4
}

// parseListParams reads ?cursor=<rfc3339>&limit=<int> from the URL.
func parseListParams(r *http.Request) (listParams, error) {
	q := r.URL.Query()
	out := listParams{}

	if raw := q.Get("cursor"); raw != "" {
		t, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			return out, httpx.ErrBadRequest("invalid cursor (want RFC3339)")
		}
		out.Cursor = pgtype.Timestamptz{Time: t, Valid: true}
	}

	limit := int32(50)
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return out, httpx.ErrBadRequest("invalid limit")
		}
		if n > 100 {
			n = 100
		}
		limit = int32(n)
	}
	out.Limit = pgtype.Int4{Int32: limit, Valid: true}
	return out, nil
}

// resolveAgentLineScope collapses the two identity sources (admin identity &
// subdomain-resolved agent line) into a single authoritative agent line ID.
//
// Defence in depth: auth.RequireAdmin("agent_line") already enforces that the
// admin's scope matches the subdomain AND that admin.AgentLineID == subdomain
// agent line. We re-derive here so that:
//
//   - handlers always read from one place (no silent divergence),
//   - if any middleware regresses, handlers still refuse to serve.
//
// Returns (adminID, agentLineID, nil) on success, or an APIError otherwise.
func resolveAgentLineScope(ctx context.Context) (adminID uuid.UUID, agentLineID uuid.UUID, err error) {
	admin, ok := auth.AdminFromContext(ctx)
	if !ok || admin == nil {
		return uuid.Nil, uuid.Nil, httpx.ErrUnauthorized("admin context missing")
	}
	if admin.Scope != string(agentline.ScopeAgentLine) {
		return uuid.Nil, uuid.Nil, httpx.ErrForbidden("agent_line scope required")
	}
	if admin.AgentLineID == nil {
		return uuid.Nil, uuid.Nil, httpx.ErrForbidden("admin has no agent line binding")
	}

	al, ok := agentline.FromContext(ctx)
	if !ok || al == nil {
		return uuid.Nil, uuid.Nil, httpx.ErrForbidden("agent line context missing")
	}

	// Critical: the admin's JWT-bound agent line MUST equal the subdomain-
	// resolved one. Otherwise a token issued for A001 could be replayed on
	// A002's subdomain to manipulate A002's users.
	if *admin.AgentLineID != al.ID {
		return uuid.Nil, uuid.Nil, httpx.ErrForbidden("token agent line does not match subdomain")
	}

	return admin.ID, al.ID, nil
}

// notesToPgText converts a string to pgtype.Text, treating empty as NULL.
func notesToPgText(s string) pgtype.Text {
	if s == "" {
		return pgtype.Text{Valid: false}
	}
	return pgtype.Text{String: s, Valid: true}
}

// expiresToPgTs converts an optional time into pgtype.Timestamptz.
func expiresToPgTs(t *time.Time) pgtype.Timestamptz {
	if t == nil || t.IsZero() {
		return pgtype.Timestamptz{Valid: false}
	}
	return pgtype.Timestamptz{Time: *t, Valid: true}
}

// errIsNoRows is true when an error from pgx indicates no rows returned. Kept
// as a tiny wrapper so handlers don't need to import pgx.ErrNoRows directly.
func errIsNoRows(err error) bool {
	return err != nil && errors.Is(err, pgx.ErrNoRows)
}
