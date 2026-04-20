package line

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"

	"win369/server/internal/httpx"
)

// WebhookHandler handles POST /webhooks/line. It verifies the X-Line-Signature
// header when a channel secret is configured, then acknowledges with 200.
//
// The actual event dispatch is a TODO — this scaffolding just proves the
// endpoint is wired and signature verification is in place.
type WebhookHandler struct {
	ChannelSecret string
}

// NewWebhookHandler constructs a WebhookHandler.
func NewWebhookHandler(channelSecret string) *WebhookHandler {
	return &WebhookHandler{ChannelSecret: channelSecret}
}

// Handle is the http.HandlerFunc for the webhook endpoint.
func (h *WebhookHandler) Handle(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("unable to read body"))
		return
	}
	// Restore body for any downstream middleware that might read it.
	r.Body = io.NopCloser(bytes.NewReader(body))

	if h.ChannelSecret != "" {
		got := r.Header.Get("X-Line-Signature")
		if got == "" || !validSignature(h.ChannelSecret, body, got) {
			httpx.Error(w, r, httpx.ErrUnauthorized("invalid line signature"))
			return
		}
	} else {
		slog.WarnContext(r.Context(), "line webhook: channel secret not set; signature NOT verified")
	}

	// TODO: parse body and dispatch events. For now just ack.
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`{"ok":true}`))
}

// validSignature returns true when base64(HMAC-SHA256(secret, body)) equals
// the provided signature header value.
func validSignature(secret string, body []byte, signature string) bool {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	want := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(want), []byte(signature))
}
