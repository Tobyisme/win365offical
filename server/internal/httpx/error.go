package httpx

import (
	"errors"
	"log/slog"
	"net/http"
)

// APIError is the canonical error shape returned to clients.
type APIError struct {
	Status  int         `json:"-"`
	Code    string      `json:"code"`
	Message string      `json:"message"`
	Details interface{} `json:"details,omitempty"`
}

func (e *APIError) Error() string { return e.Code + ": " + e.Message }

// envelope matches the agreed JSON shape: { "error": { code, message, details } }.
type errorEnvelope struct {
	Error *APIError `json:"error"`
}

// Constructors
func ErrBadRequest(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusBadRequest, "BAD_REQUEST", msg, details...)
}

func ErrUnauthorized(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusUnauthorized, "UNAUTHORIZED", msg, details...)
}

func ErrForbidden(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusForbidden, "FORBIDDEN", msg, details...)
}

func ErrNotFound(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusNotFound, "NOT_FOUND", msg, details...)
}

func ErrConflict(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusConflict, "CONFLICT", msg, details...)
}

func ErrUnprocessable(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusUnprocessableEntity, "UNPROCESSABLE_ENTITY", msg, details...)
}

func ErrNotImplemented(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusNotImplemented, "NOT_IMPLEMENTED", msg, details...)
}

func ErrInternal(msg string, details ...interface{}) *APIError {
	return newErr(http.StatusInternalServerError, "INTERNAL_ERROR", msg, details...)
}

func newErr(status int, code, msg string, details ...interface{}) *APIError {
	var d interface{}
	if len(details) > 0 {
		d = details[0]
	}
	return &APIError{Status: status, Code: code, Message: msg, Details: d}
}

// Error writes an APIError (or wraps an unknown error into a 500) as the
// canonical JSON envelope.
func Error(w http.ResponseWriter, r *http.Request, err error) {
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		apiErr = ErrInternal("internal server error")
		slog.ErrorContext(r.Context(), "unhandled error",
			slog.String("path", r.URL.Path),
			slog.Any("err", err),
		)
	}
	JSON(w, r, apiErr.Status, errorEnvelope{Error: apiErr})
}
