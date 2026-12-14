require('./config');
const { emailStatus } = require('./mailer');
require('./db'); // creates tables and the admin account on first run
const express = require('express');
const cors = require('cors');

const app = express();

app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',') }));
app.use(express.json({ limit: '1200kb' }));
app.use((req, res, next) => {
  req.body = req.body || {}; // Express 5 leaves body undefined when none is sent
  next();
});

app.get('/health', (req, res) => res.json({ ok: true, app: 'Nuvpay' }));

app.use('/admin', require('./routes/admin'));
app.use('/', require('./routes/auth'));
app.use('/', require('./routes/user'));
app.use('/', require('./routes/savings'));

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large. The limit is 700 KB.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Nuvpay API running on http://localhost:${PORT}`);
  console.log(emailStatus());
});
