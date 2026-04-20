// Package app holds process-wide, read-after-init dependencies.
//
// This is a deliberate "global locator" pattern so that HTTP handlers across
// many packages (handlers, handlers/admin, line, ...) can reach the same
// pgxpool, Queries, logger, JWT manager and LINE verifier without threading a
// DI struct through every function signature.
//
// Rules of the road:
//
//  1. Init() is called EXACTLY ONCE from main.go, before the HTTP server
//     starts serving traffic. It is not goroutine-safe against concurrent
//     readers — don't call it while handlers are running.
//  2. After Init, the exported vars are effectively read-only. Handlers may
//     (and should) read them concurrently; they MUST NOT reassign them.
//  3. Tests that need their own dependencies should construct what they need
//     directly (or write a test-only helper that re-invokes Init).
package app

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/auth"
	"win369/server/internal/config"
	"win369/server/internal/db/sqlcgen"
	"win369/server/internal/sessionstream"
)

// Process-wide dependencies. Populated by Init.
var (
	Pool         *pgxpool.Pool
	Queries      *sqlcgen.Queries
	Config       *config.Config
	Logger       *slog.Logger
	JWT          *auth.JWTManager
	LINEVerifier auth.LINEVerifier

	// Refresh-token TTLs are kept here (rather than inside JWTManager) because
	// refresh tokens aren't JWTs — they live in the DB and the manager doesn't
	// need to know their lifetime. Handlers read these when creating a row.
	UserRefreshTTL  time.Duration
	AdminRefreshTTL time.Duration

	// Live SSE subscriber pools for the "kicked" notification stream. Init
	// wires them; StartSessionStream blocks on a background goroutine that
	// bridges Postgres LISTEN/NOTIFY into these pools. Handlers in
	// internal/handlers expose the SSE endpoints that read from them.
	UserStreamPool  *sessionstream.Pool
	AdminStreamPool *sessionstream.Pool
)

// Init wires the global dependencies. Call exactly once at startup.
//
// The LINE verifier chooses itself based on config: if LINE.ChannelID is
// empty, a mock verifier is installed (handy for local dev and tests);
// otherwise the production HTTP verifier pointing at api.line.me is used.
func Init(cfg *config.Config, pool *pgxpool.Pool, logger *slog.Logger) error {
	if cfg == nil {
		return errors.New("app.Init: config is nil")
	}
	if pool == nil {
		return errors.New("app.Init: pool is nil")
	}
	if logger == nil {
		return errors.New("app.Init: logger is nil")
	}

	accessTTL := time.Duration(cfg.JWT.AccessTTLMinutes) * time.Minute
	if accessTTL <= 0 {
		accessTTL = 30 * time.Minute
	}
	userRefresh := time.Duration(cfg.JWT.UserRefreshTTLDays) * 24 * time.Hour
	if userRefresh <= 0 {
		userRefresh = 30 * 24 * time.Hour
	}
	adminRefresh := time.Duration(cfg.JWT.AdminRefreshTTLHours) * time.Hour
	if adminRefresh <= 0 {
		adminRefresh = 8 * time.Hour
	}

	Config = cfg
	Pool = pool
	Logger = logger
	Queries = sqlcgen.New(pool)
	JWT = auth.NewJWTManager([]byte(cfg.JWT.Secret), accessTTL)
	UserRefreshTTL = userRefresh
	AdminRefreshTTL = adminRefresh
	// Wire the live-revocation querier used by auth.RequireAdmin and
	// auth.RequireUserBound so disabled admins / users / agent lines are
	// rejected immediately instead of waiting out the JWT TTL.
	auth.SetRevocationQuerier(Queries)

	if strings.TrimSpace(cfg.LINE.ChannelID) == "" {
		logger.Warn("LINE channel_id not configured; using mock verifier")
		LINEVerifier = auth.NewMockLINEVerifier()
	} else {
		LINEVerifier = auth.NewHTTPLINEVerifier(cfg.LINE.ChannelID)
	}

	UserStreamPool = sessionstream.NewPool()
	AdminStreamPool = sessionstream.NewPool()

	return nil
}

// StartSessionStream launches the Postgres LISTEN/NOTIFY bridge goroutine.
// Call once from main.go after Init; the goroutine returns when ctx is
// cancelled (server shutdown).
func StartSessionStream(ctx context.Context) {
	go sessionstream.Run(ctx, Pool, Logger, UserStreamPool, AdminStreamPool)
}
