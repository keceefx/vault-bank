import { useEffect, useState } from 'react';
import { api } from '../api';
import { SITUATIONS, firstName, spaced, usd } from '../utils';
import { Logo, ThemeButton } from '../components/Header';
import Icon from '../components/Icons';
import Notice from '../components/Notice';
import CopyButton from '../components/CopyButton';

const EMPTY = {
  name: '', age: '', phone: '', country: '', situation: '', address: '',
  email: '', password: '', confirm: '', inviteCode: '',
};

const SUBTITLE = {
  login: 'Secure banking, simplified.',
  personal: 'Tell us about you',
  account: 'Secure your account',
  verify: 'Verify your email',
  welcome: 'Welcome aboard',
};

// Log in, or open an account in 3 steps: details, email and password, email code.
// After the code is accepted the account number is created and shown.
export default function Auth({ onLogin }) {
  const [view, setView] = useState('login'); // login | personal | account | verify | welcome
  const [form, setForm] = useState(EMPTY);
  const [sent, setSent] = useState({ email: '', resendIn: 30, demoCode: null });
  const [done, setDone] = useState(null); // { token, user, account }
  const [inviteRequired, setInviteRequired] = useState(false);

  // Ask the server whether sign-up needs an invite code.
  useEffect(() => {
    api('/config').then((c) => setInviteRequired(Boolean(c.inviteRequired))).catch(() => {});
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const step = { personal: 1, account: 2, verify: 3 }[view];

  return (
    <div className="auth-screen">
      <section className="auth-hero">
        <ThemeButton className="on-dark" />
        <Logo size={52} />
        <h1>Vault Bank</h1>
        <p>{SUBTITLE[view]}</p>
      </section>

      <section className="auth-sheet">
        {step && (
          <div className="progress" role="img" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((n) => <span key={n} className={n <= step ? 'on' : ''} />)}
          </div>
        )}

        {view === 'login' && <Login onLogin={onLogin} goRegister={() => setView('personal')} />}
        {view === 'personal' && (
          <Personal form={form} set={set} onNext={() => setView('account')} goLogin={() => setView('login')} />
        )}
        {view === 'account' && (
          <AccountStep
            form={form}
            set={set}
            inviteRequired={inviteRequired}
            onBack={() => setView('personal')}
            onSent={(data) => {
              setSent({ email: data.email, resendIn: data.resend_in, demoCode: data.demo_code || null });
              setView('verify');
            }}
          />
        )}
        {view === 'verify' && (
          <Verify
            sent={sent}
            setSent={setSent}
            onBack={() => setView('account')}
            onDone={(result) => {
              setDone(result);
              setView('welcome');
            }}
          />
        )}
        {view === 'welcome' && done && <Welcome done={done} onContinue={() => onLogin(done)} />}
      </section>
    </div>
  );
}

function Login({ onLogin, goRegister }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      onLogin(await api('/login', { method: 'POST', body: form }));
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <h2 className="sheet-title">Welcome back</h2>
      <div className="field">
        <label htmlFor="l-email">Email</label>
        <input id="l-email" type="email" autoComplete="email" required value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="l-pass">Password</label>
        <input id="l-pass" type="password" autoComplete="current-password" required value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </div>
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy ? 'Logging in...' : 'Log in'}</button>
      <p className="center muted">
        New to Vault Bank?{' '}
        <button type="button" className="link" onClick={goRegister}>Open an account</button>
      </p>
    </form>
  );
}

function Personal({ form, set, onNext, goLogin }) {
  function submit(e) {
    e.preventDefault();
    onNext();
  }
  return (
    <form onSubmit={submit} className="stack">
      <h2 className="sheet-title">Your details</h2>
      <div className="field">
        <label htmlFor="r-name">Full name</label>
        <input id="r-name" autoComplete="name" required value={form.name} onChange={set('name')} />
      </div>
      <div className="two-fields">
        <div className="field">
          <label htmlFor="r-age">Age</label>
          <input id="r-age" type="number" inputMode="numeric" min="18" max="120" required value={form.age} onChange={set('age')} />
        </div>
        <div className="field">
          <label htmlFor="r-situation">Situation</label>
          <select id="r-situation" required value={form.situation} onChange={set('situation')}>
            <option value="" disabled>Choose</option>
            {SITUATIONS.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="r-phone">Phone number</label>
        <input id="r-phone" type="tel" autoComplete="tel" required value={form.phone} onChange={set('phone')} />
      </div>
      <div className="field">
        <label htmlFor="r-country">Country</label>
        <input id="r-country" autoComplete="country-name" required value={form.country} onChange={set('country')} />
      </div>
      <div className="field">
        <label htmlFor="r-address">Address</label>
        <input id="r-address" autoComplete="street-address" required value={form.address} onChange={set('address')} />
      </div>
      <p className="muted small-text">You must be 18 or older to open an account.</p>
      <button className="btn block">Continue</button>
      <p className="center muted">
        Already a customer?{' '}
        <button type="button" className="link" onClick={goLogin}>Log in</button>
      </p>
    </form>
  );
}

function AccountStep({ form, set, inviteRequired, onBack, onSent }) {
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (form.password !== form.confirm) return setMsg({ kind: 'error', text: 'The two passwords do not match' });

    setBusy(true);
    try {
      const { confirm, ...body } = form;
      onSent(await api('/register/start', { method: 'POST', body }));
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <button type="button" className="back" onClick={onBack}><Icon name="back" size={18} /> Back</button>
      <h2 className="sheet-title">Email and password</h2>
      <div className="field">
        <label htmlFor="a-email">Email</label>
        <input id="a-email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} />
      </div>
      {inviteRequired && (
        <div className="field">
          <label htmlFor="a-invite">Invite code</label>
          <input id="a-invite" autoComplete="off" required value={form.inviteCode} onChange={set('inviteCode')} />
        </div>
      )}
      <div className="field">
        <label htmlFor="a-pass">Password</label>
        <input id="a-pass" type="password" autoComplete="new-password" minLength="8" required value={form.password} onChange={set('password')} />
      </div>
      <div className="field">
        <label htmlFor="a-confirm">Confirm password</label>
        <input id="a-confirm" type="password" autoComplete="new-password" minLength="8" required value={form.confirm} onChange={set('confirm')} />
      </div>
      <p className="muted small-text">At least 8 characters. We will email you a 6-digit code to confirm it is really you.</p>
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy ? 'Sending code...' : 'Send me a code'}</button>
    </form>
  );
}

function Verify({ sent, setSent, onBack, onDone }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(sent.resendIn);

  // Count down until another code can be requested.
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api('/register/verify', { method: 'POST', body: { email: sent.email, code } });
      let account = null;
      try {
        account = await api('/balance', { token: r.token }); // the new account number
      } catch {
        /* the dashboard will load it */
      }
      onDone({ token: r.token, user: r.user, account });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  async function resend() {
    setMsg(null);
    try {
      const data = await api('/register/resend', { method: 'POST', body: { email: sent.email } });
      setSent((s) => ({ ...s, demoCode: data.demo_code || null }));
      setWait(data.resend_in);
      setCode('');
      setMsg({ kind: 'ok', text: 'A new code is on its way.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <button type="button" className="back" onClick={onBack}><Icon name="back" size={18} /> Change email</button>
      <div className="otp-intro">
        <span className="otp-icon"><Icon name="mail" size={26} /></span>
        <h2 className="sheet-title">Enter your code</h2>
        <p className="muted">We sent a 6-digit code to <strong>{sent.email}</strong></p>
      </div>

      {sent.demoCode && (
        <p className="notice demo">
          Demo mode: email sending is switched off, so your code is <strong>{sent.demoCode}</strong>
        </p>
      )}

      <div className="field">
        <label htmlFor="v-code" className="sr-only">6-digit code</label>
        <input id="v-code" className="code-input" inputMode="numeric" autoComplete="one-time-code"
          maxLength={6} placeholder="······" required autoFocus value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      </div>
      <Notice msg={msg} />
      <button className="btn block" disabled={busy || code.length !== 6}>
        {busy ? 'Checking...' : 'Verify and open my account'}
      </button>
      <p className="center muted">
        Nothing yet? Check your spam folder.{' '}
        <button type="button" className="link" onClick={resend} disabled={wait > 0}>
          {wait > 0 ? `Send again in ${wait}s` : 'Send a new code'}
        </button>
      </p>
    </form>
  );
}

function Welcome({ done, onContinue }) {
  const number = done.account?.account_number;
  return (
    <div className="stack welcome">
      <span className="welcome-check"><Icon name="check" size={38} /></span>
      <h2 className="sheet-title">You're all set, {firstName(done.user.name)}!</h2>
      <p className="muted center">Your Vault Bank account is open. Here is your new account number.</p>

      {number && (
        <div className="acct-box">
          <span className="muted small-text">Account number</span>
          <strong className="acct-big">{spaced(number)}</strong>
          <CopyButton text={number} />
        </div>
      )}
      <p className="muted center small-text">Starting balance {usd(done.account?.balance ?? 0)} · USD</p>

      <button className="btn block" onClick={onContinue}>Go to my vault</button>
    </div>
  );
}
