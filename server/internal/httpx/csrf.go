package httpx

import (
	"net/http"
	"os"
	"strings"
	"sync"
)

// csrfAllowlist is parsed once at startup from CSRF_ALLOWED_ORIGINS.
var (
	csrfAllowlistOnce sync.Once
	csrfAllowlist     map[string]struct{}
)

func loadCSRFAllowlist() map[string]struct{} {
	csrfAllowlistOnce.Do(func() {
		csrfAllowlist = map[string]struct{}{}
		raw := os.Getenv("CSRF_ALLOWED_ORIGINS")
		if raw == "" {
			return
		}
		for _, entry := range strings.Split(raw, ",") {
			origin := strings.TrimSpace(entry)
			if origin == "" {
				continue
			}
			csrfAllowlist[origin] = struct{}{}
		}
	})
	return csrfAllowlist
}

// EnforceOrigin rejects state-changing requests (POST / PUT / PATCH / DELETE)
// whose Origin header is not in CSRF_ALLOWED_ORIGINS. HttpOnly cookies plus
// SameSite=Lax already block the common CSRF vectors; this middleware is the
// belt to SameSite's suspenders — a misconfigured third-party iframe, a
// browser bug, or a same-site XSS on a sibling subdomain could still drive a
// POST carrying the victim's cookies, and we want that to fail closed.
//
// Pass-through rules:
//
//   - GET / HEAD / OPTIONS are never blocked (safe methods + CORS preflight).
//   - Requests with NO Origin header pass through: curl, Postman, and
//     server-to-server callers never set Origin, and they are not CSRF
//     vectors. A browser-driven fetch/XHR always sets Origin, so an absent
//     header unambiguously means "not a browser".
//
// Configuration:
//
//   - CSRF_ALLOWED_ORIGINS is a CSV of fully-qualified origins
//     ("https://win365.mochi.services"). Matching is exact — scheme + host +
//     optional port. If the env var is empty, every browser-origin request
//     is rejected (safe default; matches the CORS middleware posture).
func EnforceOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}

		origin := r.Header.Get("Origin")
		if origin == "" {
			// Non-browser client (curl, server-to-server). Not a CSRF
			// vector — cookies only tag along on browser-driven requests.
			next.ServeHTTP(w, r)
			return
		}

		allowlist := loadCSRFAllowlist()
		if _, ok := allowlist[origin]; !ok {
			Error(w, r, ErrForbidden("origin not allowed"))
			return
		}
		next.ServeHTTP(w, r)
	})
}
