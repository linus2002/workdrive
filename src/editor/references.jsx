// Manage Sources dialog for the References tab.
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Shell } from './insertTools';
import { SOURCE_TYPES, CITE_STYLES, validSources, newId, citeText, biblioEntry } from './refs';
import { t } from '../i18n/core';

/* ---------------- Manage Sources ---------------- */

const LABELS = { author: 'Author', title: 'Title', year: 'Year', publisher: 'Publisher', city: 'City', journal: 'Journal name', volume: 'Volume', pages: 'Pages', url: 'URL' };
const FIELDS_FOR = {
  book: ['author', 'title', 'year', 'city', 'publisher', 'url'],
  article: ['author', 'title', 'journal', 'year', 'volume', 'pages', 'url'],
  web: ['author', 'title', 'year', 'publisher', 'url'],
  report: ['author', 'title', 'year', 'publisher', 'city', 'url'],
};

/**
 * Manage Sources (and Insert Citation → Add New Source…): the list of sources on the left, the selected one's
 * details on the right. `onDone(sources, insertId)`: insertId is the source to cite when opened to add one.
 */
export function SourcesDialog({ sources, style, startNew, onDone, onCancel }) {
  const blank = () => ({ id: newId(), type: 'book', author: '', title: '', year: '' });
  const [list, setList] = useState(sources);
  const [cur, setCur] = useState(() => (startNew || !sources.length ? blank() : { ...sources[0] }));
  const isNew = !list.some((s) => s.id === cur.id);
  const set = (k) => (e) => setCur({ ...cur, [k]: e.target.value });
  const valid = cur.placeholder ? !!cur.tag : !!(cur.title || cur.author);
  const saveCur = () => {
    const clean = validSources([{ ...cur, placeholder: cur.placeholder && !cur.title && !cur.author ? true : undefined }])[0];
    return isNew ? [...list, clean] : list.map((s) => (s.id === cur.id ? clean : s));
  };
  return (
    <Shell title={startNew ? t('Create Source') : t('Source Manager')} width={720} onCancel={onCancel}
      okLabel={startNew ? t('Insert Citation') : t('Close')} okDisabled={startNew && !valid}
      onOk={() => { const next = valid ? saveCur() : list; onDone(next, startNew && valid ? cur.id : null); }}
      extra={!startNew && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCur(blank())}><Plus size={14} /> {t('New')}</button>}>
      <div className="wd-sources">
        <div className="wd-sources-list" role="listbox" aria-label={t('Sources in this document')}>
          {list.length === 0 && <p className="wd-dlg-note">{t('No sources yet.')}</p>}
          {list.map((s, i) => (
            <button key={s.id} type="button" role="option" aria-selected={s.id === cur.id} className={`wd-menu-item ${s.id === cur.id ? 'on' : ''}`} onClick={() => setCur({ ...s })}>
              <span className="wd-mi-text"><span>{s.placeholder ? s.tag : (s.title || t('Untitled'))}</span><small>{s.placeholder ? t('Placeholder') : `${citeText(s, style, i + 1)} · ${t(SOURCE_TYPES[s.type])}`}</small></span>
            </button>
          ))}
        </div>
        <div className="wd-sources-form">
          {cur.placeholder ? (
            <label className="wd-dlg-field">{t('Placeholder name')}<input className="input" value={cur.tag || ''} onChange={set('tag')} /></label>
          ) : (
            <>
              <label className="wd-dlg-field">{t('Type of source')}
                <select className="input" value={cur.type} onChange={set('type')}>{Object.entries(SOURCE_TYPES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
              </label>
              {FIELDS_FOR[cur.type].map((k) => (
                <label key={k} className="wd-dlg-field">{t(LABELS[k])}{k === 'author' && <small className="wd-dlg-hint">{t('Last, First; separate several authors with ;')}</small>}
                  <input className="input" value={cur[k] || ''} onChange={set(k)} placeholder={k === 'author' ? 'Smith, Jane; Doe, John' : k === 'year' ? '2024' : ''} />
                </label>
              ))}
            </>
          )}
          {valid && !cur.placeholder && <div className="wd-source-preview"><span className="muted">{t('Preview ({style}):', { style: CITE_STYLES[style] })}</span> <span dangerouslySetInnerHTML={{ __html: biblioEntry(validSources([cur])[0], style, 1) }} /></div>}
          {!startNew && (
            <div className="wd-form-actions">
              {!isNew && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { const next = list.filter((s) => s.id !== cur.id); setList(next); setCur(next[0] ? { ...next[0] } : blank()); }}><Trash2 size={14} /> {t('Delete')}</button>}
              <button type="button" className="btn btn-primary btn-sm" disabled={!valid} onClick={() => { const next = saveCur(); setList(next); }}>{isNew ? t('Add') : t('Save')}</button>
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}
