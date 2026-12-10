require('dotenv').config({ quiet: true });

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('JWT_SECRET must be set when NODE_ENV=production');
  process.exit(1);
}

// Where users are sent when they want to withdraw. Shown in the app.
const SUPPORT = {
  email: process.env.SUPPORT_EMAIL || 'support@vaultbank.example',
  phone: process.env.SUPPORT_PHONE || '',
};

// Email codes: how long they last, and how soon a new one can be requested.
const OTP = {
  ttlMs: Number(process.env.OTP_TTL_SECONDS ?? 600) * 1000,
  resendMs: Number(process.env.OTP_RESEND_SECONDS ?? 30) * 1000,
  maxAttempts: 5,
};

// Optional. When set, people must type this code to open an account (for a private group of testers).
const INVITE_CODE = (process.env.INVITE_CODE || '').trim();

module.exports = { SECRET, SUPPORT, OTP, INVITE_CODE };
