// Shown instead of the app when a server-only build can't reach its server at start-up (see serverUnreachable() in
// src/data/storage/mode.js). Rendered outside the app's providers, so it stays plain and self-contained.
import { useState } from 'react';

const box = {
  minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  fontFamily: 'Poppins, system-ui, sans-serif', background: '#f5f6f8', color: '#1f2330',
};
const card = { maxWidth: 440, background: '#fff', borderRadius: 16, padding: '32px 28px', boxShadow: '0 8px 30px rgba(0,0,0,.08)', textAlign: 'center' };
const button = { marginTop: 20, padding: '10px 22px', border: 0, borderRadius: 10, background: '#4f46e5', color: '#fff', fontSize: 15, fontFamily: 'inherit', cursor: 'pointer' };

export default function ServerUnreachable() {
  const [busy, setBusy] = useState(false);
  return (
    <main style={box}>
      <div style={card} role="alert">
        <h1 style={{ fontSize: 20, margin: '0 0 10px' }}>Can’t reach WorkDrive</h1>
        <p style={{ margin: 0, lineHeight: 1.55, color: '#555b6b' }}>
          The WorkDrive server isn’t answering right now. Your files are safe on the server. Check your internet
          connection and try again in a moment. If it keeps happening, tell your WorkDrive admin.
        </p>
        <button type="button" style={button} disabled={busy} onClick={() => { setBusy(true); window.location.reload(); }}>
          {busy ? 'Trying…' : 'Try again'}
        </button>
      </div>
    </main>
  );
}
