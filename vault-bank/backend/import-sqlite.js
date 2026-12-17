// Copies an existing nuvpay.db (SQLite) into an EMPTY Postgres database. All or nothing.
// Usage: npm run import-sqlite -- path/to/nuvpay.db
const path = require('path');
const Database = require('better-sqlite3');
const { db, pool, createSchema } = require('./db');

const TABLES = ['users', 'pending_registrations', 'password_resets', 'accounts', 'transactions', 'settings', 'admin_logs',
  'topup_requests', 'savings', 'topup_answers', 'customer_screens', 'screen_requests', 'withdrawal_files']; // parents first

const run = db.transaction(async (file) => {
  const old = new Database(file, { readonly: true, fileMustExist: true });
  await createSchema();
  if (await db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw new Error('The Postgres database already has users. Import into an empty one.');
  const exists = old.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  for (const table of TABLES) {
    if (!exists.get(table)) continue;
    const rows = old.prepare(`SELECT * FROM ${table}`).all();
    for (const row of rows) {
      const cols = Object.keys(row);
      await db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row));
    }
    if (rows.length && 'id' in rows[0]) {
      await db.prepare(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT MAX(id) FROM ${table}))`).get();
    }
    console.log(`${table}: ${rows.length} rows`);
  }
  old.close();
});

run(process.argv[2] || path.join(__dirname, 'nuvpay.db'))
  .then(() => console.log('Import finished.'))
  .catch((e) => { console.error('Import failed, nothing was saved:', e.message); process.exitCode = 1; })
  .finally(() => pool.end());
