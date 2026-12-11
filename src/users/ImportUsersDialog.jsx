import { useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, Upload, Download, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Modal, ProgressBar } from '../components/common';
import { useDrive } from '../store/DriveStore';
import { isServerMode, serverApi } from '../data/storage';
import { parseCsv } from '../utils/csv';
import { makeXlsx, saveBlob } from '../utils/exporters';
import { useT } from '../i18n';
import { useMailOn } from '../sharing/guests';
import { IMPORT_FIELDS, detectColumns, buildRecords, updatePatch, tempPassword } from './userImport';

const MAX_ROWS = 5000;
const BATCH = 50;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const colLetter = (i) => { let s = ''; for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const TEMPLATE = ['Employee ID', 'First name', 'Middle name', 'Last name', 'Email', 'Role', 'Department', 'Job title', 'Temporary password'];

/** A spreadsheet file → rows of text cells. */
async function readGrid(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return (await import('../search/extract')).xlsxGrid(file, MAX_ROWS + 50, 120);
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const raw = await file.text();
    const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw; // drop Excel's byte-order mark
    // Tab-separated text (copied out of Excel) reads as one column per tab.
    const tabs = !text.split('\n', 1)[0].includes(',') && text.includes('\t');
    return tabs ? text.replace(/\r/g, '').split('\n').map((l) => l.split('\t')) : parseCsv(text);
  }
  if (name.endsWith('.xls')) throw new Error('old-xls');
  throw new Error('unsupported');
}

export default function ImportUsersDialog({ onClose }) {
  const { state, api } = useDrive();
  const t = useT();
  const server = isServerMode();
  const mailOn = useMailOn();
  const inputRef = useRef(null);
  const [step, setStep] = useState('pick'); // pick | review | running | done
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [grid, setGrid] = useState([]);
  const [detected, setDetected] = useState(null);
  const [defaultRole, setDefaultRole] = useState('Member');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [pwMode, setPwMode] = useState('unique');
  const [samePw, setSamePw] = useState('');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [saved, setSaved] = useState(false); // sign-in details downloaded or copied
  const [copied, setCopied] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const records = useMemo(() => (detected ? buildRecords(grid, detected, { existingUsers: state.users, defaultRole }) : []), [grid, detected, state.users, defaultRole]);
  const creates = records.filter((r) => r.action === 'create');
  const updates = records.filter((r) => r.action === 'update').map((r) => ({ rec: r, patch: updatePatch(r, state.users.find((u) => u.id === r.existingId) || {}) })).filter((u) => Object.keys(u.patch).length);
  const unchanged = records.filter((r) => r.action === 'update').length - updates.length;
  const skipped = records.filter((r) => r.action === 'skip');
  const m = detected?.mapping || {};
  const hasName = m.name >= 0 || m.firstName >= 0 || m.lastName >= 0;
  const missing = [m.email < 0 && t('Email'), !hasName && t('Full name')].filter(Boolean);
  const pwProblem = server && pwMode === 'same' && samePw.length < 8;
  const toDo = creates.length + (updateExisting ? updates.length : 0);

  const pick = async (f) => {
    if (!f) return;
    setError('');
    try {
      const g = (await readGrid(f)).map((r) => r.map((v) => String(v ?? '')));
      if (!g.some((r) => r.some((v) => v.trim()))) { setError(t('This file is empty.')); return; }
      if (g.length > MAX_ROWS + 50) { setError(t('This file has more than {n} rows. Split it into smaller files.', { n: MAX_ROWS })); return; }
      setFile(f); setGrid(g); setDetected(detectColumns(g, { domain: state.org?.domain })); setStep('review');
    } catch (e) {
      setError(e.message === 'old-xls' ? t('Old .xls files can’t be read. Open it in Excel and save it as .xlsx, then try again.')
        : e.message === 'unsupported' ? t('Choose an Excel (.xlsx) or CSV file.') : t('This file couldn’t be read. Make sure it’s an Excel (.xlsx) or CSV file.'));
    }
  };
  const setCol = (field, col) => setDetected((d) => {
    const mapping = { ...d.mapping };
    for (const k of Object.keys(mapping)) if (mapping[k] === col && col >= 0) mapping[k] = -1; // one field per column
    mapping[field] = col;
    return { ...d, mapping };
  });
  const colLabel = (c) => {
    const h = detected.headers[c];
    const sample = grid.slice(detected.headerRow + 1).map((r) => String(r[c] ?? '').trim()).find(Boolean) || '';
    return `${colLetter(c)}${h ? ` · ${h}` : ''}${sample && sample !== h ? ` (${sample.length > 24 ? `${sample.slice(0, 24)}…` : sample})` : ''}`;
  };

  const run = async () => {
    setStep('running'); setProgress(0);
    const created = []; const failed = [];
    const total = toDo || 1;
    if (server) {
      // generated: a password only this dialog knows (not from the file, not the one typed for everyone).
      const rows = creates.map((r) => (r.password.length >= 8 ? { rec: r, password: r.password } : pwMode === 'same' ? { rec: r, password: samePw } : { rec: r, password: tempPassword(), generated: true }));
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH);
        try {
          const { results } = await serverApi.importUsers(chunk.map(({ rec, password }) => ({ name: rec.name, email: rec.email, employeeId: rec.employeeId, role: rec.role, dept: rec.dept, title: rec.title, password })));
          results.forEach((res, j) => (res.ok ? created.push({ ...chunk[j], emailed: !!res.welcomeEmail }) : failed.push({ rec: chunk[j].rec, error: res.error })));
        } catch (e) { chunk.forEach((c) => failed.push({ rec: c.rec, error: e.message })); }
        setProgress(((i + chunk.length) / total) * 100);
      }
    } else {
      for (const rec of creates) { api.addUser({ name: rec.name, email: rec.email, employeeId: rec.employeeId, role: rec.role, dept: rec.dept, title: rec.title }); created.push({ rec }); }
    }
    let updated = 0;
    if (updateExisting) for (const { rec, patch } of updates) { try { api.updateUser(rec.existingId, patch); updated++; } catch (e) { failed.push({ rec, error: e.message }); } }
    setProgress(100);
    setResult({ created, updated, failed });
    setStep('done');
    if (created.length || updated) api.logEvent?.('Users imported', file.name, t('{a} added, {b} updated', { a: created.length, b: updated }));
  };

  const detailRows = () => {
    const url = `${window.location.origin}/login`;
    return [['Employee ID', 'Full name', 'Email', 'Temporary password', 'Sign in at'], ...result.created.map(({ rec, password }) => [rec.employeeId, rec.name, rec.email, password, url])];
  };
  const downloadDetails = () => {
    saveBlob(new Blob([makeXlsx(detailRows(), { text: true })], { type: XLSX_MIME }), 'workdrive-sign-in-details.xlsx');
    setSaved(true); setConfirmClose(false);
  };
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(detailRows().map((r) => r.map((v) => String(v ?? '')).join('\t')).join('\n'));
      setSaved(true); setConfirmClose(false); setCopied(true);
    } catch { setCopied(false); }
  };
  const downloadTemplate = () => saveBlob(new Blob([makeXlsx([TEMPLATE], { text: true })], { type: XLSX_MIME }), 'workdrive-users-template.xlsx');
  // The result screen holds the only copy of passwords made up here for people who weren't emailed: closing it
  // (Done, Esc, clicking outside) before they're downloaded or copied would lose them, so ask first.
  const unsaved = step === 'done' && !saved && !!result?.created.some((c) => c.generated && !c.emailed);
  const close = () => { if (unsaved) setConfirmClose(true); else onClose(); };

  const footer = step === 'review' ? (
    <><button className="btn btn-secondary" onClick={() => { setStep('pick'); setDetected(null); }}>{t('Back')}</button>
      <button className="btn btn-primary" onClick={run} disabled={!toDo || missing.length > 0 || pwProblem}>{t('{n, plural, one {Import # user} other {Import # users}}', { n: toDo })}</button></>
  ) : step === 'done' && confirmClose ? (
    <><button className="btn btn-danger" onClick={onClose}>{t('Close without saving')}</button>
      <button className="btn btn-primary" onClick={downloadDetails} autoFocus><Download size={14} /> {t('Download sign-in details (.xlsx)')}</button></>
  ) : step === 'done' ? <button className={`btn ${unsaved ? 'btn-secondary' : 'btn-primary'}`} onClick={close}>{t('Done')}</button>
    : step === 'running' ? null : <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>;

  return (
    <Modal title={t('Import users')} subtitle={file && step !== 'pick' ? file.name : undefined} onClose={close} width={step === 'pick' ? 520 : 860} icon={<FileSpreadsheet size={20} />} footer={footer} dismissible={step !== 'running'}>
      {step === 'done' && confirmClose && (
        <div className="notice warn small" role="alert"><AlertTriangle size={14} /> {t('The temporary passwords haven’t been saved. They aren’t stored anywhere else, so if you close now you’ll have to reset those people’s passwords one by one.')}</div>
      )}
      {step === 'pick' && (
        <div className="form">
          <div className={`dropzone${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}>
            <Upload size={28} className="dz-icon" />
            <div className="dz-title">{t('Drop an Excel or CSV file here')}</div>
            <div className="muted small">{t('Any layout works: WorkDrive finds the columns it needs, such as employee ID, names (even split into first, middle and last), email, department and position, and ignores the rest.')}</div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => inputRef.current?.click()}>{t('Choose file')}</button>
            <input ref={inputRef} type="file" hidden accept=".xlsx,.xlsm,.csv,.txt,text/csv" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {error && <div className="notice warn small" role="alert"><AlertTriangle size={14} /> {error}</div>}
          <div className="muted small">{t('Starting from scratch?')} <button type="button" className="link-btn" onClick={downloadTemplate}><Download size={13} /> {t('Download a template')}</button></div>
        </div>
      )}

      {step === 'review' && detected && (
        <div className="form import-users">
          <div className="muted small">
            {detected.headerRow >= 0 ? t('Headers found in row {n}. Check the columns below and change any that are wrong.', { n: detected.headerRow + 1 }) : t('No header row found. Choose which column holds each field.')}
          </div>
          <div className="import-map">
            {IMPORT_FIELDS.filter((f) => server || f.id !== 'password').map((f) => (
              <label key={f.id} className="field">
                <span className="field-label">{t(f.label)}</span>
                <select className={`select full${m[f.id] >= 0 ? ' mapped' : ''}`} value={m[f.id]} onChange={(e) => setCol(f.id, Number(e.target.value))}>
                  <option value={-1}>{t('— Not in file —')}</option>
                  {Array.from({ length: detected.width }, (_, c) => <option key={c} value={c}>{colLabel(c)}</option>)}
                </select>
              </label>
            ))}
          </div>
          {missing.length > 0 && <div className="notice warn small" role="alert"><AlertTriangle size={14} /> {t('Choose the column for: {fields}', { fields: missing.join(', ') })}</div>}

          <div className="form-grid">
            <label className="field"><span className="field-label">{t('Role when the file has none')}</span>
              <select className="select full" value={defaultRole} onChange={(e) => setDefaultRole(e.target.value)}><option value="Member">{t('Member')}</option><option value="Guest">{t('Guest')}</option><option value="Admin">{t('Admin')}</option></select></label>
            {server && <label className="field"><span className="field-label">{t('Temporary passwords')}</span>
              <select className="select full" value={pwMode} onChange={(e) => setPwMode(e.target.value)}><option value="unique">{t('A different one for each person')}</option><option value="same">{t('The same for everyone')}</option></select></label>}
          </div>
          {server && pwMode === 'same' && <label className="field"><span className="field-label">{t('Temporary password for everyone')}</span><input className="input" type="text" autoComplete="off" value={samePw} onChange={(e) => setSamePw(e.target.value)} placeholder={t('At least 8 characters')} /></label>}
          {server && <div className="muted small">{m.password >= 0 ? t('Passwords of at least 8 characters from the file are used as they are; the others are set as chosen above.') : t('After the import you can download everyone’s sign-in details to send them.')}</div>}

          <div className="import-summary">
            <span className="pill pill-green">{t('{n} new', { n: creates.length })}</span>
            {(updates.length > 0 || unchanged > 0) && <label className="import-check"><input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} /> <span className="pill pill-blue">{t('{n} to update', { n: updates.length })}</span></label>}
            {unchanged > 0 && <span className="pill pill-gray">{t('{n} already up to date', { n: unchanged })}</span>}
            {skipped.length > 0 && <span className="pill pill-red">{t('{n} skipped', { n: skipped.length })}</span>}
          </div>
          {(updates.length > 0 || unchanged > 0) && <div className="muted small">{t('People already in WorkDrive are matched by employee ID, then by email. Updating changes their name, employee ID, department and job title, never their role or password.')}</div>}

          <div className="table-wrap import-preview" tabIndex={0} role="region" aria-label={t('Preview')}>
            <table className="table">
              <thead><tr><th>{t('Row')}</th><th>{t('Employee ID')}</th><th>{t('Name')}</th><th>{t('Email')}</th><th>{t('Role')}</th><th className="hide-sm">{t('Department')}</th><th className="hide-sm">{t('Job title')}</th><th>{t('Result')}</th></tr></thead>
              <tbody>
                {[...skipped, ...records.filter((r) => r.action !== 'skip')].slice(0, 300).map((r) => (
                  <tr key={r.row}>
                    <td className="muted">{r.row}</td><td>{r.employeeId || '—'}</td><td className="strong">{r.name || '—'}</td><td>{r.email || '—'}</td><td>{t(r.role)}</td>
                    <td className="hide-sm muted">{r.dept || '—'}</td><td className="hide-sm muted">{r.title || '—'}</td>
                    <td>{r.action === 'skip' ? <span className="pill pill-red" title={t(r.problem)}>{t(r.problem)}</span> : r.action === 'update' ? <span className="pill pill-blue">{t('Update')}</span> : <span className="pill pill-green">{t('New')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {records.length > 300 && <div className="muted small import-more">{t('Showing 300 of {n} rows.', { n: records.length })}</div>}
            {!records.length && <div className="muted small import-more">{t('No people found in this file with the columns chosen.')}</div>}
          </div>
        </div>
      )}

      {step === 'running' && (
        <div className="form"><div>{t('Importing users…')}</div><ProgressBar value={progress} label={t('Import progress')} /></div>
      )}

      {step === 'done' && result && (
        <div className="form">
          <div className="notice small"><CheckCircle2 size={14} /> {t('{a} added, {b} updated', { a: result.created.length, b: result.updated })}{result.failed.length ? ` · ${t('{n} failed', { n: result.failed.length })}` : ''}</div>
          {server && result.created.length > 0 && (
            <>
              {/* The server says, per person, whether it emailed them a link to choose a password. */}
              <div className="muted small">{result.created.every((c) => c.emailed)
                ? t('Everyone added was emailed a link to choose a password. You can also send them their sign-in details yourself. The file contains passwords: keep it private and delete it when you’re done.')
                : result.created.some((c) => c.emailed)
                  ? t('{a} of {b} people were emailed a link to choose a password; send the others their sign-in details yourself. The file contains passwords: keep it private and delete it when you’re done.', { a: result.created.filter((c) => c.emailed).length, b: result.created.length })
                  : mailOn ? t('The invitation emails couldn’t be sent, so send each person their sign-in details yourself. The file contains passwords: keep it private and delete it when you’re done.')
                    : t('Email isn’t set up for WorkDrive, so send each person their sign-in details yourself. The file contains passwords: keep it private and delete it when you’re done.')}</div>
              <div className="row-actions" style={{ justifyContent: 'flex-start', gap: 8 }}>
                <button className="btn btn-primary" onClick={downloadDetails}><Download size={15} /> {t('Download sign-in details (.xlsx)')}</button>
                <button className="btn btn-secondary" onClick={copyDetails}>{copied ? t('Copied') : t('Copy to clipboard')}</button>
              </div>
            </>
          )}
          {!server && result.created.length > 0 && <div className="muted small">{t('Use ⋮ → Copy invitation on each new row to send them the sign-in details.')}</div>}
          {result.failed.length > 0 && (
            <div className="table-wrap import-preview" tabIndex={0} role="region" aria-label={t('Failed rows')}>
              <table className="table"><thead><tr><th>{t('Row')}</th><th>{t('Email')}</th><th>{t('Problem')}</th></tr></thead>
                <tbody>{result.failed.map(({ rec, error }) => <tr key={rec.row}><td className="muted">{rec.row}</td><td>{rec.email}</td><td>{error}</td></tr>)}</tbody></table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
