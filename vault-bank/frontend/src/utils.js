// Money comes from the server in cents. This shows it as dollars: 1050 -> $10.50
export const usd = (cents) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100);

// The server stores UTC times like "2026-12-09 12:30:00". Show them in the person's own time.
const parse = (ts) => new Date(ts.replace(' ', 'T') + 'Z');

export const when = (ts) => (ts ? parse(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const timeOnly = (ts) => (ts ? parse(ts).toLocaleTimeString([], { timeStyle: 'short' }) : '');

export function dayLabel(ts) {
  const d = parse(ts);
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

// Set VITE_SHOW_DEMO_NOTICE=false (in frontend/.env, or on your host) to hide the "demo" notices.
// Only do that for a private group of testers who know the money is fake.
export const SHOW_DEMO_NOTICE = import.meta.env.VITE_SHOW_DEMO_NOTICE !== 'false';

// Must match the list in backend/routes/auth.js
export const SITUATIONS = ['Student', 'Employed', 'Self-employed', 'Unemployed', 'Retired', 'Other'];
