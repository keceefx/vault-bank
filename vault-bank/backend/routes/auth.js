const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, atomic, createUser } = require('../db');
const { SECRET, OTP, INVITE_CODE } = require('../config');
const { sendOtpEmail, sendResetEmail } = require('../mailer');
const { getTiers, anyDetails, validateDetails } = require('../tiers');
const { findCountry, checkPhone } = require('../countries');
const { tooMany, record } = require('../limiter');
const { ENABLED: CAPTCHA_ON, createCaptcha, verifyCaptcha } = require('../captcha');

const router = express.Router();
const { sign } = require('../tokens');

const SITUATIONS = ['Student', 'Employed', 'Self-employed', 'Unemployed', 'Retired', 'Other'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR = 60 * 60 * 1000;

// When OTP_ON_SCREEN=true the code is also returned to the app and shown on screen,
// so sign-up works before an email service is set up. Leave it off for a real launch.
const SHOW_CODE = process.env.OTP_ON_SCREEN === 'true';

// Security picture check. Returns true when it is fine to carry on; otherwise it has already sent the error.
function captchaPassed(req, res) {
  if (!CAPTCHA_ON) return true;
  const key = `captcha:${req.ip}`;
  if (tooMany(key, 30, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many wrong security checks. Try again in a few minutes.' });
    return false;
  }
  if (!verifyCaptcha(req.body.captchaId, req.body.captchaAnswer)) {
    record(key, 15 * 60 * 1000);
    res.status(400).json({ error: 'The security check was wrong or expired. Please try the new one.' });
    return false;
  }
  return true;
}

// A new security picture. The answer never leaves the server.
router.get('/captcha', (req, res) => {
  if (!CAPTCHA_ON) return res.json({ disabled: true });
  if (tooMany(`captchaimg:${req.ip}`, 60, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many requests. Try again in a few minutes.' });
  }
  record(`captchaimg:${req.ip}`, 15 * 60 * 1000);
  res.set('Cache-Control', 'no-store');
  res.json(createCaptcha());
});

const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
const hashCode = (email, code) => crypto.createHmac('sha256', SECRET).update(`${email}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const emailOf = (body) => String(body.email || '').trim().toLowerCase();
const digest = (s) => crypto.createHash('sha256').update(String(s ?? '').trim()).digest();
const inviteOk = (given) => crypto.timingSafeEqual(digest(given), digest(INVITE_CODE));
const minutes = () => Math.round(OTP.ttlMs / 60000);

async function validateSignup(b) {
  const name = String(b.name || '').trim();
  const email = emailOf(b);
  const password = String(b.password || '');
  const age = Number(b.age);
  const countryRow = findCountry(b.country);
  const address = String(b.address || '').trim();
  const situation = String(b.situation || '').trim();

  if (name.length < 2 || name.length > 80) return { error: 'Enter your full name' };
  if (!EMAIL_RE.test(email) || email.length > 120) return { error: 'Enter a valid email' };
  if (!Number.isInteger(age) || age < 18 || age > 120) return { error: 'You must be 18 or older to open an account' };
  if (!countryRow) return { error: 'Choose your country from the list' };
  // The phone has its own country picker (people living abroad keep their home number), so the app sends phoneCountry too.
  // Older apps do not send phoneCountry: then the code in the number decides (and a number without a code is read as the home country's).
  const ph = checkPhone(b.phone, b.phoneCountry || (String(b.phone || '').trim().startsWith('+') ? undefined : countryRow.iso));
  if (ph.error) return { error: ph.error };
  const phone = ph.phone;
  const country = countryRow.name;
  if (address.length < 5 || address.length > 200) return { error: 'Enter your address' };
  if (!SITUATIONS.includes(situation)) return { error: 'Choose your current situation' };
  if (password.length < 8 || password.length > 72) return { error: 'Password must be 8 to 72 characters' };

  // The egg/glass details are optional. All four filled in = Tier 2 (no limit); left empty = Tier 1 (limited).
  // If the admin has turned the tier feature off, customers are not asked, so anything sent is ignored.
  let details = { eggPhoto: '', eggNumber: '', glassPhoto: '', glassNumber: '' };
  if ((await getTiers()).enabled && anyDetails(b)) {
    const d = validateDetails(b);
    if (d.error) return { error: d.error };
    details = d.value;
  }

  return { value: { name, email, password, age, phone, country, address, situation, ...details } };
}

function waitMessage(lastSentAt) {
  const secs = Math.max(1, Math.ceil((lastSentAt + OTP.resendMs - Date.now()) / 1000));
  return `Please wait ${secs} seconds before asking for another code`;
}

// Step 1 of sign-up: check the details, save them as "pending", and email a 6-digit code.
// No account is created yet, and the role is never read from the request.
router.post('/register/start', async (req, res) => {
  if (tooMany(`start:${req.ip}`, 10, HOUR)) {
    return res.status(429).json({ error: 'Too many sign-up attempts. Try again later.' });
  }
  if (!captchaPassed(req, res)) return;
  if (INVITE_CODE) {
    if (tooMany(`invite:${req.ip}`, 10, HOUR)) {
      return res.status(429).json({ error: 'Too many wrong invite codes. Try again later.' });
    }
    if (!inviteOk(req.body.inviteCode)) {
      record(`invite:${req.ip}`, HOUR);
      return res.status(403).json({ error: 'That invite code is not valid' });
    }
  }
  const { error, value } = (await validateSignup(req.body));
  if (error) return res.status(400).json({ error });

  const saved = await db.transaction(async () => {
    if ((await db.prepare('SELECT 1 FROM users WHERE email = ?').get(value.email))) {
      return { status: 409, error: 'That email is already registered' };
    }
    const existing = (await db.prepare('SELECT last_sent_at FROM pending_registrations WHERE email = ?').get(value.email));
    if (existing && Date.now() - existing.last_sent_at < OTP.resendMs) {
      return { status: 429, error: waitMessage(existing.last_sent_at) };
    }
    record(`start:${req.ip}`, HOUR);

    const { password, ...profile } = value;
    const payload = JSON.stringify({ ...profile, passwordHash: bcrypt.hashSync(password, 10) });
    const newOne = newCode();
    const now = Date.now();

    await db.prepare(
      `INSERT INTO pending_registrations (email, payload, code_hash, attempts, expires_at, last_sent_at)
       VALUES (?, ?, ?, 0, ?, ?)
       ON CONFLICT(email) DO UPDATE SET payload = excluded.payload, code_hash = excluded.code_hash,
         attempts = 0, expires_at = excluded.expires_at, last_sent_at = excluded.last_sent_at`
    ).run(value.email, payload, hashCode(value.email, newOne), now + OTP.ttlMs, now);
    return { code: newOne };
  })();
  if (saved.error) return res.status(saved.status).json({ error: saved.error });
  const { code } = saved;

  try {
    await sendOtpEmail(value.email, code, minutes());
  } catch (e) {
    console.error('Could not send email:', e.message);
    await db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(value.email);
    return res.status(502).json({ error: 'We could not send the email. Please try again.' });
  }

  res.json({
    email: value.email,
    expires_in: OTP.ttlMs / 1000,
    resend_in: OTP.resendMs / 1000,
    ...(SHOW_CODE ? { otp_code: code } : {}),
  });
});

// Send a fresh code for a sign-up already in progress.
router.post('/register/resend', async (req, res) => {
  const email = emailOf(req.body);
  if (tooMany(`resend:${req.ip}`, 10, HOUR)) {
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }
  const saved = await db.transaction(async () => {
    const row = (await db.prepare('SELECT last_sent_at FROM pending_registrations WHERE email = ?').get(email));
    if (!row) return { status: 400, error: 'No sign-up in progress for that email. Please start again.' };
    if (Date.now() - row.last_sent_at < OTP.resendMs) {
      return { status: 429, error: waitMessage(row.last_sent_at) };
    }
    record(`resend:${req.ip}`, HOUR);

    const newOne = newCode();
    const now = Date.now();
    await db.prepare(
      'UPDATE pending_registrations SET code_hash = ?, attempts = 0, expires_at = ?, last_sent_at = ? WHERE email = ?'
    ).run(hashCode(email, newOne), now + OTP.ttlMs, now, email);
    return { code: newOne };
  })();
  if (saved.error) return res.status(saved.status).json({ error: saved.error });
  const { code } = saved;

  try {
    await sendOtpEmail(email, code, minutes());
  } catch (e) {
    console.error('Could not send email:', e.message);
    return res.status(502).json({ error: 'We could not send the email. Please try again.' });
  }
  res.json({
    email,
    expires_in: OTP.ttlMs / 1000,
    resend_in: OTP.resendMs / 1000,
    ...(SHOW_CODE ? { otp_code: code } : {}),
  });
});

// Step 2: the person types the code from their email. Right code = account created and logged in.
router.post('/register/verify', atomic(async (req, res) => {
  if (tooMany(`verify:${req.ip}`, 30, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  record(`verify:${req.ip}`, 15 * 60 * 1000);

  const email = emailOf(req.body);
  const code = String(req.body.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code' });

  const row = (await db.prepare('SELECT * FROM pending_registrations WHERE email = ?').get(email));
  if (!row) return res.status(400).json({ error: 'No sign-up in progress for that email. Please start again.' });
  if (Date.now() > row.expires_at) {
    return res.status(400).json({ error: 'That code has expired. Request a new one.' });
  }
  if (row.attempts >= OTP.maxAttempts) {
    return res.status(429).json({ error: 'Too many wrong codes. Request a new code.' });
  }

  if (!sameHash(hashCode(email, code), row.code_hash)) {
    await db.prepare('UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?').run(email);
    const left = OTP.maxAttempts - row.attempts - 1;
    return res.status(400).json({
      error: left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Request a new code.',
    });
  }

  if ((await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email))) {
    await db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
    return res.status(409).json({ error: 'That email is already registered' });
  }

  const data = JSON.parse(row.payload);
  const user = (await createUser({ ...data, role: 'user' }));
  await db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
  res.status(201).json({ token: (await sign(user.id)), user });
}));

// ---------- Forgot password ----------
// Step 1: the customer types their email. We always answer the same way, whether or not an account exists,
// so nobody can use this page to find out who has an account. The code is only ever emailed, never shown on screen
// (showing it would let anyone reset anyone's password). Admins do not use this: they change their login in the admin page.
router.post('/password/forgot', atomic(async (req, res) => {
  if (tooMany(`forgot:${req.ip}`, 20, HOUR)) {
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }
  if (!captchaPassed(req, res)) return;
  const email = emailOf(req.body);
  if (!EMAIL_RE.test(email) || email.length > 120) return res.status(400).json({ error: 'Enter a valid email' });
  record(`forgot:${req.ip}`, HOUR);

  const user = (await db.prepare("SELECT id FROM users WHERE email = ? AND role = 'user'").get(email));
  // Test mode (OTP_ON_SCREEN=true) shows the code on screen. An email with no account gets a made-up code
  // that will not work, so the screen never reveals which emails have accounts.
  let shownCode = SHOW_CODE && !user ? newCode() : null;
  if (user && !tooMany(`forgot-email:${email}`, 5, HOUR)) {
    const row = (await db.prepare('SELECT last_sent_at FROM password_resets WHERE email = ?').get(email));
    if (!row || Date.now() - row.last_sent_at >= OTP.resendMs) {
      record(`forgot-email:${email}`, HOUR);
      const code = newCode();
      if (SHOW_CODE) shownCode = code;
      const now = Date.now();
      await db.prepare(
        `INSERT INTO password_resets (email, code_hash, attempts, expires_at, last_sent_at) VALUES (?, ?, 0, ?, ?)
         ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0,
           expires_at = excluded.expires_at, last_sent_at = excluded.last_sent_at`
      ).run(email, hashCode(`reset:${email}`, code), now + OTP.ttlMs, now);
      // Sent in the background so the answer takes the same time either way.
      sendResetEmail(email, code, minutes()).catch((e) => console.error('Could not send reset email:', e.message));
    }
  }
  res.json({ sent: true, expires_in: OTP.ttlMs / 1000, resend_in: OTP.resendMs / 1000, ...(shownCode ? { otp_code: shownCode } : {}) });
}));

// Step 2: the emailed code plus a new password. Every failure gets the same message.
router.post('/password/reset', atomic(async (req, res) => {
  if (tooMany(`reset:${req.ip}`, 30, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  record(`reset:${req.ip}`, 15 * 60 * 1000);

  const email = emailOf(req.body);
  const code = String(req.body.code || '').trim();
  const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code' });
  if (newPassword.length < 8 || newPassword.length > 72) return res.status(400).json({ error: 'Password must be 8 to 72 characters' });

  const BAD = 'That code is not right or has expired. Check it, or ask for a new one.';
  const row = (await db.prepare('SELECT * FROM password_resets WHERE email = ?').get(email));
  if (!row || Date.now() > row.expires_at) return res.status(400).json({ error: BAD });
  if (row.attempts >= OTP.maxAttempts) {
    await db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
    return res.status(400).json({ error: BAD });
  }
  if (!sameHash(hashCode(`reset:${email}`, code), row.code_hash)) {
    if (row.attempts + 1 >= OTP.maxAttempts) await db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
    else await db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE email = ?').run(email);
    return res.status(400).json({ error: BAD });
  }

  const user = (await db.prepare("SELECT id FROM users WHERE email = ? AND role = 'user'").get(email));
  if (!user) {
    await db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
    return res.status(400).json({ error: BAD });
  }
  await db.transaction(async () => {
    // The version bump logs out every device that was signed in with the old password.
    await db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?')
      .run(bcrypt.hashSync(newPassword, 10), user.id);
    await db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
  })();
  res.json({ ok: true });
}));

router.post('/login', async (req, res) => {
  if (tooMany(`login:${req.ip}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  if (!captchaPassed(req, res)) return;

  const email = emailOf(req.body);
  const password = String(req.body.password || '');
  const row = (await db.prepare('SELECT * FROM users WHERE email = ?').get(email));

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    record(`login:${req.ip}`, 15 * 60 * 1000);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  res.json({
    token: (await sign(row.id)),
    user: { id: row.id, name: row.name, email: row.email, role: row.role },
  });
});

module.exports = router;
