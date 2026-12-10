import { useState } from 'react';
import Icon from './Icons';

export default function CopyButton({ text, label = 'Copy account number', className = '' }) {
  const [done, setDone] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Older browsers or non-secure pages: fall back to a hidden text box
      const box = document.createElement('textarea');
      box.value = text;
      document.body.appendChild(box);
      box.select();
      try {
        document.execCommand('copy');
      } catch {
        /* nothing else to try */
      }
      box.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  }

  return (
    <button type="button" className={`copy-btn ${className}`} onClick={copy} aria-label={label}>
      <Icon name={done ? 'check' : 'copy'} size={16} />
      <span>{done ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
