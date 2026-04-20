//go:build smoke

package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"win369/server/internal/db/sqlcgen"
)

func main() {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://toby:postgres@localhost:5432/win369?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	q := sqlcgen.New(pool)

	// 1) GetAdminUserByEmail
	admin, err := q.GetAdminUserByEmail(ctx, "admin@win369.local")
	if err != nil {
		log.Fatalf("GetAdminUserByEmail: %v", err)
	}
	fmt.Println("=== GetAdminUserByEmail ===")
	fmt.Printf("id=%s email=%s display_name=%q scope=%s enabled=%v agent_line_id=%v\n",
		admin.ID, admin.Email, admin.DisplayName, admin.Scope, admin.Enabled, admin.AgentLineID)

	// 2) ListAgentLines (no filters)
	lines, err := q.ListAgentLines(ctx, sqlcgen.ListAgentLinesParams{
		Search:  pgtype.Text{Valid: false},
		Enabled: pgtype.Bool{Valid: false},
		Off:     pgtype.Int4{Valid: false},
		Lim:     pgtype.Int4{Int32: 50, Valid: true},
	})
	if err != nil {
		log.Fatalf("ListAgentLines: %v", err)
	}
	fmt.Printf("\n=== ListAgentLines (n=%d) ===\n", len(lines))
	for _, l := range lines {
		contact := ""
		if l.Contact.Valid {
			contact = l.Contact.String
		}
		fmt.Printf("id=%s code=%s name=%q contact=%q enabled=%v\n",
			l.ID, l.Code, l.Name, contact, l.Enabled)
	}

	fmt.Println("\nsmoke ok")
}
