package admin

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/httpx"
)

// ---- Sensitive-field sanitisation -------------------------------------------

// sensitiveJSONKeys is the allow-list-by-negation set of JSON keys whose values
// must never land in admin_action_audit.before / admin_action_audit.after. The
// match is case-insensitive and applied recursively to any map/slice we emit.
//
// Keep this list conservative and central — it's the last line of defence
// before credentials hit the DB in plain text. If you snapshot a new struct
// that contains secrets, ADD the field here rather than stripping ad-hoc at
// each call site.
var sensitiveJSONKeys = map[string]struct{}{
	"password":      {},
	"password_hash": {},
	"passwordhash":  {},
	"sso_secret":    {},
	"ssosecret":     {},
	"secret":        {},
	"token":         {},
	"jwt":           {},
	"access_token":  {},
	"refresh_token": {},
	"api_key":       {},
	"apikey":        {},
}

// sanitize walks a JSON-shaped value (map / slice / primitive) and returns a
// deep copy with sensitive keys scrubbed. Strings that were present get
// replaced with the literal "[REDACTED]" so downstream readers can tell that
// the field existed but was omitted — distinct from absence.
func sanitize(v any) any {
	switch t := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(t))
		for k, val := range t {
			if isSensitiveKey(k) {
				out[k] = "[REDACTED]"
				continue
			}
			out[k] = sanitize(val)
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, val := range t {
			out[i] = sanitize(val)
		}
		return out
	default:
		return v
	}
}

func isSensitiveKey(k string) bool {
	lower := strings.ToLower(k)
	if _, ok := sensitiveJSONKeys[lower]; ok {
		return true
	}
	// Defensive substring match: anything containing "password", "secret",
	// "token" is treated as sensitive even if a struct tag uses an unusual
	// suffix (e.g. "new_password_hash").
	for _, needle := range []string{"password", "secret", "token"} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

// marshalSnapshot converts an arbitrary value into sanitised JSON bytes.
// Returns (nil, nil) when the input is nil — the DB column stays NULL. Any
// marshal/unmarshal error is surfaced to the caller, which is expected to log
// and swallow (audit write failures never abort the business path).
func marshalSnapshot(v any) ([]byte, error) {
	if v == nil {
		return nil, nil
	}

	// First pass: marshal then unmarshal into a generic tree so we can walk it
	// without reflecting over the caller's struct. This also applies json tag
	// rules (omitempty, renames) so the stored snapshot matches what the API
	// would render.
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var tree any
	if err := json.Unmarshal(raw, &tree); err != nil {
		return nil, err
	}

	// Second pass: sanitise, then re-encode.
	cleaned := sanitize(tree)
	return json.Marshal(cleaned)
}

// ---- Request context extraction ---------------------------------------------

// clientIP returns the best-guess client IP as a *netip.Addr suitable for the
// INET column. Trusts X-Forwarded-For (first entry) if present; otherwise
// falls back to r.RemoteAddr. Returns nil when nothing parseable is found.
func clientIP(r *http.Request) *netip.Addr {
	if r == nil {
		return nil
	}
	// X-Forwarded-For may be a comma-separated list; the left-most entry is the
	// original client (assuming trusted proxies rewrite on ingress).
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		first := strings.TrimSpace(strings.SplitN(xff, ",", 2)[0])
		if addr, err := netip.ParseAddr(first); err == nil {
			return &addr
		}
	}
	if xri := r.Header.Get("X-Real-IP"); xri != "" {
		if addr, err := netip.ParseAddr(strings.TrimSpace(xri)); err == nil {
			return &addr
		}
	}
	if r.RemoteAddr != "" {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		if addr, err := netip.ParseAddr(host); err == nil {
			return &addr
		}
	}
	return nil
}

// userAgent returns the User-Agent header as a pgtype.Text, collapsing empty
// values to SQL NULL.
func userAgentText(r *http.Request) pgtype.Text {
	if r == nil {
		return pgtype.Text{}
	}
	ua := strings.TrimSpace(r.Header.Get("User-Agent"))
	if ua == "" {
		return pgtype.Text{}
	}
	// INET column is tolerant but user_agent is TEXT — cap at 512 chars to
	// avoid a rogue client bloating the audit table.
	if len(ua) > 512 {
		ua = ua[:512]
	}
	return pgtype.Text{String: ua, Valid: true}
}

// requestIDText reads httpx's request ID from context and returns it as a
// nullable pgtype.Text.
func requestIDText(ctx context.Context) pgtype.Text {
	id := strings.TrimSpace(httpx.RequestIDFromContext(ctx))
	if id == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: id, Valid: true}
}

// resourceIDText wraps a possibly-empty resource id as a nullable pgtype.Text.
func resourceIDText(s string) pgtype.Text {
	s = strings.TrimSpace(s)
	if s == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: s, Valid: true}
}

// ---- Public helper: writeAudit ---------------------------------------------

// writeAudit appends a single row to admin_action_audit.
//
// Design choices:
//
//  1. The function signature is void on purpose — audit failures must NOT
//     propagate to the business path. A missing audit row is strictly better
//     than a refused DELETE user request.
//  2. All identity is read from context (auth.AdminFromContext) so callers
//     cannot accidentally audit as the wrong admin.
//  3. Snapshots flow through marshalSnapshot which sanitises sensitive keys
//     (password_hash, sso_secret, tokens) across the entire JSON tree.
//  4. We deliberately use the process-wide app.Queries rather than a handler-
//     local Queries. Audit rows belong to a global stream; they should not be
//     gated by whatever transaction the caller is running. If a business tx
//     rolls back AFTER writeAudit returns, the audit row will still land — we
//     accept that false-positive in exchange for never losing a real audit
//     due to a later rollback.
//
// action should be "<resource>.<verb>" (snake_case) — e.g. "user.delete",
// "agent_line.create", "service.regenerate_sso_secret".
func writeAudit(
	ctx context.Context,
	r *http.Request,
	action string,
	resourceType string,
	resourceID string,
	before any,
	after any,
) {
	if app.Queries == nil {
		// App not initialised (unit tests or boot-time misuse). Silently noop.
		slog.DebugContext(ctx, "audit: app.Queries nil, skipping")
		return
	}

	admin, ok := auth.AdminFromContext(ctx)
	if !ok || admin == nil {
		// No admin on context — shouldn't happen on admin routes but don't
		// explode if it does. The event will be lost, which is fine.
		slog.WarnContext(ctx, "audit: no admin identity, skipping",
			slog.String("action", action),
			slog.String("resource_type", resourceType),
			slog.String("resource_id", resourceID),
		)
		return
	}

	beforeBytes, err := marshalSnapshot(before)
	if err != nil {
		slog.WarnContext(ctx, "audit: marshal before failed",
			slog.String("action", action),
			slog.Any("err", err),
		)
		beforeBytes = nil
	}
	afterBytes, err := marshalSnapshot(after)
	if err != nil {
		slog.WarnContext(ctx, "audit: marshal after failed",
			slog.String("action", action),
			slog.Any("err", err),
		)
		afterBytes = nil
	}

	// actor_scope comes from the JWT scope ("platform" or "agent_line"), but
	// we normalise defensively: anything else becomes "unknown" rather than
	// blowing up the INSERT on the NOT NULL column.
	scope := admin.Scope
	if scope == "" {
		scope = "unknown"
	}

	var agentLineIDArg *uuid.UUID
	if admin.AgentLineID != nil {
		id := *admin.AgentLineID
		agentLineIDArg = &id
	}

	params := sqlcgen.InsertAdminActionAuditParams{
		AdminID:      admin.ID,
		ActorScope:   scope,
		AgentLineID:  agentLineIDArg,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceIDText(resourceID),
		Before:       beforeBytes,
		After:        afterBytes,
		Ip:           clientIP(r),
		UserAgent:    userAgentText(r),
		RequestID:    requestIDText(ctx),
	}

	if _, err := app.Queries.InsertAdminActionAudit(ctx, params); err != nil {
		slog.WarnContext(ctx, "audit: insert failed",
			slog.String("action", action),
			slog.String("resource_type", resourceType),
			slog.String("resource_id", resourceID),
			slog.String("admin_id", admin.ID.String()),
			slog.Any("err", err),
		)
		return
	}
}
