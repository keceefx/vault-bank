const express = require('express');
const { db } = require('../db');
const auth = require('../middleware/auth');
const { toCents, AMOUNT_ERROR } = require('../money');
const { SUPPORT, INVITE_CODE } = require('../config');

const router = express.Router();

const getAccount = (userId) => db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(userId);
const publicAccount = (a) => ({ account_number: a.account_number, balance: a.balance, currency: a.currency });

// Public: where to reach customer care.
router.get('/support', (req, res) => res.json(SUPPORT));

// Public: does sign-up need an invite code? (The code itself is never sent.)
router.get('/config', (req, res) => res.json({ inviteRequired: Boolean(INVITE_CODE) }));

router.get('/me', auth, (req, res) => {
  const account = getAccount(req.user.id);
  res.json({ user: req.user, account: account ? publicAccount(account) : null });
});

router.get('/balance', auth, (req, res) => {
  const account = getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  res.json(publicAccount(account));
});

// Money in only. The amount must be above zero, so a deposit can never act as a withdrawal.
router.post('/deposit', auth, (req, res) => {
  const account = getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });

  const cents = toCents(req.body.amount);
  if (cents === null) return res.status(400).json({ error: AMOUNT_ERROR });

  db.transaction(() => {
    db.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?').run(cents, account.id);
    db.prepare("INSERT INTO transactions (account_id, amount, type, note) VALUES (?, ?, 'deposit', 'Deposit')")
      .run(account.id, cents);
  })();

  res.json(publicAccount(getAccount(req.user.id)));
});

router.get('/transactions', auth, (req, res) => {
  const account = getAccount(req.user.id);
  if (!account) return res.json({ transactions: [] });
  const transactions = db
    .prepare('SELECT id, amount, type, note, created_at FROM transactions WHERE account_id = ? ORDER BY id DESC LIMIT 100')
    .all(account.id);
  res.json({ transactions });
});

// Users cannot withdraw. They are sent to customer care, who ask an admin to handle it.
router.post('/withdraw', auth, (req, res) => {
  res.status(403).json({
    error: 'Withdrawals are handled by customer care. Please contact customer support.',
    support: SUPPORT,
  });
});

module.exports = router;
