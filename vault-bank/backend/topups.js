// Top-up requests and per-customer locks.
//  - A customer asks to top up (say $100). It shows as PENDING and no money moves.
//  - The admin sees it, can change the amount and write a detail, then APPROVES (the money is added, with
//    a history row and an audit-log row) or DECLINES. A decided request can never be changed.
//  - The admin can also LOCK Top-up and/or Withdraw for one customer. A lock affects only that customer.
const { db, pool } = require('./db');
const { toCents, AMOUNT_ERROR } = require('./money');
const { settleDue } = require('./savings');
const { holdings, overLimitMessage, getTiers } = require('./tiers');

const MAX_PENDING = 5; // per customer
const MAX_NOTE = 300;
const LOCKED_TOPUP = 'Top-up is closed on your account. Please contact customer care.';
const LOCKED_WITHDRAW = 'Withdrawals are closed on your account. Please contact customer care.';

const CONTROL = /[\u0000-\u001f\u007f]/;
const cleanNote = (v) => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length <= MAX_NOTE && !CONTROL.test(s) ? s : null;
};

async function one(id) {
  const { rows } = await db.query('SELECT * FROM topup_requests WHERE id = $1', [Number(id)]);
  return rows[0];
}

const publicRequest = (r) => ({
  id: r.id,
  amount_cents: Number(r.amount_cents),
  status: r.status,
  final_cents: r.final_cents === null || r.final_cents === undefined ? null : Number(r.final_cents),
  note: r.note,
  created_at: r.created_at,
  decided_at: r.decided_at,
});

// ---- customer side ----
// Returns { error, status } or { request }.
async function createRequest(account, amount) {
  if (account.topup_locked) return { status: 403, error: LOCKED_TOPUP };
  const cents = toCents(amount);
  if (cents === null) return { status: 400, error: AMOUNT_ERROR };

  const { rows: countRows } = await db.query(
    "SELECT COUNT(*)::int AS n FROM topup_requests WHERE account_id = $1 AND status = 'pending'",
    [account.id]
  );
  const waiting = Number(countRows[0]?.n || 0);
  if (waiting >= MAX_PENDING) {
    return {
      status: 400,
      error: `You already have ${MAX_PENDING} top-ups waiting for approval. Please wait for them to be reviewed.`,
    };
  }

  // Tell the customer now if this could never fit under their limit (the admin checks again when approving).
  await settleDue(account.id);
  const currentHeld = await holdings(account);
  const over = overLimitMessage(account, currentHeld + cents);
  if (over) {
    const upgrade = getTiers().enabled && account.tier === 1 ? ' Upgrade to Tier 2 to remove the limit.' : '';
    return { status: 400, error: `${over.text}${upgrade}`, limit: over.limit };
  }

  const { rows } = await db.query(
    'INSERT INTO topup_requests (account_id, user_id, amount_cents) VALUES ($1, $2, $3) RETURNING *',
    [account.id, account.user_id, cents]
  );
  return { request: publicRequest(rows[0]) };
}

async function listFor(accountId) {
  const { rows } = await db.query(
    'SELECT * FROM topup_requests WHERE account_id = $1 ORDER BY id DESC LIMIT 20',
    [accountId]
  );
  return rows.map(publicRequest);
}

// ---- admin side ----
async function listAdmin(status) {
  const where = status === 'pending' ? "WHERE t.status = 'pending'" : '';
  const { rows } = await db.query(
    `SELECT t.*, u.name AS user_name, u.email, a.account_number, a.balance
       FROM topup_requests t
       JOIN users u ON u.id = t.user_id
       JOIN accounts a ON a.id = t.account_id
       ${where}
      ORDER BY (t.status = 'pending') DESC, t.id DESC LIMIT 200`
  );
  return rows.map((r) => ({
    ...publicRequest(r),
    user_name: r.user_name,
    email: r.email,
    account_number: r.account_number,
    balance: Number(r.balance),
  }));
}

async function pendingCount() {
  const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM topup_requests WHERE status = 'pending'");
  return Number(rows[0]?.n || 0);
}

// Returns { error, status } or { ok, request, new_balance }.
// `amount` (optional) lets the admin change the amount before approving. `note` is the admin's detail, shown to the customer.
async function approve(adminId, id, { amount, note } = {}) {
  const r = await one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This request was already decided.' };

  const text = cleanNote(note);
  if (text === null) return { status: 400, error: `The detail can hold up to ${MAX_NOTE} plain characters.` };

  let cents = Number(r.amount_cents);
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    cents = toCents(amount);
    if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  }

  const { rows: acctRows } = await db.query(
    'SELECT a.*, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.id = $1',
    [r.account_id]
  );
  const account = acctRows[0];
  if (!account) return { status: 404, error: 'Account not found' };

  await settleDue(account.id);
  const currentHeld = await holdings(account);
  const over = overLimitMessage(account, currentHeld + cents, { who: `${account.name}'s` });
  if (over) return { status: 400, error: `${over.text} Raise their limit first, or approve a smaller amount.` };

  const client = await pool.connect();
  let updatedReq;
  let newBalance;
  try {
    await client.query('BEGIN');

    const { rows: balRows } = await client.query(
      'SELECT balance FROM accounts WHERE id = $1 FOR UPDATE',
      [account.id]
    );
    const oldBalance = Number(balRows[0].balance);
    newBalance = oldBalance + cents;

    await client.query('UPDATE accounts SET balance = $1 WHERE id = $2', [newBalance, account.id]);
    await client.query(
      "INSERT INTO transactions (account_id, amount, type, note, admin_id) VALUES ($1, $2, 'deposit', $3, $4)",
      [account.id, cents, text ? `Top-up approved: ${text}` : 'Top-up approved', adminId]
    );
    await client.query(
      'INSERT INTO admin_logs (admin_id, user_id, old_balance, new_balance, reason) VALUES ($1, $2, $3, $4, $5)',
      [adminId, account.user_id, oldBalance, newBalance, `Approved top-up #${r.id}${text ? `: ${text}` : ''}`]
    );
    const { rows: reqRows } = await client.query(
      `UPDATE topup_requests
          SET status = 'approved', final_cents = $1, note = $2, admin_id = $3, decided_at = NOW()
        WHERE id = $4
        RETURNING *`,
      [cents, text, adminId, r.id]
    );
    updatedReq = reqRows[0];

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { ok: true, request: publicRequest(updatedReq), new_balance: newBalance };
}

async function decline(adminId, id, { note } = {}) {
  const r = await one(id);
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This request was already decided.' };

  const text = cleanNote(note);
  if (text === null) return { status: 400, error: `The detail can hold up to ${MAX_NOTE} plain characters.` };

  const { rows } = await db.query(
    `UPDATE topup_requests
        SET status = 'declined', note = $1, admin_id = $2, decided_at = NOW()
      WHERE id = $3
      RETURNING *`,
    [text, adminId, r.id]
  );
  return { ok: true, request: publicRequest(rows[0]) };
}

// ---- locks (one customer at a time) ----
async function setLocks(userId, { topup, withdraw }) {
  if (typeof topup !== 'boolean' || typeof withdraw !== 'boolean') {
    return { status: 400, error: 'topup and withdraw must each be true or false.' };
  }
  const res = await db.query(
    'UPDATE accounts SET topup_locked = $1, withdraw_locked = $2 WHERE user_id = $3',
    [topup ? 1 : 0, withdraw ? 1 : 0, userId]
  );
  if (res.rowCount !== 1) return { status: 404, error: 'Customer not found' };
  return { ok: true, topup_locked: topup, withdraw_locked: withdraw };
}

module.exports = { createRequest, listFor, listAdmin, pendingCount, approve, decline, setLocks, LOCKED_TOPUP, LOCKED_WITHDRAW };