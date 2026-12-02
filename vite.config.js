import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.VITE_PORT || 5173),
    // The WorkDrive server (npm run server / npm run dev:full). When it isn't running, the app falls back to
    // the browser-only demo (see src/data/storage/mode.js).
    proxy: {
      '/api': {
        target: process.env.API_URL || 'http://localhost:8787',
        changeOrigin: false,
        // No server running: answer 404 (not 500) so the app quietly runs as the browser-only demo.
        configure: (proxy) => proxy.on('error', (err, req, res) => {
          if (res && !res.headersSent && !res.writableEnded && typeof res.writeHead === 'function') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"WorkDrive server is not running"}'); }
        }),
      },
    },
  },
  build: {
    // .vite/manifest.json lists every chunk; the service worker (public/sw.js) precaches them all at install.
    manifest: true,
    rollupOptions: {
      output: {
        // Libraries change rarely: separate files stay cached across app updates.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser)[\\/]/.test(id)) return 'vendor-react';
          if (id.includes('lucide-react')) return 'vendor-icons';
          return undefined;
        },
      },
    },
  },
});
