package admin

import (
	"fmt"
	"net/http"
	"time"

	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/httpx"
	"win369/server/internal/sessionstream"
)

// SessionStreamAdmin serves GET /api/v1/admin/session/stream as an SSE
// connection for the currently-authenticated admin (platform or agent_line).
// Mirrors handlers.SessionStreamUser — see that function for the full
// rationale. The admin variant subscribes to app.AdminStreamPool.
func SessionStreamAdmin(w http.ResponseWriter, r *http.Request) {
	a, ok := auth.AdminFromContext(r.Context())
	if !ok {
		httpx.Error(w, r, httpx.ErrUnauthorized("authentication required"))
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	// See handlers.SessionStreamUser for rationale — evict sibling admin tabs
	// on subscribe so the same-browser-new-tab path also triggers a
	// concurrent_login on the old tab.
	ch := app.AdminStreamPool.SubscribeEvicting(a.ID, sessionstream.Event{
		Type: "concurrent_login",
		Data: `{"reason":"concurrent_login"}`,
	})
	defer app.AdminStreamPool.Unsubscribe(a.ID, ch)

	fmt.Fprint(w, ":\n\n")
	flusher.Flush()

	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepalive.C:
			fmt.Fprint(w, ":keepalive\n\n")
			flusher.Flush()
		case e, open := <-ch:
			if !open {
				return
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.Type, e.Data)
			flusher.Flush()
		}
	}
}
