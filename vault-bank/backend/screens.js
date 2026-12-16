// Per-customer cards: "Withdraw 1", "Withdraw 2", "Top-up 1", "Top-up 2".
// Everything here belongs to ONE customer. Editing a card for one person never changes anyone else's.
//
//  - The admin switches a card ON for a customer and writes its title, message, the number in the dotted box
//    (shown with a Copy button), the button text, and the messages for success and for failure.
//  - When any Withdraw card is ON for a customer, their Withdraw screen shows only those cards. Same for Top-up.
//  - The customer taps the button (OK). The card shows "Pending review". The admin accepts (Successful) or
//    declines (Failed) and can edit the message the customer sees. A failed card can be tried again.
//  - Accepting a Top-up card can also add money (the admin types the amount). Withdraw cards never move money.
const { db, pool, ready } = require('./db');
const { toCents, AMOUNT_ERROR } = require('./money');
const { settleDue } = require('./savings');
const { holdings, overLimitMessage } = require('./tiers');

const fmt = (cents) => `$${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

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

async function initScreensTables() {
  await ready;
  await db.query(`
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
      reset_ms        BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, slot)
    );

    CREATE TABLE IF NOT EXISTS screen_requests (
      id             SERIAL PRIMARY KEY,
      user_id        INTEGER NOT NULL REFERENCES users(id),
      slot           TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
      title          TEXT NOT NULL DEFAULT '',
      number         TEXT NOT NULL DEFAULT '',
      result_message TEXT NOT NULL DEFAULT '',
      amount_cents   BIGINT,
      asked_cents    BIGINT,
      admin_id       INTEGER REFERENCES users(id),
      created_ms     BIGINT NOT NULL,
      decided_ms     BIGINT
    );

    ALTER TABLE screen_requests ADD COLUMN IF NOT EXISTS asked_cents BIGINT;

    CREATE INDEX IF NOT EXISTS screen_requests_user_slot ON screen_requests (user_id, slot, id);

    CREATE OR REPLACE FUNCTION prevent_screen_request_delete()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'screen_requests is append-only';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS screen_requests_no_delete ON screen_requests;
    CREATE TRIGGER screen_requests_no_delete
      BEFORE DELETE ON screen_requests
      FOR EACH ROW EXECUTE FUNCTION prevent_screen_request_delete();
  `);
}

const screensReady = initScreensTables();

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
  slot,
  label: SLOTS[slot].label,
  kind: SLOTS[slot].kind,
  enabled: false,
  title: '',
  message: '',
  number: '',
  button: '',
  success_message: '',
  failed_message: '',
  reset_ms: 0,
});

async function getConfig(userId, slot) {
  await screensReady;
  const { rows } = await db.query(
    'SELECT * FROM customer_screens WHERE user_id = $1 AND slot = $2',
    [userId, slot]
  );
  const r = rows[0];
  if (!r) return blank(slot);
  return {
    ...blank(slot),
    ...r,
    enabled: Boolean(r.enabled),
    reset_ms: Number(r.reset_ms || 0),
  };
}

// The latest request for this customer and card, ignoring anything from before the last Reset.
async function latest(userId, slot, resetMs) {
  await screensReady;
  const { rows } = await db.query(
    'SELECT * FROM screen_requests WHERE user_id = $1 AND slot = $2 AND created_ms >= $3 ORDER BY id DESC LIMIT 1',
    [userId, slot, Number(resetMs || 0)]
  );
  return rows[0];
}

const stateOf = (req) => (req ? req.status : 'ready'); // ready | pending | approved | declined

// What the customer sees: only the cards that are ON for them, in order. Respects the customer's locks.
async function customerCards(userId, kind, account) {
  if (account && ((kind === 'withdraw' && account.withdraw_locked) || (kind === 'topup' && account.topup_locked))) {
    return { locked: true, cards: [] };
  }
  const cards = [];
  for (const slot of ORDER.filter((s) => SLOTS[s].kind === kind)) {
    const c = await getConfig(userId, slot);
    if (!c.enabled) continue;
    const req = await latest(userId, slot, c.reset_ms);
    cards.push({
      slot,
      title: c.title,
      message: c.message,
      number: c.number,
      button: c.button || 'OK',
      state: stateOf(req),
      asked_cents: req && req.asked_cents !== null && req.asked_cents !== undefined ? Number(req.asked_cents) : null,
      result_message: req && req.status !== 'pending' ? req.result_message : '',
    });
  }
  return { locked: false, cards };
}

// The amount a customer wants to withdraw. It can never be more than the balance.
// Returns { error, status } or { cents, available }.
async function checkWithdrawAmount(account, amount) {
  if (account.withdraw_locked) return { status: 403, error: LOCKED.withdraw };
  const cents = toCents(amount);
  if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  await settleDue(account.id);
  const { rows } = await db.query('SELECT balance FROM accounts WHERE id = $1', [account.id]);
  const available = Number(rows[0]?.balance ?? account.balance ?? 0);
  if (cents > available) {
    return { status: 400, error: `You can not withdraw more than your balance of ${fmt(available)}.`, available };
  }
  return { cents, available };
}

// Customer taps the button on a card, with the amount they typed first. Returns { error, status } or { ok, state }.
async function press(userId, slot, account, amount) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  const kind = SLOTS[slot].kind;
  if ((kind === 'withdraw' && account.withdraw_locked) || (kind === 'topup' && account.topup_locked)) {
    return { status: 403, error: LOCKED[kind] };
  }
  const c = await getConfig(userId, slot);
  if (!c.enabled) return { status: 404, error: 'This is not open right now.' };
  const cur = await latest(userId, slot, c.reset_ms);
  if (cur && cur.status === 'pending') return { status: 409, error: 'This is already pending review.' };
  if (cur && cur.status === 'approved') return { status: 409, error: 'This is already successful.' };

  // The amount comes first. A withdrawal can not be above the balance; a top-up must fit under the limit.
  let asked;
  if (kind === 'withdraw') {
    const w = await checkWithdrawAmount(account, amount);
    if (w.error) return { status: w.status, error: w.error };
    asked = w.cents;
  } else {
    asked = toCents(amount);
    if (asked === null) return { status: 400, error: AMOUNT_ERROR };
    await settleDue(account.id);
    const currentHeld = await holdings(account);
    const over = overLimitMessage(account, currentHeld + asked);
    if (over) return { status: 400, error: over.text };
  }

  await screensReady;
  await db.query(
    'INSERT INTO screen_requests (user_id, slot, title, number, asked_cents, created_ms) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId, slot, c.title, c.number, asked, Date.now()]
  );
  return { ok: true, state: 'pending' };
}

// ---- admin ----
// Save one card for one customer. Returns { error } or the saved card.
async function saveConfig(userId, slot, body) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  if (typeof body.enabled !== 'boolean') return { status: 400, error: 'enabled must be true or false.' };
  const f = {
    title: clean(body.title, MAX.title),
    message: clean(body.message, MAX.message, true),
    number: clean(body.number, MAX.number),
    button: clean(body.button, MAX.button),
    success_message: clean(body.success_message, MAX.result, true),
    failed_message: clean(body.failed_message, MAX.result, true),
  };
  for (const [k, v] of Object.entries(f)) {
    if (v === null) return { status: 400, error: `"${k.replace('_', ' ')}" is too long or has a character that is not allowed.` };
  }
  if (body.enabled && !f.title && !f.message && !f.number) {
    return { status: 400, error: 'Write a title, a message or a number before turning this on.' };
  }

  const old = await getConfig(userId, slot);
  await db.query(
    `INSERT INTO customer_screens (user_id, slot, enabled, title, message, number, button, success_message, failed_message, reset_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (user_id, slot) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       title = EXCLUDED.title,
       message = EXCLUDED.message,
       number = EXCLUDED.number,
       button = EXCLUDED.button,
       success_message = EXCLUDED.success_message,
       failed_message = EXCLUDED.failed_message`,
    [userId, slot, body.enabled ? 1 : 0, f.title, f.message, f.number, f.button, f.success_message, f.failed_message, old.reset_ms]
  );
  return adminCard(userId, slot);
}

// Start this card over for this customer (clears Pending / Successful / Failed). Past requests stay in the record.
async function reset(userId, slot) {
  if (!SLOTS[slot]) return { status: 404, error: 'Unknown card' };
  await screensReady;
  await db.query(
    `INSERT INTO customer_screens (user_id, slot, reset_ms) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, slot) DO UPDATE SET reset_ms = EXCLUDED.reset_ms`,
    [userId, slot, Date.now() + 1]
  );
  return adminCard(userId, slot);
}

async function adminCard(userId, slot) {
  const c = await getConfig(userId, slot);
  const req = await latest(userId, slot, c.reset_ms);
  return { ...c, state: stateOf(req), result_message: req ? req.result_message : '' };
}

async function adminCards(userId) {
  return Promise.all(ORDER.map((slot) => adminCard(userId, slot)));
}

async function pendingCount() {
  await screensReady;
  const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM screen_requests WHERE status = 'pending'");
  return Number(rows[0]?.n || 0);
}

async function listAdmin(onlyPending) {
  await screensReady;
  const { rows } = await db.query(
    `SELECT r.*, u.name AS user_name, a.account_number
       FROM screen_requests r JOIN users u ON u.id = r.user_id LEFT JOIN accounts a ON a.user_id = r.user_id
      ${onlyPending ? "WHERE r.status = 'pending'" : ''}
      ORDER BY r.id DESC LIMIT 200`
  );
  return Promise.all(
    rows.map(async (r) => {
      const c = await getConfig(r.user_id, r.slot);
      return {
        id: r.id,
        user_id: r.user_id,
        user_name: r.user_name,
        account_number: r.account_number,
        slot: r.slot,
        label: SLOTS[r.slot] ? SLOTS[r.slot].label : r.slot,
        kind: SLOTS[r.slot] ? SLOTS[r.slot].kind : '',
        status: r.status,
        title: r.title,
        number: r.number,
        result_message: r.result_message,
        amount_cents: r.amount_cents === null || r.amount_cents === undefined ? null : Number(r.amount_cents),
        asked_cents: r.asked_cents === null || r.asked_cents === undefined ? null : Number(r.asked_cents),
        created_ms: Number(r.created_ms),
        decided_ms: r.decided_ms === null || r.decided_ms === undefined ? null : Number(r.decided_ms),
        default_success: c.success_message,
        default_failed: c.failed_message,
      };
    })
  );
}

async function one(id) {
  await screensReady;
  const { rows } = await db.query('SELECT * FROM screen_requests WHERE id = $1', [Number(id)]);
  return rows[0];
}

// Accept: the customer sees Successful with `message` (or the card's default). A Top-up card can add `amount`.
async function approve(adminId, id, { message, amount } = {}) {
  const r = await one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This was already decided.' };
  const c = await getConfig(r.user_id, r.slot);
  const text = clean(message, MAX.result, true);
  if (text === null) return { status: 400, error: `The message can hold up to ${MAX.result} characters.` };
  const msg = text || c.success_message || 'Successful.';

  let cents = null;
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    if (!SLOTS[r.slot] || SLOTS[r.slot].kind !== 'topup') {
      return { status: 400, error: 'Only a Top-up card can add money.' };
    }
    cents = toCents(amount);
    if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  }

  let newBalance = null;
  if (cents !== null) {
    const { rows: acctRows } = await db.query(
      'SELECT a.*, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.user_id = $1',
      [r.user_id]
    );
    const account = acctRows[0];
    if (!account) return { status: 404, error: 'Account not found' };
    await settleDue(account.id);
    const currentHeld = await holdings(account);
    const over = overLimitMessage(account, currentHeld + cents, { who: `${account.name}'s` });
    if (over) {
      return { status: 400, error: `${over.text} Raise their limit first, or add a smaller amount.` };
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (cents !== null) {
      const { rows: balRows } = await client.query(
        'SELECT id, balance FROM accounts WHERE user_id = $1 FOR UPDATE',
        [r.user_id]
      );
      const account = balRows[0];
      const old = Number(account.balance);
      newBalance = old + cents;
      await client.query('UPDATE accounts SET balance = $1 WHERE id = $2', [newBalance, account.id]);
      await client.query(
        "INSERT INTO transactions (account_id, amount, type, note, admin_id) VALUES ($1, $2, 'deposit', $3, $4)",
        [account.id, cents, `${SLOTS[r.slot].label} accepted`, adminId]
      );
      await client.query(
        'INSERT INTO admin_logs (admin_id, user_id, old_balance, new_balance, reason) VALUES ($1, $2, $3, $4, $5)',
        [adminId, r.user_id, old, newBalance, `${SLOTS[r.slot].label} accepted (request #${r.id})`]
      );
    }
    await client.query(
      "UPDATE screen_requests SET status = 'approved', result_message = $1, amount_cents = $2, admin_id = $3, decided_ms = $4 WHERE id = $5",
      [msg, cents, adminId, Date.now(), r.id]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { ok: true, new_balance: newBalance };
}

// Decline: the customer sees Failed with `message` (or the card's default). They can press the button again.
async function decline(adminId, id, { message } = {}) {
  const r = await one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This was already decided.' };
  const c = await getConfig(r.user_id, r.slot);
  const text = clean(message, MAX.result, true);
  if (text === null) return { status: 400, error: `The message can hold up to ${MAX.result} characters.` };
  const msg = text || c.failed_message || 'Failed.';
  await db.query(
    "UPDATE screen_requests SET status = 'declined', result_message = $1, admin_id = $2, decided_ms = $3 WHERE id = $4",
    [msg, adminId, Date.now(), r.id]
  );
  return { ok: true };
}

module.exports = { SLOTS, customerCards, checkWithdrawAmount, press, saveConfig, reset, adminCards, adminCard, listAdmin, pendingCount, approve, decline, screensReady };