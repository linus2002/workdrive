import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bold, Italic, Underline, Strikethrough, Subscript, Superscript, Baseline, Highlighter, PaintBucket, RemoveFormatting, CaseSensitive,
  AArrowUp, AArrowDown, List, ListOrdered, ListTree, IndentDecrease, IndentIncrease, ArrowDownAZ, Pilcrow, AlignLeft, AlignCenter,
  AlignRight, AlignJustify, ChevronsUpDown, Square, Search, Replace, MousePointer2, ClipboardPaste, Scissors, Copy, Paintbrush, Undo2,
  Redo2, Table, Image as ImageIcon, Link, Unlink, Minus, SeparatorHorizontal, CalendarDays, Omega, Scan, RectangleVertical,
  RectangleHorizontal, File as FileIcon, FileDown, Printer, Save, ZoomIn, ZoomOut, ChevronDown, ChevronUp, X, Trash2, ArrowUpToLine,
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, Type, WholeWord,
} from 'lucide-react';
import { splitDoc, joinDoc, sanitizeHtml, docHtmlOf, PAGE_SIZES, MARGINS, pageInches, printDoc, htmlToDocx, PAGE_CSS, DEFAULT_FONT, DEFAULT_SIZE_PT } from './richText';
import { saveBlob } from '../utils/exporters';
import { keep, Btn, Group, Drop, MenuItem, Palette, Combo, useRibbonFit } from './ribbon';
import { imageToDataUrl } from './images';

/* ---------------- Constants ---------------- */

const FONTS = ['Aptos', 'Aptos Display', 'Arial', 'Arial Black', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel',
  'Courier New', 'Franklin Gothic Medium', 'Garamond', 'Georgia', 'Impact', 'Lucida Console', 'Palatino Linotype', 'Poppins', 'Segoe UI', 'Tahoma',
  'Times New Roman', 'Trebuchet MS', 'Verdana'];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
const STYLES = [
  { key: 'normal', label: 'Normal', tag: 'p', cls: '' },
  { key: 'nospacing', label: 'No Spacing', tag: 'p', cls: 'no-spacing' },
  { key: 'h1', label: 'Heading 1', tag: 'h1', cls: '' },
  { key: 'h2', label: 'Heading 2', tag: 'h2', cls: '' },
  { key: 'h3', label: 'Heading 3', tag: 'h3', cls: '' },
  { key: 'title', label: 'Title', tag: 'p', cls: 'doc-title' },
  { key: 'subtitle', label: 'Subtitle', tag: 'p', cls: 'doc-subtitle' },
  { key: 'quote', label: 'Quote', tag: 'p', cls: 'doc-quote' },
  { key: 'intense', label: 'Intense Quote', tag: 'p', cls: 'doc-intense' },
];
const BLOCK_SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div:not(.page-break)';
const BLOCK_TAGS = /^(P|H[1-6]|LI|BLOCKQUOTE|PRE|DIV|UL|OL|TABLE|HR)$/;
const SYMBOLS = ['©', '®', '™', '€', '£', '¥', '¢', '°', '±', '×', '÷', '≠', '≤', '≥', '≈', '∞', '§', '¶', '•', '…', '—', '–', '←', '→', '↑', '↓', '✓', '✗', '★', '☆', '♥', 'α', 'β', 'π', 'Σ', 'Ω', 'µ', '½', '¼', '¾'];

const HIGHLIGHTS = [['FFFF00', 'Yellow'], ['00FF00', 'Bright green'], ['00FFFF', 'Turquoise'], ['FF00FF', 'Pink'], ['0000FF', 'Blue'], ['FF0000', 'Red'],
  ['000080', 'Dark blue'], ['008080', 'Teal'], ['008000', 'Green'], ['800080', 'Violet'], ['800000', 'Dark red'], ['808000', 'Dark yellow'],
  ['808080', 'Gray 50%'], ['C0C0C0', 'Gray 25%'], ['000000', 'Black']];

let cssAdded = false;
/** The page's own styles (shared with the read-only view and printing) are added to the document once. */
export function usePageCss() {
  useEffect(() => {
    if (cssAdded || document.getElementById('wd-page-css')) { cssAdded = true; return; }
    const s = document.createElement('style');
    s.id = 'wd-page-css';
    s.textContent = PAGE_CSS;
    document.head.appendChild(s);
    cssAdded = true;
  }, []);
}

/* ---------------- Small helpers ---------------- */

const q = (cmd) => { try { return document.queryCommandState(cmd); } catch { return false; } };
const elOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement) || null;
const ptOfPx = (px) => Math.round(parseFloat(px) * 0.75 * 2) / 2;
const firstFont = (ff) => (ff || '').split(',')[0].replace(/['"]/g, '').trim();
const pxPerIn = 96;


/* ---------------- Editor ---------------- */

/**
 * Word-style editor for documents. `html` is the stored document (page setup + body) and is only read when the
 * editor opens; every change is reported through `onChange(html)`.
 */
export default function DocEditor({ html, onChange, name = 'Document', onSave, toast = () => {} }) {
  usePageCss();
  const ed = useRef(null);
  const pageRef = useRef(null);
  const canvasRef = useRef(null);
  const rangeRef = useRef(null);
  const hist = useRef({ stack: [], i: -1 });
  const typingTimer = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [setup, setSetupState] = useState(() => splitDoc(html).setup);
  const setupRef = useRef(setup);
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [marks, setMarks] = useState(false);
  const [fmt, setFmt] = useState({});
  const [counts, setCounts] = useState({ words: 0, chars: 0, pages: 1, page: 1 });
  const [histState, setHistState] = useState({ undo: false, redo: false });
  const [painter, setPainter] = useState(null); // { styles, sticky }
  const [selImg, setSelImg] = useState(null);
  const [fontColor, setFontColor] = useState('#C00000');
  const [hiColor, setHiColor] = useState('#FFFF00');
  const [shade, setShade] = useState('#FFFF00');
  const [find, setFind] = useState({ open: false, replace: false });
  const [link, setLink] = useState({ text: '', url: '' });
  const [tableHover, setTableHover] = useState([0, 0]);
  const fileInput = useRef(null);

  /* ----- Selection ----- */
  const inEditor = (node) => !!node && !!ed.current && ed.current.contains(node);
  const saveRange = () => {
    const sel = document.getSelection();
    if (sel?.rangeCount && inEditor(sel.getRangeAt(0).commonAncestorContainer)) rangeRef.current = sel.getRangeAt(0).cloneRange();
  };
  const restoreSel = () => {
    const el = ed.current;
    if (!el) return null;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    const sel = document.getSelection();
    const r = rangeRef.current && inEditor(rangeRef.current.commonAncestorContainer) ? rangeRef.current : null;
    if (r) { sel.removeAllRanges(); sel.addRange(r); }
    return sel.rangeCount ? sel.getRangeAt(0) : null;
  };
  const textOffset = (node, off) => {
    const r = document.createRange();
    r.selectNodeContents(ed.current);
    try { r.setEnd(node, off); } catch { return 0; }
    return r.toString().length;
  };
  // A position is kept both as a node path (exact, as long as the structure stays the same; empty paragraphs and
  // paragraph boundaries survive) and as a character offset (used when paragraphs were wrapped or moved).
  const pathOf = (node) => {
    const path = [];
    for (let n = node; n && n !== ed.current; n = n.parentNode) {
      if (!n.parentNode) return null;
      path.unshift([...n.parentNode.childNodes].indexOf(n));
    }
    return path;
  };
  const nodeAt = (path) => {
    let n = ed.current;
    for (const i of path || []) { n = n?.childNodes[i]; if (!n) return null; }
    return n;
  };
  const saveOffsets = () => {
    const sel = document.getSelection();
    const r = sel?.rangeCount ? sel.getRangeAt(0) : rangeRef.current;
    if (!r || !inEditor(r.commonAncestorContainer)) return null;
    return {
      text: [textOffset(r.startContainer, r.startOffset), textOffset(r.endContainer, r.endOffset)],
      path: [pathOf(r.startContainer), r.startOffset, pathOf(r.endContainer), r.endOffset],
    };
  };
  const pointAt = (n) => {
    const w = document.createTreeWalker(ed.current, NodeFilter.SHOW_TEXT);
    let left = n;
    let last = null;
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (left <= t.nodeValue.length) return [t, left];
      left -= t.nodeValue.length;
      last = t;
    }
    return last ? [last, last.nodeValue.length] : [ed.current, 0];
  };
  const restoreOffsets = (o, { byText = false } = {}) => {
    if (!o) return;
    const r = document.createRange();
    const len = (n) => (n.nodeType === 3 ? n.nodeValue.length : n.childNodes.length);
    const a0 = !byText && o.path?.[0] && nodeAt(o.path[0]);
    const b0 = !byText && o.path?.[2] && nodeAt(o.path[2]);
    let ok = false;
    if (a0 && b0 && o.path[1] <= len(a0) && o.path[3] <= len(b0)) {
      try { r.setStart(a0, o.path[1]); r.setEnd(b0, o.path[3]); ok = true; } catch { ok = false; }
    }
    if (!ok) {
      const [a, ao] = pointAt(o.text[0]);
      const [b, bo] = pointAt(o.text[1]);
      try { r.setStart(a, ao); r.setEnd(b, bo); } catch { return; }
    }
    const sel = document.getSelection();
    sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
  };

  /* ----- Change tracking & history ----- */
  const emit = useCallback(() => {
    if (!ed.current) return;
    onChangeRef.current?.(joinDoc(setupRef.current, ed.current.innerHTML));
  }, []);
  const syncHist = () => { const h = hist.current; setHistState({ undo: h.i > 0, redo: h.i < h.stack.length - 1 }); };
  const pushHistory = () => {
    const el = ed.current;
    if (!el) return;
    clearTimeout(typingTimer.current);
    typingTimer.current = 0;
    const h = hist.current;
    const snap = { html: el.innerHTML, sel: saveOffsets() };
    if (h.stack[h.i]?.html === snap.html) { h.stack[h.i].sel = snap.sel; return; }
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push(snap);
    if (h.stack.length > 300) h.stack.shift();
    h.i = h.stack.length - 1;
    syncHist();
  };
  const applySnap = (s) => {
    ed.current.innerHTML = s.html;
    ed.current.focus({ preventScroll: true });
    restoreOffsets(s.sel);
    setSelImg(null);
    emit();
    refresh();
    syncHist();
  };
  const undo = () => { if (typingTimer.current) pushHistory(); const h = hist.current; if (h.i > 0) { h.i -= 1; applySnap(h.stack[h.i]); } };
  const redo = () => { if (typingTimer.current) pushHistory(); const h = hist.current; if (h.i < h.stack.length - 1) { h.i += 1; applySnap(h.stack[h.i]); } };
  /** Call after any change made by a command. */
  const changed = () => { pushHistory(); emit(); refresh(); };

  /* ----- Formatting state for the ribbon ----- */
  const refreshFrame = useRef(0);
  const countTimer = useRef(0);
  const refresh = () => {
    cancelAnimationFrame(refreshFrame.current);
    refreshFrame.current = requestAnimationFrame(() => {
      const r = rangeRef.current;
      // The formatting shown is that of the first character selected (or just before the caret).
      let start = r?.startContainer;
      if (start?.nodeType === 1 && !r.collapsed && start.childNodes[r.startOffset]) start = start.childNodes[r.startOffset];
      while (start?.nodeType === 1 && !r.collapsed && start.firstChild && start.tagName !== 'IMG') start = start.firstChild;
      const el = elOf(start);
      if (!el || !inEditor(el)) return;
      const cs = getComputedStyle(el);
      const block = el.closest(BLOCK_SEL);
      const tag = block?.tagName.toLowerCase();
      const style = STYLES.find((s) => s.tag === tag && (s.cls ? block.classList.contains(s.cls) : !STYLES.some((x) => x.cls && block.classList.contains(x.cls))))?.key || (tag === 'li' ? 'list' : 'normal');
      const list = el.closest('ul,ol');
      setFmt({
        bold: q('bold'), italic: q('italic'), underline: q('underline'), strike: q('strikeThrough'), sub: q('subscript'), sup: q('superscript'),
        ul: list?.tagName === 'UL', ol: list?.tagName === 'OL',
        align: getComputedStyle(block || el).textAlign,
        font: firstFont(cs.fontFamily) || DEFAULT_FONT, size: ptOfPx(cs.fontSize) || DEFAULT_SIZE_PT,
        style, inTable: !!el.closest('td,th'), link: el.closest('a'),
        lineHeight: (block && block.style.lineHeight) || '',
      });
    });
    clearTimeout(countTimer.current);
    countTimer.current = setTimeout(updateCounts, 250);
  };
  const updateCounts = () => {
    const el = ed.current;
    const page = pageRef.current;
    if (!el || !page) return;
    const text = el.innerText.replace(/\u200B/g, '');
    const words = (text.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    // Measured on screen (zoomed), then scaled back to page units.
    const z = zoomRef.current;
    const ph = pageInches(setupRef.current).h * pxPerIn;
    const box = page.getBoundingClientRect();
    const pages = Math.max(1, Math.ceil((box.height / z - 2) / ph));
    let cur = 1;
    const r = rangeRef.current;
    if (r) {
      const rect = (r.getClientRects()[0] || elOf(r.startContainer)?.getBoundingClientRect());
      if (rect) cur = Math.min(pages, Math.max(1, Math.floor((rect.top - box.top) / (ph * z)) + 1));
    }
    setCounts({ words, chars: text.replace(/\s/g, '').length, charsAll: text.replace(/\n/g, '').length, pages, page: cur });
  };
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  /* ----- Mount ----- */
  useLayoutEffect(() => {
    const el = ed.current;
    const { body } = splitDoc(html);
    el.innerHTML = sanitizeHtml(body) || '<p><br></p>';
    if (!el.firstElementChild) el.innerHTML = '<p><br></p>';
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* old browsers */ }
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(el.firstElementChild || el, 0); r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
    hist.current = { stack: [{ html: el.innerHTML, sel: { text: [0, 0], path: null } }], i: 0 };
    // Small screens start zoomed to fit the page's width.
    const avail = (canvasRef.current?.clientWidth || 0) - 16;
    const pw = pageInches(setupRef.current).w * pxPerIn;
    if (avail > 0 && avail < pw) setZoom(Math.max(0.3, Math.floor((avail / pw) * 100) / 100));
    refresh();
    updateCounts();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the document is loaded once per editing session

  useEffect(() => {
    const onSel = () => { const before = rangeRef.current; saveRange(); if (rangeRef.current !== before) refresh(); };
    document.addEventListener('selectionchange', onSel);
    const el = ed.current;
    const onBefore = (e) => {
      if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); }
      if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); }
    };
    el.addEventListener('beforeinput', onBefore);
    return () => { document.removeEventListener('selectionchange', onSel); el.removeEventListener('beforeinput', onBefore); cancelAnimationFrame(refreshFrame.current); clearTimeout(countTimer.current); clearTimeout(typingTimer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Close menus on outside click / Escape.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!e.target.closest?.(`[data-menu="${menu}"]`)) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(null); ed.current?.focus({ preventScroll: true }); restoreSel(); } };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { updateCounts(); }, [setup, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Menus are placed in window coordinates under their button and kept inside the window, so a scrolled
  // (phone) ribbon can't clip them. Scrolling the ribbon or resizing closes the open menu.
  const rootRef = useRef(null);
  const ribbonRef = useRef(null);
  useRibbonFit(ribbonRef, tab);
  useLayoutEffect(() => {
    const anchor = menu && rootRef.current?.querySelector(`[data-menu="${menu}"]`);
    const pop = anchor?.querySelector('.wd-pop');
    if (!pop) return undefined;
    const a = anchor.getBoundingClientRect();
    const top = a.bottom + 4;
    Object.assign(pop.style, { position: 'fixed', top: `${top}px`, right: 'auto', maxHeight: `${Math.max(160, window.innerHeight - top - 12)}px` });
    const w = pop.offsetWidth;
    const alignRight = pop.classList.contains('wd-styles-pop');
    const left = alignRight ? a.right - w : a.left;
    pop.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
    const close = () => setMenu(null);
    const ribbon = rootRef.current.querySelector('.wd-ribbon');
    ribbon?.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
    return () => { ribbon?.removeEventListener('scroll', close); window.removeEventListener('resize', close); };
  }, [menu]);

  /* ----- Commands ----- */
  const exec = (cmd, val = null) => {
    if (!restoreSel()) return;
    pushHistory();
    document.execCommand('styleWithCSS', false, !['bold', 'italic', 'underline', 'strikeThrough'].includes(cmd));
    document.execCommand(cmd, false, val);
    saveRange();
    changed();
  };

  /** Wrap top-level loose text in paragraphs so block commands always have a paragraph to work on. */
  const ensureParagraphs = () => {
    const el = ed.current;
    const loose = [...el.childNodes].filter((n) => (n.nodeType === 3 && n.nodeValue.trim()) || (n.nodeType === 1 && !BLOCK_TAGS.test(n.tagName) && !n.classList.contains('page-break')));
    if (!loose.length) { if (!el.firstChild) el.innerHTML = '<p><br></p>'; return; }
    const off = saveOffsets();
    let p = null;
    for (const n of [...el.childNodes]) {
      const isLoose = loose.includes(n) || (n.nodeType === 3 && p);
      if (isLoose) { if (!p) { p = document.createElement('p'); n.before(p); } p.appendChild(n); } else p = null;
    }
    restoreOffsets(off, { byText: true });
  };

  /** The paragraphs (deepest block elements) the selection touches. */
  const selectedBlocks = () => {
    const r = restoreSel();
    if (!r) return [];
    ensureParagraphs();
    const r2 = document.getSelection().rangeCount ? document.getSelection().getRangeAt(0) : r;
    const start = elOf(r2.startContainer)?.closest(BLOCK_SEL);
    const all = [...ed.current.querySelectorAll(BLOCK_SEL)].filter((b) => r2.intersectsNode(b));
    const leaves = all.filter((b) => !all.some((o) => o !== b && b.contains(o)));
    const out = leaves.length ? leaves : start && inEditor(start) ? [start] : [];
    return out.filter((b) => b !== ed.current);
  };

  const blockOp = (fn) => {
    const off = saveOffsets();
    pushHistory();
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    blocks.forEach(fn);
    restoreOffsets(off);
    changed();
  };

  /** Apply inline CSS (and/or a class) to the selection, like Word's character formatting. */
  const applyInline = (styles, { cls, clearCls } = {}) => {
    const r = restoreSel();
    if (!r) return;
    pushHistory();
    const el = ed.current;
    const setOn = (span) => {
      for (const [k, v] of Object.entries(styles)) span.style.setProperty(k, v);
      if (cls) span.classList.add(cls);
    };
    const clearInside = (span) => span.querySelectorAll('[style],[class]').forEach((d) => {
      for (const k of Object.keys(styles)) d.style.removeProperty(k);
      if (clearCls) d.classList.remove(...clearCls);
      if (!d.getAttribute('style')) d.removeAttribute('style');
      if (!d.getAttribute('class')) d.removeAttribute('class');
    });
    if (r.collapsed) { // like Word: what you type next gets the formatting
      const span = document.createElement('span');
      setOn(span);
      span.textContent = '\u200B';
      r.insertNode(span);
      const nr = document.createRange();
      nr.setStart(span.firstChild, 1); nr.collapse(true);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
      rangeRef.current = nr.cloneRange();
      changed();
      return;
    }
    const MARK = 'wd-mark-font';
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontName', false, MARK);
    document.execCommand('styleWithCSS', false, true);
    const made = [];
    el.querySelectorAll(`font[face="${MARK}"]`).forEach((f) => {
      const span = document.createElement('span');
      if (f.getAttribute('style')) span.setAttribute('style', f.getAttribute('style'));
      span.append(...f.childNodes);
      clearInside(span);
      if (clearCls) span.classList.remove(...clearCls);
      setOn(span);
      f.replaceWith(span);
      made.push(span);
    });
    el.querySelectorAll('[style*="wd-mark-font"]').forEach((s) => { s.style.removeProperty('font-family'); clearInside(s); setOn(s); made.push(s); });
    made.forEach((s) => { if (!s.getAttribute('style')) s.removeAttribute('style'); if (!s.getAttribute('class')) s.removeAttribute('class'); });
    if (made.length) {
      const nr = document.createRange();
      const last = made[made.length - 1];
      nr.setStart(made[0], 0); nr.setEnd(last, last.childNodes.length);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
      rangeRef.current = nr.cloneRange();
    }
    changed();
  };

  const setFont = (f) => applyInline({ 'font-family': /\s/.test(f) ? `'${f}'` : f });
  const setSize = (v) => {
    const n = Math.round(Number(String(v).replace(/pt$/i, '')) * 2) / 2;
    if (!n || n < 1 || n > 1638) { toast('Enter a font size between 1 and 1638', { type: 'warning' }); return; }
    applyInline({ 'font-size': `${n}pt` });
  };
  const growFont = (dir) => {
    const cur = fmt.size || DEFAULT_SIZE_PT;
    const next = dir > 0 ? SIZES.find((s) => s > cur) || cur + 10 : [...SIZES].reverse().find((s) => s < cur) || Math.max(1, cur - 1);
    setSize(next);
  };

  const setStyle = (key) => {
    const st = STYLES.find((s) => s.key === key);
    if (!st) return;
    blockOp((b) => {
      if (b.tagName === 'LI') return; // list items keep their list
      let target = b;
      if (b.tagName.toLowerCase() !== st.tag) {
        target = document.createElement(st.tag);
        for (const a of ['style']) if (b.getAttribute(a)) target.setAttribute(a, b.getAttribute(a));
        target.append(...b.childNodes);
        b.replaceWith(target);
      }
      STYLES.forEach((s) => s.cls && target.classList.remove(s.cls));
      if (st.cls) target.classList.add(st.cls);
      if (!target.getAttribute('class')) target.removeAttribute('class');
      if (!target.firstChild) target.innerHTML = '<br>';
    });
  };

  const clearFormatting = () => {
    exec('removeFormat');
    blockOp((b) => { b.removeAttribute('style'); });
    setStyle('normal');
  };

  const changeCase = (mode) => {
    const r = restoreSel();
    if (!r || r.collapsed) { toast('Select the text to change its case', { type: 'info' }); return; }
    pushHistory();
    const off = saveOffsets();
    const w = document.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    const segs = [];
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (!r.intersectsNode(t)) continue;
      const s = t === r.startContainer ? r.startOffset : 0;
      const e = t === r.endContainer ? r.endOffset : t.nodeValue.length;
      if (e > s) segs.push({ t, s, e });
    }
    const whole = segs.map((g) => g.t.nodeValue.slice(g.s, g.e)).join('');
    let out = '';
    let sentenceStart = true;
    let wordStart = true;
    for (const c of whole) {
      const isL = /\p{L}/u.test(c);
      let n = c;
      if (mode === 'upper') n = c.toUpperCase();
      else if (mode === 'lower') n = c.toLowerCase();
      else if (mode === 'toggle') n = c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase();
      else if (mode === 'title') n = wordStart ? c.toUpperCase() : c.toLowerCase();
      else if (mode === 'sentence') n = isL && sentenceStart ? c.toUpperCase() : c.toLowerCase();
      if (n.length !== 1) n = c;
      out += n;
      if (isL) { sentenceStart = false; wordStart = false; } else { wordStart = /[\s\-–—/(]/.test(c) || wordStart && !/\p{N}/u.test(c); }
      if (/[.!?]/.test(c)) sentenceStart = true;
    }
    let i = 0;
    for (const g of segs) {
      const len = g.e - g.s;
      g.t.nodeValue = g.t.nodeValue.slice(0, g.s) + out.slice(i, i + len) + g.t.nodeValue.slice(g.e);
      i += len;
    }
    restoreOffsets(off);
    changed();
  };

  const indent = (dir) => {
    const r = restoreSel();
    if (!r) return;
    if (elOf(r.startContainer)?.closest('li')) { listLevel(dir); return; }
    blockOp((b) => {
      const cur = parseFloat(b.style.marginLeft) || 0; // points
      const next = Math.max(0, cur + dir * 36);
      if (next) b.style.marginLeft = `${next}pt`; else b.style.removeProperty('margin-left');
    });
  };

  /**
   * Run a structural change that moves paragraphs around, keeping the caret / selection on the same text.
   * (Moving nodes would collapse a live Range, so the end points are remembered as plain node + offset, and an
   * end point on a replaced block follows it to its replacement via `swap`.)
   */
  const keepSelection = (fn) => {
    const sel = document.getSelection();
    const r = sel.rangeCount ? sel.getRangeAt(0) : null;
    const pts = r ? [[r.startContainer, r.startOffset], [r.endContainer, r.endOffset]] : null;
    const swaps = new Map();
    fn((from, to) => swaps.set(from, to));
    if (!pts) return;
    const fix = ([n, o]) => (swaps.has(n) ? [swaps.get(n), Math.min(o, swaps.get(n).childNodes.length)] : [n, o]);
    const [[a, ao], [b, bo]] = pts.map(fix);
    if (!a.isConnected || !b.isConnected) return;
    const nr = document.createRange();
    try { nr.setStart(a, ao); nr.setEnd(b, bo); } catch { return; }
    sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
  };
  const retag = (el, tag, swap) => {
    const n = document.createElement(tag);
    if (el.getAttribute('style')) n.setAttribute('style', el.getAttribute('style'));
    n.append(...el.childNodes);
    if (!n.firstChild) n.innerHTML = '<br>';
    el.replaceWith(n);
    swap(el, n);
    return n;
  };

  /** Bullets / Numbering: turn paragraphs into a list, switch a list's kind, or turn list items back into paragraphs. */
  const listCmd = (ordered, type) => {
    const want = ordered ? 'OL' : 'UL';
    const blocks = selectedBlocks().filter((b) => b.tagName !== 'DIV' || !b.closest('td,th'));
    if (!blocks.length) return;
    pushHistory();
    keepSelection((swap) => {
      const items = blocks.filter((b) => b.tagName === 'LI');
      if (items.length === blocks.length) {
        const lists = [...new Set(items.map((li) => li.parentElement))];
        if (lists.every((l) => l.tagName === want) && !type) {
          // Same kind again: the items become paragraphs (the list is split around them).
          for (const li of items) {
            const list = li.parentElement;
            const after = [...list.children].slice([...list.children].indexOf(li) + 1);
            const p = retag(li, 'p', swap);
            list.after(p);
            if (after.length) { const rest = document.createElement(list.tagName); if (list.getAttribute('style')) rest.setAttribute('style', list.getAttribute('style')); rest.append(...after); p.after(rest); }
            if (!list.children.length) list.remove();
          }
          return;
        }
        for (const l of lists) {
          const nl = l.tagName === want ? l : retag(l, want.toLowerCase(), swap);
          if (type) nl.style.listStyleType = type; else nl.style.removeProperty('list-style-type');
          if (!nl.getAttribute('style')) nl.removeAttribute('style');
        }
        return;
      }
      // Paragraphs (and any list items among them) become items of one new list.
      let list = null;
      for (const b of blocks) {
        if (b.tagName === 'LI') continue;
        const li = document.createElement('li');
        const align = b.style.textAlign;
        li.append(...b.childNodes);
        if (!li.firstChild) li.innerHTML = '<br>';
        if (align) li.style.textAlign = align;
        if (!list || list.nextSibling !== b) {
          const prev = b.previousElementSibling;
          if (prev && prev.tagName === want && !type) list = prev;
          else { list = document.createElement(want.toLowerCase()); if (type) list.style.listStyleType = type; b.before(list); }
        }
        list.append(li);
        b.remove();
        swap(b, li);
      }
      const next = list?.nextElementSibling;
      if (next && next.tagName === list.tagName && next.getAttribute('style') === list.getAttribute('style')) { list.append(...next.children); next.remove(); }
    });
    changed();
  };

  /** Tab / Shift+Tab in a list: move items one level in or out (out of the top level turns them into paragraphs). */
  const listLevel = (dir) => {
    const items = selectedBlocks().filter((b) => b.tagName === 'LI');
    if (!items.length) return;
    pushHistory();
    keepSelection((swap) => {
      if (dir > 0) {
        for (const li of items) {
          const prev = li.previousElementSibling;
          if (!prev || prev.tagName !== 'LI') continue; // the first item can't go deeper than its list
          const parent = li.parentElement;
          let sub = [...prev.children].reverse().find((c) => c.tagName === 'UL' || c.tagName === 'OL');
          if (!sub) { sub = document.createElement(parent.tagName.toLowerCase()); prev.append(sub); }
          sub.append(li);
        }
      } else {
        for (const li of [...items].reverse()) {
          const list = li.parentElement;
          const parentLi = list.parentElement?.tagName === 'LI' ? list.parentElement : null;
          const after = [...list.children].slice([...list.children].indexOf(li) + 1);
          if (after.length) {
            let sub = [...li.children].reverse().find((c) => c.tagName === 'UL' || c.tagName === 'OL');
            if (!sub) { sub = document.createElement(list.tagName.toLowerCase()); li.append(sub); }
            sub.append(...after);
          }
          if (parentLi) parentLi.after(li);
          else {
            const p = retag(li, 'p', swap);
            list.after(p);
            const rest = [...p.children].find((c) => c.tagName === 'UL' || c.tagName === 'OL');
            if (rest) p.after(rest);
          }
          if (!list.children.length) list.remove();
        }
      }
    });
    changed();
  };

  const sortParas = (desc) => {
    const blocks = selectedBlocks();
    if (blocks.length < 2) { toast('Select two or more paragraphs or list items to sort', { type: 'info' }); return; }
    const parent = blocks[0].parentElement;
    if (!blocks.every((b) => b.parentElement === parent)) { toast('Select paragraphs at the same level to sort them', { type: 'info' }); return; }
    pushHistory();
    const sorted = [...blocks].sort((a, b) => a.textContent.trim().localeCompare(b.textContent.trim(), undefined, { numeric: true, sensitivity: 'base' }) * (desc ? -1 : 1));
    const anchor = document.createComment('');
    blocks[0].before(anchor);
    sorted.forEach((b) => anchor.before(b));
    anchor.remove();
    const r = document.createRange();
    r.setStartBefore(sorted[0]); r.setEndAfter(sorted[sorted.length - 1]);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
    changed();
  };

  const setBorders = (kind) => blockOp((b) => {
    const target = b.closest('td,th') && b.tagName !== 'LI' ? b : b;
    ['top', 'right', 'bottom', 'left'].forEach((s) => target.style.removeProperty(`border-${s}`));
    target.style.removeProperty('padding');
    const sides = { bottom: ['bottom'], top: ['top'], left: ['left'], right: ['right'], outside: ['top', 'right', 'bottom', 'left'], none: [] }[kind] || [];
    sides.forEach((s) => target.style.setProperty(`border-${s}`, '1px solid #000'));
    if (sides.length) target.style.setProperty('padding', '1pt 4pt');
  });

  const setShading = (c) => {
    setShade(c || shade);
    blockOp((b) => {
      const cell = b.closest('td,th');
      const t = cell || b;
      if (c) t.style.backgroundColor = c; else t.style.removeProperty('background-color');
    });
  };

  const lineSpacing = (v) => blockOp((b) => { b.style.lineHeight = v; });
  const paraSpace = (which, add) => blockOp((b) => {
    const prop = which === 'before' ? 'margin-top' : 'margin-bottom';
    if (add) b.style.setProperty(prop, which === 'before' ? '12pt' : '8pt'); else b.style.setProperty(prop, '0pt');
  });
  const setSpacing = (which, pt) => blockOp((b) => { b.style.setProperty(which === 'before' ? 'margin-top' : 'margin-bottom', `${pt}pt`); });

  /** Insert block content (tables, page breaks, lines) after the paragraph holding the caret. */
  const insertBlock = (html, focusSel) => {
    const r = restoreSel();
    if (!r) return;
    pushHistory();
    ensureParagraphs();
    let block = elOf(r.startContainer);
    while (block && block.parentElement !== ed.current) block = block.parentElement;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nodes = [...tpl.content.childNodes];
    if (!block) ed.current.append(...nodes);
    else if (!block.textContent.replace(/\u200B/g, '').trim() && !block.querySelector('img,table') && block.tagName === 'P') block.replaceWith(...nodes);
    else block.after(...nodes);
    const last = nodes[nodes.length - 1];
    if (!last.nextSibling) last.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
    const target = (focusSel && nodes.map((n) => n.querySelector?.(focusSel)).find(Boolean)) || last.nextSibling;
    const nr = document.createRange();
    nr.setStart(target, 0); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
    target.scrollIntoView?.({ block: 'nearest' });
    changed();
  };

  const insertHtmlInline = (html) => {
    if (!restoreSel()) return;
    pushHistory();
    document.execCommand('styleWithCSS', false, true);
    document.execCommand('insertHTML', false, html);
    saveRange();
    changed();
  };

  const insertTable = (rows, cols) => {
    setMenu(null);
    const tr = `<tr>${'<td><br></td>'.repeat(cols)}</tr>`;
    insertBlock(`<table><tbody>${tr.repeat(rows)}</tbody></table>`, 'td');
  };

  const insertPicture = async (file) => {
    if (!file || !/^image\//.test(file.type)) { toast('Choose a picture file (PNG, JPG, GIF or WEBP)', { type: 'warning' }); return; }
    try {
      const { src, width } = await imageToDataUrl(file);
      const pageW = (pageInches(setupRef.current).w - MARGINS[setupRef.current.margins].m[1] - MARGINS[setupRef.current.margins].m[3]) * pxPerIn;
      insertHtmlInline(`<img src="${src}" alt="${file.name.replace(/["<>&]/g, '')}" width="${Math.round(Math.min(width, pageW))}">`);
    } catch (e) {
      toast(e?.message || 'Could not insert the picture', { type: 'error' });
    }
  };

  const applyLink = () => {
    let url = link.url.trim();
    if (!url) { toast('Enter a web address', { type: 'warning' }); return; }
    if (/^[^\s@/]+@[^\s@]+\.[^\s@]+$/.test(url)) url = `mailto:${url}`;
    else if (!/^(https?:|mailto:|tel:|#)/i.test(url)) url = `https://${url}`;
    if (/^(javascript|data|vbscript):/i.test(url)) { toast('That kind of link isn’t allowed', { type: 'error' }); return; }
    setMenu(null);
    const r = restoreSel();
    if (!r) return;
    const existing = elOf(r.startContainer)?.closest('a');
    pushHistory();
    if (existing) { existing.setAttribute('href', url); if (link.text.trim()) existing.textContent = link.text.trim(); }
    else if (r.collapsed) {
      const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      document.execCommand('insertHTML', false, `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(link.text.trim() || url)}</a>&nbsp;`);
    } else {
      document.execCommand('createLink', false, url);
      ed.current.querySelectorAll(`a[href="${CSS.escape(url)}"]`).forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    }
    saveRange();
    changed();
  };
  const openLink = () => {
    const r = restoreSel();
    const a = r && elOf(r.startContainer)?.closest('a');
    setLink({ text: a ? a.textContent : r ? r.toString() : '', url: a ? a.getAttribute('href') : '' });
    setTab('insert');
    setMenu('link');
  };

  /* Tables */
  const tableOp = (op) => {
    const r = restoreSel();
    const cell = r && elOf(r.startContainer)?.closest('td,th');
    if (!cell) return;
    pushHistory();
    const row = cell.parentElement;
    const table = cell.closest('table');
    const idx = cell.cellIndex;
    const blank = (tag = 'td') => Object.assign(document.createElement(tag), { innerHTML: '<br>' });
    let focus = null;
    if (op === 'rowAbove' || op === 'rowBelow') {
      const nr = document.createElement('tr');
      [...row.cells].forEach((c) => { const n = blank(c.tagName === 'TH' ? 'td' : 'td'); if (c.colSpan > 1) n.colSpan = c.colSpan; nr.append(n); });
      if (op === 'rowAbove') row.before(nr); else row.after(nr);
      focus = nr.cells[Math.min(idx, nr.cells.length - 1)];
    } else if (op === 'colLeft' || op === 'colRight') {
      [...table.rows].forEach((tr) => { const c = tr.cells[Math.min(idx, tr.cells.length - 1)]; const n = blank(c?.tagName === 'TH' ? 'th' : 'td'); if (!c) tr.append(n); else if (op === 'colLeft') c.before(n); else c.after(n); if (tr === row) focus = n; });
    } else if (op === 'delRow') {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!table.rows.length) { table.remove(); } else focus = next?.cells[Math.min(idx, next.cells.length - 1)];
    } else if (op === 'delCol') {
      [...table.rows].forEach((tr) => tr.cells[Math.min(idx, tr.cells.length - 1)]?.remove());
      [...table.rows].forEach((tr) => { if (!tr.cells.length) tr.remove(); });
      if (!table.rows.length) table.remove(); else focus = row.isConnected ? row.cells[Math.max(0, idx - 1)] : table.rows[0].cells[0];
    } else if (op === 'delTable') {
      const p = Object.assign(document.createElement('p'), { innerHTML: '<br>' });
      table.replaceWith(p);
      focus = p;
    } else if (op === 'header') {
      const first = table.rows[0];
      const toTh = first.cells[0]?.tagName !== 'TH';
      [...first.cells].forEach((c) => { const n = document.createElement(toTh ? 'th' : 'td'); n.append(...c.childNodes); if (c.colSpan > 1) n.colSpan = c.colSpan; if (c.getAttribute('style')) n.setAttribute('style', c.getAttribute('style')); c.replaceWith(n); });
      focus = first.cells[0];
    }
    if (!ed.current.firstChild) ed.current.innerHTML = '<p><br></p>';
    const nr = document.createRange();
    nr.setStart(focus?.isConnected ? focus : ed.current.firstChild, 0); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
    changed();
  };

  /* Pictures */
  const imgOp = (op, val) => {
    if (!selImg?.isConnected) { setSelImg(null); return; }
    pushHistory();
    if (op === 'width') {
      const pageW = (pageInches(setupRef.current).w - MARGINS[setupRef.current.margins].m[1] - MARGINS[setupRef.current.margins].m[3]) * pxPerIn;
      const natural = selImg.naturalWidth || pageW;
      const w = val === 'full' ? pageW : val === 'original' ? Math.min(natural, pageW) : Math.round(pageW * val);
      selImg.setAttribute('width', String(Math.round(w)));
      selImg.removeAttribute('height');
    } else if (op === 'align') {
      const block = selImg.closest(BLOCK_SEL) || selImg.parentElement;
      if (block && block !== ed.current) block.style.textAlign = val;
    } else if (op === 'delete') {
      selImg.remove();
      setSelImg(null);
    }
    changed();
  };

  /* Format painter */
  const startPainter = () => {
    if (painter) { setPainter(null); return; }
    const r = restoreSel();
    const el = elOf(r?.startContainer);
    if (!el) return;
    const cs = getComputedStyle(el);
    let bg = null;
    for (let n = el; n && n !== ed.current; n = n.parentElement) if (n.style?.backgroundColor) { bg = n.style.backgroundColor; break; }
    const styles = {
      'font-family': cs.fontFamily, 'font-size': `${ptOfPx(cs.fontSize)}pt`, 'font-weight': cs.fontWeight, 'font-style': cs.fontStyle,
      'text-decoration-line': cs.textDecorationLine === 'none' ? 'none' : cs.textDecorationLine, color: cs.color,
      ...(bg ? { 'background-color': bg } : {}),
    };
    setPainter({ styles });
    toast('Select the text to apply the formatting to (Esc to cancel)', { type: 'info' });
  };

  /* Clipboard */
  const clip = async (mode) => {
    if (mode === 'cut' || mode === 'copy') {
      restoreSel();
      if (!document.execCommand(mode)) toast(`Press Ctrl+${mode === 'cut' ? 'X' : 'C'} to ${mode}`, { type: 'info' });
      if (mode === 'cut') changed();
      return;
    }
    try {
      if (mode === 'text') { const t = await navigator.clipboard.readText(); insertText(t); return; }
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const img = it.types.find((t) => t.startsWith('image/'));
        if (img) { await insertPicture(new File([await it.getType(img)], 'Pasted picture', { type: img })); return; }
        if (it.types.includes('text/html')) { insertHtmlInline(sanitizeHtml(await (await it.getType('text/html')).text())); return; }
        if (it.types.includes('text/plain')) { insertText(await (await it.getType('text/plain')).text()); return; }
      }
    } catch {
      toast('Your browser blocked access to the clipboard. Press Ctrl+V to paste.', { type: 'info' });
    }
  };
  const insertText = (t) => {
    if (!restoreSel()) return;
    pushHistory();
    document.execCommand('insertText', false, t);
    saveRange();
    changed();
  };

  /* Page setup */
  const setPage = (patch) => {
    const next = { ...setupRef.current, ...patch };
    setupRef.current = next;
    setSetupState(next);
    setMenu(null);
    emit();
  };

  const downloadDocx = () => {
    try {
      const base = name.replace(/\.[^.]+$/, '') || 'Document';
      saveBlob(htmlToDocx(joinDoc(setupRef.current, ed.current.innerHTML)), `${base}.docx`);
    } catch (e) {
      toast(e?.message || 'Could not create the Word file', { type: 'error' });
    }
  };

  /* ----- Find & replace ----- */
  const [findText, setFindText] = useState('');
  const [replText, setReplText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [findIdx, setFindIdx] = useState(0);
  const [findCount, setFindCount] = useState(0);
  const findInput = useRef(null);
  const matches = () => {
    const root = ed.current;
    if (!root || !findText) return [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const segs = [];
    let text = '';
    let lastBlock = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const block = n.parentElement.closest(BLOCK_SEL);
      if (block !== lastBlock) { text += '\n'; lastBlock = block; }
      segs.push({ n, start: text.length });
      text += n.nodeValue;
    }
    const at = (k, end) => {
      let lo = 0; let hi = segs.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid].start < k || (!end && segs[mid].start === k)) lo = mid; else hi = mid - 1; }
      return [segs[lo].n, k - segs[lo].start];
    };
    const escRe = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${escRe}(?![\\p{L}\\p{N}_])` : escRe, `g${matchCase ? '' : 'i'}u`);
    const out = [];
    for (let m = re.exec(text); m && out.length < 5000; m = re.exec(text)) {
      if (!m[0]) { re.lastIndex++; continue; }
      const r = document.createRange();
      const [a, ao] = at(m.index, false);
      const [b, bo] = at(m.index + m[0].length, true);
      try { r.setStart(a, ao); r.setEnd(b, bo); out.push(r); } catch { /* skip */ }
    }
    return out;
  };
  const paintFind = (idx = findIdx, scroll = true) => {
    const hasHl = typeof CSS !== 'undefined' && CSS.highlights && typeof window.Highlight === 'function';
    const list = find.open ? matches() : [];
    setFindCount(list.length);
    if (!hasHl) return list;
    if (!list.length) { CSS.highlights.delete('wd-find'); CSS.highlights.delete('wd-find-current'); return list; }
    const i = ((idx % list.length) + list.length) % list.length;
    CSS.highlights.set('wd-find', new window.Highlight(...list));
    CSS.highlights.set('wd-find-current', new window.Highlight(list[i]));
    if (scroll) elOf(list[i].startContainer)?.scrollIntoView({ block: 'center', inline: 'nearest' });
    return list;
  };
  useEffect(() => {
    if (!find.open) { if (typeof CSS !== 'undefined' && CSS.highlights) { CSS.highlights.delete('wd-find'); CSS.highlights.delete('wd-find-current'); } return undefined; }
    const t = setTimeout(() => paintFind(findIdx), 120);
    return () => clearTimeout(t);
  }, [find.open, findText, matchCase, wholeWord, findIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (typeof CSS !== 'undefined' && CSS.highlights) { CSS.highlights.delete('wd-find'); CSS.highlights.delete('wd-find-current'); } }, []);
  const openFind = (replace) => {
    const sel = document.getSelection();
    const picked = sel?.rangeCount && inEditor(sel.getRangeAt(0).commonAncestorContainer) ? sel.toString() : '';
    if (picked && picked.length < 100 && !picked.includes('\n')) setFindText(picked);
    setFind({ open: true, replace });
    setFindIdx(0);
    setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0);
  };
  const closeFind = () => { setFind({ open: false, replace: false }); ed.current?.focus({ preventScroll: true }); restoreSel(); };
  const stepFind = (d) => { if (findCount) setFindIdx((i) => (((i + d) % findCount) + findCount) % findCount); };
  const replaceOne = () => {
    const list = matches();
    if (!list.length) return;
    const i = ((findIdx % list.length) + list.length) % list.length;
    pushHistory();
    const r = list[i];
    r.deleteContents();
    if (replText) r.insertNode(document.createTextNode(replText));
    ed.current.normalize();
    changed();
    paintFind(i);
    if (document.activeElement === document.body) findInput.current?.focus();
  };
  const replaceAll = () => {
    const list = matches();
    if (!list.length) { toast('No matches to replace', { type: 'info' }); return; }
    pushHistory();
    [...list].reverse().forEach((r) => { r.deleteContents(); if (replText) r.insertNode(document.createTextNode(replText)); });
    ed.current.normalize();
    changed();
    paintFind(0, false);
    findInput.current?.focus();
    toast(`Replaced ${list.length} occurrence${list.length === 1 ? '' : 's'}`, { type: 'success' });
  };

  /* ----- Events in the page ----- */
  const onInput = () => {
    saveRange();
    if (ed.current && !ed.current.firstChild) ed.current.innerHTML = '<p><br></p>';
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(pushHistory, 600);
    emit();
    refresh();
    if (find.open) paintFind(findIdx, false);
  };

  const onKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') {
      if (painter) { e.preventDefault(); e.stopPropagation(); setPainter(null); return; }
      if (find.open) { e.preventDefault(); e.stopPropagation(); closeFind(); return; }
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      const el = elOf(document.getSelection()?.anchorNode);
      const cell = el?.closest('td,th');
      e.preventDefault();
      if (cell) {
        const cells = [...cell.closest('table').querySelectorAll('td,th')];
        let next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
        if (!next && !e.shiftKey) { tableOp('rowBelow'); return; }
        if (!next) return;
        const r = document.createRange(); r.selectNodeContents(next);
        const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        return;
      }
      if (el?.closest('li')) { listLevel(e.shiftKey ? -1 : 1); return; }
      if (!e.shiftKey) insertText('\t');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
      // Enter on an empty bullet leaves the list (or goes up a level), as in Word.
      const li = elOf(document.getSelection()?.anchorNode)?.closest('li');
      if (li && inEditor(li) && !li.textContent.replace(/\u200B/g, '').trim() && !li.querySelector('img,ul,ol')) { e.preventDefault(); listLevel(-1); return; }
    }
    if (!mod) return;
    const shortcuts = {
      z: () => (e.shiftKey ? redo() : undo()), y: redo,
      b: () => exec('bold'), i: () => exec('italic'), u: () => exec('underline'),
      e: () => exec('justifyCenter'), l: () => (e.shiftKey ? listCmd(false) : exec('justifyLeft')), r: () => exec('justifyRight'), j: () => exec('justifyFull'),
      ']': () => growFont(1), '[': () => growFont(-1), '>': () => growFont(1), '<': () => growFont(-1), '.': () => e.shiftKey && growFont(1), ',': () => e.shiftKey && growFont(-1),
      '=': () => exec('subscript'), '+': () => exec('superscript'),
      k: openLink, f: () => openFind(false), h: () => openFind(true),
      enter: () => insertBlock('<div class="page-break" contenteditable="false"></div>'),
      p: () => printDoc(joinDoc(setupRef.current, ed.current.innerHTML), name),
      ' ': () => exec('removeFormat'),
      n: () => e.shiftKey && setStyle('normal'),
      1: () => e.altKey && setStyle('h1'), 2: () => e.altKey && setStyle('h2'), 3: () => e.altKey && setStyle('h3'),
    };
    if (e.altKey && !['1', '2', '3'].includes(k)) return;
    if (k === 'n' && !e.shiftKey) return; // Ctrl+N stays the browser's
    const fn = shortcuts[k];
    if (fn) { e.preventDefault(); fn(); }
  };

  const plainPaste = useRef(false);
  const onPaste = async (e) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const file = [...dt.files].find((f) => f.type.startsWith('image/'));
    const html = dt.getData('text/html');
    const text = dt.getData('text/plain');
    e.preventDefault();
    if (file && !html) { await insertPicture(file); return; }
    if (html && !plainPaste.current) {
      // Word adds a lot of its own markup; only the formatting the editor understands is kept.
      insertHtmlInline(sanitizeHtml(html.replace(/<!--\[if[\s\S]*?endif\]-->/g, '').replace(/^[\s\S]*<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, '')));
    } else insertText(text);
    plainPaste.current = false;
  };

  const onDrop = async (e) => {
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (pos) { rangeRef.current = pos; }
    await insertPicture(file);
  };

  const onMouseUp = (e) => {
    saveRange();
    if (e.target.tagName === 'IMG') {
      const r = document.createRange(); r.selectNode(e.target);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      rangeRef.current = r.cloneRange();
      setSelImg(e.target);
    } else if (selImg) setSelImg(null);
    if (painter) {
      const sel = document.getSelection();
      if (sel?.rangeCount && !sel.getRangeAt(0).collapsed) {
        applyInline(painter.styles);
        setPainter(null);
      }
    }
  };

  const onKeyUp = (e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) { saveRange(); refresh(); } };

  /* ----- Layout numbers ----- */
  const pin = pageInches(setup);
  const mar = (MARGINS[setup.margins] || MARGINS.normal).m;
  const pageStyle = {
    '--wd-pw': `${pin.w * pxPerIn}px`, '--wd-ph': `${pin.h * pxPerIn}px`, zoom,
    padding: `${mar[0]}in ${mar[1]}in ${mar[2]}in ${mar[3]}in`,
  };
  const fitWidth = () => {
    const w = canvasRef.current?.clientWidth || 900;
    setZoom(Math.max(0.3, Math.min(3, Math.floor(((w - 48) / (pin.w * pxPerIn)) * 100) / 100)));
  };
  const onePage = () => {
    const h = canvasRef.current?.clientHeight || 800;
    setZoom(Math.max(0.3, Math.min(3, Math.floor(((h - 48) / (pin.h * pxPerIn)) * 100) / 100)));
  };

  const curStyle = STYLES.find((s) => s.key === fmt.style);
  const alignOf = (a) => (a === 'start' ? 'left' : a === 'end' ? 'right' : a);
  const align = alignOf(fmt.align);
  const P = { menu, setMenu };

  /* ----- Ribbon tabs ----- */
  const home = (
    <>
      <Group label="Clipboard">
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => clip('html')} aria-label="Paste" data-tip="Paste (Ctrl+V)"><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">Paste</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label="Paste options" aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && (
            <div className="wd-pop" role="menu">
              <MenuItem icon={ClipboardPaste} label="Keep Source Formatting" onClick={() => { setMenu(null); clip('html'); }} />
              <MenuItem icon={Type} label="Keep Text Only" detail="Ctrl+Shift+V" onClick={() => { setMenu(null); clip('text'); }} />
            </div>
          )}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label="Cut" tip="Cut (Ctrl+X)" onClick={() => clip('cut')} />
          <Btn icon={Copy} label="Copy" tip="Copy (Ctrl+C)" onClick={() => clip('copy')} />
          <Btn icon={Paintbrush} label="Format Painter" tip="Format Painter: copy this formatting, then select the text to apply it to" active={!!painter} onClick={startPainter} />
        </div>
      </Group>
      <Group label="Font">
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label="Font" value={fmt.font || DEFAULT_FONT} options={FONTS} onPick={setFont} width={150}
              render={(f) => <span style={{ fontFamily: `'${f}'` }}>{f}</span>} />
            <Combo id="size" {...P} label="Font size" value={fmt.size || DEFAULT_SIZE_PT} options={SIZES} onPick={setSize} width={62} />
            <Btn icon={AArrowUp} label="Increase Font Size" tip="Increase Font Size (Ctrl+])" onClick={() => growFont(1)} />
            <Btn icon={AArrowDown} label="Decrease Font Size" tip="Decrease Font Size (Ctrl+[)" onClick={() => growFont(-1)} />
            <Drop id="case" {...P} icon={CaseSensitive} label="Change Case">
              <MenuItem label="Sentence case." onClick={() => { setMenu(null); changeCase('sentence'); }} />
              <MenuItem label="lowercase" onClick={() => { setMenu(null); changeCase('lower'); }} />
              <MenuItem label="UPPERCASE" onClick={() => { setMenu(null); changeCase('upper'); }} />
              <MenuItem label="Capitalize Each Word" onClick={() => { setMenu(null); changeCase('title'); }} />
              <MenuItem label="tOGGLE cASE" onClick={() => { setMenu(null); changeCase('toggle'); }} />
            </Drop>
            <Btn icon={RemoveFormatting} label="Clear All Formatting" onClick={clearFormatting} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label="Bold" tip="Bold (Ctrl+B)" active={fmt.bold} onClick={() => exec('bold')} />
            <Btn icon={Italic} label="Italic" tip="Italic (Ctrl+I)" active={fmt.italic} onClick={() => exec('italic')} />
            <Btn icon={Underline} label="Underline" tip="Underline (Ctrl+U)" active={fmt.underline} onClick={() => exec('underline')} />
            <Btn icon={Strikethrough} label="Strikethrough" active={fmt.strike} onClick={() => exec('strikeThrough')} />
            <Btn icon={Subscript} label="Subscript" tip="Subscript (Ctrl+=)" active={fmt.sub} onClick={() => exec('subscript')} />
            <Btn icon={Superscript} label="Superscript" tip="Superscript (Ctrl+Shift++)" active={fmt.sup} onClick={() => exec('superscript')} />
            <Drop id="fx" {...P} icon={Type} label="Text Effects">
              <MenuItem label="Shadow" style={{ textShadow: '1px 1px 2px rgba(0,0,0,.45)' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-shadow', clearCls: ['fx-outline', 'fx-glow'] }); }} />
              <MenuItem label="Outline" style={{ WebkitTextStroke: '1px currentColor', color: 'transparent' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-outline', clearCls: ['fx-shadow', 'fx-glow'] }); }} />
              <MenuItem label="Glow" style={{ textShadow: '0 0 6px rgba(21,101,192,.7)' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-glow', clearCls: ['fx-shadow', 'fx-outline'] }); }} />
              <MenuItem label="No effect" onClick={() => { setMenu(null); applyInline({}, { clearCls: ['fx-shadow', 'fx-outline', 'fx-glow'] }); }} />
            </Drop>
            <Drop id="hilite" {...P} icon={Highlighter} label="Text Highlight Color" swatch={hiColor} main={() => exec('hiliteColor', hiColor)}>
              <div className="wd-pal-grid hl">
                {HIGHLIGHTS.map(([c, n]) => <button key={c} type="button" className="wd-color big" style={{ background: `#${c}` }} onMouseDown={keep} onClick={() => { setMenu(null); setHiColor(`#${c}`); exec('hiliteColor', `#${c}`); }} aria-label={n} data-tip={n} />)}
              </div>
              <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => { setMenu(null); exec('hiliteColor', 'transparent'); }}><span className="wd-chip none" /> No Color</button>
            </Drop>
            <Drop id="color" {...P} icon={Baseline} label="Font Color" swatch={fontColor} main={() => exec('foreColor', fontColor)}>
              <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); exec('foreColor', c); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Paragraph">
        <div className="wd-rows">
          <div className="wd-row">
            <Drop id="bul" {...P} icon={List} label="Bullets" tip="Bullets (Ctrl+Shift+L)" active={fmt.ul} main={() => listCmd(false)}>
              <div className="wd-list-grid">
                {[['disc', '●'], ['circle', '○'], ['square', '■']].map(([t, g]) => <button key={t} type="button" className="wd-list-opt" onMouseDown={keep} onClick={() => { setMenu(null); listCmd(false, t); }} aria-label={`${t} bullets`}><span>{g}</span><i /><span>{g}</span><i /><span>{g}</span><i /></button>)}
              </div>
            </Drop>
            <Drop id="num" {...P} icon={ListOrdered} label="Numbering" active={fmt.ol} main={() => listCmd(true)}>
              <div className="wd-list-grid">
                {[['decimal', ['1.', '2.', '3.']], ['lower-alpha', ['a.', 'b.', 'c.']], ['upper-alpha', ['A.', 'B.', 'C.']], ['lower-roman', ['i.', 'ii.', 'iii.']], ['upper-roman', ['I.', 'II.', 'III.']]].map(([t, gs]) => (
                  <button key={t} type="button" className="wd-list-opt" onMouseDown={keep} onClick={() => { setMenu(null); listCmd(true, t); }} aria-label={`${t} numbering`}>{gs.map((g) => <span key={g} className="pair"><span>{g}</span><i /></span>)}</button>
                ))}
              </div>
            </Drop>
            <Drop id="multi" {...P} icon={ListTree} label="Multilevel List">
              <MenuItem label="1.  a.  i.   Numbered outline" onClick={() => { setMenu(null); listCmd(true, 'decimal'); }} />
              <MenuItem label="•  o  ▪   Bulleted outline" onClick={() => { setMenu(null); listCmd(false, 'disc'); }} />
              <MenuItem icon={IndentIncrease} label="Increase list level" detail="Tab" onClick={() => { setMenu(null); listLevel(1); }} />
              <MenuItem icon={IndentDecrease} label="Decrease list level" detail="Shift+Tab" onClick={() => { setMenu(null); listLevel(-1); }} />
            </Drop>
            <Btn icon={IndentDecrease} label="Decrease Indent" onClick={() => indent(-1)} />
            <Btn icon={IndentIncrease} label="Increase Indent" onClick={() => indent(1)} />
            <Drop id="sort" {...P} icon={ArrowDownAZ} label="Sort">
              <MenuItem label="Sort A to Z" detail="Selected paragraphs or list items" onClick={() => { setMenu(null); sortParas(false); }} />
              <MenuItem label="Sort Z to A" onClick={() => { setMenu(null); sortParas(true); }} />
            </Drop>
            <Btn icon={Pilcrow} label="Show/Hide ¶" tip="Show paragraph marks" active={marks} onClick={() => setMarks(!marks)} />
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label="Align Left" tip="Align Left (Ctrl+L)" active={align === 'left'} onClick={() => exec('justifyLeft')} />
            <Btn icon={AlignCenter} label="Center" tip="Center (Ctrl+E)" active={align === 'center'} onClick={() => exec('justifyCenter')} />
            <Btn icon={AlignRight} label="Align Right" tip="Align Right (Ctrl+R)" active={align === 'right'} onClick={() => exec('justifyRight')} />
            <Btn icon={AlignJustify} label="Justify" tip="Justify (Ctrl+J)" active={align === 'justify'} onClick={() => exec('justifyFull')} />
            <Drop id="ls" {...P} icon={ChevronsUpDown} label="Line and Paragraph Spacing">
              {['1.0', '1.15', '1.5', '2.0', '2.5', '3.0'].map((v) => <MenuItem key={v} label={v} active={fmt.lineHeight === String(Number(v))} onClick={() => { setMenu(null); lineSpacing(String(Number(v))); }} />)}
              <div className="wd-sep" />
              <MenuItem label="Add Space Before Paragraph" onClick={() => { setMenu(null); paraSpace('before', true); }} />
              <MenuItem label="Remove Space Before Paragraph" onClick={() => { setMenu(null); paraSpace('before', false); }} />
              <MenuItem label="Add Space After Paragraph" onClick={() => { setMenu(null); paraSpace('after', true); }} />
              <MenuItem label="Remove Space After Paragraph" onClick={() => { setMenu(null); paraSpace('after', false); }} />
            </Drop>
            <Drop id="shade" {...P} icon={PaintBucket} label="Shading" swatch={shade} main={() => setShading(shade)}>
              <Palette none onPick={(c) => { setMenu(null); setShading(c); }} />
            </Drop>
            <Drop id="border" {...P} icon={Square} label="Borders">
              <MenuItem icon={ArrowDownToLine} label="Bottom Border" onClick={() => { setMenu(null); setBorders('bottom'); }} />
              <MenuItem icon={ArrowUpToLine} label="Top Border" onClick={() => { setMenu(null); setBorders('top'); }} />
              <MenuItem icon={ArrowLeftToLine} label="Left Border" onClick={() => { setMenu(null); setBorders('left'); }} />
              <MenuItem icon={ArrowRightToLine} label="Right Border" onClick={() => { setMenu(null); setBorders('right'); }} />
              <MenuItem icon={Square} label="Outside Borders" onClick={() => { setMenu(null); setBorders('outside'); }} />
              <MenuItem icon={X} label="No Border" onClick={() => { setMenu(null); setBorders('none'); }} />
              <div className="wd-sep" />
              <MenuItem icon={Minus} label="Horizontal Line" onClick={() => { setMenu(null); insertBlock('<hr>'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Styles" className="wd-styles-group">
        <div className="wd-styles-wrap wd-drop" data-menu="styles">
          <div className="wd-styles" role="listbox" aria-label="Styles">
            {STYLES.map((s) => (
              <button key={s.key} type="button" role="option" aria-selected={fmt.style === s.key} className={`wd-style ${fmt.style === s.key ? 'on' : ''}`} onMouseDown={keep} onClick={() => setStyle(s.key)} data-tip={s.label}>
                <span className={`wd-style-sample s-${s.key}`}>{s.key === 'normal' || s.key === 'nospacing' ? 'AaBbCcDd' : s.key === 'title' ? 'AaBb' : 'AaBbCc'}</span>
                <span className="wd-style-name">{s.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="wd-styles-more" onMouseDown={keep} onClick={() => setMenu(menu === 'styles' ? null : 'styles')} aria-label="All styles" aria-expanded={menu === 'styles'} data-tip="All styles"><ChevronDown size={14} /></button>
          {menu === 'styles' && (
            <div className="wd-pop wd-styles-pop" role="menu">
              {STYLES.map((s) => (
                <button key={s.key} type="button" role="menuitem" className={`wd-menu-item ${fmt.style === s.key ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setStyle(s.key); }}>
                  <span className={`wd-style-sample s-${s.key}`}>{s.label}</span>
                </button>
              ))}
              <div className="wd-sep" />
              <MenuItem icon={RemoveFormatting} label="Clear Formatting" onClick={() => { setMenu(null); clearFormatting(); }} />
            </div>
          )}
        </div>
      </Group>
      <Group label="Editing">
        <div className="wd-col wide">
          <Btn icon={Search} label="Find" tip="Find (Ctrl+F)" showLabel onClick={() => openFind(false)} />
          <Btn icon={Replace} label="Replace" tip="Replace (Ctrl+H)" showLabel onClick={() => openFind(true)} />
          <Drop id="select" {...P} icon={MousePointer2} label="Select" showLabel>
            <MenuItem label="Select All" detail="Ctrl+A" onClick={() => { setMenu(null); restoreSel(); document.execCommand('selectAll'); saveRange(); }} />
            <MenuItem label="Select Paragraph" onClick={() => {
              setMenu(null);
              const b = selectedBlocks()[0];
              if (b) { const r = document.createRange(); r.selectNodeContents(b); const s = document.getSelection(); s.removeAllRanges(); s.addRange(r); rangeRef.current = r.cloneRange(); }
            }} />
          </Drop>
        </div>
      </Group>
    </>
  );

  const insert = (
    <>
      <Group label="Pages">
        <Btn big icon={SeparatorHorizontal} label="Page Break" tip="Page Break (Ctrl+Enter)" onClick={() => insertBlock('<div class="page-break" contenteditable="false"></div>')} />
      </Group>
      <Group label="Tables">
        <Drop id="table" {...P} big icon={Table} label="Table">
          <div className="wd-table-pick" onMouseLeave={() => setTableHover([0, 0])}>
            <div className="wd-pal-title">{tableHover[0] ? `${tableHover[1]}x${tableHover[0]} Table` : 'Insert Table'}</div>
            <div className="wd-tgrid">
              {Array.from({ length: 8 }, (_, r) => Array.from({ length: 10 }, (__, c) => (
                <button key={`${r}-${c}`} type="button" className={`wd-tcell ${r < tableHover[0] && c < tableHover[1] ? 'on' : ''}`} onMouseDown={keep}
                  onMouseEnter={() => setTableHover([r + 1, c + 1])} onFocus={() => setTableHover([r + 1, c + 1])} onClick={() => insertTable(r + 1, c + 1)} aria-label={`${c + 1} by ${r + 1} table`} />
              )))}
            </div>
          </div>
        </Drop>
      </Group>
      <Group label="Illustrations">
        <Btn big icon={ImageIcon} label="Pictures" tip="Insert a picture from this device" onClick={() => fileInput.current?.click()} />
      </Group>
      <Group label="Links">
        <div className="wd-drop" data-menu="link">
          <Btn big icon={Link} label="Link" tip="Insert Link (Ctrl+K)" onClick={openLink} />
          {menu === 'link' && (
            <form className="wd-pop wd-form" onSubmit={(e) => { e.preventDefault(); applyLink(); }}>
              <label>Text to display<input className="input" value={link.text} onChange={(e) => setLink({ ...link, text: e.target.value })} /></label>
              <label>Address<input className="input" value={link.url} placeholder="https://example.com" autoFocus onChange={(e) => setLink({ ...link, url: e.target.value })} /></label>
              <div className="wd-form-actions">
                {fmt.link && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setMenu(null); exec('unlink'); }}><Unlink size={14} /> Remove Link</button>}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMenu(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">OK</button>
              </div>
            </form>
          )}
        </div>
      </Group>
      <Group label="Text">
        <div className="wd-col wide">
          <Btn icon={Minus} label="Horizontal Line" showLabel onClick={() => insertBlock('<hr>')} />
          <Drop id="date" {...P} icon={CalendarDays} label="Date & Time" showLabel>
            {[{ dateStyle: 'long' }, { dateStyle: 'medium' }, { dateStyle: 'short' }, { dateStyle: 'full' }, { dateStyle: 'long', timeStyle: 'short' }, { timeStyle: 'short' }].map((o, i) => {
              const s = new Date().toLocaleString(undefined, o);
              return <MenuItem key={i} label={s} onClick={() => { setMenu(null); insertText(s); }} />;
            })}
          </Drop>
        </div>
      </Group>
      <Group label="Symbols">
        <Drop id="sym" {...P} big icon={Omega} label="Symbol">
          <div className="wd-sym-grid">{SYMBOLS.map((s) => <button key={s} type="button" className="wd-sym" onMouseDown={keep} onClick={() => { setMenu(null); insertText(s); }} aria-label={`Insert ${s}`}>{s}</button>)}</div>
        </Drop>
      </Group>
    </>
  );

  const layout = (
    <>
      <Group label="Page Setup">
        <Drop id="margins" {...P} big icon={Scan} label="Margins">
          {Object.entries(MARGINS).map(([k, m]) => <MenuItem key={k} label={m.label} detail={m.detail} active={setup.margins === k} onClick={() => setPage({ margins: k })} />)}
        </Drop>
        <Drop id="orient" {...P} big icon={setup.orient === 'landscape' ? RectangleHorizontal : RectangleVertical} label="Orientation">
          <MenuItem icon={RectangleVertical} label="Portrait" active={setup.orient === 'portrait'} onClick={() => setPage({ orient: 'portrait' })} />
          <MenuItem icon={RectangleHorizontal} label="Landscape" active={setup.orient === 'landscape'} onClick={() => setPage({ orient: 'landscape' })} />
        </Drop>
        <Drop id="psize" {...P} big icon={FileIcon} label="Size">
          {Object.entries(PAGE_SIZES).map(([k, s]) => <MenuItem key={k} label={s.label} detail={s.detail} active={setup.size === k} onClick={() => setPage({ size: k })} />)}
        </Drop>
        <Btn big icon={SeparatorHorizontal} label="Breaks" tip="Insert a page break" onClick={() => insertBlock('<div class="page-break" contenteditable="false"></div>')} />
      </Group>
      <Group label="Paragraph">
        <div className="wd-rows">
          <div className="wd-row wd-field">
            <span className="wd-field-label">Indent</span>
            <Btn icon={IndentDecrease} label="Decrease Indent" onClick={() => indent(-1)} />
            <Btn icon={IndentIncrease} label="Increase Indent" onClick={() => indent(1)} />
          </div>
          <div className="wd-row wd-field">
            <span className="wd-field-label">Spacing</span>
            <label className="wd-mini">Before
              <select onChange={(e) => { setSpacing('before', e.target.value); e.target.value = ''; }} defaultValue="" aria-label="Space before paragraph">
                <option value="" disabled>pt</option>{[0, 6, 12, 18, 24].map((n) => <option key={n} value={n}>{n} pt</option>)}
              </select>
            </label>
            <label className="wd-mini">After
              <select onChange={(e) => { setSpacing('after', e.target.value); e.target.value = ''; }} defaultValue="" aria-label="Space after paragraph">
                <option value="" disabled>pt</option>{[0, 6, 8, 12, 18, 24].map((n) => <option key={n} value={n}>{n} pt</option>)}
              </select>
            </label>
          </div>
        </div>
      </Group>
    </>
  );

  const view = (
    <>
      <Group label="Zoom">
        <Btn big icon={ZoomOut} label="Zoom Out" onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.1) * 10) / 10))} />
        <Btn big icon={ZoomIn} label="Zoom In" onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))} />
        <Btn big icon={Search} label="100%" tip="Zoom to 100%" onClick={() => setZoom(1)} />
        <Btn big icon={RectangleVertical} label="One Page" onClick={onePage} />
        <Btn big icon={RectangleHorizontal} label="Page Width" onClick={fitWidth} />
      </Group>
      <Group label="Show">
        <Btn big icon={Pilcrow} label="Formatting Marks" active={marks} onClick={() => setMarks(!marks)} />
      </Group>
      <Group label="Proofing">
        <Drop id="wc" {...P} big icon={WholeWord} label="Word Count">
          <div className="wd-stats">
            <div><span>Pages</span><strong>{counts.pages}</strong></div>
            <div><span>Words</span><strong>{counts.words.toLocaleString()}</strong></div>
            <div><span>Characters (no spaces)</span><strong>{counts.chars.toLocaleString()}</strong></div>
            <div><span>Characters (with spaces)</span><strong>{(counts.charsAll || 0).toLocaleString()}</strong></div>
            <div><span>Paragraphs</span><strong>{ed.current ? ed.current.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li').length : 0}</strong></div>
          </div>
        </Drop>
      </Group>
    </>
  );

  const tableTab = (
    <>
      <Group label="Rows & Columns">
        <Btn big icon={ArrowUpToLine} label="Insert Above" onClick={() => tableOp('rowAbove')} />
        <Btn big icon={ArrowDownToLine} label="Insert Below" onClick={() => tableOp('rowBelow')} />
        <Btn big icon={ArrowLeftToLine} label="Insert Left" onClick={() => tableOp('colLeft')} />
        <Btn big icon={ArrowRightToLine} label="Insert Right" onClick={() => tableOp('colRight')} />
      </Group>
      <Group label="Delete">
        <div className="wd-col wide">
          <Btn icon={Trash2} label="Delete Row" showLabel onClick={() => tableOp('delRow')} />
          <Btn icon={Trash2} label="Delete Column" showLabel onClick={() => tableOp('delCol')} />
          <Btn icon={Trash2} label="Delete Table" showLabel onClick={() => tableOp('delTable')} />
        </div>
      </Group>
      <Group label="Style">
        <Btn big icon={Bold} label="Header Row" onClick={() => tableOp('header')} />
        <Drop id="cellshade" {...P} big icon={PaintBucket} label="Shading">
          <Palette none onPick={(c) => { setMenu(null); setShading(c); }} />
        </Drop>
      </Group>
    </>
  );

  const pictureTab = (
    <>
      <Group label="Size">
        <Btn big icon={ImageIcon} label="Small" onClick={() => imgOp('width', 0.25)} />
        <Btn big icon={ImageIcon} label="Medium" onClick={() => imgOp('width', 0.5)} />
        <Btn big icon={ImageIcon} label="Large" onClick={() => imgOp('width', 0.75)} />
        <Btn big icon={RectangleHorizontal} label="Full Width" onClick={() => imgOp('width', 'full')} />
        <Btn big icon={Scan} label="Original" onClick={() => imgOp('width', 'original')} />
      </Group>
      <Group label="Arrange">
        <Btn big icon={AlignLeft} label="Left" onClick={() => imgOp('align', 'left')} />
        <Btn big icon={AlignCenter} label="Center" onClick={() => imgOp('align', 'center')} />
        <Btn big icon={AlignRight} label="Right" onClick={() => imgOp('align', 'right')} />
      </Group>
      <Group label="Delete">
        <Btn big icon={Trash2} label="Delete Picture" onClick={() => imgOp('delete')} />
      </Group>
    </>
  );

  const tabs = [['home', 'Home'], ['insert', 'Insert'], ['layout', 'Layout'], ['view', 'View']];
  const ctx = [...(fmt.inTable ? [['table', 'Table']] : []), ...(selImg ? [['picture', 'Picture']] : [])];
  const activeTab = (tab === 'table' && !fmt.inTable) || (tab === 'picture' && !selImg) ? 'home' : tab;

  return (
    <div className="wd-editor" ref={rootRef} onKeyDown={(e) => { if (e.key === 'Escape' && menu) e.stopPropagation(); }}>
      <div className="wd-tabs">
        <div className="wd-drop" data-menu="file">
          <button type="button" className={`wd-tab wd-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'}>File</button>
          {menu === 'file' && (
            <div className="wd-pop" role="menu">
              {onSave && <MenuItem icon={Save} label="Save" detail="Ctrl+S" onClick={() => { setMenu(null); onSave(); }} />}
              <MenuItem icon={FileDown} label="Download as Word (.docx)" onClick={() => { setMenu(null); downloadDocx(); }} />
              <MenuItem icon={Printer} label="Print / Save as PDF" detail="Ctrl+P" onClick={() => { setMenu(null); printDoc(joinDoc(setupRef.current, ed.current.innerHTML), name); }} />
              <div className="wd-sep" />
              <MenuItem icon={Scan} label="Page Setup" onClick={() => { setMenu(null); setTab('layout'); }} />
            </div>
          )}
        </div>
        <div className="wd-tablist" role="tablist" aria-label="Ribbon">
          {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={activeTab === k} className={`wd-tab ${activeTab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{l}</button>)}
          {ctx.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={activeTab === k} className={`wd-tab ctx ${activeTab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div className="wd-tabs-right">
          <Btn icon={Undo2} label="Undo" tip="Undo (Ctrl+Z)" onClick={undo} disabled={!histState.undo} />
          <Btn icon={Redo2} label="Redo" tip="Redo (Ctrl+Y)" onClick={redo} disabled={!histState.redo} />
        </div>
      </div>
      <div className="wd-ribbon" ref={ribbonRef} role="toolbar" aria-label={`${activeTab} tools`}>
        {activeTab === 'home' && home}
        {activeTab === 'insert' && insert}
        {activeTab === 'layout' && layout}
        {activeTab === 'view' && view}
        {activeTab === 'table' && tableTab}
        {activeTab === 'picture' && pictureTab}
      </div>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) insertPicture(f); }} />

      <div className="wd-stage">
        {find.open && (
          <div className="wd-find" role="search" aria-label={find.replace ? 'Find and replace' : 'Find'}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } }}>
            <div className="wd-find-row">
              <Search size={15} aria-hidden="true" />
              <input ref={findInput} className="input" value={findText} placeholder="Find in document" aria-label="Find in document"
                onChange={(e) => { setFindText(e.target.value); setFindIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
                  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') { e.preventDefault(); setFind({ open: true, replace: true }); }
                }} />
              <span className="wd-find-count" role="status" aria-live="polite">{findText ? (findCount ? `${(((findIdx % findCount) + findCount) % findCount) + 1} of ${findCount}` : 'No results') : ''}</span>
              <button type="button" className="icon-btn sm" onClick={() => stepFind(-1)} disabled={!findCount} aria-label="Previous match"><ChevronUp size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => stepFind(1)} disabled={!findCount} aria-label="Next match"><ChevronDown size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={closeFind} aria-label="Close find"><X size={16} /></button>
            </div>
            {find.replace && (
              <div className="wd-find-row">
                <Replace size={15} aria-hidden="true" />
                <input className="input" value={replText} placeholder="Replace with" aria-label="Replace with" onChange={(e) => setReplText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } }} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!findCount}>Replace</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!findCount}>Replace All</button>
              </div>
            )}
            <div className="wd-find-opts">
              <label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case</label>
              <label><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole words only</label>
              {!find.replace && <button type="button" className="link-btn" onClick={() => setFind({ open: true, replace: true })}>Replace…</button>}
            </div>
          </div>
        )}
      <div className="wd-canvas" ref={canvasRef}>
        <div className={`wd-page ${marks ? 'wd-show-marks' : ''} ${painter ? 'wd-painting' : ''}`} ref={pageRef} style={pageStyle}>
          <div ref={ed} className="wd-body wd-editable" contentEditable suppressContentEditableWarning spellCheck role="textbox" aria-multiline="true" tabIndex={0}
            aria-label={`Document body of ${name}`} onInput={onInput} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onMouseUp={onMouseUp}
            onPaste={onPaste} onDrop={onDrop}
            onCopy={() => { plainPaste.current = false; }}
            onKeyDownCapture={(e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') plainPaste.current = true; }} />
        </div>
      </div>
      </div>

      <div className="wd-status" role="status" aria-live="off">
        <span>Page {counts.page} of {counts.pages}</span>
        <span>{counts.words.toLocaleString()} word{counts.words === 1 ? '' : 's'}</span>
        <span className="hide-narrow">{(counts.charsAll || 0).toLocaleString()} characters</span>
        {curStyle && <span className="hide-narrow">{curStyle.label}</span>}
        <span className="grow" />
        <button type="button" className={`wd-status-btn ${marks ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMarks(!marks)} aria-label="Show formatting marks" aria-pressed={marks} data-tip="Formatting marks"><Pilcrow size={14} /></button>
        <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.1) * 10) / 10))} aria-label="Zoom out"><Minus size={14} /></button>
        <input type="range" className="wd-zoom" min="30" max="300" step="10" value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label="Zoom" />
        <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))} aria-label="Zoom in"><span aria-hidden="true">+</span></button>
        <button type="button" className="wd-status-btn wd-zoom-val" onMouseDown={keep} onClick={() => setZoom(1)} aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to 100%`}>{Math.round(zoom * 100)}%</button>
      </div>
    </div>
  );
}

/** Read-only view of a rich document, on the same page as the editor shows. */
export function RichDocView({ html, item, fallbackText = '', zoom = 1 }) {
  usePageCss();
  const { setup, body } = splitDoc(html ?? docHtmlOf(item, fallbackText));
  const clean = sanitizeHtml(body);
  const pin = pageInches(setup);
  const mar = (MARGINS[setup.margins] || MARGINS.normal).m;
  // On screens narrower than the page, 100% means "fit the width" (the zoom buttons scale from there).
  const box = useRef(null);
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { const avail = el.clientWidth - 16; const pw = pin.w * pxPerIn; setFit(avail > 0 && avail < pw ? avail / pw : 1); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pin.w]);
  return (
    <div className="wd-canvas readonly" ref={box} tabIndex={0} role="region" aria-label="Document">
      <div className="wd-page" style={{ '--wd-pw': `${pin.w * pxPerIn}px`, '--wd-ph': `${pin.h * pxPerIn}px`, zoom: zoom * fit, padding: `${mar[0]}in ${mar[1]}in ${mar[2]}in ${mar[3]}in` }}>
        <div className="wd-body" dangerouslySetInnerHTML={{ __html: clean }} />
      </div>
    </div>
  );
}
