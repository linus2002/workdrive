import { useMemo, useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import { TEMPLATES } from '../data/defaults';
import { useUI } from '../store/UIContext';
import PageHeader from '../components/layout/PageHeader';
import { FileGlyph, Tabs, tabIds } from '../components/common';
import { useT } from '../i18n';
import { localizeTemplate } from '../data/builtinText';

const CATS = ['All', 'Documents', 'Spreadsheets', 'Presentations'];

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

export default function TemplatesView() {
  const t = useT();
  const { openDialog } = useUI();
  const [cat, setCat] = useState('All');
  const list = TEMPLATES.filter((tpl) => cat === 'All' || tpl.category === cat);
  const blank = blankFor(cat);
  return (
    <div className="page">
      <PageHeader title={t('Templates')} subtitle={t('Start new documents, spreadsheets and presentations from a ready-made layout.')}>
        <Tabs idPrefix="templates" label={t('Template types')} value={cat} onChange={setCat} tabs={CATS.map((c) => ({ id: c, label: t(c) }))} />
      </PageHeader>
      <div className="page-scroll" role="tabpanel" id={tabIds('templates').panel} aria-labelledby={tabIds('templates', cat).tab}>
        <div className="tpl-grid">
          <button className="tpl-card blank" onClick={() => openDialog('createDoc', { kind: blank.kind })}>
            <div className="tpl-preview blank"><LayoutTemplate size={32} strokeWidth={1.4} /></div>
            <div className="tpl-info"><div className="tpl-name">{t(blank.label)}</div><div className="tpl-desc">{t('Start from scratch')}</div></div>
          </button>
          {list.map((tpl) => (
            <button key={tpl.id} className="tpl-card" onClick={() => openDialog('createDoc', { kind: tpl.ext, template: tpl })}>
              <TemplatePreview t={tpl} />
              <div className="tpl-info">
                <FileGlyph ext={tpl.ext} size={22} />
                <div className="min0"><div className="tpl-name">{t(tpl.name)}</div><div className="tpl-desc">{t(tpl.description)}</div></div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
