// Runs the real server against a throwaway database and checks every rule.
// Email codes are read from the server's terminal output (development mode).
// Usage: npm test
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const PORT = 3100 + Math.floor(Math.random() * 500);
const DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nuvpay-test-')), 'test.db');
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
    check('missing egg photo rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { glassPhoto: '' }) });
    check('missing glass photo rejected', r.status === 400);
    r = await call('/register/start', { method: 'POST', body: profile(email, { eggPhoto: 'data:text/html;base64,AAAA' }) });
    check('non-photo rejected', r.status === 400);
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
    check('the code is NOT returned by the API by default', r.data.otp_code === undefined, r.data);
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
    r = await call('/me', { token: alice });
    check('egg number saved', r.status === 200 && r.data.user.egg_number === 'E-4821' && r.data.user.glass_number === 'G-100', r.data);
    r = await call('/me/glass-photo', { token: alice });
    check('customer sees own glass photo', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    r = await call('/me/egg-photo', { token: alice });
    check('customer sees own egg photo', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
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

    r = await call(`/admin/users/${row.id}/egg-photo`, { token: admin });
    check('admin sees customer egg photo', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
    r = await call(`/admin/users/${row.id}/glass-photo`, { token: admin });
    check('admin sees customer glass photo', r.status === 200 && r.data.photo && r.data.photo.startsWith('data:image/jpeg'), r.data);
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
    check('3 admin actions logged', r.data.logs.length === 3, r.data.logs.length);
    const last = r.data.logs[0];
    check('latest log has old/new balance', last.old_balance === 10500 && last.new_balance === 50000, last);

    const blockedSql = (sql) => { try { raw.exec(sql); return false; } catch { return true; } };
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
    raw.prepare("UPDATE savings SET matures_at = ? WHERE id = ?").run(Date.now() - 1000, w1.id);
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
    check('savings cannot be deleted', blockedSql("DELETE FROM savings"));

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
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '5' } });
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
    r = await call('/deposit', { method: 'POST', token: alice, body: { amount: '1' } });
    check('OFF: the old amount form works again', r.status === 200, r.data);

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
    check('still exactly one admin account in the database', raw.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n === 1);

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
    const blocked = (sql) => { try { raw.exec(sql); return false; } catch { return true; } };
    check('admin_logs cannot be edited', blocked('UPDATE admin_logs SET new_balance = 1'));
    check('admin_logs cannot be deleted', blocked('DELETE FROM admin_logs'));
    check('transactions cannot be edited', blocked('UPDATE transactions SET amount = 1'));
    check('transactions cannot be deleted', blocked('DELETE FROM transactions'));
    check('balance cannot go negative at database level', blocked('UPDATE accounts SET balance = -1'));
    check('top up answers cannot be edited', blocked('UPDATE topup_answers SET a1 = \'x\''));
    check('top up answers cannot be deleted', blocked('DELETE FROM topup_answers'));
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
