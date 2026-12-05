// A small namespace-aware XML reader for .pptx parts (no DOM needed, so import also runs in Node tests).
// It returns a DOM-like tree with the parts of the DOM API the importer uses: nodeType, localName, tagName,
// namespaceURI, getAttribute(NS), children, childNodes, firstElementChild, textContent, getElementsByTagName(NS),
// and also `start` / `end` (offsets in the source), so an element's original XML can be copied unchanged (outerXml).

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const unescapeXml = (s) => (s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return m; } }
  return ENT[e] ?? m;
}));

class XText {
  constructor(value, parent) { this.nodeType = 3; this.nodeValue = value; this.parentNode = parent; }
  get textContent() { return this.nodeValue; }
}

class XElement {
  constructor(name, parent) {
    this.nodeType = 1; this.tagName = name; this.nodeName = name; this.parentNode = parent;
    const i = name.indexOf(':');
    this.prefix = i > 0 ? name.slice(0, i) : null;
    this.localName = i > 0 ? name.slice(i + 1) : name;
    this.attrs = new Map(); // qualified name → value
    this.ns = parent?.ns || { xml: 'http://www.w3.org/XML/1998/namespace' };
    this.childNodes = [];
    this.start = 0; this.end = 0;
  }
  get namespaceURI() { return this.ns[this.prefix || ''] || null; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstElementChild() { return this.childNodes.find((n) => n.nodeType === 1) || null; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  getAttributeNS(uri, local) {
    for (const [k, v] of this.attrs) {
      const i = k.indexOf(':');
      if (i < 0) { if (!uri && k === local) return v; continue; }
      if (k.slice(i + 1) === local && this.ns[k.slice(0, i)] === uri) return v;
    }
    return null;
  }
  getElementsByTagName(name) {
    const out = [];
    const walk = (el) => { for (const c of el.childNodes) if (c.nodeType === 1) { if (name === '*' || c.tagName === name) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  getElementsByTagNameNS(uri, local) {
    const out = [];
    const walk = (el) => { for (const c of el.childNodes) if (c.nodeType === 1) { if ((local === '*' || c.localName === local) && (uri === '*' || c.namespaceURI === uri)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
}

class XDocument extends XElement {
  constructor(src) { super('#document', null); this.nodeType = 9; this.src = src; }
  get documentElement() { return this.firstElementChild; }
}

/** Parse XML text. Damaged markup is read as far as it goes, and the document's `broken` says what was wrong (else undefined). */
export function parseXml(src) {
  const text = String(src || '');
  const doc = new XDocument(text);
  let cur = doc;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { const t = text.slice(i); if (cur !== doc && t) cur.childNodes.push(new XText(unescapeXml(t), cur)); break; }
    if (lt > i && cur !== doc) cur.childNodes.push(new XText(unescapeXml(text.slice(i, lt)), cur));
    const c1 = text[lt + 1];
    if (c1 === '?') { const e = text.indexOf('?>', lt); i = e < 0 ? n : e + 2; continue; }
    if (c1 === '!') {
      if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt); i = e < 0 ? n : e + 3; continue; }
      if (text.startsWith('<![CDATA[', lt)) { const e = text.indexOf(']]>', lt); const v = text.slice(lt + 9, e < 0 ? n : e); if (cur !== doc) cur.childNodes.push(new XText(v, cur)); i = e < 0 ? n : e + 3; continue; }
      const e = text.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; // DOCTYPE
    }
    if (c1 === '/') {
      const e = text.indexOf('>', lt);
      const name = text.slice(lt + 2, e < 0 ? n : e).trim();
      // close up to the matching element (tolerates a stray close tag)
      let el = cur;
      while (el && el !== doc && el.tagName !== name) el = el.parentNode;
      if (el && el !== doc) { if (el !== cur) doc.broken = 'mismatched tags'; el.end = e < 0 ? n : e + 1; cur = el.parentNode; } else doc.broken = 'a stray closing tag';
      i = e < 0 ? n : e + 1;
      continue;
    }
    // start tag: read the name, then attributes (values may contain '>')
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(text[j])) j++;
    const el = new XElement(text.slice(lt + 1, j), cur);
    el.start = lt;
    const local = {};
    let self = false;
    for (;;) {
      while (j < n && /\s/.test(text[j])) j++;
      if (j >= n) break;
      if (text[j] === '>') { j++; break; }
      if (text[j] === '/' && text[j + 1] === '>') { self = true; j += 2; break; }
      let k = j;
      while (k < n && !/[\s=/>]/.test(text[k])) k++;
      const an = text.slice(j, k);
      j = k;
      while (j < n && /\s/.test(text[j])) j++;
      let val = '';
      if (text[j] === '=') {
        j++;
        while (j < n && /\s/.test(text[j])) j++;
        const q = text[j];
        if (q === '"' || q === "'") { const e = text.indexOf(q, j + 1); val = text.slice(j + 1, e < 0 ? n : e); j = e < 0 ? n : e + 1; } else { let e = j; while (e < n && !/[\s>]/.test(text[e])) e++; val = text.slice(j, e); j = e; }
      }
      if (!an) { j++; continue; }
      val = unescapeXml(val);
      el.attrs.set(an, val);
      if (an === 'xmlns') local[''] = val;
      else if (an.startsWith('xmlns:')) local[an.slice(6)] = val;
    }
    if (Object.keys(local).length) el.ns = { ...el.ns, ...local };
    cur.childNodes.push(el);
    if (self) el.end = j; else cur = el;
    i = j;
  }
  // unclosed elements end at the end of the text
  for (let el = cur; el && el !== doc; el = el.parentNode) if (!el.end) el.end = n;
  // A cut-off or damaged part (unclosed elements, no root, several roots): readers check `broken` before trusting it.
  if (cur !== doc) doc.broken = 'the part is cut off';
  else if (doc.children.length !== 1) doc.broken = doc.children.length ? 'more than one root element' : 'no root element';
  return doc;
}

/** The element's original markup (the exact source text, so unknown content survives a round trip). */
export function outerXml(el) {
  let root = el;
  while (root.parentNode) root = root.parentNode;
  return root.src ? root.src.slice(el.start, el.end) : '';
}

/** Namespace declarations in scope for an element, as { prefix: uri } (prefix '' is the default namespace). */
export const nsOf = (el) => ({ ...(el?.ns || {}) });
