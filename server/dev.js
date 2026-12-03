/**
 * Development: the WorkDrive server (restarting when server files change) and Vite together.
 *   npm run dev:full                     app on http://localhost:5173, API on :8787 (proxied by Vite)
 *   VITE_PORT=5174 PORT=8788 npm run dev:full   other ports
 */
import { spawn } from 'node:child_process';

const port = process.env.PORT || '8787';
const env = { ...process.env, PORT: port, API_URL: process.env.API_URL || `http://localhost:${port}` };
const kids = [
  // The server also runs shared code from src/ (access rules, sync, co-editing operations): restart on those too.
  spawn(process.execPath, ['--watch-path=server', '--watch-path=src/data/sync', '--watch-path=src/store', '--watch-path=src/sheet', '--watch-path=src/slides', '--watch-path=src/editor', '--watch-path=src/utils', 'server/index.js'], { stdio: 'inherit', env }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', process.env.VITE_PORT || '5173', '--strictPort'], { stdio: 'inherit', env }),
];
const stop = () => { for (const k of kids) k.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const k of kids) k.on('exit', (code) => { if (code) { console.error('A dev process stopped; stopping the other.'); stop(); } });
