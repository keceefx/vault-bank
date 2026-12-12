import { useEffect, useState } from 'react';
import { api } from '../api';
import { SITUATIONS, firstName, spaced, usd } from '../utils';
import { COUNTRIES, dialOf } from '../countries';
import { Logo, ThemeButton } from '../components/Header';
import Icon from '../components/Icons';
import Notice from '../components/Notice';
import CopyButton from '../components/CopyButton';
import Captcha from '../components/Captcha';
import { Spinner } from '../components/Spinner';
import { withSpinner } from '../loader';

const EMPTY = {
  name: '', eggPhoto: '', eggNumber: '', glassPhoto: '', glassNumber: '', age: '', phone: '', country: '', situation: '', address: '',
  email: '', password: '', confirm: '', inviteCode: '',
  dob: '', dialIso: 'US', phoneNational: '',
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
  const go = (next) => withSpinner(() => setView(next)); // show the spinner, then change page
  const [form, setForm] = useState(EMPTY);
  const [sent, setSent] = useState({ email: '', resendIn: 30, otpCode: null });
  const [done, setDone] = useState(null); // { token, user, account }
  const [inviteRequired, setInviteRequired] = useState(false);
  const [captchaRequired, setCaptchaRequired] = useState(true);

  // Ask the server whether sign-up needs an invite code.
  useEffect(() => {
    api('/config')
      .then((c) => {
        setInviteRequired(Boolean(c.inviteRequired));
        setCaptchaRequired(c.captchaRequired !== false);
      })
      .catch(() => {});
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const step = { personal: 1, account: 2, verify: 3 }[view];

  return (
    <div className="auth-screen">
      <section className="auth-hero">
        <ThemeButton className="on-dark" />
        <Logo size={52} />
        <h1>Nuvpay</h1>
        <p>{SUBTITLE[view]}</p>
      </section>

      <section className="auth-sheet">
        {step && (
          <div className="progress" role="img" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((n) => <span key={n} className={n <= step ? 'on' : ''} />)}
          </div>
        )}

        {view === 'login' && <Login onLogin={onLogin} captchaRequired={captchaRequired} goRegister={() => go('personal')} />}
        {view === 'personal' && (
          <Personal form={form} set={set} onNext={() => go('account')} goLogin={() => go('login')} />
        )}
        {view === 'account' && (
          <AccountStep
            form={form}
            set={set}
            inviteRequired={inviteRequired}
            captchaRequired={captchaRequired}
            onBack={() => go('personal')}
            onSent={(data) => {
              setSent({ email: data.email, resendIn: data.resend_in, otpCode: data.otp_code || null });
              go('verify');
            }}
          />
        )}
        {view === 'verify' && (
          <Verify
            sent={sent}
            setSent={setSent}
            onBack={() => go('account')}
            onDone={(result) => {
              setDone(result);
              go('welcome');
            }}
          />
        )}
        {view === 'welcome' && done && <Welcome done={done} onContinue={() => onLogin(done)} />}
      </section>
    </div>
  );
}

function Login({ onLogin, goRegister, captchaRequired }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [cap, setCap] = useState({ id: '', answer: '' });
  const [capKey, setCapKey] = useState(0);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      onLogin(await api('/login', { method: 'POST', body: { ...form, captchaId: cap.id, captchaAnswer: cap.answer } }));
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setCapKey((k) => k + 1); // each picture works once, so get a new one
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
      {captchaRequired && <Captcha onChange={setCap} resetKey={capKey} />}
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Logging in...' : 'Log in'}</button>
      <p className="center muted">
        New to Nuvpay?{' '}
        <button type="button" className="link" onClick={goRegister}>Open an account</button>
      </p>
    </form>
  );
}

// Latest birth date that makes someone 18 today, as YYYY-MM-DD (used to limit the date picker).
function latestAdultBirthday() {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 18);
  return d.toISOString().slice(0, 10);
}

function ageFrom(dob) {
  const birth = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const beforeBirthday =
    today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate());
  if (beforeBirthday) age--;
  return age;
}

// Shrinks a picked photo to a small JPEG (max 800px) so it is quick to send.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 800 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('bad image'));
    };
    img.src = url;
  });
}

function Personal({ form, set, onNext, goLogin }) {
  const [msg, setMsg] = useState(null);
  const put = (k, value) => set(k)({ target: { value } });

  function pickCountry(e) {
    const name = e.target.value;
    put('country', name);
    const match = COUNTRIES.find((c) => c.name === name);
    if (match) put('dialIso', match.iso); // the phone code follows the country (it can still be changed)
  }

  const pickPhoto = (field) => async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      put(field, await shrink(file));
      setMsg(null);
    } catch {
      setMsg({ kind: 'error', text: 'That file is not a photo. Try another.' });
    }
  };

  function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (!form.eggPhoto) return setMsg({ kind: 'error', text: 'Add a photo of your egg' });
    if (!form.glassPhoto) return setMsg({ kind: 'error', text: 'Add a photo of your glass' });
    const age = ageFrom(form.dob);
    if (age === null || age > 120) return setMsg({ kind: 'error', text: 'Enter a valid date of birth' });
    if (age < 18) return setMsg({ kind: 'error', text: 'You must be 18 or older to open an account' });
    const digits = form.phoneNational.replace(/\D/g, '');
    if (digits.length < 4 || digits.length > 12) return setMsg({ kind: 'error', text: 'Enter a valid phone number' });
    put('age', String(age));
    put('phone', `${dialOf(form.dialIso)} ${digits}`);
    onNext();
  }

  return (
    <form onSubmit={submit} className="stack">
      <h2 className="sheet-title">Your details</h2>
      <div className="field">
        <label htmlFor="r-name">Full legal name</label>
        <input id="r-name" autoComplete="name" required value={form.name} onChange={set('name')} />
      </div>
      <div className="field">
        <label htmlFor="r-egg">Photo of your egg</label>
        <input id="r-egg" type="file" accept="image/*" onChange={pickPhoto('eggPhoto')} />
        <label htmlFor="r-egg-cam" className="muted small-text">Or take one now with your camera</label>
        <input id="r-egg-cam" type="file" accept="image/*" capture="environment" onChange={pickPhoto('eggPhoto')} />
        {form.eggPhoto && <img src={form.eggPhoto} alt="Egg preview" style={{ width: '100%', borderRadius: 8, marginTop: 8 }} />}
      </div>
      <div className="field">
        <label htmlFor="r-egg-number">Egg number</label>
        <input id="r-egg-number" maxLength={40} value={form.eggNumber} onChange={set('eggNumber')} />
      </div>
      <div className="field">
        <label htmlFor="r-glass">Photo of your glass</label>
        <input id="r-glass" type="file" accept="image/*" onChange={pickPhoto('glassPhoto')} />
        <label htmlFor="r-glass-cam" className="muted small-text">Or take one now with your camera</label>
        <input id="r-glass-cam" type="file" accept="image/*" capture="environment" onChange={pickPhoto('glassPhoto')} />
        {form.glassPhoto && <img src={form.glassPhoto} alt="Glass preview" style={{ width: '100%', borderRadius: 8, marginTop: 8 }} />}
      </div>
      <div className="field">
        <label htmlFor="r-glass-number">Glass number</label>
        <input id="r-glass-number" maxLength={40} value={form.glassNumber} onChange={set('glassNumber')} />
      </div>
      <div className="two-fields">
        <div className="field">
          <label htmlFor="r-dob">Date of birth</label>
          <input id="r-dob" type="date" autoComplete="bday" required max={latestAdultBirthday()} value={form.dob} onChange={set('dob')} />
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
        <label htmlFor="r-country">Country</label>
        <select id="r-country" autoComplete="country-name" required value={form.country} onChange={pickCountry}>
          <option value="" disabled>Choose your country</option>
          {COUNTRIES.map((c) => <option key={c.iso} value={c.name}>{c.name}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor="r-phone">Phone number</label>
        <div className="phone-row">
          <select aria-label="Country code" value={form.dialIso} onChange={set('dialIso')}>
            {COUNTRIES.map((c) => (
              <option key={c.iso} value={c.iso}>{c.iso} {c.dial}</option>
            ))}
          </select>
          <input id="r-phone" type="tel" inputMode="tel" autoComplete="tel-national" required value={form.phoneNational} onChange={set('phoneNational')} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="r-address">Residential address</label>
        <input id="r-address" autoComplete="street-address" required value={form.address} onChange={set('address')} />
      </div>
      <p className="muted small-text">You must be 18 or older to open an account.</p>
      <Notice msg={msg} />
      <button className="btn block">Continue</button>
      <p className="center muted">
        Already a customer?{' '}
        <button type="button" className="link" onClick={goLogin}>Log in</button>
      </p>
    </form>
  );
}

function AccountStep({ form, set, inviteRequired, captchaRequired, onBack, onSent }) {
  const [msg, setMsg] = useState(null);
  const [cap, setCap] = useState({ id: '', answer: '' });
  const [capKey, setCapKey] = useState(0);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (form.password !== form.confirm) return setMsg({ kind: 'error', text: 'The two passwords do not match' });

    setBusy(true);
    try {
      const { confirm, ...rest } = form;
      const body = { ...rest, captchaId: cap.id, captchaAnswer: cap.answer };
      onSent(await api('/register/start', { method: 'POST', body }));
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setCapKey((k) => k + 1); // each picture works once, so get a new one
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
      {captchaRequired && <Captcha onChange={setCap} resetKey={capKey} />}
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Sending code...' : 'Send me a code'}</button>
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
      setSent((s) => ({ ...s, otpCode: data.otp_code || null }));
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

      {sent.otpCode && (
        <p className="notice code">
          Your code is <strong>{sent.otpCode}</strong>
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
        {busy && <Spinner small />}{busy ? 'Checking...' : 'Verify and open my account'}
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
      <p className="muted center">Your Nuvpay account is open. Here is your new account number.</p>

      {number && (
        <div className="acct-box">
          <span className="muted small-text">Account number</span>
          <strong className="acct-big">{spaced(number)}</strong>
          <CopyButton text={number} />
        </div>
      )}
      <p className="muted center small-text">Starting balance {usd(done.account?.balance ?? 0)} · USD</p>

      <button className="btn block" onClick={onContinue}>Go to my account</button>
    </div>
  );
}
