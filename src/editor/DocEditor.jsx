import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Bold, Italic, Underline, Strikethrough, Subscript, Superscript, Baseline, Highlighter, PaintBucket, RemoveFormatting, CaseSensitive,
  AArrowUp, AArrowDown, List, ListOrdered, ListTree, IndentDecrease, IndentIncrease, ArrowDownAZ, Pilcrow, AlignLeft, AlignCenter,
  AlignRight, AlignJustify, ChevronsUpDown, Square, Search, Replace, MousePointer2, ClipboardPaste, Scissors, Copy, Paintbrush, Undo2,
  Redo2, Table, Image as ImageIcon, Link, Unlink, Minus, SeparatorHorizontal, CalendarDays, Omega, Scan, RectangleVertical,
  RectangleHorizontal, File as FileIcon, FileDown, Printer, Save, ZoomIn, ChevronDown, ChevronUp, X, Trash2, ArrowUpToLine,
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, Type, FileText, FilePlus, Shapes, Smile, Box, Network, ChartColumn, Camera,
  Video, Bookmark, Link2, MessageSquarePlus, MessageSquare, PanelTop, PanelBottom, Hash, TextSelect, Blocks, WandSparkles, CaseUpper,
  PenLine, FileInput, Radical, Signature, Images, Palette as PaletteIcon, SwatchBook, ALargeSmall, BetweenHorizontalStart, Sparkles, CircleCheck,
  Stamp, Frame, Columns2, Columns3, WrapText, Move, BringToFront, SendToBack, Layers, Group as GroupIcon, RotateCw, RotateCcw, FlipHorizontal2,
  FlipVertical2, ArrowUpFromLine, ArrowDownFromLine, TableOfContents, StickyNote, Quote, Library, BookOpen, ArrowLeftRight, Captions, RefreshCw,
  ListPlus, BookA, Scale, ChevronsDown, ChevronsUp, NotebookText, ImagePlus, TextQuote, Superscript as SuperscriptIcon, Mail, Tags, Users,
  UserPlus, ListChecks, Contact, Hand, Braces, Workflow, ArrowRightLeft, Eye, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ShieldCheck,
  FileStack, MailPlus, SpellCheck, BookOpenText, Volume2, Accessibility as AccessibilityIcon, Languages, MessageSquareX, ListFilter, PanelRight,
  FilePenLine, GitCompare, Lock, PenOff, Calculator, CircleCheck as CheckCircle, CircleX,
  Globe, Focus, Glasses, SquareSplitVertical, ArrowUp, ArrowDown, Plus, LetterText, ChevronsLeft, ChevronsRight, Rows3,
  TableCellsMerge, TableCellsSplit, Grid2x2, SquareDashed, TableProperties, MoveHorizontal, MoveVertical,
  TextCursorInput, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd,
} from 'lucide-react';
import { splitDoc, joinDoc, sanitizeHtml, docHtmlOf, PAGE_SIZES, MARGINS, pageInches, printDoc, htmlToDocx, PAGE_CSS, DEFAULT_FONT, DEFAULT_SIZE_PT, hfFill, docxToHtml, textToHtml, marginsOf, columnStyle, LINE_NUMBERS, htmlToText, DEFAULT_SETUP, commentThread, numberingCss, renumberLists } from './richText';
import {
  MERGE_TYPES, ENVELOPES, LABEL_PRODUCTS, hasList, activeRecords, recordObj, mfLabel, mfValue, mergeFieldNames, guessMap, parseCsv, decodeText, listFromGrid, mergeCopies, headerLine, encodeHeader,
} from './mail';
import {
  AddressListDialog, RecipientsDialog, MatchFieldsDialog, AddressBlockDialog, GreetingDialog, RuleDialog, FinishDialog, EmailsDialog, EnvelopesDialog,
  LabelsDialog, CheckErrorsDialog,
} from './mailUI';
import { CITE_STYLES, CAPTION_LABELS, TA_CATEGORIES, BIBLIO_TITLES, citeText, biblioEntry, sortKey, newId } from './refs';
import { SourcesDialog } from './references';
import { userKey } from './userData';
import { MARKUP_VIEWS, PROTECT_MODES, LANGUAGES, allowEdit, revisionsIn, revEl, trackDelete, markInserted, trackedInsertBlocks, settle as settleRev, revText, BREAK_SEL, isBreak, breakNextTo, docAccessibility, grammarIn, compareTexts } from './docReview';
import { tableModel, writeTable, gridRowCol, retagEl, syncNotes, importNotes, fixDupIds, fixSplit, likeCase, replacementFor, spellingFor, localLinks, clipboardHtml, textPoint, textOffset as textOffsetIn, textChange, entryText } from './docEdit';
import { joinAtFloats, joinBlocks, pastFloats, objectAt, alignBlock, objectClip, floatsOnly, settlePasted, intoBlock, FLOAT_SEL } from './floatEdit';
import {
  SpellingPane, ThesaurusPane, AccessibilityPane, ReviewingPane, ReadAloudBar, WordCountDialog, LanguageDialog, RestrictDialog, LockTrackingDialog,
  CompareResultDialog,
} from './reviewDocUI';
import { wordsIn, isKnown, suggest } from '../sheet/review';
import { hashSecret, verifySecret } from '../data/storage/secrets';
import { Spin, PageSetupDialog, ParagraphDialog, ColumnsDialog, SelectionPane, CM } from './layoutTools';
import { saveBlob, makeZip } from '../utils/exporters';
import { xlsxGrid } from '../search/extract';
import { keep, menuKeys, Btn, Group, Drop, MenuItem, Palette, Combo, useRibbonFit, useF6Regions, useTipPlacement, tabListKeys, useDrags, onDrag, offDrag } from './ribbon';
import { NavigationPane, HRuler, VRuler, ZoomDialog, ReadMode } from './viewUI';
import {
  validView, validImmersive, COLUMN_WIDTHS, PAGE_COLORS, LINE_FOCUS, LEVEL_LABELS, levelOfTag, tagOfLevel, shiftLevel, outlineRows,
  searchResults, zoomFor,
} from './docView';
import { shrinkPicture } from './images';
import { offsetPx, rotationDeg, normDeg, isFree, shapeColor, holdsText, shapeVAlign, textColorFor } from './shapeAttrs';
import { t, subscribeLanguage, activeLanguage } from '../i18n/core';
import { useDocLive, peerCarets } from './docLive';
import {
  svgToPng, SHAPE_LIST, ShapeSvg, shapeSize, shapeOfImg, redrawShape, ICON_NAMES, IconSvg, MODELS, smartArt, COVERS, coverHtml, TEXT_BOXES, WORDART, ESIGN_FIELDS,
  EQUATIONS, eqToHtml, eqHtml, SmartArtDialog, ChartDialog, EquationDialog, FieldsDialog, BookmarkDialog, CrossRefDialog, HeaderFooterDialog, Shell,
} from './insertTools';
import { ChartSvg } from '../sheet/charts';
import { SYMBOLS as SYMBOLS_ALL } from '../sheet/objects';
import {
  COLOR_SETS, FONT_SETS, SPACING, EFFECTS, STYLE_SETS, THEMES, WATERMARKS, BORDERS, validDesign, isDefaultDesign, designVars, designClass, watermarkSize,
} from './design';
import '../styles/mobile-docs.css';

/** Watermark and page border, drawn on every page (behind the text). */
function PageDecor({ design, pages, pin }) {
  const pw = pin.w * pxPerIn;
  const ph = pin.h * pxPerIn;
  const bd = BORDERS[design.border];
  if (!design.watermark && !bd?.css) return null;
  const inset = 0.33 * pxPerIn;
  return Array.from({ length: pages }, (_, i) => (
    <Fragment key={i}>
      {design.watermark && (
        <div className={`wd-wm ${design.wmLayout}`} aria-hidden="true" style={{ top: i * ph + ph / 2, fontSize: watermarkSize(design.watermark, pw, ph, design.wmLayout) }}>{design.watermark}</div>
      )}
      {bd?.css && (
        <div className="wd-pborder" aria-hidden="true"
          style={{ top: i * ph + inset, height: ph - inset * 2, left: inset, right: inset, border: `${bd.w}pt ${bd.css} ${design.borderColor}`, boxShadow: bd.shadow ? `4px 4px 0 ${design.borderColor}` : undefined }} />
      )}
    </Fragment>
  ));
}

/**
 * The header and footer on every page, in the page margins, with that page's number ({PAGE}), as printed.
 * onEdit: double-click opens the header / footer editor (the editor; not the read-only view, which passes none).
 */
function PageHF({ setup, mar, pages, pin, title, onEdit }) {
  const ph = pin.h * pxPerIn;
  const n = Math.max(1, pages || 1);
  const one = (where, i) => {
    const text = setup[where];
    if (!text && !onEdit) return null;
    const top = where === 'header';
    const h = (top ? mar[0] : mar[2]) * pxPerIn;
    return (
      <div key={`${where}${i}`} className={`wd-hf ${top ? 'top' : 'bottom'} ${setup[`${where}Align`] || 'center'} ${text ? '' : 'empty'}`}
        style={{ top: top ? i * ph : (i + 1) * ph - h, bottom: 'auto', height: h, left: `${mar[3]}in`, right: `${mar[1]}in` }}
        aria-hidden={i > 0 ? 'true' : undefined}
        onDoubleClick={onEdit ? () => onEdit(where) : undefined}
        title={onEdit && text ? (where === 'header' ? t('Double-click to edit the header') : t('Double-click to edit the footer')) : undefined}>
        <span>{text ? hfFill(text, { page: i + 1, pages: n, title }) : (where === 'header' ? t('Double-click to add a header') : t('Double-click to add a footer'))}</span>
      </div>
    );
  };
  return Array.from({ length: n }, (_, i) => <Fragment key={i}>{one('header', i)}{one('footer', i)}</Fragment>);
}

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

const HIGHLIGHTS = [['FFFF00', 'Yellow'], ['00FF00', 'Bright green'], ['00FFFF', 'Turquoise'], ['FF00FF', 'Pink'], ['0000FF', 'Blue'], ['FF0000', 'Red'],
  ['000080', 'Dark blue'], ['008080', 'Teal'], ['008000', 'Green'], ['800080', 'Violet'], ['800000', 'Dark red'], ['808000', 'Dark yellow'],
  ['808080', 'Gray 50%'], ['C0C0C0', 'Gray 25%'], ['000000', 'Black']];

// Screen-only styles of the editor and the read-only view that the shared stylesheet doesn't have: phone (reflow)
// layout, table-cell selection, comment pop-ups in the read-only view, and a few fixes.
const EDITOR_CSS = `
.wd-col.wide .wd-row .wd-btn{width:auto;flex:1 1 auto;justify-content:flex-start;}
.wd-btn > svg{flex:none;}
.wd-canvas.wd-narrow{padding:0 !important;align-items:stretch;}
.wd-canvas.wd-narrow .wd-page{width:auto !important;min-height:100% !important;zoom:1 !important;padding:16px 14px 40px !important;box-shadow:none;background-image:none;}
.wd-canvas.wd-narrow .wd-body{column-count:auto !important;font-size:16px;}
.wd-canvas.wd-narrow .wd-body table{width:100% !important;table-layout:auto;margin-left:0 !important;margin-right:0 !important;}
.wd-canvas.wd-narrow .wd-body td,.wd-canvas.wd-narrow .wd-body th{width:auto !important;word-break:break-word;}
.wd-canvas.wd-narrow .wd-body img{height:auto !important;}
.wd-canvas.wd-narrow .wd-hf-flow{font:12px/1.4 var(--font, sans-serif);color:#555;padding:4px 0;}
.wd-editable td.wd-cell-sel,.wd-editable th.wd-cell-sel{background-image:linear-gradient(rgba(24,90,189,.18),rgba(24,90,189,.18));}
.wd-cmt-pop{position:fixed;z-index:500;max-width:min(320px,calc(100vw - 24px));background:var(--bg,#fff);color:var(--text,#111);border:1px solid var(--border-strong,#c8c8c8);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.18);padding:8px 10px;font:13px/1.4 var(--font,sans-serif);}
.wd-cmt-pop strong{display:block;font-size:12.5px;margin-bottom:2px;}
.wd-cmt-pop .wd-cmt-reply{margin-top:6px;padding-top:6px;border-top:1px solid var(--border,#e5e5e5);}
.wd-cmt-pop small{color:var(--text-2,#666);}
.wd-import-notes{margin:6px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:3px;font-size:13px;}
.wd-tgrid:focus-within .wd-tcell:focus{outline:2px solid var(--wd-accent);outline-offset:1px;}
.wd-font-missing{font-style:italic;}
`;

let cssAdded = false;
/** The page's own styles (shared with the read-only view and printing) are added to the document once. */
export function usePageCss() {
  useEffect(() => {
    if (cssAdded || document.getElementById('wd-page-css')) { cssAdded = true; return; }
    const s = document.createElement('style');
    s.id = 'wd-page-css';
    s.textContent = PAGE_CSS + EDITOR_CSS;
    document.head.appendChild(s);
    cssAdded = true;
  }, []);
}

/** True on phone-width screens (re-checked on resize and rotation), where pages reflow to the screen width. */
export function useNarrow(max = 720) {
  const q = `(max-width: ${max}px)`;
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(q);
    const check = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', check);
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    check();
    return () => { mq.removeEventListener?.('change', check); window.removeEventListener('resize', check); window.removeEventListener('orientationchange', check); };
  }, [q]);
  return narrow;
}

/** Whether a font is installed (document.fonts.check), remembered per name; true when the browser can't tell. */
const fontKnown = new Map();
function fontAvailable(name) {
  if (!name || typeof document === 'undefined' || !document.fonts?.check) return true;
  if (!fontKnown.has(name)) {
    let ok = true;
    try {
      // check() is also true for fonts that don't exist at all, so compare with a family that surely doesn't.
      ok = document.fonts.check(`12px "${name}"`) && !(document.fonts.check('12px "wd-no-such-font-x"') && !isLocalFont(name));
    } catch { ok = true; }
    fontKnown.set(name, ok);
  }
  return fontKnown.get(name);
}
/** Text width differs from the fallback's when the font is really there. */
function isLocalFont(name) {
  try {
    const c = document.createElement('canvas').getContext('2d');
    const probe = 'mmmmmmmmmmlli1WQ@#';
    return ['monospace', 'serif'].some((base) => {
      c.font = `40px ${base}`; const w0 = c.measureText(probe).width;
      c.font = `40px "${name}", ${base}`; return c.measureText(probe).width !== w0;
    });
  } catch { return true; }
}

/* ---------------- Small helpers ---------------- */

const elOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement) || null;
/** The caret (or the selection's start) is in a footnote or endnote. */
/** The page's HTML without what only marks a shape's text as being typed in (never saved, never an undo step). */
const notEditing = (h) => h.replace(/<span\b[^>]*\bwd-shape-text\b[^>]*>/g, (m) => m.replace(' contenteditable="true"', ''));
const caretInNote = () => !!elOf(document.getSelection()?.anchorNode)?.closest('.doc-notes .fn-note');
const ptOfPx = (px) => Math.round(parseFloat(px) * 0.75 * 2) / 2;
const firstFont = (ff) => (ff || '').split(',')[0].replace(/['"]/g, '').trim();
/** CSS length (px, pt, in, cm, mm) → points; 0 when empty. */
const toPtCss = (v) => { const m = /^(-?[\d.]+)(px|pt|in|cm|mm)?$/.exec(String(v || '').trim()); if (!m) return 0; const n = Number(m[1]); return Math.round({ px: n * 0.75, pt: n, in: n * 72, cm: (n * 72) / 2.54, mm: (n * 72) / 25.4 }[m[2] || 'px'] * 10) / 10; };
const pxPerIn = 96;
const UNDO_KEYS = ['size', 'orient', 'margins', 'sizeCustom', 'marginsCustom', 'columns', 'lineNumbers', 'hyphenate', 'header', 'headerAlign', 'footer', 'footerAlign', 'design', 'text', 'comments'];
const pickUndo = (s) => Object.fromEntries(UNDO_KEYS.map((k) => [k, s[k]]));
const setupKey = (s) => JSON.stringify(UNDO_KEYS.map((k) => s[k]));


/* ---------------- Editor ---------------- */

/**
 * Word-style editor for documents. `html` is the stored document (page setup + body) and is only read when the
 * editor opens; every change is reported through `onChange(html)`.
 */
/** The zoom the page is drawn at (its CSS zoom; phones override the zoom setting). */
const pageZoom = (page, fallback = 1) => {
  const z = page && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(page).zoom) : NaN;
  return z > 0 ? z : fallback || 1;
};
/**
 * Pictures in pasted HTML that point at a website (http/https) can't be kept as links (the document holds its pictures
 * itself): each is fetched and embedded when the site allows it (CORS), within the picture size limit. Returns the
 * HTML with those embedded, and how many couldn't be (they are left out by the sanitizer).
 */
async function inlineWebPictures(html) {
  if (!/<img\b[^>]*\ssrc\s*=\s*["']?https?:/i.test(html) || typeof DOMParser === 'undefined') return { html, failed: 0 };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Tracking pixels (pasted emails are full of them) are dropped without being fetched: fetching one tells the sender
  // who opened their message, and from where.
  const tiny = (im) => { const w = Number(im.getAttribute('width')); const h = Number(im.getAttribute('height')); return (w > 0 && w <= 3) || (h > 0 && h <= 3); };
  const hidden = (im) => /display\s*:\s*none|visibility\s*:\s*hidden|(^|;)\s*(width|height)\s*:\s*[0-3]px/i.test(im.getAttribute('style') || '');
  const tracker = (src) => /[/._-](pixel|beacon|track|tracking|open|wf\/open|o\.gif|t\.gif|1x1|spacer)([/._?-]|$)/i.test(src);
  for (const im of [...doc.querySelectorAll('img')]) if (/^https?:/i.test(im.getAttribute('src') || '') && (tiny(im) || hidden(im) || tracker(im.getAttribute('src')))) im.remove();
  const imgs = [...doc.querySelectorAll('img')].filter((im) => /^https?:/i.test(im.getAttribute('src') || '')).slice(0, 20);
  let failed = 0;
  await Promise.all(imgs.map(async (im) => {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(im.getAttribute('src'), { mode: 'cors', credentials: 'omit', signal: ctl.signal }).finally(() => clearTimeout(timer));
      const blob = r.ok ? await r.blob() : null;
      if (!blob || !/^image\//.test(blob.type) || blob.size > 20 * 1024 * 1024) throw new Error('not a picture');
      const { src } = await shrinkPicture(blob);
      im.setAttribute('src', src);
    } catch { failed += 1; im.remove(); }
  }));
  return { html: doc.body.innerHTML, failed };
}

const HISTORY_STEPS = 300;
const HISTORY_BYTES = 24 * 1024 * 1024; // as the presentation editor's undo (src/slides/history.js)
const ORPHAN_MS = 30 * 60 * 1000; // how long a cut footnote's note waits for its reference to be pasted back
const NO_PEERS = []; // one empty list: a new [] each render would set the carets (and render) again and again

export default function DocEditor({ html, onChange, name = 'Document', onSave, toast = () => {}, author = 'You', userId = '', onCreateDoc, flushRef, collab = null, peers = NO_PEERS, onPending, status = null, canManage = !collab }) {
  const drags = useDrags();
  usePageCss();
  useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage); // show the ribbon in a newly chosen language
  const docTitle = name.replace(/\.[^.]+$/, '') || 'Document';
  const ed = useRef(null);
  const pageRef = useRef(null);
  const canvasRef = useRef(null);
  const rangeRef = useRef(null);
  const hist = useRef({ stack: [], i: -1 });
  const typingTimer = useRef(0);
  const syncTimer = useRef(0);
  const noteOrphans = useRef(new Map()); // footnote id -> note whose reference is gone for now (cut, not yet pasted)
  const knownIds = useRef(new Map()); // id -> the element that has it: which half of a split paragraph keeps it (fixDupIds)
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [setup, setSetupState] = useState(() => splitDoc(html).setup);
  const setupRef = useRef(setup);
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [marks, setMarks] = useState(false);
  // View tab: the view (Print Layout, Web Layout, Outline, Draft), rulers, gridlines and Navigation pane are
  // remembered in this browser, as Word remembers them.
  const [vw, setVwState] = useState(() => { try { return validView(JSON.parse(localStorage.getItem('wd-view') || 'null')); } catch { return validView(null); } });
  const setVw = (patch) => setVwState((v) => {
    const n = { ...v, ...patch };
    try { localStorage.setItem('wd-view', JSON.stringify({ ...n, split: false })); } catch { /* storage unavailable */ }
    return n;
  });
  const vwRef = useRef(vw);
  vwRef.current = vw;
  // Phones: Print Layout shows the text reflowed to the screen width at a readable size (Word's mobile view),
  // unless the user asks for the page view anyway.
  const narrow = useNarrow();
  const [phonePrint, setPhonePrint] = useState(false);
  // Phones: the ribbon opens as a bottom sheet from the compact toolbar ("More"); kbOpen while the on-screen keyboard is up.
  const [msheet, setMsheet] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  const effMode = narrow && vw.mode === 'print' && !phonePrint ? 'web' : vw.mode;
  const narrowRef = useRef(false);
  narrowRef.current = effMode !== vw.mode;
  const [focusMode, setFocusMode] = useState(false);
  const [readMode, setReadMode] = useState(null); // { html } while Read Mode is open
  const [readSet, setReadSet] = useState(() => { try { return { width: 'default', color: 'none', size: 100, ...JSON.parse(localStorage.getItem('wd-read') || '{}') }; } catch { return { width: 'default', color: 'none', size: 100 }; } });
  const [immersive, setImmersiveState] = useState(null); // Immersive Reader settings while it is open
  const immersiveRef = useRef(null);
  immersiveRef.current = immersive;
  const [band, setBand] = useState(null); // Immersive Reader → Line Focus: { top, h } of the lit lines, in stage px
  const [outline, setOutline] = useState({ showLevel: 'all', plain: false, firstLine: false, ver: 0 });
  const outlineRef = useRef(outline);
  outlineRef.current = outline;
  const olCollapsed = useRef(new WeakSet()); // collapsed headings in Outline view
  const [olCss, setOlCss] = useState('');
  const [nav, setNav] = useState({ headings: [], current: -1, pages: [] });
  const navEls = useRef([]);
  const navBlocks = useRef([]);
  const [mirror, setMirror] = useState(''); // View → Split: the lower pane's copy of the document
  const [splitAt, setSplitAt] = useState(0.5);
  const stageRef = useRef(null);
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
  const objInput = useRef(null);
  const [dlg, setDlg] = useState(null); // the open Insert-tab dialog: { kind, … }
  const [comments, setComments] = useState([]);
  const [lineNums, setLineNums] = useState([]);
  const [showSel, setShowSel] = useState(false);
  const [numCss, setNumCss] = useState('');
  const [conflicts, setConflicts] = useState(0);
  const [mm, setMm] = useState({ preview: false, pos: 0, hl: false }); // Mailings: preview, the record shown, highlight fields
  const mmRef = useRef(mm);
  mmRef.current = mm;
  const listInput = useRef(null);
  // Review tab
  const [pane, setPane] = useState(null); // 'spell' | 'thes' | 'a11y' | 'revs'
  const [markup, setMarkup] = useState({ view: 'all', comments: true, insdel: true, hidden: [] });
  const authorRef = useRef(author); // for listeners set up once
  authorRef.current = author;
  // Quick Parts, the custom dictionary and the default design are this person's, kept under their user id (see ./userData).
  const who = userId || author;
  const whoRef = useRef(who);
  whoRef.current = who;
  const [proof, setProof] = useState({ issue: null, checked: 0 });
  const [thes, setThes] = useState({ word: '', list: [] });
  const [a11y, setA11y] = useState({ running: false, issues: [] });
  const a11yRef = useRef(false);
  const [reading, setReading] = useState(null); // { playing, idx, rate, voice }
  const [replyDraft, setReplyDraft] = useState({});
  const origBody = useRef(null);
  const cmpInput = useRef(null);
  const beforeInputRef = useRef(null);
  const composing = useRef(null); // an input method composing under Track Changes or Restrict Editing (see onCompStart)
  const proofIgnore = useRef({ once: new Set(), all: new Set() });
  const wordsMod = useRef(null);
  const [showComments, setShowComments] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [iconQuery, setIconQuery] = useState('');
  const [quickParts, setQuickParts] = useState(() => { try { return JSON.parse(localStorage.getItem(userKey('quickparts', who)) || '[]').filter((q) => q && q.name && q.html); } catch { return []; } });

  /* ----- Selection ----- */
  const inEditor = (node) => !!node && !!ed.current && ed.current.contains(node);
  const saveRange = () => {
    const sel = document.getSelection();
    if (sel?.rangeCount && inEditor(sel.getRangeAt(0).commonAncestorContainer)) rangeRef.current = sel.getRangeAt(0).cloneRange();
  };
  const restoreSel = () => {
    const el = ed.current;
    if (!el) return null;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const sel = document.getSelection();
    const r = rangeRef.current && inEditor(rangeRef.current.commonAncestorContainer) ? rangeRef.current : null;
    if (r) {
      sel.removeAllRanges(); sel.addRange(r);
      // In a shape's text (its own editing host while it is typed in): that text has the focus.
      const host = elOf(r.startContainer)?.closest?.('.wd-shape-text[contenteditable="true"]');
      if (host && document.activeElement !== host) { host.focus({ preventScroll: true }); sel.removeAllRanges(); sel.addRange(r); }
    }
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
  const lastEmitted = useRef(null);
  const emitTimer = useRef(0);
  const liveRef = useRef(null); // live co-editing (server mode), see ./docLive.js
  // onPending(true) while typing hasn't been reported yet (the file's status then says "Saving…", not "All changes saved").
  const onPendingRef = useRef(onPending);
  onPendingRef.current = onPending;
  const pendingOn = useRef(false);
  const setPending = useCallback((on) => { if (pendingOn.current !== on) { pendingOn.current = on; onPendingRef.current?.(on); } }, []);
  // Mail merge's Preview Results shows a recipient's values in the merge fields: what is saved (and shared) always
  // holds the fields' names, never someone's data.
  const cleanMf = useCallback((h) => (mmRef.current.preview ? mergeFieldNames(h) : h), []);
  const pageHtml = useCallback(() => joinDoc(setupRef.current, cleanMf(notEditing(ed.current.innerHTML))), [cleanMf]);
  const emit = useCallback(() => {
    emitTimer.current = 0;
    setPending(false);
    if (!ed.current) return;
    // Pieces of a Word list continued after other paragraphs renumber when an item is added or removed (W5).
    renumberLists(ed.current);
    // Live: only the paragraphs that changed are read and sent (docLive); nothing else needs the whole page.
    if (liveRef.current) { liveRef.current.sync(); return; }
    lastEmitted.current = pageHtml();
    onChangeRef.current?.(lastEmitted.current);
  }, [setPending, pageHtml]);
  // Save / Cancel / close ask the editor to report anything not yet reported (only if it really changed).
  if (flushRef) flushRef.current = () => { clearTimeout(emitTimer.current); if (liveRef.current) { liveRef.current.sync(); return; } if (ed.current && pageHtml() !== lastEmitted.current) emit(); };
  const syncHist = () => { const h = hist.current; setHistState({ undo: h.i > 0, redo: h.i < h.stack.length - 1 }); };
  // Undo covers the page setup and design too (margins, size, orientation, columns, watermark, page colour, header
  // and footer, style set…), not Track Changes, protection, mail merge or sources.
  // Pictures are kept once, in a pool shared by all undo steps; each step holds a short reference instead of the
  // picture's data. A document with photos then keeps its undo history (every step used to repeat every picture).
  const imgPool = useRef({ byData: new Map(), byTok: new Map(), n: 0 });
  const packImgs = (html) => html.replace(/(\ssrc=")(data:image\/[^"]{1024,})"/g, (m, pre, data) => {
    const pool = imgPool.current;
    let tok = pool.byData.get(data);
    if (!tok) { tok = `wdimg:${++pool.n}`; pool.byData.set(data, tok); pool.byTok.set(tok, data); }
    return `${pre}${tok}"`;
  });
  const unpackImgs = (html) => html.replace(/(\ssrc=")(wdimg:\d+)"/g, (m, pre, tok) => `${pre}${imgPool.current.byTok.get(tok) || ''}"`);
  /** Forget pooled pictures no undo step refers to any more. */
  const prunePool = (stack) => {
    const pool = imgPool.current;
    if (!pool.byTok.size) return;
    const used = new Set();
    for (const x of stack) for (const m of x.html.matchAll(/wdimg:\d+/g)) used.add(m[0]);
    for (const [tok, data] of pool.byTok) if (!used.has(tok)) { pool.byTok.delete(tok); pool.byData.delete(data); }
  };
  const snapOf = (sel = saveOffsets()) => ({ html: packImgs(notEditing(ed.current.innerHTML)), sel, setup: setupKey(setupRef.current), layout: pickUndo(setupRef.current) });
  // Each step is a copy of the page's text and layout (pictures are pooled, above), so the history is capped by size as
  // well as by count. Co-editing has its own undo (docLive), so no copies are kept then.
  const pushHistory = () => {
    const el = ed.current;
    if (!el) return;
    clearTimeout(typingTimer.current);
    typingTimer.current = 0;
    if (collab) return;
    const h = hist.current;
    const snap = snapOf();
    if (h.stack[h.i]?.html === snap.html && h.stack[h.i]?.setup === snap.setup) { h.stack[h.i].sel = snap.sel; return; }
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push(snap);
    let bytes = h.stack.reduce((n, x) => n + x.html.length * 2, 0);
    let dropped = false;
    while (h.stack.length > 1 && (h.stack.length > HISTORY_STEPS || bytes > HISTORY_BYTES)) { bytes -= h.stack.shift().html.length * 2; dropped = true; }
    if (dropped || h.stack.length % 20 === 0) prunePool(h.stack);
    h.i = h.stack.length - 1;
    syncHist();
  };
  const applySnap = (s) => {
    if (s.layout && s.setup !== setupKey(setupRef.current)) {
      setupRef.current = { ...setupRef.current, ...s.layout };
      setSetupState(setupRef.current);
    }
    const was = shapeEditWas();
    ed.current.innerHTML = unpackImgs(s.html);
    ed.current.focus({ preventScroll: true });
    restoreOffsets(s.sel);
    setSelImg(null);
    shapeEditResume(was);
    emit();
    refresh();
    syncHist();
  };
  /*
   * Undo / redo while typing in a shape: the typing goes on there (at the end of its text if the caret was put
   * elsewhere). `shapeEditWas` notes which shape it was (by its place among the shapes with text) before the page
   * changes, `shapeEditResume` picks it up again after.
   */
  const shapeEditWas = () => {
    const boxes = [...(ed.current?.querySelectorAll('.wd-shape-box') || [])];
    return { n: boxes.length, i: shapeEditRef.current ? boxes.indexOf(shapeEditRef.current) : -1 };
  };
  const shapeEditResume = (was) => {
    const old = shapeEditRef.current;
    shapeEditRef.current = null;
    setShapeEdit(null);
    old?.querySelector(':scope > .wd-shape-text')?.removeAttribute('contenteditable');
    const sel = document.getSelection();
    let ts = sel?.rangeCount ? shapeTextOf(sel.getRangeAt(0).startContainer) : null;
    const boxes = ed.current.querySelectorAll('.wd-shape-box');
    if (!ts && was.i >= 0 && boxes.length === was.n) {
      ts = boxes[was.i]?.querySelector(':scope > .wd-shape-text') || null;
      if (ts) { const end = document.createRange(); end.selectNodeContents(ts); end.collapse(false); sel.removeAllRanges(); sel.addRange(end); }
    }
    const img = ts?.parentElement?.querySelector(':scope > img');
    if (!img || !objEditable(img) || setupRef.current.review.track) return;
    const r = sel.getRangeAt(0).cloneRange();
    ts.setAttribute('contenteditable', 'true');
    shapeEditRef.current = ts.parentElement;
    ts.focus({ preventScroll: true });
    sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    setShapeEdit(ts.parentElement);
    setSelImg(img);
  };
  // Co-editing: undo / redo reverse (or repeat) only this person's own changes.
  const liveStep = (r) => { if (r?.skipped) toast(t('Part of this couldn’t be undone: someone else has changed that paragraph since.'), { type: 'warning' }); };
  const undo = () => { if (!canEdit('history')) return; if (collab) { clearTimeout(emitTimer.current); emit(); const was = shapeEditWas(); liveStep(liveRef.current?.undo()); if (was.i >= 0) shapeEditResume(was); return; } if (typingTimer.current) pushHistory(); const h = hist.current; if (h.i > 0) { h.i -= 1; applySnap(h.stack[h.i]); } };
  const undoRef = useRef(null);
  undoRef.current = undo;
  const altRef = useRef(null); // opens Alt Text for the picture last inserted
  const redo = () => { if (!canEdit('history')) return; if (collab) { const was = shapeEditWas(); liveStep(liveRef.current?.redo()); if (was.i >= 0) shapeEditResume(was); return; } if (typingTimer.current) pushHistory(); const h = hist.current; if (h.i < h.stack.length - 1) { h.i += 1; applySnap(h.stack[h.i]); } };
  /** Call after any change made by a command. */
  const changed = () => { if (ed.current) renumberLists(ed.current); syncRefs(); pushHistory(); emit(); refresh(); };

  /* ----- Formatting state for the ribbon ----- */
  const refreshFrame = useRef(0);
  const countTimer = useRef(0);
  /** Whether `test` holds for `el` or an inline ancestor (up to its paragraph). */
  const upTo = (el, test) => { for (let n = el; n && n !== ed.current && !/^(P|H[1-6]|LI|TD|TH|DIV|BLOCKQUOTE|PRE)$/.test(n.tagName); n = n.parentElement) if (test(n)) return true; return false; };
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
      const cellEl = el.closest('td,th');
      const next = {
        cellW: cellEl ? Math.round((cellEl.getBoundingClientRect().width / (zoomRef.current || 1) / pxPerIn) * CM * 100) / 100 : 0,
        // From the element and its inline ancestors (queryCommandState costs several ms a key on long documents).
        bold: (parseInt(cs.fontWeight, 10) || 400) >= 600, italic: /italic|oblique/.test(cs.fontStyle),
        underline: upTo(el, (n) => n.tagName === 'U' || (n.tagName === 'INS' && !n.classList.contains('rev-ins')) || /underline/.test(n.style?.textDecoration || n.style?.textDecorationLine || '')),
        strike: upTo(el, (n) => n.tagName === 'S' || n.tagName === 'STRIKE' || (n.tagName === 'DEL' && !n.classList.contains('rev-del')) || /line-through/.test(n.style?.textDecoration || n.style?.textDecorationLine || '')),
        sub: upTo(el, (n) => n.tagName === 'SUB' || n.style?.verticalAlign === 'sub'), sup: upTo(el, (n) => n.tagName === 'SUP' || n.style?.verticalAlign === 'super'),
        ul: list?.tagName === 'UL', ol: list?.tagName === 'OL',
        align: getComputedStyle(el.closest('.wd-shape-text') || block || el).textAlign,
        font: firstFont(cs.fontFamily) || DEFAULT_FONT, size: ptOfPx(cs.fontSize) || DEFAULT_SIZE_PT,
        style, inTable: !!el.closest('td,th'), link: el.closest('a'), level: levelOfTag(block?.tagName),
        lineHeight: (block && block.style.lineHeight) || '',
        ...(() => {
          const b = block && block !== ed.current ? getComputedStyle(block) : null;
          const cm = (v) => Math.round(((parseFloat(v) || 0) / pxPerIn) * CM * 100) / 100;
          const pt = (v) => Math.round((parseFloat(v) || 0) * 0.75 * 10) / 10;
          return b ? { indentL: cm(b.marginLeft), indentR: cm(b.marginRight), firstLine: cm(b.textIndent), before: pt(b.marginTop), after: pt(b.marginBottom), lnSkip: block.classList.contains('ln-skip') }
            : { indentL: 0, indentR: 0, firstLine: 0, before: 0, after: 8, lnSkip: false };
        })(),
      };
      // Re-render the (large) ribbon only when what it shows changed, not on every key press.
      setFmt((prev) => (Object.keys(next).length === Object.keys(prev).length && Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next));
    });
    scheduleCounts();
    if (immersiveRef.current?.lineFocus) requestAnimationFrame(() => placeBand());
  };
  /**
   * Word count, page count, page breaks, line numbers and the comments list are measured when typing pauses, in
   * idle time; long documents wait a little longer so typing never waits for them.
   */
  const idleRef = useRef(0);
  const scheduleCounts = () => {
    clearTimeout(countTimer.current);
    if (idleRef.current && window.cancelIdleCallback) window.cancelIdleCallback(idleRef.current);
    const big = (ed.current?.childElementCount || 0) > 300;
    countTimer.current = setTimeout(() => {
      if (window.requestIdleCallback) idleRef.current = window.requestIdleCallback(() => { idleRef.current = 0; updateCounts(); }, { timeout: 1500 });
      else updateCounts();
    }, big ? 800 : 250);
  };
  /** Layout → Line Numbers: one number per line of text, in the left margin (tables and suppressed paragraphs skipped). */
  const lineNumbersOf = (el, page, z, ph, force) => {
    const mode = force || setupRef.current.lineNumbers;
    if (mode === 'none') return [];
    const top0 = page.getBoundingClientRect().top;
    const boxes = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const r = document.createRange();
    for (let t = w.nextNode(); t && boxes.length < 20000; t = w.nextNode()) {
      if (!t.nodeValue.replace(/\u200B/g, '').trim() || t.parentElement.closest('.ln-skip,td,th,.doc-cover')) continue;
      r.selectNodeContents(t);
      for (const b of r.getClientRects()) if (b.width > 0.5) boxes.push([(b.top - top0) / z, (b.bottom - top0) / z]);
    }
    boxes.sort((a, b) => a[0] - b[0]);
    const lines = [];
    for (const [t, b] of boxes) {
      const last = lines[lines.length - 1];
      if (last && t < last.bottom - Math.min(4, (b - t) / 2)) { last.bottom = Math.max(last.bottom, b); continue; }
      lines.push({ top: t, bottom: b });
    }
    let n = 0; let pg = -1;
    return lines.map((l) => {
      const p = Math.floor(l.top / ph);
      if (mode === 'page' && p !== pg) { n = 0; pg = p; }
      n += 1;
      return { top: Math.round(l.top), h: Math.round(l.bottom - l.top), n };
    });
  };
  const updateCounts = () => {
    const el = ed.current;
    const page = pageRef.current;
    if (!el || !page) return;
    layoutBreaks();
    // The text, paragraph by paragraph (walking the text nodes is much cheaper than innerText on long documents);
    // tracked deletions and hidden index / authority marks don't count.
    let text = '';
    let lastBlock = null;
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const p = n.parentElement;
      if (p.closest('del.rev-del, .doc-xe, .doc-ta')) continue;
      const b = p.closest('.wd-shape-text') || p.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,div,blockquote,pre'); // text in a shape: its own lines
      if (b !== lastBlock) { if (text) text += '\n'; lastBlock = b; }
      text += n.nodeValue.replace(/\u200B/g, '');
    }
    const words = (text.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    // Measured on screen (zoomed), then scaled back to page units — by the zoom the page really has (phones show
    // the text reflowed at 100% whatever the zoom setting, which used to count a one-line document as 2 pages).
    const z = pageZoom(page, zoomRef.current);
    const ph = pageInches(setupRef.current).h * pxPerIn;
    const box = page.getBoundingClientRect();
    // From the text's own height (the page is drawn as whole pages, so its height can't be used).
    const m = marginsOf(setupRef.current);
    const pages = Math.max(1, Math.ceil((el.getBoundingClientRect().height / z + (m[0] + m[2]) * pxPerIn - 2) / ph));
    // Comments, in document order (one comment may span several pieces of text).
    const byId = new Map();
    el.querySelectorAll('span.doc-comment[data-cid]').forEach((s) => {
      const c = byId.get(s.dataset.cid);
      if (c) { c.quote += s.textContent; return; }
      const th = commentThread(setupRef.current, s.dataset.cid, s);
      byId.set(s.dataset.cid, { cid: s.dataset.cid, text: s.dataset.comment || '', author: s.dataset.author || '', at: Number(s.dataset.at) || 0, quote: s.textContent, replies: th.replies, resolved: th.resolved });
    });
    const list = [...byId.values()];
    setComments((prev) => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
    setNumCss(numberingCss(el)); // Word's list and heading numbers ("1.1", "(a)") drawn with CSS counters
    setConflicts(el.querySelectorAll('.doc-conflict').length); // paragraphs two people changed at once
    if (a11yRef.current) setA11y((prev) => ({ ...prev, issues: docAccessibility(el) }));
    const ln = lineNumbersOf(el, page, z, ph);
    setLineNums((prev) => (JSON.stringify(prev) === JSON.stringify(ln) ? prev : ln));
    let cur = 1;
    const r = rangeRef.current;
    if (r) {
      const rect = (r.getClientRects()[0] || elOf(r.startContainer)?.getBoundingClientRect());
      if (rect) cur = Math.min(pages, Math.max(1, Math.floor((rect.top - box.top) / (ph * z)) + 1));
    }
    const nc = { words, chars: text.replace(/\s/g, '').length, charsAll: text.replace(/\n/g, '').length, pages, page: cur };
    setCounts((prev) => (Object.keys(nc).every((k) => prev[k] === nc[k]) ? prev : nc));
    syncView(pages);
  };
  /**
   * Print Layout: content after a manual page break starts at the top of the next page (below its top margin).
   * The space is given by a stylesheet rule per break (never written into the document), so the page count and
   * everything after the break move down as they do in Word.
   */
  const breakStyle = useRef(null);
  const layoutBreaks = () => {
    const el = ed.current; const page = pageRef.current; const st = breakStyle.current;
    if (!el || !page || !st) return;
    const v = vwRef.current;
    const on = v.mode === 'print' && !narrowRef.current && !immersiveRef.current && setupRef.current.columns.n < 2;
    const breaks = on ? [...el.children].map((k, i) => [k, i]).filter(([k]) => k.classList.contains('page-break')) : [];
    if (!breaks.length) { if (st.textContent) st.textContent = ''; return; }
    // 1. Measure each break where it sits with no extra space (one layout), 2. add the space each one needs.
    st.textContent = breaks.map(([, i]) => `.wd-editable > :nth-child(${i + 1}){margin:0 !important;height:0 !important;}`).join('');
    const z = zoomRef.current || 1;
    const ph = pageInches(setupRef.current).h * pxPerIn;
    const mt = marginsOf(setupRef.current)[0] * pxPerIn;
    const top0 = page.getBoundingClientRect().top;
    const tops = breaks.map(([b]) => (b.getBoundingClientRect().top - top0) / z);
    const nextMargins = breaks.map(([b]) => { const nx = b.nextElementSibling; return nx ? parseFloat(getComputedStyle(nx).marginTop) || 0 : 0; });
    let shift = 0;
    st.textContent = breaks.map(([, i], k) => {
      const y = tops[k] + shift;
      const target = (Math.floor(y / ph) + 1) * ph + mt; // where the next paragraph's text should start
      const h = Math.max(0, target - y - 1 - nextMargins[k]);
      shift += h;
      return `.wd-editable > :nth-child(${i + 1}){margin:0 !important;height:${h.toFixed(1)}px !important;}`;
    }).join('');
  };
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // Live co-editing: changes go to the room as paragraphs; others' come back without disturbing the paragraph
  // being typed in; their carets are drawn in their colour with their name.
  // Others' changes re-measure the word and page counts (and the rest of the status bar) like typing does.
  const appliedRef = useRef(null);
  appliedRef.current = (info) => { if (info?.others) liveShapeResume(); scheduleCounts(); refresh(); };
  const onApplied = useCallback((info) => appliedRef.current?.(info), []);
  const live = useDocLive({ ed, setupRef, setSetup: setSetupState, collab, readOnly: false, onApplied, startHtml: html, clean: cleanMf });
  liveRef.current = collab ? live : null;
  useEffect(() => { if (collab) setHistState(live.hist); }, [collab, live.hist]);
  useEffect(() => {
    if (!collab) return undefined;
    const send = () => { if (ed.current && document.activeElement === ed.current) collab.sendCursor(live.caret()); };
    document.addEventListener('selectionchange', send);
    return () => document.removeEventListener('selectionchange', send);
  }, [collab, live.caret]); // eslint-disable-line react-hooks/exhaustive-deps
  const [carets, setCarets] = useState([]);
  useLayoutEffect(() => {
    const next = collab ? peerCarets(ed.current, peers, pageZoom(pageRef.current, zoom), pageRef.current) : [];
    setCarets((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next)); // unchanged: no render
  }, [collab, peers, live.tick, zoom, effMode]);

  // The shared document's state (live editing): not saved, offline, or this person can't edit it any more.
  const liveNote = !collab || !status ? null
    : status.error === 'access' ? { kind: 'error', text: t('You can’t edit this document any more. Your latest changes weren’t saved.') }
      : status.error ? { kind: 'error', text: t('Your changes couldn’t be saved: {msg}', { msg: String(status.error).slice(0, 200) }) }
        : status.readOnly ? { kind: 'info', text: t('You can view this document, but not edit it.') }
          : status.offline ? { kind: 'info', text: t('You’re offline. Your changes will be saved when you’re back online.') } : null;

  /* ----- Mount ----- */
  useLayoutEffect(() => {
    const el = ed.current;
    const { body } = splitDoc(html);
    el.innerHTML = sanitizeHtml(body) || '<p><br></p>';
    if (!el.firstElementChild) el.innerHTML = '<p><br></p>';
    if (!el.textContent.trim() && !el.querySelector('img,table') && isDefaultDesign(setupRef.current.design)) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(userKey('design-default', whoRef.current)) || 'null'); } catch { /* none */ }
      if (saved) { setupRef.current = { ...setupRef.current, design: validDesign(saved) }; setSetupState(setupRef.current); }
    }
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* old browsers */ }
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(el.firstElementChild || el, 0); r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
    hist.current = { stack: [snapOf({ text: [0, 0], path: null })], i: 0 };
    origBody.current = el.innerHTML; // Review → Compare with the version you opened
    el.querySelectorAll('[id]').forEach((n) => { if (n.id && !knownIds.current.has(n.id)) knownIds.current.set(n.id, n); }); // which element has which id
    // Small screens start zoomed to fit the page's width.
    const avail = (canvasRef.current?.clientWidth || 0) - 16;
    const pw = pageInches(setupRef.current).w * pxPerIn;
    if (avail > 0 && avail < pw) setZoom(Math.max(0.3, Math.floor((avail / pw) * 100) / 100));
    refresh();
    updateCounts();
    lastEmitted.current = joinDoc(setupRef.current, el.innerHTML); // what "unchanged" looks like
    // A Word file with things the editor can't keep: say so once, before anything is saved over it.
    const notes = setupRef.current.importNotes || [];
    if (notes.length) {
      setupRef.current = { ...setupRef.current, importNotes: [] };
      setSetupState(setupRef.current);
      hist.current.stack[0] = snapOf({ text: [0, 0], path: null });
      setDlg({ kind: 'importNotes', notes });
      // Not a change by itself (closing now mustn't ask to save): the list is dropped with the first real edit.
      lastEmitted.current = joinDoc(setupRef.current, el.innerHTML);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the document is loaded once per editing session

  useEffect(() => {
    const onSel = () => {
      // Typing in a shape ends when the caret goes elsewhere in the page.
      const box = shapeEditRef.current;
      const sel = document.getSelection();
      const n = sel?.rangeCount ? sel.getRangeAt(0).startContainer : null;
      if (box && n && ed.current?.contains(n) && !box.querySelector(':scope > .wd-shape-text')?.contains(n)) exitShapeTextRef.current(false);
      const before = rangeRef.current; saveRange(); if (rangeRef.current !== before) refresh();
    };
    document.addEventListener('selectionchange', onSel);
    const el = ed.current;
    const onBefore = (e) => {
      if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); return; }
      if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); return; }
      if (e.target?.classList?.contains('wd-shape-text')) {
        // Text in a shape: not tracked (it can't be marked there), protected as the rest; Enter is a new line in it.
        const rvw = setupRef.current.review;
        if (!allowEdit(rvw, e.inputType?.startsWith('format') ? 'format' : 'text')) { e.preventDefault(); return; }
        if (rvw.track && !e.inputType?.startsWith('format')) { e.preventDefault(); shapeTrackRefused(); return; }
        if (e.inputType === 'insertParagraph') { e.preventDefault(); document.execCommand('insertLineBreak'); }
        return;
      }
      beforeInputRef.current?.(e); // Track Changes and Restrict Editing
      // A footnote or endnote is one paragraph: Enter there starts a new line (a second paragraph would be a second
      // note with the same id).
      if (!e.defaultPrevented && e.inputType === 'insertParagraph' && caretInNote()) { e.preventDefault(); document.execCommand('insertLineBreak'); }
    };
    el.addEventListener('beforeinput', onBefore);
    // Input methods (Android keyboards, Chinese/Japanese IMEs): composition can't be stopped or marked while it runs.
    // With Track Changes or Restrict Editing, the paragraphs it touches are kept as they were when it starts; when it
    // ends they are put back, and (Track Changes) what changed goes in as a tracked deletion and insertion, side by
    // side (a word composed again from a collapsed caret: only the new letters). Protected: nothing is kept.
    const topOf = (n) => { while (n && n.parentNode !== el) n = n.parentNode; return n; };
    const point = (p) => { const r = document.createRange(); r.setStart(p.node, p.offset); r.collapse(true); return r; };
    const onCompStart = () => {
      composing.current = null;
      const rvw = setupRef.current.review;
      const blocked = !allowEdit(rvw, 'text');
      if (!blocked && !rvw.track) return;
      const sel = document.getSelection();
      const r = sel.rangeCount ? sel.getRangeAt(0) : null;
      if (!r || !el.contains(r.commonAncestorContainer)) return;
      let first = topOf(r.startContainer); let last = topOf(r.endContainer);
      if (!first || !last) { first = el.firstChild; last = el.lastChild; } // the caret between paragraphs: all of them
      if (!first) return;
      const nodes = [];
      for (let n = first; n; n = n.nextSibling) { nodes.push(n); if (n === last) break; }
      composing.current = {
        blocked, prev: first.previousSibling, next: last.nextSibling, clones: nodes.map((n) => n.cloneNode(true)),
        text: nodes.map((n) => n.textContent).join(''), at: textOffsetIn(nodes, r.startContainer, r.startOffset),
      };
    };
    const onCompEnd = () => {
      const c = composing.current;
      composing.current = null;
      if (!c || (c.prev && c.prev.parentNode !== el) || (c.next && c.next.parentNode !== el)) return;
      const region = [];
      for (let n = c.prev ? c.prev.nextSibling : el.firstChild; n && n !== c.next; n = n.nextSibling) region.push(n);
      const now = region.map((n) => n.textContent).join('');
      if (!c.blocked && now === c.text) return;
      const { at, gone, added } = textChange(c.text, now);
      region.forEach((n) => n.remove());
      if (c.next) c.next.before(...c.clones); else el.append(...c.clones);
      const sel = document.getSelection();
      if (c.blocked) { // put back as it was, nothing reported
        const p = textPoint(c.clones, c.at);
        if (p) { const r = point(p); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange(); }
        return;
      }
      const a = textPoint(c.clones, at); const b = textPoint(c.clones, at + gone);
      if (!a || !b) return;
      pushHistory();
      const me = authorRef.current;
      let r = point(a);
      if (gone) {
        r.setEnd(b.node, b.offset);
        const res = trackDelete(r, me, el);
        r = res?.last?.isConnected ? (() => { const x = document.createRange(); x.setStartAfter(res.last); x.collapse(true); return x; })() : point(a);
      }
      let caret = r;
      if (added) {
        const here = elOf(r.startContainer);
        const own = here?.closest('ins.rev-ins');
        const inDel = here?.closest('del.rev-del');
        let node;
        if (own && own.dataset.author === me && !inDel) node = document.createTextNode(added); // typing on in my own insertion
        else {
          if (inDel) r.setStartAfter(inDel);
          node = revEl(document, 'ins', me);
          node.textContent = added;
        }
        r.insertNode(node);
        caret = document.createRange(); caret.setStartAfter(node); caret.collapse(true);
      }
      sel.removeAllRanges(); sel.addRange(caret); rangeRef.current = caret.cloneRange();
      el.normalize();
      changed();
    };
    el.addEventListener('compositionstart', onCompStart);
    el.addEventListener('compositionend', onCompEnd);
    return () => {
      el.removeEventListener('compositionstart', onCompStart); el.removeEventListener('compositionend', onCompEnd);
      document.removeEventListener('selectionchange', onSel); el.removeEventListener('beforeinput', onBefore);
      cancelAnimationFrame(refreshFrame.current); clearTimeout(countTimer.current); clearTimeout(typingTimer.current);
      clearTimeout(syncTimer.current); clearTimeout(emitTimer.current);
      if (idleRef.current && window.cancelIdleCallback) window.cancelIdleCallback(idleRef.current);
      idleRef.current = 0;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the editor (or the file): report the last keystrokes still waiting for the batched report, so the
  // final ~¼ s of typing is never lost. A layout-effect cleanup runs before the room (useCoEdit) closes.
  const unsentRef = useRef(() => false);
  // Live: only when something is really unsent (typed but not sent, or the room still sending / offline), so an
  // open live document doesn't make the browser ask "Leave site?" every time.
  const statusRef = useRef(status);
  statusRef.current = status;
  unsentRef.current = () => {
    if (!ed.current) return false;
    if (!liveRef.current) return pageHtml() !== lastEmitted.current;
    const st = statusRef.current || {};
    return pendingOn.current || !!(st.saving || st.unsent || st.offline) || !!liveRef.current.pending?.();
  };
  useLayoutEffect(() => () => {
    clearTimeout(emitTimer.current);
    try { if (unsentRef.current()) emit(); } catch { /* the page is already gone */ }
  }, [emit]);
  // Closing the tab with keystrokes not yet reported: report them now, and let the browser ask (they may still be on their way).
  useEffect(() => {
    const onUnload = (e) => {
      if (!unsentRef.current()) return;
      clearTimeout(emitTimer.current);
      emit();
      e.preventDefault(); e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [emit]);

  // Close menus on outside click / Escape.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!e.target.closest?.(`[data-menu="${menu}"]`)) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(null); ed.current?.focus({ preventScroll: true }); restoreSel(); } };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { updateCounts(); }, [setup, zoom, effMode, immersive]); // eslint-disable-line react-hooks/exhaustive-deps
  // Design → Fonts / Paragraph Spacing (and undoing them) change the text's font and size: the Home boxes follow.
  useEffect(() => { refresh(); }, [setup.design, setup.text]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rotating or resizing (tablets, split windows): a page wider than the window is zoomed to fit again.
  useEffect(() => {
    const onResize = () => {
      if (narrowRef.current) return; // phones reflow the text instead
      const avail = (canvasRef.current?.clientWidth || 0) - 16;
      const pw = pageInches(setupRef.current).w * pxPerIn;
      if (avail > 0 && avail < pw * zoomRef.current) setZoom(Math.max(0.3, Math.floor((avail / pw) * 100) / 100));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('orientationchange', onResize); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Menus are placed in window coordinates under their button and kept inside the window, so a scrolled
  // (phone) ribbon can't clip them. Scrolling the ribbon or resizing closes the open menu.
  const rootRef = useRef(null);
  const ribbonRef = useRef(null);
  useRibbonFit(ribbonRef, tab);
  useF6Regions(rootRef, ['.wd-tablist [role="tab"][aria-selected="true"]', '.wd-editable', '.wd-status']);
  useTipPlacement(rootRef);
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

  // Phones: the editor keeps clear of the on-screen keyboard (visualViewport), so the compact toolbar sits just
  // above it, and the line being typed is scrolled into view above the toolbar.
  useEffect(() => {
    const root = rootRef.current;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!narrow || !root) return undefined;
    const place = () => {
      const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      root.style.setProperty('--wd-kb', `${kb > 60 ? kb : 0}px`);
      setKbOpen(kb > 60);
    };
    const caretInView = () => {
      const c = canvasRef.current;
      const sel = document.getSelection();
      if (!c || !sel?.rangeCount || !ed.current?.contains(sel.anchorNode)) return;
      const r = sel.getRangeAt(0).getClientRects()[0] || elOf(sel.anchorNode)?.getBoundingClientRect();
      if (!r) return;
      const box = c.getBoundingClientRect();
      if (r.bottom > box.bottom - 12) c.scrollTop += r.bottom - box.bottom + 48;
      else if (r.top < box.top + 8) c.scrollTop -= box.top - r.top + 48;
    };
    let raf = 0;
    const onSel = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(caretInView); };
    place();
    vv?.addEventListener('resize', place);
    vv?.addEventListener('scroll', place);
    vv?.addEventListener('resize', onSel);
    document.addEventListener('selectionchange', onSel);
    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener('resize', place); vv?.removeEventListener('scroll', place); vv?.removeEventListener('resize', onSel);
      document.removeEventListener('selectionchange', onSel);
      root.style.removeProperty('--wd-kb');
      setKbOpen(false);
    };
  }, [narrow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!narrow) setMsheet(false); }, [narrow]);
  // A dialog, pane or Read Mode opened from the sheet takes its place.
  useEffect(() => { if (dlg || showComments || pane || showSel || vw.nav || readMode || find.open) setMsheet(false); }, [dlg, showComments, pane, showSel, vw.nav, readMode, find.open]);

  /* ----- Commands ----- */
  const exec = (cmd, val = null) => {
    if (!canEdit('format')) return;
    if (!restoreSel()) return;
    const ts = inShapeText();
    const al = { justifyLeft: 'left', justifyCenter: 'center', justifyRight: 'right', justifyFull: 'justify' }[cmd];
    if (ts) {
      // In a shape: alignment is the shape text's own; paragraph commands (lists, indents, styles) don't apply.
      if (al) { pushHistory(); ts.style.textAlign = al; changed(); return; }
      if (/^(insert(Un)?orderedList|indent|outdent|formatBlock|insertHorizontalRule|insertParagraph|insertHTML)$/.test(cmd)) return;
    }
    // Paragraph alignment is set on the selected paragraphs themselves: the browser's justify commands split, nest
    // or reorder paragraphs that hold a shape (and put the alignment on a floating picture instead).
    if (al) { alignParagraphs(al); return; }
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
    if (!r || inShapeText()) return []; // text in a shape isn't a paragraph of the document

    ensureParagraphs();
    const r2 = document.getSelection().rangeCount ? document.getSelection().getRangeAt(0) : r;
    const start = elOf(r2.startContainer)?.closest(BLOCK_SEL);
    const all = [...ed.current.querySelectorAll(BLOCK_SEL)].filter((b) => r2.intersectsNode(b));
    const leaves = all.filter((b) => !all.some((o) => o !== b && b.contains(o)));
    const out = leaves.length ? leaves : start && inEditor(start) ? [start] : [];
    return out.filter((b) => b !== ed.current);
  };

  const blockOp = (fn) => {
    if (!canEdit('format')) return;
    const off = saveOffsets();
    pushHistory();
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    blocks.forEach(fn);
    restoreOffsets(off);
    changed();
  };
  /** Align Left / Center / Right / Justify: the selected paragraphs, and table cells whose text isn't in a paragraph. */
  const alignParagraphs = (al) => {
    const off = saveOffsets();
    pushHistory();
    const blocks = selectedBlocks();
    const sel = document.getSelection();
    const r = sel.rangeCount && inEditor(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0) : rangeRef.current;
    const cells = r ? [...ed.current.querySelectorAll('td,th')].filter((c) => r.intersectsNode(c) && !c.querySelector(BLOCK_SEL)) : [];
    const all = [...blocks, ...cells].filter((b) => !b.closest('[contenteditable="false"]')); // not generated tables (contents…)
    if (!all.length) return;
    all.forEach((b) => alignBlock(b, al));
    restoreOffsets(off);
    changed();
  };

  /** Apply inline CSS (and/or a class) to the selection, like Word's character formatting. */
  const applyInline = (styles, { cls, clearCls } = {}) => {
    if (!canEdit(cls === 'wd-new-comment' ? 'comment' : 'format')) return;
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
    if (!n || n < 1 || n > 1638) { toast(t('Enter a font size between 1 and 1638'), { type: 'warning' }); return; }
    applyInline({ 'font-size': `${n}pt` });
  };
  const stepFont = (dir) => setSize(Math.max(1, Math.min(1638, (fmt.size || DEFAULT_SIZE_PT) + dir)));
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
        target = retagEl(b, st.tag); // keeps its id, block id, numbering and other classes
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
    if (!canEdit('format')) return;
    const r = restoreSel();
    if (!r || r.collapsed) { toast(t('Select the text to change its case'), { type: 'info' }); return; }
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
    // Track Changes: text already marked deleted and fixed pieces (fields, references) keep their case.
    const tracking = setupRef.current.review.track;
    if (tracking) {
      for (let k = segs.length - 1; k >= 0; k -= 1) {
        const p = segs[k].t.parentElement;
        if (p?.closest('del.rev-del') || (p?.closest('[contenteditable="false"]') && p.closest('[contenteditable="false"]') !== ed.current)) segs.splice(k, 1);
      }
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
    if (tracking) {
      // Each changed run is marked deleted, with its new text inserted beside it (as Word does); text still waiting
      // in the person's own insertion just changes.
      let first = null; let last = null;
      for (const g of segs) {
        const len = g.e - g.s;
        const was = g.t.nodeValue.slice(g.s, g.e);
        const now = out.slice(i, i + len);
        i += len;
        if (was === now) continue;
        let a = 0; while (was[a] === now[a]) a += 1;
        let b = len; while (b > a && was[b - 1] === now[b - 1]) b -= 1;
        if (g.t.parentElement?.closest('ins.rev-ins')?.getAttribute('data-author') === author) {
          g.t.nodeValue = g.t.nodeValue.slice(0, g.s) + now + g.t.nodeValue.slice(g.e);
          first = first || g.t; last = g.t;
          continue;
        }
        const dr = document.createRange();
        dr.setStart(g.t, g.s + a); dr.setEnd(g.t, g.s + b);
        const res = trackDelete(dr, author, ed.current);
        if (!res?.last?.isConnected) continue;
        const n = document.createTextNode(now.slice(a, b));
        res.last.after(n);
        const [ins] = markInserted([n], author);
        first = first || res.first || res.last; last = ins;
      }
      if (first?.isConnected && last?.isConnected) {
        const nr = document.createRange(); nr.setStartBefore(first); nr.setEndAfter(last);
        const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
      }
      changed();
      return;
    }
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
    const n = retagEl(el, tag);
    if (!n.firstChild) n.innerHTML = '<br>';
    swap(el, n);
    return n;
  };

  /** Bullets / Numbering: turn paragraphs into a list, switch a list's kind, or turn list items back into paragraphs. */
  const listCmd = (ordered, type) => {
    if (!canEdit('format')) return;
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
          nl.removeAttribute('data-lt'); // Word's own number format ("1.1", "(a)") gives way to the chosen one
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
        if (b.id) li.id = b.id; // a cross-reference target stays one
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
    if (!canEdit('format')) return;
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
    if (!canEdit('format') || trackRefused('sort')) return;
    const blocks = selectedBlocks();
    if (blocks.length < 2) { toast(t('Select two or more paragraphs or list items to sort'), { type: 'info' }); return; }
    const parent = blocks[0].parentElement;
    if (!blocks.every((b) => b.parentElement === parent)) { toast(t('Select paragraphs at the same level to sort them'), { type: 'info' }); return; }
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
    ['top', 'right', 'bottom', 'left'].forEach((s) => b.style.removeProperty(`border-${s}`));
    b.style.removeProperty('padding');
    const sides = { bottom: ['bottom'], top: ['top'], left: ['left'], right: ['right'], outside: ['top', 'right', 'bottom', 'left'], none: [] }[kind] || [];
    sides.forEach((s) => b.style.setProperty(`border-${s}`, '1px solid #000'));
    if (sides.length) b.style.setProperty('padding', '1pt 4pt');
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

  /** Insert block content (tables, page breaks, lines) after the paragraph holding the caret. */
  // Restrict Editing: every change asks first, by kind (see allowEdit): read only allows nothing, comments only
  // comments, tracked changes only what Track Changes marks (and comments), whichever way the change is asked for.
  const protToast = useRef(0);
  const canEdit = (kind = 'format') => {
    const rvw = setupRef.current.review;
    if (allowEdit(rvw, kind)) return true;
    if (Date.now() - protToast.current > 1500) {
      protToast.current = Date.now();
      const mode = rvw.protect.mode;
      toast(mode === 'tracked' ? t('This document is protected for tracked changes: only edits Track Changes can mark, and comments, are allowed.')
        : t('This document is protected ({mode}). Review → Protect to stop protection.', { mode: t(PROTECT_MODES[mode]) }), { type: 'info' });
    }
    return false;
  };
  const protectedNow = () => !canEdit('text');
  /** Commands Track Changes can't mark (sorting, moving paragraphs, making a new label sheet) wait until it is off. */
  const trackRefused = (what) => {
    if (!setupRef.current.review.track) return false;
    const msg = what === 'sort' ? t('Turn off Track Changes to sort: sorting can’t be marked as tracked changes.')
      : what === 'move' ? t('Turn off Track Changes to move paragraphs: moves can’t be marked as tracked changes.')
        : what === 'update' ? t('Turn off Track Changes to update labels: every label is written again.')
          : t('Turn off Track Changes to set up labels or envelopes: they replace the whole document.');
    toast(msg, { type: 'info' });
    return true;
  };
  /**
   * Track Changes: `el` (a table row, a column's cell, a table, the cover page) deleted as a whole. Its contents are
   * marked deleted and it goes once they are accepted (see settle in docReview); with nothing to mark, it goes now,
   * unless `keep` (an empty cell or row deleted with others that have text: it goes with them).
   */
  const trackGone = (el, keep = false) => {
    const r = document.createRange(); r.selectNodeContents(el);
    trackDelete(r, author, ed.current);
    if (keep || el.querySelector('del.rev-del')) { el.classList.add('rev-gone'); return; }
    if (el.textContent.replace(/[\s\u200B\u00A0]/g, '') || el.querySelector('img, svg, hr, iframe, video, [contenteditable="false"]')) return;
    const row = /^T[DH]$/.test(el.tagName) ? el.parentElement : null;
    const table = /^(TR|TD|TH)$/.test(el.tagName) ? el.closest('table') : null;
    el.remove();
    if (row?.isConnected && !row.cells.length) row.remove();
    if (table?.isConnected && !table.querySelector('tr')) table.remove();
  };
  /** Returns the nodes put in (null when nothing was: protected, or no place for them). */
  const insertBlock = (html, focusSel) => {
    if (protectedNow() || shapeTextRefused()) return null;
    const r = restoreSel();
    if (!r) return null;
    pushHistory();
    const tracking = setupRef.current.review.track;
    ensureParagraphs();
    let block = elOf(r.startContainer);
    while (block && block.parentElement !== ed.current) block = block.parentElement;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nodes = [...tpl.content.childNodes];
    if (!block) ed.current.append(...nodes);
    else if (!block.textContent.replace(/\u200B/g, '').trim() && !block.querySelector('img,table') && block.tagName === 'P') block.replaceWith(...nodes);
    else block.after(...nodes);
    if (tracking) markInserted(nodes, author); // Track Changes: pictures, tables, equations… show as insertions
    const last = nodes[nodes.length - 1];
    if (!last.nextSibling) last.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
    const target = (focusSel && nodes.map((n) => (n.matches?.(focusSel) ? n : n.querySelector?.(focusSel))).find(Boolean)) || last.nextSibling;
    const nr = document.createRange();
    nr.setStart(target, 0); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
    target.scrollIntoView?.({ block: 'nearest' });
    changed();
    return nodes;
  };

  const insertHtmlInline = (html) => {
    if (protectedNow() || shapeTextRefused()) return;
    // Track Changes: placed as exactly given (insertHTML can't be marked), any selection struck through first.
    if (setupRef.current.review.track) { insertFragment(html); return; }
    // Inline content holding a fixed piece (a footnote reference on its own, say) goes in as given: insertHTML
    // rewrites a lone <sup> into a styled <span>, dropping its class, id and contenteditable. Fixed pieces are styled
    // by their class: the computed styles the browser copied with them (font, colours, background) are dropped.
    if (/\scontenteditable\s*=\s*["']?false/i.test(html)) {
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      if (![...tpl.content.children].some((n) => BLOCK_TAGS.test(n.tagName))) {
        tpl.content.querySelectorAll('[contenteditable="false"]').forEach((f) => { if (!f.closest('.wd-shape-box')) [f, ...f.querySelectorAll('[style]')].forEach((n) => { if (n.tagName !== 'IMG') n.removeAttribute('style'); }); });
        insertFragment(tpl.innerHTML);
        return;
      }
    }
    if (!restoreSel()) return;
    pushHistory();
    document.execCommand('styleWithCSS', false, true);
    // Footnote references and other fixed pieces (contenteditable=false) are put out of the paragraph by insertHTML
    // at its end: they go in marked, and are made fixed again once in place.
    document.execCommand('insertHTML', false, html.replace(/(\s)contenteditable\s*=\s*(["']?)false\2/gi, '$1data-wd-ce="false"'));
    ed.current?.querySelectorAll('[data-wd-ce]').forEach((n) => { n.removeAttribute('data-wd-ce'); n.setAttribute('contenteditable', 'false'); });
    saveRange();
    changed();
  };

  /**
   * Insert prepared HTML exactly as given (insertHTML would turn classes into inline styles): blocks go in after the
   * current paragraph, inline content at the cursor, replacing any selection. `placed` (inline content) puts the new
   * nodes right before the change is reported, so it is one undo step.
   */
  const insertFragment = (html, placed = null) => {
    if (protectedNow() || shapeTextRefused()) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    if ([...tpl.content.children].some((n) => BLOCK_TAGS.test(n.tagName))) {
      if (!setupRef.current.review.track) { insertBlock(html); return; }
      // Track Changes: at the cursor, as Word does: the selection is marked deleted, one paragraph goes in as
      // inline text, several split the paragraph at the cursor (see trackedInsertBlocks).
      if (!restoreSel()) return;
      pushHistory();
      ensureParagraphs();
      const sel = document.getSelection();
      const at = sel.rangeCount && ed.current.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0) : restoreSel();
      if (!at) return;
      const caret = trackedInsertBlocks(at, html, author, ed.current);
      sel.removeAllRanges(); sel.addRange(caret);
      rangeRef.current = caret.cloneRange();
      elOf(caret.startContainer)?.scrollIntoView?.({ block: 'nearest' });
      changed();
      return;
    }
    let r = restoreSel();
    if (!r) return;
    pushHistory();
    const tracking = setupRef.current.review.track;
    if (tracking && !r.collapsed) {
      // What it replaces stays visible as a tracked deletion; the new content goes in after it.
      const res = trackDelete(r, author, ed.current);
      r = document.createRange();
      if (res?.last?.isConnected) r.setStartAfter(res.last); else r.setStart(ed.current, ed.current.childNodes.length);
      r.collapse(true);
    } else r.deleteContents();
    let fresh = [...tpl.content.childNodes];
    r.insertNode(tpl.content);
    if (tracking) fresh = markInserted(fresh, author);
    const last = fresh[fresh.length - 1];
    const nr = document.createRange();
    if (last?.isConnected) nr.setStartAfter(last); else nr.setStart(r.endContainer, r.endOffset);
    nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
    placed?.(fresh);
    changed();
  };

  const insertTable = (rows, cols) => {
    setMenu(null);
    const tr = `<tr>${'<td><br></td>'.repeat(cols)}</tr>`;
    insertBlock(`<table><tbody>${tr.repeat(rows)}</tbody></table>`, 'td');
  };

  const insertPicture = async (file) => {
    if (!file || !/^image\//.test(file.type)) { toast(t('Choose a picture file (PNG, JPG, GIF or WEBP)'), { type: 'warning' }); return; }
    try {
      // Downscaled to 2000 px at most and recompressed (photos as JPEG, graphics as PNG); small ones kept as they are.
      const { src, natW } = await shrinkPicture(file);
      const pageW = (pageInches(setupRef.current).w - marginsOf(setupRef.current)[1] - marginsOf(setupRef.current)[3]) * pxPerIn;
      // A file name ("IMG_2041.jpg") isn't a description: no alt text until someone writes one.
      afterSelectedObj(true); // a floating shape or picture selected is kept
      insertHtmlInline(`<img src="${src}" alt="" width="${Math.round(Math.min(natW || 600, 600, pageW))}">`);
      // The picture just added: the last one without alt text before the cursor.
      const r = rangeRef.current;
      const pic = [...ed.current.querySelectorAll('img[alt=""]')].filter((im) => { try { return !r || r.comparePoint(im, 0) < 0; } catch { return false; } }).pop();
      altRef.current = pic ? () => { if (pic.isConnected) { selectNode(pic); setDlg({ kind: 'alt', el: pic }); } } : null;
      toast(t('Picture added. Add alt text so people using screen readers know what it shows.'), { type: 'info', action: { label: t('Add alt text'), onClick: () => altRef.current?.() } });
    } catch (e) {
      toast(e?.message || t('Could not insert the picture'), { type: 'error' });
    }
  };

  /* ----- Insert tab ----- */
  const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const contentWidth = () => { const s = setupRef.current; const m = marginsOf(s); return (pageInches(s).w - m[1] - m[3]) * pxPerIn; };
  const closeDlg = () => { setDlg(null); ed.current?.focus({ preventScroll: true }); restoreSel(); };
  // Live: the list goes from the shared document now, so it isn't shown again to the next person who opens it.
  const closeNotes = () => { closeDlg(); liveRef.current?.sync(); };
  const selectNodeText = (node) => {
    if (!node) return;
    const r = document.createRange(); r.selectNodeContents(node);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
  };

  /** Shapes, icons, 3D models, SmartArt and charts go into the document as pictures drawn from SVG. */
  const insertDrawn = async (svg, w, h, alt, showW = w) => {
    setMenu(null);
    try {
      const src = await svgToPng(svg, w, h);
      insertHtmlInline(`<img src="${src}" alt="${escHtml(alt).slice(0, 200)}" width="${Math.round(Math.min(showW, contentWidth()))}">`);
    } catch (e) {
      toast(e?.message || t('Could not insert the picture'), { type: 'error' });
    }
  };

  /* Pages */
  const removeCoverNodes = () => {
    const c = ed.current.querySelector(':scope > .doc-cover:not(.rev-gone)');
    if (!c) return false;
    // Track Changes: the cover's text and the page break after it are marked deleted (it goes once accepted).
    if (setupRef.current.review.track) {
      const pb = c.nextElementSibling?.classList.contains('page-break') ? c.nextElementSibling : null;
      trackGone(c);
      if (pb) { const r = document.createRange(); r.selectNode(pb); trackDelete(r, author, ed.current); }
      return true;
    }
    if (c.nextElementSibling?.classList.contains('page-break')) c.nextElementSibling.remove();
    c.remove();
    return true;
  };
  const insertCover = (id) => {
    if (!canEdit('format')) return;
    setMenu(null);
    if (!restoreSel()) return;
    pushHistory();
    removeCoverNodes();
    const tpl = document.createElement('template');
    tpl.innerHTML = coverHtml(id, { title: docTitle, author, date: new Date().toLocaleDateString(undefined, { dateStyle: 'long' }) });
    const fresh = [...tpl.content.childNodes];
    ed.current.prepend(tpl.content);
    if (setupRef.current.review.track) markInserted(fresh, author); // Track Changes: the new cover shows as inserted
    selectNodeText(ed.current.querySelector(':scope > .doc-cover .doc-title'));
    canvasRef.current?.scrollTo({ top: 0 });
    changed();
  };
  const removeCover = () => {
    if (!canEdit('format')) return;
    setMenu(null);
    if (!restoreSel()) return;
    pushHistory();
    if (!removeCoverNodes()) { toast(t('This document has no cover page'), { type: 'info' }); return; }
    if (!ed.current.firstElementChild) ed.current.innerHTML = '<p><br></p>';
    const r = document.createRange(); r.setStart(ed.current.firstElementChild, 0); r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    changed();
  };
  const PB = '<div class="page-break" contenteditable="false"></div>';
  const blankPage = () => {
    insertBlock(`${PB}<p class="wd-blank-target"><br></p>${PB}`, 'p.wd-blank-target');
    const p = ed.current.querySelector('.wd-blank-target');
    // Only its marker class goes: with Track Changes on it is also marked as inserted (rev-block).
    if (p) { p.classList.remove('wd-blank-target'); if (!p.classList.length) p.removeAttribute('class'); emit(); }
  };

  /* Illustrations */
  const captureScreen = async () => {
    setMenu(null);
    if (!navigator.mediaDevices?.getDisplayMedia) { toast(t('This browser can’t take screenshots. Paste one with Ctrl+V instead.'), { type: 'warning' }); return; }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream; video.muted = true; video.playsInline = true;
      await video.play();
      await new Promise((r) => setTimeout(r, 250)); // let the first real frame arrive
      const cv = document.createElement('canvas');
      cv.width = video.videoWidth; cv.height = video.videoHeight;
      cv.getContext('2d').drawImage(video, 0, 0);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      if (blob) await insertPicture(new File([blob], 'Screenshot.png', { type: 'image/png' }));
    } catch (e) {
      if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') toast(t('Could not take the screenshot'), { type: 'error' });
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
    }
  };

  /* Media */
  const insertVideo = ({ url, title }) => {
    let u = url.trim();
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try { new URL(u); } catch { toast(t('Enter the video’s web address'), { type: 'warning' }); return; } // eslint-disable-line no-new
    setDlg(null);
    insertBlock(`<p class="doc-video"><a href="${escHtml(u)}" target="_blank" rel="noopener noreferrer">▶  ${escHtml(title.trim() || u)}</a></p>`);
  };

  /* Links: bookmarks and cross-references */
  const bookmarkNames = () => [...(ed.current?.querySelectorAll('.doc-bookmark[id]') || [])].map((b) => b.id);
  const addBookmark = (nm) => {
    if (!canEdit('format')) return;
    const r = restoreSel();
    if (!r) return;
    pushHistory();
    ed.current.querySelector(`.doc-bookmark[id="${CSS.escape(nm)}"]`)?.remove();
    const mark = Object.assign(document.createElement('span'), { className: 'doc-bookmark', id: nm });
    const at = r.cloneRange(); at.collapse(true);
    at.insertNode(mark);
    setDlg(null);
    changed();
    toast(t('Bookmark “{name}” added', { name: nm }), { type: 'success' });
  };
  const goToTarget = (id) => {
    const t = id && ed.current.querySelector(`#${CSS.escape(id)}`);
    if (!t) return;
    setDlg(null);
    ed.current.focus({ preventScroll: true });
    const r = document.createRange();
    if (t.classList.contains('doc-bookmark')) r.setStartAfter(t); else r.setStart(t, 0);
    r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    t.scrollIntoView({ block: 'center' });
  };
  const deleteBookmark = (nm) => { if (!canEdit('format')) return; pushHistory(); ed.current.querySelector(`.doc-bookmark[id="${CSS.escape(nm)}"]`)?.remove(); changed(); setDlg({ kind: 'bookmark' }); };
  const crossRefTargets = () => ({
    headings: [...ed.current.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => entryText(h)).map((h) => ({ el: h, label: entryText(h).slice(0, 80), level: Number(h.tagName[1]) })),
    bookmarks: bookmarkNames().map((n) => ({ id: n, label: n })),
    captions: Object.fromEntries(CAPTION_LABELS.map((L) => [L, [...ed.current.querySelectorAll(`p.doc-caption.cap-${L.toLowerCase()}`)].map((el) => ({
      el, label: entryText(el).slice(0, 80), ref: `${L} ${el.querySelector('.cap-num')?.textContent || ''}`.trim(),
    }))])),
  });
  const insertCrossRef = (type, target, asLink) => {
    setDlg(null);
    if (!target) return;
    let id = target.id;
    let text = target.label;
    if (target.el) {
      if (!target.el.isConnected) return;
      if (!target.el.id) target.el.id = `Ref${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      id = target.el.id;
      text = type === 'heading' ? entryText(target.el) : target.ref;
    }
    if (asLink) insertFragment(`<a href="#${id}">${escHtml(text)}</a>`); else insertText(text);
  };

  /* Comments */
  const openComment = (id) => { // id: the menu that shows the box (the phone toolbar has its own)
    if (!canEdit('comment')) return;
    let r = restoreSel();
    if (r && r.collapsed) {
      // Nothing selected: comment on the word at the cursor, as Word does.
      const w = wordAtCursor();
      if (w?.range && w.word.trim()) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(w.range); rangeRef.current = w.range.cloneRange(); r = w.range; }
    }
    if (!r || r.collapsed || !r.toString().trim()) { toast(t('Put the cursor in a word or select the text you want to comment on'), { type: 'info' }); return; }
    setCommentDraft('');
    setMenu(typeof id === 'string' ? id : narrow ? 'mcomment' : 'comment');
  };
  const addComment = () => {
    if (!canEdit('comment')) return;
    const text = commentDraft.trim();
    if (!text) return;
    const r = restoreSel();
    if (!r || r.collapsed) {
      // The selection is gone (a co-editor's change redrew that paragraph): keep the box open with the typed comment.
      toast(t('The selected text changed. Select it again, then press Comment: your comment is still here.'), { type: 'warning', duration: 7000 });
      return;
    }
    setMenu(null);
    const cid = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    applyInline({}, { cls: 'wd-new-comment' });
    ed.current.querySelectorAll('.wd-new-comment').forEach((s) => {
      s.classList.remove('wd-new-comment');
      s.classList.add('doc-comment');
      Object.assign(s.dataset, { cid, comment: text, author, at: String(Date.now()) });
    });
    setShowComments(true);
    // One undo step: the snapshot applyInline just took becomes the commented version.
    const h = hist.current;
    h.stack[h.i] = snapOf();
    emit();
    refresh();
  };
  // Only the comment's author, or someone who manages the file, may delete it; it can be put back with Undo.
  const mayDeleteComment = (c) => canManage || !c.author || c.author === author;
  const deleteComment = (cid) => {
    if (!canEdit('comment')) return;
    const c = comments.find((x) => x.cid === cid) || { author: ed.current.querySelector(`span.doc-comment[data-cid="${CSS.escape(cid)}"]`)?.dataset.author || '' };
    if (!mayDeleteComment(c)) { toast(t('Only the person who wrote this comment, or someone who manages the file, can delete it'), { type: 'info' }); return; }
    pushHistory();
    ed.current.querySelectorAll(`span.doc-comment[data-cid="${CSS.escape(cid)}"]`).forEach((s) => s.replaceWith(...s.childNodes));
    ed.current.normalize();
    if (setupRef.current.comments?.[cid]) { const { [cid]: gone, ...rest } = setupRef.current.comments; setupRef.current = { ...setupRef.current, comments: rest }; setSetupState(setupRef.current); } // eslint-disable-line no-unused-vars
    changed();
    toast(t('Comment deleted'), { type: 'success', action: { label: t('Undo'), onClick: () => undoRef.current?.() } });
  };
  const showComment = (cid) => {
    const spans = [...ed.current.querySelectorAll(`span.doc-comment[data-cid="${CSS.escape(cid)}"]`)];
    if (!spans.length) return;
    ed.current.focus({ preventScroll: true });
    const r = document.createRange(); r.setStartBefore(spans[0]); r.setEndAfter(spans[spans.length - 1]);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    spans[0].scrollIntoView({ block: 'center' });
  };

  /* Header & Footer */
  const setHF = (which, text, align) => setPage({ [which]: text, [`${which}Align`]: align || setupRef.current[`${which}Align`] || 'center' });
  const openHF = (which) => { setMenu(null); if (!canEdit('format')) return; setDlg({ kind: 'hf', which }); };
  const removePageNumbers = () => {
    const strip = (t) => (t || '').replace(/Page \{PAGE\}( of \{NUMPAGES\})?/g, '').replace(/\{PAGE\}|\{NUMPAGES\}/g, '').replace(/^[\s|·–-]+|[\s|·–-]+$/g, '');
    setPage({ header: strip(setupRef.current.header), footer: strip(setupRef.current.footer) });
  };

  /* Layout */
  const setBlockStyles = (styles) => blockOp((b) => {
    for (const [k, v] of Object.entries(styles)) { if (v === null || v === '') b.style.removeProperty(k); else b.style.setProperty(k, v); }
    if (!b.getAttribute('style')) b.removeAttribute('style');
  });
  const setIndentCm = (side, cm) => setBlockStyles({ [`margin-${side}`]: cm ? `${Math.round((cm / CM) * 72 * 10) / 10}pt` : null });
  const setSpacingPt = (which, pt) => setBlockStyles({ [which === 'before' ? 'margin-top' : 'margin-bottom']: `${pt}pt` });
  const applyParagraph = (v) => {
    setDlg(null);
    const toPt = (cm) => `${Math.round((cm / CM) * 72 * 10) / 10}pt`;
    setBlockStyles({
      'text-align': v.align === 'left' ? null : v.align, 'margin-left': v.indentL ? toPt(v.indentL) : null, 'margin-right': v.indentR ? toPt(v.indentR) : null,
      'text-indent': v.firstLine ? toPt(v.firstLine) : null, 'padding-left': v.firstLine < 0 ? toPt(-v.firstLine) : null,
      'margin-top': `${v.before}pt`, 'margin-bottom': `${v.after}pt`, 'line-height': v.lineHeight || null,
    });
  };
  const suppressLineNumbers = () => {
    setMenu(null);
    const on = !fmt.lnSkip;
    blockOp((b) => { b.classList.toggle('ln-skip', on); if (!b.getAttribute('class')) b.removeAttribute('class'); });
  };

  /* Arrange (the selected picture) */
  const WRAP = ['wrap-left', 'wrap-right', 'wrap-tb', 'wrap-behind', 'wrap-front'];
  /** What carries a picture's place on the page: a shape with text sits in its box, which moves, turns and wraps. */
  const objOf = (img) => (img?.parentElement?.classList.contains('wd-shape-box') ? img.parentElement : img);
  const wrapOf = (img) => { const o = objOf(img); return WRAP.find((c) => o?.classList.contains(c))?.slice(5) || 'inline'; };
  const WRAP_LABEL = { inline: 'In line', left: 'Square, left', right: 'Square, right', tb: 'Top and bottom', behind: 'Behind text', front: 'In front of text' };
  const setWrap = (w) => {
    if (!canEdit('format')) return;
    setMenu(null);
    if (!selImg?.isConnected) return;
    const img = objOf(selImg); // a shape with text: its box
    pushHistory();
    const was = wrapOf(img);
    const z = pageZoom(pageRef.current, zoomRef.current);
    const r0 = img.getBoundingClientRect();
    img.classList.remove(...WRAP);
    if (w !== 'inline') img.classList.add(`wrap-${w}`);
    if (!img.getAttribute('class')) img.removeAttribute('class');
    if (isFree(w) && !isFree(was)) {
      // In front of / behind the text: it stays where it was on the page, now free to be moved.
      const cb = img.offsetParent;
      if (cb) {
        const o = originOf(cb, z);
        img.style.left = `${Math.round((r0.left + r0.width / 2 - o.x) / z - img.offsetWidth / 2)}px`;
        img.style.top = `${Math.round((r0.top + r0.height / 2 - o.y) / z - img.offsetHeight / 2)}px`;
      }
    } else if (!isFree(w)) { img.style.removeProperty('left'); img.style.removeProperty('top'); }
    if (!img.getAttribute('style')) img.removeAttribute('style');
    changed();
  };
  const sideWrap = () => (wrapOf(selImg) === 'right' ? 'right' : 'left');
  const forward = (all) => { const w = wrapOf(selImg); setWrap(all || w !== 'behind' ? 'front' : 'inline'); };
  const backward = (all) => { const w = wrapOf(selImg); setWrap(all || w !== 'front' ? 'behind' : 'inline'); };
  const alignPicture = (a) => {
    setMenu(null);
    const w = wrapOf(selImg);
    if (w === 'inline' || w === 'behind' || w === 'front') { imgOp('align', a); return; }
    setWrap(a === 'center' ? 'tb' : a);
  };
  const transformPicture = async (op) => {
    if (!canEdit('format')) return;
    setMenu(null);
    const img = selImg;
    if (!img?.isConnected) return;
    const shape = shapeOfImg(img);
    if (shape) {
      // A shape turns on the page (as with its round handle) and is drawn again mirrored, so it stays a shape.
      try {
        if (op === 'right' || op === 'left') {
          pushHistory();
          const o = objOf(img);
          const a = normDeg((rotationDeg(o.style.transform) || 0) + (op === 'right' ? 90 : -90));
          if (a) o.style.transform = `rotate(${a}deg)`; else o.style.removeProperty('transform');
          if (!o.getAttribute('style')) o.removeAttribute('style');
        } else {
          const cur = shape.flip || '';
          const axis = op === 'flipH' ? 'h' : 'v';
          const next = ['h', 'v'].filter((x) => (x === axis ? !cur.includes(x) : cur.includes(x))).join('') || null;
          const w = Number(img.getAttribute('width')) || img.offsetWidth;
          const h = Number(img.getAttribute('height')) || img.offsetHeight;
          const src = await redrawShape(img, w, h, { flip: next });
          if (!src || !img.isConnected) return;
          pushHistory();
          img.setAttribute('src', src);
          if (next) img.setAttribute('data-flip', next); else img.removeAttribute('data-flip');
        }
        if (!img.getAttribute('style')) img.removeAttribute('style');
        changed();
      } catch {
        toast(t('Could not rotate this picture'), { type: 'error' });
      }
      return;
    }
    try {
      const src = img.getAttribute('src');
      const im = new Image(); im.src = src; await im.decode();
      const w = im.naturalWidth; const h = im.naturalHeight; const turn = op === 'right' || op === 'left';
      const cv = document.createElement('canvas');
      cv.width = turn ? h : w; cv.height = turn ? w : h;
      const c = cv.getContext('2d');
      c.translate(cv.width / 2, cv.height / 2);
      if (op === 'right') c.rotate(Math.PI / 2);
      if (op === 'left') c.rotate(-Math.PI / 2);
      if (op === 'flipH') c.scale(-1, 1);
      if (op === 'flipV') c.scale(1, -1);
      c.drawImage(im, -w / 2, -h / 2);
      pushHistory();
      const shownW = Number(img.getAttribute('width')) || img.offsetWidth || w;
      img.setAttribute('src', cv.toDataURL(/^data:image\/(png|gif|webp|bmp)/i.test(src) ? 'image/png' : 'image/jpeg', 0.92));
      if (turn) img.setAttribute('width', String(Math.round(Math.min(contentWidth(), (shownW * h) / w))));
      img.removeAttribute('height');
      changed();
    } catch {
      toast(t('Could not rotate this picture'), { type: 'error' });
    }
  };
  const pictures = () => [...(ed.current?.querySelectorAll('img') || [])].map((el, i) => ({ el, i, name: el.getAttribute('alt') || `Picture ${i + 1}`, wrap: WRAP_LABEL[wrapOf(el)], hidden: objOf(el).classList.contains('obj-hidden') }));
  const selectPicture = (img) => {
    if (!img?.isConnected) return;
    ed.current.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNode(objOf(img));
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    setSelImg(img);
    img.scrollIntoView({ block: 'center' });
  };
  const togglePictureHidden = (img) => { if (!canEdit('format')) return; pushHistory(); const o = objOf(img); o.classList.toggle('obj-hidden'); if (!o.getAttribute('class')) o.removeAttribute('class'); changed(); };

  /* ----- The selected picture's frame: move, resize and turn it on the page, as in Word ----- */
  // The frame is drawn over the page (outside the editable text, so it is never saved) and follows the picture.
  const [objBox, setObjBox] = useState(null); // { x, y, w, h, rot } in page px
  const [dropCaret, setDropCaret] = useState(null); // where an in-line picture being dragged would go
  const objDrag = useRef(null);
  const objFrame = useRef(0);
  const objBoxRef = useRef(null);
  objBoxRef.current = objBox;
  const objEditable = (img = selImg) => !!img?.isConnected && !status?.readOnly && !blockedEdit() && allowEdit(setupRef.current.review, 'format')
    && !objOf(img).parentElement?.closest('[contenteditable="false"]');
  const selectImgNode = (img) => {
    const r = document.createRange(); r.selectNode(objOf(img));
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
  };
  const placeObj = () => {
    const img = selImg;
    const page = pageRef.current;
    if (!img) { setObjBox(null); return; }
    if (!img.isConnected) { setObjBox(null); setSelImg(null); return; }
    const d = objDrag.current;
    if (d?.started && d.kind === 'move' && !isFree(d.wrap)) return; // the frame follows the pointer until it is dropped
    const w = img.offsetWidth;
    const h = img.offsetHeight;
    if (!page || (!w && !h) || getComputedStyle(img).display === 'none') { setObjBox(null); return; }
    const z = pageZoom(page, zoomRef.current);
    // Turning keeps the centre: the frame is the picture's own box, turned the same way about the same centre.
    const r = img.getBoundingClientRect();
    const pr = page.getBoundingClientRect();
    const cx = (r.left + r.width / 2 - pr.left) / z;
    const cy = (r.top + r.height / 2 - pr.top) / z;
    const next = { x: Math.round((cx - w / 2) * 10) / 10, y: Math.round((cy - h / 2) * 10) / 10, w, h, rot: rotationDeg(objOf(img).style.transform) || 0 };
    setObjBox((cur) => (cur && cur.x === next.x && cur.y === next.y && cur.w === next.w && cur.h === next.h && cur.rot === next.rot ? cur : next));
  };
  const placeObjRef = useRef(placeObj);
  placeObjRef.current = placeObj;
  useLayoutEffect(() => { placeObjRef.current(); }, [selImg, zoom, effMode, setup, counts.pages]);
  useEffect(() => {
    if (!selImg || !ed.current) return undefined;
    const soon = () => { cancelAnimationFrame(objFrame.current); objFrame.current = requestAnimationFrame(() => placeObjRef.current()); };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    ro?.observe(ed.current); ro?.observe(selImg);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon);
    mo?.observe(ed.current, { subtree: true, childList: true, attributes: true, characterData: true });
    window.addEventListener('resize', soon);
    return () => { ro?.disconnect(); mo?.disconnect(); window.removeEventListener('resize', soon); cancelAnimationFrame(objFrame.current); };
  }, [selImg]);

  /** Where the picture's paragraph starts on screen (its padding box), for offsets kept from it. */
  const originOf = (el, z) => { const r = el.getBoundingClientRect(); return { x: r.left + (el.clientLeft || 0) * z, y: r.top + (el.clientTop || 0) * z }; };
  const fillEmpty = (block) => { if (block?.isConnected && block !== ed.current && !block.textContent.replace(/\u200B/g, '').trim() && !block.querySelector('img,br,table,hr,.page-break')) block.appendChild(document.createElement('br')); };
  /**
   * A picture in front of / behind the text moves with the paragraph it is anchored to: once dropped it is anchored
   * to the paragraph level with its top (as Word does), its offsets now counted from that paragraph.
   */
  const reanchor = (pic, z) => {
    const img = objOf(pic);
    const cb = img.offsetParent;
    if (!cb) return;
    const from = originOf(cb, z);
    const top = offsetPx(img.style.top) ?? img.offsetTop;
    const left = offsetPx(img.style.left) ?? img.offsetLeft;
    const objTop = from.y + top * z;
    const paras = [...ed.current.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li')].filter((p) => !p.closest('table,[contenteditable="false"],.rev-gone,.doc-notes') && !p.querySelector('p,li'));
    let target = null;
    for (const p of paras) { if (p.getBoundingClientRect().top <= objTop + 1) target = p; else break; }
    target ||= paras[0];
    if (!target || target.contains(img)) return;
    const old = img.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,pre,div');
    target.insertBefore(img, target.firstChild);
    fillEmpty(old);
    const to = originOf(img.offsetParent || target, z);
    img.style.left = `${Math.round((left + (from.x - to.x) / z) * 10) / 10}px`;
    img.style.top = `${Math.round((top + (from.y - to.y) / z) * 10) / 10}px`;
  };

  const HANDLE_DIR = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
  const objMove = (e) => {
    const s = objDrag.current;
    if (!s || (s.pointerId != null && e.pointerId !== s.pointerId)) return;
    const dx = (e.clientX - s.x0) / s.z;
    const dy = (e.clientY - s.y0) / s.z;
    if (!s.started) {
      if (Math.hypot(e.clientX - s.x0, e.clientY - s.y0) < 3) return;
      // An in-line picture moved in the text can't be marked as a tracked change: it waits until Track Changes is off.
      if (s.kind === 'move' && s.wrap === 'inline' && setupRef.current.review.track) {
        toast(t('Turn off Track Changes to move pictures in the text: moves can’t be marked as tracked changes.'), { type: 'info' });
        objEnd();
        return;
      }
      s.started = true;
      s.box0 ||= objBoxRef.current;
      pushHistory();
    }
    e.preventDefault?.();
    const { img, o } = s; // o: what is placed (the shape's box, for a shape with text)
    if (s.kind === 'move') {
      if (isFree(s.wrap)) {
        o.style.left = `${Math.round(s.left0 + dx)}px`;
        o.style.top = `${Math.round(s.top0 + dy)}px`;
        placeObjRef.current();
      } else {
        // In line / wrapped: the frame follows the pointer; the picture goes where it is dropped.
        if (s.box0) setObjBox({ ...s.box0, x: s.box0.x + dx, y: s.box0.y + dy });
        const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
        const page = pageRef.current;
        if (pos && inEditor(pos.startContainer) && page) {
          const rr = pos.getClientRects()[0] || elOf(pos.startContainer)?.getBoundingClientRect();
          const pr = page.getBoundingClientRect();
          if (rr) setDropCaret({ x: (rr.left - pr.left) / s.z, y: (rr.top - pr.top) / s.z, h: Math.max(12, rr.height / s.z) });
        } else setDropCaret(null);
      }
      return;
    }
    if (s.kind === 'rot') {
      let a = (Math.atan2(e.clientY - s.cy, e.clientX - s.cx) * 180) / Math.PI + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      a = Math.round(normDeg(a));
      if (a % 360) o.style.transform = `rotate(${a % 360}deg)`; else o.style.removeProperty('transform');
      placeObjRef.current();
      return;
    }
    // Resizing: the pointer's move is read along the picture's own (turned) sides; the opposite side stays put.
    const [sx, sy] = HANDLE_DIR[s.kind];
    const th = (s.rot0 * Math.PI) / 180;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const lx = dx * c + dy * sn;
    const ly = -dx * sn + dy * c;
    let w = sx ? s.w0 + sx * lx : s.w0;
    let h = sy ? s.h0 + sy * ly : s.h0;
    // Pictures keep their shape from a corner; shapes stretch freely (Shift keeps their shape).
    if (sx && sy && (s.shape ? e.shiftKey : !e.shiftKey)) {
      const k = Math.abs(w / s.w0 - 1) >= Math.abs(h / s.h0 - 1) ? w / s.w0 : h / s.h0;
      w = s.w0 * k; h = s.h0 * k;
    }
    const maxW = contentWidth();
    w = Math.round(Math.min(maxW, Math.max(8, w)));
    h = Math.round(Math.min(4000, Math.max(8, h)));
    img.setAttribute('width', String(w));
    img.setAttribute('height', String(h));
    img.style.height = `${h}px`;
    if (isFree(s.wrap)) {
      const mx = (sx * (w - s.w0)) / 2;
      const my = (sy * (h - s.h0)) / 2;
      o.style.left = `${Math.round(s.left0 + (mx * c - my * sn) - (w - s.w0) / 2)}px`;
      o.style.top = `${Math.round(s.top0 + (mx * sn + my * c) - (h - s.h0) / 2)}px`;
    }
    placeObjRef.current();
  };
  const objEnd = () => {
    objDrag.current?.overlay?.style.removeProperty('pointer-events');
    const h = objDrag.current?.h;
    objDrag.current = null;
    if (h) { window.removeEventListener('pointermove', h.move); window.removeEventListener('pointerup', h.up); window.removeEventListener('pointercancel', h.cancel); }
    setDropCaret(null);
  };
  const objCancel = () => {
    const s = objDrag.current;
    objEnd();
    if (!s?.started) return;
    // Put it back as it was.
    const { img, o } = s;
    for (const [el, a, v] of [[img, 'style', s.imgStyle0], [img, 'width', s.width0], [img, 'height', s.height0], [o, 'style', s.style0]]) { if (v == null) el.removeAttribute(a); else el.setAttribute(a, v); }
    placeObjRef.current();
  };
  /** After resizing: a shape is drawn again at its new size (sharp, its outline not stretched); a picture keeps its size. */
  const settleSize = async (img) => {
    const w = Number(img.getAttribute('width')) || img.offsetWidth;
    const h = Number(img.getAttribute('height')) || img.offsetHeight;
    if (shapeOfImg(img)) {
      try {
        const src = await redrawShape(img, w, h);
        if (src && img.isConnected) { img.setAttribute('src', src); img.style.removeProperty('height'); }
      } catch { /* the stretched picture stays */ }
      return;
    }
    const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
    // Its own proportions: the height follows the width again. Stretched: the height is kept as set.
    if (ratio && Math.abs(w / h - ratio) / ratio < 0.015) { img.style.removeProperty('height'); img.setAttribute('height', String(Math.round(w / ratio))); }
  };
  const objUp = async (e) => {
    const s = objDrag.current;
    if (!s || (s.pointerId != null && e.pointerId !== s.pointerId)) return;
    // The drop point is found before the frame (moved under the pointer) can be hit again.
    const pos = s.started && s.kind === 'move' && !isFree(s.wrap) ? document.caretRangeFromPoint?.(e.clientX, e.clientY) : null;
    objEnd();
    if (!s.started) return;
    const { img, o } = s;
    if (s.kind === 'move') {
      if (isFree(s.wrap)) reanchor(img, s.z);
      else {
        const at = pos && inEditor(pos.startContainer) && !o.contains(pos.startContainer) && !elOf(pos.startContainer)?.closest('[contenteditable="false"],.rev-gone') ? pos : null;
        if (at) {
          const old = o.parentElement?.closest(BLOCK_SEL);
          if (s.wrap === 'inline') at.insertNode(o);
          else {
            // Wrapped (square / top and bottom): it goes at the start of the paragraph it is dropped on, on the side dropped.
            const block = elOf(at.startContainer)?.closest(BLOCK_SEL);
            if (block && inEditor(block)) {
              block.insertBefore(o, block.firstChild);
              if (s.wrap === 'left' || s.wrap === 'right') {
                const br = block.getBoundingClientRect();
                const side = e.clientX < br.left + br.width / 2 ? 'left' : 'right';
                o.classList.remove('wrap-left', 'wrap-right');
                o.classList.add(`wrap-${side}`);
              }
            }
          }
          if (old !== o.parentElement?.closest(BLOCK_SEL)) fillEmpty(old);
        }
      }
    } else if (s.kind !== 'rot') await settleSize(img);
    if (!img.getAttribute('style')) img.removeAttribute('style');
    if (!o.getAttribute('style')) o.removeAttribute('style');
    if (!img.isConnected) return;
    if (s.editing) { changed(); placeObjRef.current(); return; } // resized or turned while typing in it: the typing goes on
    ed.current?.focus({ preventScroll: true });
    selectImgNode(img);
    setSelImg(img);
    changed();
    placeObjRef.current();
  };
  /** Start moving (kind 'move'), resizing (a handle: 'nw' … 'w') or turning ('rot') the picture. */
  const objStart = (e, kind, img = selImg) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!objEditable(img)) return;
    e.preventDefault();
    e.stopPropagation();
    if (objDrag.current) objEnd();
    const page = pageRef.current;
    const z = pageZoom(page, zoomRef.current);
    const r = img.getBoundingClientRect();
    const overlay = e.currentTarget?.closest?.('.wd-objsel') || null;
    const o = objOf(img);
    objDrag.current = {
      kind, img, o, z, x0: e.clientX, y0: e.clientY, pointerId: e.pointerId, started: false, overlay, editing: !!shapeEditRef.current,
      w0: img.offsetWidth || Number(img.getAttribute('width')) || 1, h0: img.offsetHeight || Number(img.getAttribute('height')) || 1,
      left0: offsetPx(o.style.left) ?? o.offsetLeft, top0: offsetPx(o.style.top) ?? o.offsetTop,
      rot0: rotationDeg(o.style.transform) || 0, cx: r.left + r.width / 2, cy: r.top + r.height / 2,
      wrap: wrapOf(img), shape: !!shapeOfImg(img), box0: objBox,
      style0: o.getAttribute('style'), imgStyle0: img.getAttribute('style'), width0: img.getAttribute('width'), height0: img.getAttribute('height'),
    };
    if (kind === 'move' && !isFree(wrapOf(img)) && overlay) overlay.style.pointerEvents = 'none'; // so the drop point can be found under it
    // The handlers of this render stay attached until the drag ends (they read the page only through refs).
    const h = { move: (ev) => objMove(ev), up: (ev) => objUp(ev), cancel: () => objCancel() };
    objDrag.current.h = h;
    window.addEventListener('pointermove', h.move);
    window.addEventListener('pointerup', h.up);
    window.addEventListener('pointercancel', h.cancel);
  };
  useEffect(() => () => objEnd(), []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Pressing on a picture selects it; with the mouse, dragging it moves it straight away. */
  const onPagePointerDown = (e) => {
    const editing = shapeEditRef.current;
    if (editing && editing.contains(e.target) && e.target.closest?.('.wd-shape-text')) return; // placing the caret in the text being typed in
    if (editing && !(e.pointerType === 'mouse' && e.button !== 0)) exitShapeText(false);
    // A shape with text: pressing on its text or its picture selects the shape (double-click types in it).
    const box = e.target?.closest?.('.wd-shape-box');
    const img = e.target?.tagName === 'IMG' ? e.target : box && inEditor(box) ? box.querySelector(':scope > img') : null;
    if (img?.tagName !== 'IMG' || !inEditor(img) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (objOf(img).parentElement?.closest('[contenteditable="false"]')) return;
    if (box) e.preventDefault();
    if (document.activeElement !== ed.current) ed.current.focus({ preventScroll: true });
    selectImgNode(img);
    setSelImg(img);
    if (e.pointerType === 'mouse') objStart(e, 'move', img);
  };
  /** Arrow keys nudge a selected picture that floats over the text (Ctrl: a small nudge). */
  const imgSelectedNow = () => {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !selImg?.isConnected || shapeEditRef.current) return false;
    const r = sel.getRangeAt(0);
    return r.startContainer === r.endContainer && r.endOffset - r.startOffset === 1 && r.startContainer.childNodes[r.startOffset] === objOf(selImg);
  };
  const nudgeImg = (key, small) => {
    if (!canEdit('format')) return;
    const img = objOf(selImg);
    const step = small ? 1 : 8;
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    pushHistory();
    img.style.left = `${Math.round((offsetPx(img.style.left) ?? img.offsetLeft) + dx)}px`;
    img.style.top = `${Math.round((offsetPx(img.style.top) ?? img.offsetTop) + dy)}px`;
    changed();
  };

  /* ----- Text in shapes (double-click, Enter / F2, Shape Format → Add Text), as in Word ----- */
  // The text lives in the document (saved, found, counted, spell-checked, co-edited): the shape's picture and its
  // text sit in a box (<span class="wd-shape-box" contenteditable="false">) that carries the placement, so the text
  // moves and turns with the shape. While it is typed in, the text is its own editing host: Enter, Backspace and
  // Tab stay inside it and can't split or join the paragraph around it. A shape whose text is emptied is a plain
  // shape picture again.
  const [shapeEdit, setShapeEdit] = useState(null); // the box of the shape being typed in
  const shapeEditRef = useRef(null);
  const shapeTextOf = (node) => { const el = elOf(node)?.closest?.('.wd-shape-text'); return el && inEditor(el) ? el : null; };
  /** The shape text the selection (or the last one in the page) is in, or null. */
  const inShapeText = () => {
    const sel = document.getSelection();
    const n = sel?.rangeCount && inEditor(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).commonAncestorContainer : rangeRef.current?.commonAncestorContainer;
    return n ? shapeTextOf(n) : null;
  };
  const shapeTextRefused = () => {
    if (!inShapeText()) return false;
    toast(t('Only text can go in a shape.'), { type: 'info' });
    return true;
  };
  const shapeTrackRefused = () => toast(t('Turn off Track Changes to type in shapes: text in shapes can’t be marked as tracked changes.'), { type: 'info' });
  const shapeTextEmpty = (ts) => !ts || !ts.textContent.replace(/[\s\u200B]/g, '');
  /** A plain shape picture gets its box (placement moved onto it) and an empty text, in Word's text colour for its fill. */
  const boxShape = (img) => {
    if (objOf(img) !== img) return img.parentElement;
    const box = document.createElement('span');
    box.className = 'wd-shape-box';
    for (const c of [...img.classList]) box.classList.add(c);
    img.removeAttribute('class');
    for (const p of ['left', 'top', 'transform']) { const v = img.style.getPropertyValue(p); if (v) { box.style.setProperty(p, v); img.style.removeProperty(p); } }
    if (!img.getAttribute('style')) img.removeAttribute('style');
    box.setAttribute('contenteditable', 'false');
    img.replaceWith(box);
    box.appendChild(img);
    const ts = document.createElement('span');
    ts.className = 'wd-shape-text';
    ts.setAttribute('style', `color: ${textColorFor(img.getAttribute('data-fill'))}`);
    box.appendChild(ts);
    return box;
  };
  /** A shape box without text becomes the plain shape picture again (as shapes without text are kept). */
  const unboxShape = (box) => {
    const img = box.querySelector(':scope > img');
    if (!img) return null;
    for (const c of box.classList) if (c !== 'wd-shape-box') img.classList.add(c);
    for (const p of ['left', 'top', 'transform']) { const v = box.style.getPropertyValue(p); if (v) img.style.setProperty(p, v); }
    box.replaceWith(img);
    return img;
  };
  /** Start typing in the shape (at the point pressed, else at the end of its text). */
  const enterShapeText = (img, at = null) => {
    if (!img?.isConnected || !holdsText(img.getAttribute('data-shape')) || !objEditable(img) || !canEdit('text')) return false;
    if (setupRef.current.review.track) { shapeTrackRefused(); return false; }
    pushHistory(); // what was typed before is its own undo step
    const box = boxShape(img);
    const ts = box.querySelector(':scope > .wd-shape-text');
    ts.setAttribute('contenteditable', 'true');
    shapeEditRef.current = box;
    ts.focus({ preventScroll: true });
    let r = null;
    if (at) {
      const frames = [...document.querySelectorAll('.wd-objsel')];
      frames.forEach((f) => { f.style.pointerEvents = 'none'; });
      const p = document.caretRangeFromPoint?.(at.x, at.y);
      frames.forEach((f) => { f.style.removeProperty('pointer-events'); });
      if (p && ts.contains(p.startContainer)) r = p;
    }
    if (!r) { r = document.createRange(); r.selectNodeContents(ts); r.collapse(false); }
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
    setShapeEdit(box);
    setSelImg(img);
    refresh();
    return true;
  };
  /** Stop typing in the shape: Esc selects the shape again; clicking elsewhere just leaves it. */
  const exitShapeText = (reselect) => {
    const box = shapeEditRef.current;
    shapeEditRef.current = null;
    setShapeEdit(null);
    if (!box?.isConnected) return;
    const ts = box.querySelector(':scope > .wd-shape-text');
    ts?.removeAttribute('contenteditable');
    let img = box.querySelector(':scope > img');
    if (shapeTextEmpty(ts)) { img = unboxShape(box); changed(); } else pushHistory(); // the last of the typing
    if (reselect && img?.isConnected) {
      ed.current?.focus({ preventScroll: true });
      selectImgNode(img);
      setSelImg(img);
    }
  };
  /**
   * Co-editing: someone else's change redrew the paragraph holding the shape being typed in. The page has put the
   * caret back in the shape's new text (docLive): typing goes on there. If the shape is gone, say so.
   */
  const liveShapeResume = () => {
    const old = shapeEditRef.current;
    if (!old || old.isConnected) return;
    const a = document.activeElement;
    const ts = a?.classList?.contains('wd-shape-text') && inEditor(a) && a.getAttribute('contenteditable') === 'true' ? a : null;
    const img = ts?.parentElement?.querySelector(':scope > img');
    if (!ts || !img) {
      shapeEditRef.current = null;
      setShapeEdit(null);
      toast(t('Someone else changed the paragraph with the shape you were typing in, and the shape is no longer there.'), { type: 'warning' });
      return;
    }
    shapeEditRef.current = ts.parentElement;
    setShapeEdit(ts.parentElement);
    setSelImg(img);
    const sel = document.getSelection();
    if (sel?.rangeCount) rangeRef.current = sel.getRangeAt(0).cloneRange();
  };
  const exitShapeTextRef = useRef(exitShapeText);
  exitShapeTextRef.current = exitShapeText;
  /** Text pasted or dropped in a shape: as plain text, its lines as line breaks. */
  const shapePlain = (text) => {
    if (!text) return;
    pushHistory();
    text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
      if (i) document.execCommand('insertLineBreak');
      if (line) document.execCommand('insertText', false, line);
    });
    changed();
  };
  /** Shape Format → Text Fill: the colour of the selected text in the shape, or of all its text when the shape is selected. */
  const shapeTextColor = (c) => {
    setMenu(null);
    if (!canEdit('format')) return;
    if (shapeEditRef.current && inShapeText()) { setFontColor(c); applyInline({ color: c }); return; }
    const box = selImg?.isConnected ? objOf(selImg) : null;
    const ts = box?.classList.contains('wd-shape-box') && box.querySelector(':scope > .wd-shape-text');
    if (!ts) return;
    pushHistory();
    ts.style.color = c;
    ts.querySelectorAll('[style]').forEach((n) => { n.style.removeProperty('color'); if (!n.getAttribute('style')) n.removeAttribute('style'); });
    changed();
  };
  /** Shape Format → Align Text: the text at the top, middle or bottom of the shape. */
  const shapeVAlignSet = (v) => {
    setMenu(null);
    if (!canEdit('format')) return;
    const box = selImg?.isConnected ? objOf(selImg) : null;
    if (!box?.classList.contains('wd-shape-box')) return;
    pushHistory();
    if (shapeVAlign(v)) box.setAttribute('data-valign', v); else box.removeAttribute('data-valign');
    changed();
  };

  /* ----- Shape Format: fill, outline and exact size of the selected shape ----- */
  const selShape = selImg ? shapeOfImg(selImg) : null;
  const shapeColorSet = async (which, c) => {
    setMenu(null);
    if (!canEdit('format')) return;
    const img = selImg;
    if (!img?.isConnected || !shapeOfImg(img)) return;
    const val = shapeColor(c || 'none') || 'none';
    const w = Number(img.getAttribute('width')) || img.offsetWidth;
    const h = Number(img.getAttribute('height')) || img.offsetHeight;
    try {
      const src = await redrawShape(img, w, h, { [which]: val });
      if (!src || !img.isConnected) return;
      pushHistory();
      img.setAttribute(`data-${which}`, val);
      img.setAttribute('src', src);
      img.setAttribute('width', String(Math.round(w)));
      img.setAttribute('height', String(Math.round(h)));
      img.style.removeProperty('height');
      if (!img.getAttribute('style')) img.removeAttribute('style');
      changed();
    } catch {
      toast(t('The picture couldn’t be drawn.'), { type: 'error' });
    }
  };
  /** Shape Format / Picture → Height and Width (cm). */
  const setObjSize = async (dim, cm) => {
    if (!canEdit('format')) return;
    const img = selImg;
    if (!img?.isConnected) return;
    const px = Math.round((cm / CM) * pxPerIn);
    let w = Number(img.getAttribute('width')) || img.offsetWidth;
    let h = Number(img.getAttribute('height')) || img.offsetHeight;
    const shape = !!shapeOfImg(img);
    if (dim === 'w') { if (!shape) h = Math.round((h * px) / w); w = px; } else { if (!shape) w = Math.round((w * px) / h); h = px; }
    w = Math.round(Math.min(contentWidth(), Math.max(8, w)));
    h = Math.round(Math.min(4000, Math.max(8, h)));
    pushHistory();
    img.setAttribute('width', String(w));
    img.setAttribute('height', String(h));
    if (shape) img.style.height = `${h}px`;
    await settleSize(img);
    if (!img.getAttribute('style')) img.removeAttribute('style');
    changed();
  };
  /** A shape or picture selected: the caret goes just after it, so what is inserted next is added and it is kept (as in Word). */
  const afterSelectedObj = (floatingOnly = false) => {
    if (shapeEditRef.current) return;
    const r = restoreSel();
    const obj = objectAt(r);
    if (!obj || !inEditor(obj) || (floatingOnly && !obj.matches(FLOAT_SEL))) return;
    const nr = document.createRange(); nr.setStartAfter(obj); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    rangeRef.current = nr.cloneRange();
  };
  /** Insert → Shapes: a shape floats in front of the text where the cursor is, at Word's default size. */
  const insertShape = async (s) => {
    setMenu(null);
    if (!canEdit('format')) return;
    const [w, h] = shapeSize(s);
    let src;
    try { src = await svgToPng(<ShapeSvg shape={s} w={w} h={h} />, w, h); } catch (err) { toast(err?.message || t('Could not insert the picture'), { type: 'error' }); return; }
    afterSelectedObj(); // a shape selected: the new one goes in after it, and it is kept
    let img = null;
    insertFragment(`<img src="${src}" alt="${escHtml(t(s.label)).slice(0, 200)}" width="${w}" height="${h}" class="wrap-front" data-shape="${s.id}" data-wd-new="1">`, () => {
      img = ed.current?.querySelector('img[data-wd-new]');
      if (!img) return;
      img.removeAttribute('data-wd-new');
      intoBlock(img, ed.current); // the caret between paragraphs: in the paragraph next to it, never loose in the page
      // Where the cursor was: its place in the line, kept within the page's width (placed in the same undo step).
      const room = (img.offsetParent && img.offsetParent !== pageRef.current ? img.offsetParent.clientWidth : contentWidth()) - w;
      img.style.left = `${Math.round(Math.max(0, Math.min(img.offsetLeft, room)))}px`;
      img.style.top = `${Math.round(img.offsetTop)}px`;
    });
    if (!img?.isConnected) return;
    ed.current.focus({ preventScroll: true });
    selectImgNode(img);
    setSelImg(img);
  };

  /* References */
  const GEN = '.doc-toc,.doc-tof,.doc-index,.doc-toa,.doc-biblio,.doc-notes';
  const pageOf = (node) => {
    const page = pageRef.current;
    if (!page || !node) return 1;
    let box = node.getBoundingClientRect();
    if (!box.height && node.parentElement) box = node.parentElement.getBoundingClientRect(); // hidden index / authority marks
    const ph = pageInches(setupRef.current).h * pxPerIn;
    return Math.max(1, Math.floor((box.top - page.getBoundingClientRect().top) / zoomRef.current / ph) + 1);
  };
  const ensureId = (el, p = 'Ref') => { if (!el.id) el.id = `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; return el.id; };
  const entry = (cls, text, id, pg, showPg = true) => `<p class="${cls}"><a href="#${id}">${escHtml(text)}</a>${showPg ? `<span class="toc-dots"></span><span class="toc-pg">${pg}</span>` : ''}</p>`;
  const titleIn = (box, sel, def) => escHtml(box?.querySelector(sel)?.textContent.trim() || def);

  /** The inside of each generated table, from the document as it is now (page numbers as laid out on screen). */
  const tocInner = (box, opt = {}) => {
    const levels = opt.levels || Number(/lv-(\d)/.exec(box?.className || '')?.[1] || 3);
    const pages = opt.pages ?? !box?.classList.contains('toc-nopg');
    const hs = [...ed.current.querySelectorAll(['h1', 'h2', 'h3'].slice(0, levels).join(','))].filter((h) => !h.closest(GEN) && entryText(h));
    const body = hs.length ? hs.map((h) => entry(`toc-${h.tagName[1]}`, entryText(h), ensureId(h), pageOf(h), pages)).join('')
      : '<p>No table of contents entries found. Use the Heading styles (Home tab) for the titles you want listed.</p>';
    return `<p class="toc-title">${opt.title ? escHtml(opt.title) : titleIn(box, '.toc-title', 'Contents')}</p>${body}`;
  };
  const tofInner = (box, label) => {
    const L = label || CAPTION_LABELS.find((x) => box?.classList.contains(`cap-${x.toLowerCase()}`)) || 'Figure';
    const caps = [...ed.current.querySelectorAll(`p.doc-caption.cap-${L.toLowerCase()}`)];
    return caps.length ? caps.map((c) => entry('tof-entry', entryText(c), ensureId(c, 'Cap'), pageOf(c))).join('') : `<p>No table of figures entries found (no “${L}” captions yet).</p>`;
  };
  const indexInner = () => {
    const map = new Map();
    ed.current.querySelectorAll('span.doc-xe').forEach((m) => {
      const [main, sub] = (m.dataset.xe || '').split(':').map((x) => x.trim());
      if (!main) return;
      const e = map.get(main) || { pages: new Set(), subs: new Map() };
      const pg = pageOf(m);
      if (sub) { if (!e.subs.has(sub)) e.subs.set(sub, new Set()); e.subs.get(sub).add(pg); } else e.pages.add(pg);
      map.set(main, e);
    });
    if (!map.size) return '<p>No index entries found. Select a word and choose Mark Entry.</p>';
    const pgs = (set) => [...set].sort((a, b) => a - b).join(', ');
    let letter = '';
    let out = '';
    for (const main of [...map.keys()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))) {
      const L = main[0].toUpperCase();
      if (L !== letter) { letter = L; out += `<p class="index-letter">${escHtml(L)}</p>`; }
      const e = map.get(main);
      out += `<p class="index-entry">${escHtml(main)}${e.pages.size ? `, ${pgs(e.pages)}` : ''}</p>`;
      for (const sub of [...e.subs.keys()].sort((a, b) => a.localeCompare(b))) out += `<p class="index-sub">${escHtml(sub)}, ${pgs(e.subs.get(sub))}</p>`;
    }
    return out;
  };
  const toaInner = () => {
    const byCat = new Map();
    ed.current.querySelectorAll('span.doc-ta').forEach((m) => {
      const [cat, long] = (m.dataset.ta || '').split('|');
      if (!long) return;
      if (!byCat.has(cat)) byCat.set(cat, new Map());
      const c = byCat.get(cat);
      if (!c.has(long)) c.set(long, new Set());
      c.get(long).add(pageOf(m));
    });
    if (!byCat.size) return '<p>No table of authorities entries found. Select a citation and choose Mark Citation.</p>';
    return TA_CATEGORIES.filter((c) => byCat.has(c)).map((c) => `<p class="toa-cat">${c}</p>${[...byCat.get(c).entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([long, pages]) => `<p class="toa-entry"><span>${escHtml(long)}</span><span class="toc-dots"></span><span class="toc-pg">${[...pages].sort((a, b) => a - b).join(', ')}</span></p>`).join('')}`).join('');
  };
  /** Sources in bibliography order (IEEE: as first cited), with their numbers. */
  const orderedSources = () => {
    const src = setupRef.current.sources;
    const cited = [...new Set([...ed.current.querySelectorAll('span.doc-cite')].map((c) => c.dataset.src))];
    const byCite = [...cited.map((id) => src.find((x) => x.id === id)).filter(Boolean), ...src.filter((x) => !cited.includes(x.id))];
    return setupRef.current.citeStyle === 'ieee' ? byCite : [...src].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  };
  const biblioInner = (box, title) => {
    const style = setupRef.current.citeStyle;
    const t = title ?? (box ? box.querySelector('.biblio-title')?.textContent.trim() : 'Bibliography');
    const list = orderedSources();
    const n = (x) => [...new Set([...ed.current.querySelectorAll('span.doc-cite')].map((c) => c.dataset.src))].indexOf(x.id) + 1;
    return `${t ? `<p class="biblio-title">${escHtml(t)}</p>` : ''}${list.length ? list.map((x, i) => `<p class="biblio-entry">${biblioEntry(x, style, n(x) || i + 1)}</p>`).join('') : '<p>There are no sources in the current document.</p>'}`;
  };
  const REGEN = { toc: ['div.doc-toc', (b) => tocInner(b)], tof: ['div.doc-tof', (b) => tofInner(b)], index: ['div.doc-index', indexInner], toa: ['div.doc-toa', toaInner], biblio: ['div.doc-biblio', (b) => biblioInner(b)] };
  /** Fill the tables of `kinds` again (only those in `only`, when given). Returns how many there are. */
  const regenBlocks = (kinds, only = null) => {
    let n = 0;
    for (const k of kinds) {
      for (const box of ed.current.querySelectorAll(REGEN[k][0])) {
        if (only && !only.includes(box)) continue;
        const html = REGEN[k][1](box); if (box.innerHTML !== html) box.innerHTML = html; n += 1;
      }
    }
    return n;
  };
  const insertGenerated = (kind, cls, inner) => {
    setMenu(null); setDlg(null);
    // Protected (read only, comments only, or tracked changes without Track Changes): nothing goes in, and the
    // tables already in the document stay as they are.
    const nodes = insertBlock(`<div class="${cls}" contenteditable="false">${inner}</div>`);
    if (!nodes) return;
    const box = nodes.find((n) => n.nodeType === 1 && n.matches(REGEN[kind][0]));
    // After inserting a table, fill it again: inserting it moved the text, so the page numbers may have changed.
    // Updating the tables already there is a change of its own (Update Table), which protection for tracked changes
    // doesn't allow: then only the new one is filled.
    const rvw = setupRef.current.review;
    regenBlocks([kind], allowEdit(rvw, 'format') ? null : [box].filter(Boolean));
    // Track Changes: the new table shows as inserted (filling it again replaced its marked contents).
    if (rvw.track && box?.isConnected) markInserted([box], author);
    const h = hist.current; h.stack[h.i] = snapOf(); emit();
  };
  const updateTable = (kind, what) => {
    if (!canEdit('format')) return;
    setMenu(null);
    if (!restoreSel()) return;
    pushHistory();
    if (!regenBlocks([kind])) { toast({ toc: t('There’s no table of contents to update yet'), tof: t('There’s no table of figures to update yet'), toa: t('There’s no table of authorities to update yet'), index: t('There’s no index to update yet'), biblio: t('There’s no bibliography to update yet') }[kind] || what, { type: 'info' }); return; }
    changed();
    toast({ toc: t('Table of contents updated'), tof: t('Table of figures updated'), toa: t('Table of authorities updated'), index: t('Index updated'), biblio: t('Bibliography updated') }[kind] || what, { type: 'success' });
  };

  /**
   * Keep numbers in step with the text: footnotes (1, 2, 3) and endnotes (i, ii, iii) follow their references and
   * their notes sit in order at the end; captions count per label; citations follow the citation style.
   * Returns true when it changed anything.
   */
  /** Notes kept aside for a cut reference are let go after half an hour (they used to pile up for the whole session). */
  const orphanSince = useRef(new Map());
  const pruneOrphans = (now = Date.now()) => {
    const since = orphanSince.current; const kept = noteOrphans.current;
    for (const id of [...since.keys()]) if (!kept.has(id)) since.delete(id);
    for (const id of kept.keys()) {
      if (!since.has(id)) since.set(id, now);
      else if (now - since.get(id) > ORPHAN_MS) { kept.delete(id); since.delete(id); }
    }
  };
  const syncRefs = () => {
    const el = ed.current;
    if (!el) return false;
    let dirty = false;
    const setText = (node, t) => { if (node && node.textContent !== t) { node.textContent = t; dirty = true; } };
    // Notes whose reference was cut wait (out of the page) for it to be pasted back: see syncNotes.
    // Ids made twice (a paragraph split or pasted with its id) are made unique first; split notes are joined again.
    if (fixDupIds(el, knownIds.current).length) dirty = true;
    if (syncNotes(el, noteOrphans.current)) dirty = true;
    pruneOrphans();
    const counts = {};
    el.querySelectorAll('p.doc-caption').forEach((c) => {
      const L = CAPTION_LABELS.find((x) => c.classList.contains(`cap-${x.toLowerCase()}`)) || 'Figure';
      counts[L] = (counts[L] || 0) + 1;
      setText(c.querySelector('.cap-num'), String(counts[L]));
    });
    const merge = setupRef.current.merge;
    const pv = mmRef.current.preview && hasList(merge);
    const recs = pv ? activeRecords(merge) : [];
    let cur = mmRef.current.pos;
    el.querySelectorAll('span.doc-mf').forEach((sp) => {
      const mf = sp.dataset.mf || ''; const opt = sp.dataset.opt || '';
      if (!pv || !recs.length) { setText(sp, mfLabel(mf, opt)); return; }
      if (mf === '@next') { cur += 1; setText(sp, ''); return; }
      const ri = recs[cur];
      setText(sp, ri == null ? '' : mfValue(mf, opt, recordObj(merge, ri), merge, { recNo: ri + 1, seq: cur + 1 }));
    });
    const { sources, citeStyle } = setupRef.current;
    const order = [...new Set([...el.querySelectorAll('span.doc-cite')].map((c) => c.dataset.src))];
    el.querySelectorAll('span.doc-cite').forEach((c) => setText(c, citeText(sources.find((x) => x.id === c.dataset.src), citeStyle, order.indexOf(c.dataset.src) + 1)));
    return dirty;
  };

  /* Footnotes */
  const insertNote = (kind) => {
    if (!canEdit('format')) return;
    const r = restoreSel();
    if (!r) return;
    if (elOf(r.startContainer)?.closest(GEN)) { toast(t('Put the cursor in the text, outside the tables and notes'), { type: 'info' }); return; }
    pushHistory();
    const id = newId(kind);
    const sup = Object.assign(document.createElement('sup'), { className: `${kind}-ref`, id: `${id}r` });
    sup.setAttribute('contenteditable', 'false');
    sup.innerHTML = `<a href="#${id}">0</a>`;
    const at = r.cloneRange(); at.collapse(false); at.insertNode(sup);
    syncRefs();
    const note = ed.current.querySelector(`#${id}`);
    if (note) {
      const nr = document.createRange(); nr.selectNodeContents(note); nr.collapse(false);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
      note.scrollIntoView({ block: 'center' });
    }
    changed();
  };
  const goNote = (kind, dir) => {
    setMenu(null);
    const r = restoreSel();
    const refs = [...ed.current.querySelectorAll(`sup.${kind}-ref`)];
    if (!refs.length) { toast(kind === 'fn' ? t('There are no footnotes') : t('There are no endnotes'), { type: 'info' }); return; }
    const after = (n) => r && (r.startContainer.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !n.contains(r.startContainer);
    const target = dir > 0 ? refs.find(after) || refs[0] : [...refs].reverse().find((n) => !after(n) && !n.contains(r?.startContainer)) || refs[refs.length - 1];
    const nr = document.createRange(); nr.setStartAfter(target); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
    target.scrollIntoView({ block: 'center' });
  };
  const showNotes = () => {
    const box = ed.current.querySelector(':scope > div.doc-notes');
    if (!box) { toast(t('There are no footnotes or endnotes yet'), { type: 'info' }); return; }
    box.scrollIntoView({ block: 'center' });
  };

  /* Citations */
  const setSources = (sources, citeStyle = setupRef.current.citeStyle) => {
    setPage({ sources, citeStyle });
    syncRefs();
    regenBlocks(['biblio']);
    emit();
  };
  const insertCitation = (id) => {
    setMenu(null);
    const src = setupRef.current.sources.find((x) => x.id === id);
    insertFragment(`<span class="doc-cite" data-src="${id}" contenteditable="false">${escHtml(citeText(src, setupRef.current.citeStyle, 1))}</span>`);
  };

  /* Captions */
  const insertCaption = ({ label, text, where }) => {
    if (!canEdit('format')) return;
    setDlg(null);
    const r = restoreSel();
    if (!r) return;
    pushHistory();
    ensureParagraphs();
    let block = selImg?.isConnected ? selImg : elOf(r.startContainer);
    while (block && block.parentElement !== ed.current) block = block.parentElement;
    const p = Object.assign(document.createElement('p'), { className: `doc-caption cap-${label.toLowerCase()}`, id: `Cap${newId('')}` });
    p.innerHTML = `${label} <span class="cap-num">1</span>${text.trim() ? `: ${escHtml(text.trim())}` : ''}`;
    if (!block) ed.current.append(p); else if (where === 'above') block.before(p); else block.after(p);
    const nr = document.createRange(); nr.selectNodeContents(p); nr.collapse(false);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
    changed();
  };

  /* Index and table of authorities marks (hidden, like Word's XE / TA fields; shown with formatting marks) */
  const insertMark = (html) => {
    if (!canEdit('format')) return;
    const r = restoreSel();
    if (!r) return;
    pushHistory();
    const tpl = document.createElement('template'); tpl.innerHTML = html;
    const mark = tpl.content.firstChild;
    const at = r.cloneRange(); at.collapse(false); at.insertNode(mark);
    setMarks(true);
    changed();
  };
  const selectedText = () => (rangeRef.current && !rangeRef.current.collapsed ? rangeRef.current.toString().replace(/\s+/g, ' ').trim().slice(0, 200) : '');

  /* Table of contents: Add Text */
  const tocLevel = (n) => { setMenu(null); setStyle(n ? `h${n}` : 'normal'); };

  /* Review */
  const rv = setup.review;
  const protMode = rv.protect.mode;
  const blockedEdit = () => ['readonly', 'comments'].includes(setupRef.current.review.protect.mode);
  const setReview = (patch) => {
    const next = { ...setupRef.current.review, ...patch };
    // Protected for tracked changes: Track Changes can't be turned off (only stopping protection can).
    if (next.protect.mode === 'tracked' && !next.track) return;
    setPage({ review: next });
  };
  const collapseTo = (node, after = true) => {
    if (!node?.isConnected) return;
    const r = document.createRange();
    if (after) r.setStartAfter(node); else r.setStartBefore(node);
    r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
  };
  /** Put text in place of the selection; with Track Changes on, the old text is marked deleted and the new inserted. */
  const replaceSelection = (text, range) => {
    if (!canEdit('text')) return;
    const r = range || restoreSel();
    if (!r) return;
    pushHistory();
    if (!setupRef.current.review.track) {
      r.deleteContents();
      const tn = document.createTextNode(text);
      r.insertNode(tn);
      collapseTo(tn);
      ed.current.normalize();
      changed();
      return;
    }
    if (/[\r\n]/.test(text)) {
      // Several lines (plain-text paste, Keep Text Only, a drop): one tracked paragraph per line, as an untracked
      // paste makes. A single <ins> holding "\n" looked like lines but was one paragraph, and Word got one line.
      const html = text.replace(/\r\n?/g, '\n').split('\n').map((l) => `<p>${l ? escHtml(l) : '<br>'}</p>`).join('');
      const caret = trackedInsertBlocks(r, html, author, ed.current);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(caret); rangeRef.current = caret.cloneRange();
      elOf(caret.startContainer)?.scrollIntoView?.({ block: 'nearest' });
      changed();
      return;
    }
    let at = r.cloneRange();
    if (!r.collapsed) { const res = trackDelete(r, author, ed.current); at = document.createRange(); if (res?.last?.isConnected) at.setStartAfter(res.last); else at.setStart(r.startContainer, r.startOffset); }
    const inDel = elOf(at.startContainer)?.closest('del.rev-del');
    if (inDel) at.setStartAfter(inDel);
    at.collapse(true);
    const ins = revEl(document, 'ins', author);
    ins.textContent = text;
    at.insertNode(ins);
    const nr = document.createRange(); nr.setStart(ins.firstChild, text.length); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
    changed();
  };
  const toRange = (sr) => { const r = document.createRange(); try { r.setStart(sr.startContainer, sr.startOffset); r.setEnd(sr.endContainer, sr.endOffset); } catch { return null; } return r; };
  beforeInputRef.current = (e) => {
    const rvw = setupRef.current.review;
    // Formatting from the keyboard (formatBold…) isn't tracked: not under tracked-changes protection either.
    if (!allowEdit(rvw, e.inputType?.startsWith('format') ? 'format' : 'text')) { e.preventDefault(); canEdit(e.inputType?.startsWith('format') ? 'format' : 'text'); return; }
    if (!rvw.track) return;
    const t = e.inputType;
    const sel = document.getSelection();
    if (!sel.rangeCount) return;
    if ((t === 'insertParagraph' || t === 'insertLineBreak') && !sel.getRangeAt(0).collapsed) {
      // Enter over a selection: the selected text is a tracked deletion, then the new paragraph starts after it.
      e.preventDefault();
      pushHistory();
      const res = trackDelete(sel.getRangeAt(0), author, ed.current);
      if (res) collapseTo(res.last, true);
      document.execCommand(t === 'insertParagraph' && !caretInNote() ? 'insertParagraph' : 'insertLineBreak');
      changed();
      return;
    }
    if (t === 'insertParagraph' || t === 'insertLineBreak' || t.startsWith('format') || t === 'insertCompositionText') return; // paragraph marks and formatting aren't tracked
    if (t.startsWith('delete')) {
      // Backspace / Delete next to a page or column break: the break is marked deleted (the browser would remove it
      // untracked), or, already marked, stepped over.
      const back = t.includes('Backward');
      const brk = breakNextTo(sel.getRangeAt(0), ed.current, back);
      if (brk) {
        e.preventDefault();
        if ([...brk.children].some((k) => k.matches('del.rev-del'))) {
          const to = back ? brk.previousElementSibling : brk.nextElementSibling;
          if (to && !isBreak(to)) { const nr = document.createRange(); nr.selectNodeContents(to); nr.collapse(!back); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange(); }
          return;
        }
        pushHistory();
        const br = document.createRange(); br.selectNode(brk);
        trackDelete(br, author, ed.current);
        if (sel.rangeCount) rangeRef.current = sel.getRangeAt(0).cloneRange();
        changed();
        return;
      }
      const r = (e.getTargetRanges?.()[0] && toRange(e.getTargetRanges()[0])) || sel.getRangeAt(0);
      // (An empty fixed piece, such as an index entry mark, is content too: it is marked deleted, not removed.)
      if (!r || r.collapsed || (!r.toString() && !r.cloneContents().querySelector?.(`img, ${BREAK_SEL}, [contenteditable="false"]`))) return; // joining paragraphs: let it happen
      e.preventDefault();
      pushHistory();
      const res = trackDelete(r, author, ed.current);
      if (res) collapseTo(t.includes('Backward') ? res.first : res.last, !t.includes('Backward'));
      changed();
      return;
    }
    if (t === 'insertText' || t === 'insertReplacementText' || t === 'insertFromPaste' || t === 'insertFromDrop') {
      const data = e.data ?? e.dataTransfer?.getData('text/plain');
      if (data == null || data === '') return;
      const r = (t === 'insertReplacementText' && e.getTargetRanges?.()[0] && toRange(e.getTargetRanges()[0])) || sel.getRangeAt(0);
      const here = elOf(r.startContainer);
      const own = here?.closest('ins.rev-ins');
      if (r.collapsed && own && own.dataset.author === author && !here.closest('del.rev-del') && r.startContainer.nodeType === 3) return; // typing on in my own insertion
      e.preventDefault();
      replaceSelection(data, r);
    }
  };
  const toggleTrack = () => {
    setMenu(null);
    const rvw = setupRef.current.review;
    if (rvw.track && rvw.protect.mode === 'tracked') { toast(t('Track Changes stays on while the document is protected for tracked changes'), { type: 'info' }); return; }
    if (rvw.track && rvw.lock) { setDlg({ kind: 'lock', locked: true }); return; }
    setReview({ track: !rvw.track });
    toast(rvw.track ? t('Track Changes is off') : t('Track Changes is on: your edits are marked'), { type: 'info' });
  };
  const revsInSelection = () => {
    const r = restoreSel();
    const all = revisionsIn(ed.current);
    if (!r) return [];
    if (r.collapsed) { const one = elOf(r.startContainer)?.closest('ins.rev-ins, del.rev-del'); return one ? [one] : []; }
    return all.filter((x) => r.intersectsNode(x));
  };
  const visibleRev = (x) => !markup.hidden.includes(x.dataset.author || '');
  const settleRevs = (accept, scope) => {
    if (!canEdit('review')) return;
    setMenu(null);
    const list = scope === 'this' ? revsInSelection() : revisionsIn(ed.current).filter(visibleRev);
    if (!list.length) {
      if (scope === 'this') { const nx = stepChange(1, true); if (nx) return; }
      toast(t('There are no tracked changes here'), { type: 'info' });
      return;
    }
    restoreSel();
    pushHistory();
    const after = list[list.length - 1];
    const next = revisionsIn(ed.current).find((x) => !list.includes(x) && (after.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING));
    list.forEach((x) => settleRev(x, accept));
    ed.current.normalize();
    if (scope === 'stop') setReview({ track: false });
    changed();
    if (scope === 'this' && next) selectNode(next); else if (scope !== 'this') toast(accept ? t('{n, plural, one {Accepted # change} other {Accepted # changes}}', { n: list.length }) : t('{n, plural, one {Rejected # change} other {Rejected # changes}}', { n: list.length }), { type: 'success' });
  };
  const selectNode = (n) => {
    if (!n?.isConnected) return;
    ed.current.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNode(n);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    (n.nodeType === 1 ? n : n.parentElement).scrollIntoView({ block: 'center' });
  };
  /** Next / Previous Change (tracked changes in document order); returns the one selected. */
  const stepChange = (dir, quiet) => {
    setMenu(null);
    const all = revisionsIn(ed.current).filter(visibleRev);
    if (!all.length) { if (!quiet) toast(t('The document contains no tracked changes'), { type: 'info' }); return null; }
    const r = restoreSel();
    const ref = r ? (dir > 0 ? r.endContainer : r.startContainer) : null;
    const after = (n) => ref && (ref.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !n.contains(ref);
    const target = dir > 0 ? all.find(after) || all[0] : [...all].reverse().find((n) => !after(n) && !n.contains(ref)) || all[all.length - 1];
    selectNode(target);
    return target;
  };
  const stepComment = (dir) => {
    const spans = [...ed.current.querySelectorAll('span.doc-comment[data-cid]')];
    const ids = [...new Set(spans.map((x) => x.dataset.cid))];
    if (!ids.length) { toast(t('There are no comments'), { type: 'info' }); return; }
    const r = restoreSel();
    const firstOf = (id) => spans.find((x) => x.dataset.cid === id);
    const after = (id) => r && (r.endContainer.compareDocumentPosition(firstOf(id)) & Node.DOCUMENT_POSITION_FOLLOWING);
    const id = dir > 0 ? ids.find(after) || ids[0] : [...ids].reverse().find((x) => !after(x) && !firstOf(x).contains(r?.startContainer)) || ids[ids.length - 1];
    showComment(id);
    if (!showComments) { setShowComments(true); setShowSel(false); setPane(null); }
  };
  const currentCommentId = () => { const r = restoreSel(); return r && elOf(r.startContainer)?.closest('span.doc-comment')?.dataset.cid; };
  // Replies and "resolved" live in the page setup (merged reply by reply when people work at once); a comment from
  // an older document moves its thread there the first time it changes.
  const setThread = (cid, fn) => {
    if (!canEdit('comment')) return;
    const spans = [...ed.current.querySelectorAll(`span.doc-comment[data-cid="${CSS.escape(cid)}"]`)];
    const th = commentThread(setupRef.current, cid, spans[0]);
    const next = fn({ r: Object.fromEntries(th.replies.map(({ id, ...x }) => [id, x])), done: th.resolved });
    const legacy = spans.some((sp) => sp.hasAttribute('data-replies') || sp.hasAttribute('data-resolved'));
    if (legacy) { pushHistory(); spans.forEach((sp) => { sp.removeAttribute('data-replies'); sp.removeAttribute('data-resolved'); }); }
    setPage({ comments: { ...setupRef.current.comments, [cid]: next } });
    if (legacy) changed();
  };
  const replyComment = (cid) => {
    const text = (replyDraft[cid] || '').trim();
    if (!text) return;
    setThread(cid, (th) => ({ ...th, r: { ...th.r, [newId('r')]: { a: author, t: text, at: Date.now() } } }));
    setReplyDraft({ ...replyDraft, [cid]: '' });
  };
  const resolveComment = (cid, on) => setThread(cid, (th) => ({ ...th, done: !!on }));
  const deleteAllComments = () => {
    if (!canEdit('comment')) return;
    setMenu(null);
    if (!comments.length) { toast(t('There are no comments'), { type: 'info' }); return; }
    restoreSel(); pushHistory();
    ed.current.querySelectorAll('span.doc-comment').forEach((sp) => sp.replaceWith(...sp.childNodes));
    ed.current.normalize();
    if (Object.keys(setupRef.current.comments || {}).length) { setupRef.current = { ...setupRef.current, comments: {} }; setSetupState(setupRef.current); }
    changed();
  };
  const openPane = (name) => { setPane((p0) => (p0 === name ? null : name)); setShowComments(false); setShowSel(false); };

  /* Proofing */
  const loadWords = async () => {
    if (!wordsMod.current) {
      const [m, th] = await Promise.all([import('../sheet/words'), import('./thesaurus')]);
      const d = m.loadDictionary();
      wordsMod.current = { ...d, synonyms: (w) => th.docSynonyms(w, m.THESAURUS) };
    }
    const custom = (() => { try { return JSON.parse(localStorage.getItem(userKey('dict', whoRef.current)) || '[]'); } catch { return []; } })();
    custom.forEach((w) => wordsMod.current.dict.add(String(w).toLowerCase()));
    return wordsMod.current;
  };
  /** The text of a paragraph (tracked deletions and locked fields left out) with its text nodes, for mapping offsets back to the page. */
  const blockText = (b) => {
    const segs = []; let text = '';
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (n.tagName === 'BR') text += '\n'; continue; } // a line break separates words
      if (n.parentElement.closest('del.rev-del, .doc-xe, .doc-ta') || (n.parentElement.closest('[contenteditable="false"]') && !n.parentElement.closest('.wd-shape-text'))) continue;
      segs.push({ n, start: text.length }); text += n.nodeValue;
    }
    return { text, segs };
  };
  const rangeAt = (segs, a, b) => {
    const at = (k, end) => { let s0 = segs[0]; for (const sg of segs) { if (sg.start < k || (!end && sg.start === k)) s0 = sg; } return [s0.n, Math.min(k - s0.start, s0.n.nodeValue.length)]; };
    const r = document.createRange();
    try { const [x, xo] = at(a, false); const [y, yo] = at(b, true); r.setStart(x, xo); r.setEnd(y, yo); } catch { return null; }
    return r;
  };
  const proofBlocks = () => [...ed.current.querySelectorAll(BLOCK_SEL)].filter((b) => !b.querySelector(BLOCK_SEL) && !b.closest('.doc-toc,.doc-tof,.doc-index,.doc-toa,.doc-biblio,[contenteditable="false"]'));
  /** Find the next spelling or grammar issue at or after the cursor (wrapping round). */
  const nextIssue = async (fromBlock, fromOffset = 0) => {
    const { dict, rank } = await loadWords();
    const blocks = proofBlocks();
    if (!blocks.length) return { issue: null, checked: 0 };
    const startI = Math.max(0, blocks.indexOf(fromBlock));
    for (let k = 0; k <= blocks.length; k++) {
      const bi = (startI + k) % blocks.length;
      const b = blocks[bi];
      const { text, segs } = blockText(b);
      if (!text.trim()) continue;
      const min = k === 0 ? fromOffset : k === blocks.length ? -1 : 0;
      const found = [];
      for (const { word, start } of wordsIn(text)) {
        if (proofIgnore.current.all.has(word.toLowerCase()) || isKnown(word, dict)) continue;
        found.push({ kind: 'Spelling', start, end: start + word.length, text: word, suggestions: suggest(word, dict, rank), message: '' });
      }
      found.push(...grammarIn(text));
      found.sort((x, y) => x.start - y.start);
      const hit = found.find((f) => f.start >= min && (k < blocks.length || f.start < fromOffset) && !proofIgnore.current.once.has(`${bi}:${f.start}:${f.text}`));
      if (hit) {
        const range = rangeAt(segs, hit.start, hit.end);
        if (!range) continue;
        return { issue: { ...hit, block: b, bi, range, before: text.slice(Math.max(0, hit.start - 40), hit.start), after: text.slice(hit.end, hit.end + 40) }, checked: k + 1 };
      }
    }
    return { issue: null, checked: blocks.length };
  };
  const showIssue = (res) => {
    setProof(res);
    if (res.issue) {
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(res.issue.range); rangeRef.current = res.issue.range.cloneRange();
      elOf(res.issue.range.startContainer)?.scrollIntoView({ block: 'center' });
    }
  };
  const startProofing = async () => {
    if (setupRef.current.review.noProof) { toast(t('Proofing is turned off for this document (Review → Language)'), { type: 'info' }); return; }
    // The word list and grammar rules are English: in another language nearly every word would be flagged.
    const lang = setupRef.current.review.lang;
    if (!lang.startsWith('en')) {
      toast(t('Spelling & Grammar checks English text only. In {lang}, your browser underlines misspelled words as you type.', { lang: t(LANGUAGES.find(([k]) => k === lang)?.[1] || lang) }), { type: 'info' });
      return;
    }
    openPane('spell'); setPane('spell');
    const r = restoreSel();
    const b = r && elOf(r.startContainer)?.closest(BLOCK_SEL);
    showIssue(await nextIssue(b, 0));
  };
  const proofContinue = async (issue, skipPast = true) => {
    const b = issue.block.isConnected ? issue.block : null;
    showIssue(await nextIssue(b, b ? (skipPast ? issue.start + 1 : issue.start) : 0));
  };
  const proofChange = async (word) => { if (!canEdit('text')) return; const is = proof.issue; replaceSelection(word, is.range); await proofContinue({ ...is, start: is.start + word.length - 1 }); };
  const proofChangeAll = async (word) => {
    if (!canEdit('text')) return;
    const is = proof.issue;
    const target = is.text.toLowerCase();
    // Each occurrence keeps its own capitals ("Teh" at the start of a sentence becomes "The").
    const spell = spellingFor(is.text, word);
    const jobs = [];
    for (const b of proofBlocks()) {
      const { text, segs } = blockText(b);
      for (const w of wordsIn(text)) if (w.word.toLowerCase() === target) jobs.push({ r: rangeAt(segs, w.start, w.start + w.word.length), to: spell(w.word) });
    }
    // One change (one Undo step, one report to the others), however many words it replaces.
    const todo = jobs.filter((j) => j.r);
    if (todo.length) {
      pushHistory();
      todo.reverse().forEach((j) => replaceRange(j.r, j.to));
      ed.current.normalize();
      changed();
    }
    toast(t('{n, plural, one {Changed # occurrence} other {Changed # occurrences}}', { n: jobs.length }), { type: 'success' });
    await proofContinue(is, false);
  };
  const proofIgnoreOnce = () => { const is = proof.issue; proofIgnore.current.once.add(`${is.bi}:${is.start}:${is.text}`); proofContinue(is); };
  const proofIgnoreAll = () => { const is = proof.issue; proofIgnore.current.all.add(is.text.toLowerCase()); proofContinue(is); };
  const proofAdd = () => {
    const is = proof.issue;
    try { const list = JSON.parse(localStorage.getItem(userKey('dict', whoRef.current)) || '[]'); localStorage.setItem(userKey('dict', whoRef.current), JSON.stringify([...new Set([...list, is.text.toLowerCase()])].slice(-2000))); } catch { /* storage blocked */ }
    wordsMod.current?.dict.add(is.text.toLowerCase());
    proofContinue(is);
  };
  /** The word at the cursor (or the selected text) and its range. */
  const wordAtCursor = () => {
    const r = restoreSel();
    if (!r) return null;
    if (!r.collapsed) return { word: r.toString().trim(), range: r.cloneRange() };
    const n = r.startContainer;
    if (n.nodeType !== 3) return null;
    const t = n.nodeValue; let a = r.startOffset; let b = r.startOffset;
    while (a > 0 && /[\p{L}'’-]/u.test(t[a - 1])) a--;
    while (b < t.length && /[\p{L}'’-]/u.test(t[b])) b++;
    if (a === b) return null;
    const wr = document.createRange(); wr.setStart(n, a); wr.setEnd(n, b);
    return { word: t.slice(a, b), range: wr };
  };
  const thesRange = useRef(null);
  const lookUp = async (word) => { const m = await loadWords(); setThes({ word, list: m.synonyms(word) }); };
  const openThesaurus = async () => {
    const w = wordAtCursor();
    thesRange.current = w?.range || null;
    openPane('thes'); setPane('thes');
    await lookUp(w?.word || '');
  };
  const wordStats = () => {
    const el = ed.current;
    const count = (root, skip) => {
      let text = '';
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement.closest(`del.rev-del,.doc-xe,.doc-ta${skip ? `,${skip}` : ''}`)) text += `${n.nodeValue} `;
      text = text.replace(/\u200B/g, '');
      const paras = [...root.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li')].filter((b) => !(skip && b.closest(skip)) && b.textContent.trim()).length;
      return { words: (text.match(/[\p{L}\p{N}'’-]+/gu) || []).length, chars: text.replace(/\s/g, '').length, charsAll: text.replace(/\s+/g, ' ').trim().length, paras };
    };
    const page = pageRef.current;
    const lines = lineNumbersOf(el, page, zoomRef.current, pageInches(setupRef.current).h * pxPerIn, 'continuous').length;
    return { pages: counts.pages, lines, body: count(el, '.doc-notes,.doc-textbox'), withNotes: count(el, '') };
  };

  /* Read Aloud */
  const readBlocks = () => proofBlocks().filter((b) => blockText(b).text.trim());
  const speak = (idx, opts = reading || {}) => {
    const synth = window.speechSynthesis;
    const blocks = readBlocks();
    ed.current.querySelectorAll('.wd-reading').forEach((x) => x.classList.remove('wd-reading'));
    synth.cancel();
    if (idx < 0 || idx >= blocks.length) { setReading(null); return; }
    const b = blocks[idx];
    b.classList.add('wd-reading');
    b.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const u = new SpeechSynthesisUtterance(blockText(b).text);
    u.rate = opts.rate || 1;
    u.lang = setupRef.current.review.lang;
    const v = synth.getVoices().find((x) => x.name === opts.voice);
    if (v) u.voice = v;
    u.onend = () => { if (readingRef.current?.idx === idx && readingRef.current?.playing) speak(idx + 1, readingRef.current); };
    const next = { playing: true, idx, rate: opts.rate || 1, voice: opts.voice || '' };
    readingRef.current = next;
    setReading(next);
    synth.speak(u);
  };
  const readingRef = useRef(null);
  const readAloud = () => {
    if (!('speechSynthesis' in window)) { toast(t('This browser can’t read aloud'), { type: 'warning' }); return; }
    if (reading) { stopReading(); return; }
    const r = restoreSel();
    const b = r && elOf(r.startContainer)?.closest(BLOCK_SEL);
    const blocks = readBlocks();
    speak(Math.max(0, blocks.findIndex((x) => x === b || x.contains(b))), { rate: 1 });
  };
  const stopReading = () => { readingRef.current = null; window.speechSynthesis?.cancel(); ed.current?.querySelectorAll('.wd-reading').forEach((x) => x.classList.remove('wd-reading')); setReading(null); };
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  /* Accessibility */
  const runA11y = (open = true) => { const issues = docAccessibility(ed.current); setA11y((a) => ({ ...a, issues })); if (open) { openPane('a11y'); setPane('a11y'); } };
  const fixA11y = (x) => {
    if (!canEdit('format')) return;
    if (x.fix === 'alt') { selectNode(x.el); setDlg({ kind: 'alt', el: x.el }); return; }
    if (x.fix === 'header') {
      restoreSel(); pushHistory();
      const first = x.el.rows[0];
      [...first.cells].forEach((c) => { const n = document.createElement('th'); n.append(...c.childNodes); if (c.colSpan > 1) n.colSpan = c.colSpan; if (c.getAttribute('style')) n.setAttribute('style', c.getAttribute('style')); c.replaceWith(n); });
      changed(); runA11y(false); return;
    }
    if (x.fix === 'inline') { restoreSel(); pushHistory(); x.el.classList.remove('wrap-left', 'wrap-right', 'wrap-tb', 'wrap-behind', 'wrap-front'); if (!x.el.getAttribute('class')) x.el.removeAttribute('class'); x.el.style.removeProperty('left'); x.el.style.removeProperty('top'); if (!x.el.getAttribute('style')) x.el.removeAttribute('style'); changed(); runA11y(false); return; }
    if (x.fix === 'link') { selectNode(x.el.firstChild || x.el); openLink(); }
  };

  /* Compare */
  const showCompare = (title, originalText) => {
    setMenu(null);
    const result = compareTexts(originalText, htmlToText(sanitizeHtml(ed.current.innerHTML)), 'Compare');
    setDlg({ kind: 'compare', title, result });
  };
  const compareFile = async (file) => {
    if (!file) return;
    try {
      let body;
      if (/\.docx$/i.test(file.name)) body = splitDoc(await docxToHtml(file)).body;
      else if (/\.html?$/i.test(file.name)) body = await file.text();
      else body = textToHtml(await file.text());
      showCompare(t('Compare with {name}', { name: file.name }), htmlToText(sanitizeHtml(body)));
    } catch {
      toast(t('Couldn’t read that file. Use a Word document (.docx), web page or text file.'), { type: 'error' });
    }
  };

  /* Protect */
  const startProtection = async (mode, pw) => {
    setDlg(null);
    // Protection starts at once; the password digest (slow on purpose) is added when it's ready.
    setReview({ protect: { mode, hash: null }, track: mode === 'tracked' ? true : setupRef.current.review.track });
    if (pw) { const hash = await hashSecret(pw); if (setupRef.current.review.protect.mode === mode) setReview({ protect: { mode, hash } }); }
    if (['readonly', 'comments'].includes(mode)) setTab('review');
    toast(t('Protection is on: {mode}', { mode: t(PROTECT_MODES[mode]) }), { type: 'success' });
  };
  const stopProtection = async (pw) => {
    const h = setupRef.current.review.protect.hash;
    if (h && !(await verifySecret(pw, h))) return false;
    setDlg(null);
    setReview({ protect: { mode: 'none', hash: null } });
    toast(t('Protection stopped'), { type: 'success' });
    return true;
  };

  /* Mailings */
  const merge = setup.merge;
  const noList = !hasList(merge);
  const recs = activeRecords(merge);
  const setMerge = (patch) => { setPage({ merge: { ...setupRef.current.merge, ...patch } }); syncRefs(); };
  const setPreview = (patch) => { const next = { ...mmRef.current, ...patch }; mmRef.current = next; setMm(next); syncRefs(); };
  const goRecord = (i) => { const n = activeRecords(setupRef.current.merge).length; if (!n) return; setPreview({ preview: true, pos: Math.max(0, Math.min(n - 1, i)) }); };
  const mfSpan = (mf, opt = '') => `<span class="doc-mf" data-mf="${escHtml(mf)}"${opt ? ` data-opt="${escHtml(opt)}"` : ''} contenteditable="false">${escHtml(mfLabel(mf, opt))}</span>`;
  const insertField = (mf, opt) => { setMenu(null); setDlg(null); insertFragment(mfSpan(mf, opt)); };
  const applyList = ({ fields, rows }, source) => {
    if (!fields.length || !rows.length) { toast(t('That list has no recipients'), { type: 'warning' }); return; }
    const m = setupRef.current.merge;
    setMerge({ fields: fields.slice(0, 60), rows: rows.slice(0, 2000), off: [], source: source.slice(0, 120), map: guessMap(fields), skip: null, type: m.type === 'normal' ? 'letters' : m.type });
    setPreview({ pos: 0 });
    toast(rows.length > 2000 ? t('The first 2,000 recipients from {source}', { source: source === 'Typed list' ? t('Typed list') : source }) : t('{n, plural, one {# recipient from {source}} other {# recipients from {source}}}', { n: rows.length, source: source === 'Typed list' ? t('Typed list') : source }), { type: 'success' });
  };
  const readListFile = async (file) => {
    if (!file) return;
    try {
      const grid = /\.xlsx$/i.test(file.name) ? await xlsxGrid(file, 2001, 60) : parseCsv(decodeText(await file.arrayBuffer()));
      applyList(listFromGrid(grid), file.name);
    } catch {
      toast(t('Couldn’t read that list. Use a CSV, text or Excel (.xlsx) file whose first row names the columns.'), { type: 'error' });
    }
  };
  /** A sheet of labels: label cells with a narrow empty column between them (as Word lays them out). */
  const labelTable = (pk, cell) => {
    const p = LABEL_PRODUCTS[pk];
    const tds = (r) => Array.from({ length: p.cols }, (_, c) => {
      const lab = `<td style="width: ${p.w}in; height: ${p.h}in">${cell(r, c) || '<p><br></p>'}</td>`;
      return c < p.cols - 1 && p.gap ? `${lab}<td class="lbl-gap" style="width: ${p.gap}in; height: ${p.h}in"></td>` : lab;
    }).join('');
    return `<table class="label-sheet"><tbody>${Array.from({ length: p.rows }, (_, r) => `<tr>${tds(r)}</tr>`).join('')}</tbody></table>`;
  };
  const labelSetup = (pk) => { const p = LABEL_PRODUCTS[pk]; return { size: p.page, orient: 'portrait', margins: 'custom', marginsCustom: [p.top, p.side, p.top, p.side], columns: { n: 1, gap: 0.5, line: false } }; };
  const envSetup = (sz) => { const e = ENVELOPES[sz]; return { size: 'custom', sizeCustom: { w: e.w, h: e.h }, orient: 'portrait', margins: 'custom', marginsCustom: [0.4, 0.4, 0.4, 0.4], columns: { n: 1, gap: 0.5, line: false } }; };
  const lines = (t) => escHtml(t.trim()).replace(/\n/g, '<br>');
  const envBody = (sz, ret, delivery) => { const e = ENVELOPES[sz]; return `<p class="no-spacing">${ret || '<br>'}</p><p class="no-spacing" style="margin-left: ${Math.round(e.w * 0.42 * 100) / 100}in; margin-top: ${Math.round(e.h * 0.22 * 100) / 100}in">${delivery || '<br>'}</p>`; };
  const standalone = (pageSetup, body) => joinDoc({ ...DEFAULT_SETUP, ...pageSetup }, body);
  const createDoc = (base, docHtml) => {
    if (onCreateDoc) { const made = onCreateDoc(base, docHtml, htmlToText(docHtml)); toast(t('Created “{name}” next to this document', { name: made || base }), { type: 'success' }); return; }
    saveBlob(htmlToDocx(docHtml), `${base}.docx`);
  };
  /** Start Mail Merge → Labels / Envelopes turn this document into the label sheet or envelope. */
  const startLabels = (pk) => {
    if (!canEdit('format') || trackRefused('labels')) return;
    setDlg(null);
    if (!restoreSel()) return;
    pushHistory();
    ed.current.innerHTML = `${labelTable(pk, (r, c) => (r || c ? `<p>${mfSpan('@next')}</p>` : ''))}<p><br></p>`;
    setPage({ ...labelSetup(pk), merge: { ...setupRef.current.merge, type: 'labels' } });
    const first = ed.current.querySelector('table.label-sheet td p');
    if (first) { const r = document.createRange(); r.setStart(first, 0); r.collapse(true); const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange(); }
    changed();
    toast(t('Type or insert merge fields in the first label, then choose Update Labels'), { type: 'info' });
  };
  /**
   * Labels and envelopes replace everything in the document: with text (or pictures, tables) in it, ask first, as
   * Word does. Undo still brings it back; in live editing everyone would see the document emptied.
   */
  const confirmReplace = (kind, go) => {
    if (!canEdit('format') || trackRefused('labels')) return;
    const el = ed.current;
    if (!el || (!el.textContent.replace(/[\s\u200B\u00A0]/g, '') && !el.querySelector('img, svg, table, hr, iframe, video'))) { go(); return; }
    setDlg({
      kind: 'confirm', title: t('Replace this document’s contents?'), okLabel: t('Replace'), onOk: go,
      text: kind === 'labels'
        ? t('Everything in this document, on every page, is replaced by a sheet of labels. You can undo this. To keep this document as it is, choose Cancel and use Mailings → Labels, which makes a new document.')
        : t('Everything in this document, on every page, is replaced by the envelope. You can undo this. To keep this document as it is, choose Cancel and use Mailings → Envelopes, which prints or downloads the envelope instead.'),
    });
  };
  const startEnvelopes = ({ size, ret, omit }) => {
    if (!canEdit('format') || trackRefused('labels')) return;
    setDlg(null);
    if (!restoreSel()) return;
    pushHistory();
    ed.current.innerHTML = envBody(size, omit ? '' : lines(ret), mfSpan('@address', 'name=title-full;company=1;country=auto;home='));
    setPage({ ...envSetup(size), merge: { ...setupRef.current.merge, type: 'envelopes' } });
    changed();
  };
  const updateLabels = () => {
    if (!canEdit('format') || trackRefused('update')) return;
    const sheet = ed.current.querySelector('table.label-sheet');
    if (!sheet) { toast(t('Choose Start Mail Merge → Labels first'), { type: 'info' }); return; }
    restoreSel();
    pushHistory();
    const cells = [...sheet.querySelectorAll('td:not(.lbl-gap)')];
    const tpl = document.createElement('template'); tpl.innerHTML = cells[0].innerHTML;
    tpl.content.querySelectorAll('span.doc-mf[data-mf="@next"]').forEach((x) => x.remove());
    const firstHtml = tpl.innerHTML;
    cells.slice(1).forEach((c) => {
      const t2 = document.createElement('template'); t2.innerHTML = firstHtml;
      const p = t2.content.querySelector('p') || t2.content.appendChild(document.createElement('p'));
      p.insertAdjacentHTML('afterbegin', mfSpan('@next'));
      c.innerHTML = t2.innerHTML;
    });
    changed();
  };
  const mergedDoc = (from, to) => {
    const m = setupRef.current.merge;
    const list = activeRecords(m).slice(from, to + 1);
    const copies = mergeCopies(sanitizeHtml(ed.current.innerHTML), m, list);
    const sep = m.type === 'directory' ? '' : PB;
    return { copies, list, html: joinDoc({ ...setupRef.current, merge: undefined }, copies.join(sep)) };
  };
  const finish = (mode, o) => {
    setDlg(null);
    const { copies, list, html: out } = mergedDoc(o.from, o.to);
    if (!copies.length) { toast(t('No recipients to merge'), { type: 'info' }); return; }
    if (mode === 'edit') createDoc(`${docTitle} - Merged`, out);
    else if (mode === 'print') printDoc(out, `${docTitle} - Merged`);
    else {
      const m = setupRef.current.merge;
      const msgs = copies.map((c, i) => {
        const to = recordObj(m, list[i])[o.field] || '';
        const text = htmlToText(c);
        return { to, subject: o.subject, html: c, mailto: `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(o.subject)}&body=${encodeURIComponent(text.slice(0, 1800))}` };
      });
      setDlg({ kind: 'mmemails', msgs });
    }
  };
  const downloadEmails = (msgs) => {
    const eml = (m) => [`To: ${headerLine(m.to)}`, `Subject: ${encodeHeader(m.subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', 'X-Unsent: 1', '', `<!doctype html><html><body>${m.html}</body></html>`].join('\r\n');
    const zip = makeZip(msgs.map((m, i) => ({ path: `${String(i + 1).padStart(3, '0')} ${(m.to || 'recipient').replace(/[^\w@.-]+/g, '_')}.eml`, data: eml(m) })));
    saveBlob(new Blob([zip], { type: 'application/zip' }), `${docTitle} - E-mail messages.zip`);
  };
  const findRecipient = (text) => {
    setDlg(null);
    const m = setupRef.current.merge;
    const list = activeRecords(m);
    const needle = text.trim().toLowerCase();
    for (let k = 1; k <= list.length; k++) {
      const pos = (mmRef.current.pos + k) % list.length;
      if (m.rows[list[pos]].some((v) => v.toLowerCase().includes(needle))) { goRecord(pos); return; }
    }
    toast(t('No recipient matches “{text}”', { text: text.trim() }), { type: 'info' });
  };
  const mergeProblems = () => {
    const m = setupRef.current.merge;
    const out = [];
    const spans = [...ed.current.querySelectorAll('span.doc-mf')];
    if (!hasList(m)) out.push(t('No recipient list is attached. Use Select Recipients to type a list or use an existing one.'));
    if (!spans.length) out.push(t('The document has no merge fields. Use Insert Merge Field, Address Block or Greeting Line.'));
    if (hasList(m)) {
      const used = [...new Set(spans.map((x) => x.dataset.mf).filter((f) => f && !f.startsWith('@')))];
      used.filter((f) => !m.fields.includes(f)).forEach((f) => out.push(t('«{field}» isn’t a column in the recipient list.', { field: f })));
      const list = activeRecords(m);
      if (!list.length) out.push(t('Every recipient is left out (Edit Recipient List, or the Skip Record If rule).'));
      used.filter((f) => m.fields.includes(f)).forEach((f) => { const n = list.filter((i) => !recordObj(m, i)[f].trim()).length; if (n) out.push(t('{n, plural, one {# recipient has a blank «{field}».} other {# recipients have a blank «{field}».}}', { n, field: f })); });
      const g = guessMap(m.fields);
      if (spans.some((x) => x.dataset.mf === '@address' || x.dataset.mf === '@greeting') && !(m.map['Last Name'] || g['Last Name']) && !(m.map['First Name'] || g['First Name'])) out.push(t('Address Block and Greeting Line can’t find the recipients’ names. Use Match Fields.'));
      if (m.type === 'emails' && !m.fields.some((f) => /e-?mail/i.test(f))) out.push(t('E-mail merge: no column looks like an e-mail address.'));
    }
    if (m.type === 'labels' && !ed.current.querySelector('table.label-sheet')) out.push(t('Labels merge: there’s no label sheet. Choose Start Mail Merge → Labels.'));
    return out;
  };

  /* Design */
  const design = setup.design;
  const setDesign = (patch) => {
    // Choosing theme fonts or paragraph spacing takes over from the body text a Word file brought with it.
    const text = { ...(setupRef.current.text || {}) };
    if ('fonts' in patch) { delete text.font; delete text.size; }
    if ('spacing' in patch) { delete text.before; delete text.after; delete text.line; delete text.lineExact; }
    setPage({ design: { ...setupRef.current.design, ...patch }, text });
  };
  const themeOf = (d) => THEMES.find((t) => t.colors === d.colors && t.fonts === d.fonts && t.effects === d.effects);
  const setAsDefault = () => {
    const { watermark, wmLayout, pageColor, border, borderColor, ...look } = setupRef.current.design; // eslint-disable-line no-unused-vars
    try { localStorage.setItem(userKey('design-default', whoRef.current), JSON.stringify(look)); } catch { /* storage blocked */ }
    toast(t('New blank documents will use this design'), { type: 'success' });
  };

  /* Text */
  const insertTextBox = (tb) => { setMenu(null); insertBlock(`<div class="${tb.cls}"><p>${escHtml(tb.text)}</p></div>`, 'p'); const p = rangeRef.current && elOf(rangeRef.current.startContainer)?.closest('p'); selectNodeText(p); };
  const applyWordArt = (cls) => {
    setMenu(null);
    const r = restoreSel();
    if (!r) return;
    const others = WORDART.map((w) => w.cls).filter((c) => c !== cls);
    if (!r.collapsed && r.toString().trim()) { applyInline({}, { cls, clearCls: others }); return; }
    insertBlock(`<p><span class="${cls}" style="font-size: 36pt">Your text here</span></p>`, `span.${cls}`);
    const span = rangeRef.current && elOf(rangeRef.current.startContainer)?.closest(`span.${cls}`);
    selectNodeText(span);
  };
  const dropCap = (kind) => {
    if (!canEdit('format')) return;
    setMenu(null);
    const b = selectedBlocks()[0];
    if (!b || b.tagName !== 'P') { toast(t('Put the cursor in a paragraph to add a drop cap'), { type: 'info' }); return; }
    pushHistory();
    b.classList.remove('dc-drop', 'dc-margin');
    if (kind) b.classList.add(kind);
    if (!b.getAttribute('class')) b.removeAttribute('class');
    changed();
  };
  const insertSignatureLine = ({ signer, title, email }) => {
    setDlg(null);
    insertBlock(`<div class="doc-sigline"><p class="sig-x">✕</p><p class="sig-name">${escHtml(signer) || '<br>'}</p>${title ? `<p class="sig-title">${escHtml(title)}</p>` : ''}${email ? `<p class="sig-title">${escHtml(email)}</p>` : ''}</div>`);
  };
  const saveQuickParts = (list) => { setQuickParts(list); try { localStorage.setItem(userKey('quickparts', who), JSON.stringify(list)); } catch { /* storage full or blocked */ } };
  const selectionHtml = () => {
    const r = rangeRef.current;
    if (!r || r.collapsed) return '';
    const box = document.createElement('div');
    box.append(r.cloneContents());
    box.innerHTML = sanitizeHtml(box.innerHTML);
    // A triple-click selection reaches into the next paragraph; empty blocks at either end aren't part of it.
    const empty = (n) => n && ((n.nodeType === 3 && !n.nodeValue.trim()) || (n.nodeType === 1 && !n.textContent.trim() && !n.querySelector?.('img,hr,table') && !/^(IMG|HR|BR)$/.test(n.tagName)));
    while (empty(box.lastChild)) box.lastChild.remove();
    while (empty(box.firstChild)) box.firstChild.remove();
    return box.innerHTML;
  };
  const insertObjectFile = async (file) => {
    if (!file) return;
    try {
      let body;
      if (/\.docx$/i.test(file.name)) body = splitDoc(await docxToHtml(file)).body;
      else if (/\.html?$/i.test(file.name)) body = await file.text();
      else if (/\.(txt|md|csv|text)$/i.test(file.name) || /^text\//.test(file.type)) body = textToHtml(await file.text());
      else { toast(t('Choose a Word document (.docx), web page (.html) or text file (.txt)'), { type: 'warning' }); return; }
      const clean = sanitizeHtml(body);
      if (!clean.trim()) { toast(t('That file has no text to insert'), { type: 'info' }); return; }
      if (protectedNow()) return;
      // The file's footnotes get ids of their own (Word's start at 1 in every file) and join the document's notes,
      // numbered in document order (see importNotes, syncNotes).
      const { html, notes } = importNotes(clean);
      if (!html.trim()) { toast(t('That file has no text to insert'), { type: 'info' }); return; }
      notes.forEach((note, id) => noteOrphans.current.set(id, note));
      insertBlock(html);
    } catch (e) {
      toast(e?.message || t('Could not read that file'), { type: 'error' });
    }
  };

  const applyLink = () => {
    if (!canEdit('format')) return;
    let url = link.url.trim();
    if (!url) { toast(t('Enter a web address'), { type: 'warning' }); return; }
    // Script and data addresses are refused (checked before "https://" is added: it used to make https://javascript:…).
    if (/^(javascript|data|vbscript):/i.test(url.replace(/[\s\0-\x1F]+/g, ''))) { toast(t('That kind of link isn’t allowed'), { type: 'error' }); return; }
    if (/^[^\s@/]+@[^\s@]+\.[^\s@]+$/.test(url)) url = `mailto:${url}`;
    else if (!/^(https?:|mailto:|tel:|#)/i.test(url)) url = `https://${url}`;
    setMenu(null);
    const r = restoreSel();
    if (!r) return;
    const existing = elOf(r.startContainer)?.closest('a');
    pushHistory();
    // Only text the person changed replaces the link's (formatted) text.
    if (existing) { existing.setAttribute('href', url); if (link.text.trim() && link.text.trim() !== existing.textContent.trim()) existing.textContent = link.text.trim(); }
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
  const openLink = (id) => {
    const r = restoreSel();
    const a = r && elOf(r.startContainer)?.closest('a');
    setLink({ text: a ? a.textContent : r ? r.toString() : '', url: a ? a.getAttribute('href') : '' });
    setTab('insert');
    setMenu(typeof id === 'string' ? id : narrow ? 'mlink' : 'link');
  };

  /* Tables */
  const tableOp = (op) => {
    if (!canEdit('format')) return;
    const r = restoreSel();
    const cell = r && elOf(r.startContainer)?.closest('td,th');
    if (!cell) return;
    pushHistory();
    const table = cell.closest('table');
    let focus = null;
    // Track Changes: deleted rows, columns and a deleted table stay, their text marked deleted; they go once that is
    // accepted (see trackGone). Only empty ones really go now. In merged cells only the text is marked.
    if (setupRef.current.review.track && ['delRow', 'delCol', 'delTable'].includes(op)) {
      const s = op === 'delTable' ? null : selectedCells();
      if (op !== 'delTable' && (!s || s.table !== table)) return;
      const merged = [...table.querySelectorAll('td, th')].some((c) => c.rowSpan > 1 || c.colSpan > 1);
      const { r0, r1, c0, c1 } = s?.rect || {};
      const parts = op === 'delTable' ? [table]
        : op === 'delRow' && !merged ? [...table.rows].slice(r0, r1 + 1)
          : s.m.cells.filter((x) => (op === 'delRow' ? x.r >= r0 && x.r + x.rs - 1 <= r1 : x.c >= c0 && x.c + x.cs - 1 <= c1)).map((x) => x.el);
      if (parts.some((p) => p.textContent.replace(/[\s\u200B\u00A0]/g, '') || p.querySelector('img, svg, hr, iframe, video, [contenteditable="false"]'))) {
        if (op === 'delTable') trackGone(table);
        else if (merged) parts.forEach((p) => { const pr = document.createRange(); pr.selectNodeContents(p); trackDelete(pr, author, ed.current); });
        else parts.forEach((p) => trackGone(p, true));
        const nr = document.createRange();
        nr.setStart(cell.isConnected ? cell : ed.current, 0); nr.collapse(true);
        const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
        rangeRef.current = nr.cloneRange();
        changed();
        return;
      }
    }
    if (['rowAbove', 'rowBelow', 'rowEnd', 'colLeft', 'colRight', 'delRow', 'delCol'].includes(op)) {
      // On the grid (as merge / split): merged cells grow or shrink instead of being cut, every row stays as wide.
      const s = selectedCells();
      if (!s || s.table !== table) return;
      const m = s.m;
      const at = gridRowCol(m, op, s.rect);
      if (!m.cells.length) table.remove();
      else { writeTable(m); focus = at?.el; }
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

  /* Table layout: merge / split cells, borders, widths, Table Properties. A table is handled as a grid of cells
     (row, column, row span, column span); changes are made on the grid and written back to the rows. */
  /** The selected cells (all cells the selection touches; the caret's cell when nothing is selected). */
  const selectedCells = () => {
    const r = restoreSel();
    const cell = r && elOf(r.startContainer)?.closest('td,th');
    if (!cell || !inEditor(cell)) return null;
    const table = cell.closest('table');
    const m = tableModel(table);
    const picked = r.collapsed ? m.cells.filter((x) => x.el === cell) : m.cells.filter((x) => r.intersectsNode(x.el) && x.el.closest('table') === table);
    // The rectangle the selection covers (grown to whole merged cells).
    let r0 = Math.min(...picked.map((x) => x.r)); let r1 = Math.max(...picked.map((x) => x.r + x.rs - 1));
    let c0 = Math.min(...picked.map((x) => x.c)); let c1 = Math.max(...picked.map((x) => x.c + x.cs - 1));
    for (let grown = true; grown;) {
      grown = false;
      for (const x of m.cells) {
        const inside = x.r <= r1 && x.r + x.rs - 1 >= r0 && x.c <= c1 && x.c + x.cs - 1 >= c0;
        if (!inside) continue;
        const nr0 = Math.min(r0, x.r); const nr1 = Math.max(r1, x.r + x.rs - 1); const nc0 = Math.min(c0, x.c); const nc1 = Math.max(c1, x.c + x.cs - 1);
        if (nr0 !== r0 || nr1 !== r1 || nc0 !== c0 || nc1 !== c1) { [r0, r1, c0, c1] = [nr0, nr1, nc0, nc1]; grown = true; }
      }
    }
    const inRect = m.cells.filter((x) => x.r >= r0 && x.r + x.rs - 1 <= r1 && x.c >= c0 && x.c + x.cs - 1 <= c1);
    return { table, m, cell, cells: inRect, rect: { r0, r1, c0, c1 } };
  };
  const placeCaret = (el) => {
    if (!el?.isConnected) return;
    const nr = document.createRange(); nr.selectNodeContents(el); nr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(nr); rangeRef.current = nr.cloneRange();
  };
  const BORDER = '1px solid #000000';
  const tableCmd = (op, val) => {
    if (!canEdit('format')) return;
    setMenu(null);
    const s = selectedCells();
    if (!s) { toast(t('Put the cursor in a table first'), { type: 'info' }); return; }
    const { m, cells, rect } = s;
    if (op === 'split' && !val) {
      const c = cells.length === 1 ? cells[0] : null;
      if (!c) { toast(t('Select one cell to split'), { type: 'info' }); return; }
      setDlg({ kind: 'splitCells', cols: c.cs > 1 ? c.cs : 2, rows: c.rs });
      return;
    }
    pushHistory();
    let focus = s.cell;
    if (op === 'merge') {
      if (cells.length < 2) { toast(t('Select two or more cells to merge'), { type: 'info' }); return; }
      const main = cells.find((x) => x.r === rect.r0 && x.c === rect.c0);
      for (const x of cells) {
        if (x === main) continue;
        if (x.el.textContent.replace(/\u200B/g, '').trim() || x.el.querySelector('img,table')) {
          if (main.el.lastChild?.nodeName !== 'BR') main.el.append(document.createElement('br'));
          main.el.append(...x.el.childNodes);
        }
        m.cells.splice(m.cells.indexOf(x), 1);
      }
      main.rs = rect.r1 - rect.r0 + 1; main.cs = rect.c1 - rect.c0 + 1;
      writeTable(m);
      focus = main.el;
    } else if (op === 'split') {
      const x = cells[0];
      const cols = Math.max(1, val.cols); const rowsN = Math.max(1, val.rows);
      // Grid lines are added where the cell needs more than it spans (other cells in those rows / columns widen).
      const addC = Math.max(0, cols - x.cs); const addR = Math.max(0, rowsN - x.rs);
      if (addC) for (const y of m.cells) { if (y === x) continue; const last = x.c + x.cs - 1; if (y.c <= last && y.c + y.cs - 1 >= last) y.cs += addC; else if (y.c > last) y.c += addC; }
      if (addR) for (const y of m.cells) { if (y === x) continue; const last = x.r + x.rs - 1; if (y.r <= last && y.r + y.rs - 1 >= last) y.rs += addR; else if (y.r > last) y.r += addR; }
      x.cs += addC; x.rs += addR; m.n += addR;
      const part = (total, n, i) => Math.floor((total * (i + 1)) / n) - Math.floor((total * i) / n);
      let rr = x.r;
      for (let i = 0; i < rowsN; i++) {
        const h = part(x.rs, rowsN, i);
        let cc = x.c;
        for (let j = 0; j < cols; j++) {
          const w = part(x.cs, cols, j);
          if (i === 0 && j === 0) { x.rs2 = h; x.cs2 = w; } else {
            const el = Object.assign(document.createElement(x.el.tagName.toLowerCase()), { innerHTML: '<br>' });
            if (x.el.getAttribute('style')) el.setAttribute('style', x.el.getAttribute('style').replace(/(^|;\s*)width:[^;]*/g, ''));
            m.cells.push({ el, r: rr, c: cc, rs: h, cs: w });
          }
          cc += w;
        }
        rr += h;
      }
      x.rs = x.rs2; x.cs = x.cs2;
      writeTable(m);
    } else if (op === 'border') {
      const edge = (x, side) => ({ top: x.r === rect.r0, bottom: x.r + x.rs - 1 === rect.r1, left: x.c === rect.c0, right: x.c + x.cs - 1 === rect.c1 })[side];
      for (const x of cells) {
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const outer = edge(x, side);
          const want = { all: true, none: false, outside: outer ? true : undefined, inside: outer ? undefined : true, top: side === 'top' && outer ? true : undefined,
            bottom: side === 'bottom' && outer ? true : undefined, left: side === 'left' && outer ? true : undefined, right: side === 'right' && outer ? true : undefined }[val];
          if (want === true) x.el.style.setProperty(`border-${side}`, BORDER);
          else if (want === false) x.el.style.setProperty(`border-${side}`, 'none');
        }
        if (val === 'reset') ['top', 'right', 'bottom', 'left'].forEach((side) => x.el.style.removeProperty(`border-${side}`));
        if (!x.el.getAttribute('style')) x.el.removeAttribute('style');
      }
    } else if (op === 'colWidth') {
      // The width of the columns the selection covers (cells spanning one column there).
      for (const x of m.cells) {
        if (x.cs !== 1 || x.c < rect.c0 || x.c > rect.c1) continue;
        if (val) x.el.style.width = `${Math.round((val / CM) * 72 * 10) / 10}pt`; else x.el.style.removeProperty('width');
        if (!x.el.getAttribute('style')) x.el.removeAttribute('style');
      }
    } else if (op === 'distribute') {
      const cols = Math.max(...m.cells.map((x) => x.c + x.cs));
      const w = Math.round(((contentWidth() * 0.75) / cols) * 10) / 10;
      for (const x of m.cells) x.el.style.width = `${Math.round(w * x.cs * 10) / 10}pt`;
    }
    placeCaret(focus);
    changed();
  };
  const tableInfo = () => {
    const s = selectedCells();
    if (!s) return null;
    const ts = s.table.style;
    const align = ts.marginLeft === 'auto' ? (ts.marginRight === 'auto' ? 'center' : 'right') : 'left';
    const w = ts.width || '';
    const cellW = s.cell.style.width ? toPtCss(s.cell.style.width) : 0;
    const cs = s.cell.style;
    return {
      align, wmode: /%$/.test(w) ? 'pct' : w ? 'cm' : 'auto', wval: /%$/.test(w) ? String(parseFloat(w)) : w ? String(Math.round((toPtCss(w) / 72) * CM * 100) / 100) : '100',
      colw: cellW ? String(Math.round((cellW / 72) * CM * 100) / 100) : '', padTB: String(toPtCss(cs.paddingTop) || 2), padLR: String(toPtCss(cs.paddingLeft) || 5),
      valign: cs.verticalAlign === 'middle' || cs.verticalAlign === 'bottom' ? cs.verticalAlign : 'top',
    };
  };
  const openTableProps = () => { setMenu(null); const v = tableInfo(); if (!v) { toast(t('Put the cursor in a table first'), { type: 'info' }); return; } setDlg({ kind: 'tableProps', v }); };
  const applyTableProps = (v) => {
    if (!canEdit('format')) return;
    const s = selectedCells();
    if (!s) return;
    pushHistory();
    const t = s.table;
    t.style.removeProperty('margin-left'); t.style.removeProperty('margin-right');
    if (v.align === 'center') { t.style.marginLeft = 'auto'; t.style.marginRight = 'auto'; } else if (v.align === 'right') t.style.marginLeft = 'auto';
    if (v.wmode === 'auto') t.style.removeProperty('width');
    else if (v.wmode === 'pct') t.style.width = `${Math.min(100, Math.max(1, Number(v.wval)))}%`;
    else t.style.width = `${Math.round((Number(v.wval) / CM) * 72 * 10) / 10}pt`;
    const pad = (x) => `${Math.max(0, Math.min(72, Number(x) || 0))}pt`;
    for (const x of s.m.cells) {
      x.el.style.paddingTop = pad(v.padTB); x.el.style.paddingBottom = pad(v.padTB);
      x.el.style.paddingLeft = pad(v.padLR); x.el.style.paddingRight = pad(v.padLR);
    }
    for (const x of s.cells) { if (v.valign === 'top') x.el.style.removeProperty('vertical-align'); else x.el.style.verticalAlign = v.valign; }
    for (const x of s.m.cells) {
      if (x.cs === 1 && x.c >= s.rect.c0 && x.c <= s.rect.c1) { if (Number(v.colw) > 0) x.el.style.width = `${Math.round((Number(v.colw) / CM) * 72 * 10) / 10}pt`; else x.el.style.removeProperty('width'); }
      if (!x.el.getAttribute('style')) x.el.removeAttribute('style');
    }
    if (!t.getAttribute('style')) t.removeAttribute('style');
    changed();
  };

  /* Pictures */
  /** Delete the selected picture or shape (with its text): one undo step; with Track Changes on, marked deleted. */
  const deleteSelectedObj = () => {
    const obj = selImg?.isConnected ? objOf(selImg) : null;
    if (!obj || !inEditor(obj) || obj.parentElement?.closest('[contenteditable="false"]') || status?.readOnly || !canEdit('text')) return;
    pushHistory();
    if (shapeEditRef.current) { shapeEditRef.current = null; setShapeEdit(null); }
    const r = document.createRange();
    if (setupRef.current.review.track) {
      const sr = document.createRange(); sr.selectNode(obj);
      const res = trackDelete(sr, author, ed.current);
      if (res?.last?.isConnected) r.setStartAfter(res.last); else if (obj.isConnected) r.setStartAfter(obj); else r.setStart(sr.startContainer, sr.startOffset);
    } else {
      r.setStartBefore(obj);
      obj.remove();
    }
    r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    rangeRef.current = r.cloneRange();
    setSelImg(null);
    changed();
  };
  const imgOp = (op, val) => {
    if (op === 'delete') { deleteSelectedObj(); return; }
    if (!canEdit('format')) return;
    if (!selImg?.isConnected) { setSelImg(null); return; }
    pushHistory();
    if (op === 'width') {
      const pageW = (pageInches(setupRef.current).w - marginsOf(setupRef.current)[1] - marginsOf(setupRef.current)[3]) * pxPerIn;
      const natural = selImg.naturalWidth || pageW;
      const w = val === 'full' ? pageW : val === 'original' ? Math.min(natural, pageW) : Math.round(pageW * val);
      selImg.setAttribute('width', String(Math.round(w)));
      selImg.removeAttribute('height');
    } else if (op === 'align') {
      const block = selImg.closest(BLOCK_SEL) || selImg.parentElement;
      if (block && block !== ed.current) block.style.textAlign = val;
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
    toast(t('Select the text to apply the formatting to (Esc to cancel)'), { type: 'info' });
  };

  /* Clipboard */
  const clip = async (mode) => {
    if (mode !== 'copy' && protectedNow()) return;
    if (mode === 'cut' && setupRef.current.review.track) {
      const r = restoreSel();
      document.execCommand('copy');
      if (r && !r.collapsed) { pushHistory(); trackDelete(r, author, ed.current); changed(); }
      return;
    }
    if (mode === 'cut' || mode === 'copy') {
      restoreSel();
      if (!document.execCommand(mode)) toast(mode === 'cut' ? t('Press Ctrl+X to cut') : t('Press Ctrl+C to copy'), { type: 'info' });
      if (mode === 'cut') changed();
      return;
    }
    const data = {};
    const files = [];
    try {
      if (mode === 'text') { const t = await navigator.clipboard.readText(); insertText(t); return; }
      // The clipboard's contents go in as Ctrl+V puts them (onPaste): web and Word pictures brought in or said to be
      // lost, big pictures shrunk, links within this document made local again.
      const items = await navigator.clipboard.read();
      for (const it of items) {
        for (const type of it.types) {
          if (type.startsWith('image/')) files.push(new File([await it.getType(type)], 'Pasted picture', { type })); // eslint-disable-line no-await-in-loop
          else if ((type === 'text/html' || type === 'text/plain') && data[type] == null) data[type] = await (await it.getType(type)).text(); // eslint-disable-line no-await-in-loop
        }
      }
    } catch {
      toast(t('Your browser blocked access to the clipboard. Press Ctrl+V to paste.'), { type: 'info' });
      return;
    }
    if (!files.length && data['text/html'] == null && data['text/plain'] == null) return;
    await onPaste({ clipboardData: { files, getData: (type) => data[type] || '' }, preventDefault: () => {} });
  };
  const insertText = (t) => {
    if (protectedNow()) return;
    if (!restoreSel()) return;
    if (setupRef.current.review.track) { replaceSelection(t); return; }
    pushHistory();
    document.execCommand('insertText', false, t);
    saveRange();
    changed();
  };

  /* Page setup */
  const setPage = (patch) => {
    // Restrict Editing: comment threads are comments; Track Changes and protection (review) have their own rules.
    const keys = Object.keys(patch).filter((k) => k !== 'review');
    if (keys.length && !canEdit(keys.every((k) => k === 'comments') ? 'comment' : 'format')) { setMenu(null); return; }
    const undoable = Object.keys(patch).some((k) => UNDO_KEYS.includes(k));
    if (undoable && ed.current) pushHistory(); // the state before (if not already the last undo step)
    const next = { ...setupRef.current, ...patch };
    setupRef.current = next;
    setSetupState(next);
    setMenu(null);
    if (undoable && ed.current) pushHistory(); // …and after: one Undo puts the page setup / design back
    emit();
  };

  const downloadDocx = () => {
    try {
      const base = name.replace(/\.[^.]+$/, '') || 'Document';
      saveBlob(htmlToDocx(joinDoc(setupRef.current, ed.current.innerHTML), { title: docTitle }), `${base}.docx`);
    } catch (e) {
      toast(e?.message || t('Could not create the Word file'), { type: 'error' });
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
  const findTimer = useRef(0);
  const matches = () => {
    const root = ed.current;
    if (!root || !findText) return [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const segs = [];
    let text = '';
    let lastBlock = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const block = n.parentElement.closest('.wd-shape-text') || n.parentElement.closest(BLOCK_SEL);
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
    clearTimeout(findTimer.current);
    if (!find.open) { if (typeof CSS !== 'undefined' && CSS.highlights) { CSS.highlights.delete('wd-find'); CSS.highlights.delete('wd-find-current'); } return undefined; }
    const t = setTimeout(() => paintFind(findIdx), 120);
    return () => clearTimeout(t);
  }, [find.open, findText, matchCase, wholeWord, findIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { clearTimeout(findTimer.current); if (typeof CSS !== 'undefined' && CSS.highlights) { CSS.highlights.delete('wd-find'); CSS.highlights.delete('wd-find-current'); } }, []);
  const openFind = (replace) => {
    const sel = document.getSelection();
    const picked = sel?.rangeCount && inEditor(sel.getRangeAt(0).commonAncestorContainer) ? sel.toString() : '';
    if (picked && picked.length < 100 && !picked.includes('\n')) setFindText(picked);
    setFind({ open: true, replace: replace && !blockedEdit() }); // Restrict Editing: find only
    setFindIdx(0);
    setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0);
  };
  const closeFind = () => { setFind({ open: false, replace: false }); ed.current?.focus({ preventScroll: true }); restoreSel(); };
  const stepFind = (d) => { if (findCount) setFindIdx((i) => (((i + d) % findCount) + findCount) % findCount); };
  /**
   * Matches that may be replaced: not in a locked field (table of contents, citation, merge field, index entry —
   * anything contenteditable="false"), and not in text already marked deleted. Restrict Editing blocks replacing.
   */
  // Text in a shape can be replaced (not with Track Changes on: it can't be marked there).
  const lockedAt = (n) => {
    const el = elOf(n);
    const lock = el?.closest('[contenteditable="false"]');
    if (lock?.classList.contains('wd-shape-box') && el.closest('.wd-shape-text') && !setupRef.current.review.track) return false;
    return !!(lock && lock !== ed.current && ed.current?.contains(lock)) || !!el?.closest('del.rev-del');
  };
  const replaceable = (r) => {
    if (lockedAt(r.startContainer) || lockedAt(r.endContainer)) return false;
    const frag = r.cloneContents();
    return !frag.querySelector?.('[contenteditable="false"], del.rev-del');
  };
  const replaceBlocked = () => {
    if (!blockedEdit()) return false;
    toast(t('This document is protected ({mode}). Replace isn’t available.', { mode: t(PROTECT_MODES[setupRef.current.review.protect.mode]) }), { type: 'info' });
    return true;
  };
  /** Replace one match; with Track Changes on, the old text is marked deleted and the new text inserted. */
  const replaceRange = (r, text) => {
    if (!setupRef.current.review.track) {
      r.deleteContents();
      if (text) r.insertNode(document.createTextNode(text));
      return;
    }
    const res = trackDelete(r, author, ed.current);
    if (!text) return;
    const at = document.createRange();
    if (res?.last?.isConnected) at.setStartAfter(res.last); else at.setStart(r.startContainer, r.startOffset);
    at.collapse(true);
    const ins = revEl(document, 'ins', author);
    ins.textContent = text;
    at.insertNode(ins);
  };
  const replaceOne = () => {
    if (replaceBlocked()) return;
    const list = matches();
    if (!list.length) return;
    const i = ((findIdx % list.length) + list.length) % list.length;
    const r = list[i];
    if (!replaceable(r)) { toast(t('This match is in a field or in deleted text and can’t be replaced. Moving to the next one.'), { type: 'info' }); setFindIdx(i + 1); return; }
    pushHistory();
    replaceRange(r, replacementFor(r.toString(), replText, matchCase));
    ed.current.normalize();
    changed();
    paintFind(setupRef.current.review.track ? i + 1 : i); // tracked: the old text is still there (marked deleted)
    if (document.activeElement === document.body) findInput.current?.focus();
  };
  const replaceAll = () => {
    if (replaceBlocked()) return;
    const list = matches();
    if (!list.length) { toast(t('No matches to replace'), { type: 'info' }); return; }
    const ok = list.filter(replaceable);
    const skipped = list.length - ok.length;
    if (!ok.length) { toast(t('{n, plural, one {The match can’t be replaced (it’s in a field or in deleted text)} other {None of the # matches can be replaced (they’re in fields or in deleted text)}}', { n: list.length }), { type: 'info' }); return; }
    pushHistory();
    [...ok].reverse().forEach((r) => replaceRange(r, replacementFor(r.toString(), replText, matchCase)));
    ed.current.normalize();
    changed();
    paintFind(0, false);
    findInput.current?.focus();
    toast(`${setupRef.current.review.track ? t('{n, plural, one {Replaced # occurrence (tracked)} other {Replaced # occurrences (tracked)}}', { n: ok.length }) : t('{n, plural, one {Replaced # occurrence} other {Replaced # occurrences}}', { n: ok.length })}${skipped ? ` · ${t('{n, plural, one {# in fields or deleted text left as it is} other {# in fields or deleted text left as they are}}', { n: skipped })}` : ''}${list.length >= 5000 ? ` · ${t('there may be more: press Replace All again')}` : ''}`, { type: 'success' });
  };

  /* ----- Events in the page ----- */
  const onInput = (e) => {
    if (composing.current) return; // put right (and reported) when the composition ends
    // Enter, a paste or a drop copied a paragraph with what identifies it: put right before it's sent to co-editors.
    const it = e?.nativeEvent?.inputType || '';
    if (ed.current && (it === 'insertParagraph' || it.startsWith('insertFrom'))) {
      fixDupIds(ed.current, knownIds.current);
      if (it === 'insertParagraph') fixSplit(elOf(document.getSelection()?.anchorNode)?.closest('p,h1,h2,h3,h4,h5,h6,li'));
    }
    saveRange();
    if (ed.current && !ed.current.firstChild) ed.current.innerHTML = '<p><br></p>';
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(pushHistory, 600);
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => { const off = saveOffsets(); if (syncRefs()) { restoreOffsets(off); emit(); } }, 400);
    // Report typing in batches (serialising a long document on every key is slow); Save flushes the rest.
    clearTimeout(emitTimer.current);
    emitTimer.current = setTimeout(emit, 250);
    setPending(true);
    refresh();
    // Find open: the matches are found again once typing pauses (not on every key: that scans the whole document).
    clearTimeout(findTimer.current);
    if (find.open) findTimer.current = setTimeout(() => paintFind(findIdx, false), 300);
  };

  const onKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (shapeEditRef.current && shapeTextOf(e.target)?.parentElement === shapeEditRef.current) {
      // Typing in a shape: Esc selects the shape again; Enter starts a new line in it; Tab is a tab in its text.
      const comp = e.nativeEvent?.isComposing;
      if (e.key === 'Escape' && !comp && !painter && !find.open) { e.preventDefault(); e.stopPropagation(); exitShapeText(true); return; }
      if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); if (!mod && !comp) document.execCommand('insertLineBreak'); return; }
      if (e.key === 'Tab' && !mod && !e.altKey) { e.preventDefault(); if (!e.shiftKey) insertText('\t'); return; }
    }
    const shapeSel = selImg?.isConnected && imgSelectedNow() && holdsText(selImg.getAttribute('data-shape')) && objEditable();
    if (shapeSel && !mod && !e.altKey && !e.nativeEvent?.isComposing && (e.key === 'Enter' || e.key === 'F2' || e.key.length === 1)) {
      // A selected shape: Enter or F2 types in it; typing a character starts its text with that character (as in Word).
      e.preventDefault();
      if (enterShapeText(selImg) && e.key.length === 1) document.execCommand('insertText', false, e.key);
      return;
    }
    if (selImg?.isConnected && imgSelectedNow()) {
      // A selected picture: arrows nudge one that floats over the text (Ctrl: a small nudge), Esc lets go of it,
      // Delete or Backspace removes it (a shape with its text; marked deleted with Track Changes on).
      if (e.key.startsWith('Arrow') && !e.altKey && !e.shiftKey && isFree(wrapOf(selImg)) && objEditable()) { e.preventDefault(); nudgeImg(e.key, mod); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey && !e.nativeEvent?.isComposing) { e.preventDefault(); deleteSelectedObj(); return; }
      if (e.key === 'Escape' && !painter && !find.open) {
        e.preventDefault();
        const r = document.createRange(); r.setStartAfter(objOf(selImg)); r.collapse(true);
        const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
        setSelImg(null);
        return;
      }
    }
    if ((e.key === 'Backspace' || (e.key === 'Delete' && !e.shiftKey)) && !e.altKey && !e.nativeEvent?.isComposing && !shapeEditRef.current && !status?.readOnly
      && allowEdit(setupRef.current.review, 'text')) {
      // Joining two paragraphs with a shape or floating picture at the join: the browser would delete the object as
      // the character next to the caret (or refuse to join). They are joined here, keeping every object (as Word does).
      const sel = document.getSelection();
      const j = sel?.rangeCount ? joinAtFloats(ed.current, sel.getRangeAt(0), e.key === 'Backspace') : null;
      if (j) {
        e.preventDefault();
        pushHistory();
        const caret = joinBlocks(j.first, j.second);
        sel.removeAllRanges(); sel.addRange(caret);
        rangeRef.current = caret.cloneRange();
        setSelImg(null);
        changed();
        return;
      }
      // Next to a floating object in the line: the key deletes the character beyond it, not the object.
      const past = sel?.rangeCount ? pastFloats(ed.current, sel.getRangeAt(0), e.key === 'Backspace') : null;
      if (past) { sel.removeAllRanges(); sel.addRange(past); }
    }
    if (e.key === 'Escape') {
      if (painter) { e.preventDefault(); e.stopPropagation(); setPainter(null); return; }
      if (find.open) { e.preventDefault(); e.stopPropagation(); closeFind(); return; }
    }
    if (e.key === 'Escape' && !e.nativeEvent?.isComposing) {
      // The first Esc is the editor's (Esc, Tab moves focus out of the page), so it's marked as used. A second Esc
      // in a row isn't: it reaches the preview, which closes the document as Escape does for other files.
      if (escTab.current) { escTab.current = false; return; }
      escTab.current = true; e.preventDefault(); return;
    }
    if (e.key === 'Tab' && escTab.current) { escTab.current = false; return; } // Esc, Tab: move focus out of the page
    if (e.key !== 'Shift') escTab.current = false;
    if (e.key === 'Tab' && !mod && !e.altKey) {
      const el = elOf(document.getSelection()?.anchorNode);
      const cell = el?.closest('td,th');
      e.preventDefault();
      if (cell) {
        const cells = [...cell.closest('table').querySelectorAll('td,th')];
        let next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
        if (!next && !e.shiftKey) { tableOp('rowEnd'); return; } // last cell: a new row, the caret in its first cell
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
    if (e.altKey && !mod && e.key === '=') { e.preventDefault(); setDlg({ kind: 'equation' }); return; } // Insert New Equation
    // References: Alt+Ctrl+F footnote, Alt+Ctrl+D endnote, Alt+Shift+X mark index entry, Alt+Shift+I mark citation (as in Word).
    if (e.altKey && mod && (k === 'f' || k === 'd')) { e.preventDefault(); insertNote(k === 'f' ? 'fn' : 'en'); return; }
    if (e.altKey && e.shiftKey && !mod && (k === 'x' || k === 'i')) { e.preventDefault(); saveRange(); setDlg({ kind: k === 'x' ? 'xe' : 'ta', text: selectedText() }); return; }
    if (e.key === 'F7') { e.preventDefault(); if (e.shiftKey) openThesaurus(); else startProofing(); return; } // Review → Spelling & Grammar / Thesaurus
    if (mod && e.altKey && e.key === ' ') { e.preventDefault(); readAloud(); return; }
    // View: Ctrl+Alt+P Print Layout, Ctrl+Alt+O Outline, Ctrl+Alt+N Draft; Alt+Shift+arrows promote, demote and move
    // paragraphs, Alt+Shift+Plus/Minus expand and collapse (Outline), as in Word.
    if (mod && e.altKey && !e.shiftKey && ['p', 'o', 'n'].includes(k)) { e.preventDefault(); setMode({ p: 'print', o: 'outline', n: 'draft' }[k]); return; }
    if (e.altKey && e.shiftKey && !mod) {
      const act = { ArrowLeft: () => outlineLevel(-1), ArrowRight: () => outlineLevel(1), ArrowUp: () => outlineMove(-1), ArrowDown: () => outlineMove(1),
        '+': () => outlineFold(true), '=': () => outlineFold(true), '_': () => outlineFold(false), '-': () => outlineFold(false) }[e.key];
      if (act && !blockedEdit()) { e.preventDefault(); act(); return; }
    }
    if (!mod) return;
    if (blockedEdit() && !['c', 'a', 'f', 'p', 'z', 'y'].includes(k)) { e.preventDefault(); return; } // Restrict Editing
    if (k === 'e' && e.shiftKey) { e.preventDefault(); toggleTrack(); return; } // Ctrl+Shift+E: Track Changes
    const shortcuts = {
      z: () => (e.shiftKey ? redo() : undo()), y: redo,
      b: () => exec('bold'), i: () => exec('italic'), u: () => exec('underline'),
      e: () => exec('justifyCenter'), l: () => (e.shiftKey ? listCmd(false) : exec('justifyLeft')), r: () => exec('justifyRight'), j: () => exec('justifyFull'),
      ']': () => stepFont(1), '[': () => stepFont(-1), '>': () => growFont(1), '<': () => growFont(-1), '.': () => e.shiftKey && growFont(1), ',': () => e.shiftKey && growFont(-1),
      '=': () => exec('subscript'), '+': () => exec('superscript'),
      k: openLink, f: () => openFind(false), h: () => openFind(true),
      enter: () => insertBlock('<div class="page-break" contenteditable="false"></div>'),
      p: () => printDoc(joinDoc(setupRef.current, ed.current.innerHTML), name, { markup: markup.insdel ? markup.view : 'none', comments: markup.comments }),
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
  const pasting = useRef(false); // a paste waiting for web pictures (a second Ctrl+V waits for it)
  const escTab = useRef(false);
  const onPaste = async (e) => {
    const dt = e.clipboardData;
    if (!dt) return;
    if (blockedEdit()) { e.preventDefault(); return; }
    if (shapeEditRef.current && inShapeText()) { // in a shape: its text only
      e.preventDefault();
      if (setupRef.current.review.track) { shapeTrackRefused(); return; }
      shapePlain(dt.getData('text/plain'));
      return;
    }
    const tracking = setupRef.current.review.track;
    const files = [...dt.files].filter((f) => f.type.startsWith('image/'));
    const file = files[0];
    let html = dt.getData('text/html');
    const text = dt.getData('text/plain');
    e.preventDefault();
    // Track Changes: formatting, tables and pictures are pasted too, all marked as the paster's insertion
    // (insertHtmlInline → insertFragment); plain text goes in as tracked text.
    if (tracking && (!html || plainPaste.current) && !(file && !html)) { plainPaste.current = false; if (text) replaceSelection(text); return; }
    if (file && !html) { await insertPicture(file); return; }
    // Word and Outlook put pictures in the HTML as files on the copier's computer (file:///…), which can't be read
    // here; the clipboard often carries the pictures themselves too: use those, in order. Any left over are said.
    const local = html.match(/<img\b[^>]*\ssrc\s*=\s*["']?file:[^>]*>/gi) || [];
    if (local.length) {
      const srcs = [];
      for (const f of files) {
        try { srcs.push((await shrinkPicture(f)).src); } catch { /* unreadable: counted as lost below */ } // eslint-disable-line no-await-in-loop
      }
      let k = 0;
      html = html.replace(/<img\b[^>]*\ssrc\s*=\s*["']?file:[^>]*>/gi, (m) => { const src = srcs[k++]; return src ? m.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, () => ` src="${src}"`) : ''; });
      const lostPics = local.length - Math.min(local.length, srcs.length);
      if (lostPics) toast(t('{n, plural, one {# picture couldn’t be pasted} other {# pictures couldn’t be pasted}} (they were files on the other computer). Save them, then use Insert → Pictures.', { n: lostPics }), { type: 'warning', duration: 8000 });
    }
    if (html && !plainPaste.current) {
      // Pictures from web pages point at their website: bring them in when that site allows it, else say so.
      // While they download the caret may move: the paste still goes where it was asked for, once.
      if (pasting.current) { toast(t('Still pasting the previous content…'), { type: 'info' }); return; }
      const at = rangeRef.current?.cloneRange?.() || null;
      if (/<img[^>]*\ssrc\s*=\s*["']?https?:/i.test(html)) toast(t('Pasting pictures from the web…'), { type: 'info', duration: 3000 });
      pasting.current = true;
      let web;
      try { web = await inlineWebPictures(html); } finally { pasting.current = false; }
      html = await shrinkHtmlPictures(web.html);
      if (at && ed.current?.contains(at.startContainer)) { rangeRef.current = at; }
      // Links within this document come off the clipboard as whole addresses: make them "#id" again.
      html = localLinks(html, window.location, (id) => noteOrphans.current.has(id) || !!ed.current && [...ed.current.querySelectorAll('[id]')].some((n) => n.id === id));
      // Word adds a lot of its own markup; only the formatting the editor understands is kept.
      const clean = sanitizeHtml(clipboardHtml(html));
      if (floatsOnly(clean)) pasteFloats(clean); else insertHtmlInline(clean);
      if (web.failed) toast(t('{n, plural, one {# picture from the web couldn’t be pasted (the website doesn’t allow copying it). Save it to your computer, then use Insert → Pictures.} other {# pictures from the web couldn’t be pasted (the website doesn’t allow copying them). Save them to your computer, then use Insert → Pictures.}}', { n: web.failed }), { type: 'warning', duration: 8000 });
    } else if (tracking) { if (text) replaceSelection(text); } else insertText(text);
    plainPaste.current = false;
  };
  /**
   * A copied shape or floating picture pasted: whole, inside the caret's paragraph (never loose in the page body),
   * where it was in its paragraph (a little off a copy already there), selected, as one undo step. A selected shape
   * is kept: the pasted one goes in after it.
   */
  const pasteFloats = (html) => {
    if (protectedNow()) return;
    afterSelectedObj();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    [...tpl.content.children].forEach((n) => n.setAttribute('data-wd-new', '1'));
    let objs = [];
    insertFragment(tpl.innerHTML, () => {
      objs = [...ed.current.querySelectorAll('[data-wd-new]')];
      objs.forEach((o) => o.removeAttribute('data-wd-new'));
      settlePasted(objs, ed.current);
    });
    if (!objs.length) return;
    const last = objs[objs.length - 1];
    const img = last.tagName === 'IMG' ? last : last.querySelector(':scope > img');
    if (img?.isConnected) {
      ed.current.focus({ preventScroll: true });
      selectImgNode(img);
      setSelImg(img);
    }
  };
  /** Ctrl+C / Ctrl+X (and the ribbon's Copy / Cut) on a selected shape or picture: the object whole, and its text. */
  const copyObj = (e, cut) => {
    plainPaste.current = false;
    if (!selImg?.isConnected || !imgSelectedNow() || !e.clipboardData) return;
    const { html, text } = objectClip(objOf(selImg));
    e.preventDefault();
    e.clipboardData.setData('text/html', html);
    e.clipboardData.setData('text/plain', text);
    if (cut) deleteSelectedObj();
  };
  /** Pasted pictures held in the HTML (data: URLs) downscaled and recompressed like inserted ones. */
  const shrinkHtmlPictures = async (h) => {
    const srcs = [...new Set(h.match(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g) || [])];
    let out = h;
    for (const src of srcs) {
      const small = await shrinkPicture(src).catch(() => ({ src })); // eslint-disable-line no-await-in-loop
      if (small.src !== src) out = out.split(src).join(small.src);
    }
    return out;
  };

  const dragInside = useRef(false); // a drag started in the page (moving its own text): the browser moves it
  const onDrop = async (e) => {
    if (blockedEdit()) { e.preventDefault(); return; }
    const onShape = e.target?.closest?.('.wd-shape-box');
    if (onShape) {
      // Onto a shape: only text, into the shape being typed in.
      e.preventDefault();
      e.stopPropagation();
      if (onShape !== shapeEditRef.current || setupRef.current.review.track) return;
      const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (pos && onShape.contains(pos.startContainer)) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(pos); }
      shapePlain(e.dataTransfer?.getData('text/plain') || '');
      return;
    }
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (!file) {
      // Content dragged in from another page or app goes in as a paste does: its pictures brought in (or said to be
      // lost), Word and web markup cleaned up, links within this document made local again (see onPaste).
      const dt = e.dataTransfer;
      if (dragInside.current || !dt || ![...(dt.types || [])].includes('text/html')) return;
      e.preventDefault();
      e.stopPropagation();
      const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (pos && inEditor(pos.startContainer)) {
        rangeRef.current = pos;
        const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(pos.cloneRange());
      }
      await onPaste({ clipboardData: dt, preventDefault: () => {} });
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (pos) { rangeRef.current = pos; }
    await insertPicture(file);
  };

  const onMouseUp = (e) => {
    saveRange();
    const box = e.target.closest?.('.wd-shape-box');
    if (box && box === shapeEditRef.current && e.target.closest('.wd-shape-text')) { /* the text being typed in */ } else if (e.target.tagName === 'IMG' || (box && inEditor(box))) {
      const img = e.target.tagName === 'IMG' ? e.target : box.querySelector(':scope > img');
      if (img) { selectImgNode(img); setSelImg(img); }
    } else if (selImg) setSelImg(null);
    if (painter) {
      const sel = document.getSelection();
      if (sel?.rangeCount && !sel.getRangeAt(0).collapsed) {
        applyInline(painter.styles);
        setPainter(null);
      }
    }
  };

  // Ctrl+click follows a link, as in Word: to a heading or bookmark in the document, or opens a web page.
  const onClickPage = (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    e.preventDefault(); // links in tables of contents etc. aren't editable text, so a plain click would follow them
    if (!(e.ctrlKey || e.metaKey)) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#')) goToTarget(href.slice(1)); else window.open(href, '_blank', 'noopener,noreferrer');
  };

  const onKeyUp = (e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) { saveRange(); refresh(); } };

  /* ----- View tab ----- */
  /** Keeps the Navigation pane, Outline view and Split pane in step with the document (runs after each change). */
  const mirrorDirty = useRef(true); // View → Split: the document changed since the lower pane was copied
  const syncView = (pages) => {
    const el = ed.current;
    const v = vwRef.current;
    if (!el) return;
    if (v.mode === 'outline') setOlCss(outlineCssOf());
    if (v.split && mirrorDirty.current) { mirrorDirty.current = false; setMirror(el.innerHTML); } // only after a change
    if (!v.nav) return;
    const hs = [...el.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => entryText(h));
    navEls.current = hs;
    const r = rangeRef.current;
    const at = r && inEditor(r.startContainer) ? r.startContainer : null;
    // The heading the caret is under: the last one that starts before it (or contains it).
    let cur = -1;
    if (at) hs.forEach((h, i) => { if (h.contains(at) || (h.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING)) cur = i; });
    // Pages: a few lines of each page, for the Pages thumbnails.
    const n = pages || 1;
    const page = pageRef.current;
    const z = zoomRef.current;
    const ph = pageInches(setupRef.current).h * pxPerIn;
    const top0 = page.getBoundingClientRect().top;
    const list = Array.from({ length: n }, (_, i) => ({ n: i + 1, lines: [] }));
    for (const b of el.querySelectorAll(BLOCK_SEL)) {
      if (b.querySelector(BLOCK_SEL)) continue;
      const t = b.textContent.replace(/\u200B/g, '').trim();
      if (!t) continue;
      const p = Math.min(n - 1, Math.max(0, Math.floor((b.getBoundingClientRect().top - top0) / z / ph)));
      if (list[p].lines.length < 9) list[p].lines.push({ t: t.slice(0, 48), h: /^H[1-6]$/.test(b.tagName) });
    }
    setNav({ headings: hs.map((h) => ({ level: Number(h.tagName[1]), text: entryText(h).slice(0, 120) })), current: cur, pages: list });
  };
  // Split: the lower pane is copied again only when the document changed (not after every click or pause: long
  // documents with pictures were copied whole each time).
  useEffect(() => {
    if (!vw.split || !ed.current || typeof MutationObserver === 'undefined') { mirrorDirty.current = true; return undefined; }
    mirrorDirty.current = true;
    const mo = new MutationObserver(() => { mirrorDirty.current = true; });
    mo.observe(ed.current, { childList: true, subtree: true, characterData: true, attributes: true });
    return () => mo.disconnect();
  }, [vw.split]);
  useEffect(() => { syncView(counts.pages); }, [vw.nav, vw.split, vw.mode, outline]); // eslint-disable-line react-hooks/exhaustive-deps

  const caretTo = (t) => {
    if (!t?.isConnected) return;
    ed.current.focus({ preventScroll: true });
    const r = document.createRange(); r.setStart(t, 0); r.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    t.scrollIntoView({ block: 'start' });
    refresh();
  };
  const navSearch = (q) => {
    const blocks = [...ed.current.querySelectorAll(BLOCK_SEL)].filter((b) => !b.querySelector(BLOCK_SEL));
    navBlocks.current = blocks;
    return searchResults(blocks.map((b) => b.textContent), q, { matchCase, wholeWord });
  };
  const navGoResult = (res) => {
    const b = navBlocks.current[res.block];
    if (!b?.isConnected) return;
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    let pos = 0; let a = null; let z = null;
    for (let t = w.nextNode(); t && !z; t = w.nextNode()) {
      const len = t.nodeValue.length;
      if (!a && res.start < pos + len) a = [t, res.start - pos];
      if (a && res.end <= pos + len) z = [t, res.end - pos];
      pos += len;
    }
    if (!a || !z) return;
    ed.current.focus({ preventScroll: true });
    const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1]);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r); rangeRef.current = r.cloneRange();
    a[0].parentElement.scrollIntoView({ block: 'center' });
    refresh();
  };
  const goPage = (n) => {
    const c = canvasRef.current; const page = pageRef.current;
    if (!c || !page) return;
    const top = page.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop;
    c.scrollTo({ top: Math.max(0, top + (n - 1) * pageInches(setupRef.current).h * pxPerIn * zoomRef.current - 12) });
  };

  const setMode = (mode) => {
    setVw({ mode });
    if (mode === 'outline') setTab('outline');
    else setTab((t) => (t === 'outline' ? 'view' : t));
    requestAnimationFrame(() => {
      ed.current?.focus({ preventScroll: true });
      const r = restoreSel();
      if (r) elOf(r.startContainer)?.scrollIntoView({ block: 'nearest' });
    });
  };
  const openReadMode = () => {
    setMenu(null);
    if (reading) stopReading();
    setReadMode({ html: sanitizeHtml(ed.current.innerHTML) });
  };
  const setRead = (v) => { setReadSet(v); try { localStorage.setItem('wd-read', JSON.stringify(v)); } catch { /* storage unavailable */ } };
  const setImmersive = (v) => {
    setImmersiveState(v);
    immersiveRef.current = v;
    if (v) { try { localStorage.setItem('wd-immersive', JSON.stringify(v)); } catch { /* storage unavailable */ } }
    if (!v?.lineFocus) setBand(null); else requestAnimationFrame(() => placeBand());
  };
  const openImmersive = () => {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('wd-immersive') || 'null'); } catch { /* none */ }
    setImmersive(validImmersive(saved));
    setTab('immersive');
  };
  const closeImmersive = () => { setImmersive(null); setTab('view'); };
  /** Line Focus: light the line(s) at the caret and shade the rest. */
  const placeBand = () => {
    const im = immersiveRef.current;
    const stage = stageRef.current;
    const r = rangeRef.current;
    if (!im?.lineFocus || !stage || !ed.current) { setBand(null); return; }
    const el = r && inEditor(r.startContainer) ? elOf(r.startContainer) : ed.current.firstElementChild;
    if (!el) return;
    const rects = r && inEditor(r.startContainer) ? r.getClientRects() : [];
    const rect = rects.length ? rects[rects.length - 1] : null;
    const cs = getComputedStyle(el);
    const lh = (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 20) * zoomRef.current;
    const box = stage.getBoundingClientRect();
    const mid = (rect && rect.height ? rect.top + rect.height / 2 : el.getBoundingClientRect().top + lh / 2) - box.top;
    const h = lh * im.lineFocus;
    setBand({ top: Math.round(mid - h / 2), h: Math.round(h) });
  };

  /* Outline view: indents, bullets and hidden levels come from a generated style sheet, so the document is untouched. */
  const outlineCssOf = () => {
    const kids = [...ed.current.children];
    const collapsed = new Set(kids.map((k, i) => (olCollapsed.current.has(k) ? i : -1)).filter((i) => i >= 0));
    const rows = outlineRows(kids.map((k) => levelOfTag(k.tagName)), { showLevel: outlineRef.current.showLevel, collapsed });
    return rows.map((row, i) => {
      const sel = `.mode-outline .wd-editable > :nth-child(${i + 1})`;
      if (row.hidden) return `${sel}{display:none!important}`;
      const mark = row.level ? (row.hasKids ? '⊕' : '⊖') : '•';
      const fold = collapsed.has(i) ? 'text-decoration:underline dotted #8a8f98;' : '';
      const bullet = /^(UL|OL|TABLE|HR)$/.test(kids[i].tagName) || kids[i].classList.contains('page-break') ? '' : `${sel}::before{content:'${mark}'}`;
      return `${sel}{margin-left:${row.depth * 0.3}in!important;${fold}}${bullet}`;
    }).join('\n');
  };
  const outlineSel = () => {
    const r = restoreSel();
    if (!r) return [];
    const kids = [...ed.current.children];
    const hit = kids.filter((k) => r.intersectsNode(k));
    if (hit.length) return hit;
    const at = elOf(r.startContainer);
    const b = kids.find((k) => k.contains(at));
    return b ? [b] : [];
  };
  /** Outlining → Promote / Demote / outline level, on the selected paragraphs (lists and tables keep their kind). */
  const outlineLevel = (how) => {
    if (!canEdit('format')) return;
    const blocks = outlineSel().filter((b) => /^(P|H[1-6])$/.test(b.tagName));
    if (!blocks.length) return;
    const off = saveOffsets();
    pushHistory();
    const kids = [...ed.current.children];
    blocks.forEach((b) => {
      const lv = levelOfTag(b.tagName);
      let prev = 0;
      for (let i = kids.indexOf(b) - 1; i >= 0 && !prev; i -= 1) prev = levelOfTag(kids[i].tagName);
      const to = typeof how === 'object' ? how.level : shiftLevel(lv, how, prev);
      if (to === lv) return;
      const collapsed = olCollapsed.current.has(b);
      const n = retagEl(b, tagOfLevel(to)); // keeps its id, block id and other attributes
      STYLES.forEach((x) => x.cls && n.classList.remove(x.cls));
      if (!n.getAttribute('class')) n.removeAttribute('class');
      if (!n.firstChild) n.innerHTML = '<br>';
      if (collapsed) olCollapsed.current.add(n);
    });
    restoreOffsets(off);
    changed();
  };
  /** Outlining → Move Up / Move Down (a collapsed heading moves with what is folded under it). */
  const outlineMove = (dir) => {
    if (!canEdit('format') || trackRefused('move')) return;
    let blocks = outlineSel();
    if (!blocks.length) return;
    const kids = [...ed.current.children];
    const last = blocks[blocks.length - 1];
    if (blocks.length === 1 && olCollapsed.current.has(last)) {
      const lv = levelOfTag(last.tagName);
      for (let i = kids.indexOf(last) + 1; i < kids.length; i += 1) { const l = levelOfTag(kids[i].tagName); if (l && l <= lv) break; blocks = [...blocks, kids[i]]; }
    }
    const hiddenNow = (n) => n && getComputedStyle(n).display === 'none';
    const edge = dir < 0 ? blocks[0] : blocks[blocks.length - 1];
    let other = dir < 0 ? edge.previousElementSibling : edge.nextElementSibling;
    while (other && hiddenNow(other)) other = dir < 0 ? other.previousElementSibling : other.nextElementSibling;
    if (!other) return;
    const off = saveOffsets();
    pushHistory();
    // The selected paragraphs move past `span` others; the caret's path moves with them.
    const shift = kids.indexOf(other) - kids.indexOf(edge);
    if (dir < 0) other.before(...blocks); else other.after(...blocks);
    if (off?.path?.[0]?.length && off.path[2]?.length) { off.path[0][0] += shift; off.path[2][0] += shift; }
    restoreOffsets(off);
    changed();
  };
  const outlineFold = (open) => {
    const r = restoreSel();
    const kids = [...ed.current.children];
    let b = r ? kids.find((k) => k === r.startContainer || k.contains(r.startContainer)) : null;
    while (b && !levelOfTag(b.tagName)) b = b.previousElementSibling;
    if (!b) return;
    if (open) olCollapsed.current.delete(b); else olCollapsed.current.add(b);
    setOutline((o) => ({ ...o, ver: o.ver + 1 }));
  };
  const applyZoom = (kind) => {
    setDlg(null);
    const c = canvasRef.current;
    const p = pageInches(setupRef.current);
    const m = marginsOf(setupRef.current);
    const box = { w: (c?.clientWidth || 900) - 48, h: (c?.clientHeight || 700) - 48 };
    const z = zoomFor(kind, box, { w: p.w * pxPerIn, h: p.h * pxPerIn, textW: (p.w - m[1] - m[3]) * pxPerIn });
    setZoom(z);
    if (kind === 'textWidth') requestAnimationFrame(() => { if (canvasRef.current) canvasRef.current.scrollLeft = Math.max(0, m[3] * pxPerIn * z - 8); });
  };
  /** Split: clicking the lower pane puts the caret at the same place in the document above. */
  const mirrorClick = (e) => {
    const body = e.currentTarget;
    let node = null; let off = 0;
    if (document.caretPositionFromPoint) { const q = document.caretPositionFromPoint(e.clientX, e.clientY); node = q?.offsetNode; off = q?.offset || 0; }
    else if (document.caretRangeFromPoint) { const q = document.caretRangeFromPoint(e.clientX, e.clientY); node = q?.startContainer; off = q?.startOffset || 0; }
    if (!node || !body.contains(node)) return;
    const r = document.createRange(); r.selectNodeContents(body);
    try { r.setEnd(node, off); } catch { return; }
    const [t, o] = pointAt(r.toString().length);
    ed.current.focus({ preventScroll: true });
    const rr = document.createRange(); rr.setStart(t, o); rr.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(rr); rangeRef.current = rr.cloneRange();
    elOf(t)?.scrollIntoView({ block: 'center' });
    refresh();
  };
  const splitDrag = (e) => {
    e.preventDefault();
    const box = stageRef.current.getBoundingClientRect();
    const move = (ev) => setSplitAt(Math.min(0.85, Math.max(0.15, (ev.clientY - box.top) / box.height)));
    const up = () => { offDrag(drags, move, up); };
    onDrag(drags, move, up);
  };
  const rulerMargin = (side, inches) => {
    const m = [...marginsOf(setupRef.current)];
    m[side] = Math.round(inches * 100) / 100;
    setPage({ margins: 'custom', marginsCustom: m });
  };
  const rulerIndent = (kind, inches) => {
    const pt = (v) => `${Math.round(v * 72 * 10) / 10}pt`;
    if (kind === 'first') setBlockStyles({ 'text-indent': inches > 0.01 ? pt(inches) : null, 'padding-left': null });
    else setBlockStyles({ [`margin-${kind}`]: Math.abs(inches) > 0.01 ? pt(inches) : null });
  };

  /* ----- Layout numbers ----- */
  const pin = pageInches(setup);
  const mar = marginsOf(setup);
  const pageStyle = {
    '--wd-pw': `${pin.w * pxPerIn}px`, '--wd-ph': `${pin.h * pxPerIn}px`, '--wd-tw': `${(pin.w - mar[1] - mar[3]) * pxPerIn}px`, zoom,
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

  /** Arrow keys inside a gallery (Styles, style sets): one tab stop, arrows move between its options. */
  const galleryKeys = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const opts = [...e.currentTarget.querySelectorAll('[role="option"]')];
    const at = opts.indexOf(document.activeElement);
    if (at < 0) return;
    let to = null;
    if (step) to = opts[Math.min(opts.length - 1, Math.max(0, at + step))];
    else if (e.key === 'Home') [to] = opts;
    else if (e.key === 'End') to = opts[opts.length - 1];
    if (!to) return;
    e.preventDefault();
    opts.forEach((o) => { o.tabIndex = o === to ? 0 : -1; });
    to.focus();
    to.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  /** Insert Table grid: arrow keys grow / shrink the table size, Enter inserts it. */
  const tableGridKeys = (e) => {
    const d = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
    if (!d) return;
    e.preventDefault();
    const [r0, c0] = tableHover[0] ? tableHover : [1, 1];
    const r = Math.min(8, Math.max(1, r0 + d[0])); const c = Math.min(10, Math.max(1, c0 + d[1]));
    setTableHover([r, c]);
    e.currentTarget.querySelector(`[data-rc="${r - 1},${c - 1}"]`)?.focus();
  };
  const curStyle = STYLES.find((s) => s.key === fmt.style);
  const tableColCm = fmt.cellW || 0;
  const fontName = fmt.font || DEFAULT_FONT;
  // When a font isn't installed the browser shows a substitute: say which one (e.g. "Aptos (shown as Calibri)").
  const fontShown = fontAvailable(fontName) ? fontName : t('{font} (shown as {other})', { font: fontName, other: ['Calibri', 'Segoe UI', 'Arial', 'Helvetica'].find(fontAvailable) || t('a default font') });
  const alignOf = (a) => (a === 'start' ? 'left' : a === 'end' ? 'right' : a);
  const align = alignOf(fmt.align);
  const P = { menu, setMenu };

  /* ----- Ribbon tabs ----- */
  const home = (
    <>
      <Group label={t('Clipboard')}>
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => clip('html')} aria-label={t('Paste')} data-tip={t('Paste (Ctrl+V)')}><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">{t('Paste')}</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label={t('Paste options')} aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && (
            <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
              <MenuItem icon={ClipboardPaste} label={t('Keep Source Formatting')} onClick={() => { setMenu(null); clip('html'); }} />
              <MenuItem icon={Type} label={t('Keep Text Only')} detail={t('Ctrl+Shift+V')} onClick={() => { setMenu(null); clip('text'); }} />
            </div>
          )}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label={t('Cut')} tip={t('Cut (Ctrl+X)')} onClick={() => clip('cut')} />
          <Btn icon={Copy} label={t('Copy')} tip={t('Copy (Ctrl+C)')} onClick={() => clip('copy')} />
          <Btn icon={Paintbrush} label={t('Format Painter')} tip={t('Format Painter: copy this formatting, then select the text to apply it to')} active={!!painter} onClick={startPainter} />
        </div>
      </Group>
      <Group label={t('Font')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label={t('Font')} value={fontShown} options={FONTS} onPick={(f) => setFont(f.replace(/\s*\([^)]*\)$/, ''))} width={fontShown === fontName ? 150 : 210}
              render={(f) => <span style={{ fontFamily: `'${f}'` }} className={fontAvailable(f) ? '' : 'wd-font-missing'}>{f}{fontAvailable(f) ? '' : ` (${t('not installed')})`}</span>} />
            <Combo id="size" {...P} label={t('Font size')} value={fmt.size || DEFAULT_SIZE_PT} options={SIZES} onPick={setSize} width={62} />
            <Btn icon={AArrowUp} label={t('Increase Font Size')} tip={t('Increase Font Size (Ctrl+Shift+>; Ctrl+] adds 1 pt)')} onClick={() => growFont(1)} />
            <Btn icon={AArrowDown} label={t('Decrease Font Size')} tip={t('Decrease Font Size (Ctrl+Shift+<; Ctrl+[ takes off 1 pt)')} onClick={() => growFont(-1)} />
            <Drop id="case" {...P} icon={CaseSensitive} label={t('Change Case')}>
              <MenuItem label={t('Sentence case.')} onClick={() => { setMenu(null); changeCase('sentence'); }} />
              <MenuItem label={t('lowercase')} onClick={() => { setMenu(null); changeCase('lower'); }} />
              <MenuItem label={t('UPPERCASE')} onClick={() => { setMenu(null); changeCase('upper'); }} />
              <MenuItem label={t('Capitalize Each Word')} onClick={() => { setMenu(null); changeCase('title'); }} />
              <MenuItem label={t('tOGGLE cASE')} onClick={() => { setMenu(null); changeCase('toggle'); }} />
            </Drop>
            <Btn icon={RemoveFormatting} label={t('Clear All Formatting')} onClick={clearFormatting} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label={t('Bold')} tip={t('Bold (Ctrl+B)')} active={fmt.bold} onClick={() => exec('bold')} />
            <Btn icon={Italic} label={t('Italic')} tip={t('Italic (Ctrl+I)')} active={fmt.italic} onClick={() => exec('italic')} />
            <Btn icon={Underline} label={t('Underline')} tip={t('Underline (Ctrl+U)')} active={fmt.underline} onClick={() => exec('underline')} />
            <Btn icon={Strikethrough} label={t('Strikethrough')} active={fmt.strike} onClick={() => exec('strikeThrough')} />
            <Btn icon={Subscript} label={t('Subscript')} tip={t('Subscript (Ctrl+=)')} active={fmt.sub} onClick={() => exec('subscript')} />
            <Btn icon={Superscript} label={t('Superscript')} tip={t('Superscript (Ctrl+Shift++)')} active={fmt.sup} onClick={() => exec('superscript')} />
            <Drop id="fx" {...P} icon={Type} label={t('Text Effects')}>
              <MenuItem label={t('Shadow')} style={{ textShadow: '1px 1px 2px rgba(0,0,0,.45)' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-shadow', clearCls: ['fx-outline', 'fx-glow'] }); }} />
              <MenuItem label={t('Outline')} style={{ WebkitTextStroke: '1px currentColor', color: 'transparent' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-outline', clearCls: ['fx-shadow', 'fx-glow'] }); }} />
              <MenuItem label={t('Glow')} style={{ textShadow: '0 0 6px rgba(21,101,192,.7)' }} onClick={() => { setMenu(null); applyInline({}, { cls: 'fx-glow', clearCls: ['fx-shadow', 'fx-outline'] }); }} />
              <MenuItem label={t('No effect')} onClick={() => { setMenu(null); applyInline({}, { clearCls: ['fx-shadow', 'fx-outline', 'fx-glow'] }); }} />
            </Drop>
            <Drop id="hilite" {...P} icon={Highlighter} label={t('Text Highlight Color')} swatch={hiColor} main={() => exec('hiliteColor', hiColor)}>
              <div className="wd-pal-grid hl">
                {HIGHLIGHTS.map(([c, n]) => <button key={c} type="button" className="wd-color big" style={{ background: `#${c}` }} onMouseDown={keep} onClick={() => { setMenu(null); setHiColor(`#${c}`); exec('hiliteColor', `#${c}`); }} aria-label={t(n)} data-tip={t(n)} />)}
              </div>
              <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => { setMenu(null); exec('hiliteColor', 'transparent'); }}><span className="wd-chip none" /> {t('No Color')}</button>
            </Drop>
            <Drop id="color" {...P} icon={Baseline} label={t('Font Color')} swatch={fontColor} main={() => exec('foreColor', fontColor)}>
              <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); exec('foreColor', c); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Paragraph')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Drop id="bul" {...P} icon={List} label={t('Bullets')} tip={t('Bullets (Ctrl+Shift+L)')} active={fmt.ul} main={() => listCmd(false)}>
              <div className="wd-list-grid">
                {[['disc', '●'], ['circle', '○'], ['square', '■']].map(([k, g]) => <button key={k} type="button" className="wd-list-opt" onMouseDown={keep} onClick={() => { setMenu(null); listCmd(false, k); }} aria-label={{ disc: t('Filled round bullets'), circle: t('Hollow round bullets'), square: t('Filled square bullets') }[k]}><span>{g}</span><i /><span>{g}</span><i /><span>{g}</span><i /></button>)}
              </div>
            </Drop>
            <Drop id="num" {...P} icon={ListOrdered} label={t('Numbering')} active={fmt.ol} main={() => listCmd(true)}>
              <div className="wd-list-grid">
                {[['decimal', ['1.', '2.', '3.']], ['lower-alpha', ['a.', 'b.', 'c.']], ['upper-alpha', ['A.', 'B.', 'C.']], ['lower-roman', ['i.', 'ii.', 'iii.']], ['upper-roman', ['I.', 'II.', 'III.']]].map(([k, gs]) => (
                  <button key={k} type="button" className="wd-list-opt" onMouseDown={keep} onClick={() => { setMenu(null); listCmd(true, k); }} aria-label={{ decimal: t('Numbering 1. 2. 3.'), 'lower-alpha': t('Numbering a. b. c.'), 'upper-alpha': t('Numbering A. B. C.'), 'lower-roman': t('Numbering i. ii. iii.'), 'upper-roman': t('Numbering I. II. III.') }[k]}>{gs.map((g) => <span key={g} className="pair"><span>{g}</span><i /></span>)}</button>
                ))}
              </div>
            </Drop>
            <Drop id="multi" {...P} icon={ListTree} label={t('Multilevel List')}>
              <MenuItem label={t('1.  a.  i.   Numbered outline')} onClick={() => { setMenu(null); listCmd(true, 'decimal'); }} />
              <MenuItem label={t('•  o  ▪   Bulleted outline')} onClick={() => { setMenu(null); listCmd(false, 'disc'); }} />
              <MenuItem icon={IndentIncrease} label={t('Increase list level')} detail={t('Tab')} onClick={() => { setMenu(null); listLevel(1); }} />
              <MenuItem icon={IndentDecrease} label={t('Decrease list level')} detail={t('Shift+Tab')} onClick={() => { setMenu(null); listLevel(-1); }} />
            </Drop>
            <Btn icon={IndentDecrease} label={t('Decrease Indent')} onClick={() => indent(-1)} />
            <Btn icon={IndentIncrease} label={t('Increase Indent')} onClick={() => indent(1)} />
            <Drop id="sort" {...P} icon={ArrowDownAZ} label={t('Sort')}>
              <MenuItem label={t('Sort A to Z')} detail={t('Selected paragraphs or list items')} onClick={() => { setMenu(null); sortParas(false); }} />
              <MenuItem label={t('Sort Z to A')} onClick={() => { setMenu(null); sortParas(true); }} />
            </Drop>
            <Btn icon={Pilcrow} label={t('Show/Hide ¶')} tip={t('Show paragraph marks')} active={marks} onClick={() => setMarks(!marks)} />
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label={t('Align Left')} tip={t('Align Left (Ctrl+L)')} active={align === 'left'} onClick={() => exec('justifyLeft')} />
            <Btn icon={AlignCenter} label={t('Center')} tip={t('Center (Ctrl+E)')} active={align === 'center'} onClick={() => exec('justifyCenter')} />
            <Btn icon={AlignRight} label={t('Align Right')} tip={t('Align Right (Ctrl+R)')} active={align === 'right'} onClick={() => exec('justifyRight')} />
            <Btn icon={AlignJustify} label={t('Justify')} tip={t('Justify (Ctrl+J)')} active={align === 'justify'} onClick={() => exec('justifyFull')} />
            <Drop id="ls" {...P} icon={ChevronsUpDown} label={t('Line and Paragraph Spacing')}>
              {['1.0', '1.15', '1.5', '2.0', '2.5', '3.0'].map((v) => <MenuItem key={v} label={v} active={fmt.lineHeight === String(Number(v))} onClick={() => { setMenu(null); lineSpacing(String(Number(v))); }} />)}
              <div className="wd-sep" />
              <MenuItem label={t('Add Space Before Paragraph')} onClick={() => { setMenu(null); paraSpace('before', true); }} />
              <MenuItem label={t('Remove Space Before Paragraph')} onClick={() => { setMenu(null); paraSpace('before', false); }} />
              <MenuItem label={t('Add Space After Paragraph')} onClick={() => { setMenu(null); paraSpace('after', true); }} />
              <MenuItem label={t('Remove Space After Paragraph')} onClick={() => { setMenu(null); paraSpace('after', false); }} />
            </Drop>
            <Drop id="shade" {...P} icon={PaintBucket} label={t('Shading')} swatch={shade} main={() => setShading(shade)}>
              <Palette none onPick={(c) => { setMenu(null); setShading(c); }} />
            </Drop>
            <Drop id="border" {...P} icon={Square} label={t('Borders')}>
              <MenuItem icon={ArrowDownToLine} label={t('Bottom Border')} onClick={() => { setMenu(null); setBorders('bottom'); }} />
              <MenuItem icon={ArrowUpToLine} label={t('Top Border')} onClick={() => { setMenu(null); setBorders('top'); }} />
              <MenuItem icon={ArrowLeftToLine} label={t('Left Border')} onClick={() => { setMenu(null); setBorders('left'); }} />
              <MenuItem icon={ArrowRightToLine} label={t('Right Border')} onClick={() => { setMenu(null); setBorders('right'); }} />
              <MenuItem icon={Square} label={t('Outside Borders')} onClick={() => { setMenu(null); setBorders('outside'); }} />
              <MenuItem icon={X} label={t('No Border')} onClick={() => { setMenu(null); setBorders('none'); }} />
              <div className="wd-sep" />
              <MenuItem icon={Minus} label={t('Horizontal Line')} onClick={() => { setMenu(null); insertBlock('<hr>'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Styles')} className="wd-styles-group">
        <div className="wd-styles-wrap wd-drop" data-menu="styles">
          <div className="wd-styles" role="listbox" aria-label={t('Styles')} onKeyDown={galleryKeys}>
            {STYLES.map((s, i) => (
              <button key={s.key} type="button" role="option" aria-selected={fmt.style === s.key} tabIndex={(STYLES.some((x) => x.key === fmt.style) ? fmt.style === s.key : i === 0) ? 0 : -1} className={`wd-style ${fmt.style === s.key ? 'on' : ''}`} onMouseDown={keep} onClick={() => setStyle(s.key)} data-tip={t(s.label)}>
                <span className={`wd-style-sample s-${s.key}`}>{s.key === 'normal' || s.key === 'nospacing' ? 'AaBbCcDd' : s.key === 'title' ? 'AaBb' : 'AaBbCc'}</span>
                <span className="wd-style-name">{t(s.label)}</span>
              </button>
            ))}
          </div>
          <button type="button" className="wd-styles-more" onMouseDown={keep} onClick={() => setMenu(menu === 'styles' ? null : 'styles')} aria-label={t('All styles')} aria-expanded={menu === 'styles'} data-tip={t('All styles')}><ChevronDown size={14} /></button>
          {menu === 'styles' && (
            <div className="wd-pop wd-styles-pop" role="menu" onKeyDown={menuKeys}>
              {STYLES.map((s) => (
                <button key={s.key} type="button" role="menuitem" className={`wd-menu-item ${fmt.style === s.key ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setStyle(s.key); }}>
                  <span className={`wd-style-sample s-${s.key}`}>{t(s.label)}</span>
                </button>
              ))}
              <div className="wd-sep" />
              <MenuItem icon={RemoveFormatting} label={t('Clear Formatting')} onClick={() => { setMenu(null); clearFormatting(); }} />
            </div>
          )}
        </div>
      </Group>
      <Group label={t('Editing')}>
        <div className="wd-col wide">
          <Btn icon={Search} label={t('Find')} tip={t('Find (Ctrl+F)')} showLabel onClick={() => openFind(false)} />
          <Btn icon={Replace} label={t('Replace')} tip={t('Replace (Ctrl+H)')} showLabel onClick={() => openFind(true)} />
          <Drop id="select" {...P} icon={MousePointer2} label={t('Select')} showLabel>
            <MenuItem label={t('Select All')} detail={t('Ctrl+A')} onClick={() => { setMenu(null); restoreSel(); document.execCommand('selectAll'); saveRange(); }} />
            <MenuItem label={t('Select Paragraph')} onClick={() => {
              setMenu(null);
              const b = selectedBlocks()[0];
              if (b) { const r = document.createRange(); r.selectNodeContents(b); const s = document.getSelection(); s.removeAllRanges(); s.addRange(r); rangeRef.current = r.cloneRange(); }
            }} />
          </Drop>
        </div>
      </Group>
    </>
  );

  /** The box for typing a new comment (under Insert → Comment and Review → New Comment). */
  const commentForm = (id = 'comment') => menu === id && (
        <form className="wd-pop wd-form" onSubmit={(e) => { e.preventDefault(); addComment(); }}>
          <label>{t('Comment')}<textarea className="input" rows={3} value={commentDraft} autoFocus placeholder={t('Add a comment…')} onChange={(e) => setCommentDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addComment(); } }} /></label>
          <div className="wd-form-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMenu(null)}>{t('Cancel')}</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!commentDraft.trim()}>{t('Post')}</button>
          </div>
        </form>
  );
  /** The Insert Link box (Insert → Link, Ctrl+K, and the phone toolbar). */
  const linkForm = (id = 'link') => menu === id && (
              <form className="wd-pop wd-form" onSubmit={(e) => { e.preventDefault(); applyLink(); }}>
                <label>{t('Text to display')}<input className="input" value={link.text} onChange={(e) => setLink({ ...link, text: e.target.value })} /></label>
                <label>{t('Address')}<input className="input" value={link.url} placeholder="https://example.com" autoFocus onChange={(e) => setLink({ ...link, url: e.target.value })} /></label>
                <div className="wd-form-actions">
                  {fmt.link && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setMenu(null); exec('unlink'); }}><Unlink size={14} /> {t('Remove Link')}</button>}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMenu(null)}>{t('Cancel')}</button>
                  <button type="submit" className="btn btn-primary btn-sm">{t('OK')}</button>
                </div>
              </form>
  );
  const insert = (
    <>
      <Group label={t('Pages')}>
        <div className="wd-col wide">
          <Drop id="cover" {...P} icon={FileText} label={t('Cover Page')} showLabel>
            <div className="wd-pal-title">{t('Built-in')}</div>
            <div className="wd-cover-grid">
              {COVERS.map((c) => (
                <button key={c.id} type="button" className="wd-cover-opt" onMouseDown={keep} onClick={() => insertCover(c.id)} aria-label={t('{name} cover page', { name: t(c.label) })} data-tip={t(c.detail)}>
                  <span className={`wd-cover-thumb ${c.id}`}><i /><b /><em /></span>
                  <span>{t(c.label)}</span>
                </button>
              ))}
            </div>
            <div className="wd-sep" />
            <MenuItem icon={Trash2} label={t('Remove Current Cover Page')} onClick={removeCover} />
          </Drop>
          <Btn icon={FilePlus} label={t('Blank Page')} showLabel onClick={blankPage} />
          <Btn icon={SeparatorHorizontal} label={t('Page Break')} tip={t('Page Break (Ctrl+Enter)')} showLabel onClick={() => insertBlock(PB)} />
        </div>
      </Group>
      <Group label={t('Tables')}>
        <Drop id="table" {...P} big icon={Table} label={t('Table')}>
          <div className="wd-table-pick" onMouseLeave={() => setTableHover([0, 0])}>
            <div className="wd-pal-title">{tableHover[0] ? t('{cols}x{rows} Table', { cols: tableHover[1], rows: tableHover[0] }) : t('Insert Table')}</div>
            <div className="wd-tgrid" role="group" aria-label={t('Table size: use the arrow keys, then Enter')} onKeyDown={tableGridKeys}>
              {Array.from({ length: 8 }, (_, r) => Array.from({ length: 10 }, (__, c) => (
                <button key={`${r}-${c}`} type="button" data-rc={`${r},${c}`} tabIndex={(tableHover[0] ? r === tableHover[0] - 1 && c === tableHover[1] - 1 : r === 0 && c === 0) ? 0 : -1} className={`wd-tcell ${r < tableHover[0] && c < tableHover[1] ? 'on' : ''}`} onMouseDown={keep}
                  onMouseEnter={() => setTableHover([r + 1, c + 1])} onFocus={() => setTableHover([r + 1, c + 1])} onClick={() => insertTable(r + 1, c + 1)} aria-label={t('{cols} by {rows} table', { cols: c + 1, rows: r + 1 })} />
              )))}
            </div>
          </div>
          <div className="wd-sep" />
          <MenuItem icon={Table} label={t('Insert Table…')} onClick={() => { setMenu(null); setDlg({ kind: 'table' }); }} />
        </Drop>
      </Group>
      <Group label={t('Illustrations')}>
        <Drop id="pics" {...P} big icon={Images} label={t('Pictures')}>
          <MenuItem icon={ImageIcon} label={t('This Device…')} detail={t('PNG, JPG, GIF, WEBP or BMP')} onClick={() => { setMenu(null); fileInput.current?.click(); }} />
          <MenuItem icon={Camera} label={t('Screenshot…')} detail={t('A screen, window or browser tab')} onClick={captureScreen} />
        </Drop>
        <div className="wd-col wide">
          <Drop id="shapes" {...P} icon={Shapes} label={t('Shapes')} showLabel>
            {[...new Set(SHAPE_LIST.map((s) => s.group))].map((g) => (
              <div key={g}>
                <div className="wd-pal-title">{t(g)}</div>
                <div className="wd-shape-grid">
                  {SHAPE_LIST.filter((s) => s.group === g).map((s) => (
                    <button key={s.id} type="button" className="wd-shape" onMouseDown={keep} aria-label={t(s.label)} data-tip={t(s.label)}
                      onClick={() => insertShape(s)}>
                      <ShapeSvg shape={s} w={26} h={22} preview />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </Drop>
          <Drop id="icons" {...P} icon={Smile} label={t('Icons')} showLabel wide>
            <input className="input wd-icon-search" placeholder={t('Search icons')} value={iconQuery} onChange={(e) => setIconQuery(e.target.value)} aria-label={t('Search icons')} />
            <div className="wd-icon-grid">
              {ICON_NAMES.filter((n) => n.toLowerCase().includes(iconQuery.trim().toLowerCase())).map((n) => (
                <button key={n} type="button" className="wd-shape" onMouseDown={keep} aria-label={n} data-tip={n}
                  onClick={() => insertDrawn(<IconSvg name={n} />, 128, 128, n, 96)}><IconSvg name={n} size={22} color="currentColor" /></button>
              ))}
            </div>
          </Drop>
          <Drop id="models" {...P} icon={Box} label={t('3D Models')} showLabel>
            <div className="wd-pal-title">{t('Stock 3D Models')}</div>
            <div className="wd-model-grid">
              {MODELS.map((m) => (
                <button key={m.id} type="button" className="wd-model" onMouseDown={keep} aria-label={t(m.label)} onClick={() => insertDrawn(m.svg(), 200, 200, `3D model: ${m.label}`, 160)}>
                  {m.svg()}<span>{t(m.label)}</span>
                </button>
              ))}
            </div>
          </Drop>
        </div>
        <div className="wd-col wide shrink">
          <Btn icon={Network} label={t('SmartArt')} tip={t('Insert a SmartArt graphic')} showLabel onClick={() => setDlg({ kind: 'smartart' })} />
          <Btn icon={ChartColumn} label={t('Chart')} tip={t('Insert a chart')} showLabel onClick={() => setDlg({ kind: 'chart' })} />
          <Drop id="shot" {...P} icon={Camera} label={t('Screenshot')} showLabel>
            <MenuItem icon={Camera} label={t('Screen or Window…')} detail={t('Pick what to capture; it goes in as a picture')} onClick={captureScreen} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Media')}>
        <Btn big icon={Video} label={t('Online Videos')} tip={t('Insert a link to an online video')} onClick={() => setDlg({ kind: 'video' })} />
      </Group>
      <Group label={t('Links')}>
        <div className="wd-col wide">
          <div className="wd-drop" data-menu="link">
            <Btn icon={Link} label={t('Link')} tip={t('Insert Link (Ctrl+K)')} showLabel onClick={openLink} />
            {linkForm()}
          </div>
          <Btn icon={Bookmark} label={t('Bookmark')} showLabel onClick={() => { restoreSel(); setDlg({ kind: 'bookmark' }); }} />
          <Btn icon={Link2} label={t('Cross-reference')} showLabel onClick={() => { restoreSel(); setDlg({ kind: 'xref' }); }} />
        </div>
      </Group>
      <Group label={t('Comments')}>
        <div className="wd-drop" data-menu="comment">
          <Btn big icon={MessageSquarePlus} label={t('Comment')} tip={t('New Comment on the selection (or the word at the cursor)')} onClick={openComment} />
          {commentForm()}
        </div>
      </Group>
      <Group label={t('Header & Footer')}>
        <div className="wd-col wide">
          <Drop id="header" {...P} icon={PanelTop} label={t('Header')} showLabel>
            <div className="wd-pal-title">{t('Built-in')}</div>
            <MenuItem label={t('Blank')} detail={t('Type your own header')} onClick={() => openHF('header')} />
            <MenuItem label={t('Document Title')} detail={t('Centered')} onClick={() => setHF('header', '{TITLE}', 'center')} />
            <MenuItem label={t('Title and Date')} detail={t('Left')} onClick={() => setHF('header', '{TITLE}  ·  {DATE}', 'left')} />
            <MenuItem label={t('Page Number')} detail={t('Right')} onClick={() => setHF('header', '{PAGE}', 'right')} />
            <div className="wd-sep" />
            <MenuItem icon={PenLine} label={t('Edit Header')} onClick={() => openHF('header')} />
            <MenuItem icon={Trash2} label={t('Remove Header')} onClick={() => setHF('header', '')} />
          </Drop>
          <Drop id="footer" {...P} icon={PanelBottom} label={t('Footer')} showLabel>
            <div className="wd-pal-title">{t('Built-in')}</div>
            <MenuItem label={t('Blank')} detail={t('Type your own footer')} onClick={() => openHF('footer')} />
            <MenuItem label={t('Page Number')} detail={t('Centered')} onClick={() => setHF('footer', '{PAGE}', 'center')} />
            <MenuItem label={t('Page X of Y')} detail={t('Centered')} onClick={() => setHF('footer', 'Page {PAGE} of {NUMPAGES}', 'center')} />
            <MenuItem label={t('Title and Page Number')} detail={t('Right')} onClick={() => setHF('footer', '{TITLE}  |  Page {PAGE}', 'right')} />
            <div className="wd-sep" />
            <MenuItem icon={PenLine} label={t('Edit Footer')} onClick={() => openHF('footer')} />
            <MenuItem icon={Trash2} label={t('Remove Footer')} onClick={() => setHF('footer', '')} />
          </Drop>
          <Drop id="pgnum" {...P} icon={Hash} label={t('Page Number')} showLabel>
            <MenuItem icon={PanelTop} label={t('Top of Page')} detail={t('Right of the header')} onClick={() => setHF('header', '{PAGE}', 'right')} />
            <MenuItem icon={PanelBottom} label={t('Bottom of Page')} detail={t('Centered in the footer')} onClick={() => setHF('footer', '{PAGE}', 'center')} />
            <MenuItem icon={PanelBottom} label={t('Page X of Y')} detail={t('Centered in the footer')} onClick={() => setHF('footer', 'Page {PAGE} of {NUMPAGES}', 'center')} />
            <div className="wd-sep" />
            <MenuItem icon={Trash2} label={t('Remove Page Numbers')} onClick={removePageNumbers} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Text')}>
        <Drop id="textbox" {...P} big icon={TextSelect} label={t('Text Box')}>
          <div className="wd-pal-title">{t('Built-in')}</div>
          {TEXT_BOXES.map((tb) => <MenuItem key={tb.id} label={t(tb.label)} detail={tb.text.slice(0, 44) + (tb.text.length > 44 ? '…' : '')} onClick={() => insertTextBox(tb)} />)}
        </Drop>
        <div className="wd-col wide shrink">
          <Drop id="qparts" {...P} icon={Blocks} label={t('Quick Parts')} showLabel>
            <div className="wd-pal-title">{t('Document Property')}</div>
            <MenuItem label={t('Title')} detail={docTitle} onClick={() => { setMenu(null); insertText(docTitle); }} />
            <MenuItem label={t('Author')} detail={author} onClick={() => { setMenu(null); insertText(author); }} />
            <MenuItem label={t('Publish Date')} detail={new Date().toLocaleDateString()} onClick={() => { setMenu(null); insertText(new Date().toLocaleDateString()); }} />
            {quickParts.length > 0 && <><div className="wd-pal-title">{t('Quick Part Gallery')}</div>
              {quickParts.map((q) => <MenuItem key={q.name} label={q.name} detail={q.text?.slice(0, 40)} onClick={() => { setMenu(null); insertFragment(sanitizeHtml(q.html)); }} />)}</>}
            <div className="wd-sep" />
            <MenuItem icon={Save} label={t('Save Selection to Quick Part Gallery…')} onClick={() => {
              setMenu(null);
              const html = selectionHtml();
              if (!html) { toast(t('Select the text to save as a Quick Part'), { type: 'info' }); return; }
              setDlg({ kind: 'quickpart', html, text: rangeRef.current.toString().replace(/\s+/g, ' ').trim() });
            }} />
            {quickParts.length > 0 && <MenuItem icon={Trash2} label={t('Clear Quick Part Gallery')} onClick={() => { setMenu(null); saveQuickParts([]); }} />}
          </Drop>
          <Drop id="wordart" {...P} icon={WandSparkles} label={t('WordArt')} showLabel>
            <div className="wd-body wd-wa-grid">
              {WORDART.map((w) => <button key={w.cls} type="button" className="wd-wa" onMouseDown={keep} onClick={() => applyWordArt(w.cls)} aria-label={t(w.label)} data-tip={t(w.label)}><span className={w.cls}>A</span></button>)}
            </div>
          </Drop>
          <Drop id="dropcap" {...P} icon={CaseUpper} label={t('Drop Cap')} showLabel>
            <MenuItem label={t('None')} onClick={() => dropCap(null)} />
            <MenuItem label={t('Dropped')} detail={t('Large first letter, three lines tall')} onClick={() => dropCap('dc-drop')} />
            <MenuItem label={t('In Margin')} detail={t('Large first letter in the left margin')} onClick={() => dropCap('dc-margin')} />
          </Drop>
        </div>
        <div className="wd-col wide shrink">
          <Btn icon={Signature} label={t('Signature Line')} showLabel onClick={() => setDlg({ kind: 'sigline' })} />
          <Drop id="date" {...P} icon={CalendarDays} label={t('Date & Time')} showLabel>
            {[{ dateStyle: 'long' }, { dateStyle: 'medium' }, { dateStyle: 'short' }, { dateStyle: 'full' }, { dateStyle: 'long', timeStyle: 'short' }, { timeStyle: 'short' }].map((o, i) => {
              const s = new Date().toLocaleString(undefined, o);
              return <MenuItem key={i} label={s} onClick={() => { setMenu(null); insertText(s); }} />;
            })}
          </Drop>
          <Drop id="object" {...P} icon={FileInput} label={t('Object')} showLabel>
            <MenuItem icon={FileInput} label={t('Text from File…')} detail={t('Word (.docx), web page or text file')} onClick={() => { setMenu(null); objInput.current?.click(); }} />
            <MenuItem icon={Minus} label={t('Horizontal Line')} onClick={() => { setMenu(null); insertBlock('<hr>'); }} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Symbols')}>
        <div className="wd-col wide">
          <Drop id="eq" {...P} icon={Radical} label={t('Equation')} tip={t('Equation (Alt+=)')} showLabel wide>
            <div className="wd-pal-title">{t('Built-in')}</div>
            {EQUATIONS.map((q) => (
              <button key={q.label} type="button" role="menuitem" className="wd-menu-item wd-eq-item" onMouseDown={keep} onClick={() => { setMenu(null); insertFragment(`${eqHtml(q.src)}&nbsp;`); }}>
                <span className="wd-mi-text"><small>{t(q.label)}</small><span className="wd-eq-sample" dangerouslySetInnerHTML={{ __html: eqToHtml(q.src) }} /></span>
              </button>
            ))}
            <div className="wd-sep" />
            <MenuItem icon={Radical} label={t('Insert New Equation')} detail={t('Alt+=')} onClick={() => { setMenu(null); setDlg({ kind: 'equation' }); }} />
          </Drop>
          <Drop id="sym" {...P} icon={Omega} label={t('Symbol')} showLabel>
            <div className="wd-pal-title">{t('Recently used and common symbols')}</div>
            <div className="wd-sym-grid">{SYMBOLS_ALL.map((s) => <button key={s} type="button" className="wd-sym" onMouseDown={keep} onClick={() => { setMenu(null); insertText(s); }} aria-label={t('Insert {symbol}', { symbol: s })}>{s}</button>)}</div>
          </Drop>
        </div>
      </Group>
      <Group label={t('eSignature')}>
        <Drop id="esign" {...P} big icon={PenLine} label={t('eSignature fields')}>
          <div className="wd-pal-title">{t('Fields for signers to fill in')}</div>
          {ESIGN_FIELDS.map((f) => <MenuItem key={f} label={t(f)} onClick={() => { setMenu(null); insertFragment(`<span class="doc-esign" contenteditable="false">${f}</span>&nbsp;`); }} />)}
        </Drop>
      </Group>
    </>
  );

  const curTheme = themeOf(design);
  const ssThumb = (k) => (
    <span className={`wd-body ss-${k} wd-ss-mini`} style={designVars({ ...design, styleSet: k })} aria-hidden="true">
      <p className="doc-title">{t('Title')}</p><h1>{t('Heading 1')}</h1>
      <p>{t('On the Insert tab, the galleries include items that are designed to coordinate with the overall look of your document.')}</p>
    </span>
  );
  const designTab = (
    <>
      <Group label={t('Themes')}>
        <Drop id="themes" {...P} big icon={PaletteIcon} label={t('Themes')} wide>
          <div className="wd-pal-title">Office</div>
          <div className="wd-theme-grid">
            {THEMES.map((th) => {
              const c = COLOR_SETS[th.colors];
              return (
                <button key={th.id} type="button" className={`wd-theme ${curTheme?.id === th.id ? 'on' : ''}`} onMouseDown={keep} aria-label={t('{name} theme', { name: t(th.label) })} aria-pressed={curTheme?.id === th.id}
                  onClick={() => setDesign({ colors: th.colors, fonts: th.fonts, effects: th.effects })}>
                  <span className="wd-theme-aa" style={{ fontFamily: `'${FONT_SETS[th.fonts].h}'`, color: c.h }}>Aa</span>
                  <span className="wd-theme-bars">{c.swatch.map((x) => <i key={x} style={{ background: x }} />)}</span>
                  <span className="wd-theme-name">{t(th.label)}</span>
                </button>
              );
            })}
          </div>
          <div className="wd-sep" />
          <MenuItem label={t('Reset to Theme from Template')} onClick={() => setDesign({ colors: 'office', fonts: 'office', effects: 'none' })} />
        </Drop>
      </Group>
      <Group label={t('Document Formatting')} className="wd-styles-group">
        <div className="wd-styles-wrap wd-drop" data-menu="stylesets">
          <div className="wd-styles wd-ss-strip" role="listbox" aria-label={t('Style sets')}>
            {Object.entries(STYLE_SETS).map(([k, v]) => (
              <button key={k} type="button" role="option" aria-selected={design.styleSet === k} className={`wd-ss ${design.styleSet === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setDesign({ styleSet: k })} data-tip={t(v.label)} aria-label={t(v.label)}>
                {ssThumb(k)}
              </button>
            ))}
          </div>
          <button type="button" className="wd-styles-more" onMouseDown={keep} onClick={() => setMenu(menu === 'stylesets' ? null : 'stylesets')} aria-label={t('All style sets')} aria-expanded={menu === 'stylesets'} data-tip={t('All style sets')}><ChevronDown size={14} /></button>
          {menu === 'stylesets' && (
            <div className="wd-pop wd-styles-pop" role="menu" onKeyDown={menuKeys}>
              <div className="wd-ss-grid">
                {Object.entries(STYLE_SETS).map(([k, v]) => (
                  <button key={k} type="button" role="menuitem" className={`wd-ss ${design.styleSet === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setDesign({ styleSet: k }); }} aria-label={t(v.label)}>
                    {ssThumb(k)}<span className="wd-ss-name">{t(v.label)}</span>
                  </button>
                ))}
              </div>
              <div className="wd-sep" />
              <MenuItem label={t('Reset to the Default Style Set')} onClick={() => { setMenu(null); setDesign({ styleSet: 'default' }); }} />
            </div>
          )}
        </div>
        <Drop id="colors" {...P} big icon={SwatchBook} label={t('Colors')}>
          <div className="wd-pal-title">Office</div>
          {Object.entries(COLOR_SETS).map(([k, c]) => (
            <button key={k} type="button" role="menuitem" className={`wd-menu-item ${design.colors === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setDesign({ colors: k })}>
              <span className="wd-swatch-row">{c.swatch.map((x) => <i key={x} style={{ background: x }} />)}</span>{t(c.label)}
            </button>
          ))}
        </Drop>
        <Drop id="fonts" {...P} big icon={ALargeSmall} label={t('Fonts')}>
          <div className="wd-pal-title">Office</div>
          {Object.entries(FONT_SETS).map(([k, f]) => (
            <button key={k} type="button" role="menuitem" className={`wd-menu-item wd-font-item ${design.fonts === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setDesign({ fonts: k })}>
              <span className="wd-font-aa" style={{ fontFamily: `'${f.h}'` }}>Aa</span>
              <span className="wd-mi-text"><span>{f.label}</span><small><span style={{ fontFamily: `'${f.h}'` }}>{f.h}</span> · <span style={{ fontFamily: `'${f.b}'` }}>{f.b}</span></small></span>
            </button>
          ))}
        </Drop>
        <div className="wd-col wide">
          <Drop id="pspace" {...P} icon={BetweenHorizontalStart} label={t('Paragraph Spacing')} showLabel>
            <div className="wd-pal-title">{t('Built-In')}</div>
            {Object.entries(SPACING).map(([k, v]) => <MenuItem key={k} label={t(v.label)} detail={t(v.detail)} active={design.spacing === k} onClick={() => { setMenu(null); setDesign({ spacing: k }); }} />)}
          </Drop>
          <Drop id="effects" {...P} icon={Sparkles} label={t('Effects')} showLabel>
            <div className="wd-pal-title">{t('Picture effects')}</div>
            {Object.entries(EFFECTS).map(([k, v]) => (
              <button key={k} type="button" role="menuitem" className={`wd-menu-item ${design.effects === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setDesign({ effects: k }); }}>
                <span className={`wd-fx-sample fx-${k}`} />{t(v.label)}
              </button>
            ))}
          </Drop>
          <Btn icon={CircleCheck} label={t('Set as Default')} tip={t('Use this design for new blank documents')} showLabel onClick={setAsDefault} />
        </div>
      </Group>
      <Group label={t('Page Background')}>
        <Drop id="wm" {...P} big icon={Stamp} label={t('Watermark')}>
          <div className="wd-pal-title">{t('Disclaimers and urgent')}</div>
          <div className="wd-wm-grid">
            {WATERMARKS.flatMap((t) => ['diagonal', 'horizontal'].map((l) => (
              <button key={t + l} type="button" className={`wd-wm-opt ${design.watermark === t && design.wmLayout === l ? 'on' : ''}`} onMouseDown={keep}
                aria-label={`${t} ${l === 'diagonal' ? '1' : '2'}`} data-tip={`${t} ${l === 'diagonal' ? '1' : '2'}`} onClick={() => setDesign({ watermark: t, wmLayout: l })}>
                <span className={l}>{t}</span>
              </button>
            )))}
          </div>
          <div className="wd-sep" />
          <MenuItem icon={Stamp} label={t('Custom Watermark…')} onClick={() => { setMenu(null); setDlg({ kind: 'watermark' }); }} />
          <MenuItem icon={Trash2} label={t('Remove Watermark')} onClick={() => setDesign({ watermark: '' })} />
        </Drop>
        <Drop id="pcolor" {...P} big icon={PaintBucket} label={t('Page Color')} swatch={design.pageColor || undefined}>
          <Palette none noneLabel={t('No Color')} onPick={(c) => setDesign({ pageColor: c || '' })} />
        </Drop>
        <Btn big icon={Frame} label={t('Page Borders')} onClick={() => setDlg({ kind: 'borders' })} active={design.border !== 'none'} />
      </Group>
    </>
  );

  const authors = [...new Set([...revisionsIn(ed.current || document.createElement('div')).map((x) => x.dataset.author || ''), ...comments.map((c) => c.author)])].filter(Boolean);
  const reviewTab = (
    <>
      <Group label={t('Proofing')}>
        <Btn big icon={SpellCheck} label={t('Spelling & Grammar')} tip={t('Spelling & Grammar (F7)')} onClick={startProofing} />
        <div className="wd-col wide">
          <Btn icon={BookOpenText} label={t('Thesaurus')} tip={t('Thesaurus (Shift+F7)')} showLabel onClick={openThesaurus} />
          <Btn icon={Calculator} label={t('Word Count')} showLabel onClick={() => setDlg({ kind: 'wordcount', stats: wordStats() })} />
        </div>
      </Group>
      <Group label={t('Speech')}>
        <Btn big icon={Volume2} label={t('Read Aloud')} tip={t('Read Aloud (Ctrl+Alt+Space)')} active={!!reading} onClick={readAloud} />
      </Group>
      <Group label={t('Accessibility')}>
        <Drop id="a11y" {...P} big icon={AccessibilityIcon} label={t('Check Accessibility')}>
          <MenuItem icon={AccessibilityIcon} label={t('Check Accessibility')} onClick={() => { setMenu(null); runA11y(); }} />
          <MenuItem icon={ImageIcon} label={t('Alt Text')} detail={selImg ? t('Describe the selected picture') : t('Select a picture first')} onClick={() => { setMenu(null); if (selImg) setDlg({ kind: 'alt', el: selImg }); else toast(t('Select a picture to describe'), { type: 'info' }); }} />
          <div className="wd-sep" />
          <MenuItem label={t('Keep Accessibility Checker Running')} active={a11y.running} onClick={() => { setMenu(null); a11yRef.current = !a11y.running; setA11y({ running: !a11y.running, issues: docAccessibility(ed.current) }); }} />
        </Drop>
      </Group>
      <Group label={t('Language')}>
        <Drop id="lang" {...P} big icon={Languages} label={t('Language')}>
          <MenuItem icon={Languages} label={t('Set Proofing Language…')} onClick={() => { setMenu(null); setDlg({ kind: 'lang' }); }} />
          <MenuItem label={rv.noProof ? t('Turn Proofing Back On') : t('Do Not Check Spelling or Grammar')} onClick={() => { setMenu(null); setReview({ noProof: !rv.noProof }); }} />
        </Drop>
      </Group>
      <Group label={t('Comments')}>
        <div className="wd-col wide">
          <div className="wd-drop" data-menu="comment">
            <Btn icon={MessageSquarePlus} label={t('New Comment')} showLabel onClick={() => { if (!showComments) { setShowComments(true); setShowSel(false); setPane(null); } openComment(); }} />
            {commentForm()}
          </div>
          <Drop id="cdel" {...P} icon={MessageSquareX} label={t('Delete')} showLabel disabled={!comments.length}>
            <MenuItem label={t('Delete')} detail={t('The comment at the cursor')} onClick={() => { setMenu(null); const id = currentCommentId(); if (id) deleteComment(id); else toast(t('Put the cursor in a comment’s text first'), { type: 'info' }); }} />
            <MenuItem label={t('Delete All Comments in Document')} onClick={() => { setMenu(null); if (!comments.length) return; setDlg({ kind: 'confirm', title: t('Delete all comments?'), text: t('{n, plural, one {The comment in this document will be deleted, with its replies. You can undo this.} other {All # comments in this document will be deleted, with their replies. You can undo this.}}', { n: comments.length }), okLabel: t('Delete All'), onOk: deleteAllComments }); }} />
          </Drop>
          <div className="wd-row">
            <Btn icon={ChevronLeft} label={t('Previous')} tip={t('Previous comment')} showLabel disabled={!comments.length} onClick={() => stepComment(-1)} />
            <Btn icon={ChevronRight} label={t('Next')} tip={t('Next comment')} showLabel disabled={!comments.length} onClick={() => stepComment(1)} />
          </div>
        </div>
        <Btn big icon={MessageSquare} label={t('Show Comments')} tip={t('Comments in this document')} active={showComments} onClick={() => { setShowComments((v) => !v); setShowSel(false); setPane(null); }} />
      </Group>
      <Group label={t('Markup')}>
        <Drop id="filtermk" {...P} big icon={ListFilter} label={t('Filter All Markup')}>
          <MenuItem label={t('Comments')} active={markup.comments} onClick={() => setMarkup({ ...markup, comments: !markup.comments })} />
          <MenuItem label={t('Insertions and Deletions')} active={markup.insdel} onClick={() => setMarkup({ ...markup, insdel: !markup.insdel })} />
          <div className="wd-pal-title">{t('Reviewers')}</div>
          <MenuItem label={t('All Reviewers')} active={!markup.hidden.length} onClick={() => setMarkup({ ...markup, hidden: [] })} />
          {authors.map((a) => <MenuItem key={a} label={a} active={!markup.hidden.includes(a)} onClick={() => setMarkup({ ...markup, hidden: markup.hidden.includes(a) ? markup.hidden.filter((x) => x !== a) : [...markup.hidden, a] })} />)}
          {!authors.length && <p className="wd-pop-note">{t('No reviewers yet.')}</p>}
        </Drop>
        <div className="wd-col wide">
          <label className="wd-style-pick"><FilePenLine size={15} aria-hidden="true" />
            <select value={markup.view} onChange={(e) => setMarkup({ ...markup, view: e.target.value })} aria-label={t('Display for review')}>
              {Object.entries(MARKUP_VIEWS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <Drop id="showmk" {...P} icon={FileText} label={t('Show Markup')} showLabel>
            <MenuItem label={t('Comments')} active={markup.comments} onClick={() => setMarkup({ ...markup, comments: !markup.comments })} />
            <MenuItem label={t('Insertions and Deletions')} active={markup.insdel} onClick={() => setMarkup({ ...markup, insdel: !markup.insdel })} />
            <MenuItem label={t('Formatting')} detail={t('Formatting changes aren’t tracked')} onClick={() => setMenu(null)} />
          </Drop>
          <Btn icon={PanelRight} label={t('Reviewing Pane')} showLabel active={pane === 'revs'} onClick={() => openPane('revs')} />
        </div>
      </Group>
      <Group label={t('Tracking')}>
        <Drop id="tracking" {...P} big icon={FilePenLine} label={t('Tracking')} active={rv.track}>
          <MenuItem icon={FilePenLine} label={t('Track Changes')} detail={rv.track ? t('On: your edits are marked (Ctrl+Shift+E)') : t('Off (Ctrl+Shift+E)')} active={rv.track} onClick={toggleTrack} />
          <MenuItem icon={Lock} label={rv.lock ? t('Unlock Tracking…') : t('Lock Tracking…')} detail={t('Keeps Track Changes on in this editor (not a security control)')} onClick={() => { setMenu(null); setDlg({ kind: 'lock', locked: !!rv.lock }); }} />
          <div className="wd-sep" />
          <MenuItem icon={CheckCircle} label={t('Accept and Move to Next')} onClick={() => settleRevs(true, 'this')} />
          <MenuItem label={t('Accept All Changes Shown')} onClick={() => settleRevs(true, 'all')} />
          <MenuItem label={t('Accept All Changes and Stop Tracking')} onClick={() => settleRevs(true, 'stop')} />
          <MenuItem icon={CircleX} label={t('Reject and Move to Next')} onClick={() => settleRevs(false, 'this')} />
          <MenuItem label={t('Reject All Changes Shown')} onClick={() => settleRevs(false, 'all')} />
          <MenuItem label={t('Reject All Changes and Stop Tracking')} onClick={() => settleRevs(false, 'stop')} />
          <div className="wd-sep" />
          <MenuItem icon={ChevronLeft} label={t('Previous Change')} onClick={() => stepChange(-1)} />
          <MenuItem icon={ChevronRight} label={t('Next Change')} onClick={() => stepChange(1)} />
        </Drop>
      </Group>
      <Group label={t('Compare')}>
        <Drop id="compare" {...P} big icon={GitCompare} label={t('Compare')}>
          <MenuItem icon={GitCompare} label={t('Compare with the Version You Opened')} detail={t('See what changed in this editing session')} onClick={() => { showCompare(t('Compare with the version you opened'), htmlToText(sanitizeHtml(origBody.current || ''))); }} />
          <MenuItem icon={FileInput} label={t('Compare with a File…')} detail={t('Word document, web page or text file')} onClick={() => { setMenu(null); cmpInput.current?.click(); }} />
        </Drop>
      </Group>
      <Group label={t('Protect')}>
        <Drop id="protect" {...P} big icon={Lock} label={t('Protect')} active={protMode !== 'none'}>
          <MenuItem icon={Lock} label={t('Restrict Editing…')} detail={protMode === 'none' ? t('Ask others to make only certain kinds of changes (not a security control)') : t('On: {mode} (not enforced outside this editor)', { mode: t(PROTECT_MODES[protMode]) })} onClick={() => { setMenu(null); setDlg({ kind: 'restrict' }); }} />
        </Drop>
      </Group>
      <Group label={t('Ink')}>
        <Btn big icon={PenOff} label={t('Hide Ink')} tip={t('Hide Ink (this document has no ink)')} disabled />
      </Group>
    </>
  );
  const needList = (x) => (noList ? t('{label} (select recipients first)', { label: t(x) }) : t(x));
  const mailTab = (
    <>
      <Group label={t('Create')}>
        <Btn big icon={Mail} label={t('Envelopes')} tip={t('Create and print envelopes')} onClick={() => setDlg({ kind: 'envelopes' })} />
        <Btn big icon={Tags} label={t('Labels')} tip={t('Create and print labels')} onClick={() => setDlg({ kind: 'labels' })} />
      </Group>
      <Group label={t('Start Mail Merge')}>
        <Drop id="mmstart" {...P} big icon={FileStack} label={t('Start Mail Merge')}>
          {['letters', 'emails'].map((k) => <MenuItem key={k} label={t(MERGE_TYPES[k])} active={merge.type === k} onClick={() => { setMenu(null); setMerge({ type: k }); }} />)}
          <MenuItem icon={Mail} label={t('Envelopes…')} active={merge.type === 'envelopes'} onClick={() => { setMenu(null); setDlg({ kind: 'mmenv' }); }} />
          <MenuItem icon={Tags} label={t('Labels…')} active={merge.type === 'labels'} onClick={() => { setMenu(null); setDlg({ kind: 'mmlabels' }); }} />
          <MenuItem label={t(MERGE_TYPES.directory)} active={merge.type === 'directory'} onClick={() => { setMenu(null); setMerge({ type: 'directory' }); }} />
          <div className="wd-sep" />
          <MenuItem label={t(MERGE_TYPES.normal)} detail={t('Stop the merge (the recipient list is kept)')} active={merge.type === 'normal'} onClick={() => { setMenu(null); setMerge({ type: 'normal' }); setPreview({ preview: false }); }} />
        </Drop>
        <Drop id="mmrecip" {...P} big icon={Users} label={t('Select Recipients')}>
          <MenuItem icon={UserPlus} label={t('Type a New List…')} onClick={() => { setMenu(null); setDlg({ kind: 'mmlist', fresh: true }); }} />
          <MenuItem icon={FileInput} label={t('Use an Existing List…')} detail={t('CSV, text or Excel (.xlsx) file')} onClick={() => { setMenu(null); listInput.current?.click(); }} />
          {!noList && <><div className="wd-sep" /><MenuItem icon={Trash2} label={t('Remove Recipient List')} onClick={() => { setMenu(null); setMerge({ fields: [], rows: [], off: [], map: {}, skip: null, source: '' }); setPreview({ preview: false, pos: 0 }); }} /></>}
        </Drop>
        <Btn big icon={ListChecks} label={t('Edit Recipient List')} tip={needList('Edit Recipient List')} disabled={noList} onClick={() => setDlg({ kind: 'mmrecip' })} />
      </Group>
      <Group label={t('Write & Insert Fields')}>
        <Btn big icon={Highlighter} label={t('Highlight Merge Fields')} active={mm.hl} disabled={noList} tip={needList('Highlight Merge Fields')} onClick={() => setPreview({ hl: !mm.hl })} />
        <Btn big icon={Contact} label={t('Address Block')} disabled={noList} tip={needList('Address Block')} onClick={() => { restoreSel(); setDlg({ kind: 'mmaddr' }); }} />
        <Btn big icon={Hand} label={t('Greeting Line')} disabled={noList} tip={needList('Greeting Line')} onClick={() => { restoreSel(); setDlg({ kind: 'mmgreet' }); }} />
        {noList ? <Btn big icon={Braces} label={t('Insert Merge Field')} disabled tip={needList('Insert Merge Field')} /> : (
          <Drop id="mmfield" {...P} big icon={Braces} label={t('Insert Merge Field')}>
            {merge.fields.map((f) => <MenuItem key={f} label={f} onClick={() => insertField(f)} />)}
          </Drop>
        )}
        <div className="wd-col wide">
          {noList ? <Btn icon={Workflow} label={t('Rules')} showLabel disabled tip={needList('Rules')} /> : (
            <Drop id="mmrules" {...P} icon={Workflow} label={t('Rules')} showLabel>
              <MenuItem label={t('Fill-in…')} detail={t('Text to use in every merged copy')} onClick={() => { setMenu(null); restoreSel(); setDlg({ kind: 'mmfill' }); }} />
              <MenuItem label={t('If…Then…Else…')} onClick={() => { setMenu(null); restoreSel(); setDlg({ kind: 'mmif' }); }} />
              <MenuItem label={t('Merge Record #')} onClick={() => insertField('@rec')} />
              <MenuItem label={t('Merge Sequence #')} onClick={() => insertField('@seq')} />
              <MenuItem label={t('Next Record')} onClick={() => insertField('@next')} />
              <MenuItem label={t('Skip Record If…')} detail={merge.skip ? t('Now: {rule}', { rule: `${merge.skip.field} ${t(merge.skip.op)} ${merge.skip.value}` }) : undefined} onClick={() => { setMenu(null); setDlg({ kind: 'mmskip' }); }} />
              {merge.skip && <MenuItem icon={Trash2} label={t('Clear Skip Record If')} onClick={() => { setMenu(null); setMerge({ skip: null }); }} />}
            </Drop>
          )}
          <Btn icon={ArrowRightLeft} label={t('Match Fields')} showLabel disabled={noList} tip={needList('Match Fields')} onClick={() => setDlg({ kind: 'mmmatch' })} />
          <Btn icon={RefreshCw} label={t('Update Labels')} showLabel disabled={merge.type !== 'labels'} tip={merge.type === 'labels' ? t('Copy the first label to every label') : t('Update Labels (for a labels merge)')} onClick={updateLabels} />
        </div>
      </Group>
      <Group label={t('Preview Results')}>
        <Btn big icon={Eye} label={t('Preview Results')} active={mm.preview} disabled={noList} tip={needList('Preview Results')} onClick={() => setPreview({ preview: !mm.preview })} />
        <div className="wd-col wide">
          <div className="wd-row wd-rec-nav">
            <Btn icon={ChevronFirst} label={t('First Record')} disabled={noList || !recs.length} onClick={() => goRecord(0)} />
            <Btn icon={ChevronLeft} label={t('Previous Record')} disabled={noList || mm.pos <= 0} onClick={() => goRecord(mm.pos - 1)} />
            <input className="wd-rec-box" aria-label={t('Go to record')} disabled={noList} value={noList ? '' : Math.min(mm.pos + 1, recs.length)} onChange={(e) => { const n = Number(e.target.value); if (n) goRecord(n - 1); }} />
            <Btn icon={ChevronRight} label={t('Next Record')} disabled={noList || mm.pos >= recs.length - 1} onClick={() => goRecord(mm.pos + 1)} />
            <Btn icon={ChevronLast} label={t('Last Record')} disabled={noList || !recs.length} onClick={() => goRecord(recs.length - 1)} />
          </div>
          <Btn icon={Search} label={t('Find Recipient')} showLabel disabled={noList} onClick={() => setDlg({ kind: 'mmfind' })} />
          <Btn icon={ShieldCheck} label={t('Check for Errors')} showLabel onClick={() => setDlg({ kind: 'mmcheck', problems: mergeProblems() })} />
        </div>
      </Group>
      <Group label={t('Finish')}>
        {noList ? <Btn big icon={MailPlus} label={t('Finish & Merge')} disabled tip={needList('Finish & Merge')} /> : (
          <Drop id="mmfinish" {...P} big icon={MailPlus} label={t('Finish & Merge')}>
            <MenuItem icon={FileStack} label={t('Edit Individual Documents…')} detail={t('A new document with one copy per recipient')} onClick={() => { setMenu(null); setDlg({ kind: 'mmfinish', mode: 'edit' }); }} />
            <MenuItem icon={Printer} label={t('Print Documents…')} onClick={() => { setMenu(null); setDlg({ kind: 'mmfinish', mode: 'print' }); }} />
            <MenuItem icon={Mail} label={t('Send E-mail Messages…')} onClick={() => { setMenu(null); setDlg({ kind: 'mmfinish', mode: 'email' }); }} />
          </Drop>
        )}
      </Group>
    </>
  );
  const sources = setup.sources;
  const refsTab = (
    <>
      <Group label={t('Table of Contents')}>
        <Drop id="toc" {...P} big icon={TableOfContents} label={t('Table of Contents')}>
          <div className="wd-pal-title">{t('Built-In')}</div>
          <MenuItem label={t('Automatic Table 1')} detail={t('“Contents”, headings 1–3 with page numbers')} onClick={() => insertGenerated('toc', 'doc-toc lv-3', tocInner(null, { title: t('Contents'), levels: 3, pages: true }))} />
          <MenuItem label={t('Automatic Table 2')} detail={t('“Table of Contents”, headings 1–3 with page numbers')} onClick={() => insertGenerated('toc', 'doc-toc lv-3', tocInner(null, { title: t('Table of Contents'), levels: 3, pages: true }))} />
          <div className="wd-sep" />
          <MenuItem icon={TableOfContents} label={t('Custom Table of Contents…')} onClick={() => { setMenu(null); setDlg({ kind: 'toc' }); }} />
          <MenuItem icon={Trash2} label={t('Remove Table of Contents')} onClick={() => { setMenu(null); if (!canEdit('format')) return; const toc = ed.current.querySelector('div.doc-toc'); if (!toc) { toast(t('This document has no table of contents'), { type: 'info' }); return; } restoreSel(); pushHistory(); toc.remove(); changed(); }} />
        </Drop>
        <div className="wd-col wide">
          <Drop id="addtext" {...P} icon={ListPlus} label={t('Add Text')} showLabel>
            <MenuItem label={t('Do Not Show in Table of Contents')} active={!/^h[1-3]$/.test(fmt.style)} onClick={() => tocLevel(0)} />
            {[1, 2, 3].map((n) => <MenuItem key={n} label={t('Level {n}', { n })} active={fmt.style === `h${n}`} onClick={() => tocLevel(n)} />)}
          </Drop>
          <Btn icon={RefreshCw} label={t('Update Table')} tip={t('Update the table of contents')} showLabel onClick={() => updateTable('toc', 'table of contents')} />
        </div>
      </Group>
      <Group label={t('Footnotes')}>
        <Btn big icon={SuperscriptIcon} label={t('Insert Footnote')} tip={t('Insert Footnote (Alt+Ctrl+F)')} onClick={() => insertNote('fn')} />
        <div className="wd-col wide shrink">
          <Btn icon={NotebookText} label={t('Insert Endnote')} tip={t('Insert Endnote (Alt+Ctrl+D)')} showLabel onClick={() => insertNote('en')} />
          <Drop id="nextfn" {...P} icon={ChevronsDown} label={t('Next Footnote')} showLabel>
            <MenuItem icon={ChevronsDown} label={t('Next Footnote')} onClick={() => goNote('fn', 1)} />
            <MenuItem icon={ChevronsUp} label={t('Previous Footnote')} onClick={() => goNote('fn', -1)} />
            <MenuItem icon={ChevronsDown} label={t('Next Endnote')} onClick={() => goNote('en', 1)} />
            <MenuItem icon={ChevronsUp} label={t('Previous Endnote')} onClick={() => goNote('en', -1)} />
          </Drop>
          <Btn icon={StickyNote} label={t('Show Notes')} tip={t('Go to the footnotes and endnotes')} showLabel onClick={showNotes} />
        </div>
      </Group>
      <Group label={t('Citations & Bibliography')}>
        <Drop id="cite" {...P} big icon={Quote} label={t('Insert Citation')}>
          {sources.length > 0 && <div className="wd-pal-title">{t('Sources')}</div>}
          {sources.map((x, i) => <MenuItem key={x.id} label={x.placeholder ? x.tag : x.title || t('Untitled')} detail={citeText(x, setup.citeStyle, i + 1)} onClick={() => insertCitation(x.id)} />)}
          {sources.length > 0 && <div className="wd-sep" />}
          <MenuItem icon={Library} label={t('Add New Source…')} onClick={() => { setMenu(null); setDlg({ kind: 'sources', startNew: true }); }} />
          <MenuItem icon={TextQuote} label={t('Add New Placeholder…')} onClick={() => { setMenu(null); setDlg({ kind: 'placeholder' }); }} />
        </Drop>
        <div className="wd-col wide">
          <Btn icon={Library} label={t('Manage Sources')} showLabel onClick={() => setDlg({ kind: 'sources' })} />
          <label className="wd-style-pick"><Type size={15} aria-hidden="true" /><span>{t('Style:')}</span>
            <select value={setup.citeStyle} onChange={(e) => setSources(setupRef.current.sources, e.target.value)} aria-label={t('Citation style')}>
              {Object.entries(CITE_STYLES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <Drop id="biblio" {...P} icon={BookOpen} label={t('Bibliography')} showLabel>
            <div className="wd-pal-title">{t('Built-In')}</div>
            {BIBLIO_TITLES.map(([h, l]) => <MenuItem key={h} label={t(l)} detail={t('With a “{heading}” heading', { heading: h })} onClick={() => insertGenerated('biblio', 'doc-biblio', biblioInner(null, h))} />)}
            <div className="wd-sep" />
            <MenuItem icon={BookOpen} label={t('Insert Bibliography')} detail={t('Without a heading')} onClick={() => insertGenerated('biblio', 'doc-biblio', biblioInner(null, ''))} />
            <MenuItem icon={RefreshCw} label={t('Update Bibliography')} onClick={() => updateTable('biblio', 'bibliography')} />
          </Drop>
        </div>
        <Drop id="provider" {...P} big icon={ArrowLeftRight} label={t('Change Provider')}>
          <MenuItem label={t('Word (built-in sources)')} detail={t('Sources are saved in this document')} active onClick={() => setMenu(null)} />
          <p className="wd-pop-note">{t('Reference managers such as Zotero or Mendeley aren’t connected. Add sources with Manage Sources.')}</p>
        </Drop>
      </Group>
      <Group label={t('Captions')}>
        <Btn big icon={Captions} label={t('Insert Caption')} onClick={() => { restoreSel(); setDlg({ kind: 'caption' }); }} />
        <div className="wd-col wide shrink">
          <Btn icon={ImagePlus} label={t('Insert Table of Figures')} showLabel onClick={() => { restoreSel(); setDlg({ kind: 'tof' }); }} />
          <Btn icon={RefreshCw} label={t('Update Table')} tip={t('Update the table of figures')} showLabel onClick={() => updateTable('tof', 'table of figures')} />
          <Btn icon={Link2} label={t('Cross-reference')} showLabel onClick={() => { restoreSel(); setDlg({ kind: 'xref' }); }} />
        </div>
      </Group>
      <Group label={t('Index')}>
        <Btn big icon={ListPlus} label={t('Mark Entry')} tip={t('Mark Index Entry (Alt+Shift+X)')} onClick={() => { restoreSel(); setDlg({ kind: 'xe', text: selectedText() }); }} />
        <div className="wd-col wide shrink">
          <Btn icon={BookA} label={t('Insert Index')} showLabel onClick={() => insertGenerated('index', 'doc-index', indexInner())} />
          <Btn icon={RefreshCw} label={t('Update Index')} showLabel onClick={() => updateTable('index', 'index')} />
        </div>
      </Group>
      <Group label={t('Table of Authorities')}>
        <Btn big icon={Scale} label={t('Mark Citation')} tip={t('Mark Citation (Alt+Shift+I)')} onClick={() => { restoreSel(); setDlg({ kind: 'ta', text: selectedText() }); }} />
        <div className="wd-col wide shrink">
          <Btn icon={Scale} label={t('Insert Table of Authorities')} showLabel onClick={() => insertGenerated('toa', 'doc-toa', toaInner())} />
          <Btn icon={RefreshCw} label={t('Update Table')} tip={t('Update the table of authorities')} showLabel onClick={() => updateTable('toa', 'table of authorities')} />
        </div>
      </Group>
    </>
  );

  const noPic = !selImg;
  const picTip = (x) => (noPic ? t('{label} (select a picture first)', { label: t(x) }) : t(x));
  const arrange = (
    <Group label={t('Arrange')}>
      <Drop id="position" {...P} big icon={Move} label={t('Position')} tip={picTip('Position')}>
        {noPic ? <p className="wd-pop-note">{t('Select a picture, shape or chart to position it.')}</p> : <>
          <MenuItem label={t('In Line with Text')} active={wrapOf(selImg) === 'inline'} onClick={() => setWrap('inline')} />
          <div className="wd-pal-title">{t('With Text Wrapping')}</div>
          <MenuItem icon={AlignLeft} label={t('Left, with text around')} active={wrapOf(selImg) === 'left'} onClick={() => setWrap('left')} />
          <MenuItem icon={AlignCenter} label={t('Center, text above and below')} active={wrapOf(selImg) === 'tb'} onClick={() => setWrap('tb')} />
          <MenuItem icon={AlignRight} label={t('Right, with text around')} active={wrapOf(selImg) === 'right'} onClick={() => setWrap('right')} />
        </>}
      </Drop>
      <Drop id="wrap" {...P} big icon={WrapText} label={t('Wrap Text')} tip={picTip('Wrap Text')}>
        {noPic ? <p className="wd-pop-note">{t('Select a picture, shape or chart to wrap text around it.')}</p> : <>
          <MenuItem label={t('In Line with Text')} active={wrapOf(selImg) === 'inline'} onClick={() => setWrap('inline')} />
          <MenuItem label={t('Square')} active={['left', 'right'].includes(wrapOf(selImg))} onClick={() => setWrap(sideWrap())} />
          <MenuItem label={t('Tight')} onClick={() => setWrap(sideWrap())} />
          <MenuItem label={t('Top and Bottom')} active={wrapOf(selImg) === 'tb'} onClick={() => setWrap('tb')} />
          <MenuItem label={t('Behind Text')} active={wrapOf(selImg) === 'behind'} onClick={() => setWrap('behind')} />
          <MenuItem label={t('In Front of Text')} active={wrapOf(selImg) === 'front'} onClick={() => setWrap('front')} />
        </>}
      </Drop>
      <Drop id="fwd" {...P} big icon={BringToFront} label={t('Bring Forward')} tip={picTip('Bring Forward')}>
        {noPic ? <p className="wd-pop-note">{t('Select a picture first.')}</p> : <>
          <MenuItem icon={BringToFront} label={t('Bring Forward')} onClick={() => forward(false)} />
          <MenuItem label={t('Bring to Front')} onClick={() => forward(true)} />
          <MenuItem label={t('Bring in Front of Text')} onClick={() => setWrap('front')} />
        </>}
      </Drop>
      <Drop id="back" {...P} big icon={SendToBack} label={t('Send Backward')} tip={picTip('Send Backward')}>
        {noPic ? <p className="wd-pop-note">{t('Select a picture first.')}</p> : <>
          <MenuItem icon={SendToBack} label={t('Send Backward')} onClick={() => backward(false)} />
          <MenuItem label={t('Send to Back')} onClick={() => backward(true)} />
          <MenuItem label={t('Send Behind Text')} onClick={() => setWrap('behind')} />
        </>}
      </Drop>
      <Btn big icon={Layers} label={t('Selection Pane')} tip={t('Show the pictures on the page')} active={showSel} onClick={() => { setShowSel((v) => !v); setShowComments(false); }} />
      <div className="wd-col wide">
        <Drop id="palign" {...P} icon={AlignLeft} label={t('Align')} showLabel tip={picTip('Align')}>
          {noPic ? <p className="wd-pop-note">{t('Select a picture first.')}</p> : <>
            <MenuItem icon={AlignLeft} label={t('Align Left')} onClick={() => alignPicture('left')} />
            <MenuItem icon={AlignCenter} label={t('Align Center')} onClick={() => alignPicture('center')} />
            <MenuItem icon={AlignRight} label={t('Align Right')} onClick={() => alignPicture('right')} />
          </>}
        </Drop>
        <Btn icon={GroupIcon} label={t('Group')} tip={t('Group (pictures here are single objects)')} showLabel disabled />
        <Drop id="rotate" {...P} icon={RotateCw} label={t('Rotate')} showLabel tip={picTip('Rotate')}>
          {noPic ? <p className="wd-pop-note">{t('Select a picture first.')}</p> : <>
            <MenuItem icon={RotateCw} label={t('Rotate Right 90°')} onClick={() => transformPicture('right')} />
            <MenuItem icon={RotateCcw} label={t('Rotate Left 90°')} onClick={() => transformPicture('left')} />
            <MenuItem icon={FlipVertical2} label={t('Flip Vertical')} onClick={() => transformPicture('flipV')} />
            <MenuItem icon={FlipHorizontal2} label={t('Flip Horizontal')} onClick={() => transformPicture('flipH')} />
          </>}
        </Drop>
      </div>
    </Group>
  );
  const layout = (
    <>
      <Group label={t('Page Setup')} launcher={() => setDlg({ kind: 'pagesetup' })} launcherTip={t('Page Setup')}>
        <Drop id="margins" {...P} big icon={Scan} label={t('Margins')}>
          {setup.margins === 'custom' && <MenuItem label={t('Custom')} detail={setup.marginsCustom.map((x) => `${Math.round(x * CM * 100) / 100}`).join(' · ') + ' cm'} active onClick={() => setMenu(null)} />}
          {Object.entries(MARGINS).map(([k, m]) => <MenuItem key={k} label={t(m.label)} detail={t(m.detail)} active={setup.margins === k} onClick={() => setPage({ margins: k })} />)}
          <div className="wd-sep" />
          <MenuItem icon={Scan} label={t('Custom Margins…')} onClick={() => { setMenu(null); setDlg({ kind: 'pagesetup' }); }} />
        </Drop>
        <Drop id="orient" {...P} big icon={setup.orient === 'landscape' ? RectangleHorizontal : RectangleVertical} label={t('Orientation')}>
          <MenuItem icon={RectangleVertical} label={t('Portrait')} active={setup.orient === 'portrait'} onClick={() => setPage({ orient: 'portrait' })} />
          <MenuItem icon={RectangleHorizontal} label={t('Landscape')} active={setup.orient === 'landscape'} onClick={() => setPage({ orient: 'landscape' })} />
        </Drop>
        <Drop id="psize" {...P} big icon={FileIcon} label={t('Size')}>
          {setup.size === 'custom' && <MenuItem label={t('Custom')} detail={`${Math.round(setup.sizeCustom.w * CM * 10) / 10} cm × ${Math.round(setup.sizeCustom.h * CM * 10) / 10} cm`} active onClick={() => setMenu(null)} />}
          {Object.entries(PAGE_SIZES).map(([k, s2]) => <MenuItem key={k} label={t(s2.label)} detail={t(s2.detail)} active={setup.size === k} onClick={() => setPage({ size: k })} />)}
          <div className="wd-sep" />
          <MenuItem icon={FileIcon} label={t('More Paper Sizes…')} onClick={() => { setMenu(null); setDlg({ kind: 'pagesetup' }); }} />
        </Drop>
        <Drop id="cols" {...P} big icon={setup.columns.n === 3 ? Columns3 : Columns2} label={t('Columns')}>
          {[[1, 'One'], [2, 'Two'], [3, 'Three']].map(([n, l]) => (
            <button key={n} type="button" role="menuitem" className={`wd-menu-item ${setup.columns.n === n ? 'on' : ''}`} onMouseDown={keep} onClick={() => setPage({ columns: { ...setup.columns, n } })}>
              <span className="wd-col-icon small">{Array.from({ length: n }, (_, i) => <i key={i} />)}</span>{t(l)}
            </button>
          ))}
          <div className="wd-sep" />
          <MenuItem icon={Columns3} label={t('More Columns…')} onClick={() => { setMenu(null); setDlg({ kind: 'columns' }); }} />
        </Drop>
        <div className="wd-col wide">
          <Drop id="breaks" {...P} icon={SeparatorHorizontal} label={t('Breaks')} showLabel>
            <div className="wd-pal-title">{t('Page Breaks')}</div>
            <MenuItem icon={SeparatorHorizontal} label={t('Page')} detail={t('Start a new page here (Ctrl+Enter)')} onClick={() => { setMenu(null); insertBlock(PB); }} />
            <MenuItem icon={Columns2} label={t('Column')} detail={t('Continue in the next column')} onClick={() => { setMenu(null); if (setup.columns.n < 2) toast(t('Column breaks show once the document has two or more columns (Layout → Columns)'), { type: 'info' }); insertBlock('<div class="col-break" contenteditable="false"></div>'); }} />
            <MenuItem icon={WrapText} label={t('Text Wrapping')} detail={t('Start a new line in the same paragraph (Shift+Enter)')} onClick={() => { setMenu(null); insertFragment('<br>'); }} />
          </Drop>
          <Drop id="lnum" {...P} icon={ListOrdered} label={t('Line Numbers')} showLabel>
            {Object.entries(LINE_NUMBERS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={setup.lineNumbers === k} onClick={() => setPage({ lineNumbers: k })} />)}
            <MenuItem label={t('Suppress for Current Paragraph')} active={fmt.lnSkip} onClick={suppressLineNumbers} />
          </Drop>
          <Drop id="hyph" {...P} icon={Type} label={t('Hyphenation')} showLabel>
            <MenuItem label={t('None')} active={!setup.hyphenate} onClick={() => setPage({ hyphenate: false })} />
            <MenuItem label={t('Automatic')} detail={t('Break words at the end of lines')} active={setup.hyphenate} onClick={() => setPage({ hyphenate: true })} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Paragraph')} launcher={() => { restoreSel(); setDlg({ kind: 'paragraph' }); }} launcherTip={t('Paragraph settings')}>
        <div className="wd-para-grid">
          <span className="wd-para-head">{t('Indent')}</span>
          <span className="wd-para-head">{t('Spacing')}</span>
          <Spin label={t('Left:')} icon={IndentIncrease} unit="cm" step={0.1} min={-5} max={20} value={fmt.indentL ?? 0} onCommit={(v) => setIndentCm('left', v)} width={72} />
          <Spin label={t('Before:')} icon={ArrowUpFromLine} unit="pt" step={6} min={0} max={1584} value={fmt.before ?? 0} onCommit={(v) => setSpacingPt('before', v)} width={72} />
          <Spin label={t('Right:')} icon={IndentDecrease} unit="cm" step={0.1} min={-5} max={20} value={fmt.indentR ?? 0} onCommit={(v) => setIndentCm('right', v)} width={72} />
          <Spin label={t('After:')} icon={ArrowDownFromLine} unit="pt" step={6} min={0} max={1584} value={fmt.after ?? 8} onCommit={(v) => setSpacingPt('after', v)} width={72} />
        </div>
      </Group>
      {arrange}
    </>
  );

  const chk = (label, on, set, tip) => (
    <label className="wd-check" data-tip={tip || label} onMouseDown={keep}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}
    </label>
  );
  const viewTab = (
    <>
      <Group label={t('Views')}>
        <Btn big icon={BookOpen} label={t('Read Mode')} tip={t('Read Mode: read the document with the editing tools put away')} onClick={openReadMode} />
        <Btn big icon={FileText} label={t('Print Layout')} tip={t('Print Layout (Ctrl+Alt+P): see the document as it will print')} active={vw.mode === 'print'} onClick={() => setMode('print')} />
        <Btn big icon={Globe} label={t('Web Layout')} tip={t('Web Layout: see the document as a web page')} active={vw.mode === 'web'} onClick={() => setMode('web')} />
        <div className="wd-col wide">
          <Btn icon={ListTree} label={t('Outline')} tip={t('Outline (Ctrl+Alt+O): the document as a bulleted outline')} showLabel active={vw.mode === 'outline'} onClick={() => setMode('outline')} />
          <Btn icon={AlignJustify} label={t('Draft')} tip={t('Draft (Ctrl+Alt+N): just the text, for quick editing')} showLabel active={vw.mode === 'draft'} onClick={() => setMode('draft')} />
        </div>
      </Group>
      <Group label={t('Immersive')}>
        <Btn big icon={Focus} label={t('Focus')} tip={t('Focus: hide everything but the document (Esc to leave)')} active={focusMode} onClick={() => setFocusMode(true)} />
        <Btn big icon={Glasses} label={t('Immersive Reader')} tip={t('Immersive Reader: column width, page colour, line focus and text spacing')} active={!!immersive} onClick={() => (immersive ? closeImmersive() : openImmersive())} />
      </Group>
      <Group label={t('Show')}>
        <div className="wd-col wd-checks">
          {chk(t('Ruler'), vw.ruler, (v) => setVw({ ruler: v }), t('Ruler (Print Layout): drag to change margins and indents'))}
          {chk(t('Gridlines'), vw.grid, (v) => setVw({ grid: v }))}
          {chk(t('Navigation Pane'), vw.nav, (v) => setVw({ nav: v }))}
        </div>
        <div className="wd-col wd-checks">
          {chk(t('Formatting Marks'), marks, setMarks)}
        </div>
      </Group>
      <Group label={t('Zoom')}>
        <Btn big icon={Search} label={t('Zoom')} tip={t('Zoom: choose the zoom level')} onClick={() => setDlg({ kind: 'zoom' })} />
        <Btn big icon={ZoomIn} label="100%" tip={t('Zoom to 100%')} onClick={() => setZoom(1)} />
        <div className="wd-col wide">
          <Btn icon={RectangleVertical} label={t('One Page')} tip={t('Zoom so a whole page fits')} showLabel onClick={onePage} />
          <Btn icon={RectangleHorizontal} label={t('Page Width')} tip={t('Zoom so the page fills the window\'s width')} showLabel onClick={fitWidth} />
        </div>
      </Group>
      <Group label={t('Window')}>
        <Btn big icon={SquareSplitVertical} label={vw.split ? t('Remove Split') : t('Split')} tip={t('Split: see two parts of the document at once')} active={vw.split} onClick={() => setVw({ split: !vw.split })} />
      </Group>
    </>
  );

  const outlineTab = (
    <>
      <Group label={t('Outline Tools')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={ChevronsLeft} label={t('Promote to Heading 1')} onClick={() => outlineLevel('top')} />
            <Btn icon={ChevronLeft} label={t('Promote')} tip={t('Promote (Alt+Shift+Left)')} onClick={() => outlineLevel(-1)} />
            <select className="wd-ol-select" value={fmt.level || 0} aria-label={t('Outline level')} data-tip={t('Outline level')}
              onChange={(e) => outlineLevel({ level: Number(e.target.value) })}>
              {LEVEL_LABELS.map((l, i) => <option key={l} value={i}>{t(l)}</option>)}
            </select>
            <Btn icon={ChevronRight} label={t('Demote')} tip={t('Demote (Alt+Shift+Right)')} onClick={() => outlineLevel(1)} />
            <Btn icon={ChevronsRight} label={t('Demote to Body Text')} onClick={() => outlineLevel('body')} />
          </div>
          <div className="wd-row">
            <Btn icon={ArrowUp} label={t('Move Up')} tip={t('Move Up (Alt+Shift+Up)')} onClick={() => outlineMove(-1)} />
            <Btn icon={ArrowDown} label={t('Move Down')} tip={t('Move Down (Alt+Shift+Down)')} onClick={() => outlineMove(1)} />
            <Btn icon={Plus} label={t('Expand')} tip={t('Expand (Alt+Shift+Plus)')} onClick={() => outlineFold(true)} />
            <Btn icon={Minus} label={t('Collapse')} tip={t('Collapse (Alt+Shift+Minus)')} onClick={() => outlineFold(false)} />
            <label className="wd-ol-show">Show Level:
              <select className="wd-ol-select" value={outline.showLevel} onChange={(e) => setOutline({ ...outline, showLevel: e.target.value === 'all' ? 'all' : Number(e.target.value) })}>
                <option value="all">{t('All Levels')}</option>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{t('Level {n}', { n })}</option>)}
              </select>
            </label>
          </div>
          <div className="wd-row wd-checks-row">
            {chk(t('Show Text Formatting'), !outline.plain, (v) => setOutline({ ...outline, plain: !v }))}
            {chk(t('Show First Line Only'), outline.firstLine, (v) => setOutline({ ...outline, firstLine: v }))}
          </div>
        </div>
      </Group>
      <Group label={t('Close')}>
        <Btn big icon={X} label={t('Close Outline View')} onClick={() => setMode('print')} />
      </Group>
    </>
  );

  const immersiveTab = immersive && (
    <>
      <Group label={t('Immersive Reader')}>
        <Drop id="imwidth" {...P} big icon={Columns2} label={t('Column Width')} tip={t('Column Width: how long the lines of text are')}>
          {Object.entries(COLUMN_WIDTHS).map(([k, [l]]) => <MenuItem key={k} label={t(l)} active={immersive.width === k} onClick={() => { setMenu(null); setImmersive({ ...immersive, width: k }); }} />)}
        </Drop>
        <Drop id="imcolor" {...P} big icon={PaletteIcon} label={t('Page Color')} tip={t('Page Color: easier reading with less eye strain')}>
          <div className="wd-im-colors">
            {Object.entries(PAGE_COLORS).map(([k, [l, bg, fg]]) => (
              <button key={k} type="button" className={`wd-im-color ${immersive.color === k ? 'on' : ''}`} style={{ background: bg, color: fg }} onMouseDown={keep}
                onClick={() => { setMenu(null); setImmersive({ ...immersive, color: k }); }} aria-label={t(l)} aria-pressed={immersive.color === k} data-tip={t(l)}>Aa</button>
            ))}
          </div>
        </Drop>
        <Drop id="imfocus" {...P} big icon={Rows3} label={t('Line Focus')} tip={t('Line Focus: keep your place by lighting one, three or five lines')} active={!!immersive.lineFocus}>
          {Object.entries(LINE_FOCUS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={immersive.lineFocus === Number(k)} onClick={() => { setMenu(null); setImmersive({ ...immersive, lineFocus: Number(k) }); }} />)}
        </Drop>
        <Btn big icon={LetterText} label={t('Text Spacing')} tip={t('Text Spacing: more room between words, characters and lines')} active={immersive.spacing} onClick={() => setImmersive({ ...immersive, spacing: !immersive.spacing })} />
        <Btn big icon={Volume2} label={t('Read Aloud')} tip={t('Read Aloud (Ctrl+Alt+Space)')} active={!!reading} onClick={readAloud} />
      </Group>
      <Group label={t('Close')}>
        <Btn big icon={X} label={t('Close Immersive Reader')} onClick={closeImmersive} />
      </Group>
    </>
  );

  const tableTab = (
    <>
      <Group label={t('Rows & Columns')}>
        <Btn big icon={ArrowUpToLine} label={t('Insert Above')} onClick={() => tableOp('rowAbove')} />
        <Btn big icon={ArrowDownToLine} label={t('Insert Below')} onClick={() => tableOp('rowBelow')} />
        <Btn big icon={ArrowLeftToLine} label={t('Insert Left')} onClick={() => tableOp('colLeft')} />
        <Btn big icon={ArrowRightToLine} label={t('Insert Right')} onClick={() => tableOp('colRight')} />
      </Group>
      <Group label={t('Delete')}>
        <div className="wd-col wide">
          <Btn icon={Trash2} label={t('Delete Row')} showLabel onClick={() => tableOp('delRow')} />
          <Btn icon={Trash2} label={t('Delete Column')} showLabel onClick={() => tableOp('delCol')} />
          <Btn icon={Trash2} label={t('Delete Table')} showLabel onClick={() => tableOp('delTable')} />
        </div>
      </Group>
      <Group label={t('Merge')}>
        <Btn big icon={TableCellsMerge} label={t('Merge Cells')} tip={t('Merge the selected cells into one')} onClick={() => tableCmd('merge')} />
        <Btn big icon={TableCellsSplit} label={t('Split Cells')} tip={t('Split the cell into several columns or rows')} onClick={() => tableCmd('split')} />
      </Group>
      <Group label={t('Cell Size')}>
        <div className="wd-col">
          <Spin label={t('Width')} icon={MoveHorizontal} unit="cm" step={0.25} min={0} max={50} value={tableColCm} onCommit={(v) => tableCmd('colWidth', v)} width={76} />
          <Btn icon={Columns3} label={t('Distribute Columns')} showLabel onClick={() => tableCmd('distribute')} />
        </div>
      </Group>
      <Group label={t('Style')}>
        <Btn big icon={Bold} label={t('Header Row')} onClick={() => tableOp('header')} />
        <Drop id="cellshade" {...P} big icon={PaintBucket} label={t('Shading')}>
          <Palette none onPick={(c) => { setMenu(null); setShading(c); }} />
        </Drop>
        <Drop id="cellborders" {...P} big icon={Grid2x2} label={t('Borders')}>
          <MenuItem icon={Grid2x2} label={t('All Borders')} onClick={() => tableCmd('border', 'all')} />
          <MenuItem icon={Square} label={t('Outside Borders')} onClick={() => tableCmd('border', 'outside')} />
          <MenuItem icon={Plus} label={t('Inside Borders')} onClick={() => tableCmd('border', 'inside')} />
          <MenuItem icon={ArrowUpToLine} label={t('Top Border')} onClick={() => tableCmd('border', 'top')} />
          <MenuItem icon={ArrowDownToLine} label={t('Bottom Border')} onClick={() => tableCmd('border', 'bottom')} />
          <MenuItem icon={ArrowLeftToLine} label={t('Left Border')} onClick={() => tableCmd('border', 'left')} />
          <MenuItem icon={ArrowRightToLine} label={t('Right Border')} onClick={() => tableCmd('border', 'right')} />
          <MenuItem icon={SquareDashed} label={t('No Border')} onClick={() => tableCmd('border', 'none')} />
          <div className="wd-sep" />
          <MenuItem label={t('Reset to Table Default')} onClick={() => tableCmd('border', 'reset')} />
        </Drop>
      </Group>
      <Group label={t('Table')}>
        <Btn big icon={TableProperties} label={t('Properties')} tip={t('Table Properties: alignment, width, cell margins')} onClick={openTableProps} />
      </Group>
    </>
  );

  const sizeCm = (px) => Math.round((px / pxPerIn) * CM * 100) / 100;
  const objW = Number(selImg?.getAttribute('width')) || objBox?.w || 0;
  const objH = Number(selImg?.getAttribute('height')) || objBox?.h || 0;
  const selBox = selImg && objOf(selImg)?.classList.contains('wd-shape-box') ? objOf(selImg) : null;
  const selVAlign = shapeVAlign(selBox?.getAttribute('data-valign')) || 'middle';
  const textOk = !!selShape && holdsText(selShape.shape.id) && objEditable() && !blockedEdit();
  const shapeTab = (
    <>
      <Group label={t('Insert Shapes')}>
        <Btn big icon={TextCursorInput} label={selBox ? t('Edit Text') : t('Add Text')} tip={t('Type text in the shape (double-click it, or press Enter)')} disabled={!textOk || !!shapeEdit}
          onClick={() => enterShapeText(selImg)} />
      </Group>
      <Group label={t('Shape Styles')}>
        <Drop id="sfill" {...P} big icon={PaintBucket} label={t('Shape Fill')} swatch={selShape?.fill !== 'none' ? selShape?.fill : undefined} disabled={selShape?.shape.line}>
          <Palette none noneLabel={t('No Fill')} onPick={(c) => shapeColorSet('fill', c)} />
        </Drop>
        <Drop id="sline" {...P} big icon={PenLine} label={t('Shape Outline')} swatch={selShape?.line !== 'none' ? selShape?.line : undefined}>
          <Palette none noneLabel={t('No Outline')} onPick={(c) => shapeColorSet('line', c)} />
        </Drop>
      </Group>
      <Group label={t('Text')}>
        <Drop id="stext" {...P} big icon={Baseline} label={t('Text Fill')} swatch={fontColor} disabled={!selBox}>
          <Palette automatic="#000000" onPick={(c) => shapeTextColor(c)} />
        </Drop>
        <div className="wd-col">
          <Btn icon={AlignVerticalJustifyStart} label={t('Top')} tip={t('Align Text: Top')} showLabel active={!!selBox && selVAlign === 'top'} disabled={!selBox} onClick={() => shapeVAlignSet('top')} />
          <Btn icon={AlignVerticalJustifyCenter} label={t('Middle')} tip={t('Align Text: Middle')} showLabel active={!!selBox && selVAlign === 'middle'} disabled={!selBox} onClick={() => shapeVAlignSet('middle')} />
          <Btn icon={AlignVerticalJustifyEnd} label={t('Bottom')} tip={t('Align Text: Bottom')} showLabel active={!!selBox && selVAlign === 'bottom'} disabled={!selBox} onClick={() => shapeVAlignSet('bottom')} />
        </div>
      </Group>
      {arrange}
      <Group label={t('Size')}>
        <div className="wd-col wide">
          <Spin label={t('Height:')} icon={MoveVertical} unit="cm" step={0.1} min={0.21} max={100} value={sizeCm(objH)} onCommit={(v) => setObjSize('h', v)} width={76} />
          <Spin label={t('Width:')} icon={MoveHorizontal} unit="cm" step={0.1} min={0.21} max={sizeCm(contentWidth())} value={sizeCm(objW)} onCommit={(v) => setObjSize('w', v)} width={76} />
        </div>
      </Group>
      <Group label={t('Delete')}>
        <Btn big icon={Trash2} label={t('Delete Shape')} onClick={() => imgOp('delete')} />
      </Group>
    </>
  );

  const pictureTab = (
    <>
      <Group label={t('Size')}>
        <Btn big icon={ImageIcon} label={t('Small')} onClick={() => imgOp('width', 0.25)} />
        <Btn big icon={ImageIcon} label={t('Medium')} onClick={() => imgOp('width', 0.5)} />
        <Btn big icon={ImageIcon} label={t('Large')} onClick={() => imgOp('width', 0.75)} />
        <Btn big icon={RectangleHorizontal} label={t('Full Width')} onClick={() => imgOp('width', 'full')} />
        <Btn big icon={Scan} label={t('Original')} onClick={() => imgOp('width', 'original')} />
      </Group>
      <Group label={t('Arrange')}>
        <Btn big icon={AlignLeft} label={t('Left')} onClick={() => imgOp('align', 'left')} />
        <Btn big icon={AlignCenter} label={t('Center')} onClick={() => imgOp('align', 'center')} />
        <Btn big icon={AlignRight} label={t('Right')} onClick={() => imgOp('align', 'right')} />
      </Group>
      {arrange}
      <Group label={t('Delete')}>
        <Btn big icon={Trash2} label={t('Delete Picture')} onClick={() => imgOp('delete')} />
      </Group>
    </>
  );

  const tabs = [['home', 'Home'], ['insert', 'Insert'], ['design', 'Design'], ['layout', 'Layout'], ['references', 'References'], ['mailings', 'Mailings'], ['review', 'Review'], ['view', 'View']];
  const ctx = [...(vw.mode === 'outline' ? [['outline', 'Outlining']] : []), ...(immersive ? [['immersive', 'Immersive Reader']] : []),
    ...(fmt.inTable ? [['table', 'Table']] : []), ...(selImg ? [['picture', selShape ? 'Shape Format' : 'Picture']] : [])];
  const activeTab = (tab === 'table' && !fmt.inTable) || (tab === 'picture' && !selImg) || (tab === 'outline' && vw.mode !== 'outline') || (tab === 'immersive' && !immersive) ? 'home' : tab;
  const printLike = effMode === 'print' && !immersive; // page chrome: headers, footers, line numbers, borders, rulers
  const imColor = immersive ? PAGE_COLORS[immersive.color] : null;
  const imStyle = imColor ? { '--im-w': `${COLUMN_WIDTHS[immersive.width][1]}px`, '--im-bg': imColor[1], '--im-fg': imColor[2] } : {};
  const viewCls = `mode-${effMode}${narrowRef.current ? ' wd-narrow' : ''}${immersive ? ` wd-immersive im-${immersive.color}${immersive.spacing ? ' im-spacing' : ''}` : ''}${outline.plain ? ' ol-plain' : ''}${outline.firstLine ? ' ol-first' : ''}`;

  return (
    <div className={`wd-editor${focusMode ? ' wd-focus' : ''}${narrow && msheet ? ' wd-msheet' : ''}${narrow && kbOpen ? ' wd-kb-open' : ''}`} ref={rootRef}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        if (menu) { e.stopPropagation(); return; }
        if (narrow && msheet && !dlg) { e.preventDefault(); e.stopPropagation(); setMsheet(false); return; }
        if (focusMode && !dlg && !find.open && !painter) { e.preventDefault(); e.stopPropagation(); setFocusMode(false); }
      }}>
      {focusMode && <button type="button" className="wd-focus-exit" onMouseDown={keep} onClick={() => setFocusMode(false)} aria-label={t('Leave Focus (Esc)')} data-tip={t('Leave Focus (Esc)')}><X size={18} /></button>}
      {readMode && <ReadMode html={readMode.html} name={docTitle || name} bodyClass={`${designClass(design)} mk-${markup.insdel ? markup.view : 'none'}${markup.comments ? '' : ' mk-nocomments'}`}
        bodyStyle={designVars(design, setup.text)} settings={readSet} onSettings={setRead}
        onExit={() => { setReadMode(null); requestAnimationFrame(() => { ed.current?.focus({ preventScroll: true }); restoreSel(); }); }} />}
      {narrow && msheet && <button type="button" className="wd-msheet-back" onMouseDown={keep} onClick={() => setMsheet(false)} aria-label={t('Close more tools')} tabIndex={-1} />}
      <div className="wd-tabs">
        <div className="wd-drop" data-menu="file">
          <button type="button" className={`wd-tab wd-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'}>{t('File')}</button>
          {menu === 'file' && (
            <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
              {onSave && <MenuItem icon={Save} label={t('Save')} detail={t('Ctrl+S')} onClick={() => { setMenu(null); onSave(); }} />}
              <MenuItem icon={FileDown} label={t('Download as Word (.docx)')} onClick={() => { setMenu(null); downloadDocx(); }} />
              <MenuItem icon={Printer} label={t('Print / Save as PDF')} detail={t('Ctrl+P')} onClick={() => { setMenu(null); printDoc(joinDoc(setupRef.current, ed.current.innerHTML), name, { markup: markup.insdel ? markup.view : 'none', comments: markup.comments }); }} />
              <div className="wd-sep" />
              <MenuItem icon={Scan} label={t('Page Setup')} onClick={() => { setMenu(null); setTab('layout'); }} />
            </div>
          )}
        </div>
        <div className="wd-tablist" role="tablist" aria-label={t('Ribbon')} onKeyDown={tabListKeys}>
          {[...tabs.map((x) => [...x, '']), ...ctx.map((x) => [...x, ' ctx'])].map(([k, l, extra]) => (
            <button key={k} id={`wd-tab-${k}`} type="button" role="tab" aria-selected={activeTab === k} aria-controls="wd-ribbon-panel" tabIndex={activeTab === k ? 0 : -1}
              className={`wd-tab${extra} ${activeTab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{k === 'layout' ? (t('Layout (ribbon tab)') === 'Layout (ribbon tab)' ? l : t('Layout (ribbon tab)')) : t(l)}</button>
          ))}
        </div>
        <div className="wd-tabs-right">
          <Btn icon={MessageSquare} label={t('Show Comments')} tip={t('Comments in this document')} showLabel active={showComments} onClick={() => { setShowComments((v) => !v); setShowSel(false); setPane(null); }} className="wd-comments-toggle" />
          <Btn icon={Undo2} label={t('Undo')} tip={t('Undo (Ctrl+Z)')} onClick={undo} disabled={!histState.undo || !allowEdit(rv, 'history')} />
          <Btn icon={Redo2} label={t('Redo')} tip={t('Redo (Ctrl+Y)')} onClick={redo} disabled={!histState.redo || !allowEdit(rv, 'history')} />
          {narrow && <button type="button" className="wd-mtb-sheet-close" onMouseDown={keep} onClick={() => setMsheet(false)} aria-label={t('Close more tools')}><X size={20} /></button>}
        </div>
      </div>
      <div className="wd-ribbon" ref={ribbonRef} id="wd-ribbon-panel" role="tabpanel" aria-labelledby={`wd-tab-${activeTab}`}
        // Protected: the overlay stops the mouse; this also stops the keyboard (Tab + Enter) on editing commands.
        onClickCapture={(e) => { if (blockedEdit() && !['review', 'view', 'immersive'].includes(activeTab) && e.target.closest('button,select,input,[role="menuitem"]')) { e.preventDefault(); e.stopPropagation(); } }}
        onKeyDownCapture={(e) => { if (blockedEdit() && !['review', 'view', 'immersive'].includes(activeTab) && ['Enter', ' '].includes(e.key) && e.target.closest('button,select,[role="menuitem"]')) { e.preventDefault(); e.stopPropagation(); } }}>
        {activeTab === 'home' && home}
        {activeTab === 'insert' && insert}
        {activeTab === 'design' && designTab}
        {activeTab === 'layout' && layout}
        {activeTab === 'references' && refsTab}
        {activeTab === 'mailings' && mailTab}
        {activeTab === 'review' && reviewTab}
        {blockedEdit() && !['review', 'view', 'immersive'].includes(activeTab) && (
          <div className="wd-ribbon-blocked" role="status"><Lock size={16} /> {t('This document is protected ({mode}). Editing commands are turned off.', { mode: t(PROTECT_MODES[protMode]) })} <button type="button" className="link-btn" onClick={() => { setTab('review'); setDlg({ kind: 'restrict' }); }}>{t('Stop protection…')}</button></div>
        )}
        {activeTab === 'view' && viewTab}
        {activeTab === 'outline' && outlineTab}
        {activeTab === 'immersive' && immersiveTab}
        {activeTab === 'table' && tableTab}
        {activeTab === 'picture' && (selShape ? shapeTab : pictureTab)}
      </div>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) insertPicture(f); }} />
      <input ref={cmpInput} type="file" accept=".docx,.html,.htm,.txt,.md" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; compareFile(f); }} />
      <input ref={listInput} type="file" accept=".csv,.txt,.tsv,.xlsx,text/csv,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; readListFile(f); }} />
      <input ref={objInput} type="file" accept=".docx,.html,.htm,.txt,.md,.csv,text/plain,text/html" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; insertObjectFile(f); }} />

      <div ref={stageRef} className={`wd-stage ${showComments || showSel || pane ? 'with-comments' : ''}${vw.nav ? ' with-nav' : ''}${vw.split ? ' split' : ''}`}>
        {vw.nav && <NavigationPane headings={nav.headings} current={nav.current} onGoHeading={(i) => caretTo(navEls.current[i])}
          pages={nav.pages} curPage={counts.page} onGoPage={goPage} search={navSearch} onGoResult={navGoResult}
          version={`${counts.charsAll}:${counts.words}:${matchCase}:${wholeWord}`} onClose={() => setVw({ nav: false })} />}
        {find.open && (
          <div className="wd-find" role="search" aria-label={find.replace ? t('Find and replace') : t('Find')}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } }}>
            <div className="wd-find-row">
              <Search size={15} aria-hidden="true" />
              <input ref={findInput} className="input" value={findText} placeholder={t('Find in document')} aria-label={t('Find in document')}
                onChange={(e) => { setFindText(e.target.value); setFindIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
                  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') { e.preventDefault(); if (!replaceBlocked()) setFind({ open: true, replace: true }); }
                }} />
              <span className="wd-find-count" role="status" aria-live="polite">{findText ? (findCount ? t('{i} of {n}', { i: (((findIdx % findCount) + findCount) % findCount) + 1, n: findCount }) : t('No results')) : ''}</span>
              <button type="button" className="icon-btn sm" onClick={() => stepFind(-1)} disabled={!findCount} aria-label={t('Previous match')}><ChevronUp size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => stepFind(1)} disabled={!findCount} aria-label={t('Next match')}><ChevronDown size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={closeFind} aria-label={t('Close find')}><X size={16} /></button>
            </div>
            {find.replace && !blockedEdit() && (
              <div className="wd-find-row">
                <Replace size={15} aria-hidden="true" />
                <input className="input" value={replText} placeholder={t('Replace with')} aria-label={t('Replace with')} onChange={(e) => setReplText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } }} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!findCount}>{t('Replace')}</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!findCount}>{t('Replace All')}</button>
              </div>
            )}
            <div className="wd-find-opts">
              <label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('Match case')}</label>
              <label><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> {t('Whole words only')}</label>
              {!find.replace && !blockedEdit() && <button type="button" className="link-btn" onClick={() => setFind({ open: true, replace: true })}>{t('Replace…')}</button>}
            </div>
          </div>
        )}
      {vw.mode === 'outline' && <style>{olCss}</style>}
      <style ref={breakStyle} />
      {numCss && <style>{numCss}</style>}
      {liveNote && <div className={`wd-live-banner ${liveNote.kind}`} role={liveNote.kind === 'error' ? 'alert' : 'status'}>{liveNote.text}</div>}
      {conflicts > 0 && (
        <div className="wd-live-banner warn" role="status">
          {t('Two people edited this paragraph at once. Review and delete one copy.')}
          {' '}<button type="button" className="link-btn" onMouseDown={keep} onClick={() => { const c = ed.current?.querySelector('.doc-conflict'); if (c) { selectNode(c); c.scrollIntoView({ block: 'center' }); } }}>{t('Show')}</button>
          {' '}<button type="button" className="link-btn" onMouseDown={keep} onClick={() => { const c = ed.current?.querySelector('.doc-conflict'); if (!c) return; pushHistory(); c.classList.remove('doc-conflict'); if (!c.className) c.removeAttribute('class'); changed(); }}>{t('Keep both')}</button>
        </div>
      )}
      <div className={`wd-canvas ${viewCls}${vw.grid ? ' wd-gridlines' : ''}`} ref={canvasRef} onScroll={immersive?.lineFocus ? placeBand : undefined}
        style={{ ...(vw.split ? { flex: `0 0 ${splitAt * 100}%` } : {}), ...imStyle }}>
        {vw.ruler && printLike && <HRuler pageW={pin.w} mar={mar} zoom={zoom} onSetup={() => setDlg({ kind: 'pagesetup' })}
          indents={{ left: (fmt.indentL || 0) / CM, right: (fmt.indentR || 0) / CM, first: (fmt.firstLine || 0) / CM }}
          onMargin={rulerMargin} onIndent={rulerIndent} />}
        <div className={`wd-page ${marks ? 'wd-show-marks' : ''} ${painter ? 'wd-painting' : ''} ${mm.hl ? 'wd-mf-hl' : ''}`} ref={pageRef} style={{ ...pageStyle, ...designVars(design, setup.text), ...(design.pageColor ? { backgroundColor: design.pageColor } : {}), minHeight: `${pin.h * pxPerIn * counts.pages}px` }}>
          {vw.ruler && printLike && <VRuler pageH={pin.h} mar={mar} pages={counts.pages} />}
          {printLike && <PageDecor design={design} pages={counts.pages} pin={pin} />}
          {printLike && lineNums.map((l) => <span key={l.top} className="wd-ln" aria-hidden="true" style={{ top: l.top, height: l.h, lineHeight: `${l.h}px`, right: `calc(100% - ${mar[3]}in + 0.12in)` }}>{l.n}</span>)}
          {/* Header and footer sit in the margins of every page, as printed; double-click to edit them, as in Word. */}
          {printLike && <PageHF setup={setup} mar={mar} pages={counts.pages} pin={pin} title={docTitle} onEdit={openHF} />}
          <div ref={ed} className={`wd-body wd-editable ${designClass(design)}${setup.hyphenate ? ' hyph' : ''} mk-${markup.insdel ? markup.view : 'none'}${markup.comments ? '' : ' mk-nocomments'}`} lang={rv.lang} spellCheck={!rv.noProof} style={columnStyle(setup)} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" tabIndex={0}
            aria-label={t('Document body of {name}', { name })} onInput={onInput} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onMouseUp={onMouseUp} onClick={onClickPage}
            onPaste={onPaste} onDrop={onDrop} onPointerDown={onPagePointerDown} onDragStart={(e) => { if (e.target?.tagName === 'IMG') { e.preventDefault(); return; } dragInside.current = true; }} onDragEnd={() => { dragInside.current = false; }}
            onCopy={(e) => copyObj(e, false)} onCut={(e) => copyObj(e, true)}
            onKeyDownCapture={(e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') plainPaste.current = true; }} />
          {objBox && objEditable() && (
            <div className={`wd-objsel${selShape ? ' shape' : ''}${shapeEdit ? ' editing' : ''}`} aria-hidden="true" style={{ left: objBox.x, top: objBox.y, width: objBox.w, height: objBox.h, transform: objBox.rot ? `rotate(${objBox.rot}deg)` : undefined, '--objz': pageZoom(pageRef.current, zoom) }}
              onPointerDown={(e) => objStart(e, 'move')} onDoubleClick={(e) => { if (selShape && holdsText(selShape.shape.id)) enterShapeText(selImg, { x: e.clientX, y: e.clientY }); }}>
              {Object.keys(HANDLE_DIR).map((hd) => <span key={hd} className={`wd-objh h-${hd}`} onPointerDown={(e) => objStart(e, hd)} />)}
              <span className="wd-objrot" onPointerDown={(e) => objStart(e, 'rot')} />
            </div>
          )}
          {dropCaret && <div className="wd-dropcaret" aria-hidden="true" style={{ left: dropCaret.x, top: dropCaret.y, height: dropCaret.h }} />}
          {carets.map((c) => (
            <div key={c.key} className="wd-peer-caret" style={{ left: c.x, top: c.y, height: c.h, '--peer': c.color }} aria-hidden="true"><span className="wd-peer-flag">{c.name}</span></div>
          ))}
        </div>
      </div>
      {vw.split && (
        <>
          <div className="wd-splitter" role="separator" aria-orientation="horizontal" aria-label={t('Split bar')} onPointerDown={splitDrag} />
          <div className={`wd-canvas wd-mirror ${viewCls}${vw.grid ? ' wd-gridlines' : ''}`} style={imStyle} role="region" aria-label={t('Second view of the document')}>
            <div className="wd-page" style={{ ...pageStyle, ...designVars(design, setup.text), ...(design.pageColor ? { backgroundColor: design.pageColor } : {}), minHeight: `${pin.h * pxPerIn * counts.pages}px` }}>
              <div className={`wd-body ${designClass(design)}${setup.hyphenate ? ' hyph' : ''} mk-${markup.insdel ? markup.view : 'none'}`} style={columnStyle(setup)}
                title={t('Click to move the cursor here')} onClick={mirrorClick} dangerouslySetInnerHTML={{ __html: mirror }} />
            </div>
          </div>
        </>
      )}
      {band && immersive?.lineFocus > 0 && (
        <>
          <div className="wd-lf" aria-hidden="true" style={{ top: 0, height: Math.max(0, band.top) }} />
          <div className="wd-lf" aria-hidden="true" style={{ top: band.top + band.h, bottom: 0 }} />
        </>
      )}
        {reading && <ReadAloudBar playing={reading.playing} rate={reading.rate} voices={typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith(rv.lang.slice(0, 2))) : []} voice={reading.voice}
          onPlay={() => { if (window.speechSynthesis.paused) { window.speechSynthesis.resume(); readingRef.current = { ...reading, playing: true }; setReading(readingRef.current); } else speak(reading.idx); }}
          onPause={() => { window.speechSynthesis.pause(); readingRef.current = { ...reading, playing: false }; setReading(readingRef.current); }}
          onPrev={() => speak(Math.max(0, reading.idx - 1))} onNext={() => speak(reading.idx + 1)} onStop={stopReading}
          onRate={(rate) => speak(reading.idx, { ...reading, rate })} onVoice={(voice) => speak(reading.idx, { ...reading, voice })} />}
        {pane === 'spell' && !showComments && !showSel && <SpellingPane key={proof.issue ? `${proof.issue.bi}:${proof.issue.start}` : 'done'} issue={proof.issue} checked={proof.checked} onClose={() => setPane(null)}
          onChange={proofChange} onChangeAll={proofChangeAll} onIgnore={proofIgnoreOnce} onIgnoreAll={proofIgnoreAll} onAdd={proofAdd} />}
        {pane === 'thes' && !showComments && !showSel && <ThesaurusPane key={thes.word} word={thes.word} list={thes.list} onClose={() => setPane(null)} onSearch={lookUp}
          onInsert={(w) => { const r = thesRange.current?.startContainer?.isConnected ? thesRange.current : null; if (r && !r.collapsed) replaceSelection(likeCase(r.toString(), w), r); else insertText(likeCase(thes.word, w)); thesRange.current = null; }} />}
        {pane === 'a11y' && !showComments && !showSel && <AccessibilityPane issues={a11y.issues} running={a11y.running} onClose={() => setPane(null)}
          onRunning={(on) => { a11yRef.current = on; setA11y({ ...a11y, running: on }); }} onGo={(x) => selectNode(x.el)} onFix={fixA11y} />}
        {pane === 'revs' && !showComments && !showSel && (() => {
          const revs = revisionsIn(ed.current).filter(visibleRev);
          const items = [
            ...revs.map((el) => ({ kind: el.tagName === 'INS' ? 'ins' : 'del', el, author: el.dataset.author, at: Number(el.dataset.at) || 0, label: el.tagName === 'INS' ? t('Inserted') : t('Deleted'), text: revText(el) })),
            ...comments.map((c) => ({ kind: 'comment', cid: c.cid, author: c.author, at: c.at, label: c.resolved ? t('Comment (resolved)') : t('Comment'), text: c.text })),
          ];
          return <ReviewingPane items={items} counts={{ ins: revs.filter((x) => x.tagName === 'INS').length, del: revs.filter((x) => x.tagName === 'DEL').length, comments: comments.length }} onClose={() => setPane(null)}
            onGo={(x) => (x.kind === 'comment' ? showComment(x.cid) : selectNode(x.el))}
            onAccept={(x) => { if (!canEdit('review')) return; pushHistory(); settleRev(x.el, true); ed.current.normalize(); changed(); }} onReject={(x) => { if (!canEdit('review')) return; pushHistory(); settleRev(x.el, false); ed.current.normalize(); changed(); }} />;
        })()}
        {showSel && !showComments && <SelectionPane items={pictures()} selected={selImg} onSelect={selectPicture} onToggle={togglePictureHidden} onClose={() => setShowSel(false)} />}
        {showComments && (
          <aside className="wd-comments" aria-label={t('Comments')}>
            <div className="wd-comments-head">
              <strong>{t('Comments')}</strong>
              <button type="button" className="btn btn-secondary btn-sm" onMouseDown={keep} onClick={openComment}><MessageSquarePlus size={14} /> {t('New')}</button>
              <button type="button" className="icon-btn sm" onClick={() => setShowComments(false)} aria-label={t('Close comments')}><X size={16} /></button>
            </div>
            {comments.length === 0 && <p className="wd-comments-empty">{t('No comments yet. Select some text, then choose Insert → Comment.')}</p>}
            {comments.map((c) => (
              // A group, not a button: it holds buttons and a reply box. The comment's text is the button that shows
              // it in the document.
              <div key={c.cid} className={`wd-comment ${c.resolved ? 'resolved' : ''}`} role="group" aria-label={t('Comment by {name}', { name: c.author || t('Unknown') })}>
                <div className="wd-comment-head">
                  <span className="wd-comment-avatar" aria-hidden="true">{(c.author || '?').trim().charAt(0).toUpperCase()}</span>
                  <span className="wd-comment-who"><strong>{c.author || t('Unknown')}</strong>{c.at > 0 && <small>{new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>}</span>
                  {mayDeleteComment(c) && <button type="button" className="icon-btn sm" onClick={() => deleteComment(c.cid)} aria-label={t('Delete comment')} data-tip={t('Delete comment')}><Trash2 size={14} /></button>}
                </div>
                <button type="button" className="wd-comment-body" onClick={() => showComment(c.cid)} aria-label={t('Show in the document')}>
                  {c.quote.trim() && <span className="wd-comment-quote">{c.quote.trim().slice(0, 120)}{c.quote.trim().length > 120 ? '…' : ''}</span>}
                  <span className="wd-comment-text">{c.text}</span>
                </button>
                {c.replies.map((rp) => (
                  <div key={rp.id} className="wd-comment-reply"><strong>{rp.a}</strong> <small className="muted">{rp.at ? new Date(rp.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''}</small><div>{rp.t}</div></div>
                ))}
                {c.resolved ? <div className="wd-comment-resolved">{t('Resolved')} <button type="button" className="link-btn" onClick={() => resolveComment(c.cid, false)}>{t('Reopen')}</button></div> : (
                  <div className="wd-comment-actions">
                    <input className="input" placeholder={t('Reply…')} value={replyDraft[c.cid] || ''} onChange={(e) => setReplyDraft({ ...replyDraft, [c.cid]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replyComment(c.cid); } }} aria-label={t('Reply to {name}', { name: c.author || t('Unknown') })} />
                    <button type="button" className="btn btn-secondary btn-sm" disabled={!(replyDraft[c.cid] || '').trim()} onClick={() => replyComment(c.cid)}>{t('Reply')}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => resolveComment(c.cid, true)}>{t('Resolve')}</button>
                  </div>
                )}
              </div>
            ))}
          </aside>
        )}
      </div>

      {dlg?.kind === 'table' && <FieldsDialog title={t('Insert Table')} okLabel={t('Insert')} onCancel={closeDlg}
        fields={[{ key: 'cols', label: t('Number of columns'), value: '5', type: 'number', min: 1, max: 63 }, { key: 'rows', label: t('Number of rows'), value: '2', type: 'number', min: 1, max: 500 }]}
        valid={(v) => Number(v.cols) >= 1 && Number(v.cols) <= 63 && Number(v.rows) >= 1 && Number(v.rows) <= 500}
        onOk={(v) => { setDlg(null); insertTable(Math.round(Number(v.rows)), Math.round(Number(v.cols))); }} />}
      {dlg?.kind === 'smartart' && <SmartArtDialog onCancel={closeDlg} onOk={(layout, items) => { setDlg(null); const a = smartArt(layout, items); insertDrawn(a.el, a.w, a.h, `SmartArt: ${items.join(', ')}`, Math.min(a.w, 560)); }} />}
      {dlg?.kind === 'chart' && <ChartDialog onCancel={closeDlg} onOk={({ kind, title, data }) => { setDlg(null); insertDrawn(<ChartSvg chart={{ kind, title }} data={data} w={600} h={360} />, 600, 360, title || 'Chart', 540); }} />}
      {dlg?.kind === 'equation' && <EquationDialog onCancel={closeDlg} onOk={(src) => { setDlg(null); insertFragment(`${eqHtml(src)}&nbsp;`); }} />}
      {dlg?.kind === 'video' && <FieldsDialog title={t('Online Video')} okLabel={t('Insert')} onCancel={closeDlg} note={t('Paste the address of a video (YouTube, Vimeo or any web page). It goes in as a link readers can open.')}
        fields={[{ key: 'url', label: t('Video address'), placeholder: 'https://www.youtube.com/watch?v=…' }, { key: 'title', label: t('Title (optional)'), placeholder: t('Product demo') }]}
        valid={(v) => !!v.url.trim()} onOk={insertVideo} />}
      {dlg?.kind === 'bookmark' && <BookmarkDialog names={bookmarkNames()} onCancel={closeDlg} onAdd={addBookmark} onGo={goToTarget} onDelete={deleteBookmark} />}
      {dlg?.kind === 'xref' && (() => { const t = crossRefTargets(); return <CrossRefDialog headings={t.headings} bookmarks={t.bookmarks} captions={t.captions} onCancel={closeDlg} onInsert={insertCrossRef} />; })()}
      {dlg?.kind === 'sigline' && <FieldsDialog title={t('Signature Setup')} okLabel={t('Insert')} onCancel={closeDlg}
        fields={[{ key: 'signer', label: t('Suggested signer'), value: author, placeholder: t('Full name') }, { key: 'title', label: t('Suggested signer’s title'), placeholder: t('Title') }, { key: 'email', label: t('Suggested signer’s email address'), placeholder: 'name@example.com' }]}
        onOk={insertSignatureLine} />}
      {dlg?.kind === 'quickpart' && <FieldsDialog title={t('Create New Building Block')} okLabel={t('Save')} onCancel={closeDlg} note={`“${dlg.text.slice(0, 80)}${dlg.text.length > 80 ? '…' : ''}”`}
        fields={[{ key: 'name', label: t('Name'), value: dlg.text.split(' ').slice(0, 3).join(' ').slice(0, 40) }]} valid={(v) => !!v.name.trim()}
        onOk={(v) => { const nm = v.name.trim().slice(0, 60); saveQuickParts([...quickParts.filter((q) => q.name !== nm), { name: nm, html: dlg.html, text: dlg.text.slice(0, 200) }].slice(-30)); closeDlg(); toast(t('Saved “{name}” to Quick Parts', { name: nm }), { type: 'success' }); }} />}
      {dlg?.kind === 'wordcount' && <WordCountDialog stats={dlg.stats} onCancel={closeDlg} />}
      {dlg?.kind === 'lang' && <LanguageDialog lang={rv.lang} noProof={rv.noProof} onCancel={closeDlg} onOk={(lang, noProof) => { closeDlg(); setReview({ lang, noProof }); }} />}
      {dlg?.kind === 'alt' && <FieldsDialog title={t('Alt Text')} okLabel={t('OK')} onCancel={closeDlg} note={t('How would you describe this picture and its context to someone who is blind or has low vision?')}
        fields={[{ key: 'alt', label: t('Description'), value: dlg.el.getAttribute('alt') || '' }]}
        onOk={(v) => { closeDlg(); if (!canEdit('format')) return; pushHistory(); dlg.el.setAttribute('alt', v.alt.trim().slice(0, 300)); changed(); if (pane === 'a11y' || a11y.running) runA11y(pane === 'a11y'); }} />}
      {dlg?.kind === 'restrict' && <RestrictDialog current={{ mode: protMode, hasPassword: !!rv.protect.hash }} onCancel={closeDlg} onStart={startProtection} onStop={stopProtection} />}
      {dlg?.kind === 'lock' && <LockTrackingDialog locked={dlg.locked} onCancel={closeDlg}
        onOk={async (pw) => {
          if (dlg.locked) {
            const h = setupRef.current.review.lock?.hash;
            if (h && !(await verifySecret(pw, h))) return false;
            setDlg(null); setReview({ lock: null }); toast(t('Tracking is unlocked'), { type: 'success' }); return true;
          }
          setDlg(null); setReview({ lock: { hash: pw ? await hashSecret(pw) : null }, track: true }); toast(t('Tracking is locked on'), { type: 'success' }); return true;
        }} />}
      {dlg?.kind === 'compare' && <CompareResultDialog title={dlg.title} result={dlg.result} onCancel={closeDlg}
        onCreate={() => { setDlg(null); createDoc(`${docTitle} - Comparison`, joinDoc({ ...setupRef.current, merge: undefined, review: undefined }, dlg.result.html)); }} />}
      {dlg?.kind === 'envelopes' && <EnvelopesDialog initial={{ delivery: selectedText() }} onCancel={closeDlg}
        onPrint={(o) => { setDlg(null); printDoc(standalone(envSetup(o.size), envBody(o.size, o.omit ? '' : lines(o.ret), lines(o.delivery))), 'Envelope'); }}
        onDownload={(o) => { setDlg(null); saveBlob(htmlToDocx(standalone(envSetup(o.size), envBody(o.size, o.omit ? '' : lines(o.ret), lines(o.delivery)))), 'Envelope.docx'); }} />}
      {dlg?.kind === 'labels' && (() => {
        const make = (o) => standalone(labelSetup(o.product), labelTable(o.product, (r, c) => (o.full || (r === Number(o.row) - 1 && c === Number(o.col) - 1) ? `<p>${lines(o.text)}</p>` : '')));
        return <LabelsDialog initial={selectedText()} onCancel={closeDlg}
          onPrint={(o) => { setDlg(null); printDoc(make(o), 'Labels'); }}
          onDownload={(o) => { setDlg(null); saveBlob(htmlToDocx(make(o)), 'Labels.docx'); }}
          onInsert={(o) => { setDlg(null); createDoc('Labels', make(o)); }} />;
      })()}
      {dlg?.kind === 'mmenv' && <FieldsDialog title={t('Envelope Options')} okLabel={t('OK')} onCancel={closeDlg} note={t('This document becomes the envelope: its page size changes and its content is replaced by a return address and the recipient’s address block. (Undo brings it back.)')}
        fields={[{ key: 'size', label: t('Envelope size'), value: 'com10', type: 'select', options: Object.entries(ENVELOPES).map(([k, e]) => [k, `${t(e.label)} (${t(e.detail)})`]) }, { key: 'ret', label: t('Return address (optional)'), placeholder: t('Your name, street, city') }]}
        onOk={(v) => confirmReplace('envelopes', () => startEnvelopes({ size: v.size, ret: v.ret.replace(/\s*,\s*/g, '\n'), omit: !v.ret.trim() }))} />}
      {dlg?.kind === 'mmlabels' && <FieldsDialog title={t('Label Options')} okLabel={t('OK')} onCancel={closeDlg} note={t('This document becomes a sheet of labels: its page setup changes and its content is replaced. (Undo brings it back.)')}
        fields={[{ key: 'product', label: t('Product'), value: 'avery5160', type: 'select', options: Object.entries(LABEL_PRODUCTS).map(([k, l]) => [k, `${t(l.label)} — ${t(l.detail)}`]) }]}
        onOk={(v) => confirmReplace('labels', () => startLabels(v.product))} />}
      {dlg?.kind === 'mmlist' && <AddressListDialog fields={dlg.fresh ? null : merge.fields} rows={dlg.fresh ? null : merge.rows} onCancel={closeDlg}
        onOk={(l) => { setDlg(null); if (dlg.fresh) applyList(l, 'Typed list'); else { setMerge({ fields: l.fields, rows: l.rows, off: [], map: guessMap(l.fields) }); setPreview({ pos: 0 }); } }} />}
      {dlg?.kind === 'mmrecip' && <RecipientsDialog merge={merge} onCancel={closeDlg} onEdit={() => setDlg({ kind: 'mmlist' })}
        onOk={(off) => { closeDlg(); setMerge({ off }); setPreview({ pos: 0 }); }} />}
      {dlg?.kind === 'mmmatch' && <MatchFieldsDialog merge={merge} onCancel={closeDlg} onOk={(map) => { closeDlg(); setMerge({ map }); }} />}
      {dlg?.kind === 'mmaddr' && <AddressBlockDialog merge={merge} rec={recs[mm.pos] ?? 0} onCancel={closeDlg} onOk={(opt) => { closeDlg(); insertField('@address', opt); }} />}
      {dlg?.kind === 'mmgreet' && <GreetingDialog merge={merge} rec={recs[mm.pos] ?? 0} onCancel={closeDlg} onOk={(opt) => { closeDlg(); insertField('@greeting', opt); }} />}
      {dlg?.kind === 'mmif' && <RuleDialog kind="if" merge={merge} onCancel={closeDlg} onOk={(opt) => { closeDlg(); insertField('@if', opt); }} />}
      {dlg?.kind === 'mmskip' && <RuleDialog kind="skip" merge={merge} initial={merge.skip || undefined} onCancel={closeDlg} onOk={(rule) => { closeDlg(); setMerge({ skip: rule }); setPreview({ pos: 0 }); }} />}
      {dlg?.kind === 'mmfill' && <FieldsDialog title={t('Insert Word Field: Fill-in')} okLabel={t('OK')} onCancel={closeDlg}
        fields={[{ key: 'prompt', label: t('Prompt'), placeholder: t('Meeting date') }, { key: 'default', label: t('Default fill-in text') }]} valid={(v) => !!(v.prompt.trim() || v.default.trim())}
        onOk={(v) => { closeDlg(); insertField('@fill', `prompt=${encodeURIComponent(v.prompt.trim())};default=${encodeURIComponent(v.default)}`); }} />}
      {dlg?.kind === 'mmfind' && <FieldsDialog title={t('Find Entry')} okLabel={t('Find Next')} onCancel={closeDlg} fields={[{ key: 'q', label: t('Find') }]} valid={(v) => !!v.q.trim()} onOk={(v) => findRecipient(v.q)} />}
      {dlg?.kind === 'mmcheck' && <CheckErrorsDialog problems={dlg.problems} onCancel={closeDlg} />}
      {dlg?.kind === 'mmfinish' && <FinishDialog mode={dlg.mode} merge={merge} current={mm.pos} total={recs.length} onCancel={closeDlg} onOk={(o) => finish(dlg.mode, o)} />}
      {dlg?.kind === 'mmemails' && <EmailsDialog messages={dlg.msgs} onCancel={closeDlg} onDownload={() => downloadEmails(dlg.msgs)} />}
      {dlg?.kind === 'toc' && <FieldsDialog title={t('Table of Contents')} okLabel={t('Insert')} onCancel={closeDlg}
        fields={[{ key: 'title', label: t('Title'), value: 'Contents' }, { key: 'levels', label: t('Show levels'), value: '3', type: 'select', options: [['1', '1'], ['2', '2'], ['3', '3']] }, { key: 'pages', label: t('Show page numbers'), value: true, type: 'checkbox' }]}
        onOk={(v) => insertGenerated('toc', `doc-toc lv-${v.levels}${v.pages ? '' : ' toc-nopg'}`, tocInner(null, { title: v.title.trim() || 'Contents', levels: Number(v.levels), pages: v.pages }))} />}
      {dlg?.kind === 'sources' && <SourcesDialog sources={setup.sources} style={setup.citeStyle} startNew={dlg.startNew} onCancel={closeDlg}
        onDone={(list, citeId) => { closeDlg(); setSources(list); if (citeId) insertCitation(citeId); }} />}
      {dlg?.kind === 'placeholder' && <FieldsDialog title={t('Placeholder Name')} okLabel={t('OK')} onCancel={closeDlg} note={t('Type the tag name of the placeholder. You can fill in the source information later in Manage Sources.')}
        fields={[{ key: 'tag', label: t('Name'), value: `Placeholder${setup.sources.filter((x) => x.placeholder).length + 1}` }]} valid={(v) => /^\S{1,40}$/.test(v.tag.trim())}
        onOk={(v) => { closeDlg(); const id = newId(); setSources([...setupRef.current.sources, { id, type: 'book', placeholder: true, tag: v.tag.trim() }]); insertCitation(id); }} />}
      {dlg?.kind === 'caption' && <FieldsDialog title={t('Caption')} okLabel={t('Insert')} onCancel={closeDlg}
        fields={[{ key: 'label', label: t('Label'), value: selImg ? 'Figure' : fmt.inTable ? 'Table' : 'Figure', type: 'select', options: CAPTION_LABELS.map((l) => [l, t(l)]) }, { key: 'text', label: t('Caption text (after “Figure 1: ”)'), placeholder: t('Optional') }, { key: 'where', label: t('Position'), value: fmt.inTable ? 'above' : 'below', type: 'select', options: [['below', t('Below selected item')], ['above', t('Above selected item')]] }]}
        onOk={insertCaption} />}
      {dlg?.kind === 'tof' && <FieldsDialog title={t('Table of Figures')} okLabel={t('Insert')} onCancel={closeDlg}
        fields={[{ key: 'label', label: t('Caption label'), value: 'Figure', type: 'select', options: CAPTION_LABELS.map((l) => [l, t(l)]) }]}
        onOk={(v) => insertGenerated('tof', `doc-tof cap-${v.label.toLowerCase()}`, tofInner(null, v.label))} />}
      {dlg?.kind === 'xe' && <FieldsDialog title={t('Mark Index Entry')} okLabel={t('Mark')} onCancel={closeDlg}
        fields={[{ key: 'main', label: t('Main entry'), value: dlg.text }, { key: 'sub', label: t('Subentry (optional)') }]} valid={(v) => !!v.main.trim()}
        onOk={(v) => { setDlg(null); insertMark(`<span class="doc-xe" contenteditable="false" data-xe="${escHtml(`${v.main.trim().replace(/:/g, ' ')}${v.sub.trim() ? `:${v.sub.trim().replace(/:/g, ' ')}` : ''}`)}"></span>`); }} />}
      {dlg?.kind === 'ta' && <FieldsDialog title={t('Mark Citation')} okLabel={t('Mark')} onCancel={closeDlg}
        fields={[{ key: 'long', label: t('Long citation'), value: dlg.text }, { key: 'short', label: t('Short citation'), value: dlg.text.slice(0, 60) }, { key: 'cat', label: t('Category'), value: 'Cases', type: 'select', options: TA_CATEGORIES.map((c) => [c, t(c)]) }]}
        valid={(v) => !!v.long.trim()}
        onOk={(v) => { setDlg(null); insertMark(`<span class="doc-ta" contenteditable="false" data-ta="${escHtml([v.cat, v.long.trim().replace(/\|/g, '/'), (v.short.trim() || v.long.trim()).replace(/\|/g, '/')].join('|'))}"></span>`); }} />}
      {dlg?.kind === 'importNotes' && (
        <Shell title={t('Some parts of this Word file can’t be edited here')} width={520} okLabel={t('Continue editing')} onCancel={closeNotes} onOk={closeNotes}>
          <p className="wd-dlg-note">{t('Saving keeps everything else in the file. These parts are simplified or left out of the saved copy:')}</p>
          <ul className="wd-import-notes">{dlg.notes.map((n) => <li key={n}>{t(n)}</li>)}</ul>
          <p className="wd-dlg-note">{t('To keep them exactly, close without saving and edit the file in Word, or save your changes as a new file.')}</p>
        </Shell>
      )}
      {dlg?.kind === 'confirm' && (
        <Shell title={dlg.title} width={420} okLabel={dlg.okLabel || t('OK')} onCancel={closeDlg} onOk={() => { const fn = dlg.onOk; closeDlg(); fn?.(); }}>
          <p className="wd-dlg-note">{dlg.text}</p>
        </Shell>
      )}
      {dlg?.kind === 'tableProps' && <FieldsDialog title={t('Table Properties')} okLabel={t('OK')} onCancel={closeDlg} note={t('Widths are in centimetres; leave a width blank to size it automatically. Cell margins are in points.')}
        fields={[
          { key: 'align', label: t('Table alignment'), value: dlg.v.align, type: 'select', options: [['left', t('Left')], ['center', t('Center')], ['right', t('Right')]] },
          { key: 'wmode', label: t('Preferred table width'), value: dlg.v.wmode, type: 'select', options: [['auto', t('Automatic (page width)')], ['pct', t('Percent of page')], ['cm', t('Centimetres')]] },
          { key: 'wval', label: t('Width (percent or cm)'), value: dlg.v.wval, type: 'number', step: 'any', min: 1, max: 100 },
          { key: 'colw', label: t('Width of this column (cm)'), value: dlg.v.colw, type: 'number', step: 'any', min: 0.3, max: 50 },
          { key: 'padTB', label: t('Cell margins: top and bottom (pt)'), value: dlg.v.padTB, type: 'number', step: 'any', min: 0, max: 72 },
          { key: 'padLR', label: t('Cell margins: left and right (pt)'), value: dlg.v.padLR, type: 'number', step: 'any', min: 0, max: 72 },
          { key: 'valign', label: t('Vertical alignment of the selected cells'), value: dlg.v.valign, type: 'select', options: [['top', t('Top')], ['middle', t('Center')], ['bottom', t('Bottom')]] },
        ]}
        valid={(v) => v.wmode === 'auto' || Number(v.wval) > 0}
        onOk={(v) => { setDlg(null); applyTableProps(v); }} />}
      {dlg?.kind === 'splitCells' && <FieldsDialog title={t('Split Cells')} okLabel={t('OK')} onCancel={closeDlg}
        fields={[{ key: 'cols', label: t('Number of columns'), value: String(dlg.cols), type: 'number', min: 1, max: 20 }, { key: 'rows', label: t('Number of rows'), value: String(dlg.rows), type: 'number', min: 1, max: 50 }]}
        valid={(v) => Number(v.cols) >= 1 && Number(v.rows) >= 1 && Number(v.cols) <= 20 && Number(v.rows) <= 50}
        onOk={(v) => { setDlg(null); tableCmd('split', { cols: Math.round(Number(v.cols)), rows: Math.round(Number(v.rows)) }); }} />}
      {dlg?.kind === 'zoom' && <ZoomDialog zoom={zoom} onCancel={closeDlg} onOk={applyZoom} />}
      {dlg?.kind === 'pagesetup' && <PageSetupDialog setup={setup} onCancel={closeDlg} onOk={(patch) => { setDlg(null); setPage(patch); }} />}
      {dlg?.kind === 'paragraph' && <ParagraphDialog values={{ align: alignOf(fmt.align), indentL: fmt.indentL ?? 0, indentR: fmt.indentR ?? 0, firstLine: fmt.firstLine ?? 0, before: fmt.before ?? 0, after: fmt.after ?? 8, lineHeight: fmt.lineHeight }} onCancel={closeDlg} onOk={applyParagraph} />}
      {dlg?.kind === 'columns' && <ColumnsDialog columns={setup.columns} onCancel={closeDlg} onOk={(c) => { setDlg(null); setPage({ columns: c }); }} />}
      {dlg?.kind === 'watermark' && <FieldsDialog title={t('Printed Watermark')} okLabel={t('OK')} onCancel={closeDlg}
        fields={[{ key: 'text', label: t('Text'), value: design.watermark || 'CONFIDENTIAL', placeholder: t('ASAP') }, { key: 'layout', label: t('Layout'), value: design.wmLayout, type: 'select', options: [['diagonal', t('Diagonal')], ['horizontal', t('Horizontal')]] }]}
        valid={(v) => !!v.text.trim()} onOk={(v) => { setDlg(null); setDesign({ watermark: v.text.trim().slice(0, 60), wmLayout: v.layout }); }} />}
      {dlg?.kind === 'borders' && <FieldsDialog title={t('Page Borders')} okLabel={t('OK')} onCancel={closeDlg}
        fields={[{ key: 'border', label: t('Setting'), value: design.border, type: 'select', options: Object.entries(BORDERS).map(([k, b]) => [k, t(b.label)]) }, { key: 'color', label: t('Color'), value: design.borderColor, type: 'color' }]}
        onOk={(v) => { setDlg(null); setDesign({ border: v.border, borderColor: v.color }); }} />}
      {dlg?.kind === 'hf' && <HeaderFooterDialog which={dlg.which} text={setup[dlg.which]} align={setup[`${dlg.which}Align`]} onCancel={closeDlg}
        onOk={(t, a) => { setDlg(null); setHF(dlg.which, t.trim(), a); ed.current?.focus({ preventScroll: true }); restoreSel(); }}
        onRemove={() => { setDlg(null); setHF(dlg.which, ''); }} />}

      <div className="wd-status" role="status" aria-live="off">
        <span>{t('Page {page} of {pages}', { page: counts.page, pages: counts.pages })}</span>
        <span>{t('{n, plural, one {# word} other {# words}}', { n: counts.words })}</span>
        <span className="hide-narrow">{t('{n, plural, one {# character} other {# characters}}', { n: counts.charsAll || 0 })}</span>
        {curStyle && <span className="hide-narrow">{t(curStyle.label)}</span>}
        {rv.track && <button type="button" className="wd-status-btn wd-status-text" onMouseDown={keep} onClick={toggleTrack}>{t('Track Changes: On')}</button>}
        {protMode !== 'none' && <span className="wd-status-text"><Lock size={12} /> {t(PROTECT_MODES[protMode])}</span>}
        {a11y.running && <button type="button" className="wd-status-btn wd-status-text" onMouseDown={keep} onClick={() => runA11y()}><AccessibilityIcon size={13} /> {a11y.issues.some((x) => x.level !== 'tip') ? t('Accessibility: Investigate') : t('Accessibility: Good to go')}</button>}
        <span className="grow" />
        <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={() => setFocusMode(true)} aria-label={t('Focus')} data-tip={t('Focus')}><Focus size={14} /></button>
        <span className="wd-status-views" role="group" aria-label={t('Views')}>
          <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={openReadMode} aria-label={t('Read Mode')} data-tip={t('Read Mode')}><BookOpen size={14} /></button>
          <button type="button" className={`wd-status-btn ${effMode === 'print' ? 'on' : ''}`} onMouseDown={keep} onClick={() => { if (narrow) setPhonePrint(true); setMode('print'); }} aria-label={t('Print Layout')} aria-pressed={effMode === 'print'} data-tip={t('Print Layout')}><FileText size={14} /></button>
          <button type="button" className={`wd-status-btn ${effMode === 'web' ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setPhonePrint(false); setMode(narrow ? 'print' : 'web'); }} aria-label={t('Web Layout')} aria-pressed={effMode === 'web'} data-tip={t('Web Layout')}><Globe size={14} /></button>
        </span>
        <button type="button" className={`wd-status-btn ${marks ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMarks(!marks)} aria-label={t('Show formatting marks')} aria-pressed={marks} data-tip={t('Formatting marks')}><Pilcrow size={14} /></button>
        <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.1) * 10) / 10))} aria-label={t('Zoom out')}><Minus size={14} /></button>
        <input type="range" className="wd-zoom" min="30" max="300" step="10" value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label={t('Zoom')} />
        <button type="button" className="wd-status-btn" onMouseDown={keep} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))} aria-label={t('Zoom in')}><span aria-hidden="true">+</span></button>
        <button type="button" className="wd-status-btn wd-zoom-val" onMouseDown={keep} onClick={() => setDlg({ kind: 'zoom' })} aria-label={t('Zoom {pct}%, choose the zoom level', { pct: Math.round(zoom * 100) })} data-tip={t('Zoom')}>{Math.round(zoom * 100)}%</button>
      </div>
      {/* Phones: a compact toolbar along the bottom (above the keyboard) in place of the ribbon; "More" opens the ribbon as a sheet. */}
      {narrow && !focusMode && (() => {
        const lock = blockedEdit();
        const AlignIcon = { center: AlignCenter, right: AlignRight, justify: AlignJustify }[align] || AlignLeft;
        const styleKnown = STYLES.some((s) => s.key === fmt.style);
        return (
          <div className="wd-mtb" role="toolbar" aria-label={t('Editing tools')}>
            <div className="wd-mtb-scroll">
              <Btn icon={Undo2} label={t('Undo')} onClick={undo} disabled={!histState.undo || !allowEdit(rv, 'history')} />
              <Btn icon={Redo2} label={t('Redo')} onClick={redo} disabled={!histState.redo || !allowEdit(rv, 'history')} />
              <span className="wd-mtb-sep" />
              <select className="wd-mtb-style" aria-label={t('Style')} value={styleKnown ? fmt.style : ''} disabled={lock}
                onChange={(e) => { if (e.target.value) setStyle(e.target.value); }}>
                {!styleKnown && <option value="">{t('Style')}</option>}
                {STYLES.map((s) => <option key={s.key} value={s.key}>{t(s.label)}</option>)}
              </select>
              <Btn icon={Bold} label={t('Bold')} active={fmt.bold} disabled={lock} onClick={() => exec('bold')} />
              <Btn icon={Italic} label={t('Italic')} active={fmt.italic} disabled={lock} onClick={() => exec('italic')} />
              <Btn icon={Underline} label={t('Underline')} active={fmt.underline} disabled={lock} onClick={() => exec('underline')} />
              <span className="wd-mtb-sep" />
              <Btn icon={List} label={t('Bullets')} active={fmt.ul} disabled={lock} onClick={() => listCmd(false)} />
              <Btn icon={ListOrdered} label={t('Numbering')} active={fmt.ol} disabled={lock} onClick={() => listCmd(true)} />
              <Drop id="malign" {...P} icon={AlignIcon} label={t('Align')} disabled={lock}>
                <MenuItem icon={AlignLeft} label={t('Align Left')} active={align === 'left'} onClick={() => { setMenu(null); exec('justifyLeft'); }} />
                <MenuItem icon={AlignCenter} label={t('Center')} active={align === 'center'} onClick={() => { setMenu(null); exec('justifyCenter'); }} />
                <MenuItem icon={AlignRight} label={t('Align Right')} active={align === 'right'} onClick={() => { setMenu(null); exec('justifyRight'); }} />
                <MenuItem icon={AlignJustify} label={t('Justify')} active={align === 'justify'} onClick={() => { setMenu(null); exec('justifyFull'); }} />
              </Drop>
              <span className="wd-mtb-sep" />
              <Btn icon={ImageIcon} label={t('Insert picture')} disabled={lock} onClick={() => { setMenu(null); restoreSel(); fileInput.current?.click(); }} />
              <div className="wd-drop" data-menu="mlink">
                <Btn icon={Link} label={t('Insert link')} disabled={lock} onClick={() => openLink('mlink')} />
                {linkForm('mlink')}
              </div>
              <Btn icon={Table} label={t('Insert table')} disabled={lock} onClick={() => { setMenu(null); restoreSel(); setDlg({ kind: 'table' }); }} />
              <div className="wd-drop" data-menu="mcomment">
                <Btn icon={MessageSquarePlus} label={t('Add comment')} onClick={() => openComment('mcomment')} />
                {commentForm('mcomment')}
              </div>
              <Btn icon={MessageSquare} label={t('Show Comments')} active={showComments} className="wd-mtb-comments" onClick={() => { setShowComments((v) => !v); setShowSel(false); setPane(null); setVw({ nav: false }); }} />
              <Btn icon={Search} label={t('Find')} onClick={() => { setMenu(null); openFind(false); }} />
            </div>
            <button type="button" className={`wd-btn wd-mtb-more ${msheet ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setMsheet((v) => !v); }}
              aria-expanded={msheet} aria-label={t('More tools')}>{msheet ? <ChevronsDown size={18} /> : <ChevronsUp size={18} />}<span>{t('More')}</span></button>
          </div>
        );
      })()}
    </div>
  );
}

/** Read-only view of a rich document, on the same page as the editor shows. */
export function RichDocView({ html, item, fallbackText = '', zoom = 1 }) {
  usePageCss();
  useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage);
  // Parsed and cleaned once per document, not on every hover or page count (long documents).
  const { setup, clean } = useMemo(() => { const d = splitDoc(html ?? docHtmlOf(item, fallbackText)); return { setup: d.setup, clean: sanitizeHtml(d.body) }; }, [html, item, fallbackText]);
  const pin = pageInches(setup);
  const mar = marginsOf(setup);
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
  const bodyRef = useRef(null);
  const [pages, setPages] = useState(1);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const z = zoom * fit;
    setPages(Math.max(1, Math.ceil((el.getBoundingClientRect().height / z + (mar[0] + mar[2]) * pxPerIn - 2) / (pin.h * pxPerIn))));
  }, [clean, zoom, fit, mar[0], mar[2], pin.h]); // eslint-disable-line react-hooks/exhaustive-deps
  // Word's list and heading numbers ("1.1", "(a)"), drawn with CSS counters.
  const numCss = useMemo(() => { if (typeof document === 'undefined') return ''; const tpl = document.createElement('template'); tpl.innerHTML = clean; return numberingCss(tpl.content); }, [clean]);
  const title = (item?.name || '').replace(/\.[^.]+$/, '');
  // Phones: the text reflows to the screen width at a readable size instead of a shrunken page.
  const narrow = useNarrow();
  // Comments: hovering or clicking highlighted text shows the comment (and its replies).
  const [cmt, setCmt] = useState(null);
  const commentAt = (target) => {
    const sp = target.closest?.('span.doc-comment[data-cid]');
    if (!sp || !bodyRef.current?.contains(sp)) return null;
    const { replies, resolved } = commentThread(setup, sp.dataset.cid, sp);
    const r = sp.getBoundingClientRect();
    const w = Math.min(320, window.innerWidth - 24);
    return { cid: sp.dataset.cid, author: sp.dataset.author || t('Comment'), at: Number(sp.dataset.at) || 0, text: sp.dataset.comment || '', replies, resolved,
      x: Math.max(12, Math.min(r.left, window.innerWidth - w - 12)), y: r.bottom + 6 + 160 > window.innerHeight ? Math.max(8, r.top - 6 - 160) : r.bottom + 6 };
  };
  useEffect(() => {
    if (!cmt) return undefined;
    // Escape here only closes the comment card (taken first, in the capture phase, so the preview stays open).
    const close = (e) => { if (e.type === 'keydown' && e.key !== 'Escape') return; if (e.type === 'keydown') e.preventDefault(); if (e.type === 'pointerdown' && e.target.closest?.('.wd-cmt-pop, span.doc-comment')) return; setCmt(null); };
    window.addEventListener('keydown', close, true);
    window.addEventListener('pointerdown', close, true);
    box.current?.addEventListener('scroll', close, { passive: true });
    const b = box.current;
    return () => { window.removeEventListener('keydown', close, true); window.removeEventListener('pointerdown', close, true); b?.removeEventListener('scroll', close); };
  }, [cmt]);
  useEffect(() => {
    // Highlighted comments can be reached with the keyboard too (Tab, then Enter shows the comment).
    bodyRef.current?.querySelectorAll('span.doc-comment[data-cid]').forEach((sp) => { sp.tabIndex = 0; sp.setAttribute('role', 'button'); sp.setAttribute('aria-label', t('Comment by {name}: {text}', { name: sp.dataset.author || t('someone'), text: sp.dataset.comment || '' })); });
  }, [clean]);
  const onClick = (e) => {
    const c = commentAt(e.target);
    if (c) { setCmt((cur) => (cur?.cid === c.cid ? null : c)); return; }
    const a = e.target.closest?.('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    try { bodyRef.current?.querySelector(`#${CSS.escape(a.getAttribute('href').slice(1))}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* bad id */ }
  };
  return (
    <div className={`wd-canvas readonly${narrow ? ' mode-web wd-narrow' : ''}`} ref={box} tabIndex={0} role="region" aria-label={t('Document')}>
      <div className="wd-page" style={{ '--wd-pw': `${pin.w * pxPerIn}px`, '--wd-ph': `${pin.h * pxPerIn}px`, zoom: narrow ? 1 : zoom * fit, padding: `${mar[0]}in ${mar[1]}in ${mar[2]}in ${mar[3]}in`, minHeight: narrow ? undefined : `${pin.h * pxPerIn * pages}px`, ...designVars(setup.design, setup.text), ...(setup.design.pageColor ? { backgroundColor: setup.design.pageColor } : {}) }}>
        {numCss && <style>{numCss}</style>}
        {!narrow && <PageDecor design={setup.design} pages={pages} pin={pin} />}
        {narrow && setup.header && <div className="wd-hf-flow" style={{ textAlign: setup.headerAlign }}>{hfFill(setup.header, { page: 1, pages, title })}</div>}
        {!narrow && <PageHF setup={setup} mar={mar} pages={pages} pin={pin} title={title} />}
        <div className={`wd-body ${designClass(setup.design)}${setup.hyphenate ? ' hyph' : ''}`} lang={setup.review.lang} style={columnStyle(setup)} ref={bodyRef} onClick={onClick}
          onMouseOver={(e) => { const c = commentAt(e.target); if (c && cmt?.cid !== c.cid) setCmt(c); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { const c = commentAt(e.target); if (c) { e.preventDefault(); setCmt((cur) => (cur?.cid === c.cid ? null : c)); } } }}
          dangerouslySetInnerHTML={{ __html: clean }} />
        {narrow && setup.footer && <div className="wd-hf-flow" style={{ textAlign: setup.footerAlign }}>{hfFill(setup.footer, { page: pages, pages, title })}</div>}
      </div>
      {cmt && (
        <div className="wd-cmt-pop" role="dialog" aria-label={t('Comment by {name}', { name: cmt.author || t('Unknown') })} style={{ left: cmt.x, top: cmt.y }} onMouseLeave={() => setCmt(null)}>
          <strong>{cmt.author}{cmt.resolved ? ` (${t('resolved')})` : ''}</strong>
          {cmt.at > 0 && <small>{new Date(cmt.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>}
          <div>{cmt.text}</div>
          {cmt.replies.map((rp, i) => <div key={i} className="wd-cmt-reply"><strong>{rp.a}</strong><div>{rp.t}</div></div>)}
        </div>
      )}
    </div>
  );
}
