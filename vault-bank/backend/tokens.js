// Login tokens. Each token carries the user's "token version". When the admin changes their
// password the version goes up, so every older login (other phones, other browsers) stops working.
const jwt = require('jsonwebtoken');
const { SECRET } = require('./config');
const { db } = require('./db');

const versionOf = async (id) => ((await db.prepare('SELECT token_version AS v FROM users WHERE id = ?').get(id)) || {}).v || 0;

const sign = async (id) => jwt.sign({ id, v: (await versionOf(id)) }, SECRET, { expiresIn: '12h' });

module.exports = { sign };
