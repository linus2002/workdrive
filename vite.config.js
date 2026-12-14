import { realpathSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// On Windows a terminal can report the folder as `c:\…` while Node resolves imports to `C:\…`. Vite then bundles
// the same file twice (once per spelling), and modules that hold state split in two: src/data/storage/mode.js
// would switch one copy to server mode while the app reads the other, so a production build silently ran as the
// browser-only demo. The real (native) path has one canonical spelling, so build from that.
const root = realpathSync.native(process.cwd());

/** Fails the build if any file is bundled twice under different spellings of its path (see above). */
const oneCopyPerModule = () => ({
  name: 'workdrive:one-copy-per-module',
  buildEnd(error) {
    if (error) return;
    const seen = new Map();
    for (const id of this.getModuleIds()) {
      if (id.startsWith('\0')) continue; // Rollup's own virtual modules
      // The whole id (with its ?query: "?commonjs-module" and the like are different modules of one file) in one
      // spelling: two ids that differ only in letter case are the same file loaded twice.
      const key = id.replace(/\\/g, '/').toLowerCase();
      if (seen.has(key) && seen.get(key) !== id) this.error(`The same file was bundled twice:\n  ${seen.get(key)}\n  ${id}\nBuild from the folder's real path (check the drive letter's case).`);
      seen.set(key, id);
    }
  },
});

export default defineConfig({
  root,
  plugins: [react(), oneCopyPerModule()],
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
    // The entry chunk (the file list) is about 480 kB; warn if it grows well past that.
    chunkSizeWarningLimit: 550,
    rollupOptions: {
      output: {
        // React and the router change rarely: a separate file stays cached across app updates. Icons are left to
        // Rollup: each icon goes with the code that draws it, so the first page doesn't download the editors' icons
        // (one shared icon chunk was 163 kB, all of it loaded up front). Big libraries (pdf.js, pdf-lib, OCR) are
        // only ever imported on demand and get their own chunks that way.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser)[\\/]/.test(id)) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
});
