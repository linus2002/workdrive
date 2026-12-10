// Shown instead of the app when the app needs its server and can't reach it at start-up (see serverUnreachable() and
// mustWaitForServer in src/data/storage/mode.js). Never the browser-only demo: people would think their files were
// gone. It keeps checking on its own and opens the app as soon as the server answers. Rendered outside the app's
// providers, so it stays plain and self-contained.
import { useEffect, useState } from 'react';
import { serverAnswers, forgetServer } from '../data/storage/mode';
import { t } from '../i18n';

const box = {
  minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  fontFamily: 'Poppins, system-ui, sans-serif', background: '#f5f6f8', color: '#1f2330',
};
const card = { maxWidth: 440, background: '#fff', borderRadius: 16, padding: '32px 28px', boxShadow: '0 8px 30px rgba(0,0,0,.08)', textAlign: 'center' };
const button = { marginTop: 20, padding: '10px 22px', border: 0, borderRadius: 10, background: '#4f46e5', color: '#fff', fontSize: 15, fontFamily: 'inherit', cursor: 'pointer' };
const small = { marginTop: 14, fontSize: 13, color: '#6b7180' };
/** Seconds between automatic checks: soon at first, then every half minute. */
export const RETRY_STEPS = [5, 10, 20, 30];

export default function ServerUnreachable() {
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const [left, setLeft] = useState(RETRY_STEPS[0]);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    if (await serverAnswers()) { window.location.reload(); return; }
    setBusy(false);
    setTries((n) => n + 1);
    setLeft(RETRY_STEPS[Math.min(tries + 1, RETRY_STEPS.length - 1)]);
  };
  useEffect(() => {
    if (busy) return undefined;
    if (left <= 0) { retry(); return undefined; }
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back online: check straight away.
  useEffect(() => {
    const on = () => setLeft(0);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, []);
  return (
    <main style={box}>
      <div style={card} role="alert">
        <h1 style={{ fontSize: 20, margin: '0 0 10px' }}>{t('Can’t reach the WorkDrive server — retrying')}</h1>
        <p style={{ margin: 0, lineHeight: 1.55, color: '#555b6b' }}>
          {t('The WorkDrive server isn’t answering right now. Your files are safe on the server. Check your internet connection; this page opens WorkDrive as soon as the server is back. If it keeps happening, tell your WorkDrive admin.')}
        </p>
        <button type="button" style={button} disabled={busy} onClick={retry}>{busy ? t('Trying…') : t('Retry')}</button>
        <p style={small} aria-live="polite">{busy ? t('Checking…') : t('Trying again in {n} s', { n: left })}</p>
        {import.meta.env?.DEV && import.meta.env?.VITE_BACKEND !== 'server' && (
          <p style={small}><button type="button" style={{ ...small, background: 'none', border: 0, textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
            onClick={() => { forgetServer(); window.location.reload(); }}>Development: forget the server and use the browser-only demo</button></p>
        )}
      </div>
    </main>
  );
}
