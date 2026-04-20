package handlers

import (
	"net/http"
	"strings"

	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/httpx"
)

// ExchangeToken swaps a still-valid bearer JWT for an HttpOnly session cookie
// carrying the same token. It is a no-op upgrade path for pre-migration
// clients that stored the JWT in localStorage: the front-end POSTs its
// token once, receives a Set-Cookie, drops the localStorage copy, and from
// that point onward same-origin fetches carry the session automatically.
//
// The endpoint is idempotent and grants no new privileges — it only moves
// credentials from the Authorization header to a cookie on the exact same
// host. Both admin and user tokens are accepted; we try ParseAdmin first
// then ParseUser, and issue whichever validates.
//
// Deliberately does NOT rely on Authenticator having populated the context,
// because the cookie may already be present from a previous visit and
// Authenticator would then have parsed that instead of the header we care
// about here. We re-parse the bearer header directly.
func ExchangeToken(w http.ResponseWriter, r *http.Request) {
	token := readBearer(r)
	if token == "" {
		httpx.Error(w, r, httpx.ErrUnauthorized("bearer token required"))
		return
	}

	// Validate with both parsers; either kind is acceptable. We don't need
	// to inspect the claims — Authenticator will re-parse on subsequent
	// requests and build the appropriate identity from the cookie.
	if _, err := app.JWT.ParseAdmin(token); err != nil {
		if _, err := app.JWT.ParseUser(token); err != nil {
			httpx.Error(w, r, httpx.ErrUnauthorized("invalid token"))
			return
		}
	}

	auth.SetSessionCookie(w, r, token, app.JWT.TTL())
	w.WriteHeader(http.StatusNoContent)
}

// readBearer extracts the token from the Authorization header. Duplicated
// from auth.bearerToken (which is unexported) to avoid widening that
// package's API surface just for this one-off exchange endpoint.
func readBearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if h == "" {
		return ""
	}
	parts := strings.SplitN(h, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}
