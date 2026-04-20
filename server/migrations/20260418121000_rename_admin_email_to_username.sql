-- +goose Up
-- +goose StatementBegin
ALTER TABLE admin_users RENAME COLUMN email TO username;
ALTER TABLE admin_users RENAME CONSTRAINT admin_users_email_key TO admin_users_username_key;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE admin_users RENAME CONSTRAINT admin_users_username_key TO admin_users_email_key;
ALTER TABLE admin_users RENAME COLUMN username TO email;
-- +goose StatementEnd
