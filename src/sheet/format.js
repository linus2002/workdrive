// Cell number formats (display), typed-input recognition, and the Excel format codes they map to.
import { formatGeneral, isErr, serialToDate, parseDateText, dateToSerial, parsed, formatWith } from './formula';

export const NUMBER_FORMATS = [
  { key: 'general', label: 'General', sample: 'No specific format' },
  { key: 'number', label: 'Number', sample: '1234.10', dp: 2 },
  { key: 'currency', label: 'Currency', sample: '$1,234.10', dp: 2 },
  { key: 'accounting', label: 'Accounting', sample: '$ 1,234.10', dp: 2 },
  { key: 'shortDate', label: 'Short Date', sample: '11/28/2026' },
  { key: 'longDate', label: 'Long Date', sample: 'Saturday, November 28, 2026' },
  { key: 'time', label: 'Time', sample: '2:30:00 PM' },
  { key: 'dateTime', label: 'Date & Time', sample: '11/28/2026 14:30' },
  { key: 'percent', label: 'Percentage', sample: '12.34%', dp: 2 },
  { key: 'fraction', label: 'Fraction', sample: '1 1/4' },
  { key: 'scientific', label: 'Scientific', sample: '1.23E+03', dp: 2 },
  { key: 'text', label: 'Text', sample: 'As typed' },
  { key: 'custom', label: 'Custom', sample: 'dd/mm/yyyy, [h]:mm, #,##0;[Red](#,##0)…' },
];
/** Most decimals a format shows (Increase Decimal stops there too). */
export const MAX_DP = 15;
/** Decimals kept to 0 … MAX_DP (anything that isn't a number: 0). */
export const clampDp = (d) => (Number.isFinite(Number(d)) ? Math.min(MAX_DP, Math.max(0, Math.trunc(Number(d)))) : 0);
/**
 * A colour safe to put in CSS: #hex, rgb() / rgba() of numbers, or a colour name; undefined otherwise (a cell's
 * colours come from files and pastes, and url(…) or "red;…" must never reach a style).
 */
export function safeColor(c) {
  if (typeof c !== 'string' || c.length > 40) return undefined;
  const s = c.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*(?:,\s*(?:\d*\.)?\d+%?\s*)?\)$/i.test(s)) return s;
  if (/^[a-z]{3,30}$/i.test(s)) return s;
  return undefined;
}
/** Colours a custom format can name ([Red] …), as Excel draws them. */
const CODE_COLORS = { black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#008000', magenta: '#FF00FF', red: '#FF0000', white: '#FFFFFF', yellow: '#FFFF00' };
/** The section of a custom format that applies to v (positive;negative;zero;text) and its [Color], if any. */
function codeColor(code, v) {
  const parts = []; let cur = ''; let q = false;
  for (const ch of String(code)) { if (ch === '"') q = !q; if (ch === ';' && !q) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  const sec = typeof v !== 'number' ? parts[3] : v < 0 && parts.length > 1 ? parts[1] : v === 0 && parts.length > 2 ? parts[2] : parts[0];
  const m = /\[(black|blue|cyan|green|magenta|red|white|yellow)\]/i.exec(sec || '');
  return m ? CODE_COLORS[m[1].toLowerCase()] : null;
}
/** Does a custom format show dates or times (so editing shows a date, as Excel does)? */
export const isDateCode = (code) => /[dyhs]|(^|[^"])m/i.test(String(code || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/[0#?]/.test(String(code || '').replace(/"[^"]*"/g, ''));
export const DATE_FORMATS = new Set(['shortDate', 'longDate', 'time', 'dateTime']);
/** Does a cell format show a calendar date (not only a time of day or a duration)? */
export function hasDatePart(f) {
  if (!f) return false;
  if (f.nf === 'shortDate' || f.nf === 'longDate' || f.nf === 'dateTime') return true;
  if (f.nf !== 'custom') return false;
  // Elapsed-time brackets ([h], [mm], [ss]) count as time letters; other brackets ([$-409], [Red]), quoted text
  // and escaped characters don't count. Digit placeholders make it a number format.
  const c = String(f.code || '').replace(/"[^"]*"|\\./g, '').replace(/\[(h+|m+|s+)\]/gi, '$1').replace(/\[[^\]]*\]/g, '');
  if (/[0#?]/.test(c)) return false;
  return /[dy]/i.test(c) || (/m/i.test(c) && !/[hs]/i.test(c));
}
const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const grouped = (n, dp, group = true) => n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp, useGrouping: group });

function fraction(n) {
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const whole = Math.floor(a);
  const f = a - whole;
  if (f < 1e-9) return `${sign}${whole}`;
  let best = [0, 1]; let err = 1;
  for (let d = 1; d <= 9; d++) { const k = Math.round(f * d); const e = Math.abs(f - k / d); if (e < err - 1e-12) { err = e; best = [k, d]; } }
  if (best[0] === 0) return `${sign}${whole}`;
  if (best[0] === best[1]) return `${sign}${whole + 1}`;
  return `${sign}${whole ? `${whole} ` : ''}${best[0]}/${best[1]}`;
}

/**
 * How a value looks in a cell with format `f`. Returns { text, align, prefix } (prefix: accounting's "$" shown at
 * the left edge of the cell).
 */
export function display(v, f = {}) {
  if (v === null || v === undefined || v === '') return { text: '', align: 'left' };
  if (isErr(v)) return { text: v.code, align: 'center' };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', align: 'center' };
  if (typeof v === 'string') return { text: v, align: 'left' };
  // Decimals are kept to 0–15 (as Increase Decimal does): a stored 1000 would make toFixed throw.
  if (f.dp != null && !(Number.isInteger(f.dp) && f.dp >= 0 && f.dp <= MAX_DP)) f = { ...f, dp: clampDp(f.dp) };
  const nf = f.nf || 'general';
  const dp = f.dp ?? NUMBER_FORMATS.find((x) => x.key === nf)?.dp ?? 0;
  // Dates and times can't be negative (or past 9999): Excel fills the cell with #.
  if (DATE_FORMATS.has(nf) && (v < 0 || v >= 2958466)) return { text: '########', align: 'right' };
  // A negative number that rounds to zero at the decimals shown is shown without its minus sign (-0.0001 → 0.00).
  const shown = nf === 'percent' ? v * 100 : v;
  if (v < 0 && ['number', 'comma', 'currency', 'accounting', 'percent'].includes(nf) && Number(Math.abs(shown).toFixed(dp)) === 0) v = 0;
  else if (v < 0 && nf === 'general' && f.dp != null && Number(Math.abs(v).toFixed(f.dp)) === 0) v = 0;
  switch (nf) {
    // An Excel format code kept as it is (dd/mm/yyyy, [h]:mm, #,##0;[Red](#,##0), 0,,"M"…).
    case 'custom': {
      let text = null;
      if (f.code) { try { text = formatWith(v, f.code); } catch { text = null; } }
      // A value the code can't show (a negative time…): Excel fills the cell with #.
      if (text == null || typeof text === 'object') return { text: f.code && isDateCode(f.code) ? '########' : formatGeneral(v), align: 'right' };
      return { text: String(text), align: 'right', color: codeColor(f.code, v) };
    }
    case 'number': return { text: grouped(v, dp, !!f.sep), align: 'right' };
    case 'comma': return { text: v < 0 ? `(${grouped(-v, dp)})` : grouped(v, dp), align: 'right' };
    case 'currency': return { text: `${v < 0 ? '-' : ''}${f.sym || '$'}${grouped(Math.abs(v), dp)}`, align: 'right' };
    case 'accounting': return { text: v === 0 ? '-' : v < 0 ? `(${grouped(-v, dp)})` : `${grouped(v, dp)} `, align: 'right', prefix: f.sym || '$' };
    case 'percent': return { text: `${grouped(v * 100, dp, false)}%`, align: 'right' };
    case 'scientific': return { text: v.toExponential(dp).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2'), align: 'right' };
    case 'fraction': return { text: fraction(v), align: 'right' };
    case 'shortDate': { const d = serialToDate(v); return { text: `${d.m}/${d.d}/${d.y}`, align: 'right' }; }
    case 'longDate': { const d = serialToDate(v); return { text: `${DN[d.dow]}, ${MN[d.m - 1]} ${d.d}, ${d.y}`, align: 'right' }; }
    case 'time': { const d = serialToDate(v); const h = d.hh % 12 || 12; return { text: `${h}:${String(d.mm).padStart(2, '0')}:${String(d.ss).padStart(2, '0')} ${d.hh < 12 ? 'AM' : 'PM'}`, align: 'right' }; }
    case 'dateTime': { const d = serialToDate(v); return { text: `${d.m}/${d.d}/${d.y} ${d.hh}:${String(d.mm).padStart(2, '0')}`, align: 'right' }; }
    case 'text': return { text: formatGeneral(v), align: 'left' };
    default: return { text: f.dp != null ? grouped(v, f.dp, false) : formatGeneral(v), align: 'right' };
  }
}

/**
 * A General-format number as Excel shows it in a column that's too narrow: fewer decimals, then scientific
 * notation. `fits(text)` says whether a text fits; null when nothing does (the cell then shows ####).
 */
export function fitGeneral(n, fits) {
  const g = formatGeneral(n);
  if (fits(g)) return g;
  if (!Number.isFinite(n)) return null;
  const a = Math.abs(n);
  if (a < 1e11) {
    for (let d = 10; d >= 0; d--) {
      const x = Number(n.toFixed(d));
      if (x === 0 && n !== 0) break; // would lose every digit: scientific keeps more
      const t = String(x);
      if (/e/i.test(t)) continue;
      if (fits(t)) return t;
    }
  }
  for (let d = 5; d >= 0; d--) {
    const t = n.toExponential(d).replace(/\.?0+e/, 'e').replace(/e([+-])(\d)$/, 'e$10$2').replace('e', 'E');
    if (fits(t)) return t;
  }
  return null;
}

// Functions whose result is a date (or date and time): a formula built on them gets a date format in a General cell.
const DATE_FNS = { TODAY: 'shortDate', DATE: 'shortDate', EDATE: 'shortDate', EOMONTH: 'shortDate', WORKDAY: 'shortDate', DATEVALUE: 'shortDate', NOW: 'dateTime', TIME: 'time' };
/** The format Excel gives a General cell when this formula is entered: { nf } for date results, else null. */
export function autoDateFormat(raw, refFormat = null) {
  if (typeof raw !== 'string' || raw[0] !== '=') return null;
  const kind = (n) => {
    if (!n) return null;
    if (n.t === 'fn') return DATE_FNS[n.name] || null;
    // =A2+30 where A2 shows a date: the result is a date too (refFormat(node) → that cell's number format).
    if (n.t === 'ref' && refFormat) { const nf = refFormat(n); return nf === 'shortDate' || nf === 'longDate' || nf === 'dateTime' ? nf : null; }
    if (n.t === 'un' && n.op === '+') return kind(n.a);
    if (n.t === 'bin' && n.op === '+') { const a = kind(n.a); const b = kind(n.b); return a && b ? null : a || b; }
    if (n.t === 'bin' && n.op === '-') return kind(n.b) ? null : kind(n.a);
    return null;
  };
  const k = kind(parsed(raw.slice(1)));
  return k ? { nf: k } : null;
}

/** Currency symbols offered in Format Cells (the peso first). */
export const CURRENCY_SYMBOLS = ['₱', '$', '€', '£', '¥'];
/**
 * The symbol the ribbon's currency button applies: the last one chosen in Format Cells, else the peso on computers
 * set to Philippine time, else the dollar.
 */
export function defaultCurrency() {
  try { const v = globalThis.localStorage?.getItem('wd-currency'); if (CURRENCY_SYMBOLS.includes(v)) return v; } catch { /* storage off */ }
  try { if (/Manila/.test(Intl.DateTimeFormat().resolvedOptions().timeZone)) return '₱'; } catch { /* no Intl */ }
  return '$';
}
export const rememberCurrency = (sym) => { try { globalThis.localStorage?.setItem('wd-currency', sym); } catch { /* storage off */ } };

/**
 * What typing `text` into a cell stores: { raw, fmt } where fmt is a format patch the input implies
 * (12% → percent, $1,200 → currency, 1,200 → thousands, dates → Short Date), like Excel.
 */
export function parseInput(text, cur = {}) {
  const s = String(text);
  if (s === '') return { raw: '' };
  if (s[0] === '=' && s.length > 1) return { raw: s };
  // A leading apostrophe keeps what follows as text (Excel's quote prefix), even "=1+1" or "00123".
  if (s[0] === "'") return { raw: s.slice(1), fmt: { nf: 'text', q: true } };
  const out = parseTyped(s, cur);
  // Typing over a cell that had a quote prefix: the new entry is read normally again.
  if (cur.q) return { ...out, fmt: { ...(out.fmt || {}), q: undefined } };
  return out;
}
/**
 * A value read from a CSV / text file → { raw, fmt? }: read as if it were typed (1,234.50 and dates become numbers,
 * 12% a percentage), except what a number would change: leading zeros (0917…, 00123), more digits than a number
 * keeps (account and card numbers), "+63…" phone numbers, and anything starting with "=" (a CSV must never run
 * formulas). Those stay exactly as written, as text.
 */
export function csvValue(v) {
  const s = String(v ?? '');
  if (s === '') return { raw: '' };
  const t = s.trim();
  if (/^[-+]?0\d/.test(t) && /^[-+]?[\d\s-]+$/.test(t)) return { raw: s, fmt: { nf: 'text' } };
  if (/^\+\d[\d\s-]{6,}$/.test(t)) return { raw: s, fmt: { nf: 'text' } };
  if ((t.replace(/[^\d]/g, '').length > 15) && /^[-+]?[\d,.\s-]+$/.test(t)) return { raw: s, fmt: { nf: 'text' } };
  // A file this app (or Excel) wrote puts an apostrophe before text that would otherwise run as a formula.
  if (s[0] === "'" && /^'[=+\-@]/.test(s)) return { raw: s.slice(1), fmt: { nf: 'text', q: true } };
  if (s[0] === '=' || s[0] === "'") return { raw: s, fmt: { nf: 'text', q: true } }; // q: shown as text, never calculated
  const out = parseTyped(s, {});
  return out.fmt ? out : { raw: out.raw };
}
function parseTyped(s, cur) {
  if (cur.nf === 'text') return { raw: s };
  const t = s.trim();
  let m = /^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?%$/.exec(t);
  if (m) return { raw: String(Number(`${m[1]}${m[2].replace(/,/g, '')}${m[3] || ''}`) / 100), fmt: cur.nf === 'percent' ? null : { nf: 'percent', dp: (m[3] || '.').length - 1 } };
  // Money: $1,200  ₱1,500.50  PHP 1,500  €20, and negatives as -₱5 or (₱5). The symbol typed is kept.
  const symT = /^[-+(]*\s*(PHP|[$₱€£¥])/i.exec(t)?.[1];
  const sym = symT ? (/^php$/i.test(symT) ? '₱' : symT) : null;
  const tm = sym ? t.replace(/PHP\s?|[$₱€£¥]\s?/i, '$') : t;
  m = /^([-+]?)\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(tm) || /^\$?\(\$?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\)$/.exec(tm);
  if (m && tm.includes('$')) {
    const neg = tm.startsWith('-') || tm.startsWith('(') || tm.startsWith('$(');
    const digits = m.length === 4 ? m[2] : m[1];
    const frac = m.length === 4 ? m[3] : m[2];
    const symFmt = { sym: sym && sym !== '$' ? sym : undefined };
    const sameSym = (cur.sym || '$') === (sym || '$');
    return { raw: String((neg ? -1 : 1) * Number(`${digits.replace(/,/g, '')}${frac || ''}`)), fmt: ['currency', 'accounting'].includes(cur.nf) ? (sameSym ? null : symFmt) : { nf: 'currency', dp: frac ? 2 : 0, ...symFmt } };
  }
  // (500) is -500, as accountants write it.
  m = /^\((\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\)$/.exec(t);
  if (m) return { raw: String(-Number(`${m[1].replace(/,/g, '')}${m[2] || ''}`)), ...(m[1].includes(',') && (!cur.nf || cur.nf === 'general') ? { fmt: { nf: 'number', sep: true, dp: m[2] ? m[2].length - 1 : 0 } } : {}) };
  // A fraction typed with its whole part: 0 1/2, 2 3/4.
  m = /^([-+]?)(\d+) (\d+)\/(\d+)$/.exec(t);
  if (m && Number(m[4]) > 0) {
    const n = (Number(m[2]) + Number(m[3]) / Number(m[4])) * (m[1] === '-' ? -1 : 1);
    return { raw: String(n), fmt: cur.nf === 'fraction' ? null : { nf: 'fraction' } };
  }
  // A month and day without a year (1/2): that date this year, like Excel.
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (m && cur.nf === 'fraction' && Number(m[2]) > 0) return { raw: String(Number(m[1]) / Number(m[2])) }; // a Fraction cell takes 1/2 as ½
  if (m) {
    const mo = Number(m[1]); const d = Number(m[2]); const y = new Date().getFullYear();
    if (mo >= 1 && mo <= 12 && d >= 1 && new Date(Date.UTC(y, mo - 1, d)).getUTCMonth() === mo - 1) return { raw: String(dateToSerial(y, mo, d)), fmt: DATE_FORMATS.has(cur.nf) ? null : { nf: 'shortDate' } };
    return { raw: s };
  }
  m = /^([-+]?)(\d{1,3}(?:,\d{3})+)(\.\d+)?$/.exec(t);
  if (m) return { raw: String(Number(`${m[1]}${m[2].replace(/,/g, '')}${m[3] || ''}`)), fmt: cur.nf && cur.nf !== 'general' ? null : { nf: 'number', sep: true, dp: m[3] ? m[3].length - 1 : 0 } };
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return { raw: t.replace(/^\+/, '') };
  if (!/^\d+$/.test(t)) {
    const info = {};
    const d = parseDateText(t, info);
    if (d != null && !Number.isNaN(d)) {
      // The format Excel gives each kind of entry: 5-Mar → d-mmm, Mar-2024 → mmm-yy, 5 PM → h:mm AM/PM, 25:00 → [h]:mm:ss.
      const KIND_FMT = { time: { nf: 'time' }, dm: { nf: 'custom', code: 'd-mmm' }, my: { nf: 'custom', code: 'mmm-yy' }, ampm: { nf: 'custom', code: 'h:mm AM/PM' }, elapsed: { nf: 'custom', code: '[h]:mm:ss' } };
      const keep = DATE_FORMATS.has(cur.nf) || (cur.nf === 'custom' && isDateCode(cur.code));
      return { raw: String(d), fmt: keep ? null : KIND_FMT[info.kind] || { nf: 'shortDate' } };
    }
  }
  if (/^(true|false)$/i.test(t)) return { raw: t.toUpperCase() };
  return { raw: s };
}

/** The text an editor shows for a stored value (dates as dates, percentages with %, …). */
export function editText(raw, f = {}) {
  if (raw == null) return '';
  const s = String(raw);
  if (f.q) return `'${s}`; // typed with a leading apostrophe: shown with it, as in Excel's formula bar
  if (s[0] === '=' || f.nf === 'text') return s;
  const n = Number(s);
  if (s.trim() === '' || Number.isNaN(n)) return s;
  if (f.nf === 'percent') return `${Number((n * 100).toPrecision(12))}%`;
  if (f.nf === 'custom' && isDateCode(f.code) && n >= 0 && n < 1 && !hasDatePart(f)) return display(n, { nf: 'time' }).text; // a time of day (h:mm AM/PM)
  if (f.nf === 'custom' && isDateCode(f.code)) { const d = serialToDate(n); return `${d.m}/${d.d}/${d.y}${n % 1 ? ` ${display(n, { nf: 'time' }).text}` : ''}`; }
  if (f.nf === 'shortDate' || f.nf === 'longDate') { const d = serialToDate(n); return `${d.m}/${d.d}/${d.y}${n % 1 ? ` ${display(n, { nf: 'time' }).text}` : ''}`; }
  if (f.nf === 'time') return display(n, { nf: 'time' }).text;
  if (f.nf === 'dateTime') { const d = serialToDate(n); return `${d.m}/${d.d}/${d.y} ${display(n, { nf: 'time' }).text}`; }
  return s;
}

/* ---------------- Excel format codes ---------------- */

const zeros = (dp) => (dp ? `.${'0'.repeat(clampDp(dp))}` : '');
/** Format → xlsx number format: { id } for built-ins or { code } for custom ones. */
export function toExcelFormat(f = {}) {
  const nf = f.nf || 'general';
  const dp = f.dp ?? NUMBER_FORMATS.find((x) => x.key === nf)?.dp ?? 0;
  switch (nf) {
    case 'custom': return f.code ? { code: f.code } : { id: 0 };
    case 'number': return f.sep ? { code: `#,##0${zeros(dp)}` } : dp === 0 ? { id: 1 } : dp === 2 ? { id: 2 } : { code: `0${zeros(dp)}` };
    case 'comma': return { code: `_(* #,##0${zeros(dp)}_);_(* (#,##0${zeros(dp)});_(* "-"??_);_(@_)` };
    case 'currency': { const q = `"${f.sym || '$'}"`; return { code: `${q}#,##0${zeros(dp)}` }; }
    case 'accounting': { const q = `"${f.sym || '$'}"`; return { code: `_(${q}* #,##0${zeros(dp)}_);_(${q}* (#,##0${zeros(dp)});_(${q}* "-"??_);_(@_)` }; }
    case 'percent': return dp === 0 ? { id: 9 } : dp === 2 ? { id: 10 } : { code: `0${zeros(dp)}%` };
    case 'scientific': return dp === 2 ? { id: 11 } : { code: `0${zeros(dp)}E+00` };
    case 'fraction': return { id: 12 };
    case 'shortDate': return { id: 14 };
    case 'longDate': return { code: 'dddd, mmmm d, yyyy' };
    case 'time': return { id: 19 };
    case 'dateTime': return { id: 22 };
    case 'text': return { id: 49 };
    default: return f.dp != null ? { code: `0${zeros(f.dp)}` } : { id: 0 };
  }
}

const BUILTIN = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 44: '_("$"* #,##0.00_)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 49: '@' };
/** xlsx number format (built-in id and/or code) → the closest format here. */
export function fromExcelFormat(id, code) {
  const near = nearestFormat(id, code);
  // Kept as the file has it when the nearest built-in format would show the values differently (dd/mm/yyyy,
  // [h]:mm timesheets, red negatives, thousands as "K"…): what Excel shows is what you see here, and it's saved back.
  const src = code ?? BUILTIN[id];
  if (src && !/^general$/i.test(src) && src !== '@' && !sameDisplay(src, near)) return { nf: 'custom', code: src };
  return near;
}
const SAMPLES = [1234.5678, -1234.5678, 0, 0.25, 46000.75, 1.5, 7];
function sameDisplay(code, near) {
  try {
    return SAMPLES.every((v) => {
      const a = formatWith(v, code);
      const d = display(v, near || {});
      // Spacing and the accounting symbol's place at the cell's edge don't count as a difference.
      const norm = (x) => String(x).replace(/\s+/g, '');
      return norm(a) === norm(`${d.prefix || ''}${d.text}`);
    });
  } catch { return true; }
}
function nearestFormat(id, code) {
  const src = code ?? BUILTIN[id] ?? '';
  // The currency symbol: "₱", [$₱-3409] (Excel's locale form), \₱, a bare symbol, or "PHP".
  const symMatch = /\[\$([^\]-]+)(?:-[^\]]*)?\]/.exec(src) || /"\s*(PHP|[$₱€£¥])\s*"/i.exec(src) || /([₱€£¥])/.exec(src);
  const sym = symMatch ? (/^php$/i.test(symMatch[1].trim()) ? '₱' : symMatch[1].trim()) : null;
  const c = src.replace(/\[\$[^\]]*\]/g, '$').replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, (q) => (/[$₱€£¥]|PHP/i.test(q) ? '$' : '')).replace(/\\?[₱€£¥]/g, '$');
  if (!c || /^general$/i.test(c)) return null;
  if (c === '@') return { nf: 'text' };
  const dec = (/0\.(0+)/.exec(c)?.[1] || '').length;
  if (/[dy]/i.test(c) && /h/i.test(c)) return { nf: 'dateTime' };
  if (/[dy]/i.test(c) || (/m/i.test(c) && !/[0#]/.test(c) && !/h/i.test(c))) return { nf: /dddd|mmmm/i.test(c) ? 'longDate' : 'shortDate' };
  if (/[hs]/i.test(c) && !/[0#]/.test(c.replace(/\.0+/, ''))) return { nf: 'time' };
  if (c.includes('%')) return { nf: 'percent', dp: dec };
  if (/E\+/i.test(c)) return { nf: 'scientific', dp: dec };
  if (c.includes('?/?')) return { nf: 'fraction' };
  if (c.includes('$')) return { nf: /\*/.test(c) ? 'accounting' : 'currency', dp: dec, ...(sym && sym !== '$' ? { sym } : {}) };
  if (/_\(\*/.test(c)) return { nf: 'comma', dp: dec };
  if (/[0#]/.test(c)) return { nf: 'number', dp: dec, ...(c.includes(',') ? { sep: true } : {}) };
  return null;
}
