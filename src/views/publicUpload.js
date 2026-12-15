// Sending files to a file request on the server (/request/:id, no account): one file per request, with the bytes'
// progress, and the server's reason when it refuses a file.
import { formatSize } from '../utils/format';
import { translateServerError } from '../data/storage/serverApi';

/**
 * POST one file's bytes. Resolves with the server's JSON; rejects with an Error carrying .status (0 = no answer),
 * .code and the server's message. onProgress(bytesSent) follows the upload as it goes.
 */
export function sendRequestFile(url, file, onProgress, XHR = globalThis.XMLHttpRequest) {
  return new Promise((resolve, reject) => {
    const x = new XHR();
    x.open('POST', url);
    x.withCredentials = true;
    x.setRequestHeader('x-workdrive', '1');
    x.setRequestHeader('content-type', file.type || 'application/octet-stream');
    if (x.upload && onProgress) x.upload.onprogress = (e) => onProgress(Math.min(file.size || 0, e.loaded || 0));
    const fail = (status, data = {}) => {
      const e = new Error(data.error || (status ? `Request failed (${status})` : 'offline'));
      e.status = status; e.code = data.code || ''; e.serverMessage = data.error || '';
      reject(e);
    };
    x.onerror = () => fail(0);
    x.ontimeout = () => fail(0);
    x.onabort = () => fail(0);
    x.onload = () => {
      let data = {};
      try { data = JSON.parse(x.responseText || '{}') || {}; } catch { /* not JSON (a proxy's error page) */ }
      if (x.status >= 200 && x.status < 300) resolve(data); else fail(x.status, data);
    };
    x.send(file);
  });
}

/** Should the remaining files not be tried after this refusal (they'd be refused the same way)? */
export const stopsBatch = (e) => ['request_closed', 'request_locked', 'disk_full'].includes(e?.code) || e?.status === 429;

/**
 * Why a file wasn't received, for the person sending it: the request's own words for the usual cases, else the
 * server's reason (e.g. a rule of the organization), else a plain "try again".
 */
export function uploadErrorText(t, e, maxSize) {
  if (!e || e.status === 0) return t('The connection was lost. Check your connection and try again.');
  if (e.code === 'quota_exceeded') return t('The requester’s storage is full, so it can’t receive more files. Let them know.');
  if (e.code === 'disk_full') return t('The server is out of storage space right now. Try again later.');
  if (e.code === 'request_closed') return t('This request is no longer accepting uploads.');
  if (e.code === 'request_locked') return t('Enter the password first.');
  if (e.code === 'empty_file') return t('This file is empty, so it wasn’t sent.');
  if (e.status === 429) return t('Too many uploads from your connection. Try again later.');
  if (e.status === 413) return t('Too big: files can be at most {size}.', { size: formatSize(maxSize) });
  if (e.serverMessage && e.status >= 400 && e.status < 500) return translateServerError(e.serverMessage);
  return t('Couldn’t be uploaded. Try again.');
}

/**
 * Which files of the last attempt failed and why, kept per file (the File object itself), not per name: two files
 * called "report.pdf" from different folders each keep their own result. failures: [[file, reason]].
 */
export function failureList(failures) {
  const reasons = new Map(failures);
  return {
    files: [...reasons.keys()],
    reasonOf: (f) => reasons.get(f) || '',
    failed: (f) => reasons.has(f),
    distinctReasons: [...new Set(reasons.values())],
  };
}
