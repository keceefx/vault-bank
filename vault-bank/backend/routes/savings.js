const express = require('express');
const { db, atomic } = require('../db');
const auth = require('../middleware/auth');
const { toCents, AMOUNT_ERROR } = require('../money');
const { PLANS, MIN_CENTS, DAY_MS, interestFor, settleDue, lockedFor } = require('../savings');

const router = express.Router();
const getAccount = async (userId) => (await db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(userId));

const view = (s) => ({
  id: s.id, plan: s.plan_name, principal: s.principal, interest: s.interest, rate_bps: s.rate_bps,
  started_at: s.started_at, matures_at: s.matures_at, status: s.status, paid_at: s.paid_at,
});

router.get('/savings', auth, async (req, res) => {
  const account = (await getAccount(req.user.id));
  if (!account) return res.status(404).json({ error: 'No account' });
  await settleDue(account.id);
  const rows = (await db.prepare('SELECT * FROM savings WHERE account_id = ? ORDER BY id DESC LIMIT 50').all(account.id));
  res.json({
    plans: PLANS.map((p) => ({ id: p.id, name: p.name, days: p.days, rate_bps: p.rateBps })),
    min: MIN_CENTS,
    locked: (await lockedFor(account.id)),
    savings: rows.map(view),
  });
});

// Lock money in a plan. It leaves the available balance now and comes back with interest later.
router.post('/savings', auth, atomic(async (req, res) => {
  const account = (await getAccount(req.user.id));
  if (!account) return res.status(404).json({ error: 'No account' });

  const plan = PLANS.find((p) => p.id === req.body.plan);
  if (!plan) return res.status(400).json({ error: 'Choose a savings plan.' });
  const cents = toCents(req.body.amount);
  if (cents === null) return res.status(400).json({ error: AMOUNT_ERROR });
  if (cents < MIN_CENTS) return res.status(400).json({ error: 'The smallest amount you can save is $10.00.' });

  const now = Date.now();
  const ok = (await db.transaction(async () => {
    const r = (await db.prepare('UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?').run(cents, account.id, cents));
    if (r.changes !== 1) return false;
    await db.prepare(
      `INSERT INTO savings (account_id, plan_id, plan_name, principal, rate_bps, interest, started_at, matures_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(account.id, plan.id, plan.name, cents, plan.rateBps, interestFor(cents, plan.rateBps), now, now + plan.days * DAY_MS);
    return true;
  })());
  if (!ok) return res.status(400).json({ error: 'Not enough available balance for that amount.' });

  const fresh = (await getAccount(req.user.id));
  res.status(201).json({ balance: fresh.balance, locked: (await lockedFor(account.id)) });
}));

module.exports = router;
