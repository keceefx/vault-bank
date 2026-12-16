const express = require('express');
const { db, pool } = require('../db');
const auth = require('../middleware/auth');
const { toCents, AMOUNT_ERROR } = require('../money');
const { PLANS, MIN_CENTS, DAY_MS, interestFor, settleDue, lockedFor } = require('../savings');

const router = express.Router();

const getAccount = async (userId) => {
  const { rows } = await db.query('SELECT * FROM accounts WHERE user_id = $1', [userId]);
  return rows[0];
};

const view = (s) => ({
  id: s.id,
  plan: s.plan_name,
  principal: Number(s.principal),
  interest: Number(s.interest),
  rate_bps: Number(s.rate_bps),
  started_at: Number(s.started_at),
  matures_at: Number(s.matures_at),
  status: s.status,
  paid_at: s.paid_at === null || s.paid_at === undefined ? null : Number(s.paid_at),
});

router.get('/savings', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });
  await settleDue(account.id);
  const { rows } = await db.query(
    'SELECT * FROM savings WHERE account_id = $1 ORDER BY id DESC LIMIT 50',
    [account.id]
  );
  res.json({
    plans: PLANS.map((p) => ({ id: p.id, name: p.name, days: p.days, rate_bps: p.rateBps })),
    min: MIN_CENTS,
    locked: await lockedFor(account.id),
    savings: rows.map(view),
  });
});

// Lock money in a plan. It leaves the available balance now and comes back with interest later.
router.post('/savings', auth, async (req, res) => {
  const account = await getAccount(req.user.id);
  if (!account) return res.status(404).json({ error: 'No account' });

  const plan = PLANS.find((p) => p.id === req.body.plan);
  if (!plan) return res.status(400).json({ error: 'Choose a savings plan.' });
  const cents = toCents(req.body.amount);
  if (cents === null) return res.status(400).json({ error: AMOUNT_ERROR });
  if (cents < MIN_CENTS) return res.status(400).json({ error: 'The smallest amount you can save is $10.00.' });

  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      'UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1',
      [cents, account.id]
    );
    if (updated.rowCount !== 1) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Not enough available balance for that amount.' });
    }

    await client.query(
      `INSERT INTO savings (account_id, plan_id, plan_name, principal, rate_bps, interest, started_at, matures_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        account.id,
        plan.id,
        plan.name,
        cents,
        plan.rateBps,
        interestFor(cents, plan.rateBps),
        now,
        now + plan.days * DAY_MS,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const fresh = await getAccount(req.user.id);
  res.status(201).json({
    balance: Number(fresh.balance),
    locked: await lockedFor(account.id),
  });
});

module.exports = router;