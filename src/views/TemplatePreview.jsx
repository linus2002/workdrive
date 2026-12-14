// Template thumbnails and the blank tile for a Templates tab, shared by the Templates screen (loaded on demand)
// and the New-file dialog.
import { useMemo } from 'react';
import { useT } from '../i18n';
import { localizeTemplate } from '../data/builtinText';

/** The "start from scratch" tile for a tab: a blank sheet on Spreadsheets, a blank deck on Presentations, else a document. */
export const blankFor = (cat) => (cat === 'Spreadsheets' ? { kind: 'xlsx', label: 'Blank spreadsheet' }
  : cat === 'Presentations' ? { kind: 'pptx', label: 'Blank presentation' } : { kind: 'docx', label: 'Blank document' });

export function TemplatePreview({ t: given }) {
  const tr = useT();
  const t = useMemo(() => localizeTemplate(given, tr), [given, tr]); // the text in the app's language
  return (
    <div className={`tpl-preview tpl-${t.ext}`}>
      {t.ext === 'xlsx' ? (
        <div className="tpl-sheet">
          {(t.sheet || []).slice(0, 5).map((r, i) => (
            <div key={i} className={`tpl-sheet-row ${i === 0 ? 'head' : ''}`}>{r.slice(0, 4).map((c, j) => <span key={j}>{c}</span>)}</div>
          ))}
        </div>
      ) : t.ext === 'pptx' ? (
        <div className="tpl-slide"><strong>{t.slides?.[0]?.title}</strong><span>{t.slides?.[0]?.body}</span></div>
      ) : (
        <div className="tpl-doc"><strong>{t.content.split('\n')[0]}</strong>{t.content.split('\n').slice(1, 9).filter(Boolean).map((l, i) => <span key={i}>{l}</span>)}</div>
      )}
    </div>
  );
}
