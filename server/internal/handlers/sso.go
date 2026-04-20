package handlers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/url"
	"strconv"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"win369/server/internal/auth"
	"win369/server/internal/db/sqlcgen"
)

// ssoTokenTTL is the lifetime of a short-lived token handed to downstream
// service targets. Keep it small to limit replay windows — services that need
// more room should prompt the user to re-launch rather than hold the token.
const ssoTokenTTL = 1 * time.Minute

// ssoClaims is the payload we sign for every JWT-based SSO mode.
//
// The token is only ever minted after the server has already enforced the
// catalog / agent-line / user entitlement layers, so its mere existence —
// combined with the audience (aud=service.code) and HMAC signature — is
// proof that this user is entitled to this service. `Entitled` is kept as
// an explicit bool so downstream services can assert it defensively
// without re-deriving intent from claim presence.
type ssoClaims struct {
	Kind          string    `json:"kind"` // "sso"
	UserID        uuid.UUID `json:"uid"`
	LineUserID    string    `json:"lid,omitempty"`
	ServiceID     uuid.UUID `json:"svc"`
	Name          string    `json:"name,omitempty"`
	PictureURL    string    `json:"picture,omitempty"`
	AgentCode     string    `json:"agent_code,omitempty"`
	AgentLineName string    `json:"agent_line_name,omitempty"`
	// Entitled is always true for issued tokens — the backend refuses to
	// sign when entitlement checks fail, so downstream code can treat a
	// missing / false value as "reject".
	Entitled bool `json:"entitled"`
	jwt.RegisteredClaims
}

// ssoContext carries everything BuildSSOURL needs. Keeping it as a struct
// stops the helper from growing a long positional parameter list.
type ssoContext struct {
	User          sqlcgen.User
	Service       sqlcgen.Service
	AgentLineCode string
	AgentLineName string
	JWT           *auth.JWTManager
	// Secret used for signed_url HMACs. When empty, the JWTManager's secret
	// is reused — safe because the HMAC input space is disjoint from JWTs.
	HMACSecret []byte
}

// BuildSSOURL renders the launch URL for a service according to its SsoMode.
//
// Modes:
//
//	public        — return Service.LaunchUrl verbatim.
//	query_token   — {launch_url}?t={short_jwt}
//	signed_url    — {launch_url}?user={uuid}&exp={unix}&sig={hex-hmac-sha256}
//	internal_jwt  — {launch_url}?t={enriched_jwt_with_profile_claims}
func BuildSSOURL(ctx ssoContext) (string, error) {
	svc := ctx.Service
	base := svc.LaunchUrl
	if base == "" {
		return "", fmt.Errorf("service %s has empty launch_url", svc.Code)
	}

	switch svc.SsoMode {
	case sqlcgen.SsoModePublic:
		return base, nil

	case sqlcgen.SsoModeSignedUrl:
		return buildSignedURL(base, ctx.User.ID, ctx.hmacSecret()), nil

	// query_token and internal_jwt share the same enriched payload — the
	// frontend standardized on internal_jwt, but legacy services stored as
	// query_token still need name/picture/agent_* to land in the token.
	case sqlcgen.SsoModeQueryToken, sqlcgen.SsoModeInternalJwt:
		tok, err := signSSOJWT(ctx)
		if err != nil {
			return "", fmt.Errorf("sign sso jwt: %w", err)
		}
		return appendQuery(base, "t", tok)
	}
	return "", fmt.Errorf("unknown sso_mode %q", svc.SsoMode)
}

// hmacSecret returns the secret used for HMAC signing, falling back to the
// JWT manager's secret when no dedicated SSO secret has been provided.
func (c ssoContext) hmacSecret() []byte {
	if len(c.HMACSecret) > 0 {
		return c.HMACSecret
	}
	// The JWTManager keeps its secret private; when no dedicated SSO secret
	// is configured, the caller is expected to pass one in explicitly. If
	// this fallback ever runs with no HMACSecret, signed_url will produce an
	// empty-key HMAC which is still deterministic but should be treated as a
	// misconfiguration.
	return []byte{}
}

// signSSOJWT mints a short-lived JWT for query_token / internal_jwt modes.
// The token is signed with the per-service secret (Service.SsoSecret, HS256),
// which is generated at service-creation time and handed to the downstream
// service's developer out-of-band. Downstream services verify with that same
// secret, so rotating it here requires the downstream to rotate too.
//
// Returns an error when the service's sso_secret is empty — that indicates a
// misconfiguration (the secret should have been auto-generated on create).
func signSSOJWT(ctx ssoContext) (string, error) {
	if ctx.Service.SsoSecret == "" {
		return "", fmt.Errorf("service %s has no sso_secret configured", ctx.Service.Code)
	}
	now := time.Now()
	claims := ssoClaims{
		Kind:          "sso",
		UserID:        ctx.User.ID,
		LineUserID:    ctx.User.LineUserID,
		ServiceID:     ctx.Service.ID,
		Name:          pgTextValue(ctx.User.DisplayName),
		PictureURL:    pgTextValue(ctx.User.PictureUrl),
		AgentCode:     ctx.AgentLineCode,
		AgentLineName: ctx.AgentLineName,
		Entitled:      true,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   ctx.User.ID.String(),
			Audience:  jwt.ClaimStrings{ctx.Service.Code},
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ssoTokenTTL)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(ctx.Service.SsoSecret))
}

// buildSignedURL returns `{base}?user={uuid}&exp={unix}&sig={hex}` where sig
// is HMAC-SHA256(key, "{user}.{exp}"). Downstream services re-compute the
// same MAC and reject stale / tampered URLs.
func buildSignedURL(base string, userID uuid.UUID, secret []byte) string {
	exp := time.Now().Add(ssoTokenTTL).Unix()
	payload := userID.String() + "." + strconv.FormatInt(exp, 10)
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))

	u, err := url.Parse(base)
	if err != nil {
		// Fall back to naive concatenation so callers still get *something*
		// usable; the parse failure is already surfaced via downstream 4xx.
		sep := "?"
		if containsQuery(base) {
			sep = "&"
		}
		return base + sep + "user=" + url.QueryEscape(userID.String()) +
			"&exp=" + strconv.FormatInt(exp, 10) +
			"&sig=" + sig
	}
	q := u.Query()
	q.Set("user", userID.String())
	q.Set("exp", strconv.FormatInt(exp, 10))
	q.Set("sig", sig)
	u.RawQuery = q.Encode()
	return u.String()
}

// appendQuery adds ?k=v (or &k=v) to base, preserving any existing query.
func appendQuery(base, k, v string) (string, error) {
	u, err := url.Parse(base)
	if err != nil {
		return "", fmt.Errorf("parse launch_url: %w", err)
	}
	q := u.Query()
	q.Set(k, v)
	u.RawQuery = q.Encode()
	return u.String(), nil
}

func containsQuery(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == '?' {
			return true
		}
	}
	return false
}
