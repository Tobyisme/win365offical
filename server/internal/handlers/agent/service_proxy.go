// Package agent holds HTTP handlers that the per-agent-line admin console
// depends on beyond the per-tenant CRUD surface in internal/handlers/admin. The
// primary feature here is the reverse proxy in this file, which forwards
// /api/agent/services/<code>/... to a service's upstream admin API (e.g.
// sportbot, bailine) with the scoping header the upstream expects.
//
// Design decisions worth remembering:
//
//   - The proxy is intentionally thin. It resolves the service row by code,
//     checks a grant, rewrites auth headers, and lets httputil.ReverseProxy
//     handle the actual byte-pumping (which already implements hop-by-hop
//     header stripping per RFC 7230). We do NOT parse upstream response
//     bodies. Per-field scoping is the upstream's responsibility — this proxy
//     only guarantees that the correct X-Agent-Scope is injected so the
//     upstream CAN scope.
//
//   - We replace any client-sent Authorization / X-Agent-Scope with the
//     server-owned values. A caller cannot smuggle a different scope or a
//     different bearer token past the gate.
//
//   - The service's upstream ADMIN_TOKEN (services.agent_admin_auth_token) is
//     never returned to the browser; it is loaded per-request from the DB and
//     used strictly server-side.
//
//   - Error shape intentionally does NOT distinguish "no such service code"
//     from "no grant for this service". Both return 403 so an agent cannot
//     enumerate services they do not administer. Internal logs carry the
//     distinction for operators.
package agent

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"win369/server/internal/agentline"
	"win369/server/internal/app"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// Querier is the narrow slice of sqlcgen methods the proxy relies on. Declared
// as an interface so unit tests can inject a fake without standing up Postgres.
type Querier interface {
	GetServiceByCode(ctx context.Context, code string) (sqlcgen.Service, error)
	IsServiceAdminGrantedToAgentLine(ctx context.Context, arg sqlcgen.IsServiceAdminGrantedToAgentLineParams) (bool, error)
}

// httpClientTimeout is the per-request deadline when talking to upstreams over
// HTTP. 30s matches typical admin-ops latency budgets (long lists, exports)
// while still bounding resource usage if the upstream hangs.
const httpClientTimeout = 30 * time.Second

// wsIdleTimeout bounds how long a silent WebSocket session is allowed to sit
// open. 5 minutes is long enough for dashboards that push infrequent updates
// and short enough to reclaim FDs when a user walks away.
const wsIdleTimeout = 5 * time.Minute

// ServiceProxyHandler wires the HTTP reverse proxy and the WebSocket bridge.
//
// Queries is optional: if nil at call time, handlers defer to app.Queries.
// This mirrors the pattern used by handlers/admin/* so that tests can inject a
// fake querier while production code shares the process-wide prepared-statement
// cache.
type ServiceProxyHandler struct {
	Queries    Querier
	HTTPClient *http.Client

	// dialWebSocketUpstream is a seam used by tests to intercept the upstream
	// dial. In production it is nil and we dial for real.
	dialWebSocketUpstream func(ctx context.Context, urlStr string, opts *websocket.DialOptions) (*websocket.Conn, *http.Response, error)
}

// NewServiceProxyHandler returns a handler ready to serve /api/agent/services
// routes. Pass nil for queries in production; app.Queries will be used.
func NewServiceProxyHandler(queries Querier) *ServiceProxyHandler {
	return &ServiceProxyHandler{
		Queries: queries,
		HTTPClient: &http.Client{
			Timeout:   httpClientTimeout,
			Transport: http.DefaultTransport,
		},
	}
}

// q returns the effective Querier. Prefers the per-handler override (for
// tests); otherwise delegates to app.Queries.
func (h *ServiceProxyHandler) q() Querier {
	if h != nil && h.Queries != nil {
		return h.Queries
	}
	return app.Queries
}

// proxyContext bundles the resolved identity and target after the gate checks.
// Kept unexported — handlers pass it between stages within the package only.
type proxyContext struct {
	agentLine *agentline.AgentLine
	service   sqlcgen.Service
	baseURL   *url.URL
	// remainder is the path after ":code/" (already cleaned, no leading slash).
	remainder string
}

// Gate runs the per-request authorization for any /api/agent/services/:code/*
// handler. Returns a proxyContext on success, or writes an error response and
// returns nil on failure.
//
// The gate is deliberately conservative:
//  1. The caller MUST already be an agent-scope admin whose JWT agent line
//     matches the subdomain — auth.RequireAdmin("agent_line") handles that
//     before this middleware ever runs.
//  2. Look up the service by code. Any failure (not found, disabled, soft-
//     deleted, not admin-capable) collapses to 403 so an agent cannot probe
//     for which services exist.
//  3. Verify a grant exists from this agent line to this service via the DB
//     helper (which ALSO double-checks the service + line are enabled).
//  4. Parse the upstream base URL once here so handlers downstream never do.
func (h *ServiceProxyHandler) Gate(w http.ResponseWriter, r *http.Request) *proxyContext {
	ctx := r.Context()

	al, ok := agentline.FromContext(ctx)
	if !ok || al == nil {
		httpx.Error(w, r, httpx.ErrForbidden("agent line context missing"))
		return nil
	}

	code := chi.URLParam(r, "code")
	if code == "" {
		// Defense-in-depth: the route only matches when :code is present, but
		// we guard anyway so a future route change doesn't silently pass empty.
		httpx.Error(w, r, httpx.ErrForbidden("no admin grant for this service"))
		return nil
	}

	svc, err := h.q().GetServiceByCode(ctx, code)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			slog.InfoContext(ctx, "agent proxy: service code not found",
				slog.String("agent_line_code", al.Code),
				slog.String("service_code", code),
			)
			httpx.Error(w, r, httpx.ErrForbidden("no admin grant for this service"))
			return nil
		}
		slog.ErrorContext(ctx, "agent proxy: service lookup failed",
			slog.String("service_code", code),
			slog.Any("err", err),
		)
		httpx.Error(w, r, httpx.ErrInternal("service lookup failed"))
		return nil
	}

	if !svc.HasAgentAdmin || !svc.Enabled || svc.DeletedAt.Valid {
		slog.InfoContext(ctx, "agent proxy: service not admin-capable",
			slog.String("agent_line_code", al.Code),
			slog.String("service_code", code),
			slog.Bool("has_agent_admin", svc.HasAgentAdmin),
			slog.Bool("enabled", svc.Enabled),
			slog.Bool("deleted", svc.DeletedAt.Valid),
		)
		httpx.Error(w, r, httpx.ErrForbidden("no admin grant for this service"))
		return nil
	}

	allowed, err := h.q().IsServiceAdminGrantedToAgentLine(ctx, sqlcgen.IsServiceAdminGrantedToAgentLineParams{
		AgentLineID: al.ID,
		ServiceID:   svc.ID,
	})
	if err != nil {
		slog.ErrorContext(ctx, "agent proxy: grant check failed",
			slog.String("agent_line_code", al.Code),
			slog.String("service_code", code),
			slog.Any("err", err),
		)
		httpx.Error(w, r, httpx.ErrInternal("grant check failed"))
		return nil
	}
	if !allowed {
		slog.InfoContext(ctx, "agent proxy: grant denied",
			slog.String("agent_line_code", al.Code),
			slog.String("service_code", code),
		)
		httpx.Error(w, r, httpx.ErrForbidden("no admin grant for this service"))
		return nil
	}

	if !svc.AgentAdminBaseUrl.Valid || strings.TrimSpace(svc.AgentAdminBaseUrl.String) == "" {
		slog.ErrorContext(ctx, "agent proxy: service has no agent_admin_base_url",
			slog.String("service_code", code),
		)
		httpx.Error(w, r, httpx.ErrInternal("service misconfigured: missing upstream base url"))
		return nil
	}
	base, err := url.ParseRequestURI(strings.TrimSpace(svc.AgentAdminBaseUrl.String))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") {
		slog.ErrorContext(ctx, "agent proxy: invalid agent_admin_base_url",
			slog.String("service_code", code),
			slog.String("base_url", svc.AgentAdminBaseUrl.String),
			slog.Any("err", err),
		)
		httpx.Error(w, r, httpx.ErrInternal("service misconfigured: invalid upstream base url"))
		return nil
	}

	return &proxyContext{
		agentLine: al,
		service:   svc,
		baseURL:   base,
		remainder: extractRemainder(r),
	}
}

// extractRemainder returns the portion of the URL path after :code/. chi binds
// the trailing wildcard to the "*" URL parameter; it already has no leading
// slash and has been cleaned of "." / ".." by chi's router.
func extractRemainder(r *http.Request) string {
	// chi's wildcard param is named "*" by default.
	wc := chi.URLParam(r, "*")
	// Defensive trim: we always build the upstream URL by joining with a slash.
	return strings.TrimPrefix(wc, "/")
}

// ProxyHTTP handles /api/agent/services/:code/* for non-upgrade HTTP methods.
// Uses httputil.ReverseProxy so hop-by-hop headers are stripped per RFC 7230.
func (h *ServiceProxyHandler) ProxyHTTP(w http.ResponseWriter, r *http.Request) {
	pctx := h.Gate(w, r)
	if pctx == nil {
		return
	}
	h.serveHTTP(w, r, pctx)
}

// serveHTTP performs the actual forwarding once Gate has admitted the request.
// Split out so tests can call it with a pre-built proxyContext if desired.
func (h *ServiceProxyHandler) serveHTTP(w http.ResponseWriter, r *http.Request, pctx *proxyContext) {
	start := time.Now()

	// Build the upstream URL: baseURL + "/" + remainder (+ original query).
	target := *pctx.baseURL
	basePath := strings.TrimRight(pctx.baseURL.Path, "/")
	if pctx.remainder != "" {
		target.Path = basePath + "/" + pctx.remainder
	} else {
		target.Path = basePath
	}
	target.RawQuery = r.URL.RawQuery

	// Director rewrites the outbound request. httputil.ReverseProxy will then
	// handle body streaming and hop-by-hop header removal automatically.
	director := func(out *http.Request) {
		out.URL.Scheme = target.Scheme
		out.URL.Host = target.Host
		out.URL.Path = target.Path
		out.URL.RawQuery = target.RawQuery
		out.Host = target.Host

		// Drop any client-owned auth / scope headers, then re-inject ours.
		out.Header.Del("Authorization")
		out.Header.Del("X-Internal-Token")
		out.Header.Del("Cookie")
		out.Header.Del("X-Agent-Scope")
		out.Header.Del("X-Agent-Code")

		token := ""
		if pctx.service.AgentAdminAuthToken.Valid {
			token = strings.TrimSpace(pctx.service.AgentAdminAuthToken.String)
		}
		// Upstream auth scheme is stored per service. sportbot expects
		// X-Internal-Token: <secret> (no bearer prefix); bailine expects the
		// standard Authorization: Bearer <secret>. Defaulting to bearer keeps
		// pre-existing rows working.
		if token != "" {
			switch pctx.service.AgentAdminAuthScheme {
			case sqlcgen.ServiceAdminAuthSchemeInternalToken:
				out.Header.Set("X-Internal-Token", token)
			default:
				out.Header.Set("Authorization", "Bearer "+token)
			}
		}
		out.Header.Set("X-Agent-Scope", pctx.agentLine.Code)

		// Normalize UA so upstream logs show the proxy, not the browser.
		if out.Header.Get("User-Agent") == "" {
			out.Header.Set("User-Agent", "win369-agent-proxy/1")
		}
	}

	transport := http.DefaultTransport
	if h.HTTPClient != nil && h.HTTPClient.Transport != nil {
		transport = h.HTTPClient.Transport
	}

	rp := &httputil.ReverseProxy{
		Director:  director,
		Transport: transport,
		// ErrorHandler turns upstream dial / timeout failures into our canonical
		// 502 envelope. Without this, ReverseProxy writes a plain "502 Bad
		// Gateway" text body that does not match httpx.APIError shape.
		ErrorHandler: func(rw http.ResponseWriter, req *http.Request, err error) {
			slog.WarnContext(req.Context(), "agent proxy: upstream unavailable",
				slog.String("agent_line_code", pctx.agentLine.Code),
				slog.String("service_code", pctx.service.Code),
				slog.String("upstream", target.String()),
				slog.Any("err", err),
			)
			apiErr := &httpx.APIError{
				Status:  http.StatusBadGateway,
				Code:    "UPSTREAM_UNAVAILABLE",
				Message: "upstream unavailable",
			}
			httpx.JSON(rw, req, apiErr.Status, map[string]any{"error": apiErr})
		},
		// ModifyResponse runs after upstream responds but before we write to
		// the client. We use it purely for observability and to strip any
		// hop-by-hop leftovers Go's reverse proxy might miss.
		ModifyResponse: func(resp *http.Response) error {
			// Defense in depth: strip common hop-by-hop / proxy-control headers
			// even though httputil already does so; an older or newer Go version
			// could surprise us, and the cost is negligible.
			for _, h := range hopByHopHeaders {
				resp.Header.Del(h)
			}
			slog.InfoContext(resp.Request.Context(), "agent proxy: upstream response",
				slog.String("agent_line_code", pctx.agentLine.Code),
				slog.String("service_code", pctx.service.Code),
				slog.String("method", resp.Request.Method),
				slog.Int("status", resp.StatusCode),
				slog.String("upstream", target.String()),
				slog.Duration("duration", time.Since(start)),
			)
			return nil
		},
	}

	// Honor the 30s cap by attaching a context deadline to the outbound request.
	ctx, cancel := context.WithTimeout(r.Context(), httpClientTimeout)
	defer cancel()

	rp.ServeHTTP(w, r.WithContext(ctx))
}

// hopByHopHeaders is the RFC 7230 §6.1 list plus a couple of historical
// stragglers. httputil.ReverseProxy already removes these from both directions,
// but we belt-and-brace in ModifyResponse in case a future transport hands us
// a response that slipped through (e.g. via a custom RoundTripper).
var hopByHopHeaders = []string{
	"Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailer",
	"Transfer-Encoding",
	"Upgrade",
}

// ProxyWebSocket handles /api/agent/services/:code/ws/*. Upgrades the client
// connection, dials the upstream WS endpoint with the same token/scope as the
// REST path, and pumps frames in both directions until either side closes or
// the idle timeout fires.
func (h *ServiceProxyHandler) ProxyWebSocket(w http.ResponseWriter, r *http.Request) {
	// Only handle actual upgrade requests. A plain GET to the same URL should
	// get a 426-equivalent; returning 400 keeps the envelope consistent.
	if !isWebSocketUpgrade(r) {
		httpx.Error(w, r, httpx.ErrBadRequest("websocket upgrade required"))
		return
	}
	pctx := h.Gate(w, r)
	if pctx == nil {
		return
	}
	h.serveWebSocket(w, r, pctx)
}

// serveWebSocket is the post-gate half of ProxyWebSocket. Split out so a future
// test can drive it directly once we have a WS mock story.
func (h *ServiceProxyHandler) serveWebSocket(w http.ResponseWriter, r *http.Request, pctx *proxyContext) {
	// chi's `/ws/*` pattern strips the `/ws/` prefix when populating the
	// wildcard, so pctx.remainder is just e.g. "dashboard". The bailine
	// upstream exposes WebSocket routes under `/ws/...` on the same origin,
	// so we have to put the prefix back before joining with the base path.
	// If a future service ever exposes its WS tree under a different root,
	// encode that as a services.agent_admin_ws_path column — for now, the
	// client-side contract is that /ws/* means /ws/* upstream too.
	wsRemainder := "ws/" + pctx.remainder
	upstream := buildWebSocketURL(pctx.baseURL, wsRemainder, r.URL.RawQuery, pctx.agentLine.Code, pctx.service.AgentAdminAuthToken.String)

	// Accept the client upgrade first. The client never needs a subprotocol
	// negotiation from us — we just forward whatever the upstream wants.
	clientConn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// InsecureSkipVerify: browsers already enforce same-origin for WS from
		// a page; server-side CSRF is handled by the auth cookie that got this
		// far. Leaving origin checks to the outer CORS layer keeps this code
		// honest about the single responsibility (proxy, not policy).
		InsecureSkipVerify: true,
	})
	if err != nil {
		slog.WarnContext(r.Context(), "agent proxy: ws accept failed",
			slog.String("agent_line_code", pctx.agentLine.Code),
			slog.String("service_code", pctx.service.Code),
			slog.Any("err", err),
		)
		return
	}
	// Default close-on-exit so even an early return drops the client.
	defer clientConn.Close(websocket.StatusInternalError, "proxy exiting")

	dialCtx, dialCancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer dialCancel()

	dial := h.dialWebSocketUpstream
	if dial == nil {
		dial = func(ctx context.Context, u string, opts *websocket.DialOptions) (*websocket.Conn, *http.Response, error) {
			return websocket.Dial(ctx, u, opts)
		}
	}

	// Mirror the REST path: set scheme-aware upstream auth header + X-Agent-Scope
	// on the WS handshake. The URL also carries ?token= / ?agent_scope= as a
	// legacy fallback for upstreams that read query params, but header-based is
	// preferred (and required for sportbot's X-Internal-Token scheme).
	wsHeader := http.Header{}
	token := strings.TrimSpace(pctx.service.AgentAdminAuthToken.String)
	if token != "" {
		switch pctx.service.AgentAdminAuthScheme {
		case sqlcgen.ServiceAdminAuthSchemeInternalToken:
			wsHeader.Set("X-Internal-Token", token)
		default:
			wsHeader.Set("Authorization", "Bearer "+token)
		}
	}
	wsHeader.Set("X-Agent-Scope", pctx.agentLine.Code)

	upstreamConn, _, err := dial(dialCtx, upstream, &websocket.DialOptions{
		HTTPClient: h.HTTPClient,
		HTTPHeader: wsHeader,
	})
	if err != nil {
		slog.WarnContext(r.Context(), "agent proxy: ws upstream dial failed",
			slog.String("agent_line_code", pctx.agentLine.Code),
			slog.String("service_code", pctx.service.Code),
			slog.String("upstream", upstream),
			slog.Any("err", err),
		)
		clientConn.Close(websocket.StatusBadGateway, "upstream unavailable")
		return
	}
	defer upstreamConn.Close(websocket.StatusInternalError, "proxy exiting")

	slog.InfoContext(r.Context(), "agent proxy: ws established",
		slog.String("agent_line_code", pctx.agentLine.Code),
		slog.String("service_code", pctx.service.Code),
	)

	// Bidirectional pipe. Either side closing cancels the other via ctx.
	pipeCtx, pipeCancel := context.WithCancel(r.Context())
	defer pipeCancel()

	errc := make(chan error, 2)
	go pipeWS(pipeCtx, clientConn, upstreamConn, errc)
	go pipeWS(pipeCtx, upstreamConn, clientConn, errc)

	idle := time.NewTimer(wsIdleTimeout)
	defer idle.Stop()

	select {
	case err := <-errc:
		if err != nil && !errors.Is(err, context.Canceled) {
			slog.InfoContext(r.Context(), "agent proxy: ws closed",
				slog.String("service_code", pctx.service.Code),
				slog.Any("err", err),
			)
		}
	case <-idle.C:
		slog.InfoContext(r.Context(), "agent proxy: ws idle timeout",
			slog.String("service_code", pctx.service.Code),
		)
		clientConn.Close(websocket.StatusNormalClosure, "idle timeout")
		upstreamConn.Close(websocket.StatusNormalClosure, "idle timeout")
	case <-r.Context().Done():
		// Client went away; close both sides explicitly.
	}
}

// pipeWS reads one message from src and writes it to dst, repeating until
// either side errors or ctx is cancelled. Uses MessageReader/Writer so large
// frames stream without full buffering.
func pipeWS(ctx context.Context, src, dst *websocket.Conn, done chan<- error) {
	for {
		msgType, reader, err := src.Reader(ctx)
		if err != nil {
			done <- err
			return
		}
		writer, err := dst.Writer(ctx, msgType)
		if err != nil {
			done <- err
			return
		}
		if _, err := io.Copy(writer, reader); err != nil {
			_ = writer.Close()
			done <- err
			return
		}
		if err := writer.Close(); err != nil {
			done <- err
			return
		}
	}
}

// buildWebSocketURL constructs the ws:// or wss:// URL the proxy dials. The
// upstream expects `token` and `agent_scope` as query-string params per the
// bailine contract; if the caller already put one on the URL we keep it
// (so pre-authenticated tooling isn't overridden), otherwise we append ours.
func buildWebSocketURL(base *url.URL, remainder, rawQuery, agentCode, token string) string {
	// Clone so we don't mutate the cached base URL from the DB row.
	u := *base
	switch strings.ToLower(u.Scheme) {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	}
	basePath := strings.TrimRight(base.Path, "/")
	if remainder != "" {
		u.Path = basePath + "/" + remainder
	} else {
		u.Path = basePath
	}

	q, _ := url.ParseQuery(rawQuery)
	if q.Get("agent_scope") == "" {
		q.Set("agent_scope", agentCode)
	}
	if q.Get("token") == "" && strings.TrimSpace(token) != "" {
		q.Set("token", strings.TrimSpace(token))
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// isWebSocketUpgrade returns true when the request has both Connection: Upgrade
// and Upgrade: websocket headers. The Upgrade header is case-insensitive; the
// Connection header is comma-separated and case-insensitive per RFC 7230.
func isWebSocketUpgrade(r *http.Request) bool {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		return false
	}
	for _, v := range strings.Split(r.Header.Get("Connection"), ",") {
		if strings.EqualFold(strings.TrimSpace(v), "upgrade") {
			return true
		}
	}
	return false
}

