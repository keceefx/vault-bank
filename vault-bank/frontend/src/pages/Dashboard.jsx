import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { dayLabel, firstName, fileSize, parseAmount, greeting, initials, prepareAttachment, spaced, tierLine, timeOnly, usd, when } from '../utils';
import { PhotoThumb } from '../components/Photo';
import DetailsFields, { filledCount } from '../components/DetailsFields';
import { ThemeButton } from '../components/Header';
import Icon from '../components/Icons';
import { Spinner } from '../components/Spinner';
import { withSpinner } from '../loader';
import Sheet from '../components/Sheet';
import CopyButton from '../components/CopyButton';
import Notice from '../components/Notice';

const TITLE = { deposit: 'Money added', admin_credit: 'Credit from Nuvpay', admin_debit: 'Debit by Nuvpay', savings_lock: 'Moved to savings', savings_payout: 'Savings paid out' };
const isOut = (t) => t.type === 'admin_debit' || t.type === 'savings_lock';
const isSaving = (t) => t.type === 'savings_lock' || t.type === 'savings_payout';

export default function Dashboard({ onLogout }) {
  const [tab, setTabNow] = useState('home'); // home | savings | activity | profile
  const setTab = (next) => next !== tab && withSpinner(() => setTabNow(next), 300);
  const [me, setMe] = useState(null);
  const [account, setAccount] = useState(null);
  const [canUpgrade, setCanUpgrade] = useState(false); // admin has the tier feature ON and this customer is on Tier 1
  const [txs, setTxs] = useState([]);
  const [requests, setRequests] = useState([]); // the customer's top-up requests (pending / approved / declined)
  const [support, setSupport] = useState({ email: '', phone: '' });
  const [sheet, setSheet] = useState(null); // add | withdraw | support
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('hideBalance') === '1';
    } catch {
      return false;
    }
  });

  const load = useCallback(async () => {
    try {
      const [m, b, t, rq] = await Promise.all([api('/me'), api('/balance'), api('/transactions'), api('/topup/requests', { quiet: true }).catch(() => ({ requests: [] }))]);
      setMe(m.user);
      setCanUpgrade(Boolean(m.canUpgrade));
      setAccount(b);
      setTxs(t.transactions);
      setRequests(rq.requests);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    api('/support').then(setSupport).catch(() => {});
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (sheet) setToast(''); // do not leave a notice floating over an open panel
  }, [sheet]);

  useEffect(() => { if (tab === 'home' || tab === 'activity') load(); }, [tab, load]); // pick up finished savings

  const closeSheet = useCallback(() => setSheet(null), []);

  function toggleHidden() {
    const next = !hidden;
    setHidden(next);
    try {
      localStorage.setItem('hideBalance', next ? '1' : '0');
    } catch {
      /* fine: it just will not be remembered */
    }
  }

  const number = account?.account_number || '';

  return (
    <div className="app">
      <main className="app-main">
        <header className="topbar">
          <div className="who">
            <span className="avatar">{initials(me?.name) || '·'}</span>
            <div>
              <span className="muted small-text">{greeting()}</span>
              <strong>{firstName(me?.name) || ' '}</strong>
            </div>
          </div>
          <ThemeButton />
        </header>

        {error && <Notice msg={{ kind: 'error', text: error }} />}

        {tab === 'home' && (
          <>
            <section className="bal-card" aria-label="Account balance">
              <div className="bal-top">
                <span>Total balance</span>
                <button className="bal-eye" onClick={toggleHidden} aria-label={hidden ? 'Show balance' : 'Hide balance'}>
                  <Icon name={hidden ? 'eyeOff' : 'eye'} size={20} />
                </button>
              </div>
              <div className="bal-amount">{!account ? '...' : hidden ? '$ ••••••' : usd(account.balance)}</div>
              <div className="bal-bottom">
                <div>
                  <span className="bal-label">Account number</span>
                  <span className="bal-acct">{spaced(number) || '...'}</span>
                </div>
                {number && <CopyButton text={number} className="on-card" />}
              </div>
              <span className="bal-tag">USD · Nuvpay{account && account.locked > 0 && !hidden ? ` · ${usd(account.locked)} in savings` : ''}</span>
            </section>

            <nav className="actions" aria-label="Quick actions">
              <button onClick={() => setSheet('add')}>
                <span className="act-ic"><Icon name="plus" /></span>Add money
              </button>
              <button onClick={() => setSheet('withdraw')}>
                <span className="act-ic"><Icon name="up" /></span>Withdraw
              </button>
              <button onClick={() => setTab('activity')}>
                <span className="act-ic"><Icon name="list" /></span>History
              </button>
              <button onClick={() => setSheet('support')}>
                <span className="act-ic"><Icon name="headset" /></span>Support
              </button>
            </nav>

            <section>
              <div className="section-head">
                <h2>Recent activity</h2>
                {txs.length > 0 && <button className="link" onClick={() => setTab('activity')}>See all</button>}
              </div>
              {requests.some((r) => r.status === 'pending') && (
                <ul className="tx-list" aria-label="Top-ups waiting for approval" style={{ marginBottom: 10 }}>
                  {requests.filter((r) => r.status === 'pending').map((r) => <RequestRow key={r.id} r={r} />)}
                </ul>
              )}
              {txs.length === 0 ? (
                <div className="empty">
                  <Icon name="list" size={28} />
                  <p>No transactions yet.</p>
                  <button className="btn small" onClick={() => setSheet('add')}>Add money</button>
                </div>
              ) : (
                <ul className="tx-list">
                  {txs.slice(0, 5).map((t) => <TxRow key={t.id} t={t} showDay />)}
                </ul>
              )}
            </section>
          </>
        )}

        {tab === 'savings' && <Savings account={account} onChange={load} setToast={setToast} />}
        {tab === 'activity' && <Activity txs={txs} requests={requests} />}

        {tab === 'profile' && (
          <Profile me={me} number={number} support={support} account={account} canUpgrade={canUpgrade} onUpgrade={() => setSheet('upgrade')} onLogout={onLogout} onSupport={() => setSheet('support')} />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main">
        {[['home', 'Home', 'home'], ['savings', 'Savings', 'piggy'], ['activity', 'Activity', 'list'], ['profile', 'Profile', 'user']].map(([key, label, icon]) => (
          <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
            <Icon name={icon} size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {sheet === 'add' && (
        <AddMoney
          onClose={closeSheet}
          locked={Boolean(account && account.topup_locked)}
          support={support}
          number={number}
          onDone={async (request) => {
            closeSheet();
            setToast(`Top-up of ${usd(request.amount_cents)} sent. It is pending approval.`);
            await load();
          }}
        />
      )}
      {sheet === 'upgrade' && (
        <Sheet title="Increase your limit" onClose={closeSheet}>
          <UpgradeForm
            account={account}
            onDone={async () => {
              closeSheet();
              setToast('Done. Your account is now Tier 2: no limit.');
              await load();
            }}
          />
        </Sheet>
      )}
      {(sheet === 'withdraw' || sheet === 'support') && (
        <Sheet title={sheet === 'withdraw' ? 'Withdraw money' : 'Customer care'} onClose={closeSheet}>
          {sheet === 'withdraw'
            ? <WithdrawView support={support} number={number} balance={account ? account.balance : 0} />
            : <CareCard support={support} number={number} />}
        </Sheet>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

// One top-up request: Pending (waiting for the admin), or Declined (with the admin's detail).
function RequestRow({ r }) {
  const label = r.status === 'pending' ? 'Pending' : r.status === 'declined' ? 'Declined' : 'Approved';
  const detail = [r.status === 'declined' && r.note ? r.note : null, [dayLabel(r.created_at), timeOnly(r.created_at)].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  return (
    <li className="tx">
      <span className={`tx-ic req-${r.status}`}><Icon name={r.status === 'pending' ? 'list' : 'down'} size={18} /></span>
      <div className="tx-main">
        <strong>Top-up request <span className={`status-pill ${r.status}`}>{label}</span></strong>
        <span className="muted small-text">{detail}</span>
      </div>
      <span className="tx-amt">{usd(r.amount_cents)}</span>
    </li>
  );
}

function TxRow({ t, showDay = false }) {
  const out = isOut(t);
  const detail = [(t.type !== 'deposit' || t.note !== 'Deposit') && t.note ? t.note : null, showDay ? [dayLabel(t.created_at), timeOnly(t.created_at)].filter(Boolean).join(', ') : timeOnly(t.created_at)]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="tx">
      <span className={`tx-ic ${out ? 'out' : 'in'}`}><Icon name={out ? 'up' : 'down'} size={18} /></span>
      <div className="tx-main">
        <strong>{TITLE[t.type] || t.type}</strong>
        <span className="muted small-text">{detail}</span>
      </div>
      <span className={`tx-amt ${out ? 'neg' : 'pos'}`}>{out ? '-' : '+'}{usd(t.amount)}</span>
    </li>
  );
}

function Activity({ txs, requests = [] }) {
  const [filter, setFilter] = useState('all');
  const list = txs.filter((t) => filter === 'all' || (filter === 'in' ? !isOut(t) : isOut(t)));
  const totalIn = txs.filter((t) => !isOut(t) && !isSaving(t)).reduce((s, t) => s + t.amount, 0);
  const totalOut = txs.filter((t) => isOut(t) && !isSaving(t)).reduce((s, t) => s + t.amount, 0);

  const groups = [];
  for (const t of list) {
    const key = dayLabel(t.created_at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(t);
    else groups.push({ key, items: [t] });
  }

  return (
    <>
      <h1 className="page-title">Activity</h1>
      <div className="sum-row">
        <div className="sum in"><span className="muted small-text">Money in</span><strong>{usd(totalIn)}</strong></div>
        <div className="sum out"><span className="muted small-text">Money out</span><strong>{usd(totalOut)}</strong></div>
      </div>
      <div className="chips" role="group" aria-label="Filter">
        {[['all', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([k, label]) => (
          <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {requests.some((r) => r.status !== 'approved') && (
        <section>
          <h2 className="day">Top-up requests</h2>
          <ul className="tx-list">{requests.filter((r) => r.status !== 'approved').slice(0, 8).map((r) => <RequestRow key={r.id} r={r} />)}</ul>
        </section>
      )}
      {groups.length === 0 ? (
        <div className="empty"><Icon name="list" size={28} /><p>Nothing to show here.</p></div>
      ) : (
        groups.map((g) => (
          <section key={g.key}>
            <h2 className="day">{g.key}</h2>
            <ul className="tx-list">{g.items.map((t) => <TxRow key={t.id} t={t} />)}</ul>
          </section>
        ))
      )}
    </>
  );
}

function Profile({ me, number, support, account, canUpgrade, onUpgrade, onLogout, onSupport }) {
  const [eggPhoto, setEggPhoto] = useState(null);
  const [glassPhoto, setGlassPhoto] = useState(null);
  useEffect(() => {
    api('/me/egg-photo', { quiet: true }).then((d) => setEggPhoto(d.photo)).catch(() => {});
    api('/me/glass-photo', { quiet: true }).then((d) => setGlassPhoto(d.photo)).catch(() => {});
  }, []);

  return (
    <>
      <div className="profile-head">
        <span className="avatar big">{initials(me?.name) || '·'}</span>
        <h1>{me?.name}</h1>
        <span className="muted">{me?.email}</span>
      </div>

      {account && (
        <section className="list-card level-card" aria-label="Account level">
          <div className="row">
            <span className="muted">Account level</span>
            <span className="row-val"><strong>{tierLine(account)}</strong></span>
          </div>
          {canUpgrade && (
            <div className="row level-hint" style={{ display: 'grid', gap: 8 }}>
              <span className="muted small-text">Fill in your egg and glass details to remove your limit.</span>
              <button className="btn small" onClick={onUpgrade}>Increase limit</button>
            </div>
          )}
        </section>
      )}

      <section className="list-card">
        <Row label="Account number" value={spaced(number)} extra={number && <CopyButton text={number} />} />
        <Row label="Currency" value="US Dollar (USD)" />
        <Row label="Age" value={me?.age} />
        <Row label="Phone" value={me?.phone} />
        <Row label="Country" value={me?.country} />
        <Row label="Situation" value={me?.situation} />
        <Row label="Address" value={me?.address} />
        {me?.egg_number && <Row label="SSN / ITIN / Tax ID" value={me.egg_number} />}
        {eggPhoto && <div className="row"><span className="muted">Photo of SSN / ITIN / Tax ID</span><span className="row-val"><PhotoThumb src={eggPhoto} alt="Your Photo of SSN / ITIN / Tax ID" size={44} /></span></div>}
        {me?.glass_number && <Row label="Valid government ID number" value={me.glass_number} />}
        {glassPhoto && <div className="row"><span className="muted">Photo of valid government ID</span><span className="row-val"><PhotoThumb src={glassPhoto} alt="Your Photo of valid government ID" size={44} /></span></div>}
      </section>

      <section className="list-card">
        <button className="row-btn" onClick={onSupport}>
          <span className="act-ic small"><Icon name="headset" size={18} /></span>
          <span className="grow">
            Customer care
            <span className="muted small-text block">{support.email || 'Contact support'}</span>
          </span>
          <Icon name="chevron" size={18} />
        </button>
        <div className="row-btn static">
          <span className="act-ic small"><Icon name="shield" size={18} /></span>
          <span className="grow">Security<span className="muted small-text block">Email code check at sign-up</span></span>
        </div>
      </section>

      <button className="btn ghost block" onClick={onLogout}>
        <Icon name="logout" size={18} /> Log out
      </button>
    </>
  );
}

const Row = ({ label, value, extra }) => (
  <div className="row">
    <span className="muted">{label}</span>
    <span className="row-val">{value || '-'}</span>
    {extra}
  </div>
);

function AddMoney({ onClose, onDone, locked, support, number }) {
  // The admin decides what this sheet shows: the normal amount form (default) or an instruction with question boxes.
  const [cfg, setCfg] = useState(undefined); // undefined = still loading
  const { sc, reload } = useScreens('topup');
  const [asked, setAsked] = useState(null); // the amount the customer typed first (text)

  useEffect(() => {
    let alive = true;
    api('/topup', { quiet: true })
      .then((d) => alive && setCfg(d))
      .catch(() => alive && setCfg({ enabled: false })); // if it cannot load, show the normal form
    return () => { alive = false; };
  }, []);

  if (locked) {
    return (
      <Sheet title="Add money" onClose={onClose}>
        <CareCard support={support} number={number} closedText="Top-up is closed on your account. Please contact customer care and they will help you." />
      </Sheet>
    );
  }
  if (cfg === undefined || !sc) {
    return (
      <Sheet title="Add money" onClose={onClose}>
        <div style={{ display: 'grid', placeItems: 'center', padding: 24 }}><Spinner /></div>
      </Sheet>
    );
  }
  // Cards the admin switched ON for this customer replace everything else on this screen.
  // The amount comes first. Then the customer sees what the admin wrote (their cards, or the question boxes).
  const hasCards = sc.cards.length > 0;
  const needsMore = hasCards || cfg.enabled;
  const settled = hasCards && sc.cards.every((c) => c.state === 'pending' || c.state === 'approved'); // already sent: show the status
  const shownAmount = asked || (settled ? String((sc.cards.find((c) => c.asked_cents) || {}).asked_cents / 100 || '') : '');
  if (!asked && !settled) {
    return (
      <Sheet title="Add money" onClose={onClose}>
        <AmountStep
          button={needsMore ? 'Continue' : 'Request top-up'}
          note={needsMore ? null : 'Our team reviews top-ups. Your balance updates when it is approved.'}
          onSubmit={async (text) => {
            if (needsMore) return setAsked(text);
            const a = await api('/deposit', { method: 'POST', body: { amount: text } });
            onDone(a.request); // not added yet: it waits for the admin
          }}
        />
      </Sheet>
    );
  }
  return (
    <Sheet title="Add money" onClose={onClose}>
      <div className="stack">
        {shownAmount && <AmountSummary label="Top-up amount" amount={shownAmount} onChange={settled ? null : () => setAsked(null)} />}
        {hasCards ? <ScreenCards cards={sc.cards} reload={reload} amount={shownAmount} /> : <TopupQuestions cfg={cfg} amount={asked} />}
      </div>
    </Sheet>
  );
}

// Step 1 of Withdraw and Add money: the amount. `max` (in cents) stops it going above the balance.
function AmountStep({ max = null, button, note, onSubmit }) {
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const empty = max !== null && max <= 0;

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    const cents = parseAmount(amount);
    if (cents === null) return setMsg({ kind: 'error', text: 'Enter an amount above zero (up to 2 decimals).' });
    if (max !== null && cents > max) return setMsg({ kind: 'error', text: `You can not withdraw more than your balance of ${usd(max)}.` });
    setBusy(true);
    try {
      await onSubmit(amount.trim(), cents);
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="stack">
      {max !== null && <p className="muted small-text">Your balance: <strong>{usd(max)}</strong>. You can not withdraw more than this.</p>}
      <div className="field">
        <label htmlFor="amt">Amount (USD)</label>
        <div className="amount-field">
          <span>$</span>
          <input id="amt" inputMode="decimal" placeholder="0.00" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
      </div>
      <div className="chips" role="group" aria-label="Quick amounts">
        {[50, 100, 500, 1000].filter((n) => max === null || n * 100 <= max).map((n) => (
          <button type="button" key={n} onClick={() => setAmount(String(n))}>${n}</button>
        ))}
        {max !== null && max > 0 && <button type="button" onClick={() => setAmount((max / 100).toFixed(2))}>All</button>}
      </div>
      {empty && <Notice msg={{ kind: 'error', text: 'Your balance is $0.00, so there is nothing to withdraw yet.' }} />}
      <Notice msg={msg} />
      <button className="btn block" disabled={busy || empty}>{busy && <Spinner small />}{busy ? 'Please wait...' : button}</button>
      {note && <p className="muted small-text center">{note}</p>}
    </form>
  );
}

// "Amount: $100.00   Change" shown above what the admin wrote.
function AmountSummary({ label, amount, onChange }) {
  const cents = parseAmount(String(amount));
  return (
    <div className="amount-summary">
      <span className="muted">{label}</span>
      <strong>{cents === null ? amount : usd(cents)}</strong>
      {onChange && <button type="button" className="link-btn" onClick={onChange}>Change</button>}
    </div>
  );
}

// The admin's instruction, then one box per question. Boxes take any text: numbers, letters and symbols.
function TopupQuestions({ cfg, amount }) {
  const [answers, setAnswers] = useState(() => [1, 2, 3].map((n) => (cfg.last ? cfg.last[n - 1] : '')));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const setAt = (slot) => (e) => setAnswers((a) => a.map((v, i) => (i === slot - 1 ? e.target.value : v)));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api('/topup/answers', { method: 'POST', body: { answers, amount }, quiet: true });
      setMsg({ kind: 'ok', text: 'Saved. Our team can see your answers.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="stack">
      {cfg.instruction && <div className="wd-box" style={{ whiteSpace: 'pre-wrap' }}>{cfg.instruction}</div>}
      {cfg.questions.map((q) => (
        <div className="field" key={q.slot}>
          <label htmlFor={`tq-${q.slot}`}>{q.text}</label>
          <input id={`tq-${q.slot}`} type="text" maxLength={300} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            value={answers[q.slot - 1]} onChange={setAt(q.slot)} required />
        </div>
      ))}
      <Notice msg={msg} />
      {cfg.questions.length > 0 && <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save'}</button>}
    </form>
  );
}


const pct = (bps) => `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;
const left = (ms) => {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m >= 2880) return `${Math.ceil(m / 1440)} days left`;
  if (m >= 120) return `${Math.ceil(m / 60)} hours left`;
  return `${Math.max(m, 1)} min left`;
};

// Savings plans: lock money for a fixed time, get it back with interest.
function Savings({ account, onChange, setToast }) {
  const [info, setInfo] = useState(null);
  const [plan, setPlan] = useState('w1');
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { setInfo(await api('/savings')); } catch (e) { setMsg({ kind: 'error', text: e.message }); }
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { refresh(); onChange(); }, 30000); // pick up finished plans
    return () => clearInterval(t);
  }, [refresh, onChange]);

  const chosen = info && info.plans.find((p) => p.id === plan);
  const cents = Math.round(parseFloat(amount) * 100);
  const preview = chosen && cents > 0 ? Math.floor((cents * chosen.rate_bps) / 10000) : null;

  async function start(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api('/savings', { method: 'POST', body: { plan, amount } });
      setAmount('');
      setToast('Savings plan started.');
      await Promise.all([refresh(), onChange()]);
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const now = Date.now();
  return (
    <>
      <h1 className="page-title">Savings</h1>
      <div className="sum">
        <span className="muted small-text">Available to save</span>
        <strong>{account ? usd(account.balance) : '...'}</strong>
        <span className="muted small-text">In savings: {usd(info ? info.locked : 0)}</span>
      </div>

      <form onSubmit={start} className="stack" style={{ marginTop: 14 }}>
        <ul className="plan-list">
          {(info ? info.plans : []).map((p) => (
            <li key={p.id}>
              <button type="button" className={`plan${plan === p.id ? ' best' : ''}`} onClick={() => setPlan(p.id)} aria-pressed={plan === p.id}>
                <span className="plan-top"><strong>{p.name}</strong><span className="plan-rate">{pct(p.rate_bps)}</span></span>
                <span className="muted small-text">Get back your money plus {pct(p.rate_bps)} after {p.name.toLowerCase()}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="field">
          <label htmlFor="sv-amt">Amount to save (USD)</label>
          <div className="amount-field">
            <span>$</span>
            <input id="sv-amt" inputMode="decimal" placeholder="0.00" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <span className="muted small-text">
            {preview !== null ? `You will get back ${usd(cents + preview)} (${usd(preview)} interest).` : `Smallest amount: ${usd(info ? info.min : 1000)}`}
          </span>
        </div>
        <Notice msg={msg} />
        <button className="btn block" disabled={busy || !info}>{busy && <Spinner small />}{busy ? 'Starting...' : 'Start saving'}</button>
        <p className="muted small-text">Saved money is locked until the plan ends, then paid back to your balance automatically.</p>
      </form>

      <h2 className="sec-title" style={{ marginTop: 20 }}>My savings</h2>
      {info && info.savings.length === 0 ? (
        <div className="empty"><p>No savings plans yet.</p></div>
      ) : (
        <ul className="plan-list">
          {(info ? info.savings : []).map((s) => (
            <li key={s.id} className="plan">
              <span className="plan-top">
                <strong>{s.plan}</strong>
                <span className={s.status === 'paid' ? 'muted small-text' : 'plan-tag'}>{s.status === 'paid' ? 'Paid out' : left(s.matures_at - now)}</span>
              </span>
              <span>{usd(s.principal)} <span className="muted small-text">+ {usd(s.interest)} interest at {pct(s.rate_bps)}</span></span>
              <span className="muted small-text">{s.status === 'paid' ? 'Paid back to your balance' : `Pays ${usd(s.principal + s.interest)} on ${new Date(s.matures_at).toLocaleDateString()}`}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// Withdraw screen. Asks the server each time it opens, so the admin's on/off switch applies at once.
// On: the admin's four boxes. Off (or if it cannot be loaded): the customer care contact.
function WithdrawView({ support, number, balance = 0 }) {
  const [w, setW] = useState(null);
  const [asked, setAsked] = useState(null); // the amount the customer typed first (text)
  const { sc, reload } = useScreens('withdraw');
  useEffect(() => {
    let alive = true;
    api('/withdrawal', { quiet: true })
      .then((d) => alive && setW(d))
      .catch(() => alive && setW({ enabled: false, boxes: [] }));
    return () => { alive = false; };
  }, []);

  if (!w || !sc) return <div className="stack"><Spinner /></div>;
  if (w.locked || sc.locked) return <CareCard support={support} number={number} withdraw closedText="Withdrawals are closed on your account. Please contact customer care and they will help you." />;

  // The amount comes first (never above the balance). Then the customer sees what the admin wrote.
  const settled = sc.cards.length > 0 && sc.cards.every((c) => c.state === 'pending' || c.state === 'approved'); // already sent: show the status
  const shownAmount = asked || (settled ? String((sc.cards.find((c) => c.asked_cents) || {}).asked_cents / 100 || '') : '');
  if (!asked && !settled) {
    return (
      <AmountStep
        max={balance}
        button="Continue"
        onSubmit={async (text) => {
          await api('/withdraw/amount', { method: 'POST', body: { amount: text }, quiet: true }); // the server checks the balance too
          setAsked(text);
        }}
      />
    );
  }
  const summary = shownAmount && <AmountSummary label="Withdraw amount" amount={shownAmount} onChange={settled ? null : () => setAsked(null)} />;

  // Cards the admin switched ON for this customer replace everything else on this screen.
  if (sc.cards.length) return <div className="stack">{summary}<ScreenCards cards={sc.cards} reload={reload} amount={shownAmount} />{sc.cards.filter((c) => c.extra_message).map((c) => <p className="screen-extra" key={c.slot}>{c.extra_message}</p>)}<Attach /></div>;
  if (!w.enabled || w.boxes.every((b) => !b)) return <div className="stack">{summary}<CareCard support={support} number={number} withdraw /></div>;

  return (
    <div className="stack">
      {summary}
      {w.boxes.map((text, i) => text && <div className="wd-box" key={i}>{text}</div>)}
      <Attach />
    </div>
  );
}

// Cards the admin set for THIS customer (Withdraw 1, Withdraw 2, Top-up 1, Top-up 2). Refreshes by itself so
// Pending turns into Successful or Failed without closing the screen.
function useScreens(kind) {
  const [sc, setSc] = useState(null);
  const reload = useCallback(
    () => api(`/screens/${kind}`, { quiet: true }).then(setSc).catch(() => setSc((cur) => cur || { cards: [] })),
    [kind]
  );
  useEffect(() => {
    reload();
    const t = setInterval(reload, 12000);
    return () => clearInterval(t);
  }, [reload]);
  return { sc, reload };
}

// Withdraw cards just say "Withdrawal" (not "Withdraw 1" / "Withdraw 2"). Any other title the admin wrote is kept.
function cardTitle(c) {
  if (c.slot.startsWith('withdraw')) return !c.title || /^withdraw(al)?\s*\d*$/i.test(c.title.trim()) ? 'Withdrawal' : c.title;
  return c.title;
}

function ScreenCards({ cards, reload, amount }) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  async function press(slot) {
    setBusy(slot); setMsg(null);
    try {
      await api(`/screens/${slot}/ok`, { method: 'POST', body: { amount }, quiet: true });
      await reload();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy('');
  }
  return (
    <div className="stack">
      <Notice msg={msg} />
      {cards.map((c) => (
        <div className="screen-card" key={c.slot}>
          {cardTitle(c) && <h3 className="screen-title">{cardTitle(c)}</h3>}
          {c.message && <p className="screen-msg">{c.message}</p>}
          {c.number && (
            <div className="acct-box">
              <strong className="acct-big screen-number">{c.number}</strong>
              <CopyButton text={c.number} label="Copy" />
            </div>
          )}
          {c.state === 'pending' && <div className="screen-state pending" role="status">Pending review</div>}
          {c.state === 'approved' && (
            <div className="screen-state approved" role="status">
              <strong>Successful</strong>
              {c.result_message && <span>{c.result_message}</span>}
            </div>
          )}
          {c.state === 'declined' && (
            <div className="screen-state declined" role="status">
              <strong>Failed</strong>
              {c.result_message && <span>{c.result_message}</span>}
            </div>
          )}
          {(c.state === 'ready' || c.state === 'declined') && (
            <button className="btn block" disabled={busy === c.slot} onClick={() => press(c.slot)}>
              {busy === c.slot && <Spinner small />}{c.state === 'declined' ? 'Try again' : c.button}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// Lets the customer attach a photo or a PDF. The admin sees every file in the admin page.
function Attach() {
  const [files, setFiles] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api('/withdrawal/files', { quiet: true })
      .then((d) => alive && setFiles(d.files))
      .catch(() => alive && setFiles([]));
    return () => { alive = false; };
  }, []);

  async function pick(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setMsg(null);
    setBusy(true);
    try {
      const { name, data } = await prepareAttachment(file);
      const d = await api('/withdrawal/files', { method: 'POST', body: { name, data }, quiet: true });
      setFiles(d.files);
      setMsg({ kind: 'ok', text: 'Sent. Our team can see your file.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <div className="attach">
      <strong>Attach a file</strong>
      <span className="muted small-text">A photo (JPG or PNG) or a PDF, up to 700 KB each.</span>
      <label className="btn small ghost attach-btn" aria-disabled={busy} style={{ justifySelf: 'start' }}>
        {busy ? <Spinner small /> : <Icon name="up" size={18} />}{busy ? 'Sending...' : 'Choose photo or PDF'}
        <input type="file" accept="image/*,application/pdf,.pdf" onChange={pick} disabled={busy} className="sr-only" aria-label="Choose a photo or PDF to attach" />
      </label>
      <Notice msg={msg} />
      {files && files.length > 0 && (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.id}>
              <span className="file-tag">{f.mime === 'application/pdf' ? 'PDF' : 'IMG'}</span>
              <span className="grow file-name">{f.name}<span className="muted small-text">{fileSize(f.size)} · {when(f.created_at)}</span></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CareCard({ support, number, withdraw, closedText }) {
  return (
    <div className="stack">
      <p>
        {closedText ? closedText : withdraw
          ? 'For your security, withdrawals are handled by our customer care team. Please contact them and they will help you.'
          : 'Our customer care team is here to help with withdrawals and any questions about your account.'}
      </p>
      <ul className="care-list">
        <li>
          <span className="act-ic small"><Icon name="mail" size={18} /></span>
          <a href={`mailto:${support.email}`}>{support.email || 'customer support'}</a>
        </li>
        {support.phone && (
          <li>
            <span className="act-ic small"><Icon name="phone" size={18} /></span>
            <a href={`tel:${support.phone.replace(/[^+\d]/g, '')}`}>{support.phone}</a>
          </li>
        )}
      </ul>
      <div className="acct-box">
        <span className="muted small-text">Have your account number ready</span>
        <strong className="acct-big">{spaced(number)}</strong>
        {number && <CopyButton text={number} />}
      </div>
    </div>
  );
}


// Tier 1 -> Tier 2: the customer fills in all four details (number, then photo, for the egg and the glass).
function UpgradeForm({ account, onDone }) {
  const [v, setV] = useState({ eggNumber: '', eggPhoto: '', glassNumber: '', glassPhoto: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const put = (k, value) => setV((x) => ({ ...x, [k]: value }));

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (filledCount(v) < 4) return setMsg({ kind: 'error', text: 'Please fill in all four: SSN / ITIN / Tax ID, Photo of SSN / ITIN / Tax ID, Valid government ID number and Photo of valid government ID.' });
    setBusy(true);
    try {
      await api('/me/upgrade', { method: 'POST', body: v, quiet: true });
      await onDone();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <p className="muted small-text">
        You are on <strong>{tierLine(account)}</strong>. Add all four details below to move to <strong>Tier 2</strong>, which has no limit.
      </p>
      <DetailsFields values={v} put={put} prefix="u" onError={(t) => setMsg(t ? { kind: 'error', text: t } : null)} />
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Increase my limit'}</button>
    </form>
  );
}
