package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/joho/godotenv"

	"win369/server/internal/app"
	"win369/server/internal/config"
	"win369/server/internal/db"
	"win369/server/internal/server"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "fatal: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	// Load .env if present (local dev). Silent on miss — production uses real env.
	_ = godotenv.Load()

	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	logger := newLogger(cfg.Logging.Level)
	slog.SetDefault(logger)

	rootCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// DB (ping on startup to fail fast)
	pool, err := db.New(rootCtx, cfg.Database.URL, int32(cfg.Database.MaxConns))
	if err != nil {
		return fmt.Errorf("init db: %w", err)
	}
	defer pool.Close()
	slog.Info("db connected",
		slog.Int("max_conns", cfg.Database.MaxConns),
	)

	// Wire global dependencies. After this, handlers can reach app.Pool,
	// app.Queries, app.JWT, app.LINEVerifier, app.Config and app.Logger.
	if err := app.Init(cfg, pool, logger); err != nil {
		return fmt.Errorf("init app: %w", err)
	}

	// SSE kick-notification bridge: holds an exclusive pg conn running LISTEN
	// user_kicked / admin_kicked and fans out to in-process SSE subscriber
	// pools. Returns when rootCtx is cancelled on shutdown.
	app.StartSessionStream(rootCtx)

	// Router. Wrap in MaxBytesHandler so any request body over 1 MiB is
	// rejected before it reaches a handler — protects against accidental or
	// malicious large uploads at the edge of the app.
	router := server.NewRouter()
	handler := http.MaxBytesHandler(router, 1<<20)

	addr := fmt.Sprintf(":%d", cfg.Server.Port)
	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	// Start server
	errCh := make(chan error, 1)
	go func() {
		slog.Info("http server starting",
			slog.String("addr", addr),
			slog.String("base_domain", cfg.Server.BaseDomain),
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	// Wait for shutdown signal or server error
	select {
	case err := <-errCh:
		if err != nil {
			return fmt.Errorf("server: %w", err)
		}
	case <-rootCtx.Done():
		slog.Info("shutdown signal received")
	}

	// Graceful shutdown
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Error("graceful shutdown failed", slog.Any("err", err))
		return err
	}
	slog.Info("shutdown complete")
	return nil
}

// newLogger returns a slog JSON logger at the requested level.
func newLogger(level string) *slog.Logger {
	var lvl slog.Level
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn", "warning":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lvl}))
}
