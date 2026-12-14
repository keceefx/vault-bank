import { useMemo, useState } from 'react';
import Sheet from './Sheet';
import { flagOf } from '../phone';

// A small button that shows the chosen country (flag + code, or flag + name) and opens a searchable list.
//   variant "dial": [flag +234]     variant "name": [flag Nigeria]
export default function CountryPicker({ id, countries, value, onChange, variant = 'name', label = 'Choose country' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const current = countries.find((c) => c.iso === value);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^\+/, '');
    if (!t) return countries;
    return countries.filter((c) => c.name.toLowerCase().includes(t) || c.iso.toLowerCase() === t || c.dial.slice(1).startsWith(t));
  }, [countries, q]);

  function choose(iso) {
    onChange(iso);
    setOpen(false);
    setQ('');
  }

  return (
    <>
      <button type="button" id={id} className={`picker picker-${variant}`} aria-haspopup="dialog" aria-label={`${label}: ${current ? current.name : 'none chosen'}`} onClick={() => setOpen(true)}>
        {current ? (
          <>
            <span className="flag" aria-hidden="true">{flagOf(current.iso)}</span>
            <span className="picker-text">{variant === 'dial' ? current.dial : current.name}</span>
          </>
        ) : (
          <span className="picker-text muted">Choose</span>
        )}
        <span className="picker-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <Sheet title={label} onClose={() => { setOpen(false); setQ(''); }}>
          <input className="picker-search" type="search" autoFocus autoComplete="off" placeholder="Search country or code" aria-label="Search countries" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="country-list" role="listbox" aria-label="Countries">
            {shown.map((c) => (
              <li key={c.iso} role="option" aria-selected={c.iso === value}>
                <button type="button" onClick={() => choose(c.iso)}>
                  <span className="flag" aria-hidden="true">{flagOf(c.iso)}</span>
                  <span className="grow">{c.name}</span>
                  <span className="muted">{c.dial}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="muted" style={{ padding: 12 }}>No country found.</li>}
          </ul>
        </Sheet>
      )}
    </>
  );
}
