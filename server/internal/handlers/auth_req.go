package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5/pgtype"

	"win369/server/internal/httpx"
)

// validate is the shared validator instance for LIFF user endpoints.
//
// Parallel agents own their own validators (admin uses its own). Keeping ours
// package-local means any tag changes here don't ripple into their code.
var validate = validator.New(validator.WithRequiredStructEnabled())

// decodeJSON unmarshals the request body into dst and runs struct validation.
// Returns an *httpx.APIError shaped for direct httpx.Error use.
//
// An empty body is tolerated when dst is a pointer-to-struct with no required
// fields (e.g. the Launch endpoint takes `{}`), because json.Decoder.Decode
// would otherwise return io.EOF which is confusing to callers.
func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			// empty body — treat as default-constructed dst; validation below
			// will catch any required fields.
		} else {
			return httpx.ErrBadRequest("invalid json body: " + err.Error())
		}
	}
	if err := validate.Struct(dst); err != nil {
		return httpx.ErrUnprocessable("validation failed: "+err.Error(), err.Error())
	}
	return nil
}

// pgText wraps a string as a pgtype.Text, treating empty strings as NULL.
func pgText(s string) pgtype.Text {
	s = strings.TrimSpace(s)
	if s == "" {
		return pgtype.Text{Valid: false}
	}
	return pgtype.Text{String: s, Valid: true}
}

// pgTextValue inverts pgText: pulls the string out (empty when NULL).
func pgTextValue(t pgtype.Text) string {
	if !t.Valid {
		return ""
	}
	return t.String
}

// nowUTC returns time.Now() in UTC. Wrapping it keeps comparisons against
// pgtype.Timestamptz.Time consistent regardless of the caller's location.
func nowUTC() time.Time { return time.Now().UTC() }
