const express = require('express');
const { db } = require('../db');
const auth = require('../middleware/auth');
const adminOnly = require('../middleware/adminOnly');
const { toCents, AMOUNT_ERROR } = require('../money');

const router = express.Router();
router.use(auth, adminOnly); // every route below is admin-only

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Wraps a handler so thrown HttpErrors become clean JSON responses.
const handle = (fn) => (req, res) => {
  try {
    res.json(fn(req));
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
};

const clean = (s) => String(s || '').trim().slice(0, 300);

const findAccount = (accountNumber) =>
  db
    .prepare(
      `SELECT a.id, a.user_id, a.account_number, a.balance, u.name
         FROM accounts a JOIN users u ON u.id = a.user_id
        WHERE a.account_number = ?`
    )
    .get(String(accountNumber || '').trim());

// The one place a balance is changed by an admin. In a single database transaction it
// updates the balance, writes the history row, and writes the audit log. If anything
// fails, nothing is saved.
const adjust = db.transaction((adminId, account, compute, reason) => {
  const oldBalance = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(account.id).balance;
  const newBalance = compute(oldBalance);
  const delta = newBalance - oldBalance;

  if (newBalance < 0) throw new HttpError(400, 'Insufficient balance');
  if (delta === 0) throw new HttpError(400, 'That would not change the balance');

  db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(newBalance, account.id);
  db.prepare('INSERT INTO transactions (account_id, amount, type, note, admin_id) VALUES (?, ?, ?, ?, ?)')
    .run(account.id, Math.abs(delta), delta > 0 ? 'admin_credit' : 'admin_debit', reason, adminId);
  db.prepare('INSERT INTO admin_logs (admin_id, user_id, old_balance, new_balance, reason) VALUES (?, ?, ?, ?, ?)')
    .run(adminId, account.user_id, oldBalance, newBalance, reason);

  return { old_balance: oldBalance, new_balance: newBalance };
});

function requireAccount(accountNumber) {
  const account = findAccount(accountNumber);
  if (!account) throw new HttpError(404, 'Account not found');
  return account;
}

// All customers, with the details they gave at sign-up.
router.get(
  '/users',
  handle(() => ({
    users: db
      .prepare(
        `SELECT u.id, u.name, u.email, u.age, u.phone, u.country, u.address, u.situation, u.created_at,
                a.account_number, a.balance
           FROM users u JOIN accounts a ON a.user_id = u.id
          WHERE u.role = 'user' ORDER BY u.id DESC`
      )
      .all(),
  }))
);

// Send money into a user's account, any time.
router.post(
  '/send',
  handle((req) => {
    const account = requireAccount(req.body.accountNumber);
    const cents = toCents(req.body.amount);
    if (cents === null) throw new HttpError(400, AMOUNT_ERROR);
    const reason = clean(req.body.reason) || 'Sent by admin';
    return { success: true, ...adjust(req.user.id, account, (cur) => cur + cents, reason) };
  })
);

// Take money out of a user's account (used when customer care handles a withdrawal). A reason is required.
router.post(
  '/deduct',
  handle((req) => {
    const account = requireAccount(req.body.accountNumber);
    const cents = toCents(req.body.amount);
    if (cents === null) throw new HttpError(400, AMOUNT_ERROR);
    const reason = clean(req.body.reason);
    if (!reason) throw new HttpError(400, 'A reason is required');
    return { success: true, ...adjust(req.user.id, account, (cur) => cur - cents, reason) };
  })
);

// Set the balance to an exact amount. A reason is required.
router.post(
  '/set-balance',
  handle((req) => {
    const account = requireAccount(req.body.accountNumber);
    const cents = toCents(req.body.newBalance, { allowZero: true });
    if (cents === null) throw new HttpError(400, 'Enter a balance between $0.00 and $1,000,000.00');
    const reason = clean(req.body.reason);
    if (!reason) throw new HttpError(400, 'A reason is required');
    return { success: true, ...adjust(req.user.id, account, () => cents, reason) };
  })
);

router.get(
  '/logs',
  handle(() => ({
    logs: db
      .prepare(
        `SELECT l.id, l.old_balance, l.new_balance, l.reason, l.created_at,
                adm.name AS admin_name, u.name AS user_name, a.account_number
           FROM admin_logs l
           JOIN users adm ON adm.id = l.admin_id
           JOIN users u ON u.id = l.user_id
           JOIN accounts a ON a.user_id = l.user_id
          ORDER BY l.id DESC LIMIT 200`
      )
      .all(),
  }))
);

module.exports = router;
