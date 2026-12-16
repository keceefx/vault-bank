// Withdrawal screen settings, controlled by the admin:
//  - enabled: when ON, customers who tap Withdraw see the four boxes below.
//             when OFF, they see the customer care contact instead (the old behaviour).
//  - count:   how many boxes customers see (1 to 4). Shows box 1 first, then 2, 3, 4.
//  - box1..box4: free text the admin writes. Shown to customers in this order.
const { db, pool, ready } = require('./db');

const KEYS = ['withdraw_enabled', 'withdraw_count', 'withdraw_box1', 'withdraw_box2', 'withdraw_box3', 'withdraw_box4'];
const MAX_LEN = 1000;

// Anything that is not 1, 2, 3 or 4 falls back to 4 (the original behaviour).
const clampCount = (n) => (Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= 4 ? Number(n) : 4);

async function getWithdrawal() {
  await ready;
  const { rows } = await db.query('SELECT key, value FROM settings WHERE key = ANY($1)', [KEYS]);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: m.withdraw_enabled === '1', // off until the admin turns it on
    count: clampCount(m.withdraw_count), // how many boxes customers see
    boxes: [1, 2, 3, 4].map((n) => m[`withdraw_box${n}`] || ''),
  };
}

async function setWithdrawal({ enabled, count, boxes }) {
  await ready;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const upsertSql = `
      INSERT INTO settings (key, value) VALUES ($1, $2)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
    await client.query(upsertSql, ['withdraw_enabled', enabled ? '1' : '0']);
    await client.query(upsertSql, ['withdraw_count', String(clampCount(count))]);
    for (let i = 0; i < boxes.length; i++) {
      await client.query(upsertSql, [`withdraw_box${i + 1}`, boxes[i]]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { getWithdrawal, setWithdrawal, MAX_LEN };