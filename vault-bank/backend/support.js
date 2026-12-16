// Customer care contact. The admin can change it in the app; until then the .env values are used.
const { db, pool, ready } = require('./db');
const { SUPPORT } = require('./config');

async function getSupport() {
  await ready;
  const { rows } = await db.query(
    "SELECT key, value FROM settings WHERE key IN ('support_email', 'support_phone')"
  );
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    email: 'support_email' in m ? m.support_email : SUPPORT.email,
    phone: 'support_phone' in m ? m.support_phone : SUPPORT.phone,
  };
}

async function setSupport({ email, phone }) {
  await ready;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const upsertSql = `
      INSERT INTO settings (key, value) VALUES ($1, $2)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
    await client.query(upsertSql, ['support_email', email]);
    await client.query(upsertSql, ['support_phone', phone]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { getSupport, setSupport };