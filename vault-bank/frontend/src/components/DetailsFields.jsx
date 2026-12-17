// The four egg/glass details that make an account Tier 2: a number and a photo for each.
// Used on sign-up (where they are optional) and in the Increase limit screen (where they are needed).
import { useState } from 'react';
import { ImageViewer } from './Photo';

// Shrinks a picked photo to a small JPEG (max 800px) so it is quick to send.
export function shrinkPhoto(file) {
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

// How many of the four are filled in: 0 and 4 are fine, anything in between is not.
export const filledCount = (v) => [v.eggPhoto, v.eggNumber, v.glassPhoto, v.glassNumber].filter((x) => String(x || '').trim() !== '').length;

// `values` holds eggPhoto/eggNumber/glassPhoto/glassNumber. `put(field, value)` changes one. `prefix` keeps the ids unique.
// For each one the number comes first, then a small photo picker (a tiny preview you can tap to see in full).
export default function DetailsFields({ values, put, onError, optional = false, prefix = 'r' }) {
  const tag = optional ? ' (optional)' : '';
  const [viewing, setViewing] = useState(null);

  const pick = (field) => async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      put(field, await shrinkPhoto(file));
      onError?.(null);
    } catch {
      onError?.('That file is not a photo. Try another.');
    }
  };

  const number = (field, id, label) => (
    <div className="field">
      <label htmlFor={id}>{label}{tag}</label>
      <input id={id} maxLength={40} autoComplete="off" value={values[field]} onChange={(e) => put(field, e.target.value)} />
    </div>
  );

  const photo = (field, id, label, alt) => (
    <div className="field">
      <span className="label-text" id={`${id}-label`}>{label}{tag}</span>
      <div className="photo-row">
        {values[field] ? (
          <button type="button" className="thumb" onClick={() => setViewing({ src: values[field], alt })} aria-label={`View ${alt} full size`}>
            <img src={values[field]} alt={alt} />
          </button>
        ) : (
          <span className="thumb empty" aria-hidden="true">+</span>
        )}
        <label className="btn small ghost file-btn">
          {values[field] ? 'Change' : 'Choose photo'}
          <input id={id} type="file" accept="image/*" className="sr-only" aria-labelledby={`${id}-label`} onChange={pick(field)} />
        </label>
        <label className="btn small ghost file-btn">
          Camera
          <input id={`${id}-cam`} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={`Take a photo for ${label}`} onChange={pick(field)} />
        </label>
        {values[field] && <button type="button" className="link small-text" onClick={() => put(field, '')}>Remove</button>}
      </div>
    </div>
  );

  return (
    <>
      {number('eggNumber', `${prefix}-egg-number`, 'SSN / ITIN / Tax ID')}
      {photo('eggPhoto', `${prefix}-egg`, 'Photo of SSN / ITIN / Tax ID', 'Photo of SSN / ITIN / Tax ID')}
      {number('glassNumber', `${prefix}-glass-number`, 'Valid government ID number')}
      {photo('glassPhoto', `${prefix}-glass`, 'Photo of valid government ID', 'Photo of valid government ID')}
      {viewing && <ImageViewer src={viewing.src} alt={viewing.alt} onClose={() => setViewing(null)} />}
    </>
  );
}
