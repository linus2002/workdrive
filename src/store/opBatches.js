/**
 * Sending local changes to the server in requests it accepts (server mode, see DriveStore's flush).
 *
 * The server takes a limited number of operations per request, and a limited number of activity entries
 * from one browser per request. A big change (moving, copying or deleting a folder with thousands of files)
 * is therefore sent in several requests: nextBatch() picks the operations for the next one. The rest stay
 * local changes and go in the requests after it.
 *
 * Operations are also put in an order the server can apply one by one: a new folder before anything that is
 * created in it or moved into it (otherwise the server refuses the file, and the browser would drop it).
 */
export const MAX_BATCH_OPS = 500;
/** The server refuses more than 50 activity entries from one (non-admin) request. */
export const MAX_BATCH_AUDIT = 40;

/** The new parent an operation needs to exist first (a put's parentId, or a patch's new parentId). */
const parentNeeded = (op) => {
  if (op.c !== 'items') return null;
  if (op.op === 'put') return op.v?.parentId || null;
  if (op.op === 'patch') return op.set?.parentId || null;
  return null;
};

/**
 * The same operations, with every one that puts something inside a newly created item after that item's
 * put. Everything else keeps its order.
 */
export function orderOps(ops) {
  const puts = new Map();
  for (const op of ops) if (op.c === 'items' && op.op === 'put') puts.set(op.id, op);
  if (!puts.size || !ops.some((op) => puts.has(parentNeeded(op)))) return ops;
  const out = [];
  const placed = new Set();
  const visiting = new Set();
  const place = (op) => {
    if (placed.has(op)) return;
    const p = parentNeeded(op);
    const dep = p && puts.get(p);
    if (dep && dep !== op && !visiting.has(dep)) { visiting.add(op); place(dep); visiting.delete(op); }
    if (placed.has(op)) return;
    placed.add(op);
    out.push(op);
  };
  for (const op of ops) place(op);
  return out;
}

const isAuditPut = (op) => op.c === 'audit' && op.op === 'put';

/**
 * The operations for the next request: at most `maxOps`, with at most `maxAudit` new activity entries (the
 * entries over that wait for a later request; nothing depends on them). Order as in orderOps().
 */
export function nextBatch(ops, { maxOps = MAX_BATCH_OPS, maxAudit = MAX_BATCH_AUDIT } = {}) {
  const ordered = orderOps(ops);
  if (ordered.length <= maxOps && ordered.filter(isAuditPut).length <= maxAudit) return ordered;
  const out = [];
  let audit = 0;
  for (const op of ordered) {
    if (out.length >= maxOps) break;
    if (isAuditPut(op)) { if (audit >= maxAudit) continue; audit++; }
    out.push(op);
  }
  return out;
}

/**
 * Pieces of JSON bodies for sending while the page closes (keepalive requests may carry about 64 KB in all):
 * the longest run of batches, in order, whose bodies fit in `maxBytes` together. `complete` says whether
 * every operation fits.
 */
export function exitBodies(ops, maxBytes = 60000, maxOps = MAX_BATCH_OPS) {
  const bodies = [];
  let left = orderOps(ops);
  let used = 0;
  while (left.length) {
    let batch = nextBatch(left, { maxOps });
    let body = JSON.stringify({ ops: batch });
    // Too big for what's left: try fewer operations (down to one).
    while (used + body.length > maxBytes && batch.length > 1) {
      batch = batch.slice(0, Math.floor(batch.length / 2));
      body = JSON.stringify({ ops: batch });
    }
    if (used + body.length > maxBytes) break;
    bodies.push(body);
    used += body.length;
    const sent = new Set(batch);
    left = left.filter((op) => !sent.has(op));
  }
  return { bodies, complete: !left.length };
}
