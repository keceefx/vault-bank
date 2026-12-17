// Money comes from the server in cents. This shows it as dollars: 1050 -> $10.50
export const usd = (cents) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100);

// The server stores UTC times like "2026-12-09 12:30:00". Show them in the person's own time.
// Missing or unreadable values give '' (never "Invalid Date").
const parse = (ts) => {
  if (ts === null || ts === undefined || ts === '') return null;
  let d;
  if (ts instanceof Date) d = ts;
  else if (typeof ts === 'number') d = new Date(ts);
  else {
    const s = String(ts).trim().replace(' ', 'T');
    d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s + 'Z');
  }
  return Number.isNaN(d.getTime()) ? null : d;
};

export const when = (ts) => {
  const d = parse(ts);
  return d ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
};
// For timestamps that are milliseconds since 1970 (card requests), not database date strings.
export const whenMs = (ms) => {
  const d = ms ? new Date(ms) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
};
export const timeOnly = (ts) => {
  const d = parse(ts);
  return d ? d.toLocaleTimeString([], { timeStyle: 'short' }) : '';
};

export function dayLabel(ts) {
  const d = parse(ts);
  if (!d) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { dateStyle: 'medium' });
}

export function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export const firstName = (n = '') => n.trim().split(/\s+/)[0] || '';
export const initials = (n = '') =>
  n.trim().split(/\s+/).slice(0, 2).map((w) => (w[0] || '').toUpperCase()).join('');

// 10-digit account number shown as 012 345 6789 (copying still gives plain digits)
export const spaced = (n = '') => n.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');

// Must match the list in backend/routes/auth.js
export const SITUATIONS = ['Student', 'Employed', 'Self-employed', 'Unemployed', 'Retired', 'Other'];

// ---- Attachments (Withdraw screen) ----
// Must match backend/attachments.js
export const MAX_ATTACH_BYTES = 700 * 1024;

export const fileSize = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('read failed'));
    r.readAsDataURL(file);
  });

// Photos are shrunk to a JPEG (max 1600px) so they upload quickly and stay under the size limit.
// PDFs are sent as they are. Returns { name, data } or throws an Error with a message to show.
export async function prepareAttachment(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    if (file.size > MAX_ATTACH_BYTES) throw new Error('That PDF is too large. The limit is 700 KB.');
    return { name: file.name, data: await readAsDataUrl(file) };
  }
  if (!file.type.startsWith('image/')) throw new Error('Only photos and PDF files are allowed.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That photo could not be read. Try another.'));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL('image/jpeg', 0.8);
    if (data.length * 0.75 > MAX_ATTACH_BYTES) data = canvas.toDataURL('image/jpeg', 0.5);
    if (data.length * 0.75 > MAX_ATTACH_BYTES) throw new Error('That photo is too large. Try a smaller one.');
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// "Tier 1 · Limit $50,000.00" or "Tier 2 · No limit". `account.limit` is in cents, null = no limit.
export const tierLine = (account) =>
  account ? `Tier ${account.tier} · ${account.limit === null || account.limit === undefined ? 'No limit' : `Limit ${usd(account.limit)}`}` : '';

// "12.5" -> 1250 cents. Returns null when it is not an amount above zero with at most 2 decimals.
export function parseAmount(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(parseFloat(t) * 100);
  return cents > 0 ? cents : null;
}
