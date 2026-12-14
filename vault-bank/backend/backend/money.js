// All money is stored as whole cents (integers) to avoid decimal bugs.
// toCents turns what a person types ("10", "10.5", "10.50") into cents.
// It returns null for anything invalid, so callers can reject it.

const MAX_CENTS = 1_000_000 * 100; // $1,000,000 per operation

function toCents(input, { allowZero = false } = {}) {
  const s = String(input ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;

  const [dollars, cents = ''] = s.split('.');
  const total = Number(dollars) * 100 + Number(cents.padEnd(2, '0'));

  if (total > MAX_CENTS) return null;
  if (total === 0 && !allowZero) return null;
  return total;
}

const AMOUNT_ERROR = 'Enter an amount between $0.01 and $1,000,000.00';

module.exports = { toCents, AMOUNT_ERROR };
