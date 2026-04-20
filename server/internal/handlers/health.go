package handlers

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/httpx"
)

// HealthHandler owns /healthz and /readyz.
type HealthHandler struct {
	Pool *pgxpool.Pool
}

// NewHealthHandler constructs a HealthHandler.
func NewHealthHandler(pool *pgxpool.Pool) *HealthHandler {
	return &HealthHandler{Pool: pool}
}

// Healthz reports the process is up. No dependencies checked.
func (h *HealthHandler) Healthz(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, r, http.StatusOK, map[string]any{"status": "ok"})
}

// Readyz reports readiness, gated on a DB ping.
func (h *HealthHandler) Readyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if h.Pool == nil {
		httpx.Error(w, r, httpx.ErrInternal("db pool not initialized"))
		return
	}
	if err := h.Pool.Ping(ctx); err != nil {
		httpx.Error(w, r, httpx.ErrInternal("db not ready: "+err.Error()))
		return
	}
	httpx.JSON(w, r, http.StatusOK, map[string]any{"status": "ok", "db": "ok"})
}
