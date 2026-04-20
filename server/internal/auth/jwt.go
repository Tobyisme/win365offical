package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// Token kind constants carried in the `kind` claim.
const (
	KindAdmin = "admin"
	KindUser  = "user"
)

// AdminClaims is the decoded payload of an admin JWT.
type AdminClaims struct {
	Kind        string     `json:"kind"`                    // "admin"
	Scope       string     `json:"scope"`                   // "platform" | "agent_line"
	AgentLineID *uuid.UUID `json:"agent_line_id,omitempty"` // required when scope == "agent_line"
	jwt.RegisteredClaims
}

// UserClaims is the decoded payload of a user (LIFF) JWT.
type UserClaims struct {
	Kind        string     `json:"kind"` // "user"
	LineUserID  string     `json:"line_user_id"`
	AgentLineID *uuid.UUID `json:"agent_line_id,omitempty"` // nil → not yet bound
	jwt.RegisteredClaims
}

// JWTManager signs and verifies this platform's access JWTs with a shared
// HS256 secret. Refresh tokens are NOT JWTs — see refresh.go.
type JWTManager struct {
	secret []byte
	ttl    time.Duration // access token lifetime
}

// NewJWTManager constructs a manager. ttl is the access-token lifetime and
// falls back to 30 minutes when non-positive — access tokens are designed to
// be short-lived, any longer than ~1h defeats the point of the refresh split.
func NewJWTManager(secret []byte, ttl time.Duration) *JWTManager {
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	// Defensive copy — callers may mutate their input slice.
	cp := make([]byte, len(secret))
	copy(cp, secret)
	return &JWTManager{secret: cp, ttl: ttl}
}

// TTL returns the configured access-token lifetime. Kept for backward
// compatibility; prefer AccessTTL in new code.
func (m *JWTManager) TTL() time.Duration { return m.ttl }

// AccessTTL returns the access-token lifetime. Identical to TTL() — exists
// solely to make call sites self-documenting.
func (m *JWTManager) AccessTTL() time.Duration { return m.ttl }

// SignAdmin mints an admin JWT.
func (m *JWTManager) SignAdmin(id uuid.UUID, scope string, agentLineID *uuid.UUID) (string, error) {
	now := time.Now()
	claims := AdminClaims{
		Kind:        KindAdmin,
		Scope:       scope,
		AgentLineID: agentLineID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   id.String(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(m.ttl)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(m.secret)
}

// SignUser mints a user JWT. agentLineID may be nil for users not yet bound
// to any agent line.
func (m *JWTManager) SignUser(id uuid.UUID, lineUserID string, agentLineID *uuid.UUID) (string, error) {
	now := time.Now()
	claims := UserClaims{
		Kind:        KindUser,
		LineUserID:  lineUserID,
		AgentLineID: agentLineID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   id.String(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(m.ttl)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(m.secret)
}

// ParseAdmin verifies a token and extracts admin claims. Returns an error if
// the token is invalid, expired, or is not an admin token.
func (m *JWTManager) ParseAdmin(token string) (*AdminClaims, error) {
	claims := &AdminClaims{}
	if err := m.parse(token, claims); err != nil {
		return nil, err
	}
	if claims.Kind != KindAdmin {
		return nil, fmt.Errorf("token kind %q: %w", claims.Kind, ErrWrongTokenKind)
	}
	if claims.Subject == "" {
		return nil, errors.New("claims missing subject")
	}
	return claims, nil
}

// ParseUser verifies a token and extracts user claims.
func (m *JWTManager) ParseUser(token string) (*UserClaims, error) {
	claims := &UserClaims{}
	if err := m.parse(token, claims); err != nil {
		return nil, err
	}
	if claims.Kind != KindUser {
		return nil, fmt.Errorf("token kind %q: %w", claims.Kind, ErrWrongTokenKind)
	}
	if claims.Subject == "" {
		return nil, errors.New("claims missing subject")
	}
	return claims, nil
}

// parse is the shared validation path.
func (m *JWTManager) parse(token string, dst jwt.Claims) error {
	_, err := jwt.ParseWithClaims(token, dst, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %v", t.Header["alg"])
		}
		return m.secret, nil
	})
	return err
}

// ErrWrongTokenKind is returned when an admin token is parsed as a user token
// (or vice-versa). Allows callers to fall through to the next kind.
var ErrWrongTokenKind = errors.New("wrong token kind")

// --- Legacy Signer shim -----------------------------------------------------
//
// Some existing code (cmd/api, webhook tests) and other agents still reference
// the older `Signer` type. Keep it compiling as a thin wrapper over
// JWTManager so parallel work doesn't break.
//
// The legacy Signer only speaks the generic Claims shape; we keep it for
// backward compatibility but new code should use JWTManager directly.

// Claims is the canonical JWT payload used by the legacy Signer API.
type Claims struct {
	Scope     string `json:"scope"`
	Subject   string `json:"sub"`
	AgentLine string `json:"agent_line_id,omitempty"`
	Role      string `json:"role,omitempty"`
	Kind      string `json:"kind,omitempty"`
	jwt.RegisteredClaims
}

// Signer is a legacy alias kept for compatibility; prefer JWTManager.
type Signer struct {
	Secret []byte
	TTL    time.Duration
}

// NewSigner returns a Signer configured with HS256 and the given secret/TTL.
func NewSigner(secret string, ttlHours int) *Signer {
	if ttlHours <= 0 {
		ttlHours = 24
	}
	return &Signer{
		Secret: []byte(secret),
		TTL:    time.Duration(ttlHours) * time.Hour,
	}
}

// Sign mints a legacy-shape token.
func (s *Signer) Sign(c Claims) (string, error) {
	now := time.Now()
	c.RegisteredClaims.IssuedAt = jwt.NewNumericDate(now)
	c.RegisteredClaims.ExpiresAt = jwt.NewNumericDate(now.Add(s.TTL))
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString(s.Secret)
}

// Parse validates a legacy-shape token.
func (s *Signer) Parse(token string) (*Claims, error) {
	claims := &Claims{}
	_, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %v", t.Header["alg"])
		}
		return s.Secret, nil
	})
	if err != nil {
		return nil, err
	}
	if claims.Subject == "" {
		return nil, errors.New("claims missing subject")
	}
	return claims, nil
}
