require('./config');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing. Set it in .env or environment variables.');
}

const isLocalhost =
  process.env.DATABASE_URL.includes('localhost') ||
  process.env.DATABASE_URL.includes('127.0.0.1');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocalhost ? false : { rejectUnauthorized: false },
});

// Helper compatible with `await db.query(sql, params)`
const db = {
  query: (text, params = []) => pool.query(text, params),
  pool,
};

async function initDb() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id            SERIAL PRIMARY KEY,
        name          TEXT NOT NULL,
        email         TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        age           INTEGER,
        phone         TEXT,
        country       TEXT,
        address       TEXT,
        situation     TEXT,
        egg_photo     TEXT,
        egg_number    TEXT,
        glass_photo   TEXT,
        glass_number  TEXT,
        token_version INTEGER NOT NULL DEFAULT 0,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS pending_registrations (
        email        TEXT PRIMARY KEY,
        payload      TEXT NOT NULL,
        code_hash    TEXT NOT NULL,
        attempts     INTEGER NOT NULL DEFAULT 0,
        expires_at   BIGINT NOT NULL,
        last_sent_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id              SERIAL PRIMARY KEY,
        user_id         INTEGER NOT NULL UNIQUE REFERENCES users(id),
        account_number  TEXT NOT NULL UNIQUE,
        balance         BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
        currency        TEXT NOT NULL DEFAULT 'USD',
        tier            INTEGER NOT NULL DEFAULT 1 CHECK (tier IN (1, 2)),
        limit_cents     BIGINT CHECK (limit_cents IS NULL OR limit_cents > 0),
        topup_locked    INTEGER NOT NULL DEFAULT 0 CHECK (topup_locked IN (0, 1)),
        withdraw_locked INTEGER NOT NULL DEFAULT 0 CHECK (withdraw_locked IN (0, 1))
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id         SERIAL PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        amount     BIGINT NOT NULL CHECK (amount > 0),
        type       TEXT NOT NULL CHECK (type IN ('deposit', 'admin_credit', 'admin_debit')),
        note       TEXT DEFAULT '',
        admin_id   INTEGER REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_logs (
        id          SERIAL PRIMARY KEY,
        admin_id    INTEGER NOT NULL REFERENCES users(id),
        user_id     INTEGER NOT NULL REFERENCES users(id),
        old_balance BIGINT NOT NULL,
        new_balance BIGINT NOT NULL,
        reason      TEXT DEFAULT '',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS topup_requests (
        id           SERIAL PRIMARY KEY,
        account_id   INTEGER NOT NULL REFERENCES accounts(id),
        user_id      INTEGER NOT NULL REFERENCES users(id),
        amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
        status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
        final_cents  BIGINT,
        note         TEXT NOT NULL DEFAULT '',
        admin_id     INTEGER REFERENCES users(id),
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        decided_at   TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS password_resets (
        email        TEXT PRIMARY KEY,
        code_hash    TEXT NOT NULL,
        attempts     INTEGER NOT NULL DEFAULT 0,
        expires_at   BIGINT NOT NULL,
        last_sent_at BIGINT NOT NULL
      );
    `);

    // Safe column checks for existing PostgreSQL databases
    await client.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS egg_photo TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS egg_number TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS glass_photo TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS glass_number TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS tier INTEGER NOT NULL DEFAULT 1 CHECK (tier IN (1, 2));
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS limit_cents BIGINT CHECK (limit_cents IS NULL OR limit_cents > 0);
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS topup_locked INTEGER NOT NULL DEFAULT 0 CHECK (topup_locked IN (0, 1));
      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS withdraw_locked INTEGER NOT NULL DEFAULT 0 CHECK (withdraw_locked IN (0, 1));
    `);

    // Append-only and immutability triggers in PostgreSQL
    await client.query(`
      CREATE OR REPLACE FUNCTION prevent_update_delete()
      RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION '% is append-only / immutable', TG_TABLE_NAME;
      END;
      $$ LANGUAGE plpgsql;

      CREATE OR REPLACE FUNCTION prevent_decided_topup_update()
      RETURNS TRIGGER AS $$
      BEGIN
        IF OLD.status <> 'pending' THEN
          RAISE EXCEPTION 'a decided top-up request cannot be changed';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS admin_logs_no_update ON admin_logs;
      CREATE TRIGGER admin_logs_no_update
        BEFORE UPDATE ON admin_logs
        FOR EACH ROW EXECUTE FUNCTION prevent_update_delete();

      DROP TRIGGER IF EXISTS admin_logs_no_delete ON admin_logs;
      CREATE TRIGGER admin_logs_no_delete
        BEFORE DELETE ON admin_logs
        FOR EACH ROW EXECUTE FUNCTION prevent_update_delete();

      DROP TRIGGER IF EXISTS transactions_no_update ON transactions;
      CREATE TRIGGER transactions_no_update
        BEFORE UPDATE ON transactions
        FOR EACH ROW EXECUTE FUNCTION prevent_update_delete();

      DROP TRIGGER IF EXISTS transactions_no_delete ON transactions;
      CREATE TRIGGER transactions_no_delete
        BEFORE DELETE ON transactions
        FOR EACH ROW EXECUTE FUNCTION prevent_update_delete();

      DROP TRIGGER IF EXISTS topup_requests_decided_is_final ON topup_requests;
      CREATE TRIGGER topup_requests_decided_is_final
        BEFORE UPDATE ON topup_requests
        FOR EACH ROW EXECUTE FUNCTION prevent_decided_topup_update();

      DROP TRIGGER IF EXISTS topup_requests_no_delete ON topup_requests;
      CREATE TRIGGER topup_requests_no_delete
        BEFORE DELETE ON topup_requests
        FOR EACH ROW EXECUTE FUNCTION prevent_update_delete();
    `);

    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    await client.query('DELETE FROM password_resets WHERE expires_at < $1', [cutoff]);
    await client.query('DELETE FROM pending_registrations WHERE expires_at < $1', [cutoff]);

    // Seed initial admin user if none exists
    const adminCheck = await client.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
    if (adminCheck.rowCount === 0) {
      const email = (process.env.ADMIN_EMAIL || 'admin@nuvpay.example').toLowerCase();
      const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
      const hash = await bcrypt.hash(password, 10);

      await client.query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'admin')
         ON CONFLICT (email) DO NOTHING`,
        ['Nuvpay Admin', email, hash]
      );
      console.log(`Admin account created: ${email}`);
      if (!process.env.ADMIN_PASSWORD) {
        console.log('Using the default admin password "ChangeMe123!". Set ADMIN_PASSWORD in .env before going online.');
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function generateUniqueAccountNumber(client) {
  for (;;) {
    let n = '';
    for (let i = 0; i < 10; i++) n += Math.floor(Math.random() * 10);
    const res = await client.query('SELECT 1 FROM accounts WHERE account_number = $1', [n]);
    if (res.rowCount === 0) return n;
  }
}

async function createUser({
  name,
  email,
  password,
  passwordHash,
  role = 'user',
  age = null,
  phone = null,
  country = null,
  address = null,
  situation = null,
  eggPhoto = null,
  eggNumber = null,
  glassPhoto = null,
  glassNumber = null,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = passwordHash || (await bcrypt.hash(password, 10));

    const userRes = await client.query(
      `INSERT INTO users (
         name, email, password_hash, role, age, phone, country, address, situation,
         egg_photo, egg_number, glass_photo, glass_number
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, name, email, role, age, phone, country, address, situation`,
      [
        name,
        email,
        hash,
        role,
        age,
        phone,
        country,
        address,
        situation,
        eggPhoto,
        eggNumber,
        glassPhoto,
        glassNumber,
      ]
    );

    const created = userRes.rows[0];

    if (role === 'user') {
      const tier = eggPhoto && eggNumber && glassPhoto && glassNumber ? 2 : 1;
      const acctNumber = await generateUniqueAccountNumber(client);
      await client.query(
        'INSERT INTO accounts (user_id, account_number, tier) VALUES ($1, $2, $3)',
        [created.id, acctNumber, tier]
      );
    }

    await client.query('COMMIT');
    return created;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const ready = initDb();

module.exports = { db, pool, createUser, ready, initDb };