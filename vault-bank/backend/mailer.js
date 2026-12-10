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

// Sends the sign-up code. With no SMTP settings (local development only),
// the code is printed in the server terminal instead of being emailed.
async function sendOtpEmail(to, code, minutes) {
  if (!transporter) {
    console.log(`[DEV EMAIL] To: ${to} | Code: ${code}`);
    return;
  }
  await transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: `Your Vault Bank code: ${code}`,
    text:
      `Your Vault Bank verification code is ${code}.\n` +
      `It expires in ${minutes} minutes. If you did not try to sign up, ignore this email.\n\n` +
      `Vault Bank is a demo app. No real money is involved.`,
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:420px">` +
      `<h2 style="color:#6d28d9;margin:0 0 12px">Vault Bank</h2>` +
      `<p>Your verification code is:</p>` +
      `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>` +
      `<p>It expires in ${minutes} minutes. If you did not try to sign up, ignore this email.</p>` +
      `<p style="color:#666;font-size:12px">Vault Bank is a demo app. No real money is involved.</p></div>`,
  });
}

module.exports = { sendOtpEmail };
