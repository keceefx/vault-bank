// "Top up" screen, controlled by the admin.
//  - enabled: when ON, customers who tap Add money see the admin's instruction and up to 3 answer boxes
//             (one per question the admin wrote). When OFF, they see the normal amount form (the old behaviour).
//  - instruction: free text shown at the top.
//  - question1..3: what each box asks. A question left empty means that box is not shown.
// Customers type their answers (letters, numbers and symbols are all fine) and press Save.
// Each save is stored together with the questions as they were, so the admin always sees what was asked.
const { db } = require('./db');
const { toCents, AMOUNT_ERROR } = require('./money');

const MAX_INSTRUCTION = 1000;
const MAX_QUESTION = 200;
const MAX_ANSWER = 300;
const MAX_SAVES = 20; // per customer

const KEYS = ['topup_enabled', 'topup_instruction', 'topup_q1', 'topup_q2', 'topup_q3'];

db.exec(`
  CREATE TABLE IF NOT EXISTS topup_answers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    q1 TEXT NOT NULL DEFAULT '', q2 TEXT NOT NULL DEFAULT '', q3 TEXT NOT NULL DEFAULT '',
    a1 TEXT NOT NULL DEFAULT '', a2 TEXT NOT NULL DEFAULT '', a3 TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TRIGGER IF NOT EXISTS topup_answers_no_update BEFORE UPDATE ON topup_answers
    BEGIN SELECT RAISE(ABORT, 'topup_answers is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS topup_answers_no_delete BEFORE DELETE ON topup_answers
    BEGIN SELECT RAISE(ABORT, 'topup_answers is append-only'); END;
`);

// The amount the customer typed before the questions appeared (older databases get the column here).
if (!db.prepare('PRAGMA table_info(topup_answers)').all().some((c) => c.name === 'amount_cents')) {
  db.exec('ALTER TABLE topup_answers ADD COLUMN amount_cents INTEGER');
}

// Plain text only, no hidden control characters. Symbols, emoji and numbers are all allowed.
const CONTROL = /[\u0000-\u001f\u007f]/;
const clean = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length <= max && !CONTROL.test(s) ? s : null;
};

function getTopup() {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => '?').join(',')})`).all(...KEYS);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: m.topup_enabled === '1', // off until the admin turns it on
    instruction: m.topup_instruction || '',
    questions: [1, 2, 3].map((n) => m[`topup_q${n}`] || ''),
  };
}

// Returns { error } or the saved settings.
function setTopup({ enabled, instruction, questions }) {
  if (typeof enabled !== 'boolean') return { error: 'enabled must be true or false.' };
  if (typeof instruction !== 'string' || instruction.length > MAX_INSTRUCTION) {
    return { error: `The instruction can hold up to ${MAX_INSTRUCTION} characters.` };
  }
  if (!Array.isArray(questions) || questions.length !== 3) return { error: 'Send exactly three questions (leave unused ones empty).' };
  const qs = questions.map((q) => clean(q, MAX_QUESTION));
  if (qs.some((q) => q === null)) return { error: `Each question can hold up to ${MAX_QUESTION} plain characters.` };
  const text = instruction.trim();
  if (enabled && !text && qs.every((q) => !q)) return { error: 'Write an instruction or at least one question before turning this on.' };

  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    put.run('topup_enabled', enabled ? '1' : '0');
    put.run('topup_instruction', text);
    qs.forEach((q, i) => put.run(`topup_q${i + 1}`, q));
  })();
  return getTopup();
}

// What a customer gets. When OFF they get nothing but { enabled: false }, so the app shows the amount form.
function customerView(userId) {
  const t = getTopup();
  if (!t.enabled) return { enabled: false };
  const last = db.prepare('SELECT q1, q2, q3, a1, a2, a3 FROM topup_answers WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);
  // Show the previous answers again only if the questions have not changed since.
  const same = last && [last.q1, last.q2, last.q3].every((q, i) => q === t.questions[i]);
  return {
    enabled: true,
    instruction: t.instruction,
    questions: t.questions.map((text, i) => ({ slot: i + 1, text })).filter((q) => q.text),
    last: same ? [last.a1, last.a2, last.a3] : null,
  };
}

// `answers` is an array of 3 strings (slot 1, 2, 3). Every box that has a question must be answered.
function addAnswers(userId, answers, amount) {
  const t = getTopup();
  if (!t.enabled) return { error: 'This is not open right now.' };
  let cents = null;
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    cents = toCents(amount);
    if (cents === null) return { error: AMOUNT_ERROR };
  }
  if (!Array.isArray(answers) || answers.length !== 3) return { error: 'Send three answers.' };
  const out = [];
  for (let i = 0; i < 3; i++) {
    if (!t.questions[i]) { out.push(''); continue; } // no question, no box
    const a = clean(answers[i], MAX_ANSWER);
    if (a === null) return { error: `Answer ${i + 1} is too long or has a character that is not allowed (max ${MAX_ANSWER}).` };
    if (!a) return { error: 'Please fill in every box before saving.' };
    out.push(a);
  }
  if (!t.questions.some(Boolean)) return { error: 'There is nothing to answer.' };
  const n = db.prepare('SELECT COUNT(*) AS n FROM topup_answers WHERE user_id = ?').get(userId).n;
  if (n >= MAX_SAVES) return { error: `You can save up to ${MAX_SAVES} times.` };
  db.prepare('INSERT INTO topup_answers (user_id, q1, q2, q3, a1, a2, a3, amount_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, ...t.questions, ...out, cents);
  return { ok: true };
}

const listAnswers = () =>
  db
    .prepare(
      `SELECT t.id, t.q1, t.q2, t.q3, t.a1, t.a2, t.a3, t.amount_cents, t.created_at, u.name AS user_name, u.email, a.account_number
         FROM topup_answers t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN accounts a ON a.user_id = t.user_id
        ORDER BY t.id DESC LIMIT 500`
    )
    .all()
    .map((r) => ({
      id: r.id, user_name: r.user_name, email: r.email, account_number: r.account_number, created_at: r.created_at, amount_cents: r.amount_cents,
      items: [[r.q1, r.a1], [r.q2, r.a2], [r.q3, r.a3]].filter(([q, a]) => q || a).map(([question, answer]) => ({ question, answer })),
    }));

module.exports = { getTopup, setTopup, customerView, addAnswers, listAnswers, MAX_INSTRUCTION, MAX_QUESTION, MAX_ANSWER };
