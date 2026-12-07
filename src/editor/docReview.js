// Review tab for documents (no React): tracked changes in the page (<ins class="rev-ins"> / <del class="rev-del">),
// accepting and rejecting them, the accessibility and grammar checks, and Compare (a word-level redline).
import { contrast } from '../sheet/review';

export const MARKUP_VIEWS = { all: 'All Markup', simple: 'Simple Markup', none: 'No Markup', original: 'Original' };
export const PROTECT_MODES = {
  none: 'No restrictions',
  tracked: 'Tracked changes',
  comments: 'Comments',
  readonly: 'No changes (Read only)',
};
export const LANGUAGES = [
  ['en-US', 'English (United States)'], ['en-GB', 'English (United Kingdom)'], ['en-AU', 'English (Australia)'], ['es-ES', 'Spanish (Spain)'],
  ['es-MX', 'Spanish (Mexico)'], ['fr-FR', 'French (France)'], ['de-DE', 'German (Germany)'], ['it-IT', 'Italian (Italy)'], ['pt-BR', 'Portuguese (Brazil)'],
  ['nl-NL', 'Dutch (Netherlands)'], ['fil-PH', 'Filipino'], ['ja-JP', 'Japanese'], ['zh-CN', 'Chinese (Simplified)'], ['ko-KR', 'Korean'], ['hi-IN', 'Hindi'],
];

const REV = 'ins.rev-ins, del.rev-del';
export const revisionsIn = (root) => [...root.querySelectorAll(REV)];

/** A tracked-change element for `author` at time `at`. */
export function revEl(doc, kind, author, at = Date.now()) {
  const el = doc.createElement(kind === 'ins' ? 'ins' : 'del');
  el.className = kind === 'ins' ? 'rev-ins' : 'rev-del';
  el.setAttribute('data-author', author);
  el.setAttribute('data-at', String(at));
  return el;
}

/**
 * Track a deletion of `range`: text the same author inserted (and hasn't been accepted) really goes; anything else is
 * wrapped in <del> and stays visible as struck through. Returns the node to put the caret beside (or null).
 */
export function trackDelete(range, author, root) {
  if (range.collapsed) return null;
  const doc = root.ownerDocument;
  // Split partly selected text so whole text nodes can be wrapped.
  let start = range.startContainer; let startOff = range.startOffset; let end = range.endContainer; let endOff = range.endOffset;
  // Split the start first; when both ends are in the same text node, the end moves into the new node.
  if (start.nodeType === 3 && startOff > 0 && startOff < start.nodeValue.length) {
    const tail = start.splitText(startOff);
    if (end === start) { end = tail; endOff -= startOff; }
    start = tail; startOff = 0;
  }
  if (end.nodeType === 3 && endOff > 0 && endOff < end.nodeValue.length) end.splitText(endOff);
  const r = doc.createRange();
  try { r.setStart(start, startOff); r.setEnd(end, end.nodeType === 3 ? Math.min(endOff, end.nodeValue.length) : endOff); } catch { return null; }
  const items = [];
  const w = doc.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.currentNode; n; n = w.nextNode()) {
    if (!r.intersectsNode(n)) continue;
    if (n.nodeType === 3) {
      if (!n.nodeValue) continue;
      // Only fully covered text nodes (partial ones were split above).
      const nr = doc.createRange(); nr.selectNodeContents(n);
      if (r.compareBoundaryPoints(Range.START_TO_START, nr) > 0 || r.compareBoundaryPoints(Range.END_TO_END, nr) < 0) continue;
      items.push(n);
    } else if (n.tagName === 'IMG') items.push(n);
  }
  let last = null; let first = null;
  for (const n of items) {
    if (!root.contains(n)) continue;
    if (n.parentElement?.closest('del.rev-del')) { last = n.parentElement.closest('del.rev-del'); first = first || last; continue; }
    if (n.parentElement?.closest('[contenteditable="false"]') && n.parentElement.closest('[contenteditable="false"]') !== root) continue;
    const own = n.parentElement?.closest('ins.rev-ins');
    if (own && own.getAttribute('data-author') === author) {
      const mark = doc.createTextNode(''); n.before(mark);
      n.remove();
      if (!own.textContent && !own.querySelector('img')) { own.before(mark); own.remove(); }
      last = mark; first = first || mark;
      continue;
    }
    const prev = n.previousSibling;
    const next = n.nextSibling;
    const mine = (x) => x?.nodeType === 1 && x.matches('del.rev-del') && x.getAttribute('data-author') === author;
    let del;
    // Join a neighbouring deletion by the same person (Backspace after Backspace makes one struck-through run).
    if (mine(prev)) { del = prev; del.append(n); } else if (mine(next)) { del = next; del.prepend(n); } else {
      del = revEl(doc, 'del', author); n.before(del); del.append(n);
    }
    last = del; first = first || del;
  }
  return { first, last };
}

/** Accept (keep the change) or reject (undo it) one tracked change. */
export function settle(el, accept) {
  const keep = el.matches('ins.rev-ins') ? accept : !accept;
  // The outermost block (table, list, paragraph…) inserted as a whole while tracking, if any.
  let block = null;
  for (let b = el.parentElement?.closest('.rev-block'); b; b = b.parentElement?.closest('.rev-block')) block = b;
  if (keep) el.replaceWith(...el.childNodes); else el.remove();
  if (!block?.isConnected) return;
  if (block.querySelector('ins.rev-ins')) return; // other insertions in it are still waiting
  const empty = !block.textContent.replace(/[\s\u200B\u00A0]/g, '') && !block.querySelector('img, svg, hr, iframe, video, [contenteditable="false"]');
  // Rejected: the whole inserted table / list goes, not just its text (no empty table left behind).
  if (!accept && empty) { block.remove(); return; }
  block.classList.remove('rev-block');
  block.querySelectorAll('.rev-block').forEach((b) => b.classList.remove('rev-block'));
  if (!block.classList.length) block.removeAttribute('class');
}

/**
 * Mark freshly inserted nodes as a tracked insertion by `author`: inline content is wrapped in one <ins>; in blocks,
 * the contents of each paragraph, list item and table cell are wrapped (an <ins> may not hold a table row or list
 * item). Returns the nodes as they now stand in the document (an inline node may have become its <ins>).
 */
export function markInserted(nodes, author, doc = document) {
  const at = Date.now();
  const LEAF = /^(P|H[1-6]|LI|TD|TH|BLOCKQUOTE|PRE|FIGCAPTION|DT|DD)$/;
  const CONTAINER = /^(TABLE|THEAD|TBODY|TFOOT|TR|UL|OL|DL|DIV|FIGURE|SECTION)$/;
  const wrapChildren = (el) => {
    if (!el.childNodes.length || el.closest('ins.rev-ins')) return;
    const ins = revEl(doc, 'ins', author, at);
    ins.append(...el.childNodes);
    el.append(ins);
  };
  const visit = (n) => {
    if (n.nodeType !== 1) return;
    if (LEAF.test(n.tagName) && ![...n.children].some((k) => LEAF.test(k.tagName) || CONTAINER.test(k.tagName))) { wrapChildren(n); return; }
    if (CONTAINER.test(n.tagName) || LEAF.test(n.tagName)) { [...n.children].forEach(visit); return; }
    wrapChildren(n);
  };
  const inline = nodes.filter((n) => n.nodeType === 3 || (n.nodeType === 1 && !LEAF.test(n.tagName) && !CONTAINER.test(n.tagName)));
  if (inline.length === nodes.length && nodes.length && nodes[0].parentNode) {
    const ins = revEl(doc, 'ins', author, at);
    nodes[0].parentNode.insertBefore(ins, nodes[0]);
    ins.append(...nodes);
    return [ins];
  }
  // Whole blocks inserted (a table, a list…): marked, so rejecting their contents removes the block too.
  nodes.forEach((n) => { if (n.nodeType === 1 && (CONTAINER.test(n.tagName) || LEAF.test(n.tagName))) n.classList.add('rev-block'); });
  nodes.forEach(visit);
  return nodes;
}

/** Plain-text summary of a revision for the Reviewing Pane. */
export const revText = (el) => (el.textContent || (el.querySelector('img') ? '[picture]' : '')).replace(/\s+/g, ' ').trim();

/* ---------------- Accessibility ---------------- */

const VAGUE = /^(click here|here|link|this link|more|read more|this|url|website)$/i;
/** Check Accessibility for a document body. Each issue: { level, title, why, el, fix? }. */
export function docAccessibility(root) {
  const out = [];
  root.querySelectorAll('img').forEach((img, i) => {
    const alt = (img.getAttribute('alt') || '').trim();
    if (!alt || /^(picture|image|img|screenshot|untitled)(\.\w+)?$/i.test(alt) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(alt)) {
      out.push({ level: 'error', group: 'Missing alternative text', title: `Picture ${i + 1}`, why: 'Alternative text helps people who use screen readers understand what the picture shows.', el: img, fix: 'alt' });
    }
    if (img.matches('.wrap-left,.wrap-right,.wrap-behind,.wrap-front')) out.push({ level: 'warning', group: 'Object not inline', title: alt || `Picture ${i + 1}`, why: 'Objects that text wraps around are hard for screen readers to follow. Put the picture in line with text.', el: img, fix: 'inline' });
  });
  root.querySelectorAll('table').forEach((t, i) => {
    if (t.classList.contains('label-sheet')) return;
    if (!t.rows[0]?.querySelector('th')) out.push({ level: 'error', group: 'Missing table header', title: `Table ${i + 1}`, why: 'A header row tells screen readers what each column holds.', el: t, fix: 'header' });
    if (t.querySelector('td[colspan],td[rowspan],th[colspan],th[rowspan]')) out.push({ level: 'warning', group: 'Merged or split cells', title: `Table ${i + 1}`, why: 'Merged cells make tables hard to navigate with a screen reader.', el: t });
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const t = a.textContent.trim();
    if (!a.closest('.doc-toc,.doc-tof,.fn-ref,.en-ref,.fn-note') && (VAGUE.test(t) || /^(https?:\/\/|www\.)\S+$/i.test(t))) out.push({ level: 'warning', group: 'Unclear hyperlink text', title: t.slice(0, 50), why: 'Link text should say where the link goes, not just “click here” or the address.', el: a, fix: 'link' });
  });
  let prev = 0;
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    const lv = Number(h.tagName[1]);
    if (prev && lv > prev + 1) out.push({ level: 'warning', group: 'Skipped heading levels', title: h.textContent.trim().slice(0, 50) || `Heading ${lv}`, why: `Heading ${lv} follows heading ${prev}. Use heading levels in order so the outline makes sense.`, el: h });
    if (!h.textContent.trim()) out.push({ level: 'warning', group: 'Empty heading', title: `Heading ${lv}`, why: 'An empty heading is read out as a blank heading.', el: h });
    prev = lv;
  });
  root.querySelectorAll('[style*="color"]').forEach((el) => {
    const c = /(?:^|;)\s*color:\s*(#[0-9a-f]{6}|rgb\([^)]*\))/i.exec(el.getAttribute('style') || '')?.[1];
    if (!c || !el.textContent.trim()) return;
    const hex = c.startsWith('#') ? c : `#${c.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
    const bgRaw = el.closest('[style*="background"]')?.style.backgroundColor;
    const bg = bgRaw ? `#${(bgRaw.match(/\d+/g) || [255, 255, 255]).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : '#ffffff';
    if (contrast(hex, bg) < 4.5) out.push({ level: 'warning', group: 'Hard-to-read text contrast', title: el.textContent.trim().slice(0, 50), why: 'The text colour is too close to its background for many readers.', el });
  });
  let blanks = 0; let reported = false;
  [...root.children].forEach((b) => {
    if (b.tagName === 'P' && !b.textContent.trim() && !b.querySelector('img')) { blanks += 1; if (blanks >= 3 && !reported) { out.push({ level: 'warning', group: 'Repeated blank characters', title: 'Empty paragraphs', why: 'Several empty paragraphs in a row are read out one by one. Use paragraph spacing instead.', el: b }); reported = true; } } else blanks = 0;
  });
  const words = (root.textContent.match(/\S+/g) || []).length;
  if (words > 400 && !root.querySelector('h1,h2,h3')) out.push({ level: 'tip', group: 'No headings', title: 'Document', why: 'Headings help everyone find their way around a long document.', el: root.firstElementChild });
  return out;
}

/* ---------------- Grammar (a few dependable checks) ---------------- */

/** Simple grammar issues in a paragraph's text: [{ start, end, text, kind, message, suggestions }]. */
export function grammarIn(text) {
  const out = [];
  const push = (m, kind, message, suggestions) => out.push({ start: m.index, end: m.index + m[0].length, text: m[0], kind, message, suggestions });
  for (const m of text.matchAll(/\b(\w+)\s+\1\b/gi)) if (!/^\d+$/.test(m[1]) && !/^(that|had|is|ha|bye|no|yes|very|so)$/i.test(m[1])) push(m, 'Repeated word', `“${m[1]}” is repeated.`, [m[1]]);
  for (const m of text.matchAll(/\S( {2,})(?=\S)/g)) out.push({ start: m.index + 1, end: m.index + 1 + m[1].length, text: m[1], kind: 'Spacing', message: 'There are extra spaces between words.', suggestions: [' '] });
  for (const m of text.matchAll(/(?:^|[.!?]\s+)([a-z])(\w*)/g)) {
    const at = m.index + m[0].length - m[1].length - m[2].length;
    out.push({ start: at, end: at + m[1].length + m[2].length, text: m[1] + m[2], kind: 'Capitalization', message: 'Sentences usually start with a capital letter.', suggestions: [m[1].toUpperCase() + m[2]] });
  }
  for (const m of text.matchAll(/(?<=\s|^)i(?=\s|[’']|$)/g)) push(m, 'Capitalization', '“I” is always a capital letter.', ['I']);
  for (const m of text.matchAll(/\b(a)\s+([aeiou]\w+)/gi)) if (!/^(u[bcfhjkqrstn]|eu|one|once|uni|use|usu)/i.test(m[2])) push(m, 'Article', `Use “an” before a word that starts with a vowel sound.`, [`${m[1] === 'A' ? 'An' : 'an'} ${m[2]}`]);
  for (const m of text.matchAll(/ ([,.;:!?])/g)) out.push({ start: m.index, end: m.index + 2, text: m[0], kind: 'Punctuation', message: 'There’s a space before the punctuation.', suggestions: [m[1]] });
  return out.sort((a, b) => a.start - b.start);
}

/* ---------------- Compare ---------------- */

const tokens = (s) => s.match(/\s+|[\p{L}\p{N}'’-]+|[^\s\p{L}\p{N}]/gu) || [];
function lcs(a, b) {
  const n = a.length; const m = b.length;
  if (n * m > 4e6) return null; // too big to compare word by word
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push(['=', a[i]]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['-', a[i]]); i++; } else { ops.push(['+', b[j]]); j++; }
  }
  while (i < n) ops.push(['-', a[i++]]);
  while (j < m) ops.push(['+', b[j++]]);
  return ops;
}
const escT = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Compare two texts (one paragraph per line) word by word. Returns { html, ins, del }: paragraphs with
 * tracked insertions / deletions by `author`, ready to accept or reject.
 */
export function compareTexts(original, revised, author = 'Compare', at = Date.now()) {
  const pa = original.split('\n'); const pb = revised.split('\n');
  const paras = lcs(pa, pb) || [...pa.map((x) => ['-', x]), ...pb.map((x) => ['+', x])];
  const attr = `data-author="${escT(author)}" data-at="${at}"`;
  let ins = 0; let del = 0;
  const html = [];
  // Pair a deleted paragraph with the inserted one after it, so edits within a paragraph show word by word.
  for (let k = 0; k < paras.length; k++) {
    const [op, text] = paras[k];
    if (op === '=') { html.push(`<p>${escT(text) || '<br>'}</p>`); continue; }
    if (op === '-' && paras[k + 1]?.[0] === '+') {
      const words = lcs(tokens(text), tokens(paras[k + 1][1])) || [['-', text], ['+', paras[k + 1][1]]];
      let out = '';
      for (const [o, t] of words) {
        if (o === '=') out += escT(t);
        else if (o === '+') { out += `<ins class="rev-ins" ${attr}>${escT(t)}</ins>`; ins += 1; } else { out += `<del class="rev-del" ${attr}>${escT(t)}</del>`; del += 1; }
      }
      html.push(`<p>${out.replace(/<\/(ins|del)><\1 class="rev-\1" [^>]*>/g, '')}</p>`);
      k += 1;
      continue;
    }
    if (op === '+') { html.push(`<p><ins class="rev-ins" ${attr}>${escT(text) || '<br>'}</ins></p>`); ins += 1; } else { html.push(`<p><del class="rev-del" ${attr}>${escT(text) || ' '}</del></p>`); del += 1; }
  }
  return { html: html.join(''), ins, del };
}
