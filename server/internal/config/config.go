package config

import (
	"fmt"
	"os"
	"strings"

	"github.com/knadh/koanf/parsers/yaml"
	"github.com/knadh/koanf/providers/confmap"
	"github.com/knadh/koanf/providers/env"
	"github.com/knadh/koanf/providers/file"
	"github.com/knadh/koanf/v2"
)

// Config is the fully resolved runtime configuration.
type Config struct {
	Server   ServerConfig
	Database DatabaseConfig
	JWT      JWTConfig
	LINE     LINEConfig
	Logging  LoggingConfig
}

type ServerConfig struct {
	Port       int
	BaseDomain string
}

type DatabaseConfig struct {
	URL      string
	MaxConns int
}

type JWTConfig struct {
	Secret string

	// Access-token lifetime. Intentionally short (minutes, not hours) because
	// an access token that leaks is still live until it expires — the refresh
	// token mechanism lets us keep the UX painless despite this.
	AccessTTLMinutes int

	// User (LIFF) refresh-token lifetime. A month is the common "remember me"
	// horizon; sliding rotation on every use means active users never hit it.
	UserRefreshTTLDays int

	// Admin refresh-token lifetime, in hours. Admins are more sensitive than
	// LIFF users — we want them to naturally re-auth at least once per shift.
	AdminRefreshTTLHours int

	// Deprecated: single-knob lifetime from the pre-refresh-token era. Still
	// read for backward compatibility but no longer drives anything at
	// runtime — kept so old .env files don't break the Load().
	TTLHours int
}

type LINEConfig struct {
	ChannelID          string
	ChannelSecret      string
	ChannelAccessToken string
	LIFFID             string
}

type LoggingConfig struct {
	Level string
}

// Load resolves config in this precedence (later overrides earlier):
//  1. hard-coded defaults
//  2. configs/config.yaml (if present)
//  3. environment variables (double underscore delimiter, e.g. SERVER__PORT or SERVER_PORT)
func Load() (*Config, error) {
	k := koanf.New(".")

	// 1. defaults
	defaults := map[string]any{
		"server.port":                 8080,
		"server.base_domain":          "localhost",
		"database.url":                "postgres://toby:postgres@localhost:5432/win369?sslmode=disable",
		"database.max_conns":          10,
		"jwt.secret":                  "",
		"jwt.access_ttl_minutes":      30,
		"jwt.user_refresh_ttl_days":   30,
		"jwt.admin_refresh_ttl_hours": 8,
		"jwt.ttl_hours":               24, // legacy
		"line.channel_id":             "",
		"line.channel_secret":         "",
		"line.channel_access_token":   "",
		"line.liff_id":                "",
		"logging.level":               "info",
	}
	if err := k.Load(confmap.Provider(defaults, "."), nil); err != nil {
		return nil, fmt.Errorf("load defaults: %w", err)
	}

	// 2. yaml (optional)
	yamlPath := os.Getenv("CONFIG_PATH")
	if yamlPath == "" {
		yamlPath = "configs/config.yaml"
	}
	if _, err := os.Stat(yamlPath); err == nil {
		if err := k.Load(file.Provider(yamlPath), yaml.Parser()); err != nil {
			return nil, fmt.Errorf("load yaml %s: %w", yamlPath, err)
		}
	}

	// 3. env. Accept both `SERVER__PORT` (explicit delimiter) and flat
	//    `SERVER_PORT` (single underscore) for ergonomics. We map single-
	//    underscore names onto dotted keys from known defaults.
	// First pass: double-underscore → dot
	_ = k.Load(env.Provider("", ".", func(s string) string {
		return strings.ToLower(strings.ReplaceAll(s, "__", "."))
	}), nil)

	// Second pass: map well-known flat env vars onto the dotted config keys.
	flatEnvMap := map[string]string{
		"SERVER_PORT":                 "server.port",
		"SERVER_BASE_DOMAIN":          "server.base_domain",
		"DATABASE_URL":                "database.url",
		"DATABASE_MAX_CONNS":          "database.max_conns",
		"JWT_SECRET":                  "jwt.secret",
		"JWT_ACCESS_TTL_MINUTES":      "jwt.access_ttl_minutes",
		"JWT_USER_REFRESH_TTL_DAYS":   "jwt.user_refresh_ttl_days",
		"JWT_ADMIN_REFRESH_TTL_HOURS": "jwt.admin_refresh_ttl_hours",
		"JWT_TTL_HOURS":               "jwt.ttl_hours",
		"LINE_CHANNEL_ID":             "line.channel_id",
		"LINE_CHANNEL_SECRET":         "line.channel_secret",
		"LINE_CHANNEL_ACCESS_TOKEN":   "line.channel_access_token",
		"LINE_LIFF_ID":                "line.liff_id",
		"LOGGING_LEVEL":               "logging.level",
	}
	overrides := map[string]any{}
	for envKey, cfgKey := range flatEnvMap {
		if v, ok := os.LookupEnv(envKey); ok && v != "" {
			overrides[cfgKey] = v
		}
	}
	if len(overrides) > 0 {
		if err := k.Load(confmap.Provider(overrides, "."), nil); err != nil {
			return nil, fmt.Errorf("load env overrides: %w", err)
		}
	}

	cfg := &Config{
		Server: ServerConfig{
			Port:       k.Int("server.port"),
			BaseDomain: k.String("server.base_domain"),
		},
		Database: DatabaseConfig{
			URL:      k.String("database.url"),
			MaxConns: k.Int("database.max_conns"),
		},
		JWT: JWTConfig{
			Secret:               k.String("jwt.secret"),
			AccessTTLMinutes:     k.Int("jwt.access_ttl_minutes"),
			UserRefreshTTLDays:   k.Int("jwt.user_refresh_ttl_days"),
			AdminRefreshTTLHours: k.Int("jwt.admin_refresh_ttl_hours"),
			TTLHours:             k.Int("jwt.ttl_hours"),
		},
		LINE: LINEConfig{
			ChannelID:          k.String("line.channel_id"),
			ChannelSecret:      k.String("line.channel_secret"),
			ChannelAccessToken: k.String("line.channel_access_token"),
			LIFFID:             k.String("line.liff_id"),
		},
		Logging: LoggingConfig{
			Level: k.String("logging.level"),
		},
	}

	if cfg.Server.Port <= 0 {
		cfg.Server.Port = 8080
	}
	if cfg.Database.MaxConns <= 0 {
		cfg.Database.MaxConns = 10
	}
	if cfg.JWT.TTLHours <= 0 {
		cfg.JWT.TTLHours = 24
	}
	if cfg.JWT.AccessTTLMinutes <= 0 {
		cfg.JWT.AccessTTLMinutes = 30
	}
	if cfg.JWT.UserRefreshTTLDays <= 0 {
		cfg.JWT.UserRefreshTTLDays = 30
	}
	if cfg.JWT.AdminRefreshTTLHours <= 0 {
		cfg.JWT.AdminRefreshTTLHours = 8
	}
	if cfg.Logging.Level == "" {
		cfg.Logging.Level = "info"
	}
	if cfg.Server.BaseDomain == "" {
		cfg.Server.BaseDomain = "localhost"
	}

	// Mandatory: JWT_SECRET must be provided and long enough to resist brute
	// force. Empty / short secrets are a common prod-deploy foot-gun.
	if cfg.JWT.Secret == "" {
		return nil, fmt.Errorf("JWT_SECRET is required")
	}
	if len(cfg.JWT.Secret) < 32 {
		return nil, fmt.Errorf("JWT_SECRET must be at least 32 characters")
	}
	return cfg, nil
}
