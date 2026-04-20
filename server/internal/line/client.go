package line

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// Client is a thin LINE Messaging API client. It is intentionally minimal —
// PushMessage and Multicast are stubs until we wire in real calls.
type Client struct {
	ChannelAccessToken string
	HTTP               *http.Client
}

// NewClient returns a Client with a 10s HTTP timeout.
func NewClient(channelAccessToken string) *Client {
	return &Client{
		ChannelAccessToken: channelAccessToken,
		HTTP:               &http.Client{Timeout: 10 * time.Second},
	}
}

// ErrNotImplemented is returned by stubbed client methods.
var ErrNotImplemented = errors.New("line client not implemented")

// Message is a minimal placeholder for LINE message objects.
type Message struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
}

// PushMessage sends a push message to a single user. Stub.
func (c *Client) PushMessage(_ context.Context, _ string, _ []Message) error {
	return ErrNotImplemented
}

// Multicast sends the same messages to up to 500 user IDs. Stub.
func (c *Client) Multicast(_ context.Context, _ []string, _ []Message) error {
	return ErrNotImplemented
}
