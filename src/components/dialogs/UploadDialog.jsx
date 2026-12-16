import { memo, useMemo, useRef, useState } from 'react';
import { UploadCloud, FileUp, FolderUp, X, ChevronDown, ChevronUp, CheckCircle2, AlertCircle, RotateCw, Ban, Loader2, Copy } from 'lucide-react';
import { useUI } from '../../store/UIContext';
import { useDrive } from '../../store/DriveStore';
import { useUploads, useUploadActions, maxFileSize } from '../../store/UploadContext';
import { formatSize, formatDate, splitName } from '../../utils/format';
import { readDrop } from '../../utils/dropFiles';
import { Modal, FileGlyph, ProgressBar } from '../common';
import { FolderSelect } from './FileDialogs';
import { useT } from '../../i18n';

const pathOf = (f) => f.webkitRelativePath || f.relativePath || '';
const pickedKey = (f) => `${f.name}\u0000${f.size}\u0000${pathOf(f)}`;

/**
 * The files already picked plus `list`, without the ones picked twice (same name, size and path). Keyed lookups,
 * so adding a folder of thousands of files (or the same folder again) takes one pass, not one scan per file.
 */
export function mergePicked(current, list) {
  const seen = new Set(current.map(pickedKey));
  const out = current.slice();
  for (const f of list) {
    const k = pickedKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out.length === current.length ? current : out;
}

export function UploadDialog({ onClose, initialFiles = [] }) {
  const ui = useUI();
  const t = useT();
  const uploads = useUploadActions();
  const [files, setFiles] = useState(initialFiles);
  const [emptyDirs, setEmptyDirs] = useState(initialFiles.emptyDirs || []);
  const [over, setOver] = useState(false);
  const [dest, setDest] = useState(ui.cwd.writable ? `${ui.cwd.space}|${ui.cwd.parentId || ''}` : 'my|');
  const fileRef = useRef(null);
  const folderRef = useRef(null);

  const [limit, setLimit] = useState(UPLOAD_LIST_STEP); // rows of the picked list drawn (a folder can hold thousands)
  const add = (list) => {
    setFiles((f) => mergePicked(f, list));
    if (list.emptyDirs?.length) setEmptyDirs((d) => [...new Set([...d, ...list.emptyDirs])]);
  };
  const { total, tooBig } = useMemo(() => {
    const max = maxFileSize();
    let sum = 0; let big = 0;
    for (const f of files) { sum += f.size; if (f.size > max) big++; }
    return { total: sum, tooBig: big };
  }, [files]);

  const start = () => {
    const [space, id] = dest.split('|');
    onClose(); // close first: the duplicate dialog (if needed) replaces this one
    uploads.upload(Object.assign([...files], { emptyDirs }), id || null, space);
  };

  return (
    <Modal title={t('Upload files')} onClose={onClose} width={560} icon={<UploadCloud size={20} />}
      footer={<>
        <span className="muted small grow">{files.length ? [t('{n, plural, one {# file} other {# files}}', { n: files.length }), formatSize(total), emptyDirs.length && t('{n, plural, one {# empty folder} other {# empty folders}}', { n: emptyDirs.length })].filter(Boolean).join(' · ') : t('Max {size} per file', { size: formatSize(maxFileSize()) })}</span>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" disabled={(!files.length || tooBig === files.length) && !emptyDirs.length} onClick={start}>{files.length - tooBig ? t('Upload {n}', { n: files.length - tooBig }) : t('Upload')}</button>
      </>}>
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); readDrop(e.dataTransfer).then(add); }}
      >
        <UploadCloud size={36} strokeWidth={1.4} className="dz-icon" />
        <div className="dz-title">{t('Drag and drop files here')}</div>
        <div className="muted small">{t('or')}</div>
        <div className="btn-row center">
          <button className="btn btn-secondary" onClick={() => fileRef.current?.click()}><FileUp size={15} /> {t('Browse files')}</button>
          <button className="btn btn-secondary" onClick={() => folderRef.current?.click()}><FolderUp size={15} /> {t('Browse folder')}</button>
        </div>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
        <input ref={folderRef} type="file" multiple hidden webkitdirectory="" directory="" onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
      </div>

      {files.length > 0 && (
        <ul className="pending-files">
          {files.slice(0, limit).map((f, i) => (
            <li key={i} className={f.size > maxFileSize() ? 'bad' : ''}>
              <FileGlyph ext={splitName(f.name)[1]} size={24} />
              <div className="min0 grow">
                <div className="truncate">{pathOf(f) || f.name}</div>
                <div className="muted small">{formatSize(f.size)}{f.size > maxFileSize() && ` · ${t('exceeds file size limit')}`}</div>
              </div>
              <button className="icon-btn sm" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={t('Remove {name}', { name: f.name })}><X size={15} /></button>
            </li>
          ))}
          {files.length > limit && (
            <li className="up-more">
              <span className="muted small grow">{t('…and {n} more', { n: files.length - limit })}</span>
              <button className="link-btn" onClick={() => setLimit((l) => l + UPLOAD_LIST_STEP)}>{t('Show more')}</button>
            </li>
          )}
        </ul>
      )}
      {tooBig > 0 && <div className="field-warn">{t('{n, plural, one {# file exceeds the {limit} limit and will fail.} other {# files exceed the {limit} limit and will fail.}}', { n: tooBig, limit: formatSize(maxFileSize()) })}</div>}

      <label className="field">
        <span className="field-label">{t('Upload to')}</span>
        <FolderSelect value={dest} onChange={setDest} label={t('Upload to')} />
      </label>
    </Modal>
  );
}

/** The starting choice per clashing file: Replace (old contents stay in version history) where allowed, else Keep both. */
export const defaultConflictChoices = (conflicts) => Object.fromEntries(conflicts.map((c) => [c.index, c.canReplace ? 'replace' : 'keep']));

/** Shown before uploading when some names already exist in the destination. */
export function UploadConflictDialog({ files, parentId, space, conflicts, onClose }) {
  const uploads = useUploadActions();
  const { state } = useDrive();
  const t = useT();
  // Replace is the default where it is allowed: it keeps the existing file and saves the old contents as a
  // version (see uploadVersion), so nothing is lost; "Keep both" only where replacing isn't possible.
  const [choice, setChoice] = useState(() => defaultConflictChoices(conflicts));
  const setAll = (v) => setChoice(Object.fromEntries(conflicts.map((c) => [c.index, v === 'replace' && !c.canReplace ? 'keep' : v])));
  const counts = Object.values(choice).reduce((a, v) => ({ ...a, [v]: (a[v] || 0) + 1 }), {});
  const sending = files.length - (counts.skip || 0);
  const go = () => {
    uploads.upload(files, parentId, space, {
      decisions: choice,
      replaceIds: Object.fromEntries(conflicts.map((c) => [c.index, c.existingId])),
    });
    onClose();
  };
  const OPTIONS = [['replace', 'Replace'], ['keep', 'Keep both'], ['skip', 'Skip']];
  const [limit, setLimit] = useState(UPLOAD_LIST_STEP); // re-uploading a big folder can clash thousands of times
  return (
    <Modal title={conflicts.length === 1 ? t('A file with this name already exists') : t('{n} files already exist', { n: conflicts.length })} onClose={onClose} width={620} icon={<Copy size={20} />}
      footer={<>
        <span className="muted small grow">{sending ? t('{n, plural, one {{sending} of # file will upload} other {{sending} of # files will upload}}', { n: files.length, sending }) : t('Nothing will upload')}</span>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel upload')}</button>
        <button className="btn btn-primary" onClick={go} disabled={!sending && !(files.emptyDirs || []).length}>{t('Continue')}</button>
      </>}>
      <p className="muted small conflict-help">{t('{replace} keeps the existing file (its comments, sharing and labels) and saves your upload as a new version. {keep} uploads a copy with a number added to its name.', { replace: '\u0001', keep: '\u0002' }).split(/([\u0001\u0002])/).map((p, i) => (p === '\u0001' ? <strong key={i}>{t('Replace')}</strong> : p === '\u0002' ? <strong key={i}>{t('Keep both')}</strong> : p))}</p>
      {conflicts.length > 1 && (
        <div className="conflict-all">
          <span className="small strong">{t('Apply to all:')}</span>
          {OPTIONS.map(([v, l]) => <button key={v} className="btn btn-secondary btn-sm" onClick={() => setAll(v)}>{t(l)}</button>)}
        </div>
      )}
      <ul className="conflict-list">
        {conflicts.slice(0, limit).map((c) => {
          const existing = state.items[c.existingId];
          const file = files[c.index];
          return (
            <li key={c.index}>
              <FileGlyph ext={splitName(c.name)[1]} size={26} />
              <div className="min0 grow">
                <div className="truncate strong" title={c.path}>{c.path}</div>
                <div className="muted small truncate">
                  {c.reason || t('Existing: {size} · modified {date} · New: {newSize}', { size: formatSize(existing?.size), date: formatDate(existing?.modifiedAt), newSize: formatSize(file.size) })}
                </div>
              </div>
              <div className="seg seg-sm" role="radiogroup" aria-label={t('What to do with {name}', { name: c.name })}>
                {OPTIONS.map(([v, l]) => (
                  <button key={v} role="radio" aria-checked={choice[c.index] === v} className={choice[c.index] === v ? 'active' : ''}
                    disabled={v === 'replace' && !c.canReplace} title={v === 'replace' && !c.canReplace ? c.reason : undefined}
                    onClick={() => setChoice((s) => ({ ...s, [c.index]: v }))}>{t(l)}</button>
                ))}
              </div>
            </li>
          );
        })}
        {conflicts.length > limit && (
          <li className="up-more">
            <span className="muted small grow">{t('…and {n} more', { n: conflicts.length - limit })}</span>
            <button className="link-btn" onClick={() => setLimit((l) => l + UPLOAD_LIST_STEP)}>{t('Show more')}</button>
          </li>
        )}
      </ul>
    </Modal>
  );
}

const STATUS = {
  queued: { label: 'Waiting…', icon: Loader2 },
  uploading: { label: 'Uploading', icon: Loader2 },
  // The bytes are in; waiting for the server to accept the file (see UploadContext confirmCreated).
  saving: { label: 'Saving…', icon: Loader2 },
  done: { label: 'Uploaded', icon: CheckCircle2 },
  error: { label: 'Failed', icon: AlertCircle },
  cancelled: { label: 'Cancelled', icon: Ban },
};

/** One upload in the panel. Memoised: a progress tick re-renders only the entry that changed. */
const UploadRow = memo(function UploadRow({ x, cancel, retry, openPreview }) {
  const t = useT();
  const S = STATUS[x.status];
  return (
    <li className={`up-item ${x.status}`}>
      <FileGlyph ext={splitName(x.name)[1]} size={26} />
      <div className="min0 grow">
        <button className="up-name truncate" disabled={x.status !== 'done'} onClick={() => x.itemId && openPreview(x.itemId, [x.itemId])}>{x.finalName || x.name}</button>
        {x.status === 'uploading' ? (
          <div className="up-progress"><ProgressBar value={x.progress} /><span>{x.note || `${x.progress}%`}</span></div>
        ) : (
          <div className={`up-status ${x.status}`}>{x.error || t(S.label)} · {formatSize(x.size)}</div>
        )}
      </div>
      {x.status === 'uploading' || x.status === 'queued' ? (
        <button className="icon-btn sm" onClick={() => cancel(x.id)} aria-label={t('Cancel {name}', { name: x.name })} data-tip={t('Cancel')}><X size={15} /></button>
      ) : x.status === 'cancelled' || (x.status === 'error' && x.retryable) ? (
        <button className="icon-btn sm" onClick={() => retry(x.id)} aria-label={t('Retry {name}', { name: x.name })} data-tip={t('Retry')}><RotateCw size={15} /></button>
      ) : (
        <S.icon size={17} className={x.status === 'done' ? 'text-success' : x.status === 'saving' ? 'spin text-primary' : 'text-danger'} />
      )}
    </li>
  );
});

/** Entries the panel lists at first; "Show more" adds this many again. Thousands of rows would make every tick slow. */
export const UPLOAD_LIST_STEP = 100;

/**
 * What the panel lists: the whole queue when it's short; otherwise the uploads that still need attention (sending,
 * waiting, failed, cancelled) first, then finished ones, up to `limit`. Returns { shown, hidden }.
 */
export function visibleUploads(queue, limit) {
  if (queue.length <= limit) return { shown: queue, hidden: 0 };
  const open = queue.filter((x) => x.status !== 'done');
  const shown = open.length >= limit ? open.slice(0, limit) : [...open, ...queue.filter((x) => x.status === 'done').slice(0, limit - open.length)];
  return { shown, hidden: queue.length - shown.length };
}

export function UploadPanel() {
  const u = useUploads();
  const { openPreview, openDialog } = useUI();
  const t = useT();
  const [limit, setLimit] = useState(UPLOAD_LIST_STEP);
  const queue = u.queue;
  const summary = useMemo(() => {
    const active = queue.filter((x) => x.status === 'uploading' || x.status === 'queued');
    const saving = queue.filter((x) => x.status === 'saving').length;
    const done = queue.filter((x) => x.status === 'done').length;
    const failed = queue.filter((x) => x.status === 'error').length;
    // Progress of the whole batch by size (finished files count as done), so it never goes backwards as files finish.
    const sizeOf = (x) => Math.max(1, x.file?.size ?? x.size ?? 1);
    const firstActive = queue.findIndex((x) => x.status === 'uploading' || x.status === 'queued'); // this batch, not earlier finished ones
    const counted = queue.slice(Math.max(0, firstActive)).filter((x) => x.status !== 'error' && x.status !== 'cancelled');
    const totalBytes = counted.reduce((s, x) => s + sizeOf(x), 0);
    const pct = active.length && totalBytes ? counted.reduce((s, x) => s + sizeOf(x) * (x.status === 'done' ? 100 : x.progress || 0), 0) / totalBytes : 100;
    return { active, saving, done, failed, pct };
  }, [queue]);
  const { shown, hidden } = useMemo(() => visibleUploads(queue, limit), [queue, limit]);
  if (!u.panelOpen || !queue.length) return null;
  const { active, saving, done, failed, pct } = summary;
  const title = active.length ? t('{n, plural, one {Uploading # item} other {Uploading # items}}', { n: active.length }) : saving ? t('{n, plural, one {Saving # file…} other {Saving # files…}}', { n: saving }) : failed ? t('{n, plural, one {# upload complete, {failed} failed} other {# uploads complete, {failed} failed}}', { n: done, failed }) : t('{n, plural, one {# upload complete} other {# uploads complete}}', { n: done });
  return (
    <section className="upload-panel slide-up" aria-label={t('Upload progress')}>
      <header className="up-head">
        {active.length || saving ? <Loader2 size={16} className="spin text-primary" /> : failed ? <AlertCircle size={16} className="text-danger" /> : <CheckCircle2 size={16} className="text-success" />}
        <strong className="grow">{title}</strong>
        {active.length > 0 && <button className="link-btn" onClick={() => u.cancelAll({ announce: true })}>{t('Cancel all')}</button>}
        <button className="icon-btn sm" onClick={() => u.setMinimized(!u.minimized)} aria-label={u.minimized ? t('Expand') : t('Minimize')}>{u.minimized ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
        <button className="icon-btn sm" aria-label={t('Close upload panel')} onClick={() => {
          if (!active.length) { u.closePanel(); return; }
          openDialog('confirm', {
            title: t('{n, plural, one {Cancel # upload?} other {Cancel # uploads?}}', { n: active.length }),
            message: t('Files that haven’t finished uploading will be cancelled. To keep them going, minimize the panel instead.'),
            confirmLabel: t('Cancel uploads'), cancelLabel: t('Keep uploading'), danger: true, onConfirm: () => u.closePanel({ cancel: true }),
          });
        }}><X size={16} /></button>
      </header>
      {active.length > 0 && <ProgressBar value={pct} />}
      {!u.minimized && (
        <ul className="up-list">
          {shown.map((x) => <UploadRow key={x.id} x={x} cancel={u.cancel} retry={u.retry} openPreview={openPreview} />)}
          {hidden > 0 && (
            <li className="up-item up-more">
              <span className="muted small grow">{t('…and {n} more', { n: hidden })}</span>
              <button className="link-btn" onClick={() => setLimit((l) => l + UPLOAD_LIST_STEP)}>{t('Show more')}</button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
