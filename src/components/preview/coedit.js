// Live co-editing for an open file (server mode): joins the file's room, provides the content to edit, and keeps
// track of who else is in it, where they are, and whether changes are still being saved. See src/data/sync/room.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomClient } from '../../data/sync/room';
import { useDrive } from '../../store/DriveStore';

const PALETTE = ['#E5484D', '#0EA5A4', '#7C3AED', '#EA7A1A', '#16A34A', '#D946EF', '#2563EB', '#A16207'];

/**
 * itemId, kind ('book' | ...), loadModel(): Promise<{ apply, transform }>, seed(): Promise<content> (the
 * content to start from when the file has none stored yet), enabled.
 * Returns { ready, content, canEdit, error, closed, collab, peers, status }.
 */
export function useCoEdit({ itemId, kind, loadModel, seed, enabled }) {
  const { state } = useDrive();
  const [room, setRoom] = useState({ ready: false, content: null, canEdit: false, error: null, closed: false });
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState({ saving: false });
  const listeners = useRef(new Set());
  const rc = useRef(null);
  const seedRef = useRef(seed);
  seedRef.current = seed;

  useEffect(() => {
    if (!enabled || !itemId) return undefined;
    let alive = true;
    setRoom({ ready: false, content: null, canEdit: false, error: null, closed: false });
    (async () => {
      try {
        const model = await loadModel();
        if (!alive) return;
        const client = new RoomClient(itemId, kind, model, {
          onContent: (c) => listeners.current.forEach((fn) => fn(c)),
          onMembers: (m) => { if (alive) setMembers([...m.entries()].map(([conn, x]) => ({ conn, ...x }))); },
          onStatus: (s) => { if (alive) setStatus(s); },
          onClosed: () => { if (alive) setRoom((x) => ({ ...x, closed: true })); },
        });
        rc.current = client;
        const joined = await client.join();
        let content = joined.content;
        if (!content) {
          const start = await seedRef.current();
          content = joined.canEdit ? await client.seed(start) : start;
        }
        if (alive) setRoom({ ready: true, content, canEdit: joined.canEdit, error: null, closed: false });
      } catch (e) {
        if (alive) setRoom({ ready: false, content: null, canEdit: false, error: e.message || 'error', closed: false });
      }
    })();
    return () => { alive = false; rc.current?.close(); rc.current = null; setMembers([]); };
  }, [itemId, kind, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const collab = useMemo(() => ({
    send: (ops, derived) => rc.current?.send(ops, derived),
    sendCursor: (cursor) => rc.current?.sendCursor(cursor),
    view: () => rc.current?.view(),
    setDerive: (fn) => rc.current?.setDerive(fn),
    onRemote: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); },
  }), []);

  // Names and colours for the others (a person with the file open in two tabs shows once per tab).
  const peers = useMemo(() => members.map((m, i) => {
    const u = state.users.find((x) => x.id === m.userId);
    return { ...m, user: u || null, name: u?.name?.split(' ')[0] || 'Someone', color: u?.color || PALETTE[i % PALETTE.length] };
  }), [members, state.users]);

  return { ...room, collab, peers, status };
}
