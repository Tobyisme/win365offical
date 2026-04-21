package server

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"golang.org/x/time/rate"

	"win369/server/internal/agentline"
	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/handlers"
	adminh "win369/server/internal/handlers/admin"
	agenth "win369/server/internal/handlers/agent"
	platformh "win369/server/internal/handlers/platform"
	"win369/server/internal/httpx"
	"win369/server/internal/line"
)

// NewRouter assembles the chi router with all middleware and routes.
//
// All dependencies are pulled from the process-wide `app` package, which must
// have been initialised (via app.Init) before this is called.
func NewRouter() http.Handler {
	r := chi.NewRouter()

	// Global middleware (order matters).
	r.Use(httpx.RequestID)
	r.Use(httpx.Recoverer)
	r.Use(httpx.Logger)
	r.Use(httpx.SecurityHeaders)
	r.Use(httpx.CORS)
	r.Use(agentline.Middleware(app.Config.Server.BaseDomain, &agentline.PGResolver{Pool: app.Pool}))
	// Authenticator reads the bearer token if present and decorates the
	// context; downstream Require* middlewares enforce identity.
	r.Use(auth.Authenticator(app.JWT))

	// Handlers. Other agents own auth/me/services/platform/agentline — we wire
	// them here using the process-wide dependencies from the `app` package.
	health := handlers.NewHealthHandler(app.Pool)
	authH := handlers.NewAuthHandler(app.JWT, app.LINEVerifier, app.Pool)
	meH := handlers.NewMeHandler(app.Pool)
	svcH := handlers.NewServicesHandler(app.Pool, app.JWT, []byte(app.Config.JWT.Secret))
	platformH := adminh.NewPlatformHandler(app.Pool)
	agentLineH := adminh.NewAgentLineHandler(app.Pool)
	agentProxyH := agenth.NewServiceProxyHandler(nil) // nil → falls back to app.Queries
	platformProxyH := platformh.NewServiceProxyHandler(nil)
	bannersH := handlers.NewBannersHandler(app.Pool)
	adminBannersH := adminh.NewBannersHandler(app.Pool)
	webhookH := line.NewWebhookHandler(app.Config.LINE.ChannelSecret)

	// Health
	r.Get("/healthz", health.Healthz)
	r.Get("/readyz", health.Readyz)

	// LINE webhook (no auth — LINE signs requests instead)
	r.Post("/webhooks/line", webhookH.Handle)

	// /api/agent/* — admin-proxy namespace for the agent-line back-office.
	// Deliberately outside /api/v1 so the migration notes (and the upstream
	// proxy routes another agent is adding under /api/agent/services/:code/*)
	// share a stable prefix. Same CSRF + agent-line scope guards as the
	// /api/v1/admin/* agent-line block below.
	r.Route("/api/agent", func(r chi.Router) {
		r.Use(httpx.EnforceOrigin)
		r.Use(auth.RequireAdmin(string(agentline.ScopeAgentLine)))
		// GET /api/agent/me/services — sidebar feed listing services the
		// logged-in agent admin can administer via the proxy. Secrets
		// (agent_admin_base_url / auth_token) are stripped server-side.
		r.Get("/me/services", agentLineH.ListMyAdminServices)
	})

	// Per-IP rate limiters for credential-handling endpoints. 5 req/sec with
	// a burst of 10 is generous for a real user but quickly trips scripted
	// brute-force or enumeration. Separate instances so the auth and
	// bind-agent buckets don't share tokens.
	authLimiter := httpx.NewIPLimiter(rate.Every(200*time.Millisecond), 10)
	bindLimiter := httpx.NewIPLimiter(rate.Every(200*time.Millisecond), 10)
	// Uploads are cheap but we still cap them so a compromised admin token
	// can't DoS the disk: 1 req/sec, burst 5.
	uploadLimiter := httpx.NewIPLimiter(rate.Every(time.Second), 5)

	// API v1
	r.Route("/api/v1", func(r chi.Router) {
		// CSRF defence: reject state-changing browser requests whose Origin
		// isn't in CSRF_ALLOWED_ORIGINS. Non-browser callers (no Origin)
		// pass through. See httpx/csrf.go for the full policy.
		r.Use(httpx.EnforceOrigin)

		// Admin auth (anonymous — this mints the admin token)
		r.With(authLimiter.Middleware).Post("/admin/auth/login", adminh.Login)
		// Admin logout: clears the session cookie. Anonymous by design —
		// the worst a caller can do is tombstone their own cookie.
		r.Post("/admin/auth/logout", adminh.Logout)
		// Admin refresh — symmetric to /auth/refresh. See comment there for
		// the rationale on the anonymous + rate-limited combination.
		r.With(authLimiter.Middleware).Post("/admin/auth/refresh", adminh.Refresh)

		// Back-office bootstrap: re-read the admin's own profile after a
		// page reload (token survives in localStorage but the display
		// name doesn't). Accepts either platform- or agent_line-scope
		// admins; RequireAdmin("") still runs the subdomain + revocation
		// checks matching the token's own scope.
		r.With(auth.RequireAdmin("")).Get("/admin/auth/me", adminh.Me)

		// Shared token exchange: accepts a still-valid bearer token
		// (admin OR user) and issues the same token as an HttpOnly
		// session cookie. Used to transparently migrate pre-cookie
		// clients off localStorage. Rate limited alongside login so a
		// compromised header can't be amplified into cookie pollution.
		r.With(authLimiter.Middleware).Post("/auth/exchange", handlers.ExchangeToken)

		// Public banners feed (anonymous — rendered on the LIFF landing page
		// before login). Returns only enabled, in-window banners; internal
		// knobs (position, enabled, schedule) are stripped in the handler.
		r.Get("/banners", bannersH.List)

		// User auth (anonymous — LIFF login mints the user token)
		r.With(authLimiter.Middleware).Post("/auth/line/login", authH.LineLogin)
		// User logout: mirrors /admin/auth/logout.
		r.Post("/auth/logout", authH.Logout)
		// Refresh is anonymous by design — the refresh-token cookie IS the
		// credential. The handler does its own validation (hash lookup,
		// revocation check, user.enabled check) and rotates on success.
		// Rate limited alongside login so stolen refresh tokens can't be
		// amplified into a token-minting oracle.
		r.With(authLimiter.Middleware).Post("/auth/refresh", authH.Refresh)

		// Bind an already-logged-in user to an agent line.
		r.Group(func(r chi.Router) {
			r.Use(auth.RequireUser)
			r.Use(bindLimiter.Middleware)
			r.Post("/auth/bind-agent", authH.BindAgent)
		})

		// /me is intentionally only behind RequireUser — a disabled (or
		// unbound) user must still be able to read their own profile so the
		// LIFF client can render the "contact your agent" modal instead of
		// silently looping back to the login screen. The `enabled` field in
		// the response is what the client gates on.
		r.Group(func(r chi.Router) {
			r.Use(auth.RequireUser)
			r.Get("/me", meH.Me)
			// SSE kick-notification stream. Same guard as /me (a disabled
			// user must still be able to subscribe — the very purpose of the
			// stream is to accelerate telling them they're disabled).
			r.Get("/session/stream", handlers.SessionStreamUser)
		})

		// Admin SSE kick-notification stream. Any admin scope is acceptable;
		// RequireAdmin("") runs the normal scope+revocation checks. Placed
		// outside the /admin/auth block so it groups with /admin/auth/me
		// semantically as a session-level utility.
		r.With(auth.RequireAdmin("")).Get("/admin/session/stream", adminh.SessionStreamAdmin)

		// Access-granting endpoints keep the full live-revocation check so
		// disabling a user / agent line takes effect immediately.
		r.Group(func(r chi.Router) {
			r.Use(auth.RequireUserBound)
			r.Get("/services", svcH.List)
			r.Post("/services/{id}/launch", svcH.Launch)
		})

		// Platform admin (platform subdomain only)
		r.Route("/admin/agent-lines", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/", platformH.ListAgentLines)
			r.Post("/", platformH.CreateAgentLine)
			r.Get("/{id}", platformH.GetAgentLine)
			r.Patch("/{id}", platformH.UpdateAgentLine)
			r.Delete("/{id}", platformH.DeleteAgentLine)
			r.Post("/{id}/disable", platformH.DisableAgentLine)
			r.Post("/{id}/purge", platformH.PurgeAgentLine)
			r.Get("/{id}/entitlements", platformH.ListAgentLineEntitlements)
			r.Post("/{id}/services", platformH.GrantAgentLineService)
			r.Put("/{id}/services/{serviceID}", platformH.UpsertAgentLineEntitlement)
			r.Delete("/{id}/services/{serviceID}", platformH.RemoveAgentLineEntitlement)
		})
		r.Route("/admin/services", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/", platformH.ListServices)
			r.Post("/", platformH.CreateService)
			r.Get("/{id}", platformH.GetService)
			r.Patch("/{id}", platformH.UpdateService)
			r.Delete("/{id}", platformH.DeleteService)
			r.Post("/{id}/disable", platformH.DisableService)
			r.Post("/{id}/regenerate-sso-secret", platformH.RegenerateServiceSSOSecret)
			// Admin-proxy grants: who (which agent line) can administer this
			// service via the win369 proxy.
			r.Get("/{id}/admin-grants", platformH.ListServiceAdminGrants)
			r.Post("/{id}/admin-grants", platformH.CreateServiceAdminGrant)
			r.Delete("/{id}/admin-grants/{agent_line_id}", platformH.DeleteServiceAdminGrant)
		})
		r.Route("/admin/banners", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/", adminBannersH.List)
			r.Post("/", adminBannersH.Create)
			r.Get("/{id}", adminBannersH.Get)
			r.Patch("/{id}", adminBannersH.Update)
			r.Delete("/{id}", adminBannersH.Delete)
		})
		r.Route("/admin/admins", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/", platformH.ListAdmins)
			r.Post("/", platformH.CreateAdmin)
			r.Get("/{id}", platformH.GetAdmin)
			r.Patch("/{id}", platformH.UpdateAdmin)
			r.Delete("/{id}", platformH.DeleteAdmin)
		})
		r.Route("/admin/audit", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/access-logs", platformH.ListAccessLogs)
			r.Get("/actions", platformH.ListAuditActions)
		})
		// Image uploads (platform admin only). The matching read path is
		// registered below as an unauthenticated GET so LIFF / agent pages
		// can render icons without carrying the admin token.
		r.Route("/admin/uploads", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Use(uploadLimiter.Middleware)
			r.Post("/image", platformH.UploadImage)
		})
		// Public read of previously-uploaded images. Only GET; the handler
		// whitelists extensions and uses filepath.Base so traversal cannot
		// escape the uploads dir.
		r.Get("/uploads/{name}", adminh.ServeUpload)
		// Platform-scope user management across ALL agent lines. Namespaced
		// under /admin/platform/users to avoid colliding with the agent-line
		// scope /admin/users group registered below.
		r.Route("/admin/platform/users", func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
			r.Get("/", platformH.ListUsers)
			r.Get("/{id}", platformH.GetUser)
			r.Patch("/{id}", platformH.UpdateUser)
			r.Post("/{id}/disable", platformH.DisableUser)
			r.Delete("/{id}", platformH.DeleteUser)
		})

		// Agent-line admin (agent_line subdomain only)
		r.Group(func(r chi.Router) {
			r.Use(auth.RequireAdmin(string(agentline.ScopeAgentLine)))
			r.Get("/admin/dashboard", agentLineH.AgentLineDashboard)
			r.Get("/admin/activity", agentLineH.ListActivity)
			r.Get("/admin/agent/audit/access-logs", agentLineH.ListAccessLogs)
			r.Get("/admin/agent/services", agentLineH.ListAgentLineServices)
			r.Route("/admin/users", func(r chi.Router) {
				r.Get("/", agentLineH.ListUsers)
				r.Get("/{id}", agentLineH.GetUser)
				r.Patch("/{id}", agentLineH.UpdateUser)
				r.Post("/{id}/disable", agentLineH.DisableUser)
				r.Get("/{id}/entitlements", agentLineH.ListUserEntitlements)
				r.Post("/{id}/services", agentLineH.GrantUserService)
				r.Delete("/{id}/services/{serviceID}", agentLineH.RemoveUserEntitlement)
			})
		})
	})

	// Per-agent reverse proxy into external admin APIs (sportbot, bailine, ...).
	// Mounted at /api/agent/... (not /api/v1) to keep the proxy surface
	// architecturally separate from win369's own versioned API: upstream
	// services own their own versioning and we do not want clients to conflate
	// "proxied upstream v2 endpoint" with "win369 v1 change".
	//
	// Auth: agent_line-scope admin only. The gate inside the handler then
	// double-checks the service row + per-line grant before forwarding.
	//
	// The WS route is registered BEFORE the catch-all REST route so chi
	// matches the more specific /ws/* pattern first.
	r.Route("/api/agent/services/{code}", func(r chi.Router) {
		r.Use(httpx.EnforceOrigin)
		r.Use(auth.RequireAdmin(string(agentline.ScopeAgentLine)))
		// WebSocket upgrade path — bidirectional pipe to upstream.
		r.HandleFunc("/ws/*", agentProxyH.ProxyWebSocket)
		// Everything else under the :code prefix is a plain HTTP reverse
		// proxy. Use HandleFunc so GET/POST/PATCH/PUT/DELETE all land here.
		r.HandleFunc("/*", agentProxyH.ProxyHTTP)
	})

	// Platform-scope reverse proxy — same shape as the agent proxy but without
	// X-Agent-Scope injection, so the upstream serves full super-admin views
	// (cross-line stats, scans, etc.). Platform admins use this to operate each
	// service's own back office through a single win369-branded UI.
	r.Route("/api/platform/services/{code}", func(r chi.Router) {
		r.Use(httpx.EnforceOrigin)
		r.Use(auth.RequireAdmin(string(agentline.ScopePlatform)))
		r.HandleFunc("/ws/*", platformProxyH.ProxyWebSocket)
		r.HandleFunc("/*", platformProxyH.ProxyHTTP)
	})

	return r
}
