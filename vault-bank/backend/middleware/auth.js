const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { SECRET } = require('../config');

// Checks the login token. The role is read from the database on every request,
// not from the token, so a role change takes effect immediately.
module.exports = async function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not logged in' });

  try {
    const payload = jwt.verify(token, SECRET);
    const { rows } = await db.query(
      'SELECT id, name, email, role, age, phone, country, address, situation, egg_number, glass_number, token_version FROM users WHERE id = $1',
      [payload.id]
    );
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Account not found' });
    // A token made before the password was last changed is no longer good (tokens without a version count as 0).
    const { token_version: version, ...safe } = user;
    if ((payload.v || 0) !== Number(version)) {
      return res.status(401).json({ error: 'Session expired, please log in again' });
    }
    req.user = safe;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, please log in again' });
  }
};