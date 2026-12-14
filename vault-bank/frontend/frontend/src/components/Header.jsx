import { useState } from 'react';
import Icon from './Icons';
import markUrl from '../assets/nuvpay-mark.png';

// The Nuvpay logo mark (the N with the gold swoosh). With `tile` it sits on a dark rounded square so it also shows on light pages.
export function Mark({ width = 120, tile = false }) {
  const img = <img src={markUrl} alt="" width={tile ? Math.round(width * 0.72) : width} style={{ display: 'block', height: 'auto' }} />;
  if (!tile) return img;
  return (
    <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width, height: width, borderRadius: Math.round(width * 0.24), background: '#08090b', flex: 'none' }}>
      {img}
    </span>
  );
}

// The Nuvpay wordmark: "Nuv" in the text colour and "Pay" in steel, with the BANK . PAY . GROW line under it.
export function Brand({ size = 'md', tagline = false, as: Tag = 'span' }) {
  return (
    <Tag className={`wordmark ${size}`} aria-label="Nuvpay">
      <span className="wm-name" aria-hidden="true">
        <span>Nuv</span>
        <span className="wm-pay">Pay</span>
      </span>
      {tagline && (
        <span className="wm-tag" aria-hidden="true">
          <span>BANK</span><i /><span>PAY</span><i /><span>GROW</span>
        </span>
      )}
    </Tag>
  );
}

// Light / dark switch. The choice is saved so it stays after a refresh.
export function ThemeButton({ className = '' }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const target = theme === 'dark' ? 'light' : 'dark';

  function toggle() {
    document.documentElement.dataset.theme = target;
    try {
      localStorage.setItem('theme', target);
    } catch {
      /* storage blocked: the theme still changes for this visit */
    }
    setTheme(target);
  }

  return (
    <button className={`icon-btn ${className}`} onClick={toggle} aria-label={`Switch to ${target} mode`} title={`Switch to ${target} mode`}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />
    </button>
  );
}

// Top bar used on the admin screens.
export default function Header({ user, onLogout }) {
  return (
    <header className="header">
      <div className="brand">
        <Mark width={40} tile />
        <Brand size="sm" tagline />
        {user?.role === 'admin' && <span className="chip admin">Admin</span>}
      </div>
      <div className="header-right">
        {user && <span className="muted hide-sm">{user.name}</span>}
        <ThemeButton />
        {user && (
          <button className="btn ghost small" onClick={onLogout}>
            Log out
          </button>
        )}
      </div>
    </header>
  );
}
