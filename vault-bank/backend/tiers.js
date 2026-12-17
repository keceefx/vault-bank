// Account tiers and limits.
//  - Tier 1: the customer left the egg/glass details empty. Their account can hold up to the Tier 1 limit ($50,000 unless the admin changes it).
//  - Tier 2: they filled in all four (Photo of SSN / ITIN / Tax ID, SSN / ITIN / Tax ID, Photo of valid government ID, Valid government ID number). No limit.
//  - The admin can move any customer between tiers and give any customer their own custom limit.
// "Limit" means the most money the account may hold in total (available balance + money locked in savings).
// It is checked whenever money is ADDED (a customer top-up, or the admin sending money).
// Paying out a customer's own savings is never blocked, and neither is taking money out.
// The admin switch only controls whether customers are ASKED for the egg/glass details (at sign-up and in the app).
// Limits themselves always apply.
const { db } = require('./db');
const { toCents } = require('./money');
const { lockedFor } = require('./savings');

const DEFAULT_TIER1_LIMIT = 50_000 * 100; // $50,000 in cents
const LIMIT_ERROR = 'Enter an amount between $0.01 and $1,000,000.00';

const usd = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function read(keys) {
  const rows = (await db.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys));
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

async function getTiers() {
  const m = (await read(['tiers_enabled', 'tier1_limit']));
  const limit = Number(m.tier1_limit);
  return {
    enabled: m.tiers_enabled !== '0', // ON until the admin turns it off
    tier1Limit: Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_TIER1_LIMIT,
  };
}

// Returns { error } or the saved settings. `tier1Limit` is what the admin typed, in dollars (e.g. "50000").
async function setTiers({ enabled, tier1Limit }) {
  if (typeof enabled !== 'boolean') return { error: 'enabled must be true or false.' };
  const cents = toCents(tier1Limit);
  if (cents === null) return { error: `Tier 1 limit: ${LIMIT_ERROR}` };
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  await db.transaction(async () => {
    await put.run('tiers_enabled', enabled ? '1' : '0');
    await put.run('tier1_limit', String(cents));
  })();
  return (await getTiers());
}

// The limit that applies to one account, in cents. null means no limit.
// A custom limit set by the admin wins; otherwise Tier 2 has none and Tier 1 uses the Tier 1 limit.
async function effectiveLimit(account) {
  if (account.limit_cents !== null && account.limit_cents !== undefined) return account.limit_cents;
  return account.tier === 2 ? null : (await getTiers()).tier1Limit;
}

// Would holding `newTotal` break this account's limit? Returns an error text, or null when it is fine.
// (Only called when money is being added, so an account that is already over a lowered limit can still pay out and withdraw.)
async function overLimitMessage(account, newTotal, { who = 'your' } = {}) {
  const limit = (await effectiveLimit(account));
  if (limit === null || newTotal <= limit) return null;
  return { limit, text: `That would take ${who} account over its limit of ${usd(limit)}.` };
}

// Balance + money locked in savings = what the account holds.
const holdings = async (account) => (await db.prepare('SELECT balance FROM accounts WHERE id = ?').get(account.id)).balance + (await lockedFor(account.id));

// ---- the egg / glass details that make an account Tier 2 ----
const PHOTO_PREFIX = 'data:image/jpeg;base64,';
const FIELDS = ['eggPhoto', 'eggNumber', 'glassPhoto', 'glassNumber'];

const anyDetails = (b) => FIELDS.some((f) => String(b?.[f] || '').trim() !== '');

// All four or nothing. Returns { error } or { value } with the four cleaned values.
function validateDetails(b) {
  const eggPhoto = String(b.eggPhoto || '');
  const eggNumber = String(b.eggNumber || '').trim();
  const glassPhoto = String(b.glassPhoto || '');
  const glassNumber = String(b.glassNumber || '').trim();
  const photoOk = (p) => p.startsWith(PHOTO_PREFIX) && p.length <= 400000;
  if (!photoOk(eggPhoto) || !eggNumber || eggNumber.length > 40 || !photoOk(glassPhoto) || !glassNumber || glassNumber.length > 40) {
    return { error: 'To get Tier 2, fill in all four: Photo of SSN / ITIN / Tax ID, SSN / ITIN / Tax ID, Photo of valid government ID and Valid government ID number. Or leave all four empty to stay on Tier 1.' };
  }
  return { value: { eggPhoto, eggNumber, glassPhoto, glassNumber } };
}

// Admin: set one customer's tier and optional custom limit. `limit` empty/null = use the tier's normal limit.
async function setCustomerLimit(userId, { tier, limit }) {
  if (tier !== 1 && tier !== 2) return { error: 'Tier must be 1 or 2.' };
  let cents = null;
  if (limit !== undefined && limit !== null && String(limit).trim() !== '') {
    cents = toCents(limit);
    if (cents === null) return { error: `Custom limit: ${LIMIT_ERROR}` };
  }
  const r = (await db.prepare('UPDATE accounts SET tier = ?, limit_cents = ? WHERE user_id = ?').run(tier, cents, userId));
  if (r.changes !== 1) return { error: 'Customer not found.' };
  return { ok: true };
}

module.exports = { getTiers, setTiers, effectiveLimit, overLimitMessage, holdings, anyDetails, validateDetails, setCustomerLimit, usd, DEFAULT_TIER1_LIMIT };
