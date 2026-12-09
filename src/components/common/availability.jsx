import { Link } from 'react-router-dom';
import { Construction } from 'lucide-react';
import { isServerMode } from '../../data/storage';
import { Modal } from './index';
import { useT } from '../../i18n';

/**
 * Features that only work in the browser-only demo for now. On a WorkDrive server they would fail for the people
 * they're meant for (outside visitors can't upload, sign or view embeds yet), so they're hidden there instead of
 * offered (see server/README.md → Known limits).
 *   fileRequests   — upload-only links for people outside (/request/…)
 *   signatures     — signature requests and signing pages (/sign/…)
 *   embed          — embed code for websites (/embed/…)
 *   recoveryDrill  — the simulated ransomware drill on the sample data
 *   backupRestore  — restoring a backup .zip into the workspace
 *   emailNotices   — anything sent by email (the server has no email)
 *   demoReset      — "Reset demo data"
 */
const SERVER_UNAVAILABLE = new Set(['fileRequests', 'signatures', 'embed', 'recoveryDrill', 'backupRestore', 'emailNotices', 'demoReset']);

/** Can this feature be used here? (Always in the demo; on a server only what the server supports.) */
export const featureAvailable = (feature) => !isServerMode() || !SERVER_UNAVAILABLE.has(feature);

/** A full page for a route whose feature isn't available on this server (also for signed-out visitors). */
export function NotAvailablePage({ signedIn = false, feature = '' }) {
  const t = useT();
  const Wrap = signedIn ? 'div' : 'main'; // signed out there's no app frame around it, so it is the main landmark
  // E-signatures: signing pages need outside signers to open and sign a file without an account, which the
  // server doesn't support yet (see server/README.md → Known limits).
  const sign = feature === 'signatures';
  return (
    <Wrap className={`page not-available-page ${signedIn ? '' : 'public'}`}>
      <div className="empty-state">
        <div className="empty-icon"><Construction size={40} strokeWidth={1.4} /></div>
        <h1 className="h3-like">{sign ? t('E-signatures aren’t set up on this server') : t('Not available yet')}</h1>
        <p>{sign
          ? t('This WorkDrive server can’t collect signatures. Ask the person who sent you this link to send the document another way.')
          : t('This feature isn’t available on this WorkDrive server yet. Ask the person who sent you here to share the file another way.')}</p>
        {signedIn ? <Link to="/folders" className="btn btn-primary">{t('Go to My Folders')}</Link> : <Link to="/login" className="btn btn-secondary">{t('Sign in to WorkDrive')}</Link>}
      </div>
    </Wrap>
  );
}

/** Shown instead of a dialog whose feature isn't available on this server. */
export function NotAvailableDialog({ onClose }) {
  const t = useT();
  return (
    <Modal title={t('Not available yet')} onClose={onClose} width={420} icon={<Construction size={20} />}
      footer={<button className="btn btn-primary" onClick={onClose}>{t('OK')}</button>}>
      <p>{t('This feature isn’t available on this WorkDrive server yet.')}</p>
    </Modal>
  );
}
