// Tiny in-memory rate limiter. Good enough for a demo; use Redis or a proxy-level limit at scale.
const buckets = new Map();

function recent(key, windowMs) {
  const now = Date.now();
  const list = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  buckets.set(key, list);
  return list;
}

const tooMany = (key, max, windowMs) => recent(key, windowMs).length >= max;
const record = (key, windowMs) => recent(key, windowMs).push(Date.now());

module.exports = { tooMany, record };
