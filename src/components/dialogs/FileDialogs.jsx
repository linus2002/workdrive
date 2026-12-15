import { useId, useMemo, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { FolderPlus, PenLine, FolderInput, Copy, AlertTriangle, Search, FileText, Sheet, Presentation, LayoutTemplate, Users, Home, Folder, Check, CornerUpRight } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { writableFolders, descendantIds, folderRoute, spaceRoute, uniqueName, lockedByOther } from '../../store/selectors';
import { splitName } from '../../utils/format';
import { Modal, FolderGlyph, RadioGroup } from '../common';
import { TEMPLATES } from '../../data/defaults';
import { localizeTemplate } from '../../data/builtinText';
import { destinationGone } from '../../store/UploadContext';
import { TemplatePreview } from '../../views/TemplatePreview';
import { t, useT } from '../../i18n';
import { announceWhenSaved } from '../../utils/saveNotice';

const INVALID = /[\\/:*?"<>|]/;

export function validateName(name) {
  const v = name.trim();
  if (!v) return t('Name cannot be empty');
  if (INVALID.test(v)) return t('Name cannot contain \\ / : * ? " < > |');
  if (v.length > 120) return t('Name is too long (max 120 characters)');
  return null;
}

/**
 * Generic confirmation. With `danger`, the Cancel button gets focus so Enter can't destroy anything by accident.
 * `confirmText`: the user must type this exact text (e.g. a team name) before the confirm button enables.
 */
export function ConfirmDialog({ title, message, confirmLabel, cancelLabel, danger, confirmText, confirmPrompt, onConfirm, onCancel, onClose }) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const needsText = typeof confirmText === 'string' && confirmText.length > 0;
  const ok = !needsText || typed.trim() === confirmText.trim();
  const go = () => { if (!ok) return; onConfirm?.(); onClose(); };
  return (
    <Modal title={title} onClose={onClose} width={420} icon={danger ? <AlertTriangle size={20} className="text-danger" /> : null}
      footer={<>
        <button className="btn btn-secondary" data-autofocus={danger && !needsText ? true : undefined} onClick={() => { onCancel?.(); onClose(); }}>{cancelLabel || t('Cancel')}</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} data-autofocus={!danger && !needsText ? true : undefined} disabled={!ok} onClick={go}>{confirmLabel || t('Confirm')}</button>
      </>}>
      {typeof message === 'string' ? <p className="dialog-text">{message}</p> : <div className="dialog-text">{message}</div>}
      {needsText && (
        <form className="form type-confirm" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <label className="field">
            <span className="field-label">{confirmPrompt || (() => { const [a, b = ''] = t('Type {text} to confirm', { text: '\u0000' }).split('\u0000'); return <>{a}<strong>{confirmText}</strong>{b}</>; })()}</span>
            <input className="input" data-autofocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} aria-label={t('Type {text} to confirm', { text: confirmText })} />
          </label>
        </form>
      )}
    </Modal>
  );
}

/** Folder <select> listing writable destinations. value = `${space}|${id||''}` */
// The folder list names the root "My Folders" in English (it is also the stored path); show it translated.
const optName = (o) => (o.root && o.space === 'my' ? t(o.name) : o.name);
const optPath = (o) => (o.shared ? o.path.replace(/^Shared with me/, t('Shared with Me')) : o.space === 'my' ? o.path.replace(/^My Folders/, t('My Folders')) : o.path);

/**
 * A select-only combobox (listbox pattern): focus stays on the button, the highlighted option is announced
 * through aria-activedescendant. `label` names it (the chosen folder is its value).
 */
export function FolderSelect({ value, onChange, id, label }) {
  const { state } = useDrive();
  const options = useMemo(() => writableFolders(state), [state.items, state.teams, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const listRef = useRef(null);
  const keyOf = (o) => `${o.space}|${o.id || ''}`;
  const current = options.find((o) => keyOf(o) === value) || options[0];
  const uid = useId();
  const listId = `${uid}-list`;
  const optId = (i) => `${uid}-opt-${i}`;
  // A folder that isn't listed (deleted, trashed, or no longer writable) can't be the destination: the value
  // becomes the first option, which is what the button shows, so the dialog never uses a folder you can't see.
  const listed = options.some((o) => keyOf(o) === value);
  useEffect(() => { if (!listed && options.length) onChange(keyOf(options[0])); }, [listed, options]); // eslint-disable-line react-hooks/exhaustive-deps
  const iconFor = (o, size = 16) => {
    const Icon = o.root ? (o.team ? Users : Home) : Folder;
    return <Icon size={size} strokeWidth={1.8} className="fsel-icon" />;
  };

  const show = () => {
    const r = btnRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const maxH = Math.min(280, Math.max(below, r.top - 12));
    setPos({ left: r.left, width: r.width, maxH, ...(below >= 160 || below >= r.top ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }) });
    setActive(Math.max(0, options.findIndex((o) => keyOf(o) === value)));
    setOpen(true);
  };
  const pick = (o) => { onChange(keyOf(o)); setOpen(false); btnRef.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!listRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) setOpen(false); };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onResize);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('resize', onResize); };
  }, [open]);
  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKey = (e) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(options[active]); }
    else if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); }
  };

  return (
    <>
      <button
        ref={btnRef} id={id} type="button" className="select full fsel-btn" role="combobox" aria-label={label}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options[active] ? optId(active) : undefined} data-popup-open={open || undefined}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}
      >
        {current && iconFor(current)}
        <span className="truncate">{current && optName(current)}</span>
      </button>
      {open && pos && createPortal(
        <ul ref={listRef} id={listId} className="fsel-list" role="listbox" aria-label={label}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}>
          {options.map((o, i) => (
            <li key={keyOf(o)} id={optId(i)} data-idx={i} role="option" aria-selected={keyOf(o) === value}
              className={`fsel-opt ${i === active ? 'active' : ''} ${keyOf(o) === value ? 'selected' : ''} ${o.root ? 'root' : ''}`}
              style={{ paddingLeft: 10 + o.depth * 16 }}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
              {iconFor(o)}
              <span className="truncate grow">{optName(o)}</span>
              {keyOf(o) === value && <Check size={15} className="fsel-check" />}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </>
  );
}
const parseDest = (v) => { const [space, id] = v.split('|'); return { space, parentId: id || null }; };

export function CreateFolderDialog({ parentId, space = 'my', onClose }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const { toast } = ui;
  const navigate = useNavigate();
  const t = useT();
  const [name, setName] = useState(() => t('Untitled folder'));
  const [dest, setDest] = useState(`${space}|${parentId || ''}`);
  const [touched, setTouched] = useState(false);
  const [openAfter, setOpenAfter] = useState(false);
  const err = validateName(name);
  const inputRef = useRef(null);
  useEffect(() => { setTimeout(() => inputRef.current?.select(), 40); }, []);
  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (err) return;
    const d = parseDest(dest);
    if (destinationGone(state, d.parentId)) { toast(t('That folder was deleted or moved to Trash. Choose another folder.'), { type: 'error' }); return; }
    const finalName = uniqueName(state, name.trim(), d.parentId || null, d.space);
    const id = api.createFolder(name.trim(), d.parentId, d.space);
    // "Created" only once the server has it; meanwhile (a failing or unreachable server: it is retried) "Saving…".
    announceWhenSaved(ui, api.whenItemSaved(id), {
      saving: t('Saving folder "{name}"… It will be retried until the server confirms it.', { name: finalName }),
      done: finalName === name.trim() ? t('Folder "{name}" created', { name: finalName }) : t('Folder "{name}" created: a folder named "{original}" already exists here', { name: finalName, original: name.trim() }),
    });
    onClose();
    if (openAfter) navigate(folderRoute({ id, space: d.space }));
    else if (d.parentId !== (parentId || null) || d.space !== space) navigate(d.parentId ? folderRoute({ id: d.parentId, space: d.space }) : spaceRoute(d.space));
  };
  return (
    <Modal title={t('New folder')} onClose={onClose} width={460} icon={<FolderPlus size={20} />}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" form="create-folder" type="submit" disabled={touched && !!err}>{t('Create')}</button>
      </>}>
      <form id="create-folder" onSubmit={submit} className="form">
        <label className="field">
          <span className="field-label">{t('Folder name')}</span>
          <input ref={inputRef} className={`input ${touched && err ? 'invalid' : ''}`} value={name} onChange={(e) => { setName(e.target.value); setTouched(true); }} maxLength={130} aria-invalid={touched && !!err} />
          {touched && err && <span className="field-error">{err}</span>}
          {!err && (() => { const d = parseDest(dest); const u = uniqueName(state, name.trim(), d.parentId || null, d.space); return u !== name.trim() ? <span className="field-warn">{t('A folder with this name already exists there. It will be created as "{name}".', { name: u })}</span> : null; })()}
        </label>
        <label className="field">
          <span className="field-label">{t('Location')}</span>
          <FolderSelect value={dest} onChange={setDest} label={t('Location')} />
        </label>
        <label className="check-row">
          <input type="checkbox" className="cb" checked={openAfter} onChange={(e) => setOpenAfter(e.target.checked)} /> {t('Open folder after creating')}
        </label>
      </form>
    </Modal>
  );
}

/**
 * What stops (or should give pause to) renaming `item` to `name`: `error` (bad name, or another item here already
 * has it: renaming never quietly picks "name (1)", which could also change the extension) and `extChanged`.
 */
export function renameCheck(state, item, name) {
  const v = name.trim();
  let error = validateName(name);
  if (!error && v !== item.name && uniqueName(state, v, item.parentId, item.space, item.id) !== v) {
    const lower = v.toLowerCase();
    const other = Object.values(state.items).find((o) => o.id !== item.id && !o.trashed && o.parentId === (item.parentId || null)
      && (item.parentId || o.space === item.space) && o.name.toLowerCase() === lower);
    error = other?.type === 'folder' ? t('A folder named "{name}" already exists here', { name: other.name })
      : t('A file named "{name}" already exists here', { name: other?.name || v });
  }
  const [, oldExt] = splitName(item.name);
  const [, newExt] = splitName(v);
  return { error, extChanged: item.type === 'file' && oldExt.toLowerCase() !== newExt.toLowerCase() };
}

export function RenameDialog({ id, onClose }) {
  const { api, state } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const item = state.items[id];
  const [name, setName] = useState(item?.name || '');
  const [extConfirmed, setExtConfirmed] = useState(false); // a changed extension needs a second click
  const ref = useRef(null);
  useEffect(() => {
    setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const [base, ext] = splitName(item.name);
      el.setSelectionRange(0, item.type === 'file' && ext ? base.length : item.name.length);
    }, 40);
  }, []); // eslint-disable-line
  if (!item) return null;
  const { error: err, extChanged } = renameCheck(state, item, name);
  const askExt = extChanged && !extConfirmed;
  const submit = (e) => {
    e.preventDefault();
    if (err) return;
    if (name.trim() !== item.name) {
      if (askExt) { setExtConfirmed(true); return; } // the warning is showing: the next click renames
      if (lockedByOther(state, item)) { toast(t('This item is locked by someone else and can’t be renamed'), { type: 'error' }); return; }
      api.renameItem(id, name.trim());
      toast(t('Renamed to "{name}"', { name: name.trim() }), { type: 'success' });
    }
    onClose();
  };
  return (
    <Modal title={item.type === 'folder' ? t('Rename folder') : t('Rename file')} onClose={onClose} width={440} icon={<PenLine size={20} />}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" type="submit" form="rename-form" disabled={!!err}>{extConfirmed && extChanged ? t('Change extension') : t('Rename')}</button>
      </>}>
      <form id="rename-form" onSubmit={submit} className="form">
        <label className="field">
          <span className="field-label">{t('Name')}</span>
          <input ref={ref} className={`input ${err ? 'invalid' : ''}`} value={name} onChange={(e) => { setName(e.target.value); setExtConfirmed(false); }} aria-invalid={!!err} />
          {err && <span className="field-error" role="alert">{err}</span>}
          {!err && extChanged && (
            <span className="field-warn" role={extConfirmed ? 'alert' : undefined}>
              {t('Changing the file extension changes how WorkDrive opens this file, and may make it unusable.')}
              {extConfirmed && ` ${t('Click “Change extension” to rename it anyway.')}`}
            </span>
          )}
        </label>
      </form>
    </Modal>
  );
}

/** What a move renamed because the destination had the name already: "renamed to “Report (1).pdf”" (null: nothing). */
export function movedRenameNote(t, renamed = []) {
  if (!renamed.length) return null;
  return renamed.length === 1 ? t('“{from}” was renamed to “{to}” (the name was taken)', { from: renamed[0].from, to: renamed[0].to })
    : t('{n, plural, one {# item was renamed (the name was taken)} other {# items were renamed (the names were taken)}}', { n: renamed.length });
}

export function MoveCopyDialog({ ids, mode = 'move', onClose }) {
  const { api, state } = useDrive();
  const { toast, dismissToast } = useUI();
  const navigate = useNavigate();
  const t = useT();
  const [m, setM] = useState(mode);
  const [filter, setFilter] = useState('');
  const [newName, setNewName] = useState(null); // null = not creating; string = inline name field shown
  const items = ids.map((id) => state.items[id]).filter(Boolean);
  const blocked = useMemo(() => {
    const s = new Set();
    for (const it of items) if (it.type === 'folder') { s.add(it.id); descendantIds(state.items, it.id).forEach((d) => s.add(d)); }
    return s;
  }, [items, state.items]);
  const options = useMemo(() => writableFolders(state), [state.items, state.teams, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = items[0];
  const [dest, setDest] = useState(first ? `${first.space === 'user' ? 'my' : first.space}|${first.parentId || ''}` : 'my|');
  const shown = filter ? options.filter((o) => o.name.toLowerCase().includes(filter.toLowerCase())) : options;
  const d = parseDest(dest);
  const sameAsCurrent = m === 'move' && items.every((i) => (i.parentId || null) === d.parentId && i.space === d.space);
  const label = items.length === 1 ? `"${items[0].name}"` : t('{n} items', { n: items.length });
  const destOpt = options.find((o) => `${o.space}|${o.id || ''}` === dest);
  const destName = destOpt && optName(destOpt); // "My Folders" shown translated, as in the picker
  const intoItself = blocked.has(d.parentId);
  // Roving focus: one row is tabbable (the selected one, else the first enabled), arrows move between rows.
  const enabledKeys = shown.filter((o) => !blocked.has(o.id)).map((o) => `${o.space}|${o.id || ''}`);
  const rovingKey = enabledKeys.includes(dest) ? dest : enabledKeys[0];
  const onPickerKey = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !enabledKeys.length) return;
    e.preventDefault();
    const cur = enabledKeys.indexOf(e.target?.dataset?.key ?? rovingKey);
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? enabledKeys.length - 1
      : e.key === 'ArrowDown' ? Math.min(enabledKeys.length - 1, cur + 1) : Math.max(0, cur - 1);
    const key = enabledKeys[i];
    setDest(key);
    e.currentTarget.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
  };

  const submit = () => {
    if (m === 'move') {
      const origin = ids.map((id) => ({ id, parentId: state.items[id]?.parentId || null, space: state.items[id]?.space, name: state.items[id]?.name }));
      const res = api.moveItems(ids, d.parentId, d.space);
      if (res.quota) { toast(t('Nothing was moved: {reason}', { reason: res.quota }), { type: 'error' }); return; }
      const why = [res.locked && t('{n} locked', { n: res.locked }), res.denied && t('{n} view-only', { n: res.denied }), res.held && t('{n} on legal hold', { n: res.held }), res.lostAccess && t("{n} you'd lose access to (it isn't yours)", { n: res.lostAccess })].filter(Boolean).join(', ');
      const what = res.moved === ids.length ? label : t('{n} of {total} items', { n: res.moved, total: ids.length });
      const renamed = movedRenameNote(t, res.renamed);
      toast((res.moved ? (why ? t('Moved {what} to "{dest}" · skipped {why}', { what, dest: destName, why }) : t('Moved {what} to "{dest}"', { what, dest: destName })) : (why ? t('Nothing was moved: {reason}', { reason: why }) : t('Nothing was moved'))) + (res.moved && renamed ? ` · ${renamed}` : ''), {
        type: res.moved ? 'success' : 'warning',
        duration: renamed ? 8000 : undefined,
        action: res.moved ? { label: t('Undo'), onClick: () => {
          // Back where they were, with the names they had (unless something else took a name meanwhile).
          const names = Object.fromEntries(origin.map((o) => [o.id, o.name]));
          const groups = new Map();
          origin.forEach((o) => { const k = `${o.space}|${o.parentId || ''}`; if (!groups.has(k)) groups.set(k, { ...o, ids: [] }); groups.get(k).ids.push(o.id); });
          groups.forEach((g) => api.moveItems(g.ids, g.parentId, g.space, { names }));
        } } : null,
      });
    } else if (m === 'shortcut') {
      const created = api.createShortcuts(ids, d.parentId, d.space);
      toast(t('{n, plural, one {Added # shortcut to "{dest}"} other {Added # shortcuts to "{dest}"}}', { n: created.length, dest: destName }), { type: 'success', action: { label: t('Open'), onClick: () => navigate(d.parentId ? folderRoute({ id: d.parentId, space: d.space }) : spaceRoute(d.space)) } });
    } else {
      const res = api.copyItems(ids, d.parentId, d.space);
      // Large files' contents are loaded before the copy is made: show progress, and the result once it's known.
      const progress = typeof res?.then === 'function' ? toast(t('Copying {what}…', { what: label }), { type: 'info', duration: 120000 }) : null;
      const report = (n) => {
        const ok = !!n;
        const msg = !ok ? t(api.copyItems.lastError || 'Nothing was copied')
          : n < ids.length ? t('Copied {what} to "{dest}" · the rest can’t be copied', { what: t('{n} of {total} items', { n, total: ids.length }), dest: destName })
            : t('Copied {what} to "{dest}"', { what: label, dest: destName });
        if (progress) dismissToast(progress);
        toast(msg, ok ? { type: 'success', action: { label: t('Open'), onClick: () => navigate(d.parentId ? folderRoute({ id: d.parentId, space: d.space }) : spaceRoute(d.space)) } } : { type: 'error' });
      };
      if (progress) res.then(report); else report(res);
    }
    onClose();
  };
  const TITLE = { move: 'Move {what}', copy: 'Copy {what}', shortcut: 'Add shortcut to {what}' };
  const allShortcuts = items.every((i) => i.type === 'shortcut');

  return (
    <Modal title={t(TITLE[m], { what: label })} onClose={onClose} width={520} icon={m === 'move' ? <FolderInput size={20} /> : m === 'shortcut' ? <CornerUpRight size={20} /> : <Copy size={20} />}
      footer={<>
        <button className="btn btn-secondary" onClick={() => setNewName('')} disabled={newName !== null}>
          <FolderPlus size={15} /> {t('New folder')}
        </button>
        <span className="grow" />
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} disabled={sameAsCurrent || intoItself || !destName}>{m === 'move' ? t('Move here') : m === 'shortcut' ? t('Add shortcut here') : t('Copy here')}</button>
      </>}>
      <RadioGroup className="seg full" label={t('Move or copy')}>
        <button role="radio" aria-checked={m === 'move'} className={m === 'move' ? 'active' : ''} onClick={() => setM('move')}>{t('Move')}</button>
        <button role="radio" aria-checked={m === 'copy'} className={m === 'copy' ? 'active' : ''} onClick={() => setM('copy')}>{t('Copy')}</button>
        {!allShortcuts && <button role="radio" aria-checked={m === 'shortcut'} className={m === 'shortcut' ? 'active' : ''} onClick={() => setM('shortcut')}>{t('Shortcut')}</button>}
      </RadioGroup>
      {m === 'shortcut' && <div className="field-hint">{t('A shortcut points to the original: nothing is copied, and it always opens the latest version.')}</div>}
      <div className="input-icon">
        <Search size={15} />
        <input className="input" placeholder={t('Search folders')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="folder-picker" role="listbox" aria-label={t('Destination folder')} onKeyDown={onPickerKey}>
        {shown.map((o) => {
          const key = `${o.space}|${o.id || ''}`;
          const disabled = blocked.has(o.id);
          return (
            <button key={key} role="option" aria-selected={dest === key} disabled={disabled} data-key={key}
              tabIndex={key === rovingKey ? 0 : -1} title={disabled ? t('You can’t move a folder into itself') : undefined}
              className={`picker-row ${dest === key ? 'selected' : ''} ${o.root ? 'root' : ''}`} style={{ paddingLeft: 10 + (filter ? 0 : o.depth * 18) }}
              onClick={() => setDest(key)} onDoubleClick={() => { setDest(key); }}>
              {o.root ? (o.team ? <Users size={16} className="muted" /> : <FolderGlyph size={18} />) : <FolderGlyph size={18} />}
              <span className="truncate">{filter ? optPath(o) : optName(o)}</span>
            </button>
          );
        })}
        {shown.length === 0 && <div className="muted pad">{t('No folders match “{query}”.', { query: filter })}</div>}
      </div>
      {newName !== null && (
        <form className="inline-create" onSubmit={(e) => {
          e.preventDefault();
          const nm = newName.trim();
          if (validateName(nm)) return;
          const id = api.createFolder(nm, d.parentId, d.space);
          setDest(`${d.space}|${id}`);
          setNewName(null);
          setFilter('');
        }}>
          <FolderGlyph size={18} />
          <input className="input" autoFocus placeholder={t('New folder in "{dest}"', { dest: destName })} value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNewName(null); } }} aria-label={t('New folder name')} maxLength={130} />
          <button className="btn btn-primary btn-sm" type="submit" disabled={!!validateName(newName.trim())}>{t('Create')}</button>
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => setNewName(null)}>{t('Cancel')}</button>
        </form>
      )}
      {sameAsCurrent && <div className="field-hint">{t('Items are already in this folder. Choose another destination.')}</div>}
      {!sameAsCurrent && intoItself && <div className="field-hint">{t('You can’t move a folder into itself. Choose another destination.')}</div>}
    </Modal>
  );
}

const KIND = {
  docx: { title: 'New Document', created: 'Document "{name}" created', icon: FileText, ext: 'docx', base: 'Untitled document' },
  xlsx: { title: 'New Spreadsheet', created: 'Spreadsheet "{name}" created', icon: Sheet, ext: 'xlsx', base: 'Untitled spreadsheet' },
  pptx: { title: 'New Presentation', created: 'Presentation "{name}" created', icon: Presentation, ext: 'pptx', base: 'Untitled presentation' },
};

export function CreateDocDialog({ kind = 'docx', template: given, stay = false, onClose }) {
  const { api, state } = useDrive();
  const ui = useUI();
  const navigate = useNavigate();
  const t = useT();
  const k = KIND[kind] || KIND.docx;
  // The template in the app's language: its name, and the text the new file starts with.
  const template = useMemo(() => localizeTemplate(given, t), [given, t]);
  const [name, setName] = useState(() => (template ? template.name : t(k.base)));
  // Default to the current folder when you can write there, otherwise My Folders.
  const [dest, setDest] = useState(ui.cwd.writable ? `${ui.cwd.space}|${ui.cwd.parentId || ''}` : 'my|');
  const err = validateName(name);
  const submit = (e) => {
    e.preventDefault();
    if (err) return;
    const d = parseDest(dest);
    if (destinationGone(state, d.parentId)) { ui.toast(t('That folder was deleted or moved to Trash. Choose another folder.'), { type: 'error' }); return; }
    const body = template?.content ?? (kind === 'docx' ? '' : null);
    const sheet = template?.sheet || (kind === 'xlsx' ? [['', '', '', ''], ['', '', '', ''], ['', '', '', '']] : null);
    const slides = template?.slides || (kind === 'pptx' ? [{ title: '', body: '' }] : null); // empty placeholders show their prompts
    const content = body;
    const size = (content?.length || 0) + JSON.stringify(sheet || slides || '').length + 4096;
    // One audit entry: createFile logs 'File created' itself, unless this is from a template (logged here instead).
    const created = api.createFile({ name: `${name.trim()}.${k.ext}`, ext: k.ext, parentId: d.parentId, space: d.space, content, sheet, slides, size, silent: !!template });
    if (template) api.logEvent('Created from template', created.name, template.source.name, { itemId: created.id, teamId: d.space?.startsWith('t') ? d.space : undefined });
    announceWhenSaved(ui, api.whenItemSaved(created.id), { saving: t('Saving "{name}"… It will be retried until the server confirms it.', { name: created.name }), done: t(k.created, { name: created.name }) });
    // Also close the template picker underneath, if this was opened from it.
    ui.closeAllDialogs();
    api.markOpened(created.id);
    // From an app's home page: open the editor on top of that page; closing it comes back there.
    if (stay) { setTimeout(() => ui.openPreview(created.id, [created.id], { edit: true }), 0); return; }
    // Go to the folder it was saved in (highlighted there), with the new file open on top.
    const folderPath = d.parentId ? folderRoute({ id: d.parentId, space: d.space }) : spaceRoute(d.space);
    setTimeout(() => navigate(`${folderPath}?highlight=${created.id}&preview=${created.id}`), 30);
  };
  return (
    <Modal title={template ? t('New from “{name}”', { name: template.name }) : t(k.title)} onClose={onClose} width={460} icon={<k.icon size={20} />}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" type="submit" form="create-doc" disabled={!!err}>{t('Create & open')}</button>
      </>}>
      <form id="create-doc" className="form" onSubmit={submit}>
        {template && <div className="tpl-mini"><TemplatePreview t={template} /></div>}
        <label className="field">
          <span className="field-label">{t('Name')}</span>
          <div className="input-suffix">
            <input className={`input ${err ? 'invalid' : ''}`} value={name} onChange={(e) => setName(e.target.value)} />
            <span>.{k.ext}</span>
          </div>
          {err && <span className="field-error">{err}</span>}
        </label>
        <label className="field">
          <span className="field-label">{t('Save in')}</span>
          <FolderSelect value={dest} onChange={setDest} label={t('Save in')} />
        </label>
      </form>
    </Modal>
  );
}

export function TemplatePickerDialog({ onClose }) {
  const { pushDialog } = useUI();
  const t = useT();
  return (
    <Modal title={t('Create from template')} onClose={onClose} width={760} icon={<LayoutTemplate size={20} />}>
      <div className="tpl-grid compact">
        {TEMPLATES.map((tpl) => (
          <button key={tpl.id} className="tpl-card" onClick={() => pushDialog('createDoc', { kind: tpl.ext, template: tpl })}>
            <TemplatePreview t={tpl} />
            <div className="tpl-info"><div className="min0"><div className="tpl-name">{t(tpl.name)}</div><div className="tpl-desc">{t(tpl.category)}</div></div></div>
          </button>
        ))}
      </div>
    </Modal>
  );
}
