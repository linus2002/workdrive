// Structural checks for a written .pptx package (what makes PowerPoint report "needs repair"): every part has a
// content type, every relationship points at a part that exists, every r:id used in a part is one of its
// relationships, XML is well formed with declared prefixes, required parts exist, ids are unique and in range, and
// the main elements are in schema order. checkPackage(entries) → [problem text] (empty when the package is fine).
import { parseXml } from './xml';
import { resolveTarget, NS_R } from './pptxParts';

/** Strict well-formedness: tags nest and close, attributes are unique, prefixes are declared. Returns an error or null. */
export function xmlError(text) {
  const stack = [];
  const scopes = [{ xml: true, xmlns: true }];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<|&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
  let m;
  let roots = 0;
  while ((m = re.exec(text))) {
    if (m[0] === '<') return `stray "<" at ${m.index}`;
    if (m[0][0] === '&') return `bad entity at ${m.index}`;
    if (!m[2]) continue;
    const [, close, name, attrText, self] = m;
    if (close) {
      const top = stack.pop();
      scopes.pop();
      if (top !== name) return `</${name}> closes <${top}>`;
      continue;
    }
    if (!stack.length) { roots += 1; if (roots > 1) return 'more than one root element'; }
    const seen = new Set();
    const scope = { ...scopes[scopes.length - 1] };
    const attrs = [...attrText.matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)];
    for (const [, an] of attrs) {
      if (seen.has(an)) return `duplicate attribute ${an} on <${name}>`;
      seen.add(an);
      if (an.startsWith('xmlns:')) scope[an.slice(6)] = true;
    }
    const pre = (q) => (q.includes(':') ? q.split(':')[0] : null);
    for (const q of [name, ...attrs.map((a) => a[1]).filter((a) => a !== 'xmlns' && !a.startsWith('xmlns:'))]) {
      const p = pre(q);
      if (p && !scope[p]) return `undeclared prefix "${p}" on <${name}>`;
    }
    if (self) continue;
    stack.push(name);
    scopes.push(scope);
  }
  if (stack.length) return `<${stack[stack.length - 1]}> is not closed`;
  if (!roots) return 'no root element';
  return null;
}

const ORDER = {
  sld: ['cSld', 'clrMapOvr', 'transition', 'AlternateContent', 'timing', 'extLst'],
  presentation: ['sldMasterIdLst', 'notesMasterIdLst', 'handoutMasterIdLst', 'sldIdLst', 'sldSz', 'notesSz', 'smartTags', 'embeddedFontLst', 'custShowLst', 'photoAlbum', 'custDataLst', 'kinsoku', 'defaultTextStyle', 'modifyVerifier', 'extLst'],
  cSld: ['bg', 'spTree', 'custDataLst', 'controls', 'extLst'],
  sp: ['nvSpPr', 'spPr', 'style', 'txBody', 'extLst'],
  pic: ['nvPicPr', 'blipFill', 'spPr', 'style', 'extLst'],
  cxnSp: ['nvCxnSpPr', 'spPr', 'style', 'extLst'],
  grpSp: ['nvGrpSpPr', 'grpSpPr'],
  spPr: ['xfrm', 'custGeom', 'prstGeom', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'ln', 'effectLst', 'effectDag', 'scene3d', 'sp3d', 'extLst'],
  nvPr: ['ph', 'audioCd', 'wavAudioFile', 'audioFile', 'videoFile', 'quickTimeFile', 'custDataLst', 'extLst'],
  pPr: ['lnSpc', 'spcBef', 'spcAft', 'buClrTx', 'buClr', 'buSzTx', 'buSzPct', 'buSzPts', 'buFontTx', 'buFont', 'buNone', 'buAutoNum', 'buChar', 'buBlip', 'tabLst', 'defRPr', 'extLst'],
  rPr: ['ln', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'effectLst', 'effectDag', 'highlight', 'uLnTx', 'uLn', 'uFillTx', 'uFill', 'latin', 'ea', 'cs', 'sym', 'hlinkClick', 'hlinkMouseOver', 'rtl', 'extLst'],
  cm: ['pos', 'text', 'extLst'],
  transition: ['blinds', 'checker', 'circle', 'dissolve', 'comb', 'cover', 'cut', 'diamond', 'fade', 'newsflash', 'plus', 'pull', 'push', 'random', 'randomBar', 'split', 'strips', 'wedge', 'wheel', 'wipe', 'zoom', 'prism', 'flip', 'gallery', 'morph', 'vortex', 'switch', 'ripple', 'honeycomb', 'doors', 'window', 'ferris', 'conveyor', 'pan', 'glitter', 'warp', 'flythrough', 'flash', 'shred', 'reveal', 'wheelReverse', 'sndAc', 'extLst'],
  showPr: ['present', 'browse', 'kiosk', 'sldAll', 'sldRg', 'custShow', 'penClr', 'extLst'],
};
const MAIN_PARENTS = { sp: 'p', pic: 'p', cxnSp: 'p', grpSp: 'p', sld: 'p', presentation: 'p', cSld: 'p', cm: 'p', transition: 'p', showPr: 'p', nvPr: 'p', spPr: 'p', pPr: 'a', rPr: 'a' };

/** Child elements out of schema order inside a part ("<p:sp>: spPr before nvSpPr"). */
function orderProblems(doc, path) {
  const out = [];
  const walk = (el) => {
    const rule = ORDER[el.localName];
    if (rule && el.prefix === MAIN_PARENTS[el.localName]) {
      let at = -1;
      for (const c of el.children) {
        const i = rule.indexOf(c.localName);
        if (i < 0) continue;
        if (i < at) { out.push(`${path}: <${el.tagName}> has <${c.tagName}> out of order`); break; }
        at = i;
      }
    }
    if (el.localName === 'Fallback') return; // a fallback repeats the choice's ids
    el.children.forEach(walk);
  };
  walk(doc.documentElement);
  return out;
}

/** Problems in a package given as [{ path, data: string | Uint8Array }]. */
export function checkPackage(entries) {
  const problems = [];
  const text = (e) => (typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data));
  const files = new Map(entries.map((e) => [e.path, e]));
  const ctEntry = files.get('[Content_Types].xml');
  if (!ctEntry) return ['[Content_Types].xml is missing'];
  const ct = parseXml(text(ctEntry));
  const defaults = new Map(); const overrides = new Map();
  for (const el of ct.documentElement.children) {
    if (el.localName === 'Default') defaults.set(el.getAttribute('Extension').toLowerCase(), el.getAttribute('ContentType'));
    if (el.localName === 'Override') overrides.set(el.getAttribute('PartName').replace(/^\//, ''), el.getAttribute('ContentType'));
  }
  for (const p of overrides.keys()) if (!files.has(p)) problems.push(`content type for a part that doesn't exist: ${p}`);
  for (const [path, e] of files) {
    if (path === '[Content_Types].xml') continue;
    if (!overrides.has(path) && !defaults.has(path.split('.').pop().toLowerCase())) problems.push(`no content type: ${path}`);
    if (/\.(xml|rels)$/.test(path)) { const err = xmlError(text(e)); if (err) problems.push(`${path}: ${err}`); }
  }
  for (const req of ['ppt/presentation.xml', 'docProps/core.xml', 'docProps/app.xml', '_rels/.rels']) if (!files.has(req)) problems.push(`required part missing: ${req}`);
  const typeOf = (p) => overrides.get(p) || defaults.get(p.split('.').pop().toLowerCase()) || '';
  // relationships
  const relsOf = new Map();
  for (const [path, e] of files) {
    if (!/(^|\/)_rels\/[^/]*\.rels$/.test(path)) continue;
    const owner = path === '_rels/.rels' ? '' : path.replace(/_rels\/([^/]+)\.rels$/, '$1');
    if (owner && !files.has(owner)) problems.push(`relationships for a part that doesn't exist: ${path}`);
    const ids = new Set();
    const list = [];
    for (const r of parseXml(text(e)).getElementsByTagName('*').filter((x) => x.localName === 'Relationship')) {
      const id = r.getAttribute('Id');
      if (ids.has(id)) problems.push(`${path}: duplicate relationship id ${id}`);
      ids.add(id);
      const ext = r.getAttribute('TargetMode') === 'External';
      const target = ext ? r.getAttribute('Target') : owner ? resolveTarget(owner, r.getAttribute('Target')) : r.getAttribute('Target').replace(/^\//, '');
      if (!ext && !files.has(target)) problems.push(`${path}: ${id} points at a missing part ${target}`);
      list.push({ id, type: r.getAttribute('Type'), target, ext });
    }
    relsOf.set(owner, list);
  }
  // reachable from the package root
  const seen = new Set();
  const visit = (p) => { if (seen.has(p)) return; seen.add(p); for (const r of relsOf.get(p) || []) if (!r.ext) visit(r.target); };
  visit('');
  for (const path of files.keys()) if (!/_rels\//.test(path) && path !== '[Content_Types].xml' && !seen.has(path)) problems.push(`part not reachable from the package: ${path}`);
  // parts: r:ids, ids, order
  const presRels = relsOf.get('ppt/presentation.xml') || [];
  for (const [path, e] of files) {
    if (!/\.xml$/.test(path) || /_rels\//.test(path) || path === '[Content_Types].xml') continue;
    const doc = parseXml(text(e));
    if (!doc.documentElement) continue;
    const mine = new Set((relsOf.get(path) || []).map((r) => r.id));
    const walk = (el) => {
      for (const [k, v] of el.attrs) {
        const i = k.indexOf(':');
        if (i > 0 && el.ns[k.slice(0, i)] === NS_R && v && !mine.has(v)) problems.push(`${path}: ${k}="${v}" is not one of its relationships`);
      }
      el.children.forEach(walk);
    };
    walk(doc.documentElement);
    const t = typeOf(path);
    if (/presentationml\.(slide|slideLayout|slideMaster|notesSlide|notesMaster)\+xml/.test(t)) {
      const ids = [];
      const collect = (el) => { if (el.localName === 'Fallback') return; if (el.localName === 'cNvPr') ids.push(el.getAttribute('id')); el.children.forEach(collect); };
      collect(doc.documentElement);
      const dup = ids.find((x, n) => ids.indexOf(x) !== n);
      if (dup) problems.push(`${path}: shape id ${dup} is used twice`);
      problems.push(...orderProblems(doc, path));
    }
    if (path === 'ppt/presentation.xml') {
      problems.push(...orderProblems(doc, path));
      const sld = doc.getElementsByTagName('*').filter((x) => x.localName === 'sldId' && x.prefix === 'p');
      const sIds = sld.map((x) => Number(x.getAttribute('id')));
      if (sIds.some((x) => !(x >= 256 && x < 2147483648))) problems.push('slide ids must be between 256 and 2147483647');
      if (new Set(sIds).size !== sIds.length) problems.push('slide ids are not unique');
      if (!sld.length) problems.push('the presentation has no slides');
      const masters = doc.getElementsByTagName('*').filter((x) => x.localName === 'sldMasterId');
      if (!masters.length) problems.push('the presentation has no slide master');
      const big = masters.map((x) => Number(x.getAttribute('id')));
      for (const m of masters) {
        const r = presRels.find((x) => x.id === m.getAttributeNS(NS_R, 'id'));
        const mdoc = r && files.get(r.target) && parseXml(text(files.get(r.target)));
        if (!mdoc) continue;
        mdoc.getElementsByTagName('*').filter((x) => x.localName === 'sldLayoutId').forEach((x) => big.push(Number(x.getAttribute('id'))));
        if (!(relsOf.get(r.target) || []).some((x) => /\/theme$/.test(x.type))) problems.push(`${r.target}: a slide master needs a theme`);
      }
      if (big.some((x) => !(x >= 2147483648))) problems.push('master and layout ids must be 2147483648 or more');
      if (new Set(big).size !== big.length) problems.push('master and layout ids are not unique');
    }
  }
  return problems;
}
