// Savings plans: a customer locks part of their balance for a fixed time and gets it back
// with interest when the time is up. Withdrawals stay with customer care; this is a way to
// grow test money. The interest is made up for the prototype.
require('./config');
const { db, pool, ready } = require('./db');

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

async function initSavingsTable() {
  await ready;
  await db.query(`
    CREATE TABLE IF NOT EXISTS savings (
      id         SERIAL PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      plan_id    TEXT NOT NULL,
      plan_name  TEXT NOT NULL,
      principal  BIGINT NOT NULL CHECK (principal > 0),
      rate_bps   INTEGER NOT NULL,
      interest   BIGINT NOT NULL,
      started_at BIGINT NOT NULL,
      matures_at BIGINT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paid')),
      paid_at    BIGINT
    );

    CREATE OR REPLACE FUNCTION prevent_savings_delete()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'savings is append-only';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS savings_no_delete ON savings;
    CREATE TRIGGER savings_no_delete
      BEFORE DELETE ON savings
      FOR EACH ROW EXECUTE FUNCTION prevent_savings_delete();
  `);
}

const savingsReady = initSavingsTable();

const interestFor = (principal, rateBps) => Math.floor((Number(principal) * Number(rateBps)) / 10000);

// Pay out every plan whose time is up. Safe to call as often as we like.
async function settleDue(accountId) {
  await savingsReady;
  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: due } = accountId
      ? await client.query(
          "SELECT * FROM savings WHERE status = 'active' AND matures_at <= $1 AND account_id = $2 FOR UPDATE",
          [now, accountId]
        )
      : await client.query(
          "SELECT * FROM savings WHERE status = 'active' AND matures_at <= $1 FOR UPDATE",
          [now]
        );

    for (const s of due) {
      const payout = Number(s.principal) + Number(s.interest);
      await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [payout, s.account_id]);
      await client.query("UPDATE savings SET status = 'paid', paid_at = $1 WHERE id = $2", [now, s.id]);
    }

    await client.query('COMMIT');
    return due.length;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function lockedFor(accountId) {
  await savingsReady;
  const { rows } = await db.query(
    "SELECT COALESCE(SUM(principal), 0) AS n FROM savings WHERE status = 'active' AND account_id = $1",
    [accountId]
  );
  return Number(rows[0]?.n || 0);
}

// Savings events shaped like transactions so they show up in the history.
const stamp = (ms) => new Date(Number(ms)).toISOString().slice(0, 19).replace('T', ' '); // same format SQLite uses

async function historyFor(accountId) {
  await savingsReady;
  const { rows } = await db.query(
    'SELECT * FROM savings WHERE account_id = $1 ORDER BY id DESC LIMIT 100',
    [accountId]
  );
  const out = [];
  for (const s of rows) {
    out.push({
      id: `sl${s.id}`,
      amount: Number(s.principal),
      type: 'savings_lock',
      note: s.plan_name,
      created_at: stamp(s.started_at),
    });
    if (s.status === 'paid') {
      out.push({
        id: `sp${s.id}`,
        amount: Number(s.principal) + Number(s.interest),
        type: 'savings_payout',
        note: `${s.plan_name} (+interest)`,
        created_at: stamp(s.paid_at),
      });
    }
  }
  return out;
}

setInterval(() => {
  settleDue().catch((e) => console.error('Savings payout failed:', e.message));
}, 30 * 1000).unref();

module.exports = { PLANS, MIN_CENTS, DAY_MS, interestFor, settleDue, lockedFor, historyFor, savingsReady };