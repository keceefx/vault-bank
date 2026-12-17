// Runs the real server against a throwaway database and checks every rule.
// Email codes are read from the server's terminal output (development mode).
// Usage: npm test
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { Client } = require('pg');

// A separate, EMPTIED database for tests. Never point this at real data.
const TEST_URL = process.env.TEST_DATABASE_URL;
if (!TEST_URL) { console.error('Set TEST_DATABASE_URL to a throwaway Postgres database (it gets wiped).'); process.exit(1); }

if (/supabase\.(co|com)/.test(TEST_URL) && process.env.ALLOW_WIPE !== 'yes') {
  console.error('This is a Supabase address and the tests DELETE everything. For a throwaway project, set ALLOW_WIPE=yes.');
  process.exit(1);
}

async function openRaw() {
  const client = new Client({ connectionString: TEST_URL, ssl: /supabase\.(co|com)/.test(TEST_URL) ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  const q = (sql, args = []) => { let n = 0; return client.query(sql.replace(/\?/g, () => `$${++n}`), args); };
  return {
    prepare: (sql) => ({ get: async (...a) => (await q(sql, a)).rows.map((r) => ('n' in r ? { ...r, n: Number(r.n) } : r))[0], run: (...a) => q(sql, a) }),
    exec: (sql) => q(sql),
    close: () => client.end(),
  };
}

const PORT = 3100 + Math.floor(Math.random() * 500);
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
  eggPhoto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  eggNumber: 'E-4821',
  glassPhoto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  glassNumber: 'G-100',
  inviteCode: 'friends-2026',
  ...over,
});

async function main() {
  const wipe = await openRaw();
  await wipe.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await wipe.close();
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: TEST_URL,
      ADMIN_EMAIL: ADMIN.email,
      ADMIN_PASSWORD: ADMIN.password,
      JWT_SECRET: 'test-secret',
      NODE_ENV: 'test',
      SMTP_HOST: '',
      OTP_RESEND_SECONDS: '2',
      SUPPORT_EMAIL: 'help@test.example',
      INVITE_CODE: 'friends-2026',
      CAPTCHA_ENABLED: 'false', // the picture check has its own tests in captcha.test.js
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
    r = await call('/register/start', { method: 'POST', body: profile(email, { eggPhoto: '' }) });
    check('missing Photo of SSN / ITIN / Tax ID rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { glassPhoto: '' }) });
    check('missing Photo of valid government ID rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { eggPhoto: 'data:text/html;base64,AAAA' }) });
    check('non-photo rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { password: 'short' }) });
    check('short password rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { phone: 'abc' }) });
    check('bad phone rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile('not-an-email') });
    check('bad email rejected', r.status === 400);
    check('no code was sent for any of those', (await codeFor(email)) === null);

    console.log('Country list and phone number rules');
    {
      const { COUNTRIES, checkPhone, findCountry } = require('./countries');
      r = await call('/countries');
      check('public country list: flag-ready rows with code and digit rules', r.status === 200 && r.data.countries.length === COUNTRIES.length && r.data.countries.every((c) => /^[A-Z]{2}$/.test(c.iso) && /^\+\d{1,4}$/.test(c.dial) && c.min >= 3 && c.max >= c.min && c.max <= 15 - (c.dial.length - 1)), r.data.countries && r.data.countries[0]);
      check('every country is listed once', new Set(COUNTRIES.map((c) => c.iso)).size === COUNTRIES.length && new Set(COUNTRIES.map((c) => c.name)).size === COUNTRIES.length);
      check('country found by full name or by code', findCountry('Nigeria').iso === 'NG' && findCountry('ng').name === 'Nigeria' && findCountry('Atlantis') === undefined);
      const ok = (phone, hint, expected) => { const x = checkPhone(phone, hint); return x.phone === expected; };
      check('Nigeria: 10 digits accepted', ok('+234 8012345678', 'NG', '+234 8012345678'));
      check('Nigeria: the home 0 is dropped (0801... = 801...)', ok('0801 234 5678', 'NG', '+234 8012345678') && ok('+234 (0) 801-234-5678'.replace('(0) ', '0'), 'NG', '+234 8012345678'));
      check('Nigeria: 9 digits refused, message says how many are needed', /10 digits/.test(checkPhone('+234 801234567', 'NG').error || '') && /entered 9/.test(checkPhone('+234 801234567', 'NG').error));
      check('Nigeria: 11 digits refused', !!checkPhone('+234 80123456789', 'NG').error);
      check('Ghana: 9 digits accepted, 10 refused', ok('+233 244123456', 'GH', '+233 244123456') && !!checkPhone('+233 2441234567', 'GH').error);
      check('US and Canada: 10 digits', ok('+1 555 123 4567', 'US', '+1 5551234567') && !!checkPhone('+1 555 123 456', 'CA').error);
      check('UK accepts 9 or 10 digits, not 8 or 11', ok('+44 7911123456', 'GB', '+44 7911123456') && ok('+44 791112345', 'GB', '+44 791112345') && !!checkPhone('+44 79111234', 'GB').error && !!checkPhone('+44 79111234567', 'GB').error);
      check('number must start with the picked country\'s code', /must start with \+233/.test(checkPhone('+234 8012345678', 'GH').error || ''));
      check('code shared by several countries is understood (+1, +44, +7)', ok('+1 5551234567', undefined, '+1 5551234567') && ok('+7 9123456789', 'RU', '+7 9123456789') && ok('+7 9123456789', 'KZ', '+7 9123456789'));
      check('unknown code refused', !!checkPhone('+999 123456789', undefined).error);
      for (const bad of ['abc', '', '+234 80123x5678', '+234 8012345678 ext 5', '++234 8012345678', '+234-801-234-5678-9']) {
        check(`junk phone refused: ${JSON.stringify(bad)}`, !!checkPhone(bad, 'NG').error);
      }
      check('number without a code is read as the picked country\'s', ok('8012345678', 'NG', '+234 8012345678') && !!checkPhone('8012345678', undefined).error);
      check('every country has sane rules (never more than 15 digits in total)', COUNTRIES.every((c) => (c.dial.length - 1) + c.max <= 15 && c.min >= 3));
    }
    const nb = (over) => profile('phone-rule@test.example', over);
    r = await call('/register/start', { method: 'POST', body: nb({ phone: '+234 801234567', country: 'Nigeria', phoneCountry: 'NG' }) });
    check('sign-up refuses a Nigerian number with 9 digits', r.status === 400 && /10 digits/.test(r.data.error), r.data);
    r = await call('/register/start', { method: 'POST', body: nb({ country: 'Atlantis' }) });
    check('sign-up refuses a country that is not on the list', r.status === 400 && /country/i.test(r.data.error), r.data);
    r = await call('/register/start', { method: 'POST', body: nb({ phone: '+233 244123456', country: 'Nigeria', phoneCountry: 'NG' }) });
    check('sign-up refuses a phone code that does not match the phone country picked', r.status === 400 && /must start with \+234/.test(r.data.error), r.data);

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
    check('the code is NOT returned by the API by default', r.data.otp_code === undefined, r.data);
    let code = await codeFor(email);
    check('code is 6 digits', /^\d{6}$/.test(code), code);

    const raw = await openRaw();
    const pending = (await raw.prepare('SELECT payload FROM pending_registrations WHERE email = ?').get(email));
    check('password is not stored in plain text', pending && !pending.payload.includes('password123'));
    check('no account exists before the code is entered', !(await raw.prepare('SELECT 1 FROM users WHERE email = ?').get(email)));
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
    r = await call('/me', { token: alice });
    check('SSN / ITIN / Tax ID saved', r.status === 200 && r.data.user.egg_number === 'E-4821' && r.data.user.glass_number === 'G-100', r.data);
    r = await call('/me/glass-photo', { token: alice });
    check('customer sees own Photo of valid government ID', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    r = await call('/me/egg-photo', { token: alice });
    check('customer sees own Photo of SSN / ITIN / Tax ID', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    check('pending sign-up cleaned up', !(await raw.prepare('SELECT 1 FROM pending_registrations WHERE email = ?').get(email)));

    r = await call('/register/start', { method: 'POST', body: profile(email) });
    check('same email cannot sign up twice', r.status === 409);

    console.log('Expired code');
    const carol = 'carol@test.example';
    r = await call('/register/start', { method: 'POST', body: profile(carol, { name: 'Carol Expired' }) });
    const carolCode = await codeFor(carol);
    (await raw.prepare('UPDATE pending_registrations SET expires_at = ? WHERE email = ?').run(Date.now() - 1000, carol));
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

    // A top-up is now a REQUEST. This helper asks as the customer, then approves as the admin, and answers
    // like the old instant deposit did (200 + the new balance). Refusals at request time come back unchanged.
    let adminTokenCache = null;
    const adminTok = async () => (adminTokenCache ||= (await call('/login', { method: 'POST', body: ADMIN })).data.token);
    const deposit = async (token, amount) => {
      const q = await call('/deposit', { method: 'POST', token, body: { amount } });
      if (q.status !== 201) return q;
      const a = await call(`/admin/topup-requests/${q.data.request.id}/approve`, { method: 'POST', token: await adminTok(), body: {} });
      if (a.status !== 200) return a;
      return call('/balance', { token });
    };

    console.log('User money rules');
    r = await call('/balance', { token: alice });
    check('new account starts at $0.00', r.data.balance === 0 && r.data.currency === 'USD', r.data);
    const accountNumber = r.data.account_number;
    check('account number is 10 digits', /^\d{10}$/.test(accountNumber), accountNumber);

    r = await deposit(alice, '25.50');
    check('deposit $25.50 -> 2550 cents', r.status === 200 && r.data.balance === 2550, r.data);
    for (const bad of ['-5', '0', 'abc', '1.234', '', '1e3', '99999999999']) {
      r = await deposit(alice, bad);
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
    check('admin sees customer details', row && row.name === 'Alice Tester' && row.age === 25 && row.phone === '+1 5551234567' && row.address === '12 Test Street, Lagos' && row.situation === 'Student', row);

    r = await call(`/admin/users/${row.id}/egg-photo`, { token: admin });
    check('admin sees customer Photo of SSN / ITIN / Tax ID', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    r = await call(`/admin/users/${row.id}/glass-photo`, { token: admin });
    check('admin sees customer Photo of valid government ID', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    r = await call(`/admin/users/${row.id}/egg-photo`, { token: alice });
    check('customer cannot read admin photo route', r.status === 403, r.data);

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
    // 3 balance changes by the admin + 1 for approving Alice's $25.50 top-up
    check('4 admin actions logged (3 changes + 1 top-up approval)', r.data.logs.length === 4, r.data.logs.length);
    const last = r.data.logs[0];
    check('latest log has old/new balance', last.old_balance === 10500 && last.new_balance === 50000, last);

    const blockedSql = async (sql) => { try { await raw.exec(sql); return false; } catch { return true; } };
    console.log('Customer care contact');
    r = await call('/admin/support', { method: 'PUT', token: alice, body: { email: 'x@y.com', phone: '' } });
    check('customer cannot change support contact', r.status === 403, r.status);
    r = await call('/admin/support', { method: 'PUT', token: admin, body: { email: 'not-an-email', phone: '' } });
    check('bad email rejected', r.status === 400, r.data);
    r = await call('/admin/support', { method: 'PUT', token: admin, body: { email: 'care@nuv.test', phone: '+234 800 111 2222' } });
    check('admin updates support contact', r.status === 200 && r.data.email === 'care@nuv.test', r.data);
    r = await call('/support');
    check('customers now see the new contact', r.data.email === 'care@nuv.test' && r.data.phone === '+234 800 111 2222', r.data);
    r = await call('/withdraw', { method: 'POST', token: alice, body: { amount: '1' } });
    check('withdraw message uses the new contact', r.data.support.email === 'care@nuv.test', r.data);

    console.log('Withdrawal screen');
    r = await call('/withdrawal', { token: alice });
    check('withdrawal is off by default, no boxes sent', r.status === 200 && r.data.enabled === false && r.data.boxes.length === 0, r.data);
    r = await call('/withdrawal');
    check('withdrawal screen needs login', r.status === 401, r.status);
    const boxes = ['Box one text', 'Box two text', 'Box three text', 'Box four text'];
    r = await call('/admin/withdrawal', { method: 'PUT', token: alice, body: { enabled: true, boxes } });
    check('customer cannot change withdrawal settings', r.status === 403, r.status);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, boxes: ['a', 'b'] } });
    check('must send exactly four boxes', r.status === 400, r.data);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, boxes: ['a', 'b', 'c', 'x'.repeat(1001)] } });
    check('too-long box rejected', r.status === 400, r.data);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, boxes } });
    check('admin saves the four boxes', r.status === 200 && r.data.enabled === true && r.data.boxes[3] === 'Box four text', r.data);
    r = await call('/withdrawal', { token: alice });
    check('enabled: customer sees all four boxes in order', r.data.enabled === true && r.data.boxes.join('|') === boxes.join('|'), r.data);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: false, boxes } });
    r = await call('/withdrawal', { token: alice });
    check('disabled: customer sees no boxes (app shows customer care)', r.data.enabled === false && r.data.boxes.length === 0, r.data);
    r = await call('/admin/withdrawal', { token: admin });
    check('admin still sees the saved boxes while disabled', r.data.enabled === false && r.data.boxes[0] === 'Box one text', r.data);

    // Admin chooses how many boxes customers see
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, count: 5, boxes } });
    check('box count above 4 rejected', r.status === 400, r.data);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, count: 0, boxes } });
    check('box count below 1 rejected', r.status === 400, r.data);
    for (const n of [1, 2, 3, 4]) {
      r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, count: n, boxes } });
      check(`admin picks ${n} box(es)`, r.status === 200 && r.data.count === n, r.data);
      r = await call('/withdrawal', { token: alice });
      check(`customer sees exactly ${n} box(es), in order`, r.data.boxes.length === n && r.data.boxes.join('|') === boxes.slice(0, n).join('|'), r.data);
    }
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, count: 2, boxes } });
    r = await call('/admin/withdrawal', { token: admin });
    check('admin still keeps all four texts when only 2 are shown', r.data.count === 2 && r.data.boxes.length === 4 && r.data.boxes[3] === 'Box four text', r.data);

    console.log('Withdrawal attachments');
    const jpegB64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]).toString('base64');
    const pdfB64 = Buffer.from('%PDF-1.4\n%test\n').toString('base64');
    // Withdrawal is ON here (admin set 2 boxes above)
    r = await call('/withdrawal/files', { method: 'POST', body: { name: 'id.jpg', data: jpegB64 } });
    check('attaching needs login', r.status === 401, r.status);
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'id.jpg', data: 'data:image/jpeg;base64,' + jpegB64 } });
    check('customer attaches a photo', r.status === 201 && r.data.file.mime === 'image/jpeg' && r.data.files.length === 1, r.data);
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'form.pdf', data: pdfB64 } });
    check('customer attaches a PDF', r.status === 201 && r.data.file.mime === 'application/pdf', r.data);
    const fileId = r.data.file.id;
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'bad.pdf', data: Buffer.from('<script>alert(1)</script>').toString('base64') } });
    check('a renamed non-photo/non-PDF file is rejected', r.status === 400, r.data);
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'big.pdf', data: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(800 * 1024)]).toString('base64') } });
    check('a file over 700 KB is rejected', r.status === 400 || r.status === 413, r.data);
    r = await call('/withdrawal/files', { token: alice });
    check('customer sees their own 2 files (no contents)', r.status === 200 && r.data.files.length === 2 && !('data' in r.data.files[0]), r.data);
    r = await call('/admin/withdrawal-files', { token: alice });
    check('customer cannot open the admin attachments list', r.status === 403, r.status);
    r = await call('/admin/withdrawal-files', { token: admin });
    check('admin sees every attachment with customer and account', r.status === 200 && r.data.files.length >= 2 && r.data.files[0].user_name && r.data.files[0].account_number, r.data);
    r = await call(`/admin/withdrawal-files/${fileId}`, { token: admin });
    check('admin opens one file', r.status === 200 && /^data:application\/pdf;base64,/.test(r.data.data), r.data && r.data.mime);
    r = await call(`/admin/withdrawal-files/${fileId}`, { token: alice });
    check('customer cannot open files through the admin route', r.status === 403, r.status);
    r = await call('/admin/withdrawal-files/abc', { token: admin });
    check('a made-up file id is "not found", not an error', r.status === 404, r.status);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: false, boxes } });
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'late.jpg', data: jpegB64 } });
    check('no attaching while withdrawal is OFF', r.status === 403, r.data);
    r = await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: true, count: 2, boxes } });

    console.log('Savings plans');
    r = await call('/balance', { token: alice });
    const before = r.data.balance;
    r = await call('/savings', { token: alice });
    check('4 plans offered (1w, 2w, 3m, 6m)', r.data.plans.map((p) => p.id).join() === 'w1,w2,m3,m6', r.data.plans);
    r = await call('/savings', { method: 'POST' , body: { plan: 'w1', amount: '10' } });
    check('savings needs login', r.status === 401);
    for (const bad of [{ plan: 'x', amount: '50' }, { plan: 'w1', amount: '5' }, { plan: 'w1', amount: '-20' }, { plan: 'w1', amount: String(before / 100 + 1) }]) {
      r = await call('/savings', { method: 'POST', token: alice, body: bad });
      check(`bad savings ${JSON.stringify(bad)} rejected`, r.status === 400, r.data);
    }
    r = await call('/savings', { method: 'POST', token: alice, body: { plan: 'm3', amount: '100' } });
    check('start 3 months plan with $100', r.status === 201 && r.data.balance === before - 10000 && r.data.locked === 10000, r.data);
    r = await call('/savings', { method: 'POST', token: alice, body: { plan: 'w1', amount: '200' } });
    check('start 1 week plan with $200', r.status === 201 && r.data.locked === 30000, r.data);
    r = await call('/balance', { token: alice });
    check('balance shows available and locked', r.data.balance === before - 30000 && r.data.locked === 30000, r.data);
    r = await call('/savings', { token: alice });
    const m3 = r.data.savings.find((s) => s.plan === '3 Months');
    const w1 = r.data.savings.find((s) => s.plan === '1 Week');
    check('3 months pays 6% -> $6.00', m3.interest === 600 && m3.status === 'active', m3);
    check('1 week pays 0.5% -> $1.00', w1.interest === 100, w1);
    r = await call('/withdraw', { method: 'POST', token: alice, body: { amount: '1' } });
    check('withdraw still blocked', r.status === 403);
    // Pretend a week has passed: the 1 week plan is due, the 3 month plan is not.
    (await raw.prepare("UPDATE savings SET matures_at = ? WHERE id = ?").run(Date.now() - 1000, w1.id));
    r = await call('/balance', { token: alice });
    check('1 week plan paid back with interest', r.data.balance === before - 30000 + 20000 + 100 && r.data.locked === 10000, r.data);
    r = await call('/savings', { token: alice });
    check('paid plan marked paid, other still active',
      r.data.savings.find((s) => s.id === w1.id).status === 'paid' && r.data.savings.find((s) => s.id === m3.id).status === 'active', r.data.savings);
    r = await call('/balance', { token: alice });
    check('paying twice is impossible', r.data.balance === before - 30000 + 20000 + 100, r.data);
    r = await call('/transactions', { token: alice });
    const ty = new Set(r.data.transactions.map((t) => t.type));
    check('history shows savings_lock and savings_payout', ty.has('savings_lock') && ty.has('savings_payout'), [...ty]);
    check('savings cannot be deleted', await blockedSql("DELETE FROM savings"));

    console.log('Top up instruction + question boxes');
    r = await call('/topup', { token: alice });
    check('top up screen is OFF by default (normal amount form)', r.status === 200 && r.data.enabled === false && !('instruction' in r.data), r.data);
    r = await call('/topup');
    check('top up needs a login', r.status === 401, r.status);
    const goodQs = ['Your phone number?', 'Reference code', ''];
    r = await call('/admin/topup', { method: 'PUT', token: alice, body: { enabled: true, instruction: 'x', questions: goodQs } });
    check('a customer cannot change top up settings', r.status === 403, r.status);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: '', questions: ['', '', ''] } });
    check('cannot turn ON with no instruction and no question', r.status === 400, r.data);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: 'yes', instruction: 'x', questions: goodQs } });
    check('enabled must be true/false', r.status === 400, r.data);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'x', questions: ['only one'] } });
    check('must send exactly 3 questions', r.status === 400, r.data);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'x', questions: ['q'.repeat(201), '', ''] } });
    check('question over 200 characters refused', r.status === 400, r.data);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'x'.repeat(1001), questions: goodQs } });
    check('instruction over 1000 characters refused', r.status === 400, r.data);
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'x', questions: ['bad\u0000char', '', ''] } });
    check('hidden control characters refused in a question', r.status === 400, r.data);

    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: '  Send the amount, then answer below.  ', questions: goodQs } });
    check('admin turns top up questions ON', r.status === 200 && r.data.enabled && r.data.instruction === 'Send the amount, then answer below.', r.data);
    r = await call('/topup', { token: alice });
    check('customer sees the instruction + only the 2 written questions', r.data.enabled && r.data.instruction.startsWith('Send the amount') && r.data.questions.length === 2 && r.data.questions[1].slot === 2 && r.data.last === null, r.data);
    r = await deposit(alice, '5');
    check('amount form is closed while questions are ON', r.status === 403, r.data);

    const SYMBOLS = ['#12-34 $%^&*()_+=[]{};:,./?', '😀 +234 (801) <b>x</b> & "q" \'s\''];
    r = await call('/topup/answers', { method: 'POST', token: alice, body: { answers: [SYMBOLS[0], SYMBOLS[1], ''] } });
    check('customer saves answers with numbers + symbols', r.status === 201 && r.data.saved && r.data.last[0] === SYMBOLS[0] && r.data.last[1] === SYMBOLS[1], r.data);
    for (const [name, answers] of [['empty box', ['a', '', '']], ['not an array', 'abc'], ['wrong length', ['a', 'b']], ['too long', ['a'.repeat(301), 'b', '']], ['control char', ['a\u0007', 'b', '']], ['number not text', [1, 2, 3]]]) {
      r = await call('/topup/answers', { method: 'POST', token: alice, body: { answers } });
      check(`save refused: ${name}`, r.status === 400, r.data);
    }
    r = await call('/topup/answers', { method: 'POST', token: admin, body: { answers: ['a', 'b', ''] } });
    check('admin account cannot answer as a customer', r.status === 403, r.status);
    r = await call('/topup', { token: alice });
    check('customer sees their last answers filled in again', r.data.last && r.data.last[0] === SYMBOLS[0] && r.data.last[1] === SYMBOLS[1], r.data);
    r = await call('/admin/topup-answers', { token: alice });
    check('customer cannot read the admin answers list', r.status === 403, r.status);
    r = await call('/admin/topup-answers', { token: admin });
    const mine = r.data.answers && r.data.answers[0];
    check('admin sees the answers exactly as typed, with the questions', r.status === 200 && mine && mine.user_name === 'Alice Tester' && mine.account_number === accountNumber && mine.items.length === 2 && mine.items[0].question === 'Your phone number?' && mine.items[0].answer === SYMBOLS[0] && mine.items[1].answer === SYMBOLS[1], mine);

    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'New wording', questions: ['A different question?', 'Reference code', 'Third one'] } });
    r = await call('/topup', { token: alice });
    check('change a question: boxes update and old answers are not reused', r.data.questions.length === 3 && r.data.questions[0].text === 'A different question?' && r.data.last === null, r.data);
    r = await call('/admin/topup-answers', { token: admin });
    check('old answers keep the question text from when they were asked', r.data.answers[0].items[0].question === 'Your phone number?', r.data.answers[0]);
    let saves = 1, lastR = null;
    for (let i = 0; i < 25; i++) { lastR = await call('/topup/answers', { method: 'POST', token: alice, body: { answers: ['a' + i, 'b', 'c'] } }); if (lastR.status !== 201) break; saves++; }
    check('a customer can save at most 20 times', saves === 20 && lastR.status === 400, { saves, status: lastR.status });

    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: false, instruction: 'New wording', questions: ['A different question?', 'Reference code', 'Third one'] } });
    check('admin turns it OFF', r.status === 200 && r.data.enabled === false, r.data);
    r = await call('/topup', { token: alice });
    check('OFF: customer is back to the normal amount form', r.data.enabled === false && !('questions' in r.data), r.data);
    r = await call('/admin/topup', { token: admin });
    check('OFF keeps the admin\'s wording for next time', r.data.instruction === 'New wording' && r.data.questions[2] === 'Third one', r.data);
    r = await call('/topup/answers', { method: 'POST', token: alice, body: { answers: ['a', 'b', 'c'] } });
    check('OFF: saving answers is closed', r.status === 400, r.data);
    r = await deposit(alice, '1');
    check('OFF: the old amount form works again', r.status === 200, r.data);

    console.log('Tiers, limits and optional egg/glass details');
    const NO_DETAILS = { eggPhoto: '', eggNumber: '', glassPhoto: '', glassNumber: '' };
    const signup = async (mail, over = {}) => {
      let x = await call('/register/start', { method: 'POST', body: profile(mail, { name: 'Test ' + mail.split('@')[0], ...over }) });
      if (x.status !== 200) return { start: x };
      const code = await codeFor(mail);
      x = await call('/register/verify', { method: 'POST', body: { email: mail, code } });
      return { start: x, token: x.data && x.data.token };
    };
    const rowOf = async (mail) => (await call('/admin/users', { token: admin })).data.users.find((u) => u.email === mail);
    const setLimit = (id, body) => call(`/admin/users/${id}/limit`, { method: 'PUT', token: admin, body });
    const ALL4 = { eggPhoto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', eggNumber: 'E-9', glassPhoto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', glassNumber: 'G-9' };

    r = await call('/config');
    check('sign-up is told to ask for the optional details (feature ON by default)', r.data.tiersEnabled === true && r.data.tier1Limit === 5000000, r.data);
    r = await call('/register/start', { method: 'POST', body: profile('part@test.example', { eggPhoto: ALL4.eggPhoto, eggNumber: '', glassPhoto: '', glassNumber: '' }) });
    check('partly filled details are refused with a Tier 2 hint', r.status === 400 && /Tier 2/.test(r.data.error), r.data);
    r = await call('/register/start', { method: 'POST', body: profile('part@test.example', { eggNumber: '   ' }) });
    check('a blank number counts as missing', r.status === 400, r.data);

    const dave = 'dave@test.example';
    const D = await signup(dave, NO_DETAILS);
    check('sign up with all four details left empty works', D.start.status === 201 && D.token, D.start.data);
    r = await call('/me', { token: D.token });
    check('no details -> Tier 1 with a $50,000 limit and an upgrade offer', r.data.account.tier === 1 && r.data.account.limit === 5000000 && r.data.canUpgrade === true, r.data);
    const E = await signup('erin@test.example', {});
    r = await call('/me', { token: E.token });
    check('all four details -> Tier 2, no limit, no upgrade offer', r.data.account.tier === 2 && r.data.account.limit === null && r.data.canUpgrade === false, r.data);
    r = await deposit(E.token, '200000');
    check('Tier 2 can hold more than $50,000', r.status === 200 && r.data.balance === 20000000, r.data);

    // --- Tier 1 limit ---
    r = await deposit(D.token, '50000');
    check('Tier 1 can reach exactly $50,000', r.status === 200 && r.data.balance === 5000000, r.data);
    r = await deposit(D.token, '0.01');
    check('one cent more is refused, and the message offers Tier 2', r.status === 400 && /limit of \$50,000\.00/.test(r.data.error) && /Upgrade to Tier 2/.test(r.data.error), r.data);
    r = await call('/savings', { method: 'POST', token: D.token, body: { plan: 'w1', amount: '100' } });
    check('locking money in savings is not "adding" money', r.status === 201, r.data);
    r = await deposit(D.token, '0.01');
    check('money locked in savings still counts toward the limit', r.status === 400, r.data);
    r = await call('/savings', { token: D.token });
    const dPlan = r.data.savings[0];
    (await raw.prepare('UPDATE savings SET matures_at = ? WHERE id = ?').run(Date.now() - 1000, dPlan.id));
    r = await call('/balance', { token: D.token });
    check('savings payout (with interest) is never blocked by the limit', r.data.balance === 5000050 && r.data.locked === 0, r.data);
    const dRow = await rowOf(dave);
    check('admin list shows tier, effective limit and what the customer holds', dRow.tier === 1 && dRow.limit === 5000000 && dRow.limit_cents === null && dRow.held === 5000050, dRow);
    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber: dRow.account_number, amount: '1', reason: 'test' } });
    check('admin cannot send money past a customer\'s limit', r.status === 400 && /Raise their limit first/.test(r.data.error), r.data);

    // --- admin controls one customer ---
    r = await setLimit(dRow.id, { tier: 1, limit: '60000' });
    check('admin raises one customer\'s limit to $60,000', r.status === 200 && r.data.limit === 6000000 && r.data.limit_cents === 6000000, r.data);
    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber: dRow.account_number, amount: '5000', reason: 'test' } });
    check('...and then the admin can send money again', r.status === 200, r.data);
    r = await deposit(D.token, '5000');
    check('...but the customer cannot go past the new $60,000 either', r.status === 400 && /\$60,000\.00/.test(r.data.error), r.data);
    r = await setLimit(dRow.id, { tier: 1, limit: '100' });
    check('admin lowers it below what they hold (allowed)', r.status === 200 && r.data.limit === 10000 && r.data.held > r.data.limit, r.data);
    r = await deposit(D.token, '1');
    check('over a lowered limit: customer cannot add more', r.status === 400, r.data);
    r = await call('/admin/deduct', { method: 'POST', token: admin, body: { accountNumber: dRow.account_number, amount: '10', reason: 'test' } });
    check('...but taking money out is still allowed', r.status === 200, r.data);
    r = await call('/balance', { token: D.token });
    check('the customer keeps their money (nothing is taken back)', r.data.balance === 5500050 - 1000, r.data);
    r = await setLimit(dRow.id, { tier: 2, limit: '' });
    check('admin sets Tier 2 with no custom limit = unlimited', r.status === 200 && r.data.limit === null && r.data.limit_cents === null, r.data);
    r = await deposit(D.token, '1000');
    check('unlimited customer can add money', r.status === 200, r.data);
    r = await setLimit(dRow.id, { tier: 1, limit: null });
    check('back to Tier 1 with the normal limit', r.status === 200 && r.data.limit === 5000000, r.data);

    for (const [name, body] of [['tier 3', { tier: 3, limit: '' }], ['tier as text', { tier: '2', limit: '' }], ['limit text', { tier: 1, limit: 'abc' }], ['limit zero', { tier: 1, limit: '0' }], ['negative limit', { tier: 1, limit: '-5' }], ['limit over $1,000,000', { tier: 1, limit: '1000001' }], ['no tier', { limit: '10' }]]) {
      r = await setLimit(dRow.id, body);
      check(`limit change refused: ${name}`, r.status === 400, r.data);
    }
    r = await setLimit(999999, { tier: 1, limit: '' });
    check('unknown customer -> 404', r.status === 404, r.status);
    r = await setLimit(1, { tier: 1, limit: '' });
    check('the admin account is not a customer -> 404', r.status === 404, r.status);
    r = await call(`/admin/users/${dRow.id}/limit`, { method: 'PUT', token: D.token, body: { tier: 2, limit: '' } });
    check('a customer cannot change their own limit', r.status === 403, r.status);
    r = await call(`/admin/users/${dRow.id}/limit`, { method: 'PUT', body: { tier: 2, limit: '' } });
    check('changing a limit needs a login', r.status === 401, r.status);

    // --- admin switch: are customers asked for the details? ---
    r = await call('/admin/tiers', { token: admin });
    check('admin reads tier settings', r.status === 200 && r.data.enabled === true && r.data.tier1Limit === 5000000, r.data);
    r = await call('/admin/tiers', { token: D.token });
    check('a customer cannot read tier settings', r.status === 403, r.status);
    for (const [name, body] of [['enabled not boolean', { enabled: 'yes', tier1Limit: '1000' }], ['limit text', { enabled: true, tier1Limit: 'lots' }], ['limit zero', { enabled: true, tier1Limit: '0' }], ['limit missing', { enabled: true }]]) {
      r = await call('/admin/tiers', { method: 'PUT', token: admin, body });
      check(`tier settings refused: ${name}`, r.status === 400, r.data);
    }
    r = await call('/admin/tiers', { method: 'PUT', token: admin, body: { enabled: false, tier1Limit: '25000' } });
    check('admin turns the egg/glass question OFF and sets Tier 1 to $25,000', r.status === 200 && r.data.enabled === false && r.data.tier1Limit === 2500000, r.data);
    r = await call('/config');
    check('OFF: sign-up is told not to ask', r.data.tiersEnabled === false && r.data.tier1Limit === 2500000, r.data);
    const frank = 'frank@test.example';
    const F = await signup(frank, {});
    check('OFF: sign-up still works and ignores any details sent', F.start.status === 201, F.start.data);
    r = await call('/me', { token: F.token });
    check('OFF: new customer is Tier 1, limit $25,000, no upgrade offer', r.data.account.tier === 1 && r.data.account.limit === 2500000 && r.data.canUpgrade === false, r.data);
    const fRow = await rowOf(frank);
    check('OFF: the details that were sent were not stored', !fRow.egg_number && !fRow.glass_number, fRow);
    r = await call('/me/upgrade', { method: 'POST', token: F.token, body: ALL4 });
    check('OFF: upgrading is closed', r.status === 403, r.data);
    r = await deposit(F.token, '25000');
    check('OFF: limits still apply (can reach $25,000)', r.status === 200, r.data);
    r = await deposit(F.token, '1');
    check('OFF: over the limit is refused, with no upgrade hint', r.status === 400 && /\$25,000\.00/.test(r.data.error) && !/Upgrade/.test(r.data.error), r.data);

    // --- upgrading from inside the app ---
    r = await call('/admin/tiers', { method: 'PUT', token: admin, body: { enabled: true, tier1Limit: '50000' } });
    check('admin turns it back ON at $50,000', r.status === 200 && r.data.enabled === true && r.data.tier1Limit === 5000000, r.data);
    r = await call('/me', { token: F.token });
    check('ON again: the Tier 1 customer is offered the upgrade', r.data.canUpgrade === true && r.data.account.limit === 5000000, r.data);
    r = await call('/me/upgrade', { method: 'POST', token: undefined, body: ALL4 });
    check('upgrade needs a login', r.status === 401, r.status);
    r = await call('/me/upgrade', { method: 'POST', token: admin, body: ALL4 });
    check('the admin account cannot upgrade', r.status === 403, r.status);
    for (const [name, body] of [['nothing sent', {}], ['only the egg', { eggPhoto: ALL4.eggPhoto, eggNumber: 'E-1' }], ['photo is not a JPEG', { ...ALL4, eggPhoto: 'data:text/html;base64,AAAA' }], ['number too long', { ...ALL4, glassNumber: 'x'.repeat(41) }]]) {
      r = await call('/me/upgrade', { method: 'POST', token: F.token, body });
      check(`upgrade refused: ${name}`, r.status === 400, r.data);
    }
    r = await call('/me/upgrade', { method: 'POST', token: F.token, body: ALL4 });
    check('sending all four = Tier 2, no limit', r.status === 200 && r.data.account.tier === 2 && r.data.account.limit === null && r.data.canUpgrade === false, r.data);
    r = await deposit(F.token, '90000');
    check('after upgrading they can hold more', r.status === 200, r.data);
    r = await call('/me/upgrade', { method: 'POST', token: F.token, body: ALL4 });
    check('upgrading twice is refused', r.status === 400, r.data);
    const fRow2 = await rowOf(frank);
    check('admin can now see the details they sent', fRow2.egg_number === 'E-9' && fRow2.tier === 2, fRow2);
    r = await call('/me/egg-photo', { token: F.token });
    check('their Photo of SSN / ITIN / Tax ID was saved', r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    // a custom limit set by the admin survives an upgrade
    r = await setLimit(dRow.id, { tier: 1, limit: '70000' });
    r = await call('/me/upgrade', { method: 'POST', token: D.token, body: ALL4 });
    check('upgrade keeps the admin\'s custom limit ($70,000)', r.status === 200 && r.data.account.tier === 2 && r.data.account.limit === 7000000, r.data);
    r = await setLimit(dRow.id, { tier: 2, limit: '' });

    console.log('Forgot password');
    const resetMail = frank;
    const sentTo = (mail) => [...out.matchAll(new RegExp(`To: ${mail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\| Code: (\\d{6}) \\(password reset\\)`, 'g'))].map((m) => m[1]);
    r = await call('/password/forgot', { method: 'POST', body: { email: 'not an email' } });
    check('forgot: a badly typed email is refused', r.status === 400, r.data);
    const sameShape = (a) => Object.keys(a).sort().join();
    const unknown = await call('/password/forgot', { method: 'POST', body: { email: 'nobody-here@test.example' } });
    const known = await call('/password/forgot', { method: 'POST', body: { email: resetMail } });
    await sleep(300);
    check('forgot: unknown email gets the same answer as a real one', unknown.status === 200 && known.status === 200 && unknown.data.sent === true && sameShape(unknown.data) === sameShape(known.data), { unknown: unknown.data, known: known.data });
    check('forgot: the answer never contains the code', !('otp_code' in known.data) && !JSON.stringify(known.data).match(/\d{6}/), known.data);
    check('forgot: no email goes out for an unknown address', !out.includes('To: nobody-here@test.example'));
    check('forgot: the real customer gets exactly one code', sentTo(resetMail).length === 1, sentTo(resetMail));
    r = await call('/password/forgot', { method: 'POST', body: { email: ADMIN.email } });
    await sleep(200);
    check('forgot: the admin cannot be reset this way (same answer, no email)', r.status === 200 && r.data.sent === true && !out.includes(`To: ${ADMIN.email} | Code: `) , r.data);
    r = await call('/password/forgot', { method: 'POST', body: { email: resetMail } });
    await sleep(200);
    check('forgot: asking again too fast sends nothing new', r.status === 200 && sentTo(resetMail).length === 1, sentTo(resetMail));
    const code1 = sentTo(resetMail)[0];

    const wrongCode = code1 === '000000' ? '111111' : '000000';
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: wrongCode, newPassword: 'Brand-New-pass-1' } });
    const wrongMsg = r.data.error;
    check('reset: a wrong code is refused', r.status === 400 && /not right or has expired/.test(wrongMsg), r.data);
    r = await call('/password/reset', { method: 'POST', body: { email: 'nobody-here@test.example', code: wrongCode, newPassword: 'Brand-New-pass-1' } });
    check('reset: unknown email gets the very same message (nothing to learn)', r.status === 400 && r.data.error === wrongMsg, r.data);
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: 'abc', newPassword: 'Brand-New-pass-1' } });
    check('reset: code must be 6 digits', r.status === 400, r.data);
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code1, newPassword: 'short' } });
    check('reset: a weak new password is refused', r.status === 400, r.data);
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code1, newPassword: 'x'.repeat(73) } });
    check('reset: a 73-character password is refused', r.status === 400, r.data);
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code1, newPassword: ['array'] } });
    check('reset: a password that is not text is refused', r.status === 400, r.data);
    r = await call('/login', { method: 'POST', body: { email: resetMail, password: 'password123' } });
    check('reset: refused attempts changed nothing (old password still works)', r.status === 200, r.status);
    const oldToken = r.data.token;
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code1, newPassword: 'Brand-New-pass-1' } });
    check('reset: right code + new password works', r.status === 200 && r.data.ok === true, r.data);
    r = await call('/login', { method: 'POST', body: { email: resetMail, password: 'password123' } });
    check('reset: the old password no longer works', r.status === 401, r.status);
    r = await call('/login', { method: 'POST', body: { email: resetMail, password: 'Brand-New-pass-1' } });
    check('reset: the new password works', r.status === 200, r.status);
    r = await call('/me', { token: oldToken });
    check('reset: devices that were logged in are logged out', r.status === 401, r.status);
    r = await call('/me', { token: F.token });
    check('reset: (that includes the sign-up session)', r.status === 401, r.status);
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code1, newPassword: 'Another-pass-22' } });
    check('reset: a used code cannot be used again', r.status === 400, r.data);
    check('reset: the used code is gone from the database', !(await raw.prepare('SELECT 1 FROM password_resets WHERE email = ?').get(resetMail)));
    r = await call('/me', { token: alice });
    check('reset: other customers are not affected', r.status === 200, r.status);

    await sleep(2100);
    r = await call('/password/forgot', { method: 'POST', body: { email: resetMail } });
    await sleep(200);
    const codes2 = sentTo(resetMail);
    check('forgot: after the wait a new code is sent', codes2.length === 2, codes2);
    const code2 = codes2[1];
    for (let i = 0; i < 5; i++) await call('/password/reset', { method: 'POST', body: { email: resetMail, code: wrongCode === code2 ? '111111' : wrongCode, newPassword: 'Whatever-123' } });
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code2, newPassword: 'Whatever-123' } });
    check('reset: after 5 wrong tries even the right code is refused', r.status === 400, r.data);
    r = await call('/login', { method: 'POST', body: { email: resetMail, password: 'Brand-New-pass-1' } });
    check('reset: password unchanged after the lock', r.status === 200, r.status);

    await sleep(2100);
    r = await call('/password/forgot', { method: 'POST', body: { email: resetMail } });
    await sleep(200);
    const code3 = sentTo(resetMail)[2];
    (await raw.prepare('UPDATE password_resets SET expires_at = ? WHERE email = ?').run(Date.now() - 1000, resetMail));
    r = await call('/password/reset', { method: 'POST', body: { email: resetMail, code: code3, newPassword: 'Whatever-123' } });
    check('reset: an expired code is refused', r.status === 400 && /not right or has expired/.test(r.data.error), r.data);

    let limited = false, asks = 0;
    for (let i = 0; i < 30 && !limited; i++) {
      r = await call('/password/forgot', { method: 'POST', body: { email: `spam${i}@test.example` } });
      if (r.status === 429) limited = true; else asks++;
    }
    check('forgot: too many requests from one place are slowed down (429)', limited && asks <= 20, { limited, asks });

    console.log('Top-up requests (pending, approve, decline)');
    const aliceEmail = 'alice@test.example';
    const balOf = async (token) => (await call('/balance', { token })).data.balance;
    const aliceBefore = await balOf(alice);
    r = await call('/deposit', { method: 'POST', body: { amount: '100' } });
    check('asking to top up needs a login', r.status === 401, r.status);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '100' } });
    check('customer asks to top up $100: it is PENDING', r.status === 201 && r.data.pending === true && r.data.request.status === 'pending' && r.data.request.amount_cents === 10000, r.data);
    const req1 = r.data.request.id;
    check('no money moved yet', (await balOf(alice)) === aliceBefore);
    r = await call('/topup/requests', { token: alice });
    check('the customer sees their pending request', r.status === 200 && r.data.requests[0].id === req1 && r.data.requests[0].status === 'pending', r.data);
    r = await call('/admin/topup-requests?status=pending', { token: admin });
    const myReq = r.data.requests && r.data.requests.find((x) => x.id === req1);
    check('admin sees it: customer, account, amount', r.status === 200 && myReq && myReq.user_name === 'Alice Tester' && myReq.account_number === accountNumber && myReq.amount_cents === 10000 && r.data.pending >= 1, r.data);
    r = await call('/admin/topup-requests', { token: alice });
    check('a customer cannot open the admin list', r.status === 403, r.status);
    r = await call(`/admin/topup-requests/${req1}/approve`, { method: 'POST', token: alice, body: {} });
    check('a customer cannot approve their own top-up', r.status === 403, r.status);
    check('...and it is still pending', (await call('/admin/topup-requests?status=pending', { token: admin })).data.requests.some((x) => x.id === req1));

    for (const [name, body] of [['bad amount', { amount: 'abc' }], ['zero', { amount: '0' }], ['note too long', { note: 'n'.repeat(301) }], ['note with control character', { note: 'bad\u0007' }], ['note not text', { note: 5 }]]) {
      r = await call(`/admin/topup-requests/${req1}/approve`, { method: 'POST', token: admin, body });
      check(`approve refused: ${name}`, r.status === 400, r.data);
    }
    r = await call('/admin/topup-requests/999999/approve', { method: 'POST', token: admin, body: {} });
    check('unknown request -> 404', r.status === 404, r.status);
    check('refused approvals moved no money', (await balOf(alice)) === aliceBefore);

    r = await call(`/admin/topup-requests/${req1}/approve`, { method: 'POST', token: admin, body: { amount: '80', note: 'Received by bank transfer' } });
    check('admin changes $100 to $80, adds a detail and approves', r.status === 200 && r.data.request.status === 'approved' && r.data.request.final_cents === 8000 && r.data.new_balance === aliceBefore + 8000, r.data);
    check('the customer\'s balance went up by $80, not $100', (await balOf(alice)) === aliceBefore + 8000);
    r = await call('/transactions', { token: alice });
    check('history shows the approved top-up with the admin\'s detail', r.data.transactions.some((t) => t.type === 'deposit' && t.amount === 8000 && /Received by bank transfer/.test(t.note)), r.data.transactions.slice(0, 3));
    r = await call('/admin/logs', { token: admin });
    check('the approval is in the admin audit log', r.data.logs.some((l) => /Approved top-up/.test(l.reason) && l.new_balance === aliceBefore + 8000), r.data.logs.slice(0, 2));
    r = await call('/topup/requests', { token: alice });
    check('the customer sees: approved, with the detail', r.data.requests[0].status === 'approved' && r.data.requests[0].final_cents === 8000 && /bank transfer/.test(r.data.requests[0].note), r.data.requests[0]);
    r = await call(`/admin/topup-requests/${req1}/approve`, { method: 'POST', token: admin, body: {} });
    check('approving twice is refused (no double credit)', r.status === 409, r.data);
    r = await call(`/admin/topup-requests/${req1}/decline`, { method: 'POST', token: admin, body: {} });
    check('declining an approved request is refused', r.status === 409, r.data);
    check('still only $80 added', (await balOf(alice)) === aliceBefore + 8000);

    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '20' } });
    const req2 = r.data.request.id;
    r = await call(`/admin/topup-requests/${req2}/decline`, { method: 'POST', token: admin, body: { note: 'Payment not received' } });
    check('admin declines with a detail', r.status === 200 && r.data.request.status === 'declined' && r.data.request.note === 'Payment not received', r.data);
    check('declining moves no money', (await balOf(alice)) === aliceBefore + 8000);
    r = await call('/topup/requests', { token: alice });
    check('the customer sees: declined, with the reason', r.data.requests[0].status === 'declined' && r.data.requests[0].note === 'Payment not received', r.data.requests[0]);
    r = await call(`/admin/topup-requests/${req2}/approve`, { method: 'POST', token: admin, body: {} });
    check('a declined request cannot be approved later', r.status === 409, r.data);

    // at most 5 waiting at once
    const waiting = [];
    for (let i = 0; i < 5; i++) { r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } }); waiting.push(r.data.request.id); }
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('a customer can have at most 5 waiting', r.status === 400 && /5 top-ups waiting/.test(r.data.error), r.data);
    for (const id of waiting) await call(`/admin/topup-requests/${id}/decline`, { method: 'POST', token: admin, body: {} });
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('...and can ask again once they are decided', r.status === 201, r.data);
    await call(`/admin/topup-requests/${r.data.request.id}/decline`, { method: 'POST', token: admin, body: {} });

    // the limit is checked again at approval
    const aRow = await rowOf(aliceEmail);
    const aHeld = aRow.held;
    r = await setLimit(aRow.id, { tier: 1, limit: String((aHeld + 5000) / 100) });
    check('(setup) limit set $50 above what Alice holds', r.status === 200, r.data);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '100' } });
    check('asking for more than the limit allows is refused at once', r.status === 400 && /limit/.test(r.data.error), r.data);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '40' } });
    const req3 = r.data.request.id;
    r = await call(`/admin/topup-requests/${req3}/approve`, { method: 'POST', token: admin, body: { amount: '100' } });
    check('admin cannot approve past the limit either', r.status === 400 && /Raise their limit first/.test(r.data.error), r.data);
    r = await call(`/admin/topup-requests/${req3}/approve`, { method: 'POST', token: admin, body: {} });
    check('approving the allowed $40 works', r.status === 200, r.data);
    r = await setLimit(aRow.id, { tier: aRow.tier, limit: '' });
    check('(cleanup) Alice\'s limit back to normal', r.status === 200, r.data);

    console.log('Locks: one customer at a time');
    const locks = (id, body, token = admin) => call(`/admin/users/${id}/locks`, { method: 'PUT', token, body });
    r = await locks(aRow.id, { topup: true, withdraw: false });
    check('admin locks TOP-UP for Alice only', r.status === 200 && r.data.topup_locked === true && r.data.withdraw_locked === false, r.data);
    r = await call('/me', { token: alice });
    check('Alice\'s account shows top-up locked, withdraw open', r.data.account.topup_locked === true && r.data.account.withdraw_locked === false, r.data.account);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '10' } });
    check('locked top-up: Alice cannot ask to top up', r.status === 403 && /closed on your account/.test(r.data.error), r.data);
    r = await call('/topup/answers', { method: 'POST', token: alice, body: { answers: ['a', 'b', 'c'] } });
    check('locked top-up: she cannot send the question answers either', r.status === 403, r.data);
    r = await deposit(D.token, '1');
    check('another customer can still top up (nobody else is affected)', r.status === 200, r.data);
    r = await call('/me', { token: D.token });
    check('...and their account shows no locks', r.data.account.topup_locked === false && r.data.account.withdraw_locked === false, r.data.account);
    r = await call('/admin/send', { method: 'POST', token: admin, body: { accountNumber: accountNumber, amount: '1', reason: 'admin still can' } });
    check('the admin can still send money to a locked customer', r.status === 200, r.data);

    r = await locks(aRow.id, { topup: false, withdraw: true });
    check('admin switches: top-up open, WITHDRAW locked', r.status === 200 && r.data.topup_locked === false && r.data.withdraw_locked === true, r.data);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('top-up works again', r.status === 201, r.data);
    await call(`/admin/topup-requests/${r.data.request.id}/decline`, { method: 'POST', token: admin, body: {} });
    r = await call('/withdraw', { method: 'POST', token: alice, body: {} });
    check('locked withdraw: she gets the "closed" message', r.status === 403 && /closed on your account/.test(r.data.error), r.data);
    r = await call('/withdrawal', { token: alice });
    check('locked withdraw: she gets none of the admin\'s boxes', r.data.locked === true && r.data.enabled === false && r.data.boxes.length === 0, r.data);
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'a.jpg', data: '/9j/4AAQ' } });
    check('locked withdraw: she cannot attach files', r.status === 403, r.data);
    r = await call('/withdrawal', { token: D.token });
    check('another customer still gets the normal withdraw screen', !r.data.locked, r.data);

    r = await locks(aRow.id, { topup: true, withdraw: true });
    check('admin locks BOTH', r.status === 200 && r.data.topup_locked && r.data.withdraw_locked, r.data);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('both locked: no top-up', r.status === 403, r.data);
    const row2 = await rowOf(aliceEmail); const rowD = await rowOf(dave);
    check('admin list shows who is locked (only Alice)', row2.topup_locked === true && row2.withdraw_locked === true && rowD.topup_locked === false && rowD.withdraw_locked === false, { row2, rowD });
    for (const [name, body] of [['text instead of true/false', { topup: 'yes', withdraw: false }], ['missing field', { topup: true }], ['numbers', { topup: 1, withdraw: 0 }]]) {
      r = await locks(aRow.id, body);
      check(`lock change refused: ${name}`, r.status === 400, r.data);
    }
    r = await locks(aRow.id, { topup: false, withdraw: false }, alice);
    check('a customer cannot unlock themselves', r.status === 403, r.status);
    r = await locks(999999, { topup: true, withdraw: true });
    check('unknown customer -> 404', r.status === 404, r.status);
    r = await locks(1, { topup: true, withdraw: true });
    check('the admin account cannot be locked -> 404', r.status === 404, r.status);
    r = await locks(aRow.id, { topup: false, withdraw: false });
    check('admin unlocks both', r.status === 200 && !r.data.topup_locked && !r.data.withdraw_locked, r.data);
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('unlocked: top-up works again', r.status === 201, r.data);
    await call(`/admin/topup-requests/${r.data.request.id}/decline`, { method: 'POST', token: admin, body: {} });

    console.log('Per-customer cards (Withdraw 1/2, Top-up 1/2)');
    const putCard = (id, slot, body, token = admin) => call(`/admin/users/${id}/screens/${slot}`, { method: 'PUT', token, body });
    const card = { enabled: true, title: 'Withdraw 1', message: 'Send it to this account.', number: '0123 456 789', button: '', success_message: 'Done. It is successful.', failed_message: 'It failed. Try again.' };
    r = await putCard(aRow.id, 'withdraw1', card, alice);
    check('a customer cannot edit cards', r.status === 403, r.status);
    r = await putCard(aRow.id, 'withdraw9', card);
    check('unknown card -> 404', r.status === 404, r.status);
    r = await putCard(aRow.id, 'withdraw1', { ...card, title: 'x'.repeat(200) });
    check('too long title rejected', r.status === 400, r.data);
    r = await putCard(aRow.id, 'withdraw1', { ...card, message: 'bad\u0000text' });
    check('hidden control characters rejected', r.status === 400, r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('nothing is ON yet: Alice sees no cards', r.status === 200 && r.data.cards.length === 0, r.data);

    r = await putCard(aRow.id, 'withdraw1', card);
    check('admin turns Withdraw 1 ON for Alice', r.status === 200 && r.data.enabled === true && r.data.number === '0123 456 789', r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice sees her card (number, message, default OK button, ready)', r.data.cards.length === 1 && r.data.cards[0].number === '0123 456 789' && r.data.cards[0].button === 'OK' && r.data.cards[0].state === 'ready', r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('extra message is empty by default', r.data.cards[0].extra_message === '', r.data);
    r = await putCard(aRow.id, 'withdraw1', { ...card, extra_message: 'Upload your receipt below.' });
    check('admin saves an extra message', r.status === 200 && r.data.extra_message === 'Upload your receipt below.', r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice sees the extra message', r.data.cards[0].extra_message === 'Upload your receipt below.', r.data);
    r = await call('/screens/withdraw', { token: D.token });
    check("Dave never sees Alice's extra message", !JSON.stringify(r.data).includes('receipt'), r.data);
    r = await putCard(aRow.id, 'withdraw1', { ...card, extra_message: '' });
    check('empty again -> hidden', r.status === 200 && r.data.extra_message === '', r.data);
    r = await call('/screens/withdraw', { token: D.token });
    check('Dave sees NOTHING: cards are per customer', r.status === 200 && r.data.cards.length === 0, r.data);
    r = await call('/screens/topup', { token: alice });
    check('a Withdraw card does not appear on Top-up', r.data.cards.length === 0, r.data);
    r = await call('/screens/withdraw1/ok', { method: 'POST', token: D.token, body: { amount: '1' } });
    check('Dave cannot press a card that is not ON for him', r.status === 404, r.data);

    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '1' } });
    check('Alice presses OK -> pending', r.status === 200 && r.data.state === 'pending', r.data);
    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '1' } });
    check('pressing again while pending -> 409', r.status === 409, r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice\'s card shows pending', r.data.cards[0].state === 'pending', r.data);
    r = await call('/admin/screen-requests?status=pending', { token: admin });
    check('admin sees the pending request with the right label and number', r.data.requests.length === 1 && r.data.requests[0].label === 'Withdraw 1' && r.data.requests[0].number === '0123 456 789', r.data);
    const rq1 = r.data.requests[0];
    r = await call('/admin/topup-requests?status=pending', { token: admin });
    check('the Requests badge counts card requests', r.data.pending >= 1, r.data);
    r = await call(`/admin/screen-requests/${rq1.id}/decline`, { method: 'POST', token: alice, body: {} });
    check('a customer cannot decline', r.status === 403, r.status);
    r = await call(`/admin/screen-requests/${rq1.id}/decline`, { method: 'POST', token: admin, body: { message: 'Wrong details. Please check and try again.' } });
    check('admin declines with her own message', r.status === 200, r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice sees FAILED with the admin\'s message', r.data.cards[0].state === 'declined' && r.data.cards[0].result_message === 'Wrong details. Please check and try again.', r.data);
    r = await call(`/admin/screen-requests/${rq1.id}/approve`, { method: 'POST', token: admin, body: {} });
    check('a decided request cannot be decided again', r.status === 409, r.data);

    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '1' } });
    check('after Failed she can press again -> pending', r.status === 200 && r.data.state === 'pending', r.data);
    r = await call('/admin/screen-requests?status=pending', { token: admin });
    const rq2 = r.data.requests[0];
    check('the new request carries the card\'s default success message', rq2.default_success === 'Done. It is successful.', rq2);
    const balBefore = await balOf(alice);
    r = await call(`/admin/screen-requests/${rq2.id}/approve`, { method: 'POST', token: admin, body: { amount: '5' } });
    check('a Withdraw card cannot add money', r.status === 400, r.data);
    r = await call(`/admin/screen-requests/${rq2.id}/approve`, { method: 'POST', token: admin, body: { message: '' } });
    check('admin accepts (empty message -> uses the card\'s default)', r.status === 200, r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice sees SUCCESSFUL with the default message', r.data.cards[0].state === 'approved' && r.data.cards[0].result_message === 'Done. It is successful.', r.data);
    check('a Withdraw card moves no money', (await balOf(alice)) === balBefore);
    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '1' } });
    check('pressing after Successful -> 409', r.status === 409, r.data);

    r = await call(`/admin/users/${aRow.id}/screens/withdraw1/reset`, { method: 'POST', token: admin });
    check('admin resets the card -> ready again', r.status === 200 && r.data.state === 'ready', r.data);
    r = await call('/screens/withdraw', { token: alice });
    check('Alice sees it ready again', r.data.cards[0].state === 'ready', r.data);

    // Two different customers, two different cards, no mixing.
    r = await putCard(rowD.id, 'topup1', { enabled: true, title: 'Top-up 1', message: 'Pay to this account', number: '9988776655', button: 'I have paid', success_message: 'Credited.', failed_message: 'Not received.' });
    check('admin sets Top-up 1 for Dave only', r.status === 200, r.data);
    r = await call('/screens/topup', { token: D.token });
    check('Dave sees his Top-up card with his own button text', r.data.cards.length === 1 && r.data.cards[0].button === 'I have paid' && r.data.cards[0].number === '9988776655', r.data);
    r = await call('/screens/topup', { token: alice });
    check('Alice does not see Dave\'s Top-up card', r.data.cards.length === 0, r.data);
    r = await call('/screens/withdraw', { token: D.token });
    check('Dave still sees no Withdraw card', r.data.cards.length === 0, r.data);
    r = await call(`/admin/users/${aRow.id}/screens`, { token: admin });
    check('Alice\'s editor shows 4 cards; Withdraw 1 has her text, Top-up 1 is empty',
      r.data.cards.length === 4 && r.data.cards[0].number === '0123 456 789' && r.data.cards.find((c) => c.slot === 'topup1').number === '', r.data);

    await call('/screens/topup1/ok', { method: 'POST', token: D.token, body: { amount: '1' } });
    r = await call('/admin/screen-requests?status=pending', { token: admin });
    const rq3 = r.data.requests.find((x) => x.slot === 'topup1');
    const daveBefore = await balOf(D.token);
    const logsBefore = (await raw.prepare('SELECT COUNT(*) AS n FROM admin_logs').get()).n;
    r = await call(`/admin/screen-requests/${rq3.id}/approve`, { method: 'POST', token: admin, body: { amount: '12.50', message: 'Added $12.50.' } });
    check('accepting a Top-up card can add money', r.status === 200 && r.data.new_balance === daveBefore + 1250, r.data);
    check('...and the audit log records it', (await raw.prepare('SELECT COUNT(*) AS n FROM admin_logs').get()).n === logsBefore + 1);
    r = await call('/screens/topup', { token: D.token });
    check('Dave sees SUCCESSFUL with the admin\'s message', r.data.cards[0].state === 'approved' && r.data.cards[0].result_message === 'Added $12.50.', r.data);

    r = await putCard(aRow.id, 'withdraw1', { ...card, enabled: false });
    r = await call('/screens/withdraw', { token: alice });
    check('turning a card OFF hides it', r.data.cards.length === 0, r.data);
    r = await putCard(aRow.id, 'withdraw1', card);
    r = await locks(aRow.id, { topup: false, withdraw: true });
    r = await call('/screens/withdraw', { token: alice });
    check('a locked customer gets no cards, only locked', r.data.locked === true && r.data.cards.length === 0, r.data);
    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '1' } });
    check('a locked customer cannot press', r.status === 403, r.data);
    r = await locks(aRow.id, { topup: false, withdraw: false });
    check('card requests cannot be deleted', await blockedSql('DELETE FROM screen_requests'));

    console.log('Amount first (Withdraw and Top-up)');
    const wAmt = (token, amount) => call('/withdraw/amount', { method: 'POST', token, body: { amount } });
    const balAlice = await balOf(alice);
    r = await wAmt(undefined, '5');
    check('the withdraw amount step needs a login', r.status === 401, r.status);
    for (const bad of ['abc', '0', '-5', '', '1.234']) {
      r = await wAmt(alice, bad);
      check(`withdraw amount ${JSON.stringify(bad)} refused`, r.status === 400, r.data);
    }
    r = await wAmt(alice, String((balAlice + 1) / 100));
    check('one cent above the balance is refused, and says why', r.status === 400 && /more than your balance/.test(r.data.error) && r.data.available_cents === balAlice, r.data);
    r = await wAmt(alice, String(balAlice / 100));
    check('exactly the whole balance is allowed', r.status === 200 && r.data.ok && r.data.amount_cents === balAlice, r.data);
    r = await wAmt(alice, '10.5');
    check('$10.50 is read as 1050 cents', r.status === 200 && r.data.amount_cents === 1050, r.data);
    check('checking an amount moves no money', (await balOf(alice)) === balAlice);
    const balDave = await balOf(D.token);
    r = await wAmt(D.token, String((balDave + 1) / 100));
    check('the balance rule uses THAT customer\'s own balance (Dave)', r.status === 400 && /more than your balance/.test(r.data.error) && r.data.available_cents === balDave, r.data);
    r = await wAmt(D.token, String(balDave / 100));
    check('...and Dave can withdraw up to his own balance', r.status === 200 && r.data.amount_cents === balDave, r.data);
    r = await locks(aRow.id, { topup: false, withdraw: true });
    r = await wAmt(alice, '5');
    check('a withdraw-locked customer cannot even start', r.status === 403 && /closed on your account/.test(r.data.error), r.data);
    await locks(aRow.id, { topup: false, withdraw: false });

    // Withdraw 2 card: the amount travels with the press
    const wCard = { enabled: true, title: 'Withdraw 2', message: 'Wait for our message.', number: '999 000', button: '', success_message: 'Paid.', failed_message: 'Failed.' };
    await putCard(aRow.id, 'withdraw2', wCard);
    for (const [name, body] of [['no amount', {}], ['text amount', { amount: 'abc' }], ['zero', { amount: '0' }], ['over the balance', { amount: String((balAlice + 1) / 100) }]]) {
      r = await call('/screens/withdraw2/ok', { method: 'POST', token: alice, body });
      check(`card press refused: ${name}`, r.status === 400, r.data);
    }
    check('refused presses left the card ready', (await call('/screens/withdraw', { token: alice })).data.cards.find((c) => c.slot === 'withdraw2').state === 'ready');
    r = await call('/screens/withdraw2/ok', { method: 'POST', token: alice, body: { amount: '12.50' } });
    check('a valid amount makes the card Pending', r.status === 200 && r.data.state === 'pending', r.data);
    r = await call('/admin/screen-requests', { token: admin });
    const wReq = r.data.requests.find((x) => x.slot === 'withdraw2' && x.user_name === 'Alice Tester');
    check('admin sees the amount Alice typed ($12.50)', wReq && wReq.asked_cents === 1250 && wReq.status === 'pending', wReq);
    await putCard(dRow.id, 'withdraw2', wCard);
    r = await call('/screens/withdraw', { token: D.token });
    check('Dave\'s own Withdraw 2 is still ready (Alice\'s pending is not his)', r.data.cards.find((c) => c.slot === 'withdraw2').state === 'ready', r.data.cards);
    r = await call('/screens/withdraw2/ok', { method: 'POST', token: D.token, body: { amount: String((balDave + 1) / 100) } });
    check('Dave\'s card press above HIS balance is refused', r.status === 400 && /more than your balance/.test(r.data.error), r.data);
    r = await call(`/admin/screen-requests/${wReq.id}/approve`, { method: 'POST', token: admin, body: { message: 'Done' } });
    check('accepting a Withdraw card never moves money', r.status === 200 && (await balOf(alice)) === balAlice, r.data);

    // Top-up 2 card: the amount travels too, and must fit under the limit
    const tCard = { ...wCard, title: 'Top-up 2', number: '111 222' };
    await putCard(aRow.id, 'topup2', tCard);
    for (const [name, body] of [['no amount', {}], ['text amount', { amount: 'abc' }]]) {
      r = await call('/screens/topup2/ok', { method: 'POST', token: alice, body });
      check(`top-up card press refused: ${name}`, r.status === 400, r.data);
    }
    const heldNow = (await rowOf(aliceEmail)).held;
    await setLimit(aRow.id, { tier: 1, limit: String((heldNow + 5000) / 100) });
    r = await call('/screens/topup2/ok', { method: 'POST', token: alice, body: { amount: '100' } });
    check('a top-up above the limit is refused before the card is used', r.status === 400 && /limit/.test(r.data.error), r.data);
    r = await call('/screens/topup2/ok', { method: 'POST', token: alice, body: { amount: '40' } });
    check('a top-up under the limit makes the card Pending', r.status === 200 && r.data.state === 'pending', r.data);
    r = await call('/admin/screen-requests', { token: admin });
    const tReq = r.data.requests.find((x) => x.slot === 'topup2' && x.user_name === 'Alice Tester');
    check('admin sees the $40.00 Alice asked to top up', tReq && tReq.asked_cents === 4000, tReq);
    r = await call(`/admin/screen-requests/${tReq.id}/approve`, { method: 'POST', token: admin, body: { amount: '40' } });
    check('admin accepts and adds that amount', r.status === 200 && r.data.new_balance === balAlice + 4000, r.data);
    await setLimit(aRow.id, { tier: aRow.tier, limit: '' });

    // Question boxes also come after the amount
    r = await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: true, instruction: 'Answer below.', questions: ['Phone?', 'Reference', ''] } });
    r = await call('/topup/answers', { method: 'POST', token: D.token, body: { answers: ['+234 801', 'REF#1', ''], amount: 'zz' } });
    check('question answers with a bad amount are refused', r.status === 400, r.data);
    r = await call('/topup/answers', { method: 'POST', token: D.token, body: { answers: ['+234 801', 'REF#1', ''], amount: '25' } });
    check('question answers are saved with the amount', r.status === 201, r.data);
    r = await call('/admin/topup-answers', { token: admin });
    check('admin sees the $25.00 next to the answers', r.data.answers[0].amount_cents === 2500 && r.data.answers[0].items[1].answer === 'REF#1', r.data.answers[0]);
    await call('/admin/topup', { method: 'PUT', token: admin, body: { enabled: false, instruction: 'Answer below.', questions: ['Phone?', 'Reference', ''] } });

    console.log('Withdraw 1 and Withdraw 2 ON together');
    const both = { enabled: true, message: 'Do this.', number: '1', button: '', success_message: 'Paid.', failed_message: 'Failed.' };
    await putCard(aRow.id, 'withdraw1', { ...both, title: 'Withdraw 1' });
    await call('/admin/users/' + aRow.id + '/screens/withdraw1/reset', { method: 'POST', token: admin, body: {} });
    await putCard(aRow.id, 'withdraw2', { ...both, title: 'Withdraw 2' });
    await call('/admin/users/' + aRow.id + '/screens/withdraw2/reset', { method: 'POST', token: admin, body: {} });
    r = await call('/screens/withdraw', { token: alice });
    check('both Withdraw cards are shown, in order, both ready', r.data.cards.length === 2 && r.data.cards[0].slot === 'withdraw1' && r.data.cards[1].slot === 'withdraw2' && r.data.cards.every((c) => c.state === 'ready'), r.data.cards);
    r = await call('/screens/withdraw1/ok', { method: 'POST', token: alice, body: { amount: '3' } });
    r = await call('/screens/withdraw', { token: alice });
    check('pressing card 1 leaves card 2 ready (they work separately)', r.data.cards[0].state === 'pending' && r.data.cards[1].state === 'ready', r.data.cards.map((c) => c.state));
    r = await call('/screens/withdraw2/ok', { method: 'POST', token: alice, body: { amount: '4' } });
    r = await call('/screens/withdraw', { token: alice });
    check('then card 2 can be sent too, with its own amount', r.data.cards.every((c) => c.state === 'pending') && r.data.cards[0].asked_cents === 300 && r.data.cards[1].asked_cents === 400, r.data.cards);
    r = await call('/screens/withdraw', { token: D.token });
    check('Dave is not affected by Alice\'s two cards', r.data.cards.every((c) => c.state === 'ready'), r.data.cards);

    console.log('Uploads on the Withdrawal screen (cards)');
    const wdBefore = (await call('/admin/withdrawal', { token: admin })).data;
    await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: false, count: wdBefore.count, boxes: wdBefore.boxes } });
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'proof.jpg', data: jpegB64 } });
    const upJpg = r.data.file && r.data.file.id;
    check('Global boxes OFF, but Alice has Withdrawal cards ON: she can upload', r.status === 201 && r.data.file.mime === 'image/jpeg', r.data);
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'form.pdf', data: pdfB64 } });
    const upPdf = r.data.file && r.data.file.id;
    check('...a PDF too', r.status === 201 && r.data.file.mime === 'application/pdf', r.data);
    r = await call('/admin/withdrawal-files', { token: admin });
    const seen = (id) => r.data.files.find((f) => f.id === id && f.user_name === 'Alice Tester' && f.account_number);
    check('both show on the admin side, with her name and account', Boolean(seen(upJpg)) && Boolean(seen(upPdf)), r.data.files.slice(0, 3));
    await putCard(aRow.id, 'withdraw1', { ...both, title: 'Withdraw 1', enabled: false });
    await putCard(aRow.id, 'withdraw2', { ...both, title: 'Withdraw 2', enabled: false });
    r = await call('/withdrawal/files', { method: 'POST', token: alice, body: { name: 'late.jpg', data: jpegB64 } });
    check('with no card ON and the boxes OFF, uploads are closed again', r.status === 403, r.data);
    await call('/admin/withdrawal', { method: 'PUT', token: admin, body: { enabled: wdBefore.enabled, count: wdBefore.count, boxes: wdBefore.boxes } });

    console.log('Admin changes their own login');
    const CUR = ADMIN.password;
    const put = (token, body) => call('/admin/credentials', { method: 'PUT', token, body });
    r = await put(undefined, { currentPassword: CUR, newPassword: 'Whatever123!' });
    check('changing the login needs a login', r.status === 401, r.status);
    r = await put(alice, { currentPassword: 'password123', newPassword: 'Whatever123!' });
    check('a customer cannot use it', r.status === 403, r.status);
    r = await put(admin, { newPassword: 'Whatever123!' });
    check('current password is required', r.status === 400, r.data);
    r = await put(admin, { currentPassword: 'wrong-password', newPassword: 'Whatever123!' });
    check('wrong current password is refused (400, not a logout)', r.status === 400 && /current password/i.test(r.data.error), r);
    r = await put(admin, { currentPassword: CUR });
    check('nothing to change is refused', r.status === 400, r.data);
    r = await put(admin, { currentPassword: CUR, email: 'not-an-email' });
    check('bad email refused', r.status === 400, r.data);
    r = await put(admin, { currentPassword: CUR, email: 'alice@test.example' });
    check('an email already used by a customer is refused', r.status === 409, r);
    r = await put(admin, { currentPassword: CUR, email: ADMIN.email.toUpperCase() });
    check('same email (any letter case) is "nothing to change"', r.status === 400, r.data);
    for (const bad of ['short7!', 'x'.repeat(73), 12345678, ['abcdefgh']]) {
      r = await put(admin, { currentPassword: CUR, newPassword: bad });
      check(`bad new password ${JSON.stringify(bad).slice(0, 14)} refused`, r.status === 400, r.data);
    }
    r = await put(admin, { currentPassword: CUR, newPassword: CUR });
    check('new password must differ from the current one', r.status === 400, r.data);
    r = await call('/admin/users', { token: admin });
    check('admin session still works after refused attempts', r.status === 200, r.status);

    // Email only
    const NEW_EMAIL = 'New.Admin@Test.Example';
    r = await put(admin, { currentPassword: CUR, email: `  ${NEW_EMAIL}  ` });
    check('admin changes email only', r.status === 200 && r.data.emailChanged && !r.data.passwordChanged && r.data.user.email === NEW_EMAIL.toLowerCase(), r.data);
    const adminAfterEmail = r.data.token;
    r = await call('/login', { method: 'POST', body: { email: ADMIN.email, password: CUR } });
    check('old email no longer logs in', r.status === 401, r.status);
    r = await call('/login', { method: 'POST', body: { email: NEW_EMAIL, password: CUR } });
    check('new email logs in (any letter case)', r.status === 200 && r.data.user.role === 'admin' && r.data.user.email === NEW_EMAIL.toLowerCase(), r.data);
    r = await call('/admin/users', { token: admin });
    check('email change keeps the current session logged in', r.status === 200, r.status);

    // Password only
    const NEW_PASS = 'BrandNew-Pass456!';
    r = await put(adminAfterEmail, { currentPassword: CUR, newPassword: NEW_PASS });
    check('admin changes password only', r.status === 200 && r.data.passwordChanged && !r.data.emailChanged, r.data);
    const adminFresh = r.data.token;
    r = await call('/admin/users', { token: admin });
    check('older logins stop working after a password change', r.status === 401, r.status);
    r = await call('/admin/users', { token: adminAfterEmail });
    check('even a login from a second ago is cut off', r.status === 401, r.status);
    r = await call('/admin/users', { token: adminFresh });
    check('the session that changed it stays logged in (fresh token)', r.status === 200, r.status);
    r = await call('/login', { method: 'POST', body: { email: NEW_EMAIL, password: CUR } });
    check('old password no longer works', r.status === 401, r.status);
    r = await call('/login', { method: 'POST', body: { email: NEW_EMAIL, password: NEW_PASS } });
    check('new password works', r.status === 200, r.status);
    r = await call('/me', { token: alice });
    check('customers are not logged out by the admin change', r.status === 200, r.status);
    r = await call('/me', { token: adminFresh });
    check('/me does not expose the token version', r.status === 200 && !('token_version' in r.data.user), r.data);

    // Both at once
    r = await put(adminFresh, { currentPassword: NEW_PASS, email: ADMIN.email, newPassword: ADMIN.password });
    check('admin changes both together (back to the originals)', r.status === 200 && r.data.emailChanged && r.data.passwordChanged, r.data);
    r = await call('/login', { method: 'POST', body: ADMIN });
    check('login works with the final email + password', r.status === 200, r.status);
    check('still exactly one admin account in the database', (await raw.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get()).n === 1);

    // Guessing the current password is rate-limited (do this last: it locks the admin out for a while)
    const lockToken = r.data.token;
    let locked = false, wrongTries = 0;
    for (let i = 0; i < 8 && !locked; i++) {
      r = await put(lockToken, { currentPassword: 'guess-' + i, newPassword: 'Whatever123!' });
      if (r.status === 429) locked = true; else wrongTries++;
    }
    check('after at most 5 wrong guesses the admin is told to wait (429)', locked && wrongTries <= 5, { locked, wrongTries });
    r = await put(lockToken, { currentPassword: ADMIN.password, newPassword: 'Whatever123!' });
    check('even the right password is blocked while locked', r.status === 429, r.status);

    console.log('Append-only protection');
    const blocked = async (sql) => { try { await raw.exec(sql); return false; } catch { return true; } };
    check('admin_logs cannot be edited', await blocked('UPDATE admin_logs SET new_balance = 1'));
    check('admin_logs cannot be deleted', await blocked('DELETE FROM admin_logs'));
    check('transactions cannot be edited', await blocked('UPDATE transactions SET amount = 1'));
    check('transactions cannot be deleted', await blocked('DELETE FROM transactions'));
    check('balance cannot go negative at database level', await blocked('UPDATE accounts SET balance = -1'));
    check('top up answers cannot be edited', await blocked('UPDATE topup_answers SET a1 = \'x\''));
    check('a decided top-up request cannot be changed', await blocked("UPDATE topup_requests SET final_cents = 1 WHERE status = 'approved'"));
    check('top-up requests cannot be deleted', await blocked('DELETE FROM topup_requests'));
    check('top up answers cannot be deleted', await blocked('DELETE FROM topup_answers'));
    await raw.close();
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
