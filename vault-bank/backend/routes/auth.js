const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, pool, createUser } = require('../db');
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
  const tiers = await getTiers();
  if (tiers.enabled && anyDetails(b)) {
    const d = validateDetails(b);
    if (d.error) return { error: d.error };
    details = d.value;
  }

  return { value: { name, email, password, age, phone, country, address, situation, ...details } };
}

function waitMessage(lastSentAt) {
  const secs = Math.max(1, Math.ceil((Number(lastSentAt) + OTP.resendMs - Date.now()) / 1000));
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
  const { error, value } = await validateSignup(req.body);
  if (error) return res.status(400).json({ error });

  const existingUser = await db.query('SELECT 1 FROM users WHERE email = $1 LIMIT 1', [value.email]);
  if (existingUser.rowCount > 0) {
    return res.status(409).json({ error: 'That email is already registered' });
  }

  const pendingRes = await db.query('SELECT last_sent_at FROM pending_registrations WHERE email = $1', [value.email]);
  const existing = pendingRes.rows[0];
  if (existing && Date.now() - Number(existing.last_sent_at) < OTP.resendMs) {
    return res.status(429).json({ error: waitMessage(existing.last_sent_at) });
  }
  record(`start:${req.ip}`, HOUR);

  const { password, ...profile } = value;
  const payload = JSON.stringify({ ...profile, passwordHash: bcrypt.hashSync(password, 10) });
  const code = newCode();
  const now = Date.now();

  await db.query(
    `INSERT INTO pending_registrations (email, payload, code_hash, attempts, expires_at, last_sent_at)
     VALUES ($1, $2, $3, 0, $4, $5)
     ON CONFLICT (email) DO UPDATE SET
       payload = EXCLUDED.payload,
       code_hash = EXCLUDED.code_hash,
       attempts = 0,
       expires_at = EXCLUDED.expires_at,
       last_sent_at = EXCLUDED.last_sent_at`,
    [value.email, payload, hashCode(value.email, code), now + OTP.ttlMs, now]
  );

  try {
    await sendOtpEmail(value.email, code, minutes());
  } catch (e) {
    console.error('Could not send email:', e.message);
    await db.query('DELETE FROM pending_registrations WHERE email = $1', [value.email]);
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
  const { rows } = await db.query('SELECT last_sent_at FROM pending_registrations WHERE email = $1', [email]);
  const row = rows[0];
  if (!row) return res.status(400).json({ error: 'No sign-up in progress for that email. Please start again.' });
  if (Date.now() - Number(row.last_sent_at) < OTP.resendMs) {
    return res.status(429).json({ error: waitMessage(row.last_sent_at) });
  }
  record(`resend:${req.ip}`, HOUR);

  const code = newCode();
  const now = Date.now();
  await db.query(
    'UPDATE pending_registrations SET code_hash = $1, attempts = 0, expires_at = $2, last_sent_at = $3 WHERE email = $4',
    [hashCode(email, code), now + OTP.ttlMs, now, email]
  );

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
router.post('/register/verify', async (req, res) => {
  if (tooMany(`verify:${req.ip}`, 30, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  record(`verify:${req.ip}`, 15 * 60 * 1000);

  const email = emailOf(req.body);
  const code = String(req.body.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code' });

  const { rows } = await db.query('SELECT * FROM pending_registrations WHERE email = $1', [email]);
  const row = rows[0];
  if (!row) return res.status(400).json({ error: 'No sign-up in progress for that email. Please start again.' });
  if (Date.now() > Number(row.expires_at)) {
    return res.status(400).json({ error: 'That code has expired. Request a new one.' });
  }
  if (Number(row.attempts) >= OTP.maxAttempts) {
    return res.status(429).json({ error: 'Too many wrong codes. Request a new code.' });
  }

  if (!sameHash(hashCode(email, code), row.code_hash)) {
    await db.query('UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = $1', [email]);
    const left = OTP.maxAttempts - Number(row.attempts) - 1;
    return res.status(400).json({
      error: left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Request a new code.',
    });
  }

  const existingUser = await db.query('SELECT 1 FROM users WHERE email = $1 LIMIT 1', [email]);
  if (existingUser.rowCount > 0) {
    await db.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
    return res.status(409).json({ error: 'That email is already registered' });
  }

  const data = JSON.parse(row.payload);
  const user = await createUser({ ...data, role: 'user' });
  await db.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
  res.status(201).json({ token: await sign(user.id), user });
});

// ---------- Forgot password ----------
router.post('/password/forgot', async (req, res) => {
  if (tooMany(`forgot:${req.ip}`, 20, HOUR)) {
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }
  if (!captchaPassed(req, res)) return;
  const email = emailOf(req.body);
  if (!EMAIL_RE.test(email) || email.length > 120) return res.status(400).json({ error: 'Enter a valid email' });
  record(`forgot:${req.ip}`, HOUR);

  const userRes = await db.query("SELECT id FROM users WHERE email = $1 AND role = 'user'", [email]);
  const user = userRes.rows[0];
  let shownCode = SHOW_CODE && !user ? newCode() : null;
  if (user && !tooMany(`forgot-email:${email}`, 5, HOUR)) {
    const resetRes = await db.query('SELECT last_sent_at FROM password_resets WHERE email = $1', [email]);
    const row = resetRes.rows[0];
    if (!row || Date.now() - Number(row.last_sent_at) >= OTP.resendMs) {
      record(`forgot-email:${email}`, HOUR);
      const code = newCode();
      if (SHOW_CODE) shownCode = code;
      const now = Date.now();
      await db.query(
        `INSERT INTO password_resets (email, code_hash, attempts, expires_at, last_sent_at)
         VALUES ($1, $2, 0, $3, $4)
         ON CONFLICT (email) DO UPDATE SET
           code_hash = EXCLUDED.code_hash,
           attempts = 0,
           expires_at = EXCLUDED.expires_at,
           last_sent_at = EXCLUDED.last_sent_at`,
        [email, hashCode(`reset:${email}`, code), now + OTP.ttlMs, now]
      );
      // Sent in the background so the answer takes the same time either way.
      sendResetEmail(email, code, minutes()).catch((e) => console.error('Could not send reset email:', e.message));
    }
  }
  res.json({ sent: true, expires_in: OTP.ttlMs / 1000, resend_in: OTP.resendMs / 1000, ...(shownCode ? { otp_code: shownCode } : {}) });
});

// Step 2: the emailed code plus a new password. Every failure gets the same message.
router.post('/password/reset', async (req, res) => {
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
  const { rows } = await db.query('SELECT * FROM password_resets WHERE email = $1', [email]);
  const row = rows[0];
  if (!row || Date.now() > Number(row.expires_at)) return res.status(400).json({ error: BAD });
  if (Number(row.attempts) >= OTP.maxAttempts) {
    await db.query('DELETE FROM password_resets WHERE email = $1', [email]);
    return res.status(400).json({ error: BAD });
  }
  if (!sameHash(hashCode(`reset:${email}`, code), row.code_hash)) {
    if (Number(row.attempts) + 1 >= OTP.maxAttempts) {
      await db.query('DELETE FROM password_resets WHERE email = $1', [email]);
    } else {
      await db.query('UPDATE password_resets SET attempts = attempts + 1 WHERE email = $1', [email]);
    }
    return res.status(400).json({ error: BAD });
  }

  const userRes = await db.query("SELECT id FROM users WHERE email = $1 AND role = 'user'", [email]);
  const user = userRes.rows[0];
  if (!user) {
    await db.query('DELETE FROM password_resets WHERE email = $1', [email]);
    return res.status(400).json({ error: BAD });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const newHash = await bcrypt.hash(newPassword, 10);
    // The version bump logs out every device that was signed in with the old password.
    await client.query(
      'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2',
      [newHash, user.id]
    );
    await client.query('DELETE FROM password_resets WHERE email = $1', [email]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  res.json({ ok: true });
});

router.post('/login', async (req, res) => {
  if (tooMany(`login:${req.ip}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }
  if (!captchaPassed(req, res)) return;

  const email = emailOf(req.body);
  const password = String(req.body.password || '');
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
  const row = rows[0];

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    record(`login:${req.ip}`, 15 * 60 * 1000);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const { password_hash, token_version, egg_photo, glass_photo, ...user } = row;
  res.json({ token: await sign(row.id), user });
});

module.exports = router;