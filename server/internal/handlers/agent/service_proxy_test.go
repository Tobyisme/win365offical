package agent

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/agentline"
	"win369/server/internal/db/sqlcgen"
)

// fakeQuerier is a table-driven stub for Querier. Tests populate the fields
// they care about; anything left zero behaves as "not found" / "not allowed".
type fakeQuerier struct {
	service    sqlcgen.Service
	serviceErr error
	grantOK    bool
	grantErr   error

	// Seen arguments for per-test assertions.
	lastCode     string
	lastGrantArg sqlcgen.IsServiceAdminGrantedToAgentLineParams
}

func (f *fakeQuerier) GetServiceByCode(ctx context.Context, code string) (sqlcgen.Service, error) {
	f.lastCode = code
	if f.serviceErr != nil {
		return sqlcgen.Service{}, f.serviceErr
	}
	return f.service, nil
}

func (f *fakeQuerier) IsServiceAdminGrantedToAgentLine(ctx context.Context, arg sqlcgen.IsServiceAdminGrantedToAgentLineParams) (bool, error) {
	f.lastGrantArg = arg
	if f.grantErr != nil {
		return false, f.grantErr
	}
	return f.grantOK, nil
}

// newTestAgentLine returns a valid *agentline.AgentLine for test context
// injection. Each test uses a fresh UUID so cross-test state cannot collide.
func newTestAgentLine(code string) *agentline.AgentLine {
	return &agentline.AgentLine{
		ID:      uuid.New(),
		Code:    code,
		Name:    "Test Line " + code,
		Enabled: true,
	}
}

// buildRouter assembles a minimal chi router that mirrors what router.go
// wires in production: a URL param for :code plus the wildcard catch-all. We
// do NOT include auth middleware here because those layers are tested
// separately — the proxy's internal Gate is what we're exercising.
func buildRouter(h *ServiceProxyHandler, al *agentline.AgentLine) http.Handler {
	r := chi.NewRouter()
	// Inject the AgentLine into context the same way production middleware
	// would, so Gate() can read it from ctx.
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := agentline.WithAgentLine(req.Context(), al)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Route("/api/agent/services/{code}", func(r chi.Router) {
		r.HandleFunc("/ws/*", h.ProxyWebSocket)
		r.HandleFunc("/*", h.ProxyHTTP)
	})
	return r
}

// makeLiveService produces a fully-valid Service row pointing at the given
// upstream URL. Tests can flip fields on the returned struct to simulate
// disabled / deleted / misconfigured rows.
func makeLiveService(upstream string) sqlcgen.Service {
	return sqlcgen.Service{
		ID:                  uuid.New(),
		Code:                "sportbot",
		Name:                "Sportbot",
		Enabled:             true,
		HasAgentAdmin:       true,
		AgentAdminBaseUrl:   pgtype.Text{String: upstream, Valid: true},
		AgentAdminAuthToken: pgtype.Text{String: "UPSTREAM-ADMIN-SECRET", Valid: true},
	}
}

// readErrorEnvelope parses a httpx error envelope into a map so tests can
// assert on the code/message fields without importing the APIError type.
func readErrorEnvelope(t *testing.T, body io.Reader) map[string]any {
	t.Helper()
	var env struct {
		Error map[string]any `json:"error"`
	}
	if err := json.NewDecoder(body).Decode(&env); err != nil {
		t.Fatalf("decode error envelope: %v", err)
	}
	return env.Error
}

// --- Middleware / gate tests -------------------------------------------------

// An unknown service code must surface as 403, NOT 404, to prevent enumeration.
func TestGate_UnknownCodeReturns403(t *testing.T) {
	fq := &fakeQuerier{serviceErr: pgx.ErrNoRows}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/nosuch/anything")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", resp.StatusCode)
	}
	env := readErrorEnvelope(t, resp.Body)
	if env["code"] != "FORBIDDEN" {
		t.Fatalf("error code = %v, want FORBIDDEN", env["code"])
	}
}

// Even when the service exists, a missing grant must also be 403.
func TestGate_NoGrantReturns403(t *testing.T) {
	svc := makeLiveService("http://example.invalid")
	fq := &fakeQuerier{service: svc, grantOK: false}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/users")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", resp.StatusCode)
	}
	if fq.lastGrantArg.AgentLineID != al.ID || fq.lastGrantArg.ServiceID != svc.ID {
		t.Fatalf("grant check called with wrong args: %+v (agent want %s, service want %s)",
			fq.lastGrantArg, al.ID, svc.ID)
	}
}

// Service exists but has_agent_admin=false must also be 403 — we do not
// differentiate from "no grant" to the caller.
func TestGate_ServiceLacksAdminReturns403(t *testing.T) {
	svc := makeLiveService("http://example.invalid")
	svc.HasAgentAdmin = false
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/users")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", resp.StatusCode)
	}
}

// Disabled service must also be 403.
func TestGate_DisabledServiceReturns403(t *testing.T) {
	svc := makeLiveService("http://example.invalid")
	svc.Enabled = false
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/users")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", resp.StatusCode)
	}
}

// --- Pass-through tests ------------------------------------------------------

// A successful GET must stream the upstream body/status/content-type
// unchanged.
func TestProxy_GET_PassesThroughBodyAndStatus(t *testing.T) {
	var sawHeaders http.Header
	var sawPath string
	var sawQuery string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawHeaders = r.Header.Clone()
		sawPath = r.URL.Path
		sawQuery = r.URL.RawQuery
		w.Header().Set("Content-Type", "application/vnd.example+json")
		w.WriteHeader(http.StatusTeapot)
		_, _ = w.Write([]byte(`{"users":[{"id":1}]}`))
	}))
	defer upstream.Close()

	svc := makeLiveService(upstream.URL)
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/api/admin/users?limit=10&foo=bar")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusTeapot {
		t.Fatalf("status = %d, want 418", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/vnd.example+json" {
		t.Fatalf("content-type = %q, want application/vnd.example+json", ct)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if string(body) != `{"users":[{"id":1}]}` {
		t.Fatalf("body = %q", body)
	}
	if sawPath != "/api/admin/users" {
		t.Fatalf("upstream path = %q, want /api/admin/users", sawPath)
	}
	if sawQuery != "limit=10&foo=bar" {
		t.Fatalf("upstream query = %q, want limit=10&foo=bar", sawQuery)
	}
	if got := sawHeaders.Get("X-Agent-Scope"); got != "A001" {
		t.Fatalf("X-Agent-Scope upstream = %q, want A001", got)
	}
	if got := sawHeaders.Get("Authorization"); got != "Bearer UPSTREAM-ADMIN-SECRET" {
		t.Fatalf("Authorization upstream = %q, want Bearer UPSTREAM-ADMIN-SECRET", got)
	}
}

// A POST with a body must forward the body bytes unchanged.
func TestProxy_POST_ForwardsBodyUnchanged(t *testing.T) {
	wantBody := `{"action":"disable","reason":"abuse"}`
	var sawBody []byte
	var sawMethod string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawMethod = r.Method
		sawBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	svc := makeLiveService(upstream.URL)
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodPost,
		ts.URL+"/api/agent/services/sportbot/api/admin/users/u1/disable",
		strings.NewReader(wantBody),
	)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", resp.StatusCode)
	}
	if sawMethod != http.MethodPost {
		t.Fatalf("upstream method = %q, want POST", sawMethod)
	}
	if string(sawBody) != wantBody {
		t.Fatalf("upstream body = %q, want %q", sawBody, wantBody)
	}
}

// Header handling: the client's Authorization + X-Agent-Scope + Cookie must
// all be stripped before reaching upstream, and replaced/augmented with the
// proxy-owned values. Allowed pass-through (Content-Type, Accept,
// X-Request-ID) must survive.
func TestProxy_DropsClientAuthHeaders(t *testing.T) {
	var sawHeaders http.Header
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawHeaders = r.Header.Clone()
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	svc := makeLiveService(upstream.URL)
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/agent/services/sportbot/api/admin/users", nil)
	req.Header.Set("Authorization", "Bearer CLIENT-EVIL-TOKEN")
	req.Header.Set("X-Agent-Scope", "HACKED")
	req.Header.Set("X-Agent-Code", "EVIL")
	req.Header.Set("Cookie", "session=abc")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Request-ID", "req-1234")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if got := sawHeaders.Get("Authorization"); got != "Bearer UPSTREAM-ADMIN-SECRET" {
		t.Fatalf("upstream Authorization = %q, want proxy-owned token", got)
	}
	if got := sawHeaders.Get("X-Agent-Scope"); got != "A001" {
		t.Fatalf("upstream X-Agent-Scope = %q, want A001 (client's HACKED must be dropped)", got)
	}
	// Cookie must be dropped entirely.
	if got := sawHeaders.Get("Cookie"); got != "" {
		t.Fatalf("upstream Cookie = %q, want empty", got)
	}
	// X-Agent-Code (our subdomain selector) must not leak upstream; upstream
	// already gets the scope via X-Agent-Scope.
	if got := sawHeaders.Get("X-Agent-Code"); got != "" {
		t.Fatalf("upstream X-Agent-Code = %q, want empty", got)
	}
	// Pass-through headers survive.
	if got := sawHeaders.Get("Accept"); got != "application/json" {
		t.Fatalf("upstream Accept = %q, want application/json", got)
	}
	if got := sawHeaders.Get("X-Request-ID"); got != "req-1234" {
		t.Fatalf("upstream X-Request-ID = %q, want req-1234", got)
	}
}

// Upstream down / unreachable → 502 with canonical envelope.
func TestProxy_UpstreamDown_Returns502(t *testing.T) {
	// Point at a port guaranteed to be closed on localhost.
	svc := makeLiveService("http://127.0.0.1:1") // port 1 is reserved + unbound on dev machines.
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/ping")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", resp.StatusCode)
	}
	env := readErrorEnvelope(t, resp.Body)
	if env["message"] != "upstream unavailable" {
		t.Fatalf("error message = %v, want upstream unavailable", env["message"])
	}
}

// Hop-by-hop headers from upstream must not reach the client.
func TestProxy_StripsHopByHopResponseHeaders(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Connection", "close")
		w.Header().Set("Keep-Alive", "timeout=5")
		w.Header().Set("Proxy-Authenticate", "Basic realm=upstream")
		w.Header().Set("X-App-Data", "keepme")
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	svc := makeLiveService(upstream.URL)
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/anything")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	// Hop-by-hop headers must not surface to the client.
	if v := resp.Header.Get("Proxy-Authenticate"); v != "" {
		t.Fatalf("Proxy-Authenticate leaked to client = %q", v)
	}
	if v := resp.Header.Get("Keep-Alive"); v != "" {
		t.Fatalf("Keep-Alive leaked to client = %q", v)
	}
	// Non-hop-by-hop header must pass through.
	if v := resp.Header.Get("X-App-Data"); v != "keepme" {
		t.Fatalf("X-App-Data = %q, want keepme", v)
	}
}

// --- Unit tests on helpers ---------------------------------------------------

func TestBuildWebSocketURL_HTTPToWS(t *testing.T) {
	base, _ := url.Parse("http://bailine:8080")
	got := buildWebSocketURL(base, "ws/dashboard", "", "A001", "TOKEN123")

	u, err := url.Parse(got)
	if err != nil {
		t.Fatalf("parse result: %v", err)
	}
	if u.Scheme != "ws" {
		t.Fatalf("scheme = %q, want ws", u.Scheme)
	}
	if u.Path != "/ws/dashboard" {
		t.Fatalf("path = %q, want /ws/dashboard", u.Path)
	}
	if u.Query().Get("agent_scope") != "A001" {
		t.Fatalf("agent_scope = %q", u.Query().Get("agent_scope"))
	}
	if u.Query().Get("token") != "TOKEN123" {
		t.Fatalf("token = %q", u.Query().Get("token"))
	}
}

func TestBuildWebSocketURL_HTTPSToWSS(t *testing.T) {
	base, _ := url.Parse("https://bailine.example.com")
	got := buildWebSocketURL(base, "ws/feed", "x=1", "A002", "T")

	u, _ := url.Parse(got)
	if u.Scheme != "wss" {
		t.Fatalf("scheme = %q, want wss", u.Scheme)
	}
	if u.Query().Get("x") != "1" {
		t.Fatalf("existing x param lost")
	}
	if u.Query().Get("agent_scope") != "A002" {
		t.Fatalf("agent_scope missing/wrong")
	}
}

// If the client already supplied an agent_scope or token we must NOT overwrite
// it — matching the contract in service_proxy.go's doc comment.
func TestBuildWebSocketURL_PreservesExistingParams(t *testing.T) {
	base, _ := url.Parse("http://bailine:8080")
	got := buildWebSocketURL(base, "ws/dashboard", "agent_scope=MANUAL&token=CLIENT", "A001", "SERVERTOKEN")
	u, _ := url.Parse(got)
	if u.Query().Get("agent_scope") != "MANUAL" {
		t.Fatalf("agent_scope overwritten: %q", u.Query().Get("agent_scope"))
	}
	if u.Query().Get("token") != "CLIENT" {
		t.Fatalf("token overwritten: %q", u.Query().Get("token"))
	}
}

func TestIsWebSocketUpgrade(t *testing.T) {
	cases := []struct {
		name       string
		connection string
		upgrade    string
		want       bool
	}{
		{"plain GET", "", "", false},
		{"upgrade only", "", "websocket", false},
		{"connection only", "upgrade", "", false},
		{"both (lowercase)", "upgrade", "websocket", true},
		{"both (mixed case)", "Upgrade", "WebSocket", true},
		{"connection list", "keep-alive, Upgrade", "websocket", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r, _ := http.NewRequest("GET", "/", nil)
			if tc.connection != "" {
				r.Header.Set("Connection", tc.connection)
			}
			if tc.upgrade != "" {
				r.Header.Set("Upgrade", tc.upgrade)
			}
			if got := isWebSocketUpgrade(r); got != tc.want {
				t.Fatalf("isWebSocketUpgrade = %v, want %v", got, tc.want)
			}
		})
	}
}

// TODO: WS integration test deferred; manual test against bailine staging.
// The WS path has compile-time coverage via the helpers above (buildWebSocketURL,
// isWebSocketUpgrade) and via ProxyWebSocket's rejection of non-upgrade
// requests — that plus the shared Gate() means the only untested path is the
// bidirectional pipe, which requires spinning up a real WS upstream. Add a
// httptest-based upstream once nhooyr.io/coder websocket gains an easy
// in-memory server helper, or switch to net/http.Hijacker manually.
func TestProxyWebSocket_RejectsNonUpgradeRequest(t *testing.T) {
	svc := makeLiveService("http://example.invalid")
	fq := &fakeQuerier{service: svc, grantOK: true}
	h := NewServiceProxyHandler(fq)
	al := newTestAgentLine("A001")
	ts := httptest.NewServer(buildRouter(h, al))
	defer ts.Close()

	// Plain GET (no Upgrade header) to a /ws/ path → 400.
	resp, err := http.Get(ts.URL + "/api/agent/services/sportbot/ws/dashboard")
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", resp.StatusCode)
	}
}
