package agentline

import (
	"context"

	"github.com/google/uuid"
)

// Scope indicates which kind of subdomain the request came from.
type Scope string

const (
	ScopeUnknown   Scope = ""
	ScopePlatform  Scope = "platform"
	ScopeApp       Scope = "app"
	ScopeAgentLine Scope = "agent_line"
)

// AgentLine is the minimal representation of a row in agent_lines that the
// middleware loads and stashes in context for downstream handlers.
type AgentLine struct {
	ID      uuid.UUID
	Code    string
	Name    string
	Enabled bool
}

type ctxKey int

const (
	ctxKeyScope ctxKey = iota
	ctxKeyAgentLine
)

// WithScope attaches a scope to the context.
func WithScope(ctx context.Context, s Scope) context.Context {
	return context.WithValue(ctx, ctxKeyScope, s)
}

// ScopeFromContext returns the scope or ScopeUnknown.
func ScopeFromContext(ctx context.Context) Scope {
	if v, ok := ctx.Value(ctxKeyScope).(Scope); ok {
		return v
	}
	return ScopeUnknown
}

// WithAgentLine attaches an AgentLine to the context.
func WithAgentLine(ctx context.Context, al *AgentLine) context.Context {
	return context.WithValue(ctx, ctxKeyAgentLine, al)
}

// FromContext returns the AgentLine attached to the context, if any.
func FromContext(ctx context.Context) (*AgentLine, bool) {
	if v, ok := ctx.Value(ctxKeyAgentLine).(*AgentLine); ok && v != nil {
		return v, true
	}
	return nil, false
}
