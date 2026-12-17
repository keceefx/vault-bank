// Top-up requests and per-customer locks.
//  - A customer asks to top up (say $100). It shows as PENDING and no money moves.
//  - The admin sees it, can change the amount and write a detail, then APPROVES (the money is added, with
//    a history row and an audit-log row) or DECLINES. A decided request can never be changed.
//  - The admin can also LOCK Top-up and/or Withdraw for one customer. A lock affects only that customer.
const { db } = require('./db');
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

const one = async (id) => (await db.prepare('SELECT * FROM topup_requests WHERE id = ?').get(Number(id)));

// ---- customer side ----
// Returns { error, status } or { request }.
async function createRequest(account, amount) {
  if (account.topup_locked) return { status: 403, error: LOCKED_TOPUP };
  const cents = toCents(amount);
  if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  const waiting = (await db.prepare("SELECT COUNT(*) AS n FROM topup_requests WHERE account_id = ? AND status = 'pending'").get(account.id)).n;
  if (waiting >= MAX_PENDING) return { status: 400, error: `You already have ${MAX_PENDING} top-ups waiting for approval. Please wait for them to be reviewed.` };

  // Tell the customer now if this could never fit under their limit (the admin checks again when approving).
  await settleDue(account.id);
  const over = (await overLimitMessage(account, (await holdings(account)) + cents));
  if (over) {
    const upgrade = (await getTiers()).enabled && account.tier === 1 ? ' Upgrade to Tier 2 to remove the limit.' : '';
    return { status: 400, error: `${over.text}${upgrade}`, limit: over.limit };
  }
  const info = (await db.prepare('INSERT INTO topup_requests (account_id, user_id, amount_cents) VALUES (?, ?, ?) RETURNING id').get(account.id, account.user_id, cents));
  return { request: publicRequest((await one(info.id))) };
}

const publicRequest = (r) => ({
  id: r.id, amount_cents: r.amount_cents, status: r.status, final_cents: r.final_cents, note: r.note,
  created_at: r.created_at, decided_at: r.decided_at,
});

const listFor = async (accountId) =>
  (await db.prepare('SELECT * FROM topup_requests WHERE account_id = ? ORDER BY id DESC LIMIT 20').all(accountId)).map(publicRequest);

// ---- admin side ----
async function listAdmin(status) {
  const where = status === 'pending' ? "WHERE t.status = 'pending'" : '';
  const rows = (await db
    .prepare(
      `SELECT t.*, u.name AS user_name, u.email, a.account_number, a.balance
         FROM topup_requests t
         JOIN users u ON u.id = t.user_id
         JOIN accounts a ON a.id = t.account_id
         ${where}
        ORDER BY (t.status = 'pending') DESC, t.id DESC LIMIT 200`
    )
    .all());
  return rows.map((r) => ({ ...publicRequest(r), user_name: r.user_name, email: r.email, account_number: r.account_number, balance: r.balance }));
}

const pendingCount = async () => (await db.prepare("SELECT COUNT(*) AS n FROM topup_requests WHERE status = 'pending'").get()).n;

// Returns { error, status } or { ok, request, new_balance }.
// `amount` (optional) lets the admin change the amount before approving. `note` is the admin's detail, shown to the customer.
async function approve(adminId, id, { amount, note } = {}) {
  const r = (await one(id));
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This request was already decided.' };
  const text = cleanNote(note);
  if (text === null) return { status: 400, error: `The detail can hold up to ${MAX_NOTE} plain characters.` };
  let cents = r.amount_cents;
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    cents = toCents(amount);
    if (cents === null) return { status: 400, error: AMOUNT_ERROR };
  }
  const account = (await db
    .prepare('SELECT a.*, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.id = ?')
    .get(r.account_id));
  await settleDue(account.id);
  const over = (await overLimitMessage(account, (await holdings(account)) + cents, { who: `${account.name}'s` }));
  if (over) return { status: 400, error: `${over.text} Raise their limit first, or approve a smaller amount.` };

  let newBalance;
  await db.transaction(async () => {
    const old = (await db.prepare('SELECT balance FROM accounts WHERE id = ?').get(account.id)).balance;
    newBalance = old + cents;
    await db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(newBalance, account.id);
    await db.prepare("INSERT INTO transactions (account_id, amount, type, note, admin_id) VALUES (?, ?, 'deposit', ?, ?)")
      .run(account.id, cents, text ? `Top-up approved: ${text}` : 'Top-up approved', adminId);
    await db.prepare('INSERT INTO admin_logs (admin_id, user_id, old_balance, new_balance, reason) VALUES (?, ?, ?, ?, ?)')
      .run(adminId, account.user_id, old, newBalance, `Approved top-up #${r.id}${text ? `: ${text}` : ''}`);
    await db.prepare("UPDATE topup_requests SET status = 'approved', final_cents = ?, note = ?, admin_id = ?, decided_at = (now() AT TIME ZONE 'utc') WHERE id = ?")
      .run(cents, text, adminId, r.id);
  })();
  return { ok: true, request: publicRequest((await one(r.id))), new_balance: newBalance };
}

async function decline(adminId, id, { note } = {}) {
  const r = (await one(id));
  if (!r) return { status: 404, error: 'Request not found' };
  if (r.status !== 'pending') return { status: 409, error: 'This request was already decided.' };
  const text = cleanNote(note);
  if (text === null) return { status: 400, error: `The detail can hold up to ${MAX_NOTE} plain characters.` };
  await db.prepare("UPDATE topup_requests SET status = 'declined', note = ?, admin_id = ?, decided_at = (now() AT TIME ZONE 'utc') WHERE id = ?").run(text, adminId, r.id);
  return { ok: true, request: publicRequest((await one(r.id))) };
}

// ---- locks (one customer at a time) ----
async function setLocks(userId, { topup, withdraw }) {
  if (typeof topup !== 'boolean' || typeof withdraw !== 'boolean') return { status: 400, error: 'topup and withdraw must each be true or false.' };
  const r = (await db.prepare('UPDATE accounts SET topup_locked = ?, withdraw_locked = ? WHERE user_id = ?').run(topup ? 1 : 0, withdraw ? 1 : 0, userId));
  if (r.changes !== 1) return { status: 404, error: 'Customer not found' };
  return { ok: true, topup_locked: topup, withdraw_locked: withdraw };
}

module.exports = { createRequest, listFor, listAdmin, pendingCount, approve, decline, setLocks, LOCKED_TOPUP, LOCKED_WITHDRAW };
