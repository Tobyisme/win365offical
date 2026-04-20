package handlers

import (
	"fmt"
	"net/http"
	"time"

	"win369/server/internal/app"
	"win369/server/internal/auth"
	"win369/server/internal/httpx"
	"win369/server/internal/sessionstream"
)

// SessionStreamUser serves GET /api/v1/session/stream as an SSE connection
// for the currently-authenticated LIFF user. It subscribes to the in-process
// user stream pool and flushes "kicked" events as they arrive, plus a periodic
// keepalive comment so intermediate proxies don't idle the socket.
//
// This endpoint only accelerates modal popup — the authoritative "is my
// account enabled?" check still runs in /me. On receiving "kicked" the
// frontend re-probes /me; if the backend still reports enabled=true (race
// between notify and commit, or spurious notify) the modal stays hidden.
func SessionStreamUser(w http.ResponseWriter, r *http.Request) {
	u, ok := auth.UserFromContext(r.Context())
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
	// Nginx bypass: even though our reverse proxy is configured with buffering
	// off + HTTP/2 on, this header is the portable way to instruct any
	// intermediate nginx not to buffer the stream.
	w.Header().Set("X-Accel-Buffering", "no")

	// SubscribeEvicting kicks any sibling tabs already streaming as this user
	// (same-browser-new-tab case — the login-triggered pg_notify path can't
	// see these because no fresh login happened). Evicted tabs receive a
	// "concurrent_login" event before their channel is closed; their own
	// AuthContext then clears local auth and shows the login modal.
	ch := app.UserStreamPool.SubscribeEvicting(u.ID, sessionstream.Event{
		Type: "concurrent_login",
		Data: `{"reason":"concurrent_login"}`,
	})
	defer app.UserStreamPool.Unsubscribe(u.ID, ch)

	// Force an immediate header flush with an SSE comment so the browser's
	// EventSource transitions to OPEN before we wait on the first event.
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
