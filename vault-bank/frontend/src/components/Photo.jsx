import { useEffect, useState } from 'react';
import Icon from './Icons';

// Full-screen view of one picture. Tap the picture to switch between "fit the screen" and "full size".
export function ImageViewer({ src, alt, onClose }) {
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = before;
    };
  }, [onClose]);

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={alt} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <button className="icon-btn viewer-close" onClick={onClose} aria-label="Close picture"><Icon name="close" size={18} /></button>
      <div className={`viewer-stage${zoom ? ' zoomed' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <img src={src} alt={alt} onClick={() => setZoom((z) => !z)} />
      </div>
      <p className="viewer-hint">{zoom ? 'Tap the picture to fit the screen' : 'Tap the picture to see it at full size'}</p>
    </div>
  );
}

// A small picture. Tapping it opens the full picture.
export function PhotoThumb({ src, alt, size = 56, label }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;
  return (
    <>
      <button type="button" className="thumb" style={{ width: size, height: size }} onClick={() => setOpen(true)} aria-label={label || `View ${alt} full size`}>
        <img src={src} alt={alt} />
      </button>
      {open && <ImageViewer src={src} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}
