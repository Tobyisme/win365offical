package admin

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// validatePublicURL rejects any URL whose scheme is not http/https or whose
// host is empty. This is defence-in-depth against an attacker with a super-
// admin token storing "javascript:alert(1)" or "data:..." as a service's
// launch_url / icon_url and having users click it from the LIFF portal. The
// frontend also filters these, but we must never rely on UI validation alone.
//
// Empty string is rejected here; callers should short-circuit optional fields
// (e.g. icon_url) before invoking this.
func validatePublicURL(field, raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return httpx.ErrBadRequest(field + " is not a valid URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return httpx.ErrBadRequest(field + " must use http or https scheme")
	}
	if u.Host == "" {
		return httpx.ErrBadRequest(field + " must include a host")
	}
	return nil
}

// validateIconURL permits either an absolute https URL (external icon) or a
// relative "/api/v1/uploads/<name>" path produced by the admin upload endpoint.
// Mirrors the banner image_url rule so uploaded icons work end-to-end without
// callers having to synthesise an absolute URL.
func validateIconURL(raw string) error {
	if strings.HasPrefix(raw, "/api/v1/uploads/") {
		if strings.Contains(raw, "..") {
			return httpx.ErrBadRequest("icon_url contains disallowed path segments")
		}
		return nil
	}
	return validatePublicURL("icon_url", raw)
}

// ssoModeNeedsSecret reports whether a given SSO mode requires a per-service
// signing secret. Only query_token and internal_jwt modes sign JWTs with the
// service-specific secret; public and signed_url don't need one.
func ssoModeNeedsSecret(mode sqlcgen.SsoMode) bool {
	return mode == sqlcgen.SsoModeQueryToken || mode == sqlcgen.SsoModeInternalJwt
}

// generateSSOSecret returns 32 bytes of crypto/rand encoded as hex. Matches
// the SQL `encode(gen_random_bytes(32), 'hex')` used by the migration and the
// RegenerateServiceSSOSecret query so both paths produce the same format.
func generateSSOSecret() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// PlatformHandler groups all platform-scope admin endpoints.
type PlatformHandler struct {
	Pool    *pgxpool.Pool
	Queries *sqlcgen.Queries
}

// NewPlatformHandler constructs a PlatformHandler.
func NewPlatformHandler(pool *pgxpool.Pool) *PlatformHandler {
	return &PlatformHandler{
		Pool:    pool,
		Queries: sqlcgen.New(pool),
	}
}

// ---------- shared helpers ----------

const (
	defaultPageLimit = 50
	maxPageLimit     = 100
)

var codePattern = regexp.MustCompile(`^[A-Za-z0-9]+$`)

// adminIdentity extracts the admin subject UUID and username from the request
// context. Returns zero uuid if not present (routes in this file are gated by
// RequireAdmin("platform") via the router, so absence at runtime would be a
// programming error).
func adminIdentity(r *http.Request) (uuid.UUID, string) {
	admin, ok := auth.AdminFromContext(r.Context())
	if !ok || admin == nil {
		return uuid.Nil, ""
	}
	return admin.ID, admin.Username
}

// parsePlatformID pulls a UUID chi URL param and returns a validation error if malformed.
func parsePlatformID(r *http.Request, name string) (uuid.UUID, error) {
	raw := chi.URLParam(r, name)
	if raw == "" {
		return uuid.Nil, httpx.ErrBadRequest("missing url param: " + name)
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, httpx.ErrBadRequest("invalid uuid in path: " + name)
	}
	return id, nil
}

// decodePlatformJSON strictly decodes a JSON request body into dst.
func decodePlatformJSON(r *http.Request, dst interface{}) error {
	if r.Body == nil {
		return httpx.ErrBadRequest("request body is empty")
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return httpx.ErrBadRequest("invalid json: " + err.Error())
	}
	return nil
}

// pageLimit parses the ?limit query param, clamped to [1, maxPageLimit].
func pageLimit(r *http.Request) int {
	raw := strings.TrimSpace(r.URL.Query().Get("limit"))
	if raw == "" {
		return defaultPageLimit
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return defaultPageLimit
	}
	if v > maxPageLimit {
		return maxPageLimit
	}
	return v
}

// pageOffset parses ?cursor as an integer offset. We use offset-based
// pagination internally since sqlcgen.ListAgentLines exposes only offset;
// the cursor is simply the next offset to fetch.
func pageOffset(r *http.Request) int {
	raw := strings.TrimSpace(r.URL.Query().Get("cursor"))
	if raw == "" {
		return 0
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < 0 {
		return 0
	}
	return v
}

// isUniqueViolation reports whether err is a Postgres unique constraint
// violation (SQLSTATE 23505).
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23505"
	}
	return false
}

// isNoRows reports whether err is pgx.ErrNoRows (record not found).
func isNoRows(err error) bool {
	return errors.Is(err, pgx.ErrNoRows)
}

// textPtr turns a *string into a pgtype.Text, treating nil as NULL.
func textPtr(s *string) pgtype.Text {
	if s == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: *s, Valid: true}
}

// textVal wraps a required string as a valid pgtype.Text.
func textVal(s string) pgtype.Text {
	return pgtype.Text{String: s, Valid: true}
}

// boolPtr turns a *bool into a pgtype.Bool, treating nil as NULL.
func boolPtr(b *bool) pgtype.Bool {
	if b == nil {
		return pgtype.Bool{}
	}
	return pgtype.Bool{Bool: *b, Valid: true}
}

// int4Ptr turns a *int32 into a pgtype.Int4, treating nil as NULL.
func int4Ptr(v *int32) pgtype.Int4 {
	if v == nil {
		return pgtype.Int4{}
	}
	return pgtype.Int4{Int32: *v, Valid: true}
}

// int4Val wraps an int32 as a valid pgtype.Int4.
func int4Val(v int32) pgtype.Int4 {
	return pgtype.Int4{Int32: v, Valid: true}
}
