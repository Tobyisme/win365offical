package agentline

import (
	"context"
	"errors"
	"net"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/httpx"
)

// Resolver knows how to look up an agent line by subdomain code.
type Resolver interface {
	ByCode(ctx context.Context, code string) (*AgentLine, error)
}

// ErrNotFound is returned by a Resolver when the code does not map to an
// enabled agent line.
var ErrNotFound = errors.New("agent line not found")

// PGResolver queries the agent_lines table.
type PGResolver struct{ Pool *pgxpool.Pool }

// ByCode loads a row from agent_lines WHERE code = $1 AND enabled = true.
func (r *PGResolver) ByCode(ctx context.Context, code string) (*AgentLine, error) {
	const q = `SELECT id, code, name, enabled
	           FROM agent_lines
	           WHERE UPPER(code) = UPPER($1) AND enabled = true
	           LIMIT 1`
	var al AgentLine
	var id uuid.UUID
	err := r.Pool.QueryRow(ctx, q, code).Scan(&id, &al.Code, &al.Name, &al.Enabled)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	al.ID = id
	return &al, nil
}

// Middleware inspects the request host and attaches a scope and (when
// applicable) an AgentLine to the request context.
//
// Host resolution (three fixed subdomains):
//
//	platform.{base}        → scope=platform    (super-admin back-office)
//	agent.{base}           → scope=agent_line  (per-agent admin; resolves the
//	                          agent line from the X-Agent-Code header or the
//	                          `?agent_code=` query param)
//	anything else          → scope=app         (public customer LIFF and the
//	                          bare base domain; agent identity comes from the
//	                          user's JWT, not the host)
//
// An `X-Agent-Code` header (or `?agent_code=` query param) is accepted in all
// environments. This is what lets `agent.mochi.services` serve every agent
// from one URL: the login form posts the code, middleware resolves it, and
// the login handler cross-checks against admin_users.agent_line_id.
func Middleware(baseDomain string, resolver Resolver) func(http.Handler) http.Handler {
	base := strings.ToLower(strings.TrimSpace(baseDomain))
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			host := stripPort(strings.ToLower(r.Host))
			ctx := r.Context()

			sub, _ := subdomainOf(host, base)

			switch sub {
			case "platform":
				ctx = WithScope(ctx, ScopePlatform)
			case "agent":
				ctx = WithScope(ctx, ScopeAgentLine)
				if code := agentCodeFromRequest(r); code != "" {
					al, err := resolver.ByCode(ctx, code)
					if err != nil {
						if errors.Is(err, ErrNotFound) {
							httpx.Error(w, r, httpx.ErrNotFound("agent line not found"))
							return
						}
						httpx.Error(w, r, httpx.ErrInternal("resolve agent line"))
						return
					}
					ctx = WithAgentLine(ctx, al)
				}
				// No code yet (e.g. login page first render): scope is set,
				// agent line is nil. Login handler requires al to be present.
			default:
				// Customer-facing entry (win365.mochi.services, bare base,
				// or any unknown subdomain). The user's JWT carries
				// agent_line_id; middleware doesn't need to resolve it.
				ctx = WithScope(ctx, ScopeApp)
			}

			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// subdomainOf returns the leftmost label when host ends with "." + base, or
// (host, true) when host equals base. For bare base domains (no subdomain) it
// returns ("", true) so callers can distinguish "matches but no subdomain"
// from "doesn't match the base domain at all".
func subdomainOf(host, base string) (sub string, matched bool) {
	if host == "" || base == "" {
		return "", false
	}
	if host == base {
		return "", true
	}
	suffix := "." + base
	if strings.HasSuffix(host, suffix) {
		prefix := strings.TrimSuffix(host, suffix)
		// prefix may itself contain dots (e.g. staging.agent1.localhost).
		// We only care about the leftmost label.
		parts := strings.Split(prefix, ".")
		return parts[len(parts)-1], true
	}
	return "", false
}

func stripPort(host string) string {
	if h, _, err := net.SplitHostPort(host); err == nil {
		return h
	}
	return host
}

// agentCodeFromRequest extracts the caller's agent-line code from the
// X-Agent-Code header (preferred) or the ?agent_code= query param. Accepted
// on all hosts so the admin login flow on `agent.{base}` can carry the code
// in a request body / header rather than the host.
func agentCodeFromRequest(r *http.Request) string {
	if v := r.Header.Get("X-Agent-Code"); v != "" {
		return v
	}
	if v := r.URL.Query().Get("agent_code"); v != "" {
		return v
	}
	return ""
}
