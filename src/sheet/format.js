// Cell number formats (display), typed-input recognition, and the Excel format codes they map to.
import { formatGeneral, isErr, serialToDate, parseDateText, dateToSerial, parsed } from './formula';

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
];
export const DATE_FORMATS = new Set(['shortDate', 'longDate', 'time', 'dateTime']);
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
  const nf = f.nf || 'general';
  const dp = f.dp ?? NUMBER_FORMATS.find((x) => x.key === nf)?.dp ?? 0;
  // Dates and times can't be negative (or past 9999): Excel fills the cell with #.
  if (DATE_FORMATS.has(nf) && (v < 0 || v >= 2958466)) return { text: '########', align: 'right' };
  // A negative number that rounds to zero at the decimals shown is shown without its minus sign (-0.0001 → 0.00).
  const shown = nf === 'percent' ? v * 100 : v;
  if (v < 0 && ['number', 'comma', 'currency', 'accounting', 'percent'].includes(nf) && Number(Math.abs(shown).toFixed(dp)) === 0) v = 0;
  else if (v < 0 && nf === 'general' && f.dp != null && Number(Math.abs(v).toFixed(f.dp)) === 0) v = 0;
  switch (nf) {
    case 'number': return { text: grouped(v, dp, !!f.sep), align: 'right' };
    case 'comma': return { text: v < 0 ? `(${grouped(-v, dp)})` : grouped(v, dp), align: 'right' };
    case 'currency': return { text: `${v < 0 ? '-' : ''}$${grouped(Math.abs(v), dp)}`, align: 'right' };
    case 'accounting': return { text: v === 0 ? '-' : v < 0 ? `(${grouped(-v, dp)})` : `${grouped(v, dp)} `, align: 'right', prefix: '$' };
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
export function autoDateFormat(raw) {
  if (typeof raw !== 'string' || raw[0] !== '=') return null;
  const kind = (n) => {
    if (!n) return null;
    if (n.t === 'fn') return DATE_FNS[n.name] || null;
    if (n.t === 'un' && n.op === '+') return kind(n.a);
    if (n.t === 'bin' && n.op === '+') { const a = kind(n.a); const b = kind(n.b); return a && b ? null : a || b; }
    if (n.t === 'bin' && n.op === '-') return kind(n.b) ? null : kind(n.a);
    return null;
  };
  const k = kind(parsed(raw.slice(1)));
  return k ? { nf: k } : null;
}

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
function parseTyped(s, cur) {
  if (cur.nf === 'text') return { raw: s };
  const t = s.trim();
  let m = /^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?%$/.exec(t);
  if (m) return { raw: String(Number(`${m[1]}${m[2].replace(/,/g, '')}${m[3] || ''}`) / 100), fmt: cur.nf === 'percent' ? null : { nf: 'percent', dp: (m[3] || '.').length - 1 } };
  m = /^([-+]?)\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(t) || /^\$?\(\$?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\)$/.exec(t);
  if (m && t.includes('$')) {
    const neg = t.startsWith('-') || t.startsWith('(') || t.startsWith('$(');
    const digits = m.length === 4 ? m[2] : m[1];
    const frac = m.length === 4 ? m[3] : m[2];
    return { raw: String((neg ? -1 : 1) * Number(`${digits.replace(/,/g, '')}${frac || ''}`)), fmt: ['currency', 'accounting'].includes(cur.nf) ? null : { nf: 'currency', dp: frac ? 2 : 0 } };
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
    const d = parseDateText(t);
    if (d != null && !Number.isNaN(d)) {
      const timeOnly = d < 1 && /:/.test(t);
      return { raw: String(d), fmt: DATE_FORMATS.has(cur.nf) ? null : { nf: timeOnly ? 'time' : 'shortDate' } };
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
  if (f.nf === 'shortDate' || f.nf === 'longDate') { const d = serialToDate(n); return `${d.m}/${d.d}/${d.y}${n % 1 ? ` ${display(n, { nf: 'time' }).text}` : ''}`; }
  if (f.nf === 'time') return display(n, { nf: 'time' }).text;
  if (f.nf === 'dateTime') { const d = serialToDate(n); return `${d.m}/${d.d}/${d.y} ${display(n, { nf: 'time' }).text}`; }
  return s;
}

/* ---------------- Excel format codes ---------------- */

const zeros = (dp) => (dp ? `.${'0'.repeat(dp)}` : '');
/** Format → xlsx number format: { id } for built-ins or { code } for custom ones. */
export function toExcelFormat(f = {}) {
  const nf = f.nf || 'general';
  const dp = f.dp ?? NUMBER_FORMATS.find((x) => x.key === nf)?.dp ?? 0;
  switch (nf) {
    case 'number': return f.sep ? { code: `#,##0${zeros(dp)}` } : dp === 0 ? { id: 1 } : dp === 2 ? { id: 2 } : { code: `0${zeros(dp)}` };
    case 'comma': return { code: `_(* #,##0${zeros(dp)}_);_(* (#,##0${zeros(dp)});_(* "-"??_);_(@_)` };
    case 'currency': return { code: `"$"#,##0${zeros(dp)}` };
    case 'accounting': return { code: `_("$"* #,##0${zeros(dp)}_);_("$"* (#,##0${zeros(dp)});_("$"* "-"??_);_(@_)` };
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
  const c = (code ?? BUILTIN[id] ?? '').replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, (q) => (q.includes('$') ? '$' : ''));
  if (!c || /^general$/i.test(c)) return null;
  if (c === '@') return { nf: 'text' };
  const dec = (/0\.(0+)/.exec(c)?.[1] || '').length;
  if (/[dy]/i.test(c) && /h/i.test(c)) return { nf: 'dateTime' };
  if (/[dy]/i.test(c) || (/m/i.test(c) && !/[0#]/.test(c) && !/h/i.test(c))) return { nf: /dddd|mmmm/i.test(c) ? 'longDate' : 'shortDate' };
  if (/[hs]/i.test(c) && !/[0#]/.test(c.replace(/\.0+/, ''))) return { nf: 'time' };
  if (c.includes('%')) return { nf: 'percent', dp: dec };
  if (/E\+/i.test(c)) return { nf: 'scientific', dp: dec };
  if (c.includes('?/?')) return { nf: 'fraction' };
  if (c.includes('$') || c.includes('€') || c.includes('£')) return { nf: /\*/.test(c) ? 'accounting' : 'currency', dp: dec };
  if (/_\(\*/.test(c)) return { nf: 'comma', dp: dec };
  if (/[0#]/.test(c)) return { nf: 'number', dp: dec, ...(c.includes(',') ? { sep: true } : {}) };
  return null;
}
