// Live co-editing for an open file (server mode): joins the file's room, provides the content to edit, and keeps
// track of who else is in it, where they are, and whether changes are still being saved. See src/data/sync/room.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomClient } from '../../data/sync/room';
import { useDrive } from '../../store/DriveStore';

const PALETTE = ['#E5484D', '#0EA5A4', '#7C3AED', '#EA7A1A', '#16A34A', '#D946EF', '#2563EB', '#A16207'];

/**
 * itemId, kind ('book' | ...), loadModel(): Promise<{ apply, transform }>, seed(): Promise<content> (the
 * content to start from when the file has none stored yet), enabled.
 * Returns { ready, content, canEdit, error, closed, notice, collab, peers, status }. When the file's content is
 * changed from outside the room (a version restored…), the room closes and this reopens it with a notice.
 */
export function useCoEdit({ itemId, kind, loadModel, seed, enabled }) {
  const { state, api } = useDrive();
  const [room, setRoom] = useState({ ready: false, content: null, canEdit: false, error: null, closed: false, importNotes: null });
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState({ saving: false });
  const [gen, setGen] = useState(0); // bumped to open the file again (its content changed from outside)
  const [notice, setNotice] = useState(null);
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
          // A file created a moment ago ("Create & open"): its room is joined once the server has the file.
          beforeJoin: () => api.whenItemOnServer?.(itemId),
          onContent: (c, info) => { if (alive) listeners.current.forEach((fn) => fn(c, info || {})); },
          onMembers: (m) => { if (alive) setMembers([...m.entries()].map(([key, x]) => ({ ...x, conn: key }))); },
          onStatus: (s) => { if (alive) setStatus(s); },
          onAccess: ({ canEdit }) => { if (alive) setRoom((x) => (x.ready && x.canEdit !== canEdit ? { ...x, canEdit } : x)); },
          onClosed: () => { if (alive) setRoom((x) => ({ ...x, closed: true })); },
          onReload: () => { if (alive) { setNotice('reloaded'); setGen((g) => g + 1); } },
        });
        rc.current = client;
        const joined = await client.open();
        let content = joined.content;
        let importNotes = null;
        if (!content) {
          let start = await seedRef.current();
          // What an opened .pptx shows differently: told to the person who opened it, never stored with the deck.
          if (kind === 'deck' && start?.importNotes) { ({ importNotes, ...start } = start); }
          content = joined.canEdit ? await client.seed(start) : start;
        }
        if (alive) setRoom({ ready: true, content, canEdit: joined.canEdit, error: null, closed: false, importNotes: Array.isArray(importNotes) && importNotes.length ? importNotes : null });
      } catch (e) {
        if (alive) setRoom({ ready: false, content: null, canEdit: false, error: e.message || 'error', closed: false });
      }
    })();
    return () => { alive = false; rc.current?.close(); rc.current = null; setMembers([]); };
  }, [itemId, kind, enabled, gen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setNotice(null); }, [itemId]);

  const collab = useMemo(() => ({
    send: (ops, derived) => rc.current?.send(ops, derived),
    sendCursor: (cursor) => rc.current?.sendCursor(cursor),
    view: () => rc.current?.view(),
    setDerive: (fn) => rc.current?.setDerive(fn),
    setFlush: (fn) => rc.current?.setFlush(fn),
    onRemote: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); },
  }), []);

  // Names and colours for the others (a person with the file open in two tabs shows once per tab).
  const peers = useMemo(() => members.map((m, i) => {
    const u = state.users.find((x) => x.id === m.userId);
    return { ...m, user: u || null, name: u?.name?.split(' ')[0] || 'Someone', color: u?.color || PALETTE[i % PALETTE.length] };
  }), [members, state.users]);

  return { ...room, collab, peers, status, notice, dismissNotice: () => setNotice(null) };
}
