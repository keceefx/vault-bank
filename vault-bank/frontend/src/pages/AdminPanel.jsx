import { useCallback, useEffect, useState } from 'react';
import { Spinner } from '../components/Spinner';
import { withSpinner } from '../loader';
import { api } from '../api';
import { fileSize, tierLine, usd, when, whenMs } from '../utils';
import { ImageViewer, PhotoThumb } from '../components/Photo';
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
  const [pending, setPending] = useState(0); // top-ups waiting for approval

  const load = useCallback(async () => {
    try {
      const [u, l, q] = await Promise.all([api('/admin/users'), api('/admin/logs'), api('/admin/topup-requests?status=pending', { quiet: true }).catch(() => ({ pending: 0 }))]);
      setUsers(u.users);
      setLogs(l.logs);
      setPending(q.pending || 0);
    } catch (e) {
      setMsg({ kind: 'error', text: e.message });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // New top-up requests show up by themselves: check for them every 20 seconds.
  useEffect(() => {
    const t = setInterval(() => {
      api('/admin/topup-requests?status=pending', { quiet: true }).then((q) => setPending(q.pending || 0)).catch(() => {});
    }, 20000);
    return () => clearInterval(t);
  }, []);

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
        <button className="tab" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>Requests{pending > 0 && <span className="count-badge">{pending}</span>}</button>
        <button className="tab" role="tab" aria-selected={tab === 'logs'} onClick={() => setTab('logs')}>Activity log</button>
        <button className="tab" role="tab" aria-selected={tab === 'support'} onClick={() => setTab('support')}>Customer care</button>
        <button className="tab" role="tab" aria-selected={tab === 'withdrawal'} onClick={() => setTab('withdrawal')}>Withdrawal (all)</button>
        <button className="tab" role="tab" aria-selected={tab === 'topup'} onClick={() => setTab('topup')}>Top-up (all)</button>
        <button className="tab" role="tab" aria-selected={tab === 'limits'} onClick={() => setTab('limits')}>Limits</button>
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
                        <td>{u.name}<br /><span className="muted small-text">{u.email}</span><br /><span className="tier-pill">{tierLine(u)}</span>{u.topup_locked && <span className="lock-pill">Top-up locked</span>}{u.withdraw_locked && <span className="lock-pill">Withdraw locked</span>}</td>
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
                  <div><dt>Level</dt><dd>{tierLine(user)}</dd></div>
                  <div><dt>Holds</dt><dd>{usd(user.held)}</dd></div>
                  <div><dt>SSN / ITIN / Tax ID</dt><dd>{user.egg_number || '-'}</dd></div>
                  <div><dt>Valid government ID number</dt><dd>{user.glass_number || '-'}</dd></div>
                  <div className="full"><dt>Address</dt><dd>{user.address}</dd></div>
                  <div className="full"><dt>Joined</dt><dd>{when(user.created_at)}</dd></div>
                </dl>
                {(eggPhoto || glassPhoto) && (
                  <div className="photo-pair">
                    {eggPhoto && <div><p className="muted small-text">Photo of SSN / ITIN / Tax ID (tap to enlarge)</p><PhotoThumb src={eggPhoto} alt="Photo of SSN / ITIN / Tax ID" size={72} /></div>}
                    {glassPhoto && <div><p className="muted small-text">Photo of valid government ID (tap to enlarge)</p><PhotoThumb src={glassPhoto} alt="Photo of valid government ID" size={72} /></div>}
                  </div>
                )}

                <LimitControl user={user} onChanged={load} />
                  <LockControl user={user} onChanged={load} />
                <CustomerCards user={user} onChanged={load} />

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
      {tab === 'limits' && <TierSettings onSaved={load} />}
      {tab === 'requests' && <><CardRequests onChanged={load} onOpenFiles={() => setTab('files')} /><TopupRequests onChanged={load} /></>}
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

  const [viewer, setViewer] = useState(null);

  async function view(f) {
    if (f.mime !== 'application/pdf') {
      // Photos open full screen: tap the picture to see it at full size.
      try {
        const full = await api(`/admin/withdrawal-files/${f.id}`);
        setViewer({ src: full.data, alt: f.name });
      } catch (e) {
        setMsg({ kind: 'error', text: e.message });
      }
      return;
    }
    if (open[f.id]) return setOpen(({ [f.id]: _gone, ...rest }) => rest); // tap again to hide
    try {
      const full = await api(`/admin/withdrawal-files/${f.id}`);
      setOpen((o) => ({ ...o, [f.id]: { data: full.data, url: toBlobUrl(full.data) } }));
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
                <button type="button" className="file-tag as-btn" onClick={() => view(f)} aria-label={`Open ${f.name}`}>{f.mime === 'application/pdf' ? 'PDF' : 'IMG'}</button>
                <span className="grow file-name">
                  {f.name}
                  <span className="muted small-text">{f.user_name} · {f.account_number || f.email}</span>
                  <span className="muted small-text">{fileSize(f.size)} · {when(f.created_at)}</span>
                </span>
                <button className="btn small ghost" onClick={() => view(f)}>{o ? 'Hide' : f.mime === 'application/pdf' ? 'View' : 'Open'}</button>
              </div>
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
      {viewer && <ImageViewer src={viewer.src} alt={viewer.alt} onClose={() => setViewer(null)} />}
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
              {r.amount_cents != null && <span className="ask-amount">Wants to top up <strong>{usd(r.amount_cents)}</strong></span>}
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


// One customer's tier and limit. The admin can lift or lower it any time.
function LimitControl({ user, onChanged }) {
  const [tier, setTier] = useState(user.tier);
  const [custom, setCustom] = useState(user.limit_cents == null ? '' : String(user.limit_cents / 100));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  // A refresh (for example right after Save) shows the saved values and keeps the "Saved" message.
  useEffect(() => {
    setTier(user.tier);
    setCustom(user.limit_cents == null ? '' : String(user.limit_cents / 100));
  }, [user.id, user.tier, user.limit_cents]);
  // Only switching to a different customer clears the message.
  useEffect(() => { setMsg(null); }, [user.id]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api(`/admin/users/${user.id}/limit`, { method: 'PUT', body: { tier, limit: custom.trim() } });
      setMsg({ kind: 'ok', text: `Saved. ${user.name}: ${tierLine({ tier: r.tier, limit: r.limit })}.` });
      await onChanged();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="stack limit-box" aria-label="Customer limit">
      <strong>Limit</strong>
      <span className="muted small-text">
        Now: {tierLine(user)}. Holds {usd(user.held)}. The limit is the most the account may hold in total. Tier 2 has none unless you type one.
      </span>
      <div className="seg" role="group" aria-label="Tier">
        <button type="button" aria-pressed={tier === 1} onClick={() => setTier(1)}>Tier 1</button>
        <button type="button" aria-pressed={tier === 2} onClick={() => setTier(2)}>Tier 2</button>
      </div>
      <div className="field">
        <label htmlFor="lim-custom">Custom limit ($) <span className="muted small-text">(empty = {tier === 2 ? 'no limit' : 'the Tier 1 limit'})</span></label>
        <input id="lim-custom" inputMode="decimal" placeholder={tier === 2 ? 'No limit' : 'Tier 1 limit'} value={custom} onChange={(e) => setCustom(e.target.value)} />
      </div>
      <Notice msg={msg} />
      <button className="btn small" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save limit'}</button>
    </form>
  );
}

// Limits tab: should customers be asked for the egg/glass details (ON/OFF), and the Tier 1 limit.
function TierSettings({ onSaved }) {
  const [enabled, setEnabled] = useState(true);
  const [limit, setLimit] = useState('50000');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/admin/tiers')
      .then((t) => { setEnabled(t.enabled); setLimit(String(t.tier1Limit / 100)); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  async function save(nextEnabled) {
    setBusy(true); setMsg(null);
    try {
      const t = await api('/admin/tiers', { method: 'PUT', body: { enabled: nextEnabled, tier1Limit: limit } });
      setEnabled(t.enabled); setLimit(String(t.tier1Limit / 100));
      setMsg({ kind: 'ok', text: t.enabled ? 'Saved. Customers are asked for the egg and glass details.' : 'Saved. Customers are not asked for the egg and glass details.' });
      onSaved?.();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  return (
    <section className="card">
      <h2>Limits and tiers</h2>
      <p className="muted">
        Egg and glass details are <strong>{enabled ? 'ON' : 'OFF'}</strong>.{' '}
        {enabled
          ? 'Sign-up asks for them (optional) and customers on Tier 1 see an Increase limit button in their Profile. Filling in all four makes them Tier 2: no limit.'
          : 'Customers are not asked for them anywhere. Limits still apply.'}
      </p>
      <div className="seg" role="group" aria-label="Egg and glass details on or off">
        <button type="button" aria-pressed={enabled} disabled={busy} onClick={() => save(true)}>Enable</button>
        <button type="button" aria-pressed={!enabled} disabled={busy} onClick={() => save(false)}>Disable</button>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); save(enabled); }} className="stack" style={{ marginTop: 16 }}>
        <div className="field">
          <label htmlFor="tier1-limit">Tier 1 limit ($)</label>
          <input id="tier1-limit" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          <span className="muted small-text">The most a Tier 1 account may hold. Tier 2 has no limit. To change one customer, open Customers, tap Manage, and use Limit.</span>
        </div>
        <Notice msg={msg} />
        <button className="btn" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save'}</button>
      </form>
    </section>
  );
}


// Per-customer cards: Withdraw 1, Withdraw 2, Top-up 1, Top-up 2. Everything saved here belongs to THIS customer only.
const CARD_LABELS = { withdraw1: 'Withdraw 1', withdraw2: 'Withdraw 2', topup1: 'Top-up 1', topup2: 'Top-up 2' };
const STATE_TEXT = { ready: 'Waiting for the customer', pending: 'Pending review', approved: 'Successful', declined: 'Failed' };

function CustomerCards({ user, onChanged }) {
  const [cards, setCards] = useState(null);
  const [slot, setSlot] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api(`/admin/users/${user.id}/screens`, { quiet: true })
      .then((d) => setCards(d.cards))
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [user.id]);
  useEffect(() => { setCards(null); setSlot(null); setForm(null); setMsg(null); load(); }, [load]);

  function openSlot(c) {
    if (slot === c.slot) { setSlot(null); setForm(null); return; }
    setSlot(c.slot); setMsg(null);
    setForm({
      enabled: !!c.enabled, title: c.title || '', message: c.message || '', number: c.number || '', button: c.button || 'OK',
      success_message: c.success_message || '', failed_message: c.failed_message || '', extra_message: c.extra_message || '',
    });
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api(`/admin/users/${user.id}/screens/${slot}`, { method: 'PUT', body: { ...form, button: form.button.trim() || 'OK' }, quiet: true });
      setMsg({ kind: 'ok', text: `Saved ${CARD_LABELS[slot]} for ${user.name} only. Other customers are not affected.` });
      load();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }
  async function reset() {
    setBusy(true); setMsg(null);
    try {
      await api(`/admin/users/${user.id}/screens/${slot}/reset`, { method: 'POST', quiet: true });
      setMsg({ kind: 'ok', text: 'Reset. The customer sees the card fresh again.' });
      load(); onChanged && onChanged();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const current = cards && cards.find((c) => c.slot === slot);
  return (
    <div className="stack limit-box" aria-label="Customer cards">
      <strong>Cards for {user.name}</strong>
      <span className="muted small-text">Turn a card ON and {user.name} sees only the cards on their Withdraw or Add money screen. Nobody else is affected.</span>
      {!cards && <Spinner />}
      {cards && (
        <div className="card-buttons">
          {cards.map((c) => (
            <button key={c.slot} type="button" className={`btn small ${slot === c.slot ? '' : 'ghost'}`} onClick={() => openSlot(c)}>
              {CARD_LABELS[c.slot]}{c.enabled ? ' • ON' : ''}
            </button>
          ))}
        </div>
      )}
      {form && current && (
        <form onSubmit={save} className="stack">
          <div className="field">
            <span className="label-text">{CARD_LABELS[slot]}</span>
            <div className="seg" role="group" aria-label="Card on or off">
              <button type="button" aria-pressed={!form.enabled} onClick={() => setForm({ ...form, enabled: false })}>Off</button>
              <button type="button" aria-pressed={form.enabled} onClick={() => setForm({ ...form, enabled: true })}>On</button>
            </div>
          </div>
          <span className="muted small-text">Customer status: <strong>{STATE_TEXT[current.state]}</strong></span>
          <div className="field"><label htmlFor="cc-title">Title</label><input id="cc-title" maxLength={80} value={form.title} onChange={set('title')} /></div>
          <div className="field"><label htmlFor="cc-msg">Message</label><textarea id="cc-msg" rows={4} maxLength={1000} value={form.message} onChange={set('message')} /></div>
          <div className="field"><label htmlFor="cc-num">Number or code in the dotted box <span className="muted small-text">(has a Copy button)</span></label><input id="cc-num" maxLength={200} autoCapitalize="off" autoCorrect="off" spellCheck={false} value={form.number} onChange={set('number')} /></div>
          <div className="field"><label htmlFor="cc-btn">Button text</label><input id="cc-btn" maxLength={24} value={form.button} onChange={set('button')} placeholder="OK" /></div>
          {slot.startsWith('withdraw') && (
            <div className="field"><label htmlFor="cc-extra">Extra message <span className="muted small-text">(shown just above the upload box; leave empty to show nothing)</span></label><textarea id="cc-extra" rows={3} maxLength={1000} value={form.extra_message} onChange={set('extra_message')} /></div>
          )}
          <div className="field"><label htmlFor="cc-ok">Message when Successful</label><textarea id="cc-ok" rows={2} maxLength={500} value={form.success_message} onChange={set('success_message')} placeholder="Successful." /></div>
          <div className="field"><label htmlFor="cc-no">Message when Failed</label><textarea id="cc-no" rows={2} maxLength={500} value={form.failed_message} onChange={set('failed_message')} placeholder="Failed." /></div>
          <Notice msg={msg} />
          <div className="file-actions">
            <button className="btn small" disabled={busy}>{busy && <Spinner small />}Save {CARD_LABELS[slot]}</button>
            <button type="button" className="btn small ghost" disabled={busy} onClick={reset}>Reset status</button>
          </div>
        </form>
      )}
      {!form && <Notice msg={msg} />}
    </div>
  );
}

// Customers who tapped OK on a card. Edit the message they will see, then accept (Successful) or decline (Failed).
function CardRequests({ onChanged, onOpenFiles }) {
  const [rows, setRows] = useState(null);
  const [files, setFiles] = useState([]); // photos / PDFs customers uploaded on the Withdraw screen
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState({ message: '', amount: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api('/admin/screen-requests', { quiet: true })
      .then((d) => setRows(d.requests))
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
    api('/admin/withdrawal-files', { quiet: true }).then((d) => setFiles(d.files)).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  function review(r) {
    if (open === r.id) return setOpen(null);
    setOpen(r.id); setMsg(null);
    setForm({ message: '', amount: r.kind === 'topup' && r.asked_cents ? String(r.asked_cents / 100) : '' }); // pre-filled with what they asked for
  }
  async function decide(r, kind) {
    setBusy(true); setMsg(null);
    try {
      const body = kind === 'approve' ? { message: form.message, amount: r.kind === 'topup' ? form.amount : '' } : { message: form.message };
      await api(`/admin/screen-requests/${r.id}/${kind}`, { method: 'POST', body, quiet: true });
      setMsg({ kind: 'ok', text: kind === 'approve' ? `${r.user_name}'s ${r.label} is now Successful.` : `${r.user_name}'s ${r.label} is now Failed.` });
      setOpen(null); load(); onChanged && (await onChanged());
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const waiting = (rows || []).filter((r) => r.status === 'pending');
  const done = (rows || []).filter((r) => r.status !== 'pending');
  return (
    <section className="card">
      <h2>Customer cards</h2>
      <p className="muted">Customers who tapped the button on their Withdraw 1/2 or Top-up 1/2 card.</p>
      <Notice msg={msg} />
      {rows && waiting.length === 0 && <p className="muted" style={{ marginTop: 12 }}>Nothing is waiting.</p>}
      <ul className="file-list admin-files">
        {waiting.map((r) => (
          <li key={r.id} className="file-item">
            <div className="file-row">
              <span className="grow file-name">
                {r.user_name} · {r.label} <span className="status-pill pending">Pending</span>
                <span className="muted small-text">{r.account_number} · {whenMs(r.created_ms)}</span>
                {r.asked_cents != null && <span className="ask-amount">{r.kind === 'withdraw' ? 'Wants to withdraw' : 'Wants to top up'} <strong>{usd(r.asked_cents)}</strong></span>}
                {r.kind === 'withdraw' && (() => {
                  const mine = files.filter((f) => f.account_number === r.account_number);
                  return mine.length > 0 && (
                    <span className="ask-amount">
                      Uploaded <strong>{mine.length} file{mine.length === 1 ? '' : 's'}</strong>{' '}
                      <button type="button" className="link-btn" onClick={onOpenFiles}>See them</button>
                    </span>
                  );
                })()}
              </span>
            </div>
            <button className="btn small ghost" onClick={() => review(r)}>{open === r.id ? 'Close' : 'Review'}</button>
            {open === r.id && (
              <div className="stack req-review">
                <div className="field">
                  <label htmlFor={`cr-msg-${r.id}`}>Message the customer will see <span className="muted small-text">(leave empty to use the card's saved message)</span></label>
                  <textarea id={`cr-msg-${r.id}`} rows={3} maxLength={500} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder={`Successful: ${r.default_success || 'Successful.'}  |  Failed: ${r.default_failed || 'Failed.'}`} />
                </div>
                {r.kind === 'topup' && (
                  <div className="field">
                    <label htmlFor={`cr-amt-${r.id}`}>Amount to add ($) <span className="muted small-text">(they asked for {usd(r.asked_cents || 0)}; change it or empty it to add nothing)</span></label>
                    <input id={`cr-amt-${r.id}`} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                  </div>
                )}
                <div className="file-actions">
                  <button className="btn small" disabled={busy} onClick={() => decide(r, 'approve')}>{busy && <Spinner small />}Accept (Successful)</button>
                  <button className="btn small ghost" disabled={busy} onClick={() => decide(r, 'decline')}>Reject (Failed)</button>
                </div>
                
              </div>
            )}
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>Decided</h3>
          <ul className="file-list admin-files">
            {done.slice(0, 15).map((r) => (
              <li key={r.id} className="file-item">
                <div className="file-row">
                  <span className="grow file-name">
                    {r.user_name} · {r.label} <span className={`status-pill ${r.status}`}>{r.status === 'approved' ? 'Successful' : 'Failed'}</span>
                    <span className="muted small-text">{r.account_number}{r.asked_cents != null ? ` · asked ${usd(r.asked_cents)}` : ''}{r.result_message ? ` · ${r.result_message}` : ''}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// Per-customer locks: close Top-up and/or Withdraw for THIS customer only.
function LockControl({ user, onChanged }) {
  const [topup, setTopup] = useState(user.topup_locked);
  const [withdraw, setWithdraw] = useState(user.withdraw_locked);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setTopup(user.topup_locked); setWithdraw(user.withdraw_locked); }, [user.id, user.topup_locked, user.withdraw_locked]);
  useEffect(() => { setMsg(null); }, [user.id]);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api(`/admin/users/${user.id}/locks`, { method: 'PUT', body: { topup, withdraw } });
      const what = r.topup_locked && r.withdraw_locked ? 'Top-up and Withdraw are locked' : r.topup_locked ? 'Top-up is locked' : r.withdraw_locked ? 'Withdraw is locked' : 'Nothing is locked';
      setMsg({ kind: 'ok', text: `Saved. ${what} for ${user.name}. Other customers are not affected.` });
      await onChanged();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const Toggle = ({ label, value, set }) => (
    <div className="field">
      <span className="label-text">{label}</span>
      <div className="seg" role="group" aria-label={label}>
        <button type="button" aria-pressed={!value} onClick={() => set(false)}>Open</button>
        <button type="button" aria-pressed={value} onClick={() => set(true)}>Locked</button>
      </div>
    </div>
  );

  return (
    <form onSubmit={save} className="stack limit-box" aria-label="Customer locks">
      <strong>Locks</strong>
      <span className="muted small-text">Close Top-up and/or Withdraw for {user.name} only. Everyone else keeps using them.</span>
      <Toggle label="Top-up" value={topup} set={setTopup} />
      <Toggle label="Withdraw" value={withdraw} set={setWithdraw} />
      <Notice msg={msg} />
      <button className="btn small" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Save locks'}</button>
    </form>
  );
}

// Top-up requests: what customers asked for. Change the amount if you want, add a detail, then approve or decline.
function TopupRequests({ onChanged }) {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null); // id being reviewed
  const [form, setForm] = useState({ amount: '', note: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api('/admin/topup-requests')
      .then((d) => setRows(d.requests))
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);
  useEffect(() => { load(); }, [load]);

  function review(r) {
    if (open === r.id) return setOpen(null);
    setOpen(r.id);
    setForm({ amount: String(r.amount_cents / 100), note: '' });
    setMsg(null);
  }

  async function decide(r, kind) {
    setBusy(true); setMsg(null);
    try {
      const body = kind === 'approve' ? { amount: form.amount, note: form.note } : { note: form.note };
      const res = await api(`/admin/topup-requests/${r.id}/${kind}`, { method: 'POST', body });
      setMsg({ kind: 'ok', text: kind === 'approve' ? `Approved. ${r.user_name}'s balance is now ${usd(res.new_balance)}.` : `Declined ${r.user_name}'s top-up.` });
      setOpen(null);
      load();
      await onChanged();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
    setBusy(false);
  }

  const waiting = (rows || []).filter((r) => r.status === 'pending');
  const done = (rows || []).filter((r) => r.status !== 'pending');

  return (
    <section className="card">
      <h2>Top-up requests</h2>
      <p className="muted">Customers ask to top up here. No money is added until you approve.</p>
      <Notice msg={msg} />
      {rows && waiting.length === 0 && <p className="muted" style={{ marginTop: 12 }}>Nothing is waiting.</p>}
      <ul className="file-list admin-files">
        {waiting.map((r) => (
          <li key={r.id} className="file-item">
            <div className="file-row">
              <span className="grow file-name">
                {r.user_name} <span className="status-pill pending">Pending</span>
                <span className="muted small-text">{r.account_number} · {when(r.created_at)}</span>
              </span>
              <strong>{usd(r.amount_cents)}</strong>
            </div>
            <button className="btn small ghost" onClick={() => review(r)}>{open === r.id ? 'Close' : 'Review'}</button>
            {open === r.id && (
              <div className="stack req-review">
                <div className="field">
                  <label htmlFor={`rq-amt-${r.id}`}>Amount to add ($) <span className="muted small-text">(they asked for {usd(r.amount_cents)}; you can change it)</span></label>
                  <input id={`rq-amt-${r.id}`} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor={`rq-note-${r.id}`}>Detail <span className="muted small-text">(optional, the customer sees it)</span></label>
                  <input id={`rq-note-${r.id}`} maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="For example: received by bank transfer" />
                </div>
                <div className="file-actions">
                  <button className="btn small" disabled={busy} onClick={() => decide(r, 'approve')}>{busy && <Spinner small />}Approve</button>
                  <button className="btn small ghost" disabled={busy} onClick={() => decide(r, 'decline')}>Decline</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>Decided</h3>
          <ul className="file-list admin-files">
            {done.slice(0, 15).map((r) => (
              <li key={r.id} className="file-item">
                <div className="file-row">
                  <span className="grow file-name">
                    {r.user_name} <span className={`status-pill ${r.status}`}>{r.status === 'approved' ? 'Approved' : 'Declined'}</span>
                    <span className="muted small-text">{r.account_number} · {when(r.decided_at || r.created_at)}{r.note ? ` · ${r.note}` : ''}</span>
                  </span>
                  <strong>{usd(r.status === 'approved' ? r.final_cents : r.amount_cents)}</strong>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
