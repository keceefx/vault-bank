import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { usd, when } from '../utils';
import Notice from '../components/Notice';

const ACTIONS = {
  send: { label: 'Send money', path: '/admin/send', field: 'amount', amountLabel: 'Amount to send ($)', reasonRequired: false },
  deduct: { label: 'Deduct', path: '/admin/deduct', field: 'amount', amountLabel: 'Amount to deduct ($)', reasonRequired: true },
  set: { label: 'Set balance', path: '/admin/set-balance', field: 'newBalance', amountLabel: 'New balance ($)', reasonRequired: true },
};

export default function AdminPanel() {
  const [tab, setTab] = useState('customers');
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [selected, setSelected] = useState(null); // account number
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('send');
  const [form, setForm] = useState({ amount: '', reason: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [u, l] = await Promise.all([api('/admin/users'), api('/admin/logs')]);
      setUsers(u.users);
      setLogs(l.logs);
    } catch (e) {
      setMsg({ kind: 'error', text: e.message });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const user = users.find((u) => u.account_number === selected);
  const totalHeld = users.reduce((sum, u) => sum + u.balance, 0);
  const q = query.trim().toLowerCase();
  const shown = users.filter((u) => `${u.name} ${u.email} ${u.account_number}`.toLowerCase().includes(q));
  const a = ACTIONS[action];

  function pick(accountNumber) {
    setSelected(accountNumber);
    setMsg(null);
  }

  async function submit(e) {
    e.preventDefault();
    if (!user) return;

    if (action === 'deduct' && !window.confirm(`Take $${form.amount} out of ${user.name}'s account?`)) return;
    if (action === 'set' && !window.confirm(`Set ${user.name}'s balance to $${form.amount}?`)) return;

    setBusy(true);
    setMsg(null);
    try {
      const body = { accountNumber: user.account_number, reason: form.reason, [a.field]: form.amount };
      const r = await api(a.path, { method: 'POST', body });
      setMsg({ kind: 'ok', text: `Done. ${user.name}'s balance is now ${usd(r.new_balance)}.` });
      setForm({ amount: '', reason: '' });
      await load();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <div className="stats">
        <div className="card stat"><span className="muted">Customers</span><strong>{users.length}</strong></div>
        <div className="card stat"><span className="muted">Total held</span><strong>{usd(totalHeld)}</strong></div>
      </div>

      <div className="tabs" role="tablist">
        <button className="tab" role="tab" aria-selected={tab === 'customers'} onClick={() => setTab('customers')}>Customers</button>
        <button className="tab" role="tab" aria-selected={tab === 'logs'} onClick={() => setTab('logs')}>Activity log</button>
      </div>

      {tab === 'customers' && (
        <div className="two">
          <section className="card">
            <div className="field">
              <label htmlFor="search">Search customers</label>
              <input id="search" placeholder="Name, email or account number" value={query}
                onChange={(e) => setQuery(e.target.value)} />
            </div>
            {shown.length === 0 ? (
              <p className="muted">No customers found.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Customer</th><th>Account</th><th className="num">Balance</th><th></th></tr>
                  </thead>
                  <tbody>
                    {shown.map((u) => (
                      <tr key={u.id} className={u.account_number === selected ? 'selected' : ''}>
                        <td>{u.name}<br /><span className="muted small-text">{u.email}</span></td>
                        <td>{u.account_number}</td>
                        <td className="num">{usd(u.balance)}</td>
                        <td><button className="btn small ghost" onClick={() => pick(u.account_number)}>Manage</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card" aria-label="Manage customer">
            {!user ? (
              <>
                <h2>Manage a customer</h2>
                <p className="muted">Choose "Manage" on a customer to see their details and change their balance.</p>
                <Notice msg={msg} />
              </>
            ) : (
              <>
                <h2>{user.name}</h2>
                <p className="balance-line">{usd(user.balance)}</p>
                <dl className="details compact">
                  <div><dt>Account</dt><dd>{user.account_number}</dd></div>
                  <div><dt>Email</dt><dd>{user.email}</dd></div>
                  <div><dt>Age</dt><dd>{user.age}</dd></div>
                  <div><dt>Phone</dt><dd>{user.phone}</dd></div>
                  <div><dt>Country</dt><dd>{user.country}</dd></div>
                  <div><dt>Situation</dt><dd>{user.situation}</dd></div>
                  <div className="full"><dt>Address</dt><dd>{user.address}</dd></div>
                  <div className="full"><dt>Joined</dt><dd>{when(user.created_at)}</dd></div>
                </dl>

                <form onSubmit={submit} className="stack">
                  <div className="seg" role="group" aria-label="What to do">
                    {Object.entries(ACTIONS).map(([key, v]) => (
                      <button type="button" key={key} aria-pressed={action === key} onClick={() => { setAction(key); setMsg(null); }}>
                        {v.label}
                      </button>
                    ))}
                  </div>
                  <div className="field">
                    <label htmlFor="a-amount">{a.amountLabel}</label>
                    <input id="a-amount" inputMode="decimal" placeholder="0.00" required value={form.amount}
                      onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="a-reason">{a.reasonRequired ? 'Reason (required)' : 'Note (optional)'}</label>
                    <input id="a-reason" required={a.reasonRequired} value={form.reason}
                      onChange={(e) => setForm({ ...form, reason: e.target.value })} />
                  </div>
                  <Notice msg={msg} />
                  <button className="btn" disabled={busy}>{busy ? 'Saving...' : a.label}</button>
                </form>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'logs' && (
        <section className="card">
          <h2>Activity log</h2>
          <p className="muted">Every balance change is recorded here and cannot be edited or deleted.</p>
          {logs.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th><th>Admin</th><th>Customer</th>
                    <th className="num">Before</th><th className="num">After</th><th className="num">Change</th><th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => {
                    const diff = l.new_balance - l.old_balance;
                    return (
                      <tr key={l.id}>
                        <td>{when(l.created_at)}</td>
                        <td>{l.admin_name}</td>
                        <td>{l.user_name}<br /><span className="muted small-text">{l.account_number}</span></td>
                        <td className="num">{usd(l.old_balance)}</td>
                        <td className="num">{usd(l.new_balance)}</td>
                        <td className={`num ${diff < 0 ? 'neg' : 'pos'}`}>{diff < 0 ? '-' : '+'}{usd(Math.abs(diff))}</td>
                        <td>{l.reason}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
