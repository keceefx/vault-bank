const express = require('express');
const { db } = require('../db');
const auth = require('../middleware/auth');
const adminOnly = require('../middleware/adminOnly');
const { toCents, AMOUNT_ERROR } = require('../money');
const { getSupport, setSupport } = require('../support');
const { getWithdrawal, setWithdrawal, MAX_LEN } = require('../withdrawal');
const { listAll, getOne } = require('../attachments');
const { getTopup, setTopup, listAnswers } = require('../topup');
const topups = require('../topups');
const screens = require('../screens');
const { getTiers, setTiers, effectiveLimit, overLimitMessage, holdings, setCustomerLimit } = require('../tiers');
const bcrypt = require('bcryptjs');
const { sign } = require('../tokens');
const { tooMany, record } = require('../limiter');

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
      `SELECT a.id, a.user_id, a.account_number, a.balance, a.tier, a.limit_cents, u.name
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
  // Adding money can never push a customer past their limit. (Taking money out is always allowed.)
  if (delta > 0) {
    const over = overLimitMessage(account, holdings(account) + delta, { who: `${account.name}'s` });
    if (over) throw new HttpError(400, `${over.text} Raise their limit first, or send a smaller amount.`);
  }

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
router.get('/support', handle(() => getSupport()));

// Change the customer care contact shown to customers.
router.put('/support', handle((req) => {
  const email = String(req.body.email ?? '').trim();
  const phone = String(req.body.phone ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) throw new HttpError(400, 'Enter a valid email address.');
  if (phone && !/^[+\d][\d\s().-]{5,24}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number, for example +234 800 000 0000.');
  setSupport({ email, phone });
  return getSupport();
}));

// What customers see when they tap Withdraw: the on/off switch, how many boxes (1 to 4), and the text.
router.get('/withdrawal', handle(() => getWithdrawal()));

router.put('/withdrawal', handle((req) => {
  const { enabled, boxes } = req.body || {};
  if (typeof enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false.');
  // How many boxes customers see. Left out = keep the current number.
  const count = req.body.count === undefined ? getWithdrawal().count : req.body.count;
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new HttpError(400, 'Choose 1, 2, 3 or 4 boxes.');
  if (!Array.isArray(boxes) || boxes.length !== 4 || boxes.some((b) => typeof b !== 'string')) {
    throw new HttpError(400, 'Send exactly four text boxes.');
  }
  if (boxes.some((b) => b.length > MAX_LEN)) throw new HttpError(400, `Each box can hold up to ${MAX_LEN} characters.`);
  setWithdrawal({ enabled, count, boxes: boxes.map((b) => b.trim()) });
  return getWithdrawal();
}));

// Everything customers attached on the Withdraw screen (without the file contents, so the list stays light).
router.get('/withdrawal-files', handle(() => ({ files: listAll() })));

// One attached file, with its contents, to view or download.
router.get('/withdrawal-files/:id', handle((req) => {
  const f = getOne(req.params.id);
  if (!f) throw new HttpError(404, 'File not found');
  return f;
}));

// The admin changes their own login email and/or password. The current password is always required,
// so a stolen or left-open session cannot take over the account.
// A new password also logs the admin out everywhere else; this session gets a fresh token.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GUESS_WINDOW = 15 * 60 * 1000;

router.put('/credentials', handle((req) => {
  const key = `adminpw:${req.user.id}`;
  if (tooMany(key, 5, GUESS_WINDOW)) throw new HttpError(429, 'Too many wrong passwords. Try again in a few minutes.');

  const { currentPassword, email, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword) throw new HttpError(400, 'Enter your current password.');

  const me = db.prepare('SELECT id, email, password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(currentPassword, me.password_hash)) {
    record(key, GUESS_WINDOW);
    // 400, not 401: a wrong password here must not look like an expired login.
    throw new HttpError(400, 'Your current password is wrong.');
  }

  let nextEmail = me.email;
  if (email !== undefined && email !== null && email !== '') {
    if (typeof email !== 'string') throw new HttpError(400, 'Enter a valid email address.');
    nextEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(nextEmail) || nextEmail.length > 120) throw new HttpError(400, 'Enter a valid email address.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(nextEmail, me.id)) {
      throw new HttpError(409, 'That email is already used by another account.');
    }
  }
  const emailChanged = nextEmail !== me.email;

  let passwordChanged = false;
  if (newPassword !== undefined && newPassword !== null && newPassword !== '') {
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72) {
      throw new HttpError(400, 'New password must be 8 to 72 characters.');
    }
    if (newPassword === currentPassword) throw new HttpError(400, 'Choose a password different from the current one.');
    passwordChanged = true;
  }
  if (!emailChanged && !passwordChanged) throw new HttpError(400, 'Nothing to change. Enter a new email or a new password.');

  db.transaction(() => {
    if (emailChanged) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(nextEmail, me.id);
    if (passwordChanged) {
      db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?')
        .run(bcrypt.hashSync(newPassword, 10), me.id);
    }
  })();

  const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(me.id);
  return { success: true, emailChanged, passwordChanged, user, token: sign(me.id) };
}));

// Top up screen settings: ON/OFF, the instruction and the three questions.
router.get('/topup', handle(() => getTopup()));
router.put('/topup', handle((req) => {
  const r = setTopup(req.body || {});
  if (r.error) throw new HttpError(400, r.error);
  return r;
}));
// Everything customers answered, newest first, with the questions as they were asked.
router.get('/topup-answers', handle(() => ({ answers: listAnswers() })));

// Tier settings: should customers be asked for the egg/glass details (ON/OFF), and the Tier 1 limit.
router.get('/tiers', handle(() => {
  const t = getTiers();
  return { enabled: t.enabled, tier1Limit: t.tier1Limit };
}));
router.put('/tiers', handle((req) => {
  const r = setTiers(req.body || {});
  if (r.error) throw new HttpError(400, r.error);
  return r;
}));

// ---- Top-up requests: customers ask, the admin approves or declines ----
// ?status=pending returns only the waiting ones. `pending` is always the number waiting.
router.get('/topup-requests', handle((req) => ({
  requests: topups.listAdmin(req.query && req.query.status === 'pending' ? 'pending' : 'all'),
  pending: topups.pendingCount() + screens.pendingCount(),
})));

// Approve: optional `amount` (change it before approving) and `note` (a detail the customer sees).
router.post('/topup-requests/:id/approve', handle((req) => {
  const r = topups.approve(req.user.id, req.params.id, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));

router.post('/topup-requests/:id/decline', handle((req) => {
  const r = topups.decline(req.user.id, req.params.id, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));

// ---- per-customer cards (Withdraw 1, Withdraw 2, Top-up 1, Top-up 2) ----
const customerId = (req) => {
  const id = Number(req.params.id);
  const u = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(id);
  if (!u) throw new HttpError(404, 'Customer not found');
  return id;
};
router.get('/users/:id/screens', handle((req) => ({ cards: screens.adminCards(customerId(req)) })));
router.put('/users/:id/screens/:slot', handle((req) => {
  const r = screens.saveConfig(customerId(req), req.params.slot, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));
router.post('/users/:id/screens/:slot/reset', handle((req) => {
  const r = screens.reset(customerId(req), req.params.slot);
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));
router.get('/screen-requests', handle((req) => ({ requests: screens.listAdmin(req.query && req.query.status === 'pending') })));
router.post('/screen-requests/:id/approve', handle((req) => {
  const r = screens.approve(req.user.id, req.params.id, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));
router.post('/screen-requests/:id/decline', handle((req) => {
  const r = screens.decline(req.user.id, req.params.id, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));

// Lock or unlock Top-up and/or Withdraw for ONE customer. Nobody else is affected.
router.put('/users/:id/locks', handle((req) => {
  const id = Number(req.params.id);
  if (!db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(id)) throw new HttpError(404, 'Customer not found');
  const r = topups.setLocks(id, req.body || {});
  if (r.error) throw new HttpError(r.status, r.error);
  return r;
}));

// One customer's tier and limit. `limit` empty = use the tier's normal limit (Tier 1: the Tier 1 limit, Tier 2: none).
router.put('/users/:id/limit', handle((req) => {
  const id = Number(req.params.id);
  const user = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(id);
  if (!user) throw new HttpError(404, 'Customer not found');
  const r = setCustomerLimit(id, { tier: req.body?.tier, limit: req.body?.limit });
  if (r.error) throw new HttpError(400, r.error);
  const a = db.prepare('SELECT id, tier, limit_cents FROM accounts WHERE user_id = ?').get(id);
  return { tier: a.tier, limit_cents: a.limit_cents, limit: effectiveLimit(a), held: holdings(a) };
}));

router.get(
  '/users',
  handle(() => ({
    users: db
      .prepare(
        `SELECT u.id, u.name, u.email, u.age, u.phone, u.country, u.address, u.situation, u.egg_number, u.glass_number, u.created_at,
                a.account_number, a.balance, a.tier, a.limit_cents, a.topup_locked, a.withdraw_locked, a.id AS account_id
           FROM users u JOIN accounts a ON a.user_id = u.id
          WHERE u.role = 'user' ORDER BY u.id DESC`
      )
      .all()
      // limit_cents = the custom limit (null if none). limit = what actually applies (null = no limit).
      .map(({ account_id, topup_locked, withdraw_locked, ...u }) => ({ ...u, topup_locked: Boolean(topup_locked), withdraw_locked: Boolean(withdraw_locked), limit: effectiveLimit(u), held: holdings({ id: account_id }) })),
  }))
);

// One customer's SSN photo.
router.get(
  '/users/:id/egg-photo',
  handle((req) => {
    const row = db.prepare('SELECT egg_photo FROM users WHERE id = ?').get(Number(req.params.id));
    return { photo: row?.egg_photo || null };
  })
);

// One customer's Any valid ID photo.
router.get(
  '/users/:id/glass-photo',
  handle((req) => {
    const row = db.prepare('SELECT glass_photo FROM users WHERE id = ?').get(Number(req.params.id));
    return { photo: row?.glass_photo || null };
  })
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
