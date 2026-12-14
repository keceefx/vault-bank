// Withdrawal screen settings, controlled by the admin:
//  - enabled: when ON, customers who tap Withdraw see the four boxes below.
//             when OFF, they see the customer care contact instead (the old behaviour).
//  - count:   how many boxes customers see (1 to 4). Shows box 1 first, then 2, 3, 4.
//  - box1..box4: free text the admin writes. Shown to customers in this order.
const { db } = require('./db');

const KEYS = ['withdraw_enabled', 'withdraw_count', 'withdraw_box1', 'withdraw_box2', 'withdraw_box3', 'withdraw_box4'];
const MAX_LEN = 1000;

// Anything that is not 1, 2, 3 or 4 falls back to 4 (the original behaviour).
const clampCount = (n) => (Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= 4 ? Number(n) : 4);

function getWithdrawal() {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => '?').join(',')})`).all(...KEYS);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: m.withdraw_enabled === '1', // off until the admin turns it on
    count: clampCount(m.withdraw_count), // how many boxes customers see
    boxes: [1, 2, 3, 4].map((n) => m[`withdraw_box${n}`] || ''),
  };
}

function setWithdrawal({ enabled, count, boxes }) {
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    put.run('withdraw_enabled', enabled ? '1' : '0');
    put.run('withdraw_count', String(clampCount(count)));
    boxes.forEach((text, i) => put.run(`withdraw_box${i + 1}`, text));
  })();
}

module.exports = { getWithdrawal, setWithdrawal, MAX_LEN };
