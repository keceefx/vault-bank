// Runs the real server against a throwaway database and checks every rule.
// Email codes are read from the server's terminal output (development mode).
// Usage: npm test
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const PORT = 3100 + Math.floor(Math.random() * 500);
const DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-test-')), 'test.db');
const BASE = `http://localhost:${PORT}`;
const ADMIN = { email: 'admin@test.example', password: 'AdminPass123!' };

let failed = 0;
let passed = 0;
function check(name, ok, extra) {
  if (ok) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${extra !== undefined ? ' -> ' + JSON.stringify(extra) : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(p, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(BASE + '/health');
      if (r.ok) return;
    } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('Server did not start');
}

const profile = (email, over = {}) => ({
  name: 'Alice Tester',
  email,
  password: 'password123',
  age: 25,
  phone: '+1 555 123 4567',
  country: 'Nigeria',
  address: '12 Test Street, Lagos',
  situation: 'Student',
  inviteCode: 'friends-2026',
  ...over,
});

async function main() {
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      DB_PATH,
      ADMIN_EMAIL: ADMIN.email,
      ADMIN_PASSWORD: ADMIN.password,
      JWT_SECRET: 'test-secret',
      NODE_ENV: 'test',
      SMTP_HOST: '',
      OTP_RESEND_SECONDS: '2',
      SUPPORT_EMAIL: 'help@test.example',
      INVITE_CODE: 'friends-2026',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  server.stdout.on('data', (d) => (out += d));

  // The "email": in development the server prints the code instead of sending it.
  async function codeFor(email, minCount = 1) {
    const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`To: ${escaped} \\| Code: (\\d{6})`, 'g');
    for (let i = 0; i < 60; i++) {
      const found = [...out.matchAll(re)];
      if (found.length >= minCount) return found[found.length - 1][1];
      await sleep(50);
    }
    return null;
  }

  try {
    await waitForServer();

    console.log('Sign-up checks (nothing is emailed for invalid details)');
    const email = 'alice@test.example';
    let r = await call('/register', { method: 'POST', body: profile(email) });
    check('old one-step /register no longer exists', r.status === 404, r.status);
    r = await call('/register/start', { method: 'POST', body: profile(email, { age: 17 }) });
    check('under 18 rejected', r.status === 400 && /18/.test(r.data.error), r.data);
    r = await call('/register/start', { method: 'POST', body: profile(email, { age: 'abc' }) });
    check('age must be a number', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { situation: 'Wizard' }) });
    check('unknown situation rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { password: 'short' }) });
    check('short password rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { phone: 'abc' }) });
    check('bad phone rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile('not-an-email') });
    check('bad email rejected', r.status === 400);
    check('no code was sent for any of those', (await codeFor(email)) === null);

    console.log('Invite code (private testing)');
    r = await call('/config');
    check('app can tell an invite code is needed', r.status === 200 && r.data.inviteRequired === true, r.data);
    check('the invite code itself is never sent to the browser', !JSON.stringify(r.data).includes('friends-2026'));
    r = await call('/register/start', { method: 'POST', body: profile(email, { inviteCode: '' }) });
    check('no invite code -> 403', r.status === 403, r.data);
    r = await call('/register/start', { method: 'POST', body: profile(email, { inviteCode: 'wrong-code' }) });
    check('wrong invite code -> 403', r.status === 403, r.data);
    check('no email code was sent for those', (await codeFor(email)) === null);

    console.log('Email code (OTP)');
    r = await call('/register/start', { method: 'POST', body: profile(email, { role: 'admin' }) });
    check('valid details -> code sent', r.status === 200 && r.data.email === email, r.data);
    check('the code is NOT returned by the API by default', r.data.demo_code === undefined, r.data);
    let code = await codeFor(email);
    check('code is 6 digits', /^\d{6}$/.test(code), code);

    const raw = new Database(DB_PATH);
    const pending = raw.prepare('SELECT payload FROM pending_registrations WHERE email = ?').get(email);
    check('password is not stored in plain text', pending && !pending.payload.includes('password123'));
    check('no account exists before the code is entered', !raw.prepare('SELECT 1 FROM users WHERE email = ?').get(email));
    r = await call('/login', { method: 'POST', body: { email, password: 'password123' } });
    check('cannot log in before verifying', r.status === 401);

    r = await call('/register/start', { method: 'POST', body: profile(email) });
    check('asking again too fast -> 429', r.status === 429, r.data);
    r = await call('/register/verify', { method: 'POST', body: { email, code: '12ab' } });
    check('code must be 6 digits', r.status === 400);
    r = await call('/register/verify', { method: 'POST', body: { email: 'nobody@test.example', code: '123456' } });
    check('unknown email -> 400', r.status === 400);

    const wrong = code === '111111' ? '222222' : '111111';
    r = await call('/register/verify', { method: 'POST', body: { email, code: wrong } });
    check('wrong code -> 400 with tries left', r.status === 400 && /4 tries left/.test(r.data.error), r.data);
    for (let i = 0; i < 4; i++) r = await call('/register/verify', { method: 'POST', body: { email, code: wrong } });
    check('5th wrong code locks it', r.status === 400 && /Too many/.test(r.data.error), r.data);
    r = await call('/register/verify', { method: 'POST', body: { email, code } });
    check('even the right code is refused once locked', r.status === 429, r.data);

    r = await call('/register/resend', { method: 'POST', body: { email } });
    check('resend too fast -> 429', r.status === 429, r.data);
    await sleep(2100);
    r = await call('/register/resend', { method: 'POST', body: { email } });
    check('resend after waiting works', r.status === 200, r.data);
    const oldCode = code;
    code = await codeFor(email, 2);
    check('a new code was sent', /^\d{6}$/.test(code));

    if (oldCode !== code) {
      r = await call('/register/verify', { method: 'POST', body: { email, code: oldCode } });
      check('old code no longer works', r.status === 400, r.data);
    }

    r = await call('/register/verify', { method: 'POST', body: { email, code } });
    check('right code creates the account and logs in', r.status === 201 && r.data.token, r.data);
    check('role is user even though the request said admin', r.data.user.role === 'user', r.data.user);
    check('details were saved', r.data.user.age === 25 && r.data.user.situation === 'Student' && r.data.user.country === 'Nigeria', r.data.user);
    const alice = r.data.token;
    check('pending sign-up cleaned up', !raw.prepare('SELECT 1 FROM pending_registrations WHERE email = ?').get(email));

    r = await call('/register/start', { method: 'POST', body: profile(email) });
    check('same email cannot sign up twice', r.status === 409);

    console.log('Expired code');
    const carol = 'carol@test.example';
    r = await call('/register/start', { method: 'POST', body: profile(carol, { name: 'Carol Expired' }) });
    const carolCode = await codeFor(carol);
    raw.prepare('UPDATE pending_registrations SET expires_at = ? WHERE email = ?').run(Date.now() - 1000, carol);
    r = await call('/register/verify', { method: 'POST', body: { email: carol, code: carolCode } });
    check('expired code refused', r.status === 400 && /expired/.test(r.data.error), r.data);
    await sleep(2100);
    r = await call('/register/resend', { method: 'POST', body: { email: carol } });
    const carolCode2 = await codeFor(carol, 2);
    r = await call('/register/verify', { method: 'POST', body: { email: carol, code: carolCode2 } });
    check('fresh code works after expiry', r.status === 201, r.data);

    console.log('Login');
    r = await call('/login', { method: 'POST', body: { email, password: 'wrong-password' } });
    check('wrong password rejected', r.status === 401);
    r = await call('/login', { method: 'POST', body: { email, password: 'password123' } });
    check('login works', r.status === 200 && r.data.token);
    r = await call('/balance');
    check('balance needs login', r.status === 401);

    console.log('User money rules');
    r = await call('/balance', { token: alice });
    check('new account starts at $0.00', r.data.balance === 0 && r.data.currency === 'USD', r.data);
    const accountNumber = r.data.account_number;
    check('account number is 10 digits', /^\d{10}$/.test(accountNumber), accountNumber);

    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '25.50' } });
    check('deposit $25.50 -> 2550 cents', r.status === 200 && r.data.balance === 2550, r.data);
    for (const bad of ['-5', '0', 'abc', '1.234', '', '1e3', '99999999999']) {
      r = await call('/deposit', { method: 'POST', token: alice, body: { amount: bad } });
      check(`deposit "${bad}" rejected`, r.status === 400, r.data);
    }
    r = await call('/balance', { token: alice });
    check('balance unchanged by bad deposits', r.data.balance === 2550);

    console.log('Withdrawals go to customer care');
    r = await call('/withdraw', { method: 'POST', token: alice, body: { amount: '1' } });
    check('user cannot withdraw', r.status === 403 && /customer/i.test(r.data.error), r.data);
    check('response includes the support contact', r.data.support && r.data.support.email === 'help@test.example', r.data);
    r = await call('/support');
    check('support contact is public', r.status === 200 && r.data.email === 'help@test.example', r.data);
    r = await call('/balance', { token: alice });
    check('balance untouched', r.data.balance === 2550);

    console.log('Admin guard');
    r = await call('/admin/users', { token: alice });
    check('user blocked from admin list', r.status === 403);
    r = await call('/admin/send', { method: 'POST', token: alice, body: { accountNumber, amount: '100' } });
    check('user cannot use admin send', r.status === 403);
    r = await call('/admin/users');
    check('logged-out blocked from admin', r.status === 401);

    console.log('Admin controls');
    r = await call('/login', { method: 'POST', body: ADMIN });
    check('admin can log in', r.status === 200 && r.data.user.role === 'admin', r.data);
    const admin = r.data.token;

    r = await call('/admin/users', { token: admin });
    const row = r.data.users.find((u) => u.account_number === accountNumber);
    check('admin sees users with balances', r.status === 200 && row, r.data);
    check('admin sees customer details', row && row.name === 'Alice Tester' && row.age === 25 && row.phone === '+1 555 123 4567' && row.address === '12 Test Street, Lagos' && row.situation === 'Student', row);

    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber, amount: '100', reason: 'Welcome bonus' } });
    check('admin sends $100 -> 12550', r.status === 200 && r.data.new_balance === 12550, r.data);
    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber: '0000000000', amount: '5' } });
    check('unknown account -> 404', r.status === 404);
    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber, amount: '-5' } });
    check('negative send rejected', r.status === 400);

    r = await call('/admin/deduct', { method: 'POST', token: admin, body: { accountNumber, amount: '20.50', reason: 'Customer care withdrawal' } });
    check('admin deducts $20.50 -> 10500', r.status === 200 && r.data.new_balance === 10500, r.data);
    r = await call('/admin/deduct', { method: 'POST', token: admin, body: { accountNumber, amount: '5' } });
    check('deduct without reason rejected', r.status === 400);
    r = await call('/admin/deduct', { method: 'POST', token: admin, body: { accountNumber, amount: '5000', reason: 'Too big' } });
    check('deduct more than balance rejected', r.status === 400 && /Insufficient/.test(r.data.error), r.data);

    r = await call('/admin/set-balance', { method: 'POST', token: admin, body: { accountNumber, newBalance: '500', reason: 'Correction' } });
    check('admin sets balance to $500 -> 50000', r.status === 200 && r.data.new_balance === 50000, r.data);
    r = await call('/admin/set-balance', { method: 'POST', token: admin, body: { accountNumber, newBalance: '500', reason: 'Same' } });
    check('set to same balance rejected', r.status === 400);
    r = await call('/balance', { token: alice });
    check('user sees the new balance', r.data.balance === 50000, r.data);

    console.log('History and audit log');
    r = await call('/transactions', { token: alice });
    const types = new Set(r.data.transactions.map((t) => t.type));
    check('history has deposit, admin_credit, admin_debit',
      types.has('deposit') && types.has('admin_credit') && types.has('admin_debit'), [...types]);
    r = await call('/admin/logs', { token: admin });
    check('3 admin actions logged', r.data.logs.length === 3, r.data.logs.length);
    const last = r.data.logs[0];
    check('latest log has old/new balance', last.old_balance === 10500 && last.new_balance === 50000, last);

    console.log('Append-only protection');
    const blocked = (sql) => { try { raw.exec(sql); return false; } catch { return true; } };
    check('admin_logs cannot be edited', blocked('UPDATE admin_logs SET new_balance = 1'));
    check('admin_logs cannot be deleted', blocked('DELETE FROM admin_logs'));
    check('transactions cannot be edited', blocked('UPDATE transactions SET amount = 1'));
    check('transactions cannot be deleted', blocked('DELETE FROM transactions'));
    check('balance cannot go negative at database level', blocked('UPDATE accounts SET balance = -1'));
    raw.close();
  } finally {
    server.kill();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
