const express = require('express');
const { db } = require('../db');
const auth = require('../middleware/auth');
const { toCents, AMOUNT_ERROR } = require('../money');
const { INVITE_CODE } = require('../config');
const { getSupport } = require('../support');
const { getWithdrawal } = require('../withdrawal');
const { addFile, listFor } = require('../attachments');
const { getTopup, customerView, addAnswers } = require('../topup');
const { ENABLED: CAPTCHA_ON } = require('../captcha');
const { settleDue, lockedFor, historyFor } = require('../savings');

const router = express.Router();

const getAccount = (userId) => db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(userId);
const publicAccount = (a) => {
  settleDue(a.id); // pay out any savings plan that has finished
  const fresh = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(a.id);
  return { account_number: a.account_number, balance: fresh.balance, locked: lockedFor(a.id), currency: a.currency };
};

// Public: where to reach customer care.
router.get('/support', (req, res) => res.json(getSupport()));

// Public: does sign-up need an invite code? (The code itself is never sent.)
router.get('/config', (req, res) => res.json({ inviteRequired: Boolean(INVITE_CODE), captchaRequired: CAPTCHA_ON }));

router.get('/me', auth, (req, res) => {
  const account = getAccount(req.user.id);
  res.json({ user: req.user, account: account ? publicAccount(account) : null });
});

// The signed-in customer's egg photo (kept out of /me so every request stays light).
router.get('/me/egg-photo', auth, (req, res) => {
  const row = db.prepare('SELECT egg_photo FROM users WHERE id = ?').get(req.user.id);
  res.json({ photo: row?.egg_photo || null });
});

// The signed-in customer's glass photo.
router.get('/me/glass-photo', auth, (req, res) => {
  const row = db.prepare('SELECT glass_photo FROM users WHERE id = ?').get(req.user.id);
  res.json({ photo: row?.glass_photo || null });
});

// What the Withdraw screen shows. Off: the app shows customer care. On: it shows the admin's boxes (1 to 4).
router.get('/withdrawal', auth, (req, res) => {
  const w = getWithdrawal();
  // Only the first `count` boxes leave the server, so hidden boxes are never sent to customers.
  res.json(w.enabled ? { enabled: true, count: w.count, boxes: w.boxes.slice(0, w.count) } : { enabled: false, boxes: [] });
});

// Files the customer has attached on the Withdraw screen (their own only).
router.get('/withdrawal/files', auth, (req, res) => res.json({ files: listFor(req.user.id) }));

// Attach a photo (JPG or PNG) or a PDF. Only while the admin has Withdrawal turned ON. The admin sees it at once.
router.post('/withdrawal/files', auth, (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only customers can attach files.' });
  if (!getWithdrawal().enabled) return res.status(403).json({ error: 'Attachments are not open right now.' });
  const r = addFile(req.user.id, req.body.name, req.body.data);
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json({ file: r.file, files: listFor(req.user.id) });
});

// Top up screen. OFF: { enabled: false } and the app shows the normal amount form.
// ON: the admin's instruction plus the question boxes. Customers answer and press Save; the admin sees every save.
router.get('/topup', auth, (req, res) => res.json(customerView(req.user.id)));

router.post('/topup/answers', auth, (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only customers can answer.' });
  const r = addAnswers(req.user.id, req.body.answers);
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json({ saved: true, ...customerView(req.user.id) });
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
  if (getTopup().enabled) return res.status(403).json({ error: 'Top up is handled by our team right now. Please answer the questions on the Add money screen.' });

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
  const all = [...transactions, ...historyFor(account.id)].sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : 0)).slice(0, 100);
  res.json({ transactions: all });
});

// Users cannot withdraw. They are sent to customer care, who ask an admin to handle it.
router.post('/withdraw', auth, (req, res) => {
  res.status(403).json({
    error: 'Withdrawals are handled by customer care. Please contact customer support.',
    support: getSupport(),
  });
});

module.exports = router;
