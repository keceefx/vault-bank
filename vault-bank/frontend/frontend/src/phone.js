// Phone number helpers. The server (backend/countries.js) makes the final decision; this just gives instant feedback.

// "8012345678", "0801 234 5678" and "+234 801 234 5678" all become "8012345678" for Nigeria.
export function nationalDigits(input, country) {
  const raw = String(input || '').trim();
  let d = raw.replace(/\D/g, '');
  const dial = country.dial.slice(1);
  if (raw.startsWith('+') && d.startsWith(dial)) d = d.slice(dial.length); // they pasted the whole international number
  if (d.startsWith('0') && d.length > country.max) d = d.slice(1); // the 0 people dial at home is not part of the number
  return d;
}

export const rangeText = (c) => (c.min === c.max ? `${c.min} digits` : `${c.min} to ${c.max} digits`);

// A flag for a two-letter country code (the phone shows it as a picture; some computers show the letters instead).
export const flagOf = (iso) => String.fromCodePoint(...[...String(iso).toUpperCase()].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
