// Customer care contact. The admin can change it in the app; until then the .env values are used.
const { db } = require('./db');
const { SUPPORT } = require('./config');

function getSupport() {
  const rows = db.prepare("SELECT key, value FROM settings WHERE key IN ('support_email', 'support_phone')").all();
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    email: 'support_email' in m ? m.support_email : SUPPORT.email,
    phone: 'support_phone' in m ? m.support_phone : SUPPORT.phone,
  };
}

function setSupport({ email, phone }) {
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => { put.run('support_email', email); put.run('support_phone', phone); })();
}

module.exports = { getSupport, setSupport };
