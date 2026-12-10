const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, createUser } = require('../db');
const { SECRET, OTP, INVITE_CODE } = require('../config');
const { sendOtpEmail } = require('../mailer');
const { tooMany, record } = require('../limiter');

const router = express.Router();
const sign = (id) => jwt.sign({ id }, SECRET, { expiresIn: '12h' });

const SITUATIONS = ['Student', 'Employed', 'Self-employed', 'Unemployed', 'Retired', 'Other'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR = 60 * 60 * 1000;

// Demo helper: when OTP_ON_SCREEN=true the code is also returned to the app and shown on screen,
// so the demo works before you set up an email service. Leave it off for a real launch.
const SHOW_CODE = process.env.OTP_ON_SCREEN === 'true';

const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
const hashCode = (email, code) => crypto.createHmac('sha256', SECRET).update(`${email}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const emailOf = (body) => String(body.email || '').trim().toLowerCase();
const digest = (s) => crypto.createHash('sha256').update(String(s ?? '').trim()).digest();
const inviteOk = (given) => crypto.timingSafeEqual(digest(given), digest(INVITE_CODE));
const minutes = () => Math.round(OTP.ttlMs / 60000);

function validateSignup(b) {
  const name = String(b.name || '').trim();
  const email = emailOf(b);
  const password = String(b.password || '');
  const age = Number(b.age);
  const phone = String(b.phone || '').trim();
  const country = String(b.country || '').trim();
  const address = String(b.address || '').trim();
  const situation = String(b.situation || '').trim();

  if (name.length < 2 || name.length > 80) return { error: 'Enter your full name' };
  if (!EMAIL_RE.test(email) || email.length > 120) return { error: 'Enter a valid email' };
  if (!Number.isInteger(age) || age < 18 || age > 120) return { error: 'You must be 18 or older to open an account' };
  if (!/^\+?[0-9 ()-]{7,20}$/.test(phone)) return { error: 'Enter a valid phone number' };
  if (country.length < 2 || country.length > 60) return { error: 'Enter your country' };
  if (address.length < 5 || address.length > 200) return { error: 'Enter your address' };
  if (!SITUATIONS.includes(situation)) return { error: 'Choose your current situation' };
  if (password.length < 8 || password.length > 72) return { error: 'Password must be 8 to 72 characters' };

  return { value: { name, email, password, age, phone, country, address, situation } };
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
  if (INVITE_CODE) {
    if (tooMany(`invite:${req.ip}`, 10, HOUR)) {
      return res.status(429).json({ error: 'Too many wrong invite codes. Try again later.' });
    }
    if (!inviteOk(req.body.inviteCode)) {
      record(`invite:${req.ip}`, HOUR);
      return res.status(403).json({ error: 'That invite code is not valid' });
    }
  }
  const { error, value } = validateSignup(req.body);
  if (error) return res.status(400).json({ error });

  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(value.email)) {
    return res.status(409).json({ error: 'That email is already registered' });
  }
  const existing = db.prepare('SELECT last_sent_at FROM pending_registrations WHERE email = ?').get(value.email);
  if (existing && Date.now() - existing.last_sent_at < OTP.resendMs) {
    return res.status(429).json({ error: waitMessage(existing.last_sent_at) });
  }
  record(`start:${req.ip}`, HOUR);

  const { password, ...profile } = value;
  const payload = JSON.stringify({ ...profile, passwordHash: bcrypt.hashSync(password, 10) });
  const code = newCode();
  const now = Date.now();

  db.prepare(
    `INSERT INTO pending_registrations (email, payload, code_hash, attempts, expires_at, last_sent_at)
     VALUES (?, ?, ?, 0, ?, ?)
     ON CONFLICT(email) DO UPDATE SET payload = excluded.payload, code_hash = excluded.code_hash,
       attempts = 0, expires_at = excluded.expires_at, last_sent_at = excluded.last_sent_at`
  ).run(value.email, payload, hashCode(value.email, code), now + OTP.ttlMs, now);

  try {
    await sendOtpEmail(value.email, code, minutes());
  } catch (e) {
    console.error('Could not send email:', e.message);
    db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(value.email);
    return res.status(502).json({ error: 'We could not send the email. Please try again.' });
  }

  res.json({
    email: value.email,
    expires_in: OTP.ttlMs / 1000,
    resend_in: OTP.resendMs / 1000,
    ...(SHOW_CODE ? { demo_code: code } : {}),
  });
});

// Send a fresh code for a sign-up already in progress.
router.post('/register/resend', async (req, res) => {
  const email = emailOf(req.body);
  if (tooMany(`resend:${req.ip}`, 10, HOUR)) {
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }
  const row = db.prepare('SELECT last_sent_at FROM pending_registrations WHERE email = ?').get(email);
  if (!row) return res.status(400).json({ error: 'No sign-up in progress for that email. Please start again.' });
  if (Date.now() - row.last_sent_at < OTP.resendMs) {
    return res.status(429).json({ error: waitMessage(row.last_sent_at) });
  }
  record(`resend:${req.ip}`, HOUR);

  const code = newCode();
  const now = Date.now();
  db.prepare(
    'UPDATE pending_registrations SET code_hash = ?, attempts = 0, expires_at = ?, last_sent_at = ? WHERE email = ?'
  ).run(hashCode(email, code), now + OTP.ttlMs, now, email);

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
    ...(SHOW_CODE ? { demo_code: code } : {}),
  });
});

// Step 2: the person types the code from their email. Right code = account created and logged in.
router.post('/register/verify', (req, res) => {
  if (tooMany(`verify:${req.ip}`, 30, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  record(`verify:${req.ip}`, 15 * 60 * 1000);

  const email = emailOf(req.body);
  const code = String(req.body.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code' });

  const row = db.prepare('SELECT * FROM pending_registrations WHERE email = ?').get(email);
  if (!row) return res.status(400).json({ error: 'No sign-up in progress for that email. Please start again.' });
  if (Date.now() > row.expires_at) {
    return res.status(400).json({ error: 'That code has expired. Request a new one.' });
  }
  if (row.attempts >= OTP.maxAttempts) {
    return res.status(429).json({ error: 'Too many wrong codes. Request a new code.' });
  }

  if (!sameHash(hashCode(email, code), row.code_hash)) {
    db.prepare('UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?').run(email);
    const left = OTP.maxAttempts - row.attempts - 1;
    return res.status(400).json({
      error: left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Request a new code.',
    });
  }

  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
    return res.status(409).json({ error: 'That email is already registered' });
  }

  const data = JSON.parse(row.payload);
  const user = createUser({ ...data, role: 'user' });
  db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
  res.status(201).json({ token: sign(user.id), user });
});

router.post('/login', (req, res) => {
  if (tooMany(`login:${req.ip}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }

  const email = emailOf(req.body);
  const password = String(req.body.password || '');
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    record(`login:${req.ip}`, 15 * 60 * 1000);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  res.json({
    token: sign(row.id),
    user: { id: row.id, name: row.name, email: row.email, role: row.role },
  });
});

module.exports = router;
