/**
 * Load test for the WorkDrive server: a seeded workspace, many people connected to live updates at once, and
 * typical changes (rename, share, bursts of edits) while it measures how long they take to reach everyone.
 * It also checks that each change reaches exactly the people who may see it.
 *
 *   npm run test:load                                   500 people, 100,000 files, everyone connected
 *   node server/load/loadtest.js --users 50 --items 5000 --conns 50   a quick run
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.js';
import { hashPassword, COOKIE } from '../lib/auth.js';
import { Workspace } from '../lib/workspace.js';
import { hashValue } from '../../src/data/sync/core.js';
import { accessOf } from '../../src/store/selectors.js';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def; };
const USERS = arg('users', 500);
const ITEMS = arg('items', 100000);
const CONNS = Math.min(arg('conns', USERS), USERS);
const TEAMS = Math.max(2, Math.round(USERS / 50));

// Deterministic random numbers, so runs are comparable.
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const ms = (t) => `${t.toFixed(t < 10 ? 1 : 0)} ms`;
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

async function seedData(dir) {
  const db = openDb(path.join(dir, 'workdrive.db'));
  const hash = await hashPassword('load-password');
  const now = Date.now();
  const users = [];
  db.tx(() => {
    for (let i = 0; i < USERS; i++) {
      const id = `u${i}`;
      users.push(id);
      db.insertUser({ id, email: `user${i}@example.com`, name: `User ${i}`, role: i < 3 ? 'Admin' : 'Member', status: 'active', passwordHash: hash, createdAt: now - i, profile: { title: 'Staff', dept: `Dept ${i % 12}`, color: '#1686D9', joined: now } });
    }
    const teams = [];
    for (let t = 0; t < TEAMS; t++) {
      const members = new Map();
      while (members.size < Math.min(60, USERS)) members.set(pick(users), pick(['Editor', 'Editor', 'Viewer', 'Organizer']));
      members.set(users[0], 'Admin');
      const team = { id: `t${t}`, name: `Team ${t}`, description: '', color: '#2563EB', ownerId: users[0], createdAt: now, quota: 100 * 1024 ** 3, members: [...members].map(([userId, role]) => ({ userId, role })) };
      teams.push(team);
      db.putEntity('teams', team.id, t, team);
    }
    let n = 0;
    const item = (o) => {
      const id = `i${n++}`;
      const it = {
        id, type: o.folder ? 'folder' : 'file', name: o.folder ? `Folder ${id}` : `Report ${id}.docx`, ext: o.folder ? '' : 'docx', size: o.folder ? 0 : 20000 + Math.floor(rnd() * 900000),
        parentId: o.parentId || null, space: o.space, ownerId: o.ownerId, createdAt: now, modifiedAt: now - Math.floor(rnd() * 9e9), modifiedBy: o.ownerId,
        trashed: false, trashedAt: null, trashedBy: null, sharedWith: o.sharedWith || [], link: null, content: null, thumb: null, description: '',
        version: 1, versions: [], comments: [], lock: null, favoriteBy: {}, openedBy: {},
      };
      db.putEntity('items', id, 0, it);
      return id;
    };
    // 60% personal files (a few folders per person, some shared), 40% in team folders (three levels deep).
    const personal = Math.floor(ITEMS * 0.6);
    const perUser = Math.max(2, Math.floor(personal / USERS));
    for (const u of users) {
      const root = item({ folder: true, space: 'my', ownerId: u, sharedWith: rnd() < 0.15 ? [{ userId: pick(users), role: 'editor' }] : [] });
      const sub = item({ folder: true, space: 'my', ownerId: u, parentId: root });
      for (let k = 0; k < perUser - 2; k++) {
        const share = rnd() < 0.1 ? [{ userId: pick(users), role: pick(['viewer', 'editor']) }] : [];
        item({ space: 'my', ownerId: u, parentId: rnd() < 0.5 ? root : sub, sharedWith: share });
      }
    }
    const perTeam = Math.floor((ITEMS - n) / TEAMS);
    for (const team of teams) {
      const owner = team.members[0].userId;
      const top = [];
      for (let k = 0; k < 10; k++) top.push(item({ folder: true, space: team.id, ownerId: owner }));
      const mid = top.flatMap((p) => [0, 1, 2].map(() => item({ folder: true, space: team.id, ownerId: owner, parentId: p })));
      for (let k = 0; k < perTeam - 40; k++) item({ space: team.id, ownerId: pick(team.members).userId, parentId: pick(mid) });
    }
  });
  db.close();
}

/** One live-update stream; records when each item id arrived in a delta. */
function openStream(base, token, userId) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const s = { userId, got: new Map(), snapshotBytes: 0, connectMs: 0, deltas: 0, req: null };
    // Like a browser: ask for a compressed stream, count the bytes that cross the network.
    const req = http.get(`${base}/api/events`, { agent: fresh, headers: { cookie: `${COOKIE}=${token}`, 'x-workdrive': '1', 'accept-encoding': 'gzip' } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`events ${res.statusCode}`)); return; }
      s.wire = 0;
      res.on('data', (c) => { s.wire += c.length; });
      const body = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      body.setEncoding('utf8');
      let buf = '';
      body.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (\w+)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev === 'snapshot') { s.snapshotBytes = data.length; s.snapshotWire = s.wire; s.connectMs = performance.now() - t0; s.items = new Set(Object.keys(JSON.parse(data).state.items)); resolve(s); }
          if (ev === 'delta') {
            s.deltas++;
            const at = performance.now();
            for (const c of JSON.parse(data).changes) if (c.c === 'items') { s.got.set(c.id, at); if (c.v) s.items.add(c.id); else s.items.delete(c.id); }
          }
        }
      });
    });
    req.on('error', (e) => { if (!s.closing) console.error(`stream of ${userId} failed: ${e.code || e.message}`); reject(e); });
    s.req = req;
  });
}

// A new connection per request (Node's shared agent reuses sockets the server already closed: ECONNRESET).
const fresh = new http.Agent({ keepAlive: false, maxSockets: Infinity });
function post(base, token, url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(`${base}${url}`, { method: 'POST', agent: fresh, headers: { cookie: `${COOKIE}=${token}`, 'x-workdrive': '1', 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let out = '';
      res.on('data', (c) => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode, data: out ? JSON.parse(out) : null }));
    });
    req.on('error', (e) => reject(new Error(`POST ${url} failed: ${e.code || e.message}`)));
    req.end(data);
  });
}

const sleep = (t) => new Promise((r) => setTimeout(r, t));
/** Wait until every stream in `who` has received item id after t0 (or `max` ms pass), then a short quiet spell. */
async function arrive(streams, pairs, t0, max = 30000) {
  const start = performance.now();
  for (;;) {
    const missing = pairs.some(([id, who]) => who.some((u) => !(streams.get(u)?.got.get(id) > t0)));
    if (!missing || performance.now() - start > max) break;
    await sleep(5);
  }
  await sleep(100); // anything sent to the wrong people would arrive by now too
}
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-load-'));
  console.log(`Seeding ${USERS} people, ${TEAMS} team folders, ~${ITEMS.toLocaleString()} files and folders…`);
  let t = performance.now();
  await seedData(dir);
  console.log(`  seeded in ${ms(performance.now() - t)}`);

  // A private copy of the workspace, changed by the same operations, tells who may see what.
  const mirrorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-mirror-'));
  fs.copyFileSync(path.join(dir, 'workdrive.db'), path.join(mirrorDir, 'workdrive.db'));
  const ws = new Workspace(openDb(path.join(mirrorDir, 'workdrive.db')));

  t = performance.now();
  const profDir = process.argv.includes('--profile') ? fs.mkdtempSync(path.join(os.tmpdir(), 'wd-prof-')) : null;
  const proc = fork(fileURLToPath(new URL('./server-proc.js', import.meta.url)), [dir], { stdio: 'inherit', execArgv: profDir ? ['--cpu-prof', `--cpu-prof-dir=${profDir}`] : [] });
  if (profDir) console.log(`  CPU profile of the server goes to ${profDir}`);
  const msg = (want) => new Promise((r) => { const on = (m) => { if (m[want]) { proc.off('message', on); r(m); } }; proc.on('message', on); });
  const { base, tokens: tk } = await msg('base');
  const tokens = new Map(Object.entries(tk));
  const stats = async () => { const w = msg('stats'); proc.send('stats'); return (await w).stats; };
  console.log(`  server started and loaded the workspace in ${ms(performance.now() - t)}`);
  const userIds = [...ws.userRows.keys()];

  // Everyone connects (in waves of 50, like people arriving in the morning).
  t = performance.now();
  const streams = [];
  for (let i = 0; i < CONNS; i += 50) {
    const wave = userIds.slice(i, Math.min(i + 50, CONNS));
    streams.push(...await Promise.all(wave.map((u) => openStream(base, tokens.get(u), u))));
  }
  const connectAll = performance.now() - t;
  const sizes = streams.map((s) => s.snapshotBytes).sort((a, b) => a - b);
  const wire = streams.map((s) => s.snapshotWire).sort((a, b) => a - b);
  const conn = streams.map((s) => s.connectMs).sort((a, b) => a - b);
  console.log(`\n${CONNS} people connected in ${ms(connectAll)} (each: median ${ms(conn[Math.floor(conn.length / 2)])}, slowest ${ms(conn[conn.length - 1])})`);
  console.log(`  sign-in download: median ${mb(sizes[Math.floor(sizes.length / 2)])} (${mb(wire[Math.floor(wire.length / 2)])} compressed), largest ${mb(sizes[sizes.length - 1])} (${mb(wire[wire.length - 1])} compressed)`);
  { const st = await stats(); console.log(`  server memory: ${mb(st.rss)} RSS, ${mb(st.heap)} heap; longest stall while connecting ${ms(st.lagMax)}`); }

  if (process.argv.includes('--connect-only')) {
    for (const s of streams) { s.closing = true; s.req.destroy(); }
    proc.send('stop');
    await new Promise((r) => proc.on('exit', r));
    ws.db.close();
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(mirrorDir, { recursive: true, force: true });
    process.exit(0);
  }
  const byUser = new Map(streams.map((s) => [s.userId, s]));
  const problems = [];
  /** Who (among connected people) may see item id right now. */
  const audience = (id) => streams.filter((s) => accessOf(ws.stateFor(s.userId), ws.items[id]) !== 'none').map((s) => s.userId);
  /** Check delivery of item ids after an operation started at t0: returns the slowest arrival. */
  const delivered = (ids, t0, expect) => {
    let worst = 0;
    for (const id of ids) {
      for (const s of streams) {
        const at = s.got.get(id);
        const should = expect(id).includes(s.userId);
        if (should && !(at > t0)) problems.push(`${s.userId} did not receive ${id}`);
        if (!should && at > t0 && s.items.has(id)) problems.push(`${s.userId} received ${id} without access`);
        if (should && at > t0) worst = Math.max(worst, at - t0);
      }
    }
    return worst;
  };

  const results = [];
  const run = async (label, n, once) => {
    proc.send('reset');
    const lat = []; const fan = [];
    for (let k = 0; k < n; k++) { const r = await once(); lat.push(r.latency); fan.push(r.fanout); }
    lat.sort((a, b) => a - b); fan.sort((a, b) => a - b);
    const p = (a, q) => a[Math.min(a.length - 1, Math.floor(a.length * q))];
    results.push({ label, n, latP50: p(lat, 0.5), latP95: p(lat, 0.95), fanP50: p(fan, 0.5), fanP95: p(fan, 0.95), lagMax: (await stats()).lagMax });
  };

  const myFiles = (u) => Object.values(ws.items).filter((it) => it.ownerId === u && it.type === 'file' && it.space === 'my');
  const teamFiles = Object.values(ws.items).filter((it) => it.type === 'file' && it.space.startsWith('t'));

  // 1. Rename one of your own files (the most common kind of change).
  await run('Rename own file', 30, async () => {
    const s = pick(streams);
    const it = pick(myFiles(s.userId));
    const expect = audience(it.id);
    const t0 = performance.now();
    const ops = [{ c: 'items', id: it.id, op: 'patch', set: { name: `Renamed ${rnd().toString(36).slice(2, 7)}.docx` }, base: { name: hashValue(it.name) } }];
    const r = await post(base, tokens.get(s.userId), '/api/ops', { ops });
    ws.apply(s.userId, ops);
    const latency = performance.now() - t0;
    if (r.status !== 200 || r.data.rejected?.length) problems.push(`rename refused: ${JSON.stringify(r.data)}`);
    await arrive(byUser, [[it.id, expect]], t0);
    return { latency, fanout: delivered([it.id], t0, () => expect) };
  });

  // 2. Edit a file in a team folder (seen by everyone in that team).
  await run('Edit team file', 30, async () => {
    const it = pick(teamFiles);
    const team = ws.array('teams').find((x) => x.id === it.space);
    const editor = team.members.find((m) => ['Editor', 'Organizer', 'Admin'].includes(m.role) && byUser.has(m.userId));
    if (!editor) return { latency: 0, fanout: 0 };
    const expect = audience(it.id);
    const t0 = performance.now();
    const ops = [{ c: 'items', id: it.id, op: 'patch', set: { description: `Edited ${rnd()}` }, base: { description: hashValue(ws.items[it.id].description) } }];
    const r = await post(base, tokens.get(editor.userId), '/api/ops', { ops });
    ws.apply(editor.userId, ops);
    const latency = performance.now() - t0;
    if (r.status !== 200 || r.data.rejected?.length) problems.push(`team edit refused: ${JSON.stringify(r.data)}`);
    await arrive(byUser, [[it.id, expect]], t0);
    return { latency, fanout: delivered([it.id], t0, () => expect) };
  });

  // 3. Share a folder (with its files) with someone: they must receive the whole folder.
  await run('Share a folder', 10, async () => {
    const s = pick(streams);
    const folder = Object.values(ws.items).find((it) => it.ownerId === s.userId && it.type === 'folder' && !it.parentId);
    const other = pick(streams.filter((x) => x.userId !== s.userId));
    const ids = [folder.id, ...Object.values(ws.items).filter((it) => it.parentId === folder.id || ws.items[it.parentId]?.parentId === folder.id).map((it) => it.id)];
    const sharedWith = [...(folder.sharedWith || []).filter((x) => x.userId !== other.userId), { userId: other.userId, role: 'viewer' }];
    const t0 = performance.now();
    const ops = [{ c: 'items', id: folder.id, op: 'patch', set: { sharedWith }, base: { sharedWith: hashValue(folder.sharedWith) } }];
    const r = await post(base, tokens.get(s.userId), '/api/ops', { ops });
    ws.apply(s.userId, ops);
    const latency = performance.now() - t0;
    if (r.status !== 200 || r.data.rejected?.length) problems.push(`share refused: ${JSON.stringify(r.data)}`);
    await arrive(byUser, ids.map((id) => [id, [other.userId]]), t0);
    for (const id of ids) if (!other.items.has(id)) problems.push(`${other.userId} is missing shared ${id}`);
    return { latency, fanout: delivered([folder.id], t0, audience) };
  });

  // 4. A burst: 100 people change something at the same moment.
  await run('Burst of 100 edits', 3, async () => {
    const who = Array.from({ length: 100 }, () => pick(streams));
    const used = new Set();
    const ops = who.map((s) => { let it = pick(myFiles(s.userId)); for (let k = 0; used.has(it.id) && k < 20; k++) it = pick(myFiles(s.userId)); used.add(it.id); return { s, it, expect: audience(it.id), batch: [{ c: 'items', id: it.id, op: 'patch', set: { description: `b${rnd()}` }, base: { description: hashValue(ws.items[it.id].description) } }] }; });
    const t0 = performance.now();
    for (let i = ops.length - 1; i >= 0; i--) if (ops.findIndex((o) => o.it.id === ops[i].it.id) !== i) ops.splice(i, 1);
    const rs = await Promise.all(ops.map(({ s, batch }) => post(base, tokens.get(s.userId), '/api/ops', { ops: batch })));
    for (const o of ops) ws.apply(o.s.userId, o.batch);
    const latency = performance.now() - t0;
    for (const r of rs) if (r.status !== 200 || r.data.rejected?.length) problems.push(`burst op ${r.status} ${JSON.stringify(r.data?.rejected || '')}`);
    await arrive(byUser, ops.map((o) => [o.it.id, o.expect]), t0);
    let worst = 0;
    for (const o of ops) worst = Math.max(worst, delivered([o.it.id], t0, () => o.expect));
    return { latency, fanout: worst };
  });

  console.log('\n| Change | Runs | Saved (p50 / p95) | Reached everyone (p50 / p95) | Server stalled up to |');
  console.log('|---|---|---|---|---|');
  for (const r of results) console.log(`| ${r.label} | ${r.n} | ${ms(r.latP50)} / ${ms(r.latP95)} | ${ms(r.fanP50)} / ${ms(r.fanP95)} | ${ms(r.lagMax)} |`);
  console.log(`\nServer memory at the end: ${mb((await stats()).rss)} RSS`);
  const unique = [...new Set(problems)];
  console.log(unique.length ? `\n${unique.length} PROBLEMS:\n  ${unique.slice(0, 20).join('\n  ')}` : '\nEvery change reached exactly the people allowed to see it.');

  for (const s of streams) { s.closing = true; s.req.destroy(); }
  proc.send('stop');
  await new Promise((r) => proc.on('exit', r));
  ws.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(mirrorDir, { recursive: true, force: true });
  process.exit(unique.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
