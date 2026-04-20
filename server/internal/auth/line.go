package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// LINEProfile is the decoded identity from a verified LIFF id_token.
type LINEProfile struct {
	UserID  string // LINE-side user id ("sub")
	Name    string
	Picture string
	Email   string
}

// LINEVerifier verifies a LIFF id_token and returns the associated profile.
type LINEVerifier interface {
	Verify(ctx context.Context, idToken string) (*LINEProfile, error)
}

// ErrInvalidIDToken is returned when the provided id_token fails verification.
var ErrInvalidIDToken = errors.New("invalid line id_token")

// --- HTTP verifier (production) ---------------------------------------------

// httpLINEVerifier calls LINE's /oauth2/v2.1/verify endpoint.
type httpLINEVerifier struct {
	channelID string
	endpoint  string
	http      *http.Client
}

// NewHTTPLINEVerifier returns a verifier that talks to api.line.me.
func NewHTTPLINEVerifier(channelID string) LINEVerifier {
	return &httpLINEVerifier{
		channelID: channelID,
		endpoint:  "https://api.line.me/oauth2/v2.1/verify",
		http:      &http.Client{Timeout: 10 * time.Second},
	}
}

// lineVerifyResponse matches LINE's documented response payload.
type lineVerifyResponse struct {
	Iss     string `json:"iss"`
	Sub     string `json:"sub"`
	Aud     string `json:"aud"`
	Exp     int64  `json:"exp"`
	Iat     int64  `json:"iat"`
	Name    string `json:"name"`
	Picture string `json:"picture"`
	Email   string `json:"email"`

	// error shape
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
}

// Verify POSTs {id_token, client_id} to LINE's verify endpoint and returns
// the decoded profile or an error.
func (v *httpLINEVerifier) Verify(ctx context.Context, idToken string) (*LINEProfile, error) {
	idToken = strings.TrimSpace(idToken)
	if idToken == "" {
		return nil, ErrInvalidIDToken
	}
	form := url.Values{}
	form.Set("id_token", idToken)
	form.Set("client_id", v.channelID)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, v.endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, fmt.Errorf("build verify request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := v.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("call line verify: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read verify response: %w", err)
	}

	var decoded lineVerifyResponse
	if jerr := json.Unmarshal(body, &decoded); jerr != nil {
		return nil, fmt.Errorf("decode verify response: %w", jerr)
	}

	if resp.StatusCode != http.StatusOK || decoded.Sub == "" {
		if decoded.Error != "" {
			return nil, fmt.Errorf("%w: %s: %s", ErrInvalidIDToken, decoded.Error, decoded.ErrorDescription)
		}
		return nil, fmt.Errorf("%w: status %d", ErrInvalidIDToken, resp.StatusCode)
	}

	// Defensive aud check: LINE returns aud == channel_id.
	if v.channelID != "" && decoded.Aud != "" && decoded.Aud != v.channelID {
		return nil, fmt.Errorf("%w: audience mismatch", ErrInvalidIDToken)
	}

	return &LINEProfile{
		UserID:  decoded.Sub,
		Name:    decoded.Name,
		Picture: decoded.Picture,
		Email:   decoded.Email,
	}, nil
}

// --- Mock verifier (dev / testing) ------------------------------------------

// mockLINEVerifier accepts tokens of the form `mock:{line_user_id}:{name}`
// (the name segment may include colons — only the first two segments are
// treated specially).
type mockLINEVerifier struct{}

// NewMockLINEVerifier returns a verifier suitable for local development.
// It trusts tokens shaped like `mock:{line_user_id}[:{name}[:{picture}]]`.
func NewMockLINEVerifier() LINEVerifier { return &mockLINEVerifier{} }

// Verify parses the mock token format. Any token not matching is rejected so
// mock verifiers still behave like a real verifier from the caller's POV.
func (m *mockLINEVerifier) Verify(_ context.Context, idToken string) (*LINEProfile, error) {
	idToken = strings.TrimSpace(idToken)
	if !strings.HasPrefix(idToken, "mock:") {
		return nil, ErrInvalidIDToken
	}
	rest := strings.TrimPrefix(idToken, "mock:")
	parts := strings.SplitN(rest, ":", 3)
	userID := strings.TrimSpace(parts[0])
	if userID == "" {
		return nil, ErrInvalidIDToken
	}
	name := ""
	picture := ""
	if len(parts) >= 2 {
		name = parts[1]
	}
	if len(parts) >= 3 {
		picture = parts[2]
	}
	return &LINEProfile{
		UserID:  userID,
		Name:    name,
		Picture: picture,
	}, nil
}

// --- Legacy shim -----------------------------------------------------------
// Keep LIFFVerifier / NewLIFFVerifier around so code that was generated
// against the earlier skeleton still compiles during the migration.

// LIFFProfile mirrors LINEProfile for the legacy stub API.
type LIFFProfile struct {
	Sub        string
	Name       string
	PictureURL string
	Email      string
	ChannelID  string
}

// LIFFVerifier is a legacy wrapper. Prefer NewHTTPLINEVerifier /
// NewMockLINEVerifier in new code.
type LIFFVerifier struct {
	inner     LINEVerifier
	ChannelID string
}

// NewLIFFVerifier constructs a legacy verifier. If channelID is empty, the
// mock verifier is used so local development works out of the box.
func NewLIFFVerifier(channelID string) *LIFFVerifier {
	var v LINEVerifier
	if strings.TrimSpace(channelID) == "" {
		v = NewMockLINEVerifier()
	} else {
		v = NewHTTPLINEVerifier(channelID)
	}
	return &LIFFVerifier{inner: v, ChannelID: channelID}
}

// Verify delegates to the underlying LINEVerifier and returns a LIFFProfile.
func (v *LIFFVerifier) Verify(ctx context.Context, idToken string) (*LIFFProfile, error) {
	p, err := v.inner.Verify(ctx, idToken)
	if err != nil {
		return nil, err
	}
	return &LIFFProfile{
		Sub:        p.UserID,
		Name:       p.Name,
		PictureURL: p.Picture,
		Email:      p.Email,
		ChannelID:  v.ChannelID,
	}, nil
}
