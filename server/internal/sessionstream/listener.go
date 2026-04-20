package sessionstream

import (
	"context"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Run blocks until ctx is cancelled. It acquires a dedicated pooled connection,
// issues LISTEN, and then loops WaitForNotification forever. If the connection
// drops for any reason (DB bounce, network blip) the outer loop sleeps briefly
// and reconnects.
//
// userPool and adminPool are broadcast targets for four Postgres channels:
//   - user_kicked / admin_kicked         — admin-disabled kick; Event.Type="kicked"
//   - user_login_kicked / admin_login_kicked — presence-based concurrent-login
//     kick; Event.Type="concurrent_login"
//
// The two event types travel through the same subscriber channel so the SSE
// handler stays untouched — the frontend addEventListener'ers disambiguate by
// event name.
func Run(ctx context.Context, pool *pgxpool.Pool, logger *slog.Logger, userPool, adminPool *Pool) {
	for {
		if err := listenOnce(ctx, pool, logger, userPool, adminPool); err != nil {
			if ctx.Err() != nil {
				return
			}
			logger.Warn("sessionstream listener dropped, reconnecting", slog.Any("err", err))
			select {
			case <-time.After(2 * time.Second):
			case <-ctx.Done():
				return
			}
		}
	}
}

func listenOnce(ctx context.Context, pool *pgxpool.Pool, logger *slog.Logger, userPool, adminPool *Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	for _, channel := range []string{
		"user_kicked",
		"admin_kicked",
		"user_login_kicked",
		"admin_login_kicked",
	} {
		if _, err := conn.Exec(ctx, "LISTEN "+channel); err != nil {
			return err
		}
	}
	logger.Info("sessionstream listener connected")
	for {
		notif, err := conn.Conn().WaitForNotification(ctx)
		if err != nil {
			return err
		}
		id, parseErr := uuid.Parse(notif.Payload)
		if parseErr != nil {
			logger.Warn("sessionstream bad payload",
				slog.String("channel", notif.Channel),
				slog.String("payload", notif.Payload),
			)
			continue
		}
		switch notif.Channel {
		case "user_kicked":
			userPool.Broadcast(id, Event{Type: "kicked", Data: `{"reason":"disabled"}`})
		case "admin_kicked":
			adminPool.Broadcast(id, Event{Type: "kicked", Data: `{"reason":"disabled"}`})
		case "user_login_kicked":
			userPool.Broadcast(id, Event{Type: "concurrent_login", Data: `{"reason":"concurrent_login"}`})
		case "admin_login_kicked":
			adminPool.Broadcast(id, Event{Type: "concurrent_login", Data: `{"reason":"concurrent_login"}`})
		}
	}
}
