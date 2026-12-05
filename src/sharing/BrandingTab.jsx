import { useEffect, useMemo, useRef, useState } from 'react';
import { Palette, Upload, Trash2, RotateCcw, ExternalLink, FileText, Download, Inbox, UploadCloud, AlertTriangle, Eye } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { linkStatus, requestStatus, linkPath } from '../utils/sharing';
import { Switch, Modal } from '../components/common';
import { Section, SettingRow } from '../views/SettingsView';
import { PublicShell, Welcome } from '../views/PublicViews';
import {
  DEFAULT_BRANDING, ACCENT_PRESETS, HEADER_PRESETS, DEFAULT_LOGO, brandingOf, isHex, contrast, processLogo,
} from './branding';
import { useUnsavedGuard } from '../utils/useUnsavedGuard';
import { useT } from '../i18n';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ColorField({ label, value, onChange, presets, onValidity }) {
  const t = useT();
  const [text, setText] = useState(value);
  const set = (v) => { setText(v); onValidity?.(isHex(v)); if (isHex(v)) onChange(v.toUpperCase()); };
  // Follow outside changes (presets, discard, reset) without fighting a half-typed value.
  useEffect(() => { setText((cur) => (isHex(cur) && cur.toUpperCase() === value.toUpperCase() ? cur : value)); }, [value]);
  return (
    <div className="color-field">
      <div className="color-swatches" role="radiogroup" aria-label={label}>
        {presets.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={value.toUpperCase() === c} aria-label={c} title={c}
            className={`color-swatch ${value.toUpperCase() === c ? 'on' : ''}`} style={{ background: c }} onClick={() => set(c)} />
        ))}
      </div>
      <label className="color-custom">
        <input type="color" value={isHex(value) && value.length === 7 ? value : '#000000'} onChange={(e) => set(e.target.value)} aria-label={t('{label}: pick a colour', { label })} />
        <input className={`input input-sm mono ${isHex(text) ? '' : 'invalid'}`} value={text} onChange={(e) => set(e.target.value.trim())} maxLength={7} aria-label={t('{label}: hex value', { label })} />
      </label>
    </div>
  );
}

const PREVIEW_W = 1100; // the preview draws a desktop-width page (1100 × 760 px), scaled to fit the dialog
const PREVIEW_H = 760;

/** A scaled-down copy of the real public page, drawn with the draft branding. */
function BrandPreview({ draft, page }) {
  const { state } = useDrive();
  const me = state.users.find((u) => u.id === state.meId);
  const t = useT();
  const ref = useRef(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => { const w = e.contentRect.width; if (w) setScale(Math.min(1, w / PREVIEW_W)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="brand-preview" ref={ref} aria-label={t('Preview')} inert="" style={{ height: Math.round(PREVIEW_H * scale) }}>
      <div className="brand-preview-inner" style={{ width: PREVIEW_W, height: PREVIEW_H, transform: `scale(${scale})` }}>
        <PublicShell brand={draft} wide={page === 'link'} preview right={<span className="btn btn-secondary btn-sm">{t('Sign in')}</span>}>
          {page === 'link' ? (
            <>
              <Welcome kind="link" sender={me?.name} file="Q3 Business Review.pdf" brand={draft} />
              <div className="public-head">
                <span className="brand-preview-file"><FileText size={22} /></span>
                <div className="min0 grow"><h1 className="truncate">Q3 Business Review.pdf</h1><div className="muted small">{t('Shared by {name}', { name: me?.name })} · 3.2 MB</div></div>
                <span className="btn btn-primary"><Download size={15} /> {t('Download')}</span>
              </div>
              <div className="brand-preview-doc"><span /><span /><span /><span className="short" /></div>
            </>
          ) : (
            <div className="request-card">
              <span className="gate-icon"><Inbox size={26} /></span>
              <h1>{t('Signed contracts')}</h1>
              <p className="muted">{t('{name} from {org} is requesting files.', { name: me?.name, org: state.org.name })}</p>
              <Welcome kind="request" sender={me?.name} file="Contracts" brand={draft} />
              <div className="request-drop"><UploadCloud size={30} /><strong>{t('Drop files here or click to choose')}</strong></div>
              <span className="btn btn-primary btn-block"><UploadCloud size={16} /> {t('Upload')}</span>
            </div>
          )}
        </PublicShell>
      </div>
    </div>
  );
}

export default function BrandingTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const saved = brandingOf(state);
  const [draft, setDraft] = useState(saved);
  const [page, setPage] = useState('link');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [logoErr, setLogoErr] = useState('');
  const [badColor, setBadColor] = useState({}); // field -> true while its hex text is invalid
  const [fieldsKey, setFieldsKey] = useState(0); // remounts the colour fields on discard/reset
  const fileRef = useRef(null);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const emailErr = draft.supportEmail.trim() && !EMAIL.test(draft.supportEmail.trim()) ? t('Enter a valid email address') : '';
  const accentContrast = contrast(draft.accentColor, '#FFFFFF');
  const colorErr = !isHex(draft.accentColor) || !isHex(draft.headerColor) || Object.values(badColor).some(Boolean);
  const err = emailErr || (colorErr ? t('Colours must be hex values like #1686D9') : '');

  // Don't lose an unsaved draft silently: warn before leaving the page, and before in-app links navigate away.
  useUnsavedGuard(dirty, t('You have unsaved branding changes. Leave without saving?'), '.branding-layout');
  const discard = () => { setDraft(saved); setBadColor({}); setFieldsKey((k) => k + 1); };

  // Real pages to open, so admins can see the result in context.
  const sample = useMemo(() => Object.values(state.items).find((i) => !i.trashed && i.type === 'file' && linkStatus(state, i).ok && i.link.access === 'anyone'), [state]);
  const sampleReq = (state.fileRequests || []).find((r) => requestStatus(r, Date.now(), state) === 'active');

  const pickLogo = async (file) => {
    if (!file) return;
    setLogoErr('');
    try { set({ logo: await processLogo(file) }); } catch (e) { setLogoErr(t(e.message)); }
  };
  const save = () => {
    if (err) return;
    api.updateOrg({ branding: { ...draft, displayName: draft.displayName.trim(), supportEmail: draft.supportEmail.trim(), footerText: draft.footerText.trim() } });
    ui.toast(t('Branding saved. Public pages now use it.'), { type: 'success' });
  };
  const reset = () => ui.openDialog('confirm', {
    title: t('Reset branding to defaults?'), message: t('The logo, colours and messages on public pages go back to the standard WorkDrive look. This is saved right away.'),
    confirmLabel: t('Reset'), danger: true,
    onConfirm: () => { api.updateOrg({ branding: { ...DEFAULT_BRANDING } }); setDraft({ ...DEFAULT_BRANDING }); setBadColor({}); setFieldsKey((k) => k + 1); ui.toast(t('Branding reset'), { type: 'success' }); },
  });

  return (
    <div className="branding-layout">
      <div className="branding-form">
        {dirty && (
          <div className="banner warning branding-dirty" role="status">
            <AlertTriangle size={15} /> <span className="grow">{t('You have unsaved changes. Public pages still use the saved branding.')}</span>
            <button type="button" className="btn btn-primary btn-sm" disabled={!!err} onClick={save}>{t('Save')}</button>
          </div>
        )}
        <Section title={t('Public page branding')} desc={t('Your logo, colours and messages on pages people outside the organization see: shared links, file requests and embedded files.')}
          actions={<>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreviewOpen(true)}><Eye size={14} /> {t('Preview')}</button>
            <Switch checked={draft.enabled} onChange={(v) => set({ enabled: v })} label={t('Use custom branding')} />
          </>}>
          <fieldset className="plain-fieldset" disabled={!draft.enabled}>
            <SettingRow title={t('Logo')} desc={t('PNG or SVG with a transparent background works best. Shown in the page header, on embeds and in the middle of QR codes.')}>
              <div className="logo-field">
                <span className="logo-box" style={isHex(draft.headerColor) ? { backgroundColor: draft.headerColor, backgroundImage: 'none' } : undefined} title={t('Shown on your header colour')}><img src={draft.logo || DEFAULT_LOGO} alt={t('Current logo')} /></span>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}><Upload size={14} /> {draft.logo ? t('Replace') : t('Upload')}</button>
                {draft.logo && <button type="button" className="icon-btn sm" onClick={() => set({ logo: null, hideName: false })} aria-label={t('Remove logo')} data-tip={t('Remove logo')}><Trash2 size={15} /></button>}
              </div>
            </SettingRow>
            {logoErr && <p className="field-error">{logoErr}</p>}
            {draft.logo && (
              <label className="check-row brand-check"><input type="checkbox" className="cb" checked={!!draft.hideName} onChange={(e) => set({ hideName: e.target.checked })} /> {t('My logo already includes our name (hide the name next to it)')}</label>
            )}
            <SettingRow title={t('Display name')} desc={t('Shown next to the logo and in messages.')}>
              <input className="input" value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} placeholder={state.org.name} maxLength={60} />
            </SettingRow>
            <SettingRow title={t('Accent colour')} desc={t('Buttons, links and highlights.')}>
              <ColorField key={`accent-${fieldsKey}`} label={t('Accent colour')} value={draft.accentColor} onChange={(v) => set({ accentColor: v })} presets={ACCENT_PRESETS} onValidity={(ok) => setBadColor((b) => ({ ...b, accent: !ok }))} />
            </SettingRow>
            {isHex(draft.accentColor) && accentContrast < 3 && (
              <p className="brand-warn"><AlertTriangle size={13} /> {t('White text on this colour is hard to read (contrast {ratio}:1). Choose a darker accent for accessible buttons.', { ratio: accentContrast.toFixed(1) })}</p>
            )}
            <SettingRow title={t('Header colour')} desc={t('Text in the header switches to black or white automatically.')}>
              <ColorField key={`header-${fieldsKey}`} label={t('Header colour')} value={draft.headerColor} onChange={(v) => set({ headerColor: v })} presets={HEADER_PRESETS} onValidity={(ok) => setBadColor((b) => ({ ...b, header: !ok }))} />
            </SettingRow>
            <SettingRow title={t('Page background')}>
              <div className="seg seg-sm" role="radiogroup" aria-label={t('Page background')}>
                <button type="button" role="radio" aria-checked={draft.background === 'plain'} className={draft.background === 'plain' ? 'active' : ''} onClick={() => set({ background: 'plain' })}>{t('Plain')}</button>
                <button type="button" role="radio" aria-checked={draft.background === 'tint'} className={draft.background === 'tint' ? 'active' : ''} onClick={() => set({ background: 'tint' })}>{t('Tinted with accent')}</button>
              </div>
            </SettingRow>
          </fieldset>
        </Section>

        <Section title={t('Welcome messages')} desc={t('Shown at the top of public pages. Use {sender}, {org} and {file} to fill in names automatically.')}>
          <fieldset className="plain-fieldset" disabled={!draft.enabled}>
            <label className="field"><span className="field-label">{t('Shared links')}</span>
              <textarea className="input textarea" rows={2} maxLength={300} value={draft.welcomeLink} onChange={(e) => set({ welcomeLink: e.target.value })} placeholder={t('e.g. {sender} from {org} shared this with you.')} />
              <span className="muted small t-right">{draft.welcomeLink.length}/300</span>
            </label>
            <label className="field"><span className="field-label">{t('File request pages')}</span>
              <textarea className="input textarea" rows={2} maxLength={300} value={draft.welcomeRequest} onChange={(e) => set({ welcomeRequest: e.target.value })} placeholder={t('e.g. Upload your files for {sender}. Only {org} can see them.')} />
              <span className="muted small t-right">{draft.welcomeRequest.length}/300</span>
            </label>
          </fieldset>
        </Section>

        <Section title={t('Footer')}>
          <fieldset className="plain-fieldset" disabled={!draft.enabled}>
            <SettingRow title={t('Footer text')}><input className="input" value={draft.footerText} onChange={(e) => set({ footerText: e.target.value })} maxLength={120} placeholder={t('Shared securely with {org} WorkDrive', { org: state.org.name })} /></SettingRow>
            <SettingRow title={t('Support email')} desc={t('Visitors can contact this address for help.')}>
              <div><input className={`input ${emailErr ? 'invalid' : ''}`} type="email" value={draft.supportEmail} onChange={(e) => set({ supportEmail: e.target.value })} placeholder={`support@${state.org.domain}`} />{emailErr && <span className="field-error block">{emailErr}</span>}</div>
            </SettingRow>
            <SettingRow title={t('Show “Powered by WorkDrive”')}><Switch checked={draft.poweredBy} onChange={(v) => set({ poweredBy: v })} label={t('Show “Powered by WorkDrive”')} /></SettingRow>
          </fieldset>
        </Section>

        <div className="branding-actions">
          <button className="btn btn-secondary" onClick={reset}><RotateCcw size={14} /> {t('Reset to defaults')}</button>
          <button className="btn btn-secondary" onClick={() => setPreviewOpen(true)}><Eye size={14} /> {t('Preview')}</button>
          <span className="grow" />
          {err ? <span className="field-error" role="alert">{err}</span> : dirty && <span className="muted small">{t('Unsaved changes')}</span>}
          <button className="btn btn-secondary" disabled={!dirty && !colorErr} onClick={discard}>{t('Discard')}</button>
          <button className="btn btn-primary" disabled={!dirty || !!err} onClick={save}>{t('Save branding')}</button>
        </div>
      </div>

      {previewOpen && (
        <Modal title={t('Preview public pages')} subtitle={dirty ? t('Showing your unsaved changes') : t('Showing the saved branding')} onClose={() => setPreviewOpen(false)} width={860} icon={<Palette size={18} />}
          footer={<>
            <div className="branding-live-links">
              {sample && <a className="link-btn" href={`${linkPath(sample)}?as=guest`} target="_blank" rel="noreferrer"><Eye size={13} /> {t('Open a real shared link')}</a>}
              {sampleReq && <a className="link-btn" href={`/request/${sampleReq.id}`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {t('Open a real file request')}</a>}
              {dirty && <span className="muted small">{t('Save first to see changes on real pages.')}</span>}
            </div>
            <span className="grow" />
            <button className="btn btn-primary" onClick={() => setPreviewOpen(false)}>{t('Done')}</button>
          </>}>
          <div className="seg seg-sm branding-preview-tabs" role="radiogroup" aria-label={t('Preview page')}>
            <button type="button" role="radio" aria-checked={page === 'link'} className={page === 'link' ? 'active' : ''} onClick={() => setPage('link')}>{t('Shared link')}</button>
            <button type="button" role="radio" aria-checked={page === 'request'} className={page === 'request' ? 'active' : ''} onClick={() => setPage('request')}>{t('File request')}</button>
          </div>
          <BrandPreview draft={draft} page={page} />
        </Modal>
      )}
    </div>
  );
}
