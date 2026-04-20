package auth

import (
	"net/http"
	"strings"
	"time"
)

// Cookie names. We split the session into two cookies:
//
//   - wk_at  — short-lived access token (JWT). Browser sends it on every
//              /api/v1/* request; if it's missing or expired the Authenticator
//              middleware rejects the request with 401 and the client triggers
//              a refresh round-trip.
//   - wk_rt  — long-lived refresh token (opaque random string, DB-backed).
//              Sent on every request for simplicity (httpOnly + SameSite=Lax
//              already isolate it); consumed only by /auth/refresh &
//              /auth/logout endpoints.
//
// SessionCookieName is preserved under the legacy "wk_session" name so
// pre-refactor clients (with a 24h JWT still in that cookie) keep working
// until the JWT naturally expires. Authenticator reads wk_at first, then
// falls back to wk_session for the transition window.
const (
	AccessCookieName  = "wk_at"
	RefreshCookieName = "wk_rt"
	SessionCookieName = "wk_session" // legacy — read-only fallback
)

// SetAccessCookie writes the short-lived access JWT into an HttpOnly,
// Secure (when HTTPS), SameSite=Lax cookie scoped to the current host.
// Domain is omitted so win365 / agent / platform subdomains stay isolated.
func SetAccessCookie(w http.ResponseWriter, r *http.Request, token string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name:     AccessCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   isHTTPS(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(ttl.Seconds()),
	})
}

// SetRefreshCookie writes the long-lived opaque refresh token. Same scope
// attributes as the access cookie — no Path narrowing because the refresh
// cookie is cheap to forward and keeping Path=/ avoids surprises if we ever
// add new /auth/* endpoints.
func SetRefreshCookie(w http.ResponseWriter, r *http.Request, token string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name:     RefreshCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   isHTTPS(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(ttl.Seconds()),
	})
}

// ClearAuthCookies tombstones every cookie we've ever issued for this surface
// (access, refresh, and the legacy single-cookie name). Called by logout
// handlers so a returning browser has no surviving credential material.
func ClearAuthCookies(w http.ResponseWriter, r *http.Request) {
	for _, name := range []string{AccessCookieName, RefreshCookieName, SessionCookieName} {
		http.SetCookie(w, &http.Cookie{
			Name:     name,
			Value:    "",
			Path:     "/",
			HttpOnly: true,
			Secure:   isHTTPS(r),
			SameSite: http.SameSiteLaxMode,
			MaxAge:   -1,
		})
	}
}

// RefreshCookieTokenFromRequest reads the raw refresh token out of the
// wk_rt cookie. Returns "" if absent.
func RefreshCookieTokenFromRequest(r *http.Request) string {
	c, err := r.Cookie(RefreshCookieName)
	if err != nil || c.Value == "" {
		return ""
	}
	return c.Value
}

// SetSessionCookie / ClearSessionCookie are kept as thin shims over the
// new helpers so mid-refactor callers don't have to migrate in lockstep.
// New code should use SetAccessCookie / ClearAuthCookies directly.
//
// Deprecated: prefer SetAccessCookie.
func SetSessionCookie(w http.ResponseWriter, r *http.Request, token string, ttl time.Duration) {
	SetAccessCookie(w, r, token, ttl)
}

// Deprecated: prefer ClearAuthCookies.
func ClearSessionCookie(w http.ResponseWriter, r *http.Request) {
	ClearAuthCookies(w, r)
}

// sessionCookieToken reads the access JWT for the Authenticator middleware.
// Prefers the new wk_at cookie; falls back to the legacy wk_session name so
// browsers logged in before the split keep working until their JWT expires.
func sessionCookieToken(r *http.Request) string {
	if c, err := r.Cookie(AccessCookieName); err == nil && c.Value != "" {
		return c.Value
	}
	if c, err := r.Cookie(SessionCookieName); err == nil && c.Value != "" {
		return c.Value
	}
	return ""
}

// isHTTPS reports whether the request arrived over TLS, either directly or via
// a trusted reverse proxy (X-Forwarded-Proto: https). We trust X-Forwarded-*
// here because the deployment terminates TLS at Nginx Proxy Manager before
// reaching the Go app; if the app is ever exposed directly the header would
// still only matter for the Secure-flag decision, which is safe to over-set.
func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
