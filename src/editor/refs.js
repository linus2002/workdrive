// References tab rules (no React): citation styles and sources, the text of generated tables (contents,
// figures, index, authorities). The editor puts the generated blocks in the document;
// this module only decides what they say.

export const CITE_STYLES = { apa: 'APA', mla: 'MLA', chicago: 'Chicago', harvard: 'Harvard', ieee: 'IEEE' };
export const SOURCE_TYPES = { book: 'Book', article: 'Journal Article', web: 'Web site', report: 'Report' };
export const CAPTION_LABELS = ['Figure', 'Table', 'Equation'];
export const TA_CATEGORIES = ['Cases', 'Statutes', 'Other Authorities', 'Rules', 'Treatises', 'Regulations', 'Constitutional Provisions'];
export const BIBLIO_TITLES = [['Bibliography', 'Bibliography'], ['References', 'References'], ['Works Cited', 'Works Cited']];

const FIELDS = ['type', 'author', 'title', 'year', 'publisher', 'city', 'journal', 'volume', 'pages', 'url', 'tag'];
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Sources as stored with the document: plain short strings only. */
export function validSources(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const s of list.slice(0, 300)) {
    if (!s || typeof s !== 'object' || !/^[\w-]{1,40}$/.test(s.id || '') || seen.has(s.id)) continue;
    seen.add(s.id);
    const o = { id: s.id };
    for (const k of FIELDS) if (s[k] != null && s[k] !== '') o[k] = String(s[k]).replace(/[\r\n]+/g, ' ').slice(0, k === 'url' ? 500 : 300);
    if (!SOURCE_TYPES[o.type]) o.type = 'book';
    if (s.placeholder) o.placeholder = true;
    out.push(o);
  }
  return out;
}

export const newId = (p = 's') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** "Smith, Jane; Doe, John" (or "Jane Smith; John Doe") → [{ last, first }]. */
export function authorsOf(text) {
  return String(text || '').split(/;| and /).map((a) => a.trim()).filter(Boolean).map((a) => {
    if (a.includes(',')) { const [last, ...rest] = a.split(','); return { last: last.trim(), first: rest.join(',').trim() }; }
    const parts = a.split(/\s+/);
    return { last: parts.pop(), first: parts.join(' ') };
  });
}
const initials = (first) => first.split(/[\s-]+/).filter(Boolean).map((n) => `${n[0].toUpperCase()}.`).join(' ');
// comma2: a comma before the last name even with only two ("Smith, J., & Doe, J." in APA; "Smith, Jane, and John Doe" in MLA).
const joinList = (xs, and, comma2 = false) => (xs.length <= 1 ? xs.join('') : xs.length === 2 ? `${xs[0]}${comma2 ? ',' : ''} ${and} ${xs[1]}` : `${xs.slice(0, -1).join(', ')}, ${and} ${xs[xs.length - 1]}`);

/** The author part of an in-text citation. */
function leadOf(src) {
  const a = authorsOf(src.author);
  if (!a.length) return src.title || 'Anonymous';
  if (a.length > 2) return `${a[0].last} et al.`;
  return a.map((x) => x.last).join(' & ');
}

/** In-text citation, e.g. "(Smith, 2020)" in APA or "[3]" in IEEE (n = the source's number in citation order). */
export function citeText(src, style, n) {
  if (!src) return '(Source missing)';
  if (src.placeholder) return `(${src.tag || 'Placeholder'})`;
  const lead = leadOf(src);
  const y = src.year || 'n.d.';
  switch (style) {
    case 'mla': return `(${lead.replace(' & ', ' and ')}${src.pages ? ` ${src.pages}` : ''})`;
    case 'chicago': return `(${lead.replace(' & ', ' and ')} ${y})`;
    case 'harvard': return `(${lead.replace(' & ', ' and ')} ${y})`;
    case 'ieee': return `[${n}]`;
    default: return `(${lead}, ${y})`;
  }
}

/** One bibliography entry as HTML (titles in italics). */
export function biblioEntry(src, style, n) {
  if (src.placeholder) return `${esc(src.tag || 'Placeholder')} — placeholder: add this source’s details in Manage Sources.`;
  const a = authorsOf(src.author);
  const y = esc(src.year || 'n.d.');
  const t = esc(src.title || 'Untitled');
  const article = src.type === 'article';
  const container = article ? `<i>${esc(src.journal || 'Journal')}</i>` : '';
  const pub = esc(src.publisher || '');
  const city = esc(src.city || '');
  const url = src.url ? ` ${esc(src.url)}` : '';
  const where = [city, pub].filter(Boolean).join(': ');
  switch (style) {
    case 'mla': {
      const names = a.length ? `${esc(joinList(a.map((x, i) => (i ? `${x.first} ${x.last}`.trim() : [x.last, x.first].filter(Boolean).join(', '))), 'and', true))}. ` : '';
      return article
        ? `${names}“${t}.” ${container}${src.volume ? `, vol. ${esc(src.volume)}` : ''}, ${y}${src.pages ? `, pp. ${esc(src.pages)}` : ''}.${url}`
        : `${names}<i>${t}</i>. ${pub ? `${pub}, ` : ''}${y}.${url}`;
    }
    case 'chicago': {
      const names = a.length ? `${esc(joinList(a.map((x, i) => (i ? `${x.first} ${x.last}`.trim() : [x.last, x.first].filter(Boolean).join(', '))), 'and', true))}. ` : '';
      return article
        ? `${names}${y}. “${t}.” ${container} ${esc(src.volume || '')}${src.pages ? `: ${esc(src.pages)}` : ''}.${url}`
        : `${names}${y}. <i>${t}</i>.${where ? ` ${where}.` : ''}${url}`;
    }
    case 'harvard': {
      const names = a.length ? `${esc(joinList(a.map((x) => `${x.last}, ${initials(x.first)}`.replace(/, $/, '')), 'and'))} ` : '';
      return article
        ? `${names}(${y}) ‘${t}’, ${container}${src.volume ? `, ${esc(src.volume)}` : ''}${src.pages ? `, pp. ${esc(src.pages)}` : ''}.${url}`
        : `${names}(${y}) <i>${t}</i>.${where ? ` ${where}.` : ''}${url}`;
    }
    case 'ieee': {
      const names = a.length ? `${esc(joinList(a.map((x) => `${initials(x.first)} ${x.last}`.trim()), 'and'))}, ` : '';
      return article
        ? `[${n}] ${names}“${t},” ${container}${src.volume ? `, vol. ${esc(src.volume)}` : ''}${src.pages ? `, pp. ${esc(src.pages)}` : ''}, ${y}.${url}`
        : `[${n}] ${names}<i>${t}</i>. ${where ? `${where}, ` : ''}${y}.${url}`;
    }
    default: { // APA
      const names = a.length ? `${esc(joinList(a.map((x) => `${x.last}, ${initials(x.first)}`.replace(/, $/, '')), '&', true))} ` : '';
      return article
        ? `${names}(${y}). ${t}. ${container}${src.volume ? `, <i>${esc(src.volume)}</i>` : ''}${src.pages ? `, ${esc(src.pages)}` : ''}.${url}`
        : `${names}(${y}). <i>${t}</i>.${pub ? ` ${pub}.` : ''}${url}`;
    }
  }
}

/** Sort key for a bibliography (IEEE keeps citation order). */
export const sortKey = (src) => `${authorsOf(src.author)[0]?.last || src.title || src.tag || ''}`.toLowerCase();

export function toRoman(n) {
  const map = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  let v = n;
  for (const [k, r] of map) while (v >= k) { out += r; v -= k; }
  return out;
}

