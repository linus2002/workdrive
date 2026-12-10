import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, AlertCircle, Info, CheckCircle2 } from 'lucide-react';
import { serverApi, serverMail } from '../data/storage';
import { useActiveT as useT } from '../i18n';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8; // server/lib/auth.js MIN_PASSWORD

/**
 * "Forgot password?" on the sign-in page (server mode). With email set up on the server it sends a reset link;
 * without it, it says to ask an admin. The answer is the same whether or not the account exists.
 */
export function ForgotPasswordForm({ initialEmail = '', onBack }) {
  const t = useT();
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [noMail, setNoMail] = useState(!serverMail());
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!EMAIL_RE.test(email.trim())) { setError(t('Enter a valid email address')); ref.current?.focus(); return; }
    setBusy(true); setError('');
    try {
      const r = await serverApi.forgotPassword(email.trim());
      if (r.mail === false) setNoMail(true); else setSent(true);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  if (noMail) {
    return (
      <div className="login-code-step">
        <div className="login-note" role="status"><Info size={15} /><span>{t('This server can’t send email, so passwords can’t be reset here. Ask your WorkDrive admin to reset yours.')}</span></div>
        <p className="login-alt"><button type="button" className="login-link" onClick={onBack}>{t('Back to sign in')}</button></p>
      </div>
    );
  }
  if (sent) {
    return (
      <div className="login-code-step">
        <div className="login-note" role="status"><CheckCircle2 size={15} /><span>{t('If {email} has a WorkDrive account, we sent it a link to reset the password. The link works for one hour. Check your spam folder if it doesn’t arrive.', { email: email.trim() })}</span></div>
        <p className="login-alt"><button type="button" className="login-link" onClick={onBack}>{t('Back to sign in')}</button></p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="login-code-step">
      <p className="login-code-help">{t('Enter your work email. We’ll send you a link to choose a new password.')}</p>
      <div className="login-field">
        <input ref={ref} type="email" className="login-input" autoComplete="username" inputMode="email" placeholder={t('Email address')} aria-label={t('Email address')}
          value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} aria-invalid={!!error || undefined} aria-describedby={error ? 'forgot-err' : undefined} />
        {error && <span id="forgot-err" className="login-err">{error}</span>}
      </div>
      <button type="submit" className="login-submit" disabled={busy}>{busy ? <><Loader2 size={16} className="spin" /> {t('Sending…')}</> : t('Send reset link')}</button>
      <p className="login-alt"><button type="button" className="login-link" onClick={onBack}>{t('Back to sign in')}</button></p>
    </form>
  );
}

const TOKEN_KEY = 'workdrive:reset-token';
/** The link's token: from the address (#token), else the one this tab kept from an earlier load of the page. */
export function resetToken() {
  const fromUrl = typeof window !== 'undefined' ? decodeURIComponent(window.location.hash.slice(1)) : '';
  try {
    if (fromUrl) sessionStorage.setItem(TOKEN_KEY, fromUrl);
    return fromUrl || sessionStorage.getItem(TOKEN_KEY) || '';
  } catch { return fromUrl; }
}
export const forgetResetToken = () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } };
/** Did the server refuse the link itself (expired, used, unknown) rather than the check failing (offline, busy)? */
export const linkRefused = (e) => e?.data?.code === 'link_invalid' || (e?.status >= 400 && e?.status < 500 && e?.status !== 429 && e?.status !== 408);

/** /reset-password#<token>: the page a reset (or welcome) email links to. Works signed out. */
export default function PasswordResetView() {
  const t = useT();
  const [token] = useState(resetToken);
  const [info, setInfo] = useState(null); // { email, kind } once the link is checked
  const [linkError, setLinkError] = useState('');
  const [checkError, setCheckError] = useState(''); // the check itself failed (offline, server busy): try again
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const pwRef = useRef(null);
  const check = () => {
    setCheckError('');
    serverApi.checkResetLink(token).then((r) => { setInfo(r); setTimeout(() => pwRef.current?.focus(), 0); }, (e) => {
      if (linkRefused(e)) { forgetResetToken(); setLinkError(e.message); } else setCheckError(e.message);
    });
  };
  useEffect(() => {
    // Keep the token out of the address bar (and of anything that records it). This tab keeps it until the
    // password is set, so a reload or a moment offline doesn't use up the email's link.
    try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ }
    if (!token) { setLinkError(t('This link is incomplete. Open the link from the email again.')); return; }
    check();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = `${t('Choose a new password')} · WorkDrive`; }, [t]);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const errs = {};
    if (pw.length < MIN_PASSWORD) errs.pw = t('Password must be at least {n} characters', { n: MIN_PASSWORD });
    else if (pw !== pw2) errs.pw2 = t('Passwords do not match');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { await serverApi.resetWithLink(token, pw); forgetResetToken(); setDone(true); }
    catch (err) { if (err.data?.code === 'link_invalid') { forgetResetToken(); setLinkError(err.message); } else setErrors({ pw: err.message }); }
    setBusy(false);
  };
  return (
    <div className="login-page">
      <main className="login-main">
        <div className="login-form-wrap">
          <div className="login-mobile-brand"><img src="/logo.png" alt="" /><span><strong>WorkDrive</strong></span></div>
          <h1>{info?.kind === 'welcome' ? t('Choose your password') : t('Choose a new password')}</h1>
          {done ? (
            <div className="login-code-step">
              <div className="login-note" role="status"><CheckCircle2 size={15} /><span>{t('Your password is set. For your safety, you were signed out on every device.')}</span></div>
              <Link to="/login" className="login-submit" style={{ textAlign: 'center', textDecoration: 'none' }}>{t('Sign in')}</Link>
            </div>
          ) : linkError ? (
            <div className="login-code-step">
              <div className="login-alert" role="alert"><AlertCircle size={16} /><span>{linkError}</span></div>
              <p className="login-alt"><Link className="login-link" to="/login?forgot=1">{t('Ask for a new link')}</Link></p>
            </div>
          ) : checkError ? (
            <div className="login-code-step">
              <div className="login-alert" role="alert"><AlertCircle size={16} /><span>{t('The link couldn’t be checked: {reason}', { reason: checkError })}</span></div>
              <button type="button" className="login-submit" onClick={check}>{t('Try again')}</button>
            </div>
          ) : !info ? (
            <p className="login-code-help" role="status"><Loader2 size={16} className="spin" /> {t('Checking the link…')}</p>
          ) : (
            <form onSubmit={submit} noValidate className="login-code-step">
              <p className="login-code-help">{t('For {email}. You’ll be signed out everywhere else.', { email: info.email })}</p>
              <div className="login-field">
                <input ref={pwRef} type="password" className="login-input" autoComplete="new-password" placeholder={t('New password (at least {n} characters)', { n: MIN_PASSWORD })} aria-label={t('New password')}
                  value={pw} onChange={(e) => { setPw(e.target.value); setErrors({}); }} aria-invalid={!!errors.pw || undefined} aria-describedby={errors.pw ? 'pw-err' : undefined} />
                {errors.pw && <span id="pw-err" className="login-err">{errors.pw}</span>}
              </div>
              <div className="login-field">
                <input type="password" className="login-input" autoComplete="new-password" placeholder={t('Confirm the new password')} aria-label={t('Confirm new password')}
                  value={pw2} onChange={(e) => { setPw2(e.target.value); setErrors({}); }} aria-invalid={!!errors.pw2 || undefined} aria-describedby={errors.pw2 ? 'pw2-err' : undefined} />
                {errors.pw2 && <span id="pw2-err" className="login-err">{errors.pw2}</span>}
              </div>
              <button type="submit" className="login-submit" disabled={busy}>{busy ? <><Loader2 size={16} className="spin" /> {t('Saving…')}</> : t('Set password')}</button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
