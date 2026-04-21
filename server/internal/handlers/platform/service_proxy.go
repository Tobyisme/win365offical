// Package platform holds HTTP handlers mounted on the platform subdomain.
// The primary feature here is the reverse proxy in this file, which forwards
// /api/platform/services/<code>/... to a service's upstream admin API with
// super-admin privileges — i.e. no X-Agent-Scope header, so the upstream
// returns data for ALL agent lines (stats, predictions, scans, etc.).
//
// Design decisions worth remembering:
//
//   - Structurally this mirrors handlers/agent/service_proxy.go but skips the
//     per-line grant check and deliberately does NOT inject X-Agent-Scope so
//     the upstream knows it is serving a platform-level caller. If a caller
//     wants to narrow to one agent line they can pass ?agent_scope=<code> in
//     the original query string and the upstream will honour it.
//
//   - Auth gate is platform-scope admin only (enforced at the router layer via
//     auth.RequireAdmin(ScopePlatform)). We still resolve the service row to
//     pick up the upstream base URL + auth token, and to reject services that
//     are disabled / soft-deleted / lack has_agent_admin.
//
//   - Upstream ADMIN_TOKEN is never returned to the browser.
package platform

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

	"win369/server/internal/app"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// Querier is the narrow slice of sqlcgen methods the proxy relies on.
type Querier interface {
	GetServiceByCode(ctx context.Context, code string) (sqlcgen.Service, error)
}

const (
	httpClientTimeout = 30 * time.Second
	wsIdleTimeout     = 5 * time.Minute
)

// ServiceProxyHandler wires the HTTP reverse proxy and the WebSocket bridge.
type ServiceProxyHandler struct {
	Queries    Querier
	HTTPClient *http.Client

	dialWebSocketUpstream func(ctx context.Context, urlStr string, opts *websocket.DialOptions) (*websocket.Conn, *http.Response, error)
}

// NewServiceProxyHandler returns a handler ready to serve /api/platform/services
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

func (h *ServiceProxyHandler) q() Querier {
	if h != nil && h.Queries != nil {
		return h.Queries
	}
	return app.Queries
}

type proxyContext struct {
	service   sqlcgen.Service
	baseURL   *url.URL
	remainder string
}

// Gate runs per-request authorization. The platform-scope admin check is done
// at the router via auth.RequireAdmin(ScopePlatform); here we just resolve the
// service row and upstream URL.
func (h *ServiceProxyHandler) Gate(w http.ResponseWriter, r *http.Request) *proxyContext {
	ctx := r.Context()

	code := chi.URLParam(r, "code")
	if code == "" {
		httpx.Error(w, r, httpx.ErrBadRequest("service code missing"))
		return nil
	}

	svc, err := h.q().GetServiceByCode(ctx, code)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			slog.InfoContext(ctx, "platform proxy: service code not found",
				slog.String("service_code", code),
			)
			httpx.Error(w, r, httpx.ErrNotFound("service not found"))
			return nil
		}
		slog.ErrorContext(ctx, "platform proxy: service lookup failed",
			slog.String("service_code", code),
			slog.Any("err", err),
		)
		httpx.Error(w, r, httpx.ErrInternal("service lookup failed"))
		return nil
	}

	if !svc.HasAgentAdmin || !svc.Enabled || svc.DeletedAt.Valid {
		slog.InfoContext(ctx, "platform proxy: service not admin-capable",
			slog.String("service_code", code),
			slog.Bool("has_agent_admin", svc.HasAgentAdmin),
			slog.Bool("enabled", svc.Enabled),
			slog.Bool("deleted", svc.DeletedAt.Valid),
		)
		httpx.Error(w, r, httpx.ErrForbidden("service not admin-capable"))
		return nil
	}

	if !svc.AgentAdminBaseUrl.Valid || strings.TrimSpace(svc.AgentAdminBaseUrl.String) == "" {
		slog.ErrorContext(ctx, "platform proxy: service has no agent_admin_base_url",
			slog.String("service_code", code),
		)
		httpx.Error(w, r, httpx.ErrInternal("service misconfigured: missing upstream base url"))
		return nil
	}
	base, err := url.ParseRequestURI(strings.TrimSpace(svc.AgentAdminBaseUrl.String))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") {
		slog.ErrorContext(ctx, "platform proxy: invalid agent_admin_base_url",
			slog.String("service_code", code),
			slog.String("base_url", svc.AgentAdminBaseUrl.String),
			slog.Any("err", err),
		)
		httpx.Error(w, r, httpx.ErrInternal("service misconfigured: invalid upstream base url"))
		return nil
	}

	return &proxyContext{
		service:   svc,
		baseURL:   base,
		remainder: extractRemainder(r),
	}
}

func extractRemainder(r *http.Request) string {
	wc := chi.URLParam(r, "*")
	return strings.TrimPrefix(wc, "/")
}

// ProxyHTTP handles /api/platform/services/:code/* for non-upgrade methods.
func (h *ServiceProxyHandler) ProxyHTTP(w http.ResponseWriter, r *http.Request) {
	pctx := h.Gate(w, r)
	if pctx == nil {
		return
	}
	h.serveHTTP(w, r, pctx)
}

func (h *ServiceProxyHandler) serveHTTP(w http.ResponseWriter, r *http.Request, pctx *proxyContext) {
	start := time.Now()

	target := *pctx.baseURL
	basePath := strings.TrimRight(pctx.baseURL.Path, "/")
	if pctx.remainder != "" {
		target.Path = basePath + "/" + pctx.remainder
	} else {
		target.Path = basePath
	}
	target.RawQuery = r.URL.RawQuery

	director := func(out *http.Request) {
		out.URL.Scheme = target.Scheme
		out.URL.Host = target.Host
		out.URL.Path = target.Path
		out.URL.RawQuery = target.RawQuery
		out.Host = target.Host

		// Drop any client-owned auth / scope headers, then re-inject ours.
		// Crucially we do NOT set X-Agent-Scope here — the upstream interprets
		// its absence as "platform caller, return everything".
		out.Header.Del("Authorization")
		out.Header.Del("X-Internal-Token")
		out.Header.Del("Cookie")
		out.Header.Del("X-Agent-Scope")
		out.Header.Del("X-Agent-Code")

		token := ""
		if pctx.service.AgentAdminAuthToken.Valid {
			token = strings.TrimSpace(pctx.service.AgentAdminAuthToken.String)
		}
		if token != "" {
			switch pctx.service.AgentAdminAuthScheme {
			case sqlcgen.ServiceAdminAuthSchemeInternalToken:
				out.Header.Set("X-Internal-Token", token)
			default:
				out.Header.Set("Authorization", "Bearer "+token)
			}
		}

		if out.Header.Get("User-Agent") == "" {
			out.Header.Set("User-Agent", "win369-platform-proxy/1")
		}
	}

	transport := http.DefaultTransport
	if h.HTTPClient != nil && h.HTTPClient.Transport != nil {
		transport = h.HTTPClient.Transport
	}

	rp := &httputil.ReverseProxy{
		Director:  director,
		Transport: transport,
		ErrorHandler: func(rw http.ResponseWriter, req *http.Request, err error) {
			slog.WarnContext(req.Context(), "platform proxy: upstream unavailable",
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
		ModifyResponse: func(resp *http.Response) error {
			for _, h := range hopByHopHeaders {
				resp.Header.Del(h)
			}
			slog.InfoContext(resp.Request.Context(), "platform proxy: upstream response",
				slog.String("service_code", pctx.service.Code),
				slog.String("method", resp.Request.Method),
				slog.Int("status", resp.StatusCode),
				slog.String("upstream", target.String()),
				slog.Duration("duration", time.Since(start)),
			)
			return nil
		},
	}

	ctx, cancel := context.WithTimeout(r.Context(), httpClientTimeout)
	defer cancel()

	rp.ServeHTTP(w, r.WithContext(ctx))
}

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

// ProxyWebSocket handles /api/platform/services/:code/ws/*.
func (h *ServiceProxyHandler) ProxyWebSocket(w http.ResponseWriter, r *http.Request) {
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

func (h *ServiceProxyHandler) serveWebSocket(w http.ResponseWriter, r *http.Request, pctx *proxyContext) {
	// chi's `/ws/*` pattern strips the `/ws/` prefix when populating the
	// wildcard, so pctx.remainder is just e.g. "dashboard". Upstream services
	// expose WebSocket routes under `/ws/...` on the same origin — put the
	// prefix back before joining.
	wsRemainder := "ws/" + pctx.remainder
	upstream := buildWebSocketURL(pctx.baseURL, wsRemainder, r.URL.RawQuery, pctx.service.AgentAdminAuthToken.String)

	clientConn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		slog.WarnContext(r.Context(), "platform proxy: ws accept failed",
			slog.String("service_code", pctx.service.Code),
			slog.Any("err", err),
		)
		return
	}
	defer clientConn.Close(websocket.StatusInternalError, "proxy exiting")

	dialCtx, dialCancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer dialCancel()

	dial := h.dialWebSocketUpstream
	if dial == nil {
		dial = func(ctx context.Context, u string, opts *websocket.DialOptions) (*websocket.Conn, *http.Response, error) {
			return websocket.Dial(ctx, u, opts)
		}
	}

	// Mirror the REST path: set upstream auth header. Do NOT set
	// X-Agent-Scope so the upstream returns full-fat platform data.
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

	upstreamConn, _, err := dial(dialCtx, upstream, &websocket.DialOptions{
		HTTPClient: h.HTTPClient,
		HTTPHeader: wsHeader,
	})
	if err != nil {
		slog.WarnContext(r.Context(), "platform proxy: ws upstream dial failed",
			slog.String("service_code", pctx.service.Code),
			slog.String("upstream", upstream),
			slog.Any("err", err),
		)
		clientConn.Close(websocket.StatusBadGateway, "upstream unavailable")
		return
	}
	defer upstreamConn.Close(websocket.StatusInternalError, "proxy exiting")

	slog.InfoContext(r.Context(), "platform proxy: ws established",
		slog.String("service_code", pctx.service.Code),
	)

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
			slog.InfoContext(r.Context(), "platform proxy: ws closed",
				slog.String("service_code", pctx.service.Code),
				slog.Any("err", err),
			)
		}
	case <-idle.C:
		slog.InfoContext(r.Context(), "platform proxy: ws idle timeout",
			slog.String("service_code", pctx.service.Code),
		)
		clientConn.Close(websocket.StatusNormalClosure, "idle timeout")
		upstreamConn.Close(websocket.StatusNormalClosure, "idle timeout")
	case <-r.Context().Done():
	}
}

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

// buildWebSocketURL constructs the ws:// or wss:// URL the proxy dials.
// Unlike the agent version, we do not force agent_scope onto the query — if
// the caller passed one (to narrow to a specific line), it is preserved.
// We DO inject `?token=<admin_token>` as a query fallback because browser WS
// clients can't set custom headers on the upgrade, and bailine's upstream
// reads the token from the URL (not the Authorization header) when gating
// the dashboard stream — without this the upstream closes with 4001.
func buildWebSocketURL(base *url.URL, remainder, rawQuery, token string) string {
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
	if q.Get("token") == "" && strings.TrimSpace(token) != "" {
		q.Set("token", strings.TrimSpace(token))
	}
	u.RawQuery = q.Encode()
	return u.String()
}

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
