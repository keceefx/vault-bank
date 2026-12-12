import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

// Security picture: shows a distorted code and asks the person to type it.
// `onChange({ id, answer })` is called on every change. Change `resetKey` to get a fresh picture
// (do this after any failed submit, because each picture works only once).
export default function Captcha({ onChange, resetKey = 0 }) {
  const [pic, setPic] = useState({ id: '', image: '' });
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [spin, setSpin] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    setAnswer('');
    try {
      const p = await api('/captcha', { quiet: true });
      setPic({ id: p.id || '', image: p.image || '' });
      onChange({ id: p.id || '', answer: '' });
    } catch {
      setPic({ id: '', image: '' });
      onChange({ id: '', answer: '' });
      setFailed(true);
    }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onChange]);

  useEffect(() => {
    load();
  }, [load, resetKey, spin]);

  function type(e) {
    const v = e.target.value.toUpperCase();
    setAnswer(v);
    onChange({ id: pic.id, answer: v });
  }

  return (
    <div className="field captcha">
      <label htmlFor="captcha-answer">Security check</label>
      <div className="captcha-row">
        <div className="captcha-img" aria-busy={loading}>
          {loading && <span className="captcha-msg">Loading...</span>}
          {!loading && failed && <span className="captcha-msg">Could not load</span>}
          {!loading && pic.image && <img src={pic.image} alt="Security code: type the 5 letters and numbers you see" />}
        </div>
        <button type="button" className="icon-btn" onClick={() => setSpin((n) => n + 1)} aria-label="Get a new picture" title="Get a new picture">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
          </svg>
        </button>
      </div>
      <input
        id="captcha-answer" className="captcha-input" autoComplete="off" autoCapitalize="characters"
        spellCheck="false" maxLength={8} required placeholder="Type the code"
        value={answer} onChange={type}
      />
    </div>
  );
}
