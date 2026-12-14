require('./config');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(process.env.DB_PATH || path.join(__dirname, 'nuvpay.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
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
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- A sign-up waiting for its email code. No account exists until the code is entered.
  CREATE TABLE IF NOT EXISTS pending_registrations (
    email        TEXT PRIMARY KEY,
    payload      TEXT NOT NULL,
    code_hash    TEXT NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0,
    expires_at   INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL
  );

  -- balance is in cents, and can never go below zero
  CREATE TABLE IF NOT EXISTS accounts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL UNIQUE REFERENCES users(id),
    account_number TEXT NOT NULL UNIQUE,
    balance        INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    currency       TEXT NOT NULL DEFAULT 'USD'
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    amount     INTEGER NOT NULL CHECK (amount > 0),
    type       TEXT NOT NULL CHECK (type IN ('deposit', 'admin_credit', 'admin_debit')),
    note       TEXT DEFAULT '',
    admin_id   INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Small settings the admin can change from the app (like the customer care contact).
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id    INTEGER NOT NULL REFERENCES users(id),
    user_id     INTEGER NOT NULL REFERENCES users(id),
    old_balance INTEGER NOT NULL,
    new_balance INTEGER NOT NULL,
    reason      TEXT DEFAULT '',
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- The audit trail and the history can only be added to, never edited or deleted.
  CREATE TRIGGER IF NOT EXISTS admin_logs_no_update BEFORE UPDATE ON admin_logs
    BEGIN SELECT RAISE(ABORT, 'admin_logs is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS admin_logs_no_delete BEFORE DELETE ON admin_logs
    BEGIN SELECT RAISE(ABORT, 'admin_logs is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS transactions_no_update BEFORE UPDATE ON transactions
    BEGIN SELECT RAISE(ABORT, 'transactions is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS transactions_no_delete BEFORE DELETE ON transactions
    BEGIN SELECT RAISE(ABORT, 'transactions is append-only'); END;
`);

// Older databases made before the egg photo existed get the new column here.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('egg_photo')) db.exec('ALTER TABLE users ADD COLUMN egg_photo TEXT');
if (!userColumns.includes('egg_number')) db.exec('ALTER TABLE users ADD COLUMN egg_number TEXT');
if (!userColumns.includes('glass_photo')) db.exec('ALTER TABLE users ADD COLUMN glass_photo TEXT');
if (!userColumns.includes('glass_number')) db.exec('ALTER TABLE users ADD COLUMN glass_number TEXT');
if (!userColumns.includes('token_version')) db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');

// Tiers: Tier 1 has a limit, Tier 2 has none. Accounts that already exist (their owners gave all four
// egg/glass details when sign-up still required them) become Tier 2 so nobody is suddenly limited.
const accountColumns = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
if (!accountColumns.includes('tier')) {
  db.exec('ALTER TABLE accounts ADD COLUMN tier INTEGER NOT NULL DEFAULT 1 CHECK (tier IN (1, 2))');
  db.exec(`UPDATE accounts SET tier = 2 WHERE user_id IN (
    SELECT id FROM users WHERE COALESCE(egg_photo, '') != '' AND COALESCE(glass_photo, '') != ''
      AND COALESCE(egg_number, '') != '' AND COALESCE(glass_number, '') != '')`);
}
if (!accountColumns.includes('limit_cents')) {
  db.exec('ALTER TABLE accounts ADD COLUMN limit_cents INTEGER CHECK (limit_cents IS NULL OR limit_cents > 0)');
}

// Per-customer locks. The admin can close Top-up and/or Withdraw for ONE customer without touching anybody else.
if (!accountColumns.includes('topup_locked')) {
  db.exec('ALTER TABLE accounts ADD COLUMN topup_locked INTEGER NOT NULL DEFAULT 0 CHECK (topup_locked IN (0, 1))');
}
if (!accountColumns.includes('withdraw_locked')) {
  db.exec('ALTER TABLE accounts ADD COLUMN withdraw_locked INTEGER NOT NULL DEFAULT 0 CHECK (withdraw_locked IN (0, 1))');
}

// A customer's top-up waits here until the admin approves or declines it. No money moves until approval.
// A decided request can never be changed again, and requests can never be deleted.
db.exec(`
  CREATE TABLE IF NOT EXISTS topup_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id   INTEGER NOT NULL REFERENCES accounts(id),
    user_id      INTEGER NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
    final_cents  INTEGER,
    note         TEXT NOT NULL DEFAULT '',
    admin_id     INTEGER REFERENCES users(id),
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    decided_at   DATETIME
  );
  CREATE TRIGGER IF NOT EXISTS topup_requests_decided_is_final BEFORE UPDATE ON topup_requests
    WHEN OLD.status != 'pending'
    BEGIN SELECT RAISE(ABORT, 'a decided top-up request cannot be changed'); END;
  CREATE TRIGGER IF NOT EXISTS topup_requests_no_delete BEFORE DELETE ON topup_requests
    BEGIN SELECT RAISE(ABORT, 'topup_requests cannot be deleted'); END;
`);

// A password reset waiting for its email code (one per customer email).
db.exec(`
  CREATE TABLE IF NOT EXISTS password_resets (
    email        TEXT PRIMARY KEY,
    code_hash    TEXT NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0,
    expires_at   INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL
  );
`);
db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(Date.now() - 24 * 60 * 60 * 1000);

db.prepare('DELETE FROM pending_registrations WHERE expires_at < ?').run(Date.now() - 24 * 60 * 60 * 1000);

function newAccountNumber() {
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_number = ?');
  for (;;) {
    let n = '';
    for (let i = 0; i < 10; i++) n += Math.floor(Math.random() * 10);
    if (!exists.get(n)) return n;
  }
}

// Normal users get an account. Admins don't hold money.
// Pass either `password` (hashed here) or an already-made `passwordHash`.
const createUser = db.transaction(
  ({ name, email, password, passwordHash, role, age = null, phone = null, country = null, address = null, situation = null, eggPhoto = null, eggNumber = null, glassPhoto = null, glassNumber = null }) => {
    const hash = passwordHash || bcrypt.hashSync(password, 10);
    const info = db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, age, phone, country, address, situation, egg_photo, egg_number, glass_photo, glass_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, email, hash, role, age, phone, country, address, situation, eggPhoto, eggNumber, glassPhoto, glassNumber);
    const id = Number(info.lastInsertRowid);
    if (role === 'user') {
      // All four egg/glass details given = Tier 2 (no limit). Otherwise Tier 1.
      const tier = eggPhoto && eggNumber && glassPhoto && glassNumber ? 2 : 1;
      db.prepare('INSERT INTO accounts (user_id, account_number, tier) VALUES (?, ?, ?)').run(id, newAccountNumber(), tier);
    }
    return { id, name, email, role, age, phone, country, address, situation };
  }
);

// First run: create the admin account (never possible through the sign-up page).
if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
  const email = (process.env.ADMIN_EMAIL || 'admin@nuvpay.example').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
  createUser({ name: 'Nuvpay Admin', email, password, role: 'admin' });
  console.log(`Admin account created: ${email}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log('Using the default admin password "ChangeMe123!". Set ADMIN_PASSWORD in .env before going online.');
  }
}

module.exports = { db, createUser };
