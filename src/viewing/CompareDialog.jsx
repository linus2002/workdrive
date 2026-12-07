import { useEffect, useMemo, useRef, useState } from 'react';
import { GitCompare, ChevronsUpDown } from 'lucide-react';
import { useDrive, blobRegistry, versionKey, loadBlob, withVersionContent, withContent } from '../store/DriveStore';
import { versionNo } from '../store/selectors';
import { getFileType, genThumb } from '../utils/fileTypes';
import { formatDateTime } from '../utils/format';
import { sampleSheet, sampleSlides } from '../utils/sampleContent';
import { parseCsv } from '../utils/csv';
import { extractText } from '../search/extract';
import { Modal } from '../components/common';
import { t as tr, useActiveT as useT } from '../i18n';
import { diffLines, diffSheets, foldRows } from './diff';

/** A version (or the current file) as an item-shaped object, so the normal readers work on it. */
function sideItem(item, ref, full = null) {
  if (ref === 'current') return { item, label: tr('Current (v{n})', { n: versionNo(item) }), at: item.modifiedAt, by: item.modifiedBy };
  const v0 = (item.versions || []).find((x) => x.id === ref);
  if (!v0) return null;
  const v = full || v0;
  return {
    item: { ...item, id: versionKey(item.id, v.no), content: v.content, html: v.html, book: v.book, deck: v.deck, sheet: v.sheet, slides: v.slides, dataUrl: v.dataUrl, mime: v.mime, size: v.size, thumb: item.thumb },
    label: tr('Version {n}', { n: v.no }), at: v.at, by: v.by,
  };
}

/** Comparable contents: { kind: 'text'|'sheet'|'image'|'none', text?, rows?, url?, note? } */
async function loadComparable(it) {
  const cat = getFileType(it.ext).category;
  const reg = blobRegistry.get(it.id);
  if (cat === 'image') return { kind: 'image', url: reg?.url || it.dataUrl || genThumb(it.thumb?.replace('gen:', '') || 1) };
  if (cat === 'spreadsheet') {
    if (it.ext === 'csv' && !it.sheet && it.mime && !reg) return { kind: 'none', note: tr("This version's contents aren't available in this browser.") };
    if (it.sheet || (!reg && !it.dataUrl)) return { kind: 'sheet', rows: sampleSheet(it) };
    if (it.ext === 'csv' && reg) { const b = reg.blob || (await loadBlob(it.id))?.blob; return b ? { kind: 'sheet', rows: parseCsv(await b.text()) } : { kind: 'none', note: tr("This version's contents aren't available in this browser.") }; }
  }
  if (cat === 'presentation' && (it.slides || !reg)) {
    return { kind: 'text', text: sampleSlides(it).map((s, i) => `── ${tr('Slide {n}', { n: i + 1 })} ──\n${s.title}\n${s.body}`).join('\n\n') };
  }
  // On a server `reg` may be a stand-in without bytes yet: download them first.
  if (cat === 'text') return { kind: 'text', text: it.content ?? (reg ? (await (reg.blob || (await loadBlob(it.id))?.blob)?.text()) ?? '' : '') };
  if (['document', 'pdf', 'spreadsheet', 'presentation'].includes(cat)) {
    const r = await extractText(it, { ocr: false });
    if (r) return { kind: 'text', text: r.text, note: cat === 'pdf' || reg ? tr('Compared as extracted text; formatting is not compared.') : '' };
  }
  return { kind: 'none' };
}

function Segs({ side }) {
  if (!side) return null;
  if (!side.segs) return side.text || '​';
  return side.segs.map((s, i) => (s.ch ? <mark key={i} className="cmp-word">{s.t}</mark> : <span key={i}>{s.t}</span>));
}

function TextDiff({ rows, mode, fold, eolNote }) {
  const t = useT();
  const shown = useMemo(() => (fold ? foldRows(rows) : rows), [rows, fold]);
  const unchanged = (n) => t('{n, plural, one {# unchanged line} other {# unchanged lines}}', { n });
  if (!rows.some((r) => r.type !== 'same')) {
    const only = eolNote && (eolNote.startsWith('The newer')
      ? t('The only difference is the line ending: the newer side has no newline at end of file.')
      : t('The only difference is the line ending: the older side has no newline at end of file.'));
    return <div className="cmp-same">{only || t('These versions have identical contents.')}</div>;
  }
  if (mode === 'inline') {
    return (
      <div className="cmp-table inline" role="table" aria-label={t('Changes')}>
        {shown.map((r, i) => {
          if (r.type === 'fold') return <div key={i} className="cmp-fold"><ChevronsUpDown size={13} /> {unchanged(r.count)}</div>;
          const parts = r.type === 'mod' ? [['del', r.left], ['add', r.right]] : r.type === 'same' ? [['same', r.right]] : [[r.type, r.left || r.right]];
          return parts.map(([ty, side], j) => (
            <div key={`${i}-${j}`} className={`cmp-row ${ty}`} role="row">
              <span className="cmp-no">{ty !== 'add' ? (r.left?.no ?? '') : ''}</span>
              <span className="cmp-no">{ty !== 'del' ? (r.right?.no ?? '') : ''}</span>
              <span className="cmp-sign">{ty === 'add' ? '+' : ty === 'del' ? '−' : ''}</span>
              <span className="cmp-text"><Segs side={side} /></span>
            </div>
          ));
        })}
      </div>
    );
  }
  return (
    <div className="cmp-table split" role="table" aria-label={t('Changes side by side')}>
      {shown.map((r, i) => (r.type === 'fold'
        ? <div key={i} className="cmp-fold"><ChevronsUpDown size={13} /> {unchanged(r.count)}</div>
        : (
          <div key={i} className={`cmp-row ${r.type}`} role="row">
            <span className="cmp-no">{r.left?.no ?? ''}</span>
            <span className={`cmp-text left ${r.left ? '' : 'empty'}`}><Segs side={r.left} /></span>
            <span className="cmp-no">{r.right?.no ?? ''}</span>
            <span className={`cmp-text right ${r.right ? '' : 'empty'}`}><Segs side={r.right} /></span>
          </div>
        )))}
    </div>
  );
}

const colName = (i) => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

function SheetDiff({ diff }) {
  const t = useT();
  return (
    <div className="cmp-sheet-wrap">
      <table className="sheet cmp-sheet">
        <thead><tr><th className="corner" />{Array.from({ length: diff.cols }).map((_, c) => <th key={c}>{colName(c)}</th>)}</tr></thead>
        <tbody>
          {diff.cells.map((row, r) => (
            <tr key={r}>
              <th>{r + 1}</th>
              {row.map((cell, c) => (
                <td key={c} className={`cmp-cell ${cell.type}`} title={cell.type === 'same' ? undefined : t('Was: {old}\nNow: {value}', { old: cell.old || t('(empty)'), value: cell.value || t('(empty)') })}>
                  {cell.type === 'mod' ? <><del>{cell.old}</del> <ins>{cell.value}</ins></> : cell.type === 'del' ? <del>{cell.old}</del> : cell.value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ImageDiff({ a, b, labels }) {
  const t = useT();
  const [mode, setMode] = useState('side');
  const [pos, setPos] = useState(50);
  const canvasRef = useRef(null);
  const [diffInfo, setDiffInfo] = useState(null);
  useEffect(() => {
    if (mode !== 'diff') return undefined;
    let alive = true;
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
    Promise.all([load(a.url), load(b.url)]).then(([ia, ib]) => {
      if (!alive) return;
      const w = Math.min(1600, ib.naturalWidth || 800); const h = Math.round(w * ((ib.naturalHeight || 500) / (ib.naturalWidth || 800)));
      const c = canvasRef.current; c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      const read = (img) => { ctx.clearRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h); return ctx.getImageData(0, 0, w, h); };
      const da = read(ia).data; const base = read(ib); const db = base.data;
      let changed = 0;
      for (let p = 0; p < db.length; p += 4) {
        const d = Math.abs(da[p] - db[p]) + Math.abs(da[p + 1] - db[p + 1]) + Math.abs(da[p + 2] - db[p + 2]);
        const g = (db[p] + db[p + 1] + db[p + 2]) / 3;
        if (d > 40) { changed++; db[p] = 239; db[p + 1] = 68; db[p + 2] = 68; db[p + 3] = 255; }
        else { db[p] = db[p + 1] = db[p + 2] = 200 + g * 0.2; }
      }
      ctx.putImageData(base, 0, 0);
      setDiffInfo(tr('{pct}% of pixels differ', { pct: ((changed / (w * h)) * 100).toFixed(1) }));
    }).catch(() => alive && setDiffInfo(tr('Could not compare these images pixel by pixel.')));
    return () => { alive = false; };
  }, [mode, a.url, b.url]);
  return (
    <div className="cmp-image">
      <div className="seg" role="tablist" aria-label={t('Image comparison')}>
        {[['side', 'Side by side'], ['swipe', 'Swipe'], ['diff', 'Difference']].map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>{t(l)}</button>)}
      </div>
      {mode === 'side' && (
        <div className="cmp-img-side">
          <figure><img src={a.url} alt={labels[0]} /><figcaption>{labels[0]}</figcaption></figure>
          <figure><img src={b.url} alt={labels[1]} /><figcaption>{labels[1]}</figcaption></figure>
        </div>
      )}
      {mode === 'swipe' && (
        <div className="cmp-swipe">
          <div className="cmp-swipe-box">
            <img src={b.url} alt={labels[1]} />
            <div className="cmp-swipe-top" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}><img src={a.url} alt={labels[0]} /></div>
            <div className="cmp-swipe-line" style={{ left: `${pos}%` }} />
          </div>
          <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label={t('Swipe position')} />
          <div className="muted small cmp-swipe-labels"><span>← {labels[0]}</span><span>{labels[1]} →</span></div>
        </div>
      )}
      {mode === 'diff' && (
        <div className="cmp-diffimg">
          <canvas ref={canvasRef} />
          <div className="muted small">{t('{info} · changed areas are shown in red', { info: diffInfo || t('Comparing…') })}</div>
        </div>
      )}
    </div>
  );
}

export default function CompareDialog({ itemId, left, right, onClose }) {
  const { state, api } = useDrive();
  const t = useT();
  const item = state.items[itemId];
  const versions = item?.versions || [];
  const options = item ? [{ id: 'current', label: t('Current version (v{n})', { n: versionNo(item) }) }, ...versions.map((v) => ({ id: v.id, label: t('Version {n} · {date}', { n: v.no, date: formatDateTime(v.at) }) }))] : [];
  // Sides are always ordered by version number: older on the left (red), newer on the right (green).
  const rank = (ref) => (ref === 'current' ? Infinity : (versions.find((v) => v.id === ref)?.no ?? 0));
  const ordered = (x, y) => (rank(x) <= rank(y) ? [x, y] : [y, x]);
  const [pair, setPair] = useState(() => ordered(left || versions[0]?.id || 'current', right || 'current'));
  const [a, b] = pair;
  const setA = (v) => setPair(ordered(v, b));
  const setB = (v) => setPair(ordered(a, v));
  const [mode, setMode] = useState(() => (window.innerWidth < 900 ? 'inline' : 'split'));
  const [fold, setFold] = useState(true);
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!item) return undefined;
    let alive = true;
    setData(null);
    if (!sideItem(item, a) || !sideItem(item, b)) { setData({ error: tr('That version no longer exists.') }); return undefined; }
    // Versions kept on the server bring their contents first (see withVersionContent).
    const side = async (ref) => (ref === 'current' ? sideItem(await withContent(item), ref) : sideItem(item, ref, await withVersionContent(item.id, (item.versions || []).find((x) => x.id === ref))));
    Promise.all([side(a), side(b)])
      .then(([sa, sb]) => Promise.all([loadComparable(sa.item), loadComparable(sb.item)]).then(([x, y]) => ({ x, y, sa, sb })))
      .then((d) => alive && setData(d))
      .catch(() => alive && setData({ error: tr('Could not read one of these versions.') }));
    return () => { alive = false; };
  }, [item?.id, item?.version, a, b]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (item) api.logEvent('Versions compared', item.name, `${sideItem(item, a)?.label} ↔ ${sideItem(item, b)?.label}`, { itemId: item.id }); }, [a, b]); // eslint-disable-line react-hooks/exhaustive-deps

  const textDiff = useMemo(() => (data?.x?.kind === 'text' && data?.y?.kind === 'text' ? diffLines(data.x.text, data.y.text) : null), [data]);
  const sheetDiff = useMemo(() => (data?.x?.kind === 'sheet' && data?.y?.kind === 'sheet' ? diffSheets(data.x.rows, data.y.rows) : null), [data]);
  if (!item) return null;
  const stats = textDiff?.stats || sheetDiff?.stats;
  const nameOf = (id) => (id === state.meId ? t('You') : state.users.find((u) => u.id === id)?.name || t('Someone'));

  return (
    <Modal title={t('Compare versions')} subtitle={item.name} onClose={onClose} width={1240} className="compare-modal" icon={<GitCompare size={18} />}>
      <div className="cmp-bar">
        <label className="cmp-pick"><span className="cmp-tag del">{t('Older')}</span>
          <select className="select select-sm" value={a} onChange={(e) => setA(e.target.value)} aria-label={t('Older version')}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        </label>
        <label className="cmp-pick"><span className="cmp-tag add">{t('Newer')}</span>
          <select className="select select-sm" value={b} onChange={(e) => setB(e.target.value)} aria-label={t('Newer version')}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        </label>
        <span className="grow" />
        {stats && (
          <span className="cmp-stats" aria-live="polite">
            <span className="cmp-stat add">{t('+{n} added', { n: stats.added })}</span><span className="cmp-stat del">{t('−{n} removed', { n: stats.removed })}</span><span className="cmp-stat mod">{t('~{n} changed', { n: stats.changed })}</span>
          </span>
        )}
        {textDiff && (
          <>
            <div className="seg" role="tablist" aria-label={t('Layout')}>
              <button role="tab" aria-selected={mode === 'split'} className={mode === 'split' ? 'active' : ''} onClick={() => setMode('split')}>{t('Side by side')}</button>
              <button role="tab" aria-selected={mode === 'inline'} className={mode === 'inline' ? 'active' : ''} onClick={() => setMode('inline')}>{t('Inline')}</button>
            </div>
            <label className="check-row"><input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} /> {t('Only changes')}</label>
          </>
        )}
      </div>
      {data?.sa && (
        <div className="cmp-heads">
          <div><strong>{data.sa.label}</strong> <span className="muted small">· {nameOf(data.sa.by)} · {formatDateTime(data.sa.at)}</span></div>
          <div><strong>{data.sb.label}</strong> <span className="muted small">· {nameOf(data.sb.by)} · {formatDateTime(data.sb.at)}</span></div>
        </div>
      )}
      <div className="cmp-body">
        {a === b && <div className="cmp-same">{t('Pick two different versions to compare.')}</div>}
        {a !== b && !data && <div className="cmp-same muted">{t('Reading both versions…')}</div>}
        {a !== b && data?.error && <div className="banner warning">{data.error}</div>}
        {a !== b && textDiff && <><TextDiff rows={textDiff.rows} mode={mode} fold={fold} eolNote={textDiff.eolNote} />{textDiff.eolNote && textDiff.rows.some((r) => r.type !== 'same') && <div className="muted small cmp-note">{t(textDiff.eolNote)}</div>}{(data.x.note || data.y.note) && <div className="muted small cmp-note">{data.x.note || data.y.note}</div>}</>}
        {a !== b && sheetDiff && <SheetDiff diff={sheetDiff} />}
        {a !== b && data?.x?.kind === 'image' && data?.y?.kind === 'image' && <ImageDiff a={data.x} b={data.y} labels={[data.sa.label, data.sb.label]} />}
        {a !== b && data?.x && !textDiff && !sheetDiff && !(data.x.kind === 'image' && data.y.kind === 'image') && (
          <div className="cmp-same">{t("These versions can't be compared in the browser (for example, legacy Office formats or video). Download both versions from Version history to compare them in a desktop app.")}</div>
        )}
      </div>
    </Modal>
  );
}

/** Whether a file type has a meaningful comparison view. */
export const comparable = (item) => ['text', 'document', 'pdf', 'spreadsheet', 'presentation', 'image'].includes(getFileType(item?.ext).category);
