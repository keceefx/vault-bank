import { useState } from 'react';
import Icon from './Icons';

export function Logo({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="8" fill="var(--primary)" />
      <circle cx="16" cy="16" r="7" fill="none" stroke="var(--primary-text)" strokeWidth="2.5" />
      <circle cx="16" cy="16" r="2" fill="var(--primary-text)" />
      <path d="M16 9v3M16 20v3M9 16h3M20 16h3" stroke="var(--primary-text)" strokeWidth="2" strokeLinecap="round" />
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
        <span>Vault Bank</span>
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
