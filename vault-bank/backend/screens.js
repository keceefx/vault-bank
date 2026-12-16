// Per-customer cards: "Withdraw 1", "Withdraw 2", "Top-up 1", "Top-up 2".
// Everything here belongs to ONE customer. Editing a card for one person never changes anyone else's.
//
//  - The admin switches a card ON for a customer and writes its title, message, the number in the dotted box
//    (shown with a Copy button), the button text, and the messages for success and for failure.
//  - When any Withdraw card is ON for a customer, their Withdraw screen shows only those cards. Same for Top-up.
//  - The customer taps the button (OK). The card shows "Pending review". The admin accepts (Successful) or
//    declines (Failed) and can edit the message the customer sees. A failed card can be tried again.
//  - Accepting a Top-up card can also add money (the admin types the amount). Withdraw cards never move money.
const { db } = require('./db');
const { toCents, AMOUNT_ERROR } = require('./money');
const { settleDue } = require('./savings');
const { holdings, overLimitMessage } = require('./tiers');

const fmt = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const SLOTS = {
  withdraw1: { kind: 'withdraw', label: 'Withdraw 1' },
  withdraw2: { kind: 'withdraw', label: 'Withdraw 2' },
  topup1: { kind: 'topup', label: 'Top-up 1' },
  topup2: { kind: 'topup', label: 'Top-up 2' },
};
const ORDER = Object.keys(SLOTS);

const MAX = { title: 80, message: 1000, number: 60, button: 24, result: 500 };
const LOCKED = {
  withdraw: 'Withdrawals are closed on your account. Please contact customer care.',
  topup: 'Top-up is closed on your account. Please contact customer care.',
};

db.exec(`
  CREATE TABLE IF NOT EXISTS customer_screens (
    user_id         INTEGER NOT NULL REFERENCES users(id),
    slot            TEXT NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 0,
    title           TEXT NOT NULL DEFAULT '',
    message         TEXT NOT NULL DEFAULT '',
    number          TEXT NOT NULL DEFAULT '',
    button          TEXT NOT NULL DEFAULT '',
    success_message TEXT NOT NULL DEFAULT '',
    failed_message  TEXT NOT NULL DEFAULT '',
    reset_ms        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, slot)
  );
  CREATE TABLE IF NOT EXISTS screen_requests (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id),
    slot           TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
    title          TEXT NOT NULL DEFAULT '',
    number         TEXT NOT NULL DEFAULT '',
    result_message TEXT NOT NULL DEFAULT '',
    amount_cents   INTEGER,
    admin_id       INTEGER REFERENCES users(id),
    created_ms     INTEGER NOT NULL,
    decided_ms     INTEGER
  );
  CREATE INDEX IF NOT EXISTS screen_requests_user_slot ON screen_requests (user_id, slot, id);
  CREATE TRIGGER IF NOT EXISTS screen_requests_no_delete BEFORE DELETE ON screen_requests
    BEGIN SELECT RAISE(ABORT, 'screen_requests is append-only'); END;
`);

// The amount the customer typed before the card appeared (older databases get the column here).
// Extra message the admin can write on a card (shown just above the upload box on Withdraw cards).
if (!db.prepare('PRAGMA table_info(customer_screens)').all().some((c) => c.name === 'extra_message')) {
  db.exec("ALTER TABLE customer_screens ADD COLUMN extra_message TEXT NOT NULL DEFAULT ''");
}

if (!db.prepare('PRAGMA table_info(screen_requests)').all().some((c) => c.name === 'asked_cents')) {
  db.exec('ALTER TABLE screen_requests ADD COLUMN asked_cents INTEGER');
}

const CONTROL = /[\u0000-\u001f\u007f]/;
// Plain text. `multiline` lets the message keep line breaks.
const clean = (v, max, multiline = false) => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const bad = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : CONTROL;
  return s.length <= max && !bad.test(s) ? s : null;
};

const blank = (slot) => ({
  slot, label: SLOTS[slot].label, kind: SLOTS[slot].kind, enabled: false,
  title: '', message: '', number: '', button: '', success_message: '', failed_message: '', extra_message: '', reset_ms: 0,
});

function getConfig(userId, slot) {
  const r = db.prepare('SELECT * FROM customer_screens WHERE user_id = ? AND slot = ?').get(userId, slot);
  if (!r) return blank(slot);
  return { ...blank(slot), ...r, enabled: Boolean(r.enabled) };
}

// The latest request for this customer and card, ignoring anything from before the last Reset.
function latest(userId, slot, resetMs) {
  return db.prepare('SELECT * FROM screen_requests WHERE user_id = ? AND slot = ? AND created_ms >= ? ORDER BY id DESC LIMIT 1')
    .get(userId, slot, resetMs || 0);
}

const stateOf = (req) => (req ? req.status : 'ready'); // ready | pending | approved | declined

// What the customer sees: only the cards that are ON for them, in order. Respects the customer's locks.
function customerCards(userId, kind, account) {
  if (account && ((kind === 'withdraw' && account.withdraw_locked) || (kind === 'topup' && account.topup_locked))) {
    return { locked: true, cards: [] };
  }
  const cards = [];
  for (const slot of ORDER.filter((s) => SLOTS[s].kind === kind)) {
    const c = getConfig(userId, slot);
    if (!c.enabled) continue;
    const req = latest(userId, slot, c.reset_ms);
    cards.push({
      slot, title: c.title, message: c.message, number: c.number, button: c.button || 'OK', extra_message: c.extra_message || '',
      state: stateOf(req),
      asked_cents: req ? req.asked_cents : null,
      result_message: req && req.status !== 'pending' ? req.result_message : '',
    });
  }
  return { locked: false, cards };
}

// The amount a customer wants to withdraw. It can never be more than the balance.
// Returns { error, status } or { cents, available }.
function checkWithdrawAmount(account, amount) {
  if (account.withdraw_locked) return { status: 403, error: LOCKED.withdraw };
  const cents = toCents(amount);
  if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  settleDue(account.id);
  const available = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(account.id).balance;
  if (cents > available) {
    return { status: 400, error: `You can not withdraw more than your balance of ${fmt(available)}.`, available };
  }
  return { cents, available };
}

// Customer taps the button on a card, with the amount they typed first. Returns { error, status } or { ok, state }.
function press(userId, slot, account, amount) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  const kind = SLOTS[slot].kind;
  if ((kind === 'withdraw' && account.withdraw_locked) || (kind === 'topup' && account.topup_locked)) return { status: 403, error: LOCKED[kind] };
  const c = getConfig(userId, slot);
  if (!c.enabled) return { status: 404, error: 'This is not open right now.' };
  const cur = latest(userId, slot, c.reset_ms);
  if (cur && cur.status === 'pending') return { status: 409, error: 'This is already pending review.' };
  if (cur && cur.status === 'approved') return { status: 409, error: 'This is already successful.' };

  // The amount comes first. A withdrawal can not be above the balance; a top-up must fit under the limit.
  let asked;
  if (kind === 'withdraw') {
    const w = checkWithdrawAmount(account, amount);
    if (w.error) return { status: w.status, error: w.error };
    asked = w.cents;
  } else {
    asked = toCents(amount);
    if (asked === null) return { status: 400, error: AMOUNT_ERROR };
    settleDue(account.id);
    const over = overLimitMessage(account, holdings(account) + asked);
    if (over) return { status: 400, error: over.text };
  }
  db.prepare('INSERT INTO screen_requests (user_id, slot, title, number, asked_cents, created_ms) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, slot, c.title, c.number, asked, Date.now());
  return { ok: true, state: 'pending' };
}

// ---- admin ----
// Save one card for one customer. Returns { error } or the saved card.
function saveConfig(userId, slot, body) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  if (typeof body.enabled !== 'boolean') return { status: 400, error: 'enabled must be true or false.' };
  const f = {
    title: clean(body.title, MAX.title),
    message: clean(body.message, MAX.message, true),
    number: clean(body.number, MAX.number),
    button: clean(body.button, MAX.button),
    success_message: clean(body.success_message, MAX.result, true),
    failed_message: clean(body.failed_message, MAX.result, true),
    extra_message: clean(body.extra_message, MAX.message, true),
  };
  for (const [k, v] of Object.entries(f)) {
    if (v === null) return { status: 400, error: `"${k.replace('_', ' ')}" is too long or has a character that is not allowed.` };
  }
  if (body.enabled && !f.title && !f.message && !f.number) return { status: 400, error: 'Write a title, a message or a number before turning this on.' };
  const old = getConfig(userId, slot);
  db.prepare(
    `INSERT INTO customer_screens (user_id, slot, enabled, title, message, number, button, success_message, failed_message, extra_message, reset_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, slot) DO UPDATE SET enabled = excluded.enabled, title = excluded.title, message = excluded.message,
       number = excluded.number, button = excluded.button, success_message = excluded.success_message, failed_message = excluded.failed_message, extra_message = excluded.extra_message`
  ).run(userId, slot, body.enabled ? 1 : 0, f.title, f.message, f.number, f.button, f.success_message, f.failed_message, f.extra_message, old.reset_ms);
  return adminCard(userId, slot);
}

// Start this card over for this customer (clears Pending / Successful / Failed). Past requests stay in the record.
function reset(userId, slot) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  db.prepare(
    `INSERT INTO customer_screens (user_id, slot, reset_ms) VALUES (?, ?, ?)
     ON CONFLICT(user_id, slot) DO UPDATE SET reset_ms = excluded.reset_ms`
  ).run(userId, slot, Date.now() + 1);
  return adminCard(userId, slot);
}

function adminCard(userId, slot) {
  const c = getConfig(userId, slot);
  const req = latest(userId, slot, c.reset_ms);
  return { ...c, state: stateOf(req), result_message: req ? req.result_message : '' };
}

const adminCards = (userId) => ORDER.map((slot) => adminCard(userId, slot));

const pendingCount = () => db.prepare("SELECT COUNT(*) AS n FROM screen_requests WHERE status = 'pending'").get().n;

function listAdmin(onlyPending) {
  const rows = db
    .prepare(
      `SELECT r.*, u.name AS user_name, a.account_number
         FROM screen_requests r JOIN users u ON u.id = r.user_id LEFT JOIN accounts a ON a.user_id = r.user_id
        ${onlyPending ? "WHERE r.status = 'pending'" : ''}
        ORDER BY r.id DESC LIMIT 200`
    )
    .all();
  return rows.map((r) => {
    const c = getConfig(r.user_id, r.slot);
    return {
      id: r.id, user_id: r.user_id, user_name: r.user_name, account_number: r.account_number,
      slot: r.slot, label: SLOTS[r.slot] ? SLOTS[r.slot].label : r.slot, kind: SLOTS[r.slot] ? SLOTS[r.slot].kind : '',
      status: r.status, title: r.title, number: r.number, result_message: r.result_message, amount_cents: r.amount_cents, asked_cents: r.asked_cents,
      created_ms: r.created_ms, decided_ms: r.decided_ms,
      default_success: c.success_message, default_failed: c.failed_message,
    };
  });
}

const one = (id) => db.prepare('SELECT * FROM screen_requests WHERE id = ?').get(Number(id));

// Accept: the customer sees Successful with `message` (or the card's default). A Top-up card can add `amount`.
function approve(adminId, id, { message, amount } = {}) {
  const r = one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This was already decided.' };
  const c = getConfig(r.user_id, r.slot);
  const text = clean(message, MAX.result, true);
  if (text === null) return { status: 400, error: `The message can hold up to ${MAX.result} characters.` };
  const msg = text || c.success_message || 'Successful.';

  let cents = null;
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    if (!SLOTS[r.slot] || SLOTS[r.slot].kind !== 'topup') return { status: 400, error: 'Only a Top-up card can add money.' };
    cents = toCents(amount);
    if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  }

  let newBalance = null;
  if (cents !== null) {
    const account = db.prepare('SELECT a.*, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?').get(r.user_id);
    settleDue(account.id);
    const over = overLimitMessage(account, holdings(account) + cents, { who: `${account.name}'s` });
    if (over) return { status: 400, error: `${over.text} Raise their limit first, or add a smaller amount.` };
  }
  db.transaction(() => {
    if (cents !== null) {
      const account = db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(r.user_id);
      const old = account.balance;
      newBalance = old + cents;
      db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(newBalance, account.id);
      db.prepare("INSERT INTO transactions (account_id, amount, type, note, admin_id) VALUES (?, ?, 'deposit', ?, ?)")
        .run(account.id, cents, `${SLOTS[r.slot].label} accepted`, adminId);
      db.prepare('INSERT INTO admin_logs (admin_id, user_id, old_balance, new_balance, reason) VALUES (?, ?, ?, ?, ?)')
        .run(adminId, r.user_id, old, newBalance, `${SLOTS[r.slot].label} accepted (request #${r.id})`);
    }
    db.prepare("UPDATE screen_requests SET status = 'approved', result_message = ?, amount_cents = ?, admin_id = ?, decided_ms = ? WHERE id = ?")
      .run(msg, cents, adminId, Date.now(), r.id);
  })();
  return { ok: true, new_balance: newBalance };
}

// Decline: the customer sees Failed with `message` (or the card's default). They can press the button again.
function decline(adminId, id, { message } = {}) {
  const r = one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This was already decided.' };
  const c = getConfig(r.user_id, r.slot);
  const text = clean(message, MAX.result, true);
  if (text === null) return { status: 400, error: `The message can hold up to ${MAX.result} characters.` };
  const msg = text || c.failed_message || 'Failed.';
  db.prepare("UPDATE screen_requests SET status = 'declined', result_message = ?, admin_id = ?, decided_ms = ? WHERE id = ?")
    .run(msg, adminId, Date.now(), r.id);
  return { ok: true };
}

module.exports = { SLOTS, customerCards, checkWithdrawAmount, press, saveConfig, reset, adminCards, adminCard, listAdmin, pendingCount, approve, decline };
