package httpx

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"time"
)

type ctxKey string

const (
	ctxKeyRequestID ctxKey = "request_id"
)

// RequestIDHeader is the HTTP header used for correlation.
const RequestIDHeader = "X-Request-ID"

// RequestID middleware ensures every request has an ID in context and echoes
// it back via the X-Request-ID response header.
func RequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get(RequestIDHeader)
		if id == "" {
			id = newRequestID()
		}
		ctx := context.WithValue(r.Context(), ctxKeyRequestID, id)
		w.Header().Set(RequestIDHeader, id)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequestIDFromContext returns the request ID or empty string.
func RequestIDFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(ctxKeyRequestID).(string); ok {
		return v
	}
	return ""
}

func newRequestID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "0000000000000000"
	}
	return hex.EncodeToString(buf)
}

// statusRecorder captures the status code written to the response.
type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(b []byte) (int, error) {
	if sr.status == 0 {
		sr.status = http.StatusOK
	}
	n, err := sr.ResponseWriter.Write(b)
	sr.bytes += n
	return n, err
}

// Flush passes through to the underlying ResponseWriter so SSE handlers that
// type-assert http.Flusher still work behind the Logger middleware.
func (sr *statusRecorder) Flush() {
	if f, ok := sr.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Hijack passes through to the underlying ResponseWriter so WebSocket upgrade
// handlers (coder/websocket.Accept) can take over the connection. Without
// this, wrapping in Logger makes http.Hijacker assertion fail and any WS
// upgrade behind this middleware errors out with "does not implement
// http.Hijacker".
func (sr *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hj, ok := sr.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("underlying ResponseWriter does not implement http.Hijacker")
	}
	return hj.Hijack()
}

// Logger middleware logs every request with method, path, status, duration.
func Logger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sr := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(sr, r)
		slog.LogAttrs(r.Context(), slog.LevelInfo, "http_request",
			slog.String("request_id", RequestIDFromContext(r.Context())),
			slog.String("method", r.Method),
			slog.String("path", r.URL.Path),
			slog.Int("status", sr.status),
			slog.Int("bytes", sr.bytes),
			slog.String("remote", r.RemoteAddr),
			slog.Duration("duration", time.Since(start)),
		)
	})
}

// Recoverer converts panics into a 500 envelope and logs the stack trace.
// The stack trace is only written to slog; the client response is a fixed
// generic message with no details leaked.
func Recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.ErrorContext(r.Context(), "panic recovered",
					slog.String("path", r.URL.Path),
					slog.Any("panic", rec),
					slog.String("stack", string(debug.Stack())),
				)
				Error(w, r, ErrInternal("internal server error"))
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// corsAllowlist is parsed once at startup from CORS_ALLOWED_ORIGINS.
var (
	corsAllowlistOnce sync.Once
	corsAllowlist     map[string]struct{}
)

func loadCORSAllowlist() map[string]struct{} {
	corsAllowlistOnce.Do(func() {
		corsAllowlist = map[string]struct{}{}
		raw := os.Getenv("CORS_ALLOWED_ORIGINS")
		if raw == "" {
			return
		}
		for _, entry := range strings.Split(raw, ",") {
			origin := strings.TrimSpace(entry)
			if origin == "" {
				continue
			}
			corsAllowlist[origin] = struct{}{}
		}
	})
	return corsAllowlist
}

// CORS is a strict CORS middleware. The allowlist is read once from the
// CORS_ALLOWED_ORIGINS environment variable (CSV). Only requests whose Origin
// header matches an entry on the allowlist receive ACAO / ACAC headers.
// If the env var is unset, no cross-origin request is allowed (safe default).
func CORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		allowlist := loadCORSAllowlist()
		origin := r.Header.Get("Origin")

		// Vary: Origin is always set — the response varies by Origin even when
		// we decide not to echo it back.
		w.Header().Set("Vary", "Origin")

		if origin != "" {
			if _, ok := allowlist[origin]; ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
			}
		}

		// These headers are safe to advertise regardless of origin match;
		// browsers only act on them when ACAO is also present.
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-ID, X-Agent-Code")
		w.Header().Set("Access-Control-Max-Age", "600")

		if r.Method == http.MethodOptions {
			// Preflight: return 204 regardless of allowlist hit. When the
			// origin is not allowlisted we simply omit ACAO, which the browser
			// treats as a CORS failure on its own.
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// SecurityHeaders adds a conservative set of security response headers on
// every request. Intentionally omits CSP — that is better handled at the
// reverse proxy / per-page level.
func SecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")

		// HSTS only when the connection is known to be HTTPS — either direct
		// TLS or a trusted upstream set X-Forwarded-Proto: https.
		if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}
