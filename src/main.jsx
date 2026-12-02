import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/global.css';
import './styles/viewing.css';
import './styles/sharing.css';
import './styles/signatures.css';
import './styles/app-extra.css';
import './styles/viewer.css';
import './styles/quality.css';
import './styles/editor.css';
import './styles/sheet.css';
import './styles/sheet-insert.css';
import './styles/slides.css';
import './styles/apps.css';
import PwaChrome from './pwa/PwaChrome';
import { registerServiceWorker } from './pwa/register';
import { detectMode } from './data/storage/mode';

// Server or browser-only demo? Decided before the first render (see src/data/storage/mode.js).
detectMode().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
      <PwaChrome />
    </React.StrictMode>,
  );
});

registerServiceWorker(); // production builds only
