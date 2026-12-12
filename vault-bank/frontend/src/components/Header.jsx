import { useState } from 'react';
import Icon from './Icons';

export function Logo({ size = 30 }) {
  // The N mark: a brushed-steel N on a black tile.
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id="nv-steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#eef2f7" />
          <stop offset="0.55" stopColor="#b3c0cf" />
          <stop offset="1" stopColor="#7d8a99" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="96" height="96" rx="22" fill="#08090b" />
      <rect x="2.5" y="2.5" width="95" height="95" rx="21.5" fill="none" stroke="#2a2f36" />
      <path d="M31 72V28L69 72V28" fill="none" stroke="url(#nv-steel)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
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
        <Logo />
        <span>Nuvpay</span>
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
