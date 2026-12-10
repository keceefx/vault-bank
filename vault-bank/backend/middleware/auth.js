const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { SECRET } = require('../config');

// Checks the login token. The role is read from the database on every request,
// not from the token, so a role change takes effect immediately.
module.exports = function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not logged in' });

  try {
    const payload = jwt.verify(token, SECRET);
    const user = db
      .prepare('SELECT id, name, email, role, age, phone, country, address, situation FROM users WHERE id = ?')
      .get(payload.id);
    if (!user) return res.status(401).json({ error: 'Account not found' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, please log in again' });
  }
};
