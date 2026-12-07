// Test helpers: a server on a random port with a fresh data directory, and a tiny cookie-keeping client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { createUser } from '../lib/users.js';

export async function startServer(dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-test-')), opts = {}) {
  const app = createApp({ dataDir, distDir: path.join(dataDir, 'no-dist'), requireSetupToken: false, logRequests: false, ...opts });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { app, base, dataDir, close: () => app.close() };
}

export async function addUser(app, u) {
  const id = await createUser(app.db, { password: 'password123', role: 'Member', ...u });
  app.ws.reloadUsers();
  return id;
}

/** A client with its own cookie jar (like a separate browser). */
export function client(base) {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const req = async (method, url, body, headers = {}) => {
    const h = { 'x-workdrive': '1', cookie: cookie(), ...headers };
    let payload = body;
    if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== 'string') { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
    const r = await fetch(base + url, { method, headers: h, body: payload });
    for (const c of r.headers.getSetCookie?.() || []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const v = kv.slice(i + 1);
      if (/Max-Age=0/.test(c) || !v) jar.delete(kv.slice(0, i)); else jar.set(kv.slice(0, i), v);
    }
    const type = r.headers.get('content-type') || '';
    const data = type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  };
  return {
    jar,
    req,
    get: (u) => req('GET', u),
    post: (u, b) => req('POST', u, b ?? {}),
    put: (u, bytes, type = 'application/octet-stream') => req('PUT', u, bytes, { 'content-type': type }),
    login: (email, password = 'password123') => req('POST', '/api/auth/login', { email, password }),
    state: async () => (await req('GET', '/api/state')).data.state,
    ops: (ops) => req('POST', '/api/ops', { ops }),
  };
}

let n = 0;
/** A minimal new item, as the app's newItem() makes it. */
export function newItem(o) {
  const id = o.id || `f_test${++n}${Date.now().toString(36)}`;
  return {
    id, name: o.name || `File ${n}.txt`, type: o.type || 'file', ext: 'txt', size: o.size || 0, parentId: o.parentId || null, space: o.space || 'my',
    ownerId: o.ownerId || 'whoever', createdAt: Date.now(), modifiedAt: Date.now(), modifiedBy: null, lastOpened: null, favorite: false, trashed: false,
    trashedAt: null, trashedBy: null, sharedWith: o.sharedWith || [], link: o.link || null, content: o.content ?? null, version: 1, versions: [], comments: [], lock: null,
    labels: [], color: null, meta: null, linkLog: [], mime: o.mime || null,
  };
}

/** A live-update stream for a signed-in client: collects events; resolves once the first snapshot arrived. */
export function liveStream(base, c) {
  return new Promise((resolve, reject) => {
    const cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const s = { events: [], connId: null, close: null };
    const ctl = new AbortController();
    s.close = () => ctl.abort();
    fetch(`${base}/api/events`, { headers: { cookie, 'x-workdrive': '1' }, signal: ctl.signal }).then(async (r) => {
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (\w+)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (!ev || !data) continue;
          const d = JSON.parse(data);
          if (ev === 'snapshot') { s.connId = d.connId; resolve(s); } else s.events.push({ ev, d });
        }
      }
    }).catch((e) => { if (e.name !== 'AbortError') reject(e); });
  });
}
/** Wait until fn() is truthy (polling), up to `ms`. */
export async function until(fn, ms = 3000) {
  const t = Date.now();
  while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('timed out waiting');
}
