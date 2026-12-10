import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { SHOW_DEMO_NOTICE, dayLabel, firstName, greeting, initials, spaced, timeOnly, usd } from '../utils';
import { ThemeButton } from '../components/Header';
import Icon from '../components/Icons';
import Sheet from '../components/Sheet';
import CopyButton from '../components/CopyButton';
import Notice from '../components/Notice';

const TITLE = { deposit: 'Money added', admin_credit: 'Credit from Vault Bank', admin_debit: 'Debit by Vault Bank' };
const isOut = (t) => t.type === 'admin_debit';

export default function Dashboard({ onLogout }) {
  const [tab, setTab] = useState('home'); // home | activity | profile
  const [me, setMe] = useState(null);
  const [account, setAccount] = useState(null);
  const [txs, setTxs] = useState([]);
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
      const [m, b, t] = await Promise.all([api('/me'), api('/balance'), api('/transactions')]);
      setMe(m.user);
      setAccount(b);
      setTxs(t.transactions);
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
              <span className="bal-tag">USD · Vault Bank</span>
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

        {tab === 'activity' && <Activity txs={txs} />}

        {tab === 'profile' && (
          <Profile me={me} number={number} support={support} onLogout={onLogout} onSupport={() => setSheet('support')} />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main">
        {[['home', 'Home', 'home'], ['activity', 'Activity', 'list'], ['profile', 'Profile', 'user']].map(([key, label, icon]) => (
          <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
            <Icon name={icon} size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {sheet === 'add' && (
        <AddMoney
          onClose={closeSheet}
          onDone={async (balance) => {
            closeSheet();
            setToast(`Money added. Balance: ${usd(balance)}`);
            await load();
          }}
        />
      )}
      {(sheet === 'withdraw' || sheet === 'support') && (
        <Sheet title={sheet === 'withdraw' ? 'Withdraw money' : 'Customer care'} onClose={closeSheet}>
          <CareCard support={support} number={number} withdraw={sheet === 'withdraw'} />
        </Sheet>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function TxRow({ t, showDay = false }) {
  const out = isOut(t);
  const detail = [t.type !== 'deposit' && t.note ? t.note : null, showDay ? `${dayLabel(t.created_at)}, ${timeOnly(t.created_at)}` : timeOnly(t.created_at)]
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

function Activity({ txs }) {
  const [filter, setFilter] = useState('all');
  const list = txs.filter((t) => filter === 'all' || (filter === 'in' ? !isOut(t) : isOut(t)));
  const totalIn = txs.filter((t) => !isOut(t)).reduce((s, t) => s + t.amount, 0);
  const totalOut = txs.filter(isOut).reduce((s, t) => s + t.amount, 0);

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

function Profile({ me, number, support, onLogout, onSupport }) {
  return (
    <>
      <div className="profile-head">
        <span className="avatar big">{initials(me?.name) || '·'}</span>
        <h1>{me?.name}</h1>
        <span className="muted">{me?.email}</span>
      </div>

      <section className="list-card">
        <Row label="Account number" value={spaced(number)} extra={number && <CopyButton text={number} />} />
        <Row label="Currency" value="US Dollar (USD)" />
        <Row label="Age" value={me?.age} />
        <Row label="Phone" value={me?.phone} />
        <Row label="Country" value={me?.country} />
        <Row label="Situation" value={me?.situation} />
        <Row label="Address" value={me?.address} />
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
      {SHOW_DEMO_NOTICE && <p className="center muted small-text">Vault Bank demo · Fake money only</p>}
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

function AddMoney({ onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const a = await api('/deposit', { method: 'POST', body: { amount } });
      onDone(a.balance);
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  return (
    <Sheet title="Add money" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <div className="field">
          <label htmlFor="amt">Amount (USD)</label>
          <div className="amount-field">
            <span>$</span>
            <input id="amt" inputMode="decimal" placeholder="0.00" required autoFocus value={amount}
              onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        <div className="chips" role="group" aria-label="Quick amounts">
          {[50, 100, 500, 1000].map((n) => (
            <button type="button" key={n} onClick={() => setAmount(String(n))}>${n}</button>
          ))}
        </div>
        <Notice msg={msg} />
        <button className="btn block" disabled={busy}>{busy ? 'Adding...' : 'Add money'}</button>
      </form>
    </Sheet>
  );
}

function CareCard({ support, number, withdraw }) {
  return (
    <div className="stack">
      <p>
        {withdraw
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
