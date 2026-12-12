import { useEffect, useState } from 'react';
import { subscribeLoading } from '../loader';

// The turning circle.
export function Spinner({ size = 44, small = false }) {
  return <span className={`spinner${small ? ' small' : ''}`} style={small ? undefined : { width: size, height: size }} aria-hidden="true" />;
}

// Full-screen spinner. Shows while any request is running or while moving to another page.
// It waits a moment before appearing so very quick loads do not flicker.
export default function GlobalLoader() {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let timer;
    const off = subscribeLoading((n) => {
      clearTimeout(timer);
      if (n > 0) timer = setTimeout(() => setBusy(true), 120);
      else setBusy(false);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  if (!busy) return null;
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <Spinner size={48} />
      <span className="sr-only">Loading</span>
    </div>
  );
}
