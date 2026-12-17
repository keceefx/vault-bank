-- Upgrades for databases created by an older version (CREATE TABLE IF NOT EXISTS never adds columns). Safe to run again.
ALTER TABLE customer_screens ADD COLUMN IF NOT EXISTS extra_message TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_screens ADD COLUMN IF NOT EXISTS reset_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE screen_requests ADD COLUMN IF NOT EXISTS amount_cents BIGINT;
ALTER TABLE screen_requests ADD COLUMN IF NOT EXISTS asked_cents BIGINT;
ALTER TABLE screen_requests ADD COLUMN IF NOT EXISTS admin_id BIGINT REFERENCES users(id);
ALTER TABLE screen_requests ADD COLUMN IF NOT EXISTS decided_ms BIGINT;
ALTER TABLE topup_answers ADD COLUMN IF NOT EXISTS amount_cents BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS tier INTEGER NOT NULL DEFAULT 1 CHECK (tier IN (1,2));
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS limit_cents BIGINT CHECK (limit_cents IS NULL OR limit_cents > 0);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS topup_locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS withdraw_locked INTEGER NOT NULL DEFAULT 0;
