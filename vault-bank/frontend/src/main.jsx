import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { SHOW_DEMO_NOTICE } from './utils';

// With no banner, screens can use the full height.
if (!SHOW_DEMO_NOTICE) document.documentElement.classList.add('no-banner');

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
