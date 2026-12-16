// Login tokens. Each token carries the user's "token version". When the admin changes their
// password the version goes up, so every older login (other phones, other browsers) stops working.
const jwt = require('jsonwebtoken');
const { SECRET } = require('./config');
const { db, ready } = require('./db');

async function versionOf(id) {
  await ready;
  const { rows } = await db.query('SELECT token_version AS v FROM users WHERE id = $1', [id]);
  return Number(rows[0]?.v || 0);
}

async function sign(id) {
  const v = await versionOf(id);
  return jwt.sign({ id, v }, SECRET, { expiresIn: '12h' });
}

module.exports = { sign };