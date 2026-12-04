// `npm run preview:prod`: serves the production build (run `npm run build` first) on http://localhost:4180 with the
// same security headers the WorkDrive server sends (server/lib/securityHeaders.js), so changes that the
// Content-Security-Policy would block show up locally. (`npm run build && npm run server` is the real thing.)
import { defineConfig } from 'vite';
import base from './vite.config.js';
import { PAGE_HEADERS } from './server/lib/securityHeaders.js';

export default defineConfig({ ...base, preview: { port: 4180, strictPort: true, headers: { ...PAGE_HEADERS } } });
