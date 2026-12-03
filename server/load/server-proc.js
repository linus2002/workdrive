// The server for the load test, in its own process so the test's work doesn't count against it.
// Reports { base, tokens } to the parent, then { stats } (event-loop stalls, memory) whenever asked.
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createApp } from '../app.js';

const dir = process.argv[2];
const app = createApp({ dataDir: dir, distDir: path.join(dir, 'no-dist'), loginIpMax: 1e9 });
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
app.server.listen(0, '127.0.0.1', () => {
  const tokens = {};
  for (const u of app.ws.userRows.keys()) tokens[u] = app.sessions.create(u, { device: 'Load test' }).token;
  lag.reset(); // count stalls from here on, not the test's own setup
  process.send({ base: `http://127.0.0.1:${app.server.address().port}`, tokens });
});
process.on('message', (m) => {
  if (m === 'reset') lag.reset();
  if (m === 'stats') process.send({ stats: { lagMax: lag.max / 1e6, rss: process.memoryUsage().rss, heap: process.memoryUsage().heapUsed } });
  if (m === 'stop') app.close().then(() => process.exit(0)); // exit() writes the --cpu-prof profile
});
