package httpx

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/time/rate"
)

// defaultVisitorTTL is how long an idle visitor entry is kept before the
// background sweeper removes it from the map. Keeps memory bounded when IPs
// churn.
const defaultVisitorTTL = 10 * time.Minute

// visitorSweepInterval is how often the background goroutine scans the
// visitors map for stale entries.
const visitorSweepInterval = 2 * time.Minute

// visitor tracks a single IP's limiter and last-seen timestamp.
//
// last is stored as unix nanoseconds inside an atomic.Int64 so that the hot
// path (read + update on every request) avoids taking a mutex.
type visitor struct {
	limiter *rate.Limiter
	last    atomic.Int64
}

// IPLimiter is an in-memory IP-based rate limiter.
//
// It keeps a rate.Limiter per IP in a sync.Map and lazily expires entries
// that have been idle longer than ttl.
type IPLimiter struct {
	visitors sync.Map
	rate     rate.Limit
	burst    int
	ttl      time.Duration
}

// NewIPLimiter returns a limiter that allows `r` tokens per second with the
// given burst capacity. Idle visitors are swept after the default TTL
// (10 minutes) by a background goroutine.
func NewIPLimiter(r rate.Limit, burst int) *IPLimiter {
	l := &IPLimiter{
		rate:  r,
		burst: burst,
		ttl:   defaultVisitorTTL,
	}
	go l.sweepLoop()
	return l
}

// sweepLoop periodically evicts visitors that have been idle longer than ttl.
// Runs for the lifetime of the process; the limiter is intended to live as
// long as the server.
func (l *IPLimiter) sweepLoop() {
	ticker := time.NewTicker(visitorSweepInterval)
	defer ticker.Stop()
	for range ticker.C {
		cutoff := time.Now().Add(-l.ttl).UnixNano()
		l.visitors.Range(func(key, value any) bool {
			v, ok := value.(*visitor)
			if !ok {
				l.visitors.Delete(key)
				return true
			}
			if v.last.Load() < cutoff {
				l.visitors.Delete(key)
			}
			return true
		})
	}
}

// getVisitor returns the limiter for the given IP key, creating it on first
// use. The last-seen timestamp is refreshed to now.
func (l *IPLimiter) getVisitor(key string) *rate.Limiter {
	now := time.Now().UnixNano()
	if existing, ok := l.visitors.Load(key); ok {
		v := existing.(*visitor)
		v.last.Store(now)
		return v.limiter
	}
	v := &visitor{limiter: rate.NewLimiter(l.rate, l.burst)}
	v.last.Store(now)
	actual, _ := l.visitors.LoadOrStore(key, v)
	av := actual.(*visitor)
	av.last.Store(now)
	return av.limiter
}

// Middleware enforces the rate limit per client IP. Exceeding the limit
// responds with HTTP 429 and a Retry-After header.
func (l *IPLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := clientIPKey(r)
		if !l.getVisitor(key).Allow() {
			writeRateLimited(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// clientIPKey extracts a best-effort client IP from forwarding headers,
// falling back to RemoteAddr. Returns "unknown" if nothing parses, so every
// request still gets bucketed somewhere.
func clientIPKey(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		// XFF is a comma-separated list; the left-most entry is the
		// originating client (possibly spoofed — acceptable for rate
		// limiting since an attacker forging XFFs just rate-limits
		// themselves into a single bucket).
		first := strings.TrimSpace(strings.SplitN(xff, ",", 2)[0])
		if ip := net.ParseIP(first); ip != nil {
			return ip.String()
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		if ip := net.ParseIP(xri); ip != nil {
			return ip.String()
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		if ip := net.ParseIP(host); ip != nil {
			return ip.String()
		}
	}
	// RemoteAddr might already be a bare IP (e.g. in tests).
	if ip := net.ParseIP(strings.TrimSpace(r.RemoteAddr)); ip != nil {
		return ip.String()
	}
	return "unknown"
}

// writeRateLimited emits the canonical 429 response. Matches the JSON
// envelope used by httpx.Error so clients see a consistent shape.
func writeRateLimited(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Retry-After", "1")
	JSON(w, r, http.StatusTooManyRequests, errorEnvelope{Error: &APIError{
		Status:  http.StatusTooManyRequests,
		Code:    "RATE_LIMITED",
		Message: "too many requests",
	}})
}
