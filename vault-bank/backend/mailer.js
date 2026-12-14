require('./config');
const nodemailer = require('nodemailer');

const smtpConfigured = Boolean(process.env.SMTP_HOST);

if (!smtpConfigured && process.env.NODE_ENV === 'production' && process.env.OTP_ON_SCREEN !== 'true') {
  console.error('SMTP_HOST (and the other SMTP_* settings) must be set when NODE_ENV=production, or no one can get a code.');
  process.exit(1);
}

const transporter = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true', // true for port 465
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  : null;

const rawSender = () => process.env.SMTP_FROM || process.env.MAIL_FROM || process.env.SMTP_USER || '';

const fromAddress = () => {
  const sender = rawSender().trim();
  if (!sender) return '(not set)';
  if (sender.includes('<') && sender.includes('>')) return sender;
  return `"Nuvpay" <${sender}>`;
};

// Sends the sign-up code. With no SMTP settings (local development only),
// the code is printed in the server terminal instead of being emailed.
async function sendOtpEmail(to, code, minutes) {
  if (!transporter) {
    console.log(`[DEV EMAIL] To: ${to} | Code: ${code}`);
    return;
  }
  await transporter.sendMail({
    from: fromAddress(),
    to,
    subject: `Your Nuvpay code: ${code}`,
    text:
      `Your Nuvpay verification code is ${code}.\n` +
      `It expires in ${minutes} minutes. If you did not try to sign up, ignore this email.`,
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:420px">` +
      `<h2 style="color:#1f2730;margin:0 0 12px">Nuvpay</h2>` +
      `<p>Your verification code is:</p>` +
      `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>` +
      `<p>It expires in ${minutes} minutes. If you did not try to sign up, ignore this email.</p>` +
      `</div>`,
  });
}

// Sends the password-reset code. Same rules as the sign-up code: with no SMTP settings it is printed in the server terminal.
async function sendResetEmail(to, code, minutes) {
  if (!transporter) {
    console.log(`[DEV EMAIL] To: ${to} | Code: ${code} (password reset)`);
    return;
  }
  await transporter.sendMail({
    from: fromAddress(),
    to,
    subject: `Reset your Nuvpay password: code ${code}`,
    text:
      `Your Nuvpay password reset code is ${code}.\n` +
      `It expires in ${minutes} minutes. If you did not ask to reset your password, ignore this email. Your password has not changed.`,
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:420px">` +
      `<h2 style="color:#1f2730;margin:0 0 12px">Nuvpay</h2>` +
      `<p>Your password reset code is:</p>` +
      `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>` +
      `<p>It expires in ${minutes} minutes. If you did not ask to reset your password, ignore this email. Your password has not changed.</p>` +
      `</div>`,
  });
}

// One line for the server start-up log, so it is obvious whether codes are really emailed.
function emailStatus() {
  if (!transporter) {
    return process.env.OTP_ON_SCREEN === 'true'
      ? 'Email: NOT set up. Sign-up codes are shown on the sign-up screen (OTP_ON_SCREEN=true) and printed here.'
      : 'Email: NOT set up (SMTP_HOST is empty). Sign-up codes are only printed in this window, nobody receives an email. See README: "Make the code go to email".';
  }
  return `Email: sign-up codes are sent through ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587} from ${fromAddress()}`;
}

// Used by `npm run check-email`. Connects to the mail service and sends one test message.
// Returns { ok: true } or { ok: false, reason } with a plain-English reason.
async function checkEmail(to) {
  if (!transporter) return { ok: false, reason: 'SMTP_HOST is empty in backend/.env, so no email can be sent. Fill in the SMTP_* lines and SMTP_FROM first.' };
  try {
    await transporter.verify();
  } catch (e) {
    return { ok: false, reason: explain(e) };
  }
  try {
    await transporter.sendMail({
      from: fromAddress(),
      to,
      subject: 'Nuvpay email test',
      text: 'If you can read this, Nuvpay can send sign-up codes by email.',
    });
  } catch (e) {
    return { ok: false, reason: explain(e) };
  }
  return { ok: true };
}

function explain(e) {
  const code = e.code || '';
  const text = e.message || String(e);
  if (code === 'EAUTH' || e.responseCode === 535) return `The mail service rejected the username or password (${text}). Check SMTP_USER and SMTP_PASS. For Gmail, use an "app password", not your normal password.`;
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED', 'ENOTFOUND', 'EDNS'].includes(code)) return `Could not reach ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587} (${text}). Check SMTP_HOST and SMTP_PORT. Port 465 needs SMTP_SECURE=true; port 587 needs SMTP_SECURE=false.`;
  if (code === 'EENVELOPE' || [550, 553, 554].includes(e.responseCode)) return `The mail service refused the sender or the recipient (${text}). SMTP_FROM must be an address you have verified with your mail service.`;
  return text;
}

module.exports = { sendOtpEmail, sendResetEmail, emailStatus, checkEmail };