import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AccountPanel } from '../components/layout/Topbar';
import { useT } from '../i18n';

/** The account menu as a page of its own: what phones open from the avatar (wider screens get a dropdown). */
export default function AccountView() {
  const t = useT();
  const navigate = useNavigate();
  // Back to where the avatar was tapped; straight to My Folders when the page was opened directly.
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/folders'));
  return (
    <div className="page account-page">
      <div className="account-page-head">
        <button type="button" className="icon-btn" onClick={back} aria-label={t('Back')}><ArrowLeft size={20} /></button>
        <h1 className="page-title">{t('Account')}</h1>
      </div>
      <div className="page-scroll">
        <div className="account-card">
          <AccountPanel page />
        </div>
      </div>
    </div>
  );
}
