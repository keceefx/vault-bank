require('./config');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');

types.setTypeParser(20, Number); // BIGINT and COUNT(*): all our values fit safely in a JS number
types.setTypeParser(1700, Number); // SUM() of BIGINT
types.setTypeParser(1114, (v) => v); // TIMESTAMP stays "YYYY-MM-DD HH:MM:SS" (UTC), as the app expects

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Example: postgres://user:password@localhost:5432/nuvpay');
  process.exit(1);
}
// Supabase needs SSL. With DATABASE_CA_FILE (the certificate downloaded from the dashboard) the server is
// verified; without it the connection is encrypted but not verified.
// Do not add ?sslmode= to DATABASE_URL: it would override these settings.
const ssl = process.env.DATABASE_CA_FILE
  ? { ca: fs.readFileSync(process.env.DATABASE_CA_FILE, 'utf8') }
  : /supabase\.(co|com)/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl });
pool.on('error', (e) => console.error('Database connection error:', e.message));

const tx = new AsyncLocalStorage(); // the connection of the transaction we are inside, if any

// Ids that are not whole numbers match nothing; Postgres text cannot hold NUL bytes.
const safe = (v) => (typeof v === 'number' && !Number.isSafeInteger(v) ? null : typeof v === 'string' ? v.replace(/\0/g, '') : v);
const query = (sql, args = []) => (tx.getStore() || pool).query(sql, args.map(safe));

const db = {
  prepare(sql) {
    let n = 0;
    const text = sql.replace(/\?/g, () => `$${++n}`);
    return {
      get: async (...args) => (await query(text, args)).rows[0],
      all: async (...args) => (await query(text, args)).rows,
      run: async (...args) => ({ changes: (await query(text, args)).rowCount }),
    };
  },

  // Like SQLite, only one write transaction runs at a time (across all server copies), so
  // "check, then write" rules stay safe. A transaction inside another one joins it.
  transaction: (fn) => async (...args) => {
    if (tx.getStore()) return fn(...args);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(727001)');
      const result = await tx.run(client, () => fn(...args));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  },
};

// Runs a route handler in one transaction and answers only after it has been saved.
const atomic = (handler) => async (req, res) => {
  let status = 200;
  let body;
  const later = { status(c) { status = c; return later; }, json(b) { body = b; return later; } };
  await (await db.transaction(async () => handler(req, later))());
  res.status(status).json(body);
};

const createSchema = db.transaction(async () => query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')));

async function newAccountNumber() {
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_number = ?');
  for (;;) {
    let n = '';
    for (let i = 0; i < 10; i++) n += Math.floor(Math.random() * 10);
    if (!(await exists.get(n))) return n;
  }
}

// Normal users get an account. Admins don't hold money.
// Pass either `password` (hashed here) or an already-made `passwordHash`.
const createUser = db.transaction(
  async ({ name, email, password, passwordHash, role, age = null, phone = null, country = null, address = null, situation = null, eggPhoto = null, eggNumber = null, glassPhoto = null, glassNumber = null }) => {
    const hash = passwordHash || bcrypt.hashSync(password, 10);
    const info = (await db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, age, phone, country, address, situation, egg_photo, egg_number, glass_photo, glass_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .get(name, email, hash, role, age, phone, country, address, situation, eggPhoto, eggNumber, glassPhoto, glassNumber));
    const id = info.id;
    if (role === 'user') {
      // All four egg/glass details given = Tier 2 (no limit). Otherwise Tier 1.
      const tier = eggPhoto && eggNumber && glassPhoto && glassNumber ? 2 : 1;
      await db.prepare('INSERT INTO accounts (user_id, account_number, tier) VALUES (?, ?, ?)').run(id, (await newAccountNumber()), tier);
    }
    return { id, name, email, role, age, phone, country, address, situation };
  }
);

// Creates the tables, clears old codes, and on first run creates the admin account.
const init = db.transaction(async () => {
  await createSchema();
  const old = Date.now() - 24 * 60 * 60 * 1000;
  await db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(old);
  await db.prepare('DELETE FROM pending_registrations WHERE expires_at < ?').run(old);
  if (!(await db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get())) {
    const email = (process.env.ADMIN_EMAIL || 'admin@nuvpay.example').toLowerCase();
    const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
    await createUser({ name: 'Nuvpay Admin', email, password, role: 'admin' });
    console.log(`Admin account created: ${email}`);
    if (!process.env.ADMIN_PASSWORD) {
      console.log('Using the default admin password "ChangeMe123!". Set ADMIN_PASSWORD in .env before going online.');
    }
  }
});

module.exports = { db, pool, createUser, createSchema, atomic, init };
