import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// Fonts ship with the app (no Google Fonts request), so it works on an intranet or offline.
import '@fontsource/poppins/400.css';
import '@fontsource/poppins/500.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/dancing-script/600.css';
import '@fontsource/caveat/600.css';
import '@fontsource/great-vibes/400.css';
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
import './styles/mobile-pages.css';
import PwaChrome from './pwa/PwaChrome';
import { registerServiceWorker } from './pwa/register';
import { detectMode, serverUnreachable } from './data/storage/mode';
import ServerUnreachable from './views/ServerUnreachable';

// Server or browser-only demo? Decided before the first render (see src/data/storage/mode.js).
detectMode().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    serverUnreachable() ? <ServerUnreachable /> : (
      <React.StrictMode>
        <App />
        <PwaChrome />
      </React.StrictMode>
    ),
  );
});

registerServiceWorker(); // production builds only
