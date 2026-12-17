import { useEffect, useState } from 'react';
import { api } from '../api';
import { SITUATIONS, firstName, spaced, tierLine, usd } from '../utils';
import CountryPicker from '../components/CountryPicker';
import { nationalDigits, rangeText } from '../phone';
import { Brand, Mark, ThemeButton } from '../components/Header';
import Icon from '../components/Icons';
import Notice from '../components/Notice';
import CopyButton from '../components/CopyButton';
import Captcha from '../components/Captcha';
import DetailsFields, { filledCount } from '../components/DetailsFields';
import { Spinner } from '../components/Spinner';
import { withSpinner } from '../loader';

const EMPTY = {
  name: '', eggPhoto: '', eggNumber: '', glassPhoto: '', glassNumber: '', age: '', phone: '', country: '', situation: '', address: '',
  email: '', password: '', confirm: '', inviteCode: '',
  dob: '', countryIso: '', dialIso: '', phoneNational: '', phoneCountry: '',
};

const SUBTITLE = {
  login: 'Secure banking, simplified.',
  personal: 'Tell us about you',
  account: 'Secure your account',
  verify: 'Verify your email',
  welcome: 'Welcome aboard',
  forgot: 'Recover your account',
};

// Log in, or open an account in 3 steps: details, email and password, email code.
// After the code is accepted the account number is created and shown.
export default function Auth({ onLogin }) {
  const [view, setView] = useState('login'); // login | forgot | personal | account | verify | welcome
  const [notice, setNotice] = useState(null); // shown on the login screen (for example after a password reset)
  const go = (next) => withSpinner(() => setView(next)); // show the spinner, then change page
  const [form, setForm] = useState(EMPTY);
  const [sent, setSent] = useState({ email: '', resendIn: 30, otpCode: null });
  const [done, setDone] = useState(null); // { token, user, account }
  const [inviteRequired, setInviteRequired] = useState(false);
  const [captchaRequired, setCaptchaRequired] = useState(true);
  const [tiers, setTiers] = useState({ enabled: false, limit: 0 }); // does sign-up ask for the optional egg/glass details?
  const [countries, setCountries] = useState([]); // name, phone code and how many digits a number has

  // Ask the server whether sign-up needs an invite code.
  useEffect(() => {
    api('/config')
      .then((c) => {
        setInviteRequired(Boolean(c.inviteRequired));
        setCaptchaRequired(c.captchaRequired !== false);
        setTiers({ enabled: Boolean(c.tiersEnabled), limit: c.tier1Limit || 0 });
      })
      .catch(() => {});
    api('/countries', { quiet: true }).then((d) => setCountries(d.countries)).catch(() => {});
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const step = { personal: 1, account: 2, verify: 3 }[view];

  return (
    <div className="auth-screen">
      <section className="auth-hero">
        <ThemeButton className="on-dark" />
        <Mark width={150} />
        <h1><Brand size="lg" tagline /></h1>
        <p>{SUBTITLE[view]}</p>
      </section>

      <section className="auth-sheet">
        {step && (
          <div className="progress" role="img" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((n) => <span key={n} className={n <= step ? 'on' : ''} />)}
          </div>
        )}

        {view === 'login' && (
          <Login onLogin={onLogin} captchaRequired={captchaRequired} notice={notice} goRegister={() => { setNotice(null); go('personal'); }} goForgot={() => { setNotice(null); go('forgot'); }} />
        )}
        {view === 'forgot' && (
          <Forgot
            captchaRequired={captchaRequired}
            onBack={() => go('login')}
            onDone={() => { setNotice({ kind: 'ok', text: 'Password changed. Log in with your new password.' }); go('login'); }}
          />
        )}
        {view === 'personal' && (
          <Personal form={form} set={set} tiers={tiers} countries={countries} onNext={() => go('account')} goLogin={() => go('login')} />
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

function Login({ onLogin, goRegister, goForgot, captchaRequired, notice }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [cap, setCap] = useState({ id: '', answer: '' });
  const [capKey, setCapKey] = useState(0);
  const [msg, setMsg] = useState(notice || null);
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
      <button type="button" className="link forgot-link" onClick={goForgot}>Forgot password?</button>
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

function Personal({ form, set, tiers, countries, onNext, goLogin }) {
  const [msg, setMsg] = useState(null);
  const put = (k, value) => set(k)({ target: { value } });
  const phoneCountry = countries.find((c) => c.iso === form.dialIso);
  const digits = phoneCountry ? nationalDigits(form.phoneNational, phoneCountry) : '';
  const phoneOk = phoneCountry && digits.length >= phoneCountry.min && digits.length <= phoneCountry.max;

  function pickCountry(iso) {
    const c = countries.find((x) => x.iso === iso);
    put('country', c.name);
    put('countryIso', iso);
    put('dialIso', iso); // the phone code follows the country (it can still be changed)
  }

  function submit(e) {
    e.preventDefault();
    setMsg(null);
    // The egg/glass details are optional, but it is all four or none: all four = Tier 2, none = Tier 1.
    if (tiers.enabled) {
      const n = filledCount(form);
      if (n > 0 && n < 4) {
        return setMsg({ kind: 'error', text: 'To start on Tier 2, fill in all four: SSN / ITIN / Tax ID, Photo of SSN / ITIN / Tax ID, Valid government ID number and Photo of valid government ID. Or leave all four empty to start on Tier 1.' });
      }
    }
    const age = ageFrom(form.dob);
    if (age === null || age > 120) return setMsg({ kind: 'error', text: 'Enter a valid date of birth' });
    if (age < 18) return setMsg({ kind: 'error', text: 'You must be 18 or older to open an account' });
    if (!form.country) return setMsg({ kind: 'error', text: 'Choose your country' });
    if (!phoneCountry) return setMsg({ kind: 'error', text: 'Choose the country code for your phone' });
    if (!phoneOk) {
      return setMsg({ kind: 'error', text: `${phoneCountry.name} phone numbers have ${rangeText(phoneCountry)} after ${phoneCountry.dial}. You entered ${digits.length}.` });
    }
    put('age', String(age));
    put('phone', `${phoneCountry.dial} ${digits}`);
    put('phoneCountry', phoneCountry.iso);
    onNext();
  }

  return (
    <form onSubmit={submit} className="stack">
      <h2 className="sheet-title">Your details</h2>
      <div className="field">
        <label htmlFor="r-name">Full legal name</label>
        <input id="r-name" autoComplete="name" required value={form.name} onChange={set('name')} />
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
        <span className="label-text" id="r-country-label">Country</span>
        <CountryPicker id="r-country" countries={countries} variant="name" label="Choose your country"
          value={form.countryIso || ''} onChange={pickCountry} />
      </div>
      <div className="field">
        <label htmlFor="r-phone">Phone number</label>
        <div className="phone-row">
          <CountryPicker id="r-dial" countries={countries} variant="dial" label="Choose phone country code"
            value={form.dialIso} onChange={(iso) => put('dialIso', iso)} />
          <input id="r-phone" type="tel" inputMode="tel" autoComplete="tel-national" required maxLength={20}
            aria-describedby="r-phone-hint" placeholder={phoneCountry ? '•'.repeat(phoneCountry.max) : ''}
            value={form.phoneNational} onChange={set('phoneNational')} />
        </div>
        <span id="r-phone-hint" className={`phone-hint${form.phoneNational && !phoneOk ? ' bad' : ''}`} aria-live="polite">
          {phoneCountry
            ? `${phoneCountry.name}: ${rangeText(phoneCountry)}, without the 0 at the start.${form.phoneNational ? ` You typed ${digits.length}.` : ''}`
            : countries.length === 0 ? 'Loading country codes...' : 'Choose the country code first.'}
        </span>
      </div>
      <div className="field">
        <label htmlFor="r-address">Residential address</label>
        <input id="r-address" autoComplete="street-address" required value={form.address} onChange={set('address')} />
      </div>
      {tiers.enabled && (
        <fieldset className="tier-box">
          <legend>Higher limit (optional)</legend>
          <p className="muted small-text">
            Fill in all four to open a <strong>Tier 2</strong> account with no limit. Leave them empty and you start on <strong>Tier 1</strong>
            {tiers.limit ? ` (limit ${usd(tiers.limit)})` : ''}. You can upgrade later.
          </p>
          <DetailsFields values={form} put={put} optional prefix="r" onError={(t) => setMsg(t ? { kind: 'error', text: t } : null)} />
        </fieldset>
      )}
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

// Forgot password: 1) type your email and get a code by email, 2) type the code and a new password.
// The answer is the same whether or not that email has an account, so this page cannot be used to look people up.
function Forgot({ captchaRequired, onBack, onDone }) {
  const [step, setStep] = useState('email'); // email | reset
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [cap, setCap] = useState({ id: '', answer: '' });
  const [capKey, setCapKey] = useState(0);
  const [wait, setWait] = useState(0);
  const [shown, setShown] = useState(null); // the code, only when the server is in test mode (OTP_ON_SCREEN)
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function sendCode(e) {
    e?.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const d = await api('/password/forgot', { method: 'POST', body: { email, captchaId: cap.id, captchaAnswer: cap.answer } });
      setWait(d.resend_in || 30);
      setShown(d.otp_code || null);
      setStep('reset');
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setCapKey((k) => k + 1);
    }
    setBusy(false);
  }

  async function reset(e) {
    e.preventDefault();
    setMsg(null);
    if (pass !== confirm) return setMsg({ kind: 'error', text: 'The two passwords do not match' });
    setBusy(true);
    try {
      await api('/password/reset', { method: 'POST', body: { email, code, newPassword: pass } });
      onDone();
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
      setBusy(false);
    }
  }

  if (step === 'email') {
    return (
      <form onSubmit={sendCode} className="stack">
        <button type="button" className="back" onClick={onBack}><Icon name="back" size={18} /> Back to log in</button>
        <h2 className="sheet-title">Forgot your password?</h2>
        <p className="muted">Type the email you signed up with. We will email you a 6-digit code so you can choose a new password.</p>
        <div className="field">
          <label htmlFor="f-email">Email</label>
          <input id="f-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {captchaRequired && <Captcha onChange={setCap} resetKey={capKey} />}
        <Notice msg={msg} />
        <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Sending...' : 'Send me a code'}</button>
      </form>
    );
  }

  return (
    <form onSubmit={reset} className="stack">
      <button type="button" className="back" onClick={() => { setStep('email'); setMsg(null); }}><Icon name="back" size={18} /> Change email</button>
      <h2 className="sheet-title">Choose a new password</h2>
      <p className="muted">If <strong>{email}</strong> has an account, we have emailed it a 6-digit code. It can take a minute. Check your spam folder too.</p>
      {shown && <p className="notice code">Your code is <strong>{shown}</strong></p>}
      <div className="field">
        <label htmlFor="f-code">6-digit code</label>
        <input id="f-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" required value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      </div>
      <div className="field">
        <label htmlFor="f-pass">New password</label>
        <input id="f-pass" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={pass} onChange={(e) => setPass(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="f-confirm">Confirm new password</label>
        <input id="f-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <span className="muted small-text">At least 8 characters. Logging in on other devices will stop working.</span>
      </div>
      <Notice msg={msg} />
      <button className="btn block" disabled={busy}>{busy && <Spinner small />}{busy ? 'Saving...' : 'Change my password'}</button>
      <p className="center muted">
        Nothing yet?{' '}
        {wait > 0 ? <strong>Send again in {wait}s</strong> : <button type="button" className="link" disabled={busy} onClick={() => sendCode()}>Send the code again</button>}
      </p>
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
      {done.account && <p className="center"><span className="tier-pill">{tierLine(done.account)}</span></p>}

      <button className="btn block" onClick={onContinue}>Go to my account</button>
    </div>
  );
}
