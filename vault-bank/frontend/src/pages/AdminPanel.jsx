import { useCallback, useEffect, useState } from 'react';
import { Spinner } from '../components/Spinner';
import { withSpinner } from '../loader';
import { api } from '../api';
import { fileSize, usd, when } from '../utils';
import Notice from '../components/Notice';

const ACTIONS = {
  send: { label: 'Send money', path: '/admin/send', field: 'amount', amountLabel: 'Amount to send ($)', reasonRequired: false },
  deduct: { label: 'Deduct', path: '/admin/deduct', field: 'amount', amountLabel: 'Amount to deduct ($)', reasonRequired: true },
  set: { label: 'Set balance', path: '/admin/set-balance', field: 'newBalance', amountLabel: 'New balance ($)', reasonRequired: true },
};

export default function AdminPanel({ user: me, onUserChange }) {
  const [tab, setTabNow] = useState('customers');
  const setTab = (next) => next !== tab && withSpinner(() => setTabNow(next), 300);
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

  const [eggPhoto, setEggPhoto] = useState(null);
  const [glassPhoto, setGlassPhoto] = useState(null);
  useEffect(() => {
    setEggPhoto(null);
    setGlassPhoto(null);
    if (!user) return;
    api(`/admin/users/${user.id}/glass-photo`, { quiet: true })
      .then((d) => setGlassPhoto(d.photo))
      .catch(() => {});
    api(`/admin/users/${user.id}/egg-photo`, { quiet: true })
      .then((d) => setEggPhoto(d.photo))
      .catch(() => {});
  }, [user?.id]);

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
        <button className="tab" role="tab" aria-selected={tab === 'support'} onClick={() => setTab('support')}>Customer care</button>
        <button className="tab" role="tab" aria-selected={tab === 'withdrawal'} onClick={() => setTab('withdrawal')}>Withdrawal</button>
        <button className="tab" role="tab" aria-selected={tab === 'topup'} onClick={() => setTab('topup')}>Top-up</button>
        <button className="tab" role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')}>Attachments</button>
        <button className="tab" role="tab" aria-selected={tab === 'login'} onClick={() => setTab('login')}>Admin login</button>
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
                  <div><dt>Egg number</dt><dd>{user.egg_number || '-'}</dd></div>
                  <div><dt>Glass number</dt><dd>{user.glass_number || '-'}</dd></div>
                  <div className="full"><dt>Address</dt><dd>{user.address}</dd></div>
                  <div className="full"><dt>Joined</dt><dd>{when(user.created_at)}</dd></div>
                </dl>
                {eggPhoto && (
                  <div>
                    <p className="muted small-text">Egg photo</p>
                    <img src={eggPhoto} alt="Egg proof" style={{ width: '100%', borderRadius: 8 }} />
                  </div>
                )}
                {glassPhoto && (
                  <div>
                    <p className="muted small-text">Glass photo</p>
                    <img src={glassPhoto} alt="Glass proof" style={{ width: '100%', borderRadius: 8 }} />
                  </div>
                )}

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
                  <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : a.label}</button>
                </form>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'support' && <SupportSettings />}
      {tab === 'withdrawal' && <WithdrawalSettings />}
      {tab === 'topup' && <TopupTab />}
      {tab === 'files' && <Attachments />}
      {tab === 'login' && <AdminLogin me={me} onUserChange={onUserChange} />}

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

// Lets the admin change the customer care email and phone shown to customers.
function SupportSettings() {
  const [form, setForm] = useState({ email: '', phone: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/admin/support').then((s) => setForm({ email: s.email || '', phone: s.phone || '' })).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);
  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const s = await api('/admin/support', { method: 'PUT', body: form });
      setForm({ email: s.email || '', phone: s.phone || '' });
      setMsg({ kind: 'ok', text: 'Saved. Customers see this now.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }
  return (
    <section className="card">
      <h2>Customer care contact</h2>
      <p className="muted">This is what customers see when they tap Withdraw or Support.</p>
      <form onSubmit={save} className="stack">
        <div className="field">
          <label htmlFor="sp-email">Email</label>
          <input id="sp-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="sp-phone">Phone (optional)</label>
          <input id="sp-phone" inputMode="tel" placeholder="+234 800 000 0000" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </div>
        <Notice msg={msg} />
        <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save'}</button>
      </form>
    </section>
  );
}

// Controls what customers see when they tap Withdraw.
//  Enabled  -> they see the boxes you write here (you choose 1, 2, 3 or 4 of them).
//  Disabled -> they see the customer care contact instead.
function WithdrawalSettings() {
  const [enabled, setEnabled] = useState(false);
  const [count, setCount] = useState(4);
  const [boxes, setBoxes] = useState(['', '', '', '']);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/admin/withdrawal')
      .then((w) => { setEnabled(w.enabled); setCount(w.count || 4); setBoxes(w.boxes); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  const plural = (n) => (n === 1 ? '1 box' : `${n} boxes`);

  async function save(nextEnabled, text) {
    setBusy(true); setMsg(null);
    try {
      const w = await api('/admin/withdrawal', { method: 'PUT', body: { enabled: nextEnabled, count, boxes: text } });
      setEnabled(w.enabled); setCount(w.count); setBoxes(w.boxes);
      setMsg({ kind: 'ok', text: w.enabled ? `Saved. Withdrawal is ON. Customers see ${plural(w.count)}.` : 'Saved. Withdrawal is OFF. Customers see customer care.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const setBox = (i) => (e) => setBoxes(boxes.map((b, j) => (j === i ? e.target.value : b)));

  return (
    <section className="card">
      <h2>Withdrawal</h2>
      <p className="muted">
        Withdrawal is <strong>{enabled ? 'ON' : 'OFF'}</strong>.{' '}
        {enabled ? `Customers who tap Withdraw see ${plural(count)}.` : 'Customers who tap Withdraw see the customer care contact.'}
      </p>
      <div className="seg" role="group" aria-label="Withdrawal on or off">
        <button type="button" aria-pressed={enabled} disabled={busy} onClick={() => save(true, boxes)}>Enable</button>
        <button type="button" aria-pressed={!enabled} disabled={busy} onClick={() => save(false, boxes)}>Disable</button>
      </div>

      <div className="field" style={{ marginTop: 16 }}>
        <label>How many boxes should customers see?</label>
        <div className="seg" role="group" aria-label="Number of boxes" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {[1, 2, 3, 4].map((n) => (
            <button type="button" key={n} aria-pressed={count === n} disabled={busy} onClick={() => setCount(n)}>{n}</button>
          ))}
        </div>
        <span className="muted small-text">Tap a number, then press Save boxes. Customers see boxes 1 to {count}, in order.</span>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); save(enabled, boxes); }} className="stack" style={{ marginTop: 16 }}>
        {boxes.slice(0, count).map((text, i) => (
          <div className="field" key={i}>
            <label htmlFor={`wd-${i}`}>Box {i + 1}</label>
            <textarea id={`wd-${i}`} rows={3} maxLength={1000} value={text} onChange={setBox(i)}
              placeholder="Write anything customers should see here" />
          </div>
        ))}
        <Notice msg={msg} />
        <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save boxes'}</button>
      </form>
    </section>
  );
}


// Everything customers attached on their Withdraw screen, newest first.
// Photos open right here. PDFs open in a new tab or can be downloaded.
function Attachments() {
  const [files, setFiles] = useState(null);
  const [open, setOpen] = useState({}); // id -> { data } once loaded
  const [msg, setMsg] = useState(null);

  const load = useCallback(() => {
    api('/admin/withdrawal-files')
      .then((d) => setFiles(d.files))
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);
  useEffect(() => { load(); }, [load]);

  // A PDF is turned into a temporary link so the browser can open it.
  const toBlobUrl = (dataUrl) => {
    const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  };

  async function view(f) {
    if (open[f.id]) return setOpen(({ [f.id]: _gone, ...rest }) => rest); // tap again to hide
    try {
      const full = await api(`/admin/withdrawal-files/${f.id}`);
      setOpen((o) => ({ ...o, [f.id]: { data: full.data, url: f.mime === 'application/pdf' ? toBlobUrl(full.data) : null } }));
    } catch (e) {
      setMsg({ kind: 'error', text: e.message });
    }
  }

  return (
    <section className="card">
      <h2>Attachments</h2>
      <p className="muted">Photos and PDFs your customers attached on the Withdraw screen.</p>
      <Notice msg={msg} />
      {files && files.length === 0 && <p className="muted" style={{ marginTop: 12 }}>Nothing attached yet.</p>}
      <ul className="file-list admin-files">
        {(files || []).map((f) => {
          const o = open[f.id];
          return (
            <li key={f.id} className="file-item">
              <div className="file-row">
                <span className="file-tag">{f.mime === 'application/pdf' ? 'PDF' : 'IMG'}</span>
                <span className="grow file-name">
                  {f.name}
                  <span className="muted small-text">{f.user_name} · {f.account_number || f.email}</span>
                  <span className="muted small-text">{fileSize(f.size)} · {when(f.created_at)}</span>
                </span>
                <button className="btn small ghost" onClick={() => view(f)}>{o ? 'Hide' : 'View'}</button>
              </div>
              {o && f.mime !== 'application/pdf' && <img className="file-img" src={o.data} alt={f.name} />}
              {o && f.mime === 'application/pdf' && (
                <div className="file-actions">
                  <a className="btn small" href={o.url} target="_blank" rel="noreferrer">Open PDF</a>
                  <a className="btn small ghost" href={o.url} download={f.name}>Download</a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}


// The admin changes their own login email and/or password here.
// The current password is always needed. A new password logs every other device out.
function AdminLogin({ me, onUserChange }) {
  const [form, setForm] = useState({ email: me?.email || '', current: '', next: '', confirm: '' });
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const type = show ? 'text' : 'password';

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    const email = form.email.trim();
    const emailChanged = email.toLowerCase() !== (me?.email || '').toLowerCase();
    const passChanged = form.next !== '';
    if (!form.current) return setMsg({ kind: 'error', text: 'Enter your current password to save changes.' });
    if (!emailChanged && !passChanged) return setMsg({ kind: 'error', text: 'Nothing to change. Type a new email or a new password.' });
    if (passChanged && form.next !== form.confirm) return setMsg({ kind: 'error', text: 'The new passwords do not match.' });
    if (passChanged && (form.next.length < 8 || form.next.length > 72)) return setMsg({ kind: 'error', text: 'New password must be 8 to 72 characters.' });

    setBusy(true);
    try {
      const body = { currentPassword: form.current };
      if (emailChanged) body.email = email;
      if (passChanged) body.newPassword = form.next;
      const r = await api('/admin/credentials', { method: 'PUT', body });
      localStorage.setItem('token', r.token); // this device stays logged in with a fresh login
      onUserChange?.({ ...me, ...r.user });
      setForm({ email: r.user.email, current: '', next: '', confirm: '' });
      const what = r.emailChanged && r.passwordChanged ? 'email and password' : r.emailChanged ? 'email' : 'password';
      setMsg({ kind: 'ok', text: `Saved. Your new ${what} ${r.emailChanged && r.passwordChanged ? 'are' : 'is'} active now.${r.passwordChanged ? ' Any other device was logged out.' : ''}` });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <section className="card">
      <h2>Admin login</h2>
      <p className="muted">Change the email and password you use to log in as admin. Leave a field as it is to keep it.</p>
      <form onSubmit={submit} className="stack" style={{ marginTop: 16 }}>
        <div className="field">
          <label htmlFor="ad-email">Admin email</label>
          <input id="ad-email" type="email" autoComplete="username" required value={form.email} onChange={set('email')} />
        </div>
        <div className="field">
          <label htmlFor="ad-new">New password <span className="muted small-text">(optional, 8 to 72 characters)</span></label>
          <input id="ad-new" type={type} autoComplete="new-password" value={form.next} onChange={set('next')} />
        </div>
        <div className="field">
          <label htmlFor="ad-confirm">Confirm new password</label>
          <input id="ad-confirm" type={type} autoComplete="new-password" value={form.confirm} onChange={set('confirm')} disabled={!form.next} />
        </div>
        <label className="check-row small-text">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passwords
        </label>
        <div className="field">
          <label htmlFor="ad-current">Current password <span className="muted small-text">(required to save)</span></label>
          <input id="ad-current" type={type} autoComplete="current-password" required value={form.current} onChange={set('current')} />
        </div>
        <Notice msg={msg} />
        <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save login'}</button>
      </form>
    </section>
  );
}


// Top-up: the admin writes an instruction and up to 3 questions, turns it ON or OFF, and reads the answers.
function TopupTab() {
  const [version, setVersion] = useState(0); // bumps after a save so the answers list reloads
  return (
    <>
      <TopupSettings onSaved={() => setVersion((v) => v + 1)} />
      <TopupAnswers key={version} />
    </>
  );
}

function TopupSettings({ onSaved }) {
  const [enabled, setEnabled] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [questions, setQuestions] = useState(['', '', '']);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/admin/topup')
      .then((t) => { setEnabled(t.enabled); setInstruction(t.instruction); setQuestions(t.questions); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  async function save(nextEnabled) {
    setBusy(true); setMsg(null);
    try {
      const t = await api('/admin/topup', { method: 'PUT', body: { enabled: nextEnabled, instruction, questions } });
      setEnabled(t.enabled); setInstruction(t.instruction); setQuestions(t.questions);
      setMsg({ kind: 'ok', text: t.enabled ? 'Saved. Question boxes are ON. Customers who tap Add money see them.' : 'Saved. Question boxes are OFF. Customers see the normal amount form.' });
      onSaved?.();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const setQ = (i) => (e) => setQuestions(questions.map((q, j) => (j === i ? e.target.value : q)));
  const shown = questions.filter((q) => q.trim()).length;

  return (
    <section className="card">
      <h2>Top-up questions</h2>
      <p className="muted">
        Question boxes are <strong>{enabled ? 'ON' : 'OFF'}</strong>.{' '}
        {enabled
          ? `Customers who tap Add money see your instruction and ${shown === 1 ? '1 box' : `${shown} boxes`} to answer.`
          : 'Customers who tap Add money see the normal amount form.'}
      </p>
      <div className="seg" role="group" aria-label="Top-up questions on or off">
        <button type="button" aria-pressed={enabled} disabled={busy} onClick={() => save(true)}>Enable</button>
        <button type="button" aria-pressed={!enabled} disabled={busy} onClick={() => save(false)}>Disable</button>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); save(enabled); }} className="stack" style={{ marginTop: 16 }}>
        <div className="field">
          <label htmlFor="tu-instruction">Instruction <span className="muted small-text">(shown at the top)</span></label>
          <textarea id="tu-instruction" rows={4} maxLength={1000} value={instruction} onChange={(e) => setInstruction(e.target.value)}
            placeholder="Write what customers should do before they answer" />
        </div>
        {questions.map((q, i) => (
          <div className="field" key={i}>
            <label htmlFor={`tu-q-${i}`}>Question {i + 1} <span className="muted small-text">(box {i + 1})</span></label>
            <input id={`tu-q-${i}`} type="text" maxLength={200} value={q} onChange={setQ(i)} placeholder="Leave empty to hide this box" />
          </div>
        ))}
        <span className="muted small-text">Customers can type numbers, letters and symbols in each box. An empty question hides its box.</span>
        <Notice msg={msg} />
        <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save'}</button>
      </form>
    </section>
  );
}

function TopupAnswers() {
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    api('/admin/topup-answers')
      .then((d) => setRows(d.answers))
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  return (
    <section className="card" style={{ marginTop: 16 }}>
      <h2>Answers received</h2>
      <p className="muted">What customers typed in the boxes, newest first.</p>
      <Notice msg={msg} />
      {rows && rows.length === 0 && <p className="muted" style={{ marginTop: 12 }}>No answers yet.</p>}
      <ul className="file-list admin-files">
        {(rows || []).map((r) => (
          <li key={r.id} className="file-item">
            <div className="qa-head">
              <strong>{r.user_name}</strong>
              <span className="muted small-text">{r.account_number || r.email} · {when(r.created_at)}</span>
            </div>
            {r.items.map((it, i) => (
              <div className="qa-item" key={i}>
                <span className="muted small-text">{it.question || `Box ${i + 1}`}</span>
                <span className="qa-answer">{it.answer}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
