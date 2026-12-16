// Mailings tab rules (no React): the recipient list kept with a document, merge fields and their values, rules
// (If…Then…Else, Skip Record If, record numbers), envelope and label sizes, and the merge itself.

export const MERGE_TYPES = {
  normal: 'Normal Word Document', letters: 'Letters', emails: 'E-mail Messages', envelopes: 'Envelopes', labels: 'Labels', directory: 'Directory',
};
/** Address fields Word knows; Match Fields maps them to the list's columns. */
export const STD_FIELDS = ['Title', 'First Name', 'Last Name', 'Suffix', 'Company', 'Address 1', 'Address 2', 'City', 'State', 'Postal Code', 'Country or Region', 'E-mail Address', 'Phone'];
export const NEW_LIST_COLUMNS = ['Title', 'First Name', 'Last Name', 'Company Name', 'Address Line 1', 'Address Line 2', 'City', 'State', 'ZIP Code', 'Country or Region', 'Home Phone', 'Work Phone', 'E-mail Address'];
const GUESS = {
  Title: /^(title|courtesy ?title|salutation|prefix)$/i,
  'First Name': /^(first[ _]?name|given[ _]?name|first|fname|forename)$/i,
  'Last Name': /^(last[ _]?name|surname|family[ _]?name|last|lname)$/i,
  Suffix: /^suffix$/i,
  Company: /^(company( name)?|organi[sz]ation|business|employer)$/i,
  'Address 1': /^(address( line)? ?1|address|street( address)?|addr1)$/i,
  'Address 2': /^(address( line)? ?2|addr2|suite|apartment)$/i,
  City: /^(city|town)$/i,
  State: /^(state|province|county|region)$/i,
  'Postal Code': /^(zip( ?code)?|postal ?code|post ?code|postcode)$/i,
  'Country or Region': /^(country( or region)?)$/i,
  'E-mail Address': /^(e-?mail( address)?)$/i,
  Phone: /^((work |home |mobile |cell )?phone( number)?)$/i,
};

export const RULE_OPS = [['=', 'Equal to'], ['<>', 'Not equal to'], ['<', 'Less than'], ['>', 'Greater than'], ['<=', 'Less than or equal'], ['>=', 'Greater than or equal'], ['empty', 'Is blank'], ['notempty', 'Is not blank']];

/** Envelope sizes (inches, landscape) and label sheets (inches). */
export const ENVELOPES = {
  com10: { label: 'Size 10', detail: '4 1/8 × 9 1/2 in', w: 9.5, h: 4.125 },
  dl: { label: 'DL', detail: '110 × 220 mm', w: 8.66, h: 4.33 },
  c5: { label: 'C5', detail: '162 × 229 mm', w: 9.02, h: 6.38 },
  c6: { label: 'C6', detail: '114 × 162 mm', w: 6.38, h: 4.49 },
  monarch: { label: 'Monarch', detail: '3 7/8 × 7 1/2 in', w: 7.5, h: 3.875 },
};
export const LABEL_PRODUCTS = {
  avery5160: { label: 'Avery 5160 Address Labels', detail: '30 per sheet · 1" × 2 5/8"', page: 'letter', cols: 3, rows: 10, w: 2.625, h: 1, top: 0.5, side: 0.1875, gap: 0.125 },
  avery5163: { label: 'Avery 5163 Shipping Labels', detail: '10 per sheet · 2" × 4"', page: 'letter', cols: 2, rows: 5, w: 4, h: 2, top: 0.5, side: 0.15625, gap: 0.1875 },
  avery5164: { label: 'Avery 5164 Shipping Labels', detail: '6 per sheet · 3 1/3" × 4"', page: 'letter', cols: 2, rows: 3, w: 4, h: 3.333, top: 0.5, side: 0.15625, gap: 0.1875 },
  avery5167: { label: 'Avery 5167 Return Address', detail: '80 per sheet · 1/2" × 1 3/4"', page: 'letter', cols: 4, rows: 20, w: 1.75, h: 0.5, top: 0.5, side: 0.28125, gap: 0.3125 },
  averyL7160: { label: 'Avery L7160 (A4)', detail: '21 per sheet · 38.1 × 63.5 mm', page: 'a4', cols: 3, rows: 7, w: 2.5, h: 1.5, top: 0.6, side: 0.28, gap: 0.1 },
};

export const DEFAULT_MERGE = { type: 'normal', source: '', fields: [], rows: [], off: [], map: {}, skip: null };

const str = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, n);
/** Only plain data survives: up to 60 columns and 2000 records of short strings. */
export function validMerge(m) {
  const o = m && typeof m === 'object' ? m : {};
  const fields = [];
  for (const f of Array.isArray(o.fields) ? o.fields.slice(0, 60) : []) { const n = str(f, 60).replace(/\n/g, ' ').trim(); if (n && !fields.includes(n)) fields.push(n); }
  const rows = (Array.isArray(o.rows) ? o.rows.slice(0, 2000) : []).filter(Array.isArray).map((r) => fields.map((_, i) => str(r[i], 500)));
  const off = [...new Set((Array.isArray(o.off) ? o.off : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < rows.length))];
  const map = {};
  for (const k of STD_FIELDS) if (fields.includes(o.map?.[k])) map[k] = o.map[k];
  const skip = o.skip && fields.includes(o.skip.field) && RULE_OPS.some(([k]) => k === o.skip.op) ? { field: o.skip.field, op: o.skip.op, value: str(o.skip.value, 200) } : null;
  return { type: MERGE_TYPES[o.type] ? o.type : 'normal', source: str(o.source, 120), fields, rows, off, map, skip };
}
export const hasList = (m) => !!m && m.fields.length > 0 && m.rows.length > 0;

/** Column for a standard address field: the matched one, else a column with a matching name. */
export function guessMap(fields) {
  const out = {};
  for (const [k, re] of Object.entries(GUESS)) { const f = fields.find((x) => re.test(x.trim())); if (f) out[k] = f; }
  return out;
}
const colFor = (merge, std) => merge.map?.[std] || guessMap(merge.fields)[std];

export const recordObj = (merge, i) => Object.fromEntries(merge.fields.map((f, j) => [f, merge.rows[i]?.[j] ?? '']));

export function compare(a, op, b) {
  const x = String(a ?? '').trim(); const y = String(b ?? '').trim();
  if (op === 'empty') return !x;
  if (op === 'notempty') return !!x;
  const nums = x !== '' && y !== '' && Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  const c = nums ? Number(x) - Number(y) : x.localeCompare(y, undefined, { sensitivity: 'base' });
  return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op] ?? false;
}

/** The records that will be merged: ticked in Edit Recipient List and not skipped by Skip Record If. */
export function activeRecords(merge) {
  if (!hasList(merge)) return [];
  const off = new Set(merge.off);
  return merge.rows.map((_, i) => i).filter((i) => !off.has(i) && !(merge.skip && compare(recordObj(merge, i)[merge.skip.field], merge.skip.op, merge.skip.value)));
}

/* Options of a field are kept as "key=value;key=value". */
export const parseOpt = (s) => Object.fromEntries(String(s || '').split(';').filter(Boolean).map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), decodeURIComponent(kv.slice(i + 1))]; }));
export const makeOpt = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v ?? '')}`).join(';');

/** What a merge field shows when results aren't previewed. */
/**
 * Document HTML with every merge field showing its name («First_Name»), never a recipient's value: what is
 * saved and shared while Preview Results shows someone's data on the page.
 */
export function mergeFieldNames(html) {
  const h = String(html);
  if (!h.includes('doc-mf')) return h;
  const un = (v) => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return h.replace(/(<span\b[^>]*\bclass="[^"]*\bdoc-mf\b[^"]*"[^>]*>)([^<]*)(<\/span>)/g, (m, open, txt, close) => {
    const at = (k) => un(new RegExp(` ${k}="([^"]*)"`).exec(open)?.[1] || '');
    return `${open}${esc(mfLabel(at('data-mf'), at('data-opt')))}${close}`;
  });
}
export function mfLabel(mf, opt) {
  const o = parseOpt(opt);
  switch (mf) {
    case '@address': return '«AddressBlock»';
    case '@greeting': return '«GreetingLine»';
    case '@rec': return '«Record #»';
    case '@seq': return '«Sequence #»';
    case '@next': return '«Next Record»';
    case '@if': return `«IF ${o.field || ''} ${o.op || '='} ${o.value || ''}»`;
    case '@fill': return o.default || `«Fill-in: ${o.prompt || ''}»`;
    default: return `«${mf}»`;
  }
}

function nameOf(rec, merge, format) {
  const v = (k) => rec[colFor(merge, k)] || '';
  const first = v('First Name'); const last = v('Last Name'); const title = v('Title'); const suffix = v('Suffix');
  switch (format) {
    case 'first': return first;
    case 'title-last': return [title, last].filter(Boolean).join(' ');
    case 'title-full': return [title, first, last, suffix].filter(Boolean).join(' ');
    default: return [first, last, suffix].filter(Boolean).join(' ');
  }
}

/** A merge field's text for one record. ctx: { recNo (row number in the list), seq (position in this merge) }. */
export function mfValue(mf, opt, rec, merge, ctx = {}) {
  const o = parseOpt(opt);
  const v = (k) => rec[colFor(merge, k)] || '';
  switch (mf) {
    case '@address': {
      const name = nameOf(rec, merge, o.name || 'title-full');
      const cityLine = [v('City'), [v('State'), v('Postal Code')].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const country = v('Country or Region');
      const showCountry = o.country === 'always' || (o.country !== 'never' && country && country.toLowerCase() !== (o.home || '').toLowerCase());
      return [name, o.company === '0' ? '' : v('Company'), v('Address 1'), v('Address 2'), cityLine, showCountry ? country : ''].filter(Boolean).join('\n');
    }
    case '@greeting': {
      const name = nameOf(rec, merge, o.name || 'title-last');
      if (!name.trim()) return o.fallback ?? 'Dear Sir or Madam,';
      return `${o.salutation ?? 'Dear'}${o.salutation === '' ? '' : ' '}${name}${o.punct ?? ','}`;
    }
    case '@rec': return String(ctx.recNo ?? '');
    case '@seq': return String(ctx.seq ?? '');
    case '@next': return '';
    case '@if': return compare(rec[o.field], o.op || '=', o.value) ? (o.then || '') : (o.else || '');
    case '@fill': return o.default || '';
    default: return rec[mf] ?? '';
  }
}

/**
 * Turn the bytes of a recipient list into text. Excel on Windows saves "CSV (Comma delimited)" as Windows-1252
 * (no BOM) and "Unicode Text" as UTF-16 LE with a BOM; "CSV UTF-8" has a UTF-8 BOM. Reading every file as UTF-8
 * turned ñ, á and é into �. BOMs win; otherwise strict UTF-8, falling back to Windows-1252.
 */
export function decodeText(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf || new ArrayBuffer(0));
  if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

/** Read a CSV / tab-separated text into rows (quotes, doubled quotes and line breaks inside quotes handled). */
export function parseCsv(text) {
  const t = String(text || '').replace(/^\uFEFF/, ''); // byte-order mark from Excel's "CSV UTF-8"
  const first = t.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = []; let cell = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** A grid whose first row is the column names → { fields, rows } (blank or repeated names get a number). */
export function listFromGrid(grid) {
  if (!grid.length) return { fields: [], rows: [] };
  const fields = [];
  grid[0].forEach((h, i) => { let n = String(h || '').trim() || `Column ${i + 1}`; while (fields.includes(n)) n += ' 2'; fields.push(n.slice(0, 60)); });
  return { fields, rows: grid.slice(1).map((r) => fields.map((_, i) => String(r[i] ?? '').trim())) };
}

/**
 * Merge a document body over records (row indices). Each copy of the body uses the next record; «Next Record»
 * moves on within a copy (labels). Returns the HTML of each copy. Browser only (uses the DOM).
 */
export function mergeCopies(bodyHtml, merge, recs) {
  const out = [];
  let k = 0;
  let guard = 0;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  while (k < recs.length && guard++ < 5000) {
    const tpl = document.createElement('template');
    tpl.innerHTML = bodyHtml;
    let cur = k;
    for (const s of [...tpl.content.querySelectorAll('span.doc-mf')]) {
      const mf = s.getAttribute('data-mf') || '';
      if (mf === '@next') { cur += 1; s.remove(); continue; }
      const ri = recs[cur];
      const text = ri == null ? '' : mfValue(mf, s.getAttribute('data-opt') || '', recordObj(merge, ri), merge, { recNo: ri + 1, seq: cur + 1 });
      const t2 = document.createElement('template');
      t2.innerHTML = esc(text).replace(/\n/g, '<br>');
      s.replaceWith(t2.content);
    }
    out.push(tpl.innerHTML);
    k = cur + 1;
  }
  return out;
}

/** A mail header value on one line: a line break in a recipient's data can't start a header of its own (Bcc: …). */
export const headerLine = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/[\0-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();

/**
 * A header's text for an .eml file: plain ASCII as it is; anything else as RFC 2047 encoded words (=?UTF-8?B?…?=),
 * each under 76 characters, a character never split between two of them.
 */
export function encodeHeader(v) {
  const s = headerLine(v);
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  const enc = new TextEncoder();
  const b64 = (w) => btoa(String.fromCharCode(...enc.encode(w)));
  const words = [];
  let cur = '';
  for (const ch of s) {
    if (cur && enc.encode(cur + ch).length > 45) { words.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map((w) => `=?UTF-8?B?${b64(w)}?=`).join('\r\n ');
}
