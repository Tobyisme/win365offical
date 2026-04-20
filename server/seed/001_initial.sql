-- seed.sql — idempotent seed data for win369
-- Run AFTER all migrations have been applied (goose up).
-- Usage:
--   docker exec -i postgres psql -U toby -d win369 < seed.sql

BEGIN;

-- 1) platform_config (single row, singleton)
INSERT INTO platform_config (
    singleton,
    line_channel_id,
    line_channel_secret_cipher,
    line_channel_access_token_cipher,
    liff_id,
    jwt_secret_cipher,
    settings
) VALUES (
    true,
    'REPLACE_WITH_LINE_CHANNEL_ID',
    'REPLACE_WITH_ENCRYPTED_CHANNEL_SECRET',
    'REPLACE_WITH_ENCRYPTED_CHANNEL_ACCESS_TOKEN',
    'REPLACE_WITH_LIFF_ID',
    'REPLACE_WITH_ENCRYPTED_JWT_SECRET',
    '{"env":"dev"}'::jsonb
)
ON CONFLICT (singleton) DO NOTHING;

-- 2) agent_lines (A001, A002)
INSERT INTO agent_lines (code, name, contact, enabled) VALUES
    ('A001', '示範代理線 A001', 'a001@example.com', true),
    ('A002', '示範代理線 A002', 'a002@example.com', true)
ON CONFLICT (code) DO NOTHING;

-- 3) admin_users
-- Platform super admin: username "admin" / password "admin123"
-- bcrypt hash (cost 10) for "admin123":
--   $2a$10$pvtQUO7I1KjfwVVg2ECqP.cWikUs0BfGm.zHEpVAMdjy4FqJKh3.i
INSERT INTO admin_users (username, password_hash, display_name, scope, agent_line_id, enabled) VALUES
    ('admin',
     '$2a$10$pvtQUO7I1KjfwVVg2ECqP.cWikUs0BfGm.zHEpVAMdjy4FqJKh3.i',
     'Platform Super Admin',
     'platform',
     NULL,
     true)
ON CONFLICT (username) DO NOTHING;

-- Example agent-line admins (same hash for "admin123")
INSERT INTO admin_users (username, password_hash, display_name, scope, agent_line_id, enabled)
SELECT
    'a001admin',
    '$2a$10$pvtQUO7I1KjfwVVg2ECqP.cWikUs0BfGm.zHEpVAMdjy4FqJKh3.i',
    'A001 Admin',
    'agent_line',
    al.id,
    true
FROM agent_lines al WHERE al.code = 'A001'
ON CONFLICT (username) DO NOTHING;

INSERT INTO admin_users (username, password_hash, display_name, scope, agent_line_id, enabled)
SELECT
    'a002admin',
    '$2a$10$pvtQUO7I1KjfwVVg2ECqP.cWikUs0BfGm.zHEpVAMdjy4FqJKh3.i',
    'A002 Admin',
    'agent_line',
    al.id,
    true
FROM agent_lines al WHERE al.code = 'A002'
ON CONFLICT (username) DO NOTHING;

-- 4) services (3 sample services)
INSERT INTO services (code, name, description, service_type, sso_mode, launch_url, icon_url, enabled, sort_order) VALUES
    ('sports_analyzer', '運動賽事分析', '即時賽事資料與分析指標',
     'analysis', 'signed_url',
     'https://svc.example.com/sports', NULL, true, 10),
    ('number_predictor', '號碼趨勢預測', '歷史資料統計與趨勢圖',
     'prediction', 'internal_jwt',
     'https://svc.example.com/predict', NULL, true, 20),
    ('data_center', '資料中心', '統計報表與歷史資料下載',
     'data', 'query_token',
     'https://svc.example.com/data', NULL, true, 30)
ON CONFLICT (code) DO NOTHING;

-- 5) Grant all sample services to both agent lines by default
INSERT INTO agent_line_services (agent_line_id, service_id, enabled, granted_by, notes)
SELECT al.id, s.id, true, au.id, 'seed default grant'
FROM agent_lines al
CROSS JOIN services s
LEFT JOIN admin_users au ON au.username = 'admin'
WHERE al.code IN ('A001', 'A002')
ON CONFLICT (agent_line_id, service_id) DO NOTHING;

COMMIT;
