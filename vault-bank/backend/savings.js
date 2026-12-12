// Savings plans: a customer locks part of their balance for a fixed time and gets it back
// with interest when the time is up. Withdrawals stay with customer care; this is a way to
// grow test money. The interest is made up for the prototype.
require('./config');
const { db } = require('./db');

// How long one "day" lasts, in seconds. Leave it at 86400 for real days.
// Set SAVINGS_DAY_SECONDS=60 while testing so a week is 7 minutes.
const DAY_MS = Number(process.env.SAVINGS_DAY_SECONDS || 86400) * 1000;

// rateBps = the total return for the whole term, in basis points (100 = 1%).
const PLANS = [
  { id: 'w1', name: '1 Week', days: 7, rateBps: 50 },
  { id: 'w2', name: '2 Weeks', days: 14, rateBps: 120 },
  { id: 'm3', name: '3 Months', days: 90, rateBps: 600 },
  { id: 'm6', name: '6 Months', days: 180, rateBps: 1400 },
];
const MIN_CENTS = 1000; // $10

db.exec(`
  CREATE TABLE IF NOT EXISTS savings (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    plan_id    TEXT NOT NULL,
    plan_name  TEXT NOT NULL,
    principal  INTEGER NOT NULL CHECK (principal > 0),
    rate_bps   INTEGER NOT NULL,
    interest   INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    matures_at INTEGER NOT NULL,
    status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paid')),
    paid_at    INTEGER
  );
  CREATE TRIGGER IF NOT EXISTS savings_no_delete BEFORE DELETE ON savings
    BEGIN SELECT RAISE(ABORT, 'savings is append-only'); END;
`);

const interestFor = (principal, rateBps) => Math.floor((principal * rateBps) / 10000);

// Pay out every plan whose time is up. Safe to call as often as we like.
const settleDue = db.transaction((accountId) => {
  const now = Date.now();
  const due = accountId
    ? db.prepare("SELECT * FROM savings WHERE status = 'active' AND matures_at <= ? AND account_id = ?").all(now, accountId)
    : db.prepare("SELECT * FROM savings WHERE status = 'active' AND matures_at <= ?").all(now);
  for (const s of due) {
    db.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?').run(s.principal + s.interest, s.account_id);
    db.prepare("UPDATE savings SET status = 'paid', paid_at = ? WHERE id = ?").run(now, s.id);
  }
  return due.length;
});

const lockedFor = (accountId) =>
  db.prepare("SELECT COALESCE(SUM(principal), 0) AS n FROM savings WHERE status = 'active' AND account_id = ?").get(accountId).n;

// Savings events shaped like transactions so they show up in the history.
const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' '); // same format SQLite uses

function historyFor(accountId) {
  const rows = db.prepare('SELECT * FROM savings WHERE account_id = ? ORDER BY id DESC LIMIT 100').all(accountId);
  const out = [];
  for (const s of rows) {
    out.push({ id: `sl${s.id}`, amount: s.principal, type: 'savings_lock', note: s.plan_name, created_at: stamp(s.started_at) });
    if (s.status === 'paid') {
      out.push({ id: `sp${s.id}`, amount: s.principal + s.interest, type: 'savings_payout', note: `${s.plan_name} (+interest)`, created_at: stamp(s.paid_at) });
    }
  }
  return out;
}

setInterval(() => { try { settleDue(); } catch (e) { console.error('Savings payout failed:', e.message); } }, 30 * 1000).unref();

module.exports = { PLANS, MIN_CENTS, DAY_MS, interestFor, settleDue, lockedFor, historyFor };
