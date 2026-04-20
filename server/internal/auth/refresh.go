package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
)

// Refresh tokens are intentionally NOT JWTs: they are opaque random strings
// whose only meaning is their row in user_refresh_tokens / admin_refresh_tokens.
//
// This design lets us:
//   - Revoke instantly (set revoked_at) without rotating a JWT secret.
//   - Store only the SHA-256 hash in the DB so a read-only leak can't
//     be replayed.
//   - Detect reuse: a token presented after it has been rotated (hash
//     exists but revoked_at != NULL) is evidence of theft — the handler
//     can then revoke the entire family for that subject.

// GenerateRefreshToken returns a fresh 32-byte random token, URL-safe
// base64 encoded (43 chars, no padding). Callers persist HashRefreshToken(t)
// and return the raw `t` to the client inside an HttpOnly cookie.
func GenerateRefreshToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// HashRefreshToken returns the hex-encoded SHA-256 of the given token. Used
// both for DB storage and for lookup. SHA-256 is adequate here because the
// input is already a high-entropy 256-bit random value; bcrypt/argon2 would
// add cost without security benefit.
func HashRefreshToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
