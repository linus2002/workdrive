export const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;

export function formatSize(bytes) {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

let DATE_MODE = 'relative';
let TIME_ZONE = null; // IANA zone chosen in Settings; null = the browser's own
let LOCALE = 'en-US'; // follows the app language (set by i18n/index.js), so dates read "Hoy" / "Kahapon" / "27 nov"
export const setDateMode = (m) => { DATE_MODE = m || 'relative'; };
export const setTimeZone = (z) => {
  try { TIME_ZONE = z ? (new Intl.DateTimeFormat('en-US', { timeZone: z }), z) : null; } catch { TIME_ZONE = null; }
};
export const setDateLocale = (l) => { LOCALE = l || 'en-US'; fmtCache.clear(); };

const fmtCache = new Map();
const fmt = (kind, opts) => {
  const key = kind + JSON.stringify(opts);
  if (!fmtCache.has(key)) {
    const Ctor = kind === 'rel' ? Intl.RelativeTimeFormat : Intl.DateTimeFormat;
    fmtCache.set(key, new Ctor(LOCALE, opts));
  }
  return fmtCache.get(key);
};
const cap = (s) => s.charAt(0).toLocaleUpperCase(LOCALE) + s.slice(1);

/** A Date whose local getters (getDate, getHours, …) show `ts` as seen in the chosen time zone. */
function zoned(ts) {
  if (!TIME_ZONE) return new Date(ts);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return new Date(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
}
const timeOf = (d) => fmt('dt', { hour: 'numeric', minute: '2-digit' }).format(d);
const dayWord = (n) => cap(fmt('rel', { numeric: 'auto' }).format(n, 'day')); // "Today" / "Yesterday" in the app language

/** "Today" / "Yesterday" / a localized date (no time) — for group headings. */
export function formatDay(ts) {
  if (!ts) return '—';
  const d = zoned(ts), now = zoned(Date.now());
  if (d.toDateString() === now.toDateString()) return dayWord(0);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return dayWord(-1);
  return fmt('dt', { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(d);
}

export function formatDate(ts) {
  if (!ts) return '—';
  const d = zoned(ts), now = zoned(Date.now());
  if (DATE_MODE === 'absolute') return fmt('dt', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  const diff = (Date.now() - ts) / 1000;
  if (diff >= 0 && diff < 60) return cap(fmt('rel', { numeric: 'auto' }).format(0, 'second'));
  if (diff >= 0 && diff < 3600) return fmt('rel', { numeric: 'always', style: 'short' }).format(-Math.floor(diff / 60), 'minute');
  const time = timeOf(d);
  if (d.toDateString() === now.toDateString()) return `${dayWord(0)}, ${time}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `${dayWord(-1)}, ${time}`;
  return fmt('dt', { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined }).format(d);
}

/** A month as chart axes show it, in the app's language: "Feb 26" (en), "feb 26" (es). */
export const formatMonth = (ts) => fmt('dt', { month: 'short', year: '2-digit' }).format(new Date(ts));

export function formatDateTime(ts) {
  if (!ts) return '—';
  const d = zoned(ts);
  return `${fmt('dt', { month: 'short', day: 'numeric', year: 'numeric' }).format(d)} · ${timeOf(d)}`;
}

export function splitName(name) {
  const i = name.lastIndexOf('.');
  if (i <= 0) return [name, ''];
  return [name.slice(0, i), name.slice(i + 1).toLowerCase()];
}

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Timestamp -> 'YYYY-MM-DD' in the Settings time zone (else the browser's) (what <input type="date"> expects). */
export const toDateInput = (ts) => {
  if (!ts) return '';
  const d = zoned(ts); // the day as seen in the Settings time zone, same as the dates shown in lists
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 'YYYY-MM-DD' from a date input -> the end of that day in local time (null when empty). */
export const fromDateInput = (str, { endOfDay = true } = {}) => {
  if (!str) return null;
  const [y, m, d] = str.split('-').map(Number);
  if (!y || !m || !d) return null;
  const wall = endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 0).getTime() : new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  return wall - (zoned(wall).getTime() - wall); // that wall-clock time in the Settings time zone
};

/** For a date field that can't be in the past: an error message for 'YYYY-MM-DD', or null when it's fine/empty. */
export const pastDateError = (str) => {
  if (!str) return null;
  const ts = fromDateInput(str);
  if (!ts) return 'Enter a valid date';
  return ts < Date.now() ? 'Choose today or a later date' : null;
};
