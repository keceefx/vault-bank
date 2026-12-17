-- Money is in cents (BIGINT). *_ms / *_at BIGINT columns are epoch milliseconds. Timestamps are UTC.
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  age INTEGER, phone TEXT, country TEXT, address TEXT, situation TEXT,
  egg_photo TEXT, egg_number TEXT, glass_photo TEXT, glass_number TEXT,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'));
CREATE TABLE IF NOT EXISTS pending_registrations (
  email TEXT PRIMARY KEY, payload TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL, last_sent_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS password_resets (
  email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL, last_sent_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL UNIQUE REFERENCES users(id), account_number TEXT NOT NULL UNIQUE,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0), currency TEXT NOT NULL DEFAULT 'USD',
  tier INTEGER NOT NULL DEFAULT 1 CHECK (tier IN (1,2)),
  limit_cents BIGINT CHECK (limit_cents IS NULL OR limit_cents > 0),
  topup_locked INTEGER NOT NULL DEFAULT 0 CHECK (topup_locked IN (0,1)),
  withdraw_locked INTEGER NOT NULL DEFAULT 0 CHECK (withdraw_locked IN (0,1)));
CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY, account_id BIGINT NOT NULL REFERENCES accounts(id), amount BIGINT NOT NULL CHECK (amount > 0),
  type TEXT NOT NULL CHECK (type IN ('deposit','admin_credit','admin_debit')), note TEXT DEFAULT '',
  admin_id BIGINT REFERENCES users(id), created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_logs (
  id BIGSERIAL PRIMARY KEY, admin_id BIGINT NOT NULL REFERENCES users(id), user_id BIGINT NOT NULL REFERENCES users(id),
  old_balance BIGINT NOT NULL, new_balance BIGINT NOT NULL, reason TEXT DEFAULT '',
  created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'));
CREATE TABLE IF NOT EXISTS topup_requests (
  id BIGSERIAL PRIMARY KEY, account_id BIGINT NOT NULL REFERENCES accounts(id), user_id BIGINT NOT NULL REFERENCES users(id),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  final_cents BIGINT, note TEXT NOT NULL DEFAULT '', admin_id BIGINT REFERENCES users(id),
  created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'), decided_at TIMESTAMP(0));
CREATE TABLE IF NOT EXISTS savings (
  id BIGSERIAL PRIMARY KEY, account_id BIGINT NOT NULL REFERENCES accounts(id), plan_id TEXT NOT NULL, plan_name TEXT NOT NULL,
  principal BIGINT NOT NULL CHECK (principal > 0), rate_bps INTEGER NOT NULL, interest BIGINT NOT NULL,
  started_at BIGINT NOT NULL, matures_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paid')), paid_at BIGINT);
CREATE TABLE IF NOT EXISTS topup_answers (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id),
  q1 TEXT NOT NULL DEFAULT '', q2 TEXT NOT NULL DEFAULT '', q3 TEXT NOT NULL DEFAULT '',
  a1 TEXT NOT NULL DEFAULT '', a2 TEXT NOT NULL DEFAULT '', a3 TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'), amount_cents BIGINT);
CREATE TABLE IF NOT EXISTS customer_screens (
  user_id BIGINT NOT NULL REFERENCES users(id), slot TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '',
  button TEXT NOT NULL DEFAULT '', success_message TEXT NOT NULL DEFAULT '', failed_message TEXT NOT NULL DEFAULT '',
  extra_message TEXT NOT NULL DEFAULT '', reset_ms BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (user_id, slot));
CREATE TABLE IF NOT EXISTS screen_requests (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), slot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  title TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '', result_message TEXT NOT NULL DEFAULT '',
  amount_cents BIGINT, admin_id BIGINT REFERENCES users(id), created_ms BIGINT NOT NULL, decided_ms BIGINT, asked_cents BIGINT);
CREATE INDEX IF NOT EXISTS screen_requests_user_slot ON screen_requests (user_id, slot, id);
CREATE TABLE IF NOT EXISTS withdrawal_files (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), name TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, data TEXT NOT NULL, created_at TIMESTAMP(0) DEFAULT (now() AT TIME ZONE 'utc'));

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

-- History can only be added to.
CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '%', TG_ARGV[0]; END $$;
CREATE OR REPLACE TRIGGER admin_logs_append_only BEFORE UPDATE OR DELETE ON admin_logs FOR EACH ROW EXECUTE FUNCTION forbid_change('admin_logs is append-only');
CREATE OR REPLACE TRIGGER transactions_append_only BEFORE UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION forbid_change('transactions is append-only');
CREATE OR REPLACE TRIGGER topup_answers_append_only BEFORE UPDATE OR DELETE ON topup_answers FOR EACH ROW EXECUTE FUNCTION forbid_change('topup_answers is append-only');
CREATE OR REPLACE TRIGGER withdrawal_files_append_only BEFORE UPDATE OR DELETE ON withdrawal_files FOR EACH ROW EXECUTE FUNCTION forbid_change('withdrawal_files is append-only');
CREATE OR REPLACE TRIGGER savings_no_delete BEFORE DELETE ON savings FOR EACH ROW EXECUTE FUNCTION forbid_change('savings is append-only');
CREATE OR REPLACE TRIGGER screen_requests_no_delete BEFORE DELETE ON screen_requests FOR EACH ROW EXECUTE FUNCTION forbid_change('screen_requests is append-only');
CREATE OR REPLACE TRIGGER topup_requests_no_delete BEFORE DELETE ON topup_requests FOR EACH ROW EXECUTE FUNCTION forbid_change('topup_requests cannot be deleted');
CREATE OR REPLACE TRIGGER topup_requests_decided_is_final BEFORE UPDATE ON topup_requests FOR EACH ROW WHEN (OLD.status <> 'pending') EXECUTE FUNCTION forbid_change('a decided top-up request cannot be changed');

-- Supabase serves the public schema through its Data API. RLS with no policies closes that door;
-- the backend connects as the table owner, so it is not affected.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE topup_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE savings ENABLE ROW LEVEL SECURITY;
ALTER TABLE topup_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_screens ENABLE ROW LEVEL SECURITY;
ALTER TABLE screen_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawal_files ENABLE ROW LEVEL SECURITY;
