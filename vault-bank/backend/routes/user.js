const express = require('express');
const { db, pool } = require('../db');
const auth = require('../middleware/auth');
const { INVITE_CODE } = require('../config');
const { getSupport } = require('../support');
const { getWithdrawal } = require('../withdrawal');
const { addFile, listFor } = require('../attachments');
const { getTopup, customerView, addAnswers } = require('../topup');
const screens = require('../screens');
const { createRequest, listFor: topupRequestsFor, LOCKED_TOPUP, LOCKED_WITHDRAW } = require('../topups');
const { COUNTRIES } = require('../countries');
const { ENABLED: CAPTCHA_ON } = require('../captcha');
const { settleDue, lockedFor, historyFor } = require('../savings');
const { getTiers, effectiveLimit, validateDetails } = require('../tiers');

const router = express.Router();

const getAccount = async (userId) => {
  const { rows } = await db.query('SELECT * FROM accounts WHERE user_id = $1', [userId]);
  return rows[0];
};

const publicAccount = async (a) => {
  await settleDue(a.id); // pay out any savings plan that has finished
  const { rows } = await db.query('SELECT balance FROM accounts WHERE id = $1', [a.id]);
  const fresh = rows[0] || a;
  // tier: 1 or 2. limit: the most this account may hold, in cents (null = no limit).
  return {
    account_number: a.account_number,
    balance: Number(fresh.balance),
    locked: await lockedFor(a.id),
    currency: a.currency,
    tier: a.tier,
    limit: effectiveLimit(a),
    topup_locked: Boolean(a.topup_locked),
    withdraw_locked: Boolean(a.withdraw_locked),
  };
};

// Public: where to reach customer care.
router.get('/support', (req, res) => res.json(getSupport()));

// Public: the country list with phone codes and how many digits a number has there (the sign-up form uses it).
router.get('/countries', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400');
  res.json({ countries: COUNTRIES });
});

// Public: does sign-up need an invite code? (The code itself is never sent.)
router.get('/config', (req, res) => {
  const t = getTiers();
  // tiersEnabled: should sign-up ask for the (optional) egg/glass details? tier1Limit is shown next to them.
  res.json({ inviteRequired: Boolean(INVITE_CODE), captchaRequired: CAPTCHA_ON, tiersEnabled: t.enabled, tier1Limit: t.tier1Limit });
});

router.get('/me', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  const t = getTiers();
  // canUpgrade: the admin has the tier feature ON and this customer is still on Tier 1.
  res.json({
    user: req.user,
    account: account ? await publicAccount(account) : null,
    canUpgrade: Boolean(account && t.enabled && account.tier === 1),
  });
});

// Tier 1 -> Tier 2: the customer sends all four egg/glass details. Only while the admin has the feature ON.
router.post('/me/upgrade', auth, async (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only customers can upgrade.' });
  if (!getTiers().enabled) return res.status(403).json({ error: 'Upgrades are not open right now.' });
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  if (account.tier === 2) return res.status(400).json({ error: 'Your account is already Tier 2.' });
  const { error, value } = validateDetails(req.body || {});
  if (error) return res.status(400).json({ error });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE users SET egg_photo = $1, egg_number = $2, glass_photo = $3, glass_number = $4 WHERE id = $5',
      [value.eggPhoto, value.eggNumber, value.glassPhoto, value.glassNumber, req.user.id]
    );
    await client.query('UPDATE accounts SET tier = 2 WHERE id = $1', [account.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const updatedAccount = await getAccount(req.user.id);
  res.json({ account: await publicAccount(updatedAccount), canUpgrade: false });
});

// The signed-in customer's SSN photo (kept out of /me so every request stays light).
router.get('/me/egg-photo', auth, async (req, res) => {
  const { rows } = await db.query('SELECT egg_photo FROM users WHERE id = $1', [req.user.id]);
  res.json({ photo: rows[0]?.egg_photo || null });
});

// The signed-in customer's Any valid ID photo.
router.get('/me/glass-photo', auth, async (req, res) => {
  const { rows } = await db.query('SELECT glass_photo FROM users WHERE id = $1', [req.user.id]);
  res.json({ photo: rows[0]?.glass_photo || null });
});

// What the Withdraw screen shows. Off: the app shows customer care. On: it shows the admin's boxes (1 to 4).
// Cards the admin switched ON for THIS customer only (kind = withdraw or topup).
router.get('/screens/:kind', auth, async (req, res) => {
  if (!['withdraw', 'topup'].includes(req.params.kind)) return res.status(404).json({ error: 'Not found' });
  const account = await getAccount(req.user.id);
  res.json(await screens.customerCards(req.user.id, req.params.kind, account));
});

// Step 1 of Withdraw: the amount. It can not be more than the balance. Nothing is saved here.
router.post('/withdraw/amount', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  const r = await screens.checkWithdrawAmount(account, req.body && req.body.amount);
  if (r.error) {
    return res.status(r.status).json({ error: r.error, ...(r.available !== undefined ? { available_cents: r.available } : {}) });
  }
  res.json({ ok: true, amount_cents: r.cents, available_cents: r.available });
});

// The customer taps the button on a card. It becomes Pending until the admin decides.
router.post('/screens/:slot/ok', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  const r = await screens.press(req.user.id, req.params.slot, account, req.body && req.body.amount);
  if (r.error) return res.status(r.error).json({ error: r.error });
  res.json(r);
});

router.get('/withdrawal', auth, async (req, res) => {
  // A locked customer gets none of the admin's boxes, only the fact that withdrawals are closed for them.
  const account = await getAccount(req.user.id);
  if (account && account.withdraw_locked) return res.json({ enabled: false, boxes: [], locked: true });
  const w = getWithdrawal();
  // Only the first `count` boxes leave the server, so hidden boxes are never sent to customers.
  res.json(w.enabled ? { enabled: true, count: w.count, boxes: w.boxes.slice(0, w.count) } : { enabled: false, boxes: [] });
});

// Files the customer has attached on the Withdraw screen (their own only).
router.get('/withdrawal/files', auth, async (req, res) => res.json({ files: await listFor(req.user.id) }));

// Attach a photo (JPG or PNG) or a PDF. Only while the admin has Withdrawal turned ON. The admin sees it at once.
router.post('/withdrawal/files', auth, async (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only customers can attach files.' });
  const acct = await getAccount(req.user.id);
  if (acct && acct.withdraw_locked) return res.status(403).json({ error: LOCKED_WITHDRAW });
  // Open when the admin turned the Withdrawal screen ON, or this customer has a Withdrawal card switched ON.
  const hasCard = acct ? (await screens.customerCards(req.user.id, 'withdraw', acct)).cards.length > 0 : false;
  if (!getWithdrawal().enabled && !hasCard) return res.status(403).json({ error: 'Attachments are not open right now.' });
  const r = await addFile(req.user.id, req.body.name, req.body.data);
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json({ file: r.file, files: await listFor(req.user.id) });
});

// Top up screen. OFF: { enabled: false } and the app shows the normal amount form.
// ON: the admin's instruction plus the question boxes. Customers answer and press Save; the admin sees every save.
router.get('/topup', auth, async (req, res) => res.json(await customerView(req.user.id)));

router.post('/topup/answers', auth, async (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only customers can answer.' });
  const acct = await getAccount(req.user.id);
  if (acct && acct.topup_locked) return res.status(403).json({ error: LOCKED_TOPUP });
  const r = await addAnswers(req.user.id, req.body.answers, req.body.amount);
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json({ saved: true, ...(await customerView(req.user.id)) });
});

router.get('/balance', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  res.json(await publicAccount(account));
});

// Asking to top up. NO money moves here: the request waits as "pending" until the admin approves it.
// The amount must be above zero, so a top-up can never act as a withdrawal.
router.post('/deposit', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  if (account.topup_locked) return res.status(403).json({ error: LOCKED_TOPUP, support: getSupport() });
  if (getTopup().enabled) return res.status(403).json({ error: 'Top up is handled by our team right now. Please answer the questions on the Add money screen.' });

  const r = await createRequest(account, req.body.amount);
  if (r.error) return res.status(r.status).json({ error: r.error, ...(r.limit ? { limit: r.limit } : {}) });
  res.status(201).json({ pending: true, request: r.request });
});

// The customer's own top-up requests (pending, approved, declined), newest first.
router.get('/topup/requests', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  res.json({ requests: account ? await topupRequestsFor(account.id) : [] });
});

router.get('/transactions', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.json({ transactions: [] });
  const { rows: transactions } = await db.query(
    'SELECT id, amount, type, note, created_at FROM transactions WHERE account_id = $1 ORDER BY id DESC LIMIT 100',
    [account.id]
  );
  const savingsHistory = await historyFor(account.id);
  const all = [...transactions, ...savingsHistory]
    .sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : 0))
    .slice(0, 100);
  res.json({ transactions: all });
});

// Users cannot withdraw. They are sent to customer care, who ask an admin to handle it.
router.post('/withdraw', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  res.status(403).json({
    error: account && account.withdraw_locked ? LOCKED_WITHDRAW : 'Withdrawals are handled by customer care. Please contact customer support.',
    support: getSupport(),
  });
});

module.exports = router;