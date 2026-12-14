// Self-hosted CAPTCHA: no outside service, no extra packages.
// The server makes a random 5-character code, draws it as a distorted SVG picture, and keeps only a hash of the answer.
// Each picture works once and expires after 5 minutes.
const crypto = require('crypto');

const ENABLED = process.env.CAPTCHA_ENABLED !== 'false';
const TTL_MS = 5 * 60 * 1000;
const MAX_STORED = 5000;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O/0, I/1 to avoid mix-ups
const KEY = crypto.randomBytes(32); // lives only as long as the server runs

const store = new Map(); // id -> { hash, expires }

const hashAnswer = (id, answer) =>
  crypto.createHmac('sha256', KEY).update(`${id}:${answer}`).digest('hex');
const rand = (a, b) => a + Math.random() * (b - a);
const clean = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();

function drawing(text) {
  const W = 220;
  const H = 80;
  let svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#050506"/><stop offset="1" stop-color="#20262e"/></linearGradient>` +
    `<linearGradient id="ink" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f1f4f8"/><stop offset="1" stop-color="#9fb0c2"/></linearGradient>` +
    `</defs>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;

  // scratches behind the letters
  for (let i = 0; i < 7; i++) {
    const y1 = rand(0, H);
    const y2 = rand(0, H);
    svg += `<path d="M0 ${y1.toFixed(1)} C ${rand(40, 80).toFixed(1)} ${rand(0, H).toFixed(1)}, ${rand(120, 170).toFixed(1)} ${rand(0, H).toFixed(1)}, ${W} ${y2.toFixed(1)}" stroke="#8b98a8" stroke-opacity="${rand(0.25, 0.5).toFixed(2)}" stroke-width="${rand(1, 2.2).toFixed(1)}" fill="none"/>`;
  }
  // dust
  for (let i = 0; i < 60; i++) {
    svg += `<circle cx="${rand(0, W).toFixed(1)}" cy="${rand(0, H).toFixed(1)}" r="${rand(0.6, 1.5).toFixed(1)}" fill="#c3cdd8" fill-opacity="${rand(0.2, 0.6).toFixed(2)}"/>`;
  }
  // the letters
  const step = (W - 30) / text.length;
  [...text].forEach((ch, i) => {
    const x = 18 + i * step + rand(-3, 3);
    const y = 54 + rand(-7, 7);
    const size = Math.round(rand(36, 46));
    const rot = rand(-24, 24).toFixed(1);
    svg +=
      `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" font-weight="700" ` +
      `font-family="Verdana, 'DejaVu Sans', Arial, sans-serif" fill="url(#ink)" ` +
      `transform="rotate(${rot} ${x.toFixed(1)} ${y.toFixed(1)})">${ch}</text>`;
  });
  // lines across the letters
  for (let i = 0; i < 3; i++) {
    svg += `<path d="M${rand(0, 30).toFixed(1)} ${rand(10, 70).toFixed(1)} Q ${rand(60, 160).toFixed(1)} ${rand(0, H).toFixed(1)}, ${rand(190, W).toFixed(1)} ${rand(10, 70).toFixed(1)}" stroke="#dfe6ee" stroke-opacity="0.7" stroke-width="${rand(1.2, 2).toFixed(1)}" fill="none"/>`;
  }
  return svg + '</svg>';
}

function purge() {
  const now = Date.now();
  for (const [id, v] of store) if (v.expires < now) store.delete(id);
  while (store.size > MAX_STORED) store.delete(store.keys().next().value); // drop the oldest
}

// Make a new challenge. Returns { id, image } where image is a data: URL for an <img>.
function createCaptcha() {
  purge();
  let text = '';
  for (let i = 0; i < 5; i++) text += LETTERS[crypto.randomInt(0, LETTERS.length)];
  const id = crypto.randomBytes(16).toString('hex');
  store.set(id, { hash: hashAnswer(id, text), expires: Date.now() + TTL_MS });
  const image = 'data:image/svg+xml;base64,' + Buffer.from(drawing(text)).toString('base64');
  return { id, image };
}

// Check an answer. The challenge is used up whether the answer is right or wrong,
// so a bot cannot keep guessing at the same picture.
function verifyCaptcha(id, answer) {
  if (!ENABLED) return true;
  const entry = store.get(String(id || ''));
  store.delete(String(id || ''));
  if (!entry || entry.expires < Date.now()) return false;
  const given = hashAnswer(String(id), clean(answer));
  return given.length === entry.hash.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(entry.hash));
}

// Used by the tests only: read the answer back for a challenge.
function _peekForTests() {
  return store;
}

module.exports = { ENABLED, createCaptcha, verifyCaptcha, hashAnswer, _peekForTests };
