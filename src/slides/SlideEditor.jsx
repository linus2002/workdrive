import { Fragment, createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  ClipboardPaste, Scissors, Copy, Paintbrush, Undo2, Redo2, Bold, Italic, Underline, Strikethrough, Baseline, Highlighter, RemoveFormatting,
  CaseSensitive, AArrowUp, AArrowDown, List, ListOrdered, IndentDecrease, IndentIncrease, ChevronsUpDown, AlignLeft, AlignCenter, AlignRight,
  AlignJustify, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, Shapes, Layers, Sparkles, PaintBucket, PenLine,
  Search, Replace, MousePointer2, Plus, LayoutTemplate, RotateCcw, Image as ImageIcon, Type, Table, Omega, Palette as PaletteIcon, Ratio,
  Play, MonitorPlay, EyeOff, Eye, Maximize, StickyNote, LayoutGrid, Square, FileDown, Printer, Save, X, ChevronDown,
  ChevronUp, ChevronLeft, ChevronRight, Trash2, CopyPlus, ArrowUpToLine, ArrowDownToLine, BringToFront, SendToBack, AlignStartVertical,
  AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, RotateCw, FlipHorizontal2, FlipVertical2,
  Minus, Wand2, SlidersHorizontal, PanelRight, ArrowUp, ArrowDown, Ban, Link2, Eraser, Crosshair, MessageSquare, MessageSquarePlus,
  SpellCheck, BookA, Accessibility, Video, Music, ChartColumn, Network, Smile, Hash, CalendarDays, FolderPlus, Pencil, Timer, Presentation,
  BookOpen, NotebookText, ListTree, Contrast, ListChecks, Users, Captions, PanelBottom, ALargeSmall, Play as PlayIcon,
  Group as GroupIcon, Ungroup, Combine, Crop, SunMedium, Droplet, Grid2x2, TableCellsMerge, TableCellsSplit, Columns3, ArrowLeftToLine, ArrowRightToLine, ListPlus, ArrowRightLeft, MousePointerClick, Sigma, Monitor, Disc, Mic, Film, BadgeCheck, Captions as CaptionsIcon, Box as BoxIcon, ZoomIn as ZoomIcon, Lasso, History, GitCompare, Languages, Globe, ArrowDownUp, Columns2,
  MoreHorizontal,
} from 'lucide-react';
import { keep, menuKeys, Btn, Drop, MenuItem, Palette, Combo, useMenuDismiss, useMenuPlacement, useF6Regions, useDrags, onDrag, offDrag } from '../editor/ribbon';
import { Group, useRibbonFold, ConfirmDialog, useScrollHints, useEditorCss, usePhone, isPhone, useKeyboardInset, tc } from './editorUi';
import { useMediaSrc, mediaUrl, mediaBlob, isMediaRef, putMedia, persistDeckMedia, releaseMedia, loadAll } from './media';
import { setClip, getClip } from './clipboard';
import { createHistory } from './history';
import { diffDeck, applyDeckOps, MASTER, bigDataUrls, moveDataUrls } from './collab';
import { smartArtShapes, resizeDeck, resizeGroup, dragBox, cropRotated, lineEnds, moveLineEnd } from './convert';
import { checkPackage } from './pptxCheck';
import { shiftListLevels } from './pptx';
import { pointOnText, defaultCaret } from './textCaret';
import { imageToDataUrl } from '../editor/images';
import { sanitizeHtml, htmlToText } from '../editor/richText';
import { t, subscribeLanguage, activeLanguage, currentLocale } from '../i18n/core';
import { saveBlob } from '../utils/exporters';
import {
  SIZES, THEMES, LAYOUTS, PROMPT, GEOMS, TRANSITIONS, themeOf, themeDecor, textDefaults, geomPath, newSlide, applyLayout, layoutShapes, uid, freshShapes, copySlide, fileLayouts, FILE_LAYOUT,
  normalizeDeck, cloneDeck, deckToPptx, shapeText, linesToHtml, deckToSlides, pptxToDeck,
} from './deck';
import {
  variantsOf, bgCss, validBg, validHf, hfShapes, sectionRanges, inkPath, thinPoints, inkShape, inkHit, embedUrl, onlineVideoSrc, validUrl, validShow, safeMediaSrc,
  showOrder, clock, accessibilityIssues, outlineOf, liveFields,
} from './extras';
import { HeaderFooterDialog, LinkDialog, BackgroundPane, SetUpShowDialog, CustomShowsDialog, CommentsPane, RehearseBar, CustomColorsDialog, CustomFontsDialog, FONT_PAIRS } from './slideTools';
import { svgToPng, SmartArtDialog, smartArt, IconSvg, ICON_NAMES, FieldsDialog } from '../editor/insertTools';
import { SpellingPane, ThesaurusPane, AccessibilityPane } from '../editor/reviewDocUI';
import { wordsIn, isKnown, suggest } from '../sheet/review';
import { recognizeShape, pointInPoly } from '../sheet/ink';
import { ACTIONS, actionTarget, TEXT_DIRS, textDirCss, columnsCss, fontsUsed, replaceFont, compareDecks, designIdeas } from './more';
import { EquationDialog, eqHtml, MODELS, Shell } from '../editor/insertTools';
import {
  effectFilter, effectCss, innerShadow, textEffectCss, pictureFilter, cropImgStyle, cropToRatio, fullBox, validFill, scalePath, inches, fromInches,
  SHADOWS, GLOW_SIZES, SOFT_SIZES, RECOLORS, PICTURE_STYLES, MERGE_OPS, groupMembers, expandGroups, groupShapes, ungroupShapes,
} from './format';
import { FormatPane, SelectionPane, SizeBox } from './formatUI';
import { ChartView, SmartArtView, graphicElement, ChartDataDialog, SmartArtTextDialog, CHART_SVG_CSS, CHART_PALETTES, paletteColors, transposeCsv } from './graphics';
import { CHART_KINDS } from '../sheet/charts';
import { dirsOf, DIR_LABEL, SOUNDS, transitionVars, playSound, morphPairs, morphCss } from './transitions';
import { SMARTART } from '../editor/insertTools';
import { TABLE_STYLES, TABLE_OPTIONS, TABLE_CSS, NEW_TABLE_CLASS, gridOf, posOf, insertRow, insertCol, deleteRows, deleteCols, mergeCells, splitCell, distribute as distributeTable, setBorders } from './table';

import { EFFECTS, STARTS, makeAnim, animId, buildSequence, sequenceCss, sequenceLength, paraCount, markParas, triggerMap } from './anim';
import { AnimationPane, EffectGallery, EffectTile, SecondsBox, shapeLabel } from './animUI';
// Phone layout (compact toolbar, bottom sheets, slide show by touch): every rule is inside a phone-only media query.
import '../styles/mobile-slides.css';

const FONTS = ['Aptos', 'Aptos Display', 'Arial', 'Arial Black', 'Calibri', 'Cambria', 'Century Gothic', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Segoe UI Semibold', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const SIZES_PT = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
const HIGHLIGHTS = ['#FFFF00', '#00FF00', '#00FFFF', '#FF00FF', '#FF0000', '#0000FF', '#C0C0C0'];
const QUICK_STYLES = [
  { name: 'Colored Fill - Blue', fill: '#156082', line: { color: '#0E4560', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Orange', fill: '#E97132', line: { color: '#B5531F', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Green', fill: '#196B24', line: { color: '#114A19', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Purple', fill: '#A02B93', line: { color: '#721E69', w: 1 }, color: '#FFFFFF' },
  { name: 'Subtle Fill - Blue', fill: '#C0E4F5', line: { color: '#156082', w: 1 }, color: '#0E2841' },
  { name: 'Subtle Fill - Orange', fill: '#FBE2D5', line: { color: '#E97132', w: 1 }, color: '#7C2D12' },
  { name: 'Outline - Blue', fill: 'none', line: { color: '#156082', w: 2 }, color: '#156082' },
  { name: 'Intense - Dark', fill: '#0E2841', line: 'none', color: '#FFFFFF', shadow: true },
];
const SYMBOLS = ['©', '®', '™', '€', '£', '¥', '°', '±', '×', '÷', '≠', '≤', '≥', '∞', '•', '…', '—', '→', '←', '↑', '↓', '✓', '✗', '★', '♥', '½', 'α', 'β', 'π', 'Σ', 'Ω', 'µ'];
const WORDART_STYLES = [
  { cls: 'wa-1', label: 'Fill: Blue, Shadow' }, { cls: 'wa-2', label: 'Fill: White, Outline: Orange' }, { cls: 'wa-3', label: 'Gradient Fill: Blue' },
  { cls: 'wa-4', label: 'Fill: Orange, Glow' }, { cls: 'wa-5', label: 'Fill: Black, Offset Shadow' }, { cls: 'wa-6', label: 'Outline: Purple' },
];
const A11Y_WHY = {
  'Missing alternative text': 'Alt text helps people who can’t see the screen understand what’s in pictures and videos.',
  'Missing slide title': 'People who use screen readers move between slides by their titles.',
  'Duplicate slide title': 'Slides with the same title are hard to tell apart when moving between them.',
  'Hard-to-read text contrast': 'Text needs enough contrast with what is behind it to be read easily.',
  'Slide without speaker notes': 'Notes help you present, and help people who read the slides afterwards.',
};
const SHAPE_GALLERY = [['line', 'Line'], ['arrow', 'Line Arrow'], ['textbox', 'Text Box'], ...Object.entries(GEOMS)];
/** An error for a toast, in the app's language: a ZipError's template, a message the catalog knows, or `fallback`. */
const errText = (err, fallback) => (err?.template ? t(err.template, err.vars) : t(err?.message || fallback));
/** Text for a slide's html (a translated string may hold &, < or >). */
const escHtml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Video and audio files are kept as separate media files; this is the largest one accepted. */
const MAX_MEDIA_FILE = 100 * 1024 * 1024; // per video / audio file (the whole deck is built in memory to save as .pptx)
const COLOR_NAMES = { '#000000': 'Black', '#7F7F7F': 'Gray', '#FFFFFF': 'White', '#E00000': 'Red', '#FF8C00': 'Orange', '#FFF100': 'Yellow', '#0F8A3C': 'Green', '#00B0F0': 'Light Blue', '#1F4E99': 'Blue', '#7030A0': 'Purple', '#404040': 'Dark Gray', '#00FF00': 'Bright Green', '#00FFFF': 'Turquoise', '#FF00FF': 'Pink', '#7FBA00': 'Lime' };
/** Commands this version doesn't have: they say so instead of doing nothing. */
const NOT_AVAILABLE = {
  inkText: 'Ink to Text', inkMath: 'Ink to Math', stock: 'Stock Images', online: 'Present Online', camera: 'Cameo (camera recording)', password: 'Encrypt with Password', notesMaster: 'Notes Master', handoutMaster: 'Handout Master',
};

/* ---------------- Rendering ---------------- */

let cssAdded = false;
export const SLIDE_CSS = `
.pp-slide-view{position:relative;overflow:hidden;font-family:Aptos,Calibri,'Segoe UI',Arial,sans-serif;color:#000;}
.pp-shape{position:absolute;box-sizing:border-box;}
.pp-geom{position:absolute;inset:0;box-sizing:border-box;}
.pp-text{position:absolute;inset:0;display:flex;flex-direction:column;padding:4.8px 9.6px;box-sizing:border-box;line-height:1.12;overflow-wrap:break-word;outline:none;white-space:pre-wrap;}
.pp-text>*{flex:none;}
.pp-text p{margin:0;}
.pp-text ul,.pp-text ol{margin:0;padding-left:1.15em;}
.pp-text li{margin:0 0 0.25em;}
.pp-text ul ul,.pp-text ol ol{padding-left:1.1em;font-size:0.86em;}
.pp-text table{border-collapse:collapse;width:100%;table-layout:fixed;}
.pp-text td,.pp-text th{border:1px solid currentColor;padding:2px 6px;vertical-align:top;}
.pp-text th{font-weight:bold;}
.pp-prompt{color:#7f7f7f !important;}
.pp-text img{max-width:100%;}
.pp-text a{color:inherit;text-decoration:underline;}
.pp-text.wa-1{color:#156082 !important;text-shadow:2px 3px 4px rgba(0,0,0,.35);}
.pp-text.wa-2{color:#fff !important;-webkit-text-stroke:1.5px #E97132;}
.pp-text.wa-3{background:linear-gradient(180deg,#59a7dd,#0E4560);-webkit-background-clip:text;background-clip:text;color:transparent !important;}
.pp-text.wa-4{color:#E97132 !important;text-shadow:0 0 10px rgba(233,113,50,.7);}
.pp-text.wa-5{color:#000 !important;text-shadow:4px 4px 0 #bfbfbf;}
.pp-text.wa-6{color:transparent !important;-webkit-text-stroke:1.5px #A02B93;}
.pp-text[class*='wa-'] *{color:inherit !important;}
.pp-text.wa-3 *{color:transparent !important;}
${TABLE_CSS}
${CHART_SVG_CSS}
.pp-media{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:#1f1f1f;color:#fff;font:600 16px Aptos,Calibri,sans-serif;overflow:hidden;}
.pp-media.audio{background:#f3f3f3;color:#333;border-radius:50%;}
.pp-media video,.pp-media iframe{width:100%;height:100%;border:0;background:#000;}
.pp-media audio{width:94%;}
.pp-media small{font-weight:400;opacity:.75;font-size:12px;max-width:90%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
`;
function useSlideCss() {
  useEffect(() => {
    if (cssAdded || document.getElementById('pp-slide-css')) { cssAdded = true; return; }
    const st = document.createElement('style');
    st.id = 'pp-slide-css';
    st.textContent = SLIDE_CSS;
    document.head.appendChild(st);
    cssAdded = true;
  }, []);
}

const darker = (hex, k = 0.72) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#0E4560';
  const n = parseInt(m[1], 16);
  const ch = (s) => Math.round(((n >> s) & 255) * k);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
const dashOf = (l) => (l?.dash === 'dash' ? '8 5' : l?.dash === 'dot' ? '2 4' : undefined);

/** Crop to Shape: the picture clipped to a shape's outline. */
function maskClip(s) {
  if (!s.mask || s.mask === 'rect') return undefined;
  if (s.mask === 'ellipse') return 'ellipse(50% 50% at 50% 50%)';
  if (s.mask === 'roundRect') return `inset(0 round ${Math.round(Math.min(s.w, s.h) * 0.17)}px)`;
  const d = geomPath(s.mask);
  return d ? `path('${scalePath(d, s.w, s.h)}')` : undefined;
}

/** The presentation a slide belongs to (Slide Zoom shapes draw another slide of it). */
const DeckCtx = createContext(null);

/**
 * The label of an object kept from an opened .pptx, in the app's language. The file keeps the English label it was
 * read with ("Chart: Sales", "Picture (EMF)", "SmartArt graphic"), so decks opened before still translate.
 */
export function extLabel(label) {
  const l = String(label || '');
  if (!l) return t('Object');
  const chart = /^Chart: ([^]*)$/.exec(l);
  if (chart) return t('Chart: {title}', { title: chart[1] });
  if (l === 'Picture (over 50 MB)') return t(l);
  const pic = /^Picture \(([^)]+)\)$/.exec(l);
  if (pic) return t('Picture ({type})', { type: pic[1] });
  return t(l);
}

/** A table's rows and columns, from its html (null when the html holds no table). */
export function tableSize(html) {
  if (!/<table\b/i.test(html || '')) return null;
  const rows = String(html).match(/<tr\b[^>]*>[^]*?<\/tr>/gi) || [];
  const cols = Math.max(0, ...rows.map((r) => (r.match(/<t[dh]\b[^>]*>/gi) || []).reduce((n, c) => n + Math.max(1, Number(/colspan\s*=\s*["']?(\d+)/i.exec(c)?.[1]) || 1), 0)));
  return { rows: rows.length, cols };
}

/** What a screen reader hears for an object on the slide: its kind and its text or alt text. */
export function shapeAria(s) {
  const tbl = s.kind === 'text' || s.kind === 'shape' ? tableSize(s.html) : null;
  if (tbl) {
    const size = t('{r} rows, {c} columns', { r: tbl.rows, c: tbl.cols });
    return s.alt ? `${t('Table')}, ${size}: ${s.alt.slice(0, 160)}` : `${t('Table')}, ${size}`;
  }
  const kind = s.kind === 'image' ? t('Picture') : s.kind === 'media' ? (s.media === 'audio' ? t('Audio') : t('Video')) : s.kind === 'chart' ? t('Chart') : s.kind === 'smartart' ? 'SmartArt'
    : s.kind === 'line' ? t('Line') : s.kind === 'ink' ? t('Ink drawing') : s.kind === 'zoom' ? t('Slide Zoom') : s.kind === 'ext' ? extLabel(s.label) : s.ph === 'title' ? t('Title') : s.ph ? t('Placeholder') : s.kind === 'text' ? t('Text box') : t(GEOMS[s.geom] || 'Shape');
  const words = (s.kind === 'text' || s.kind === 'shape' ? shapeText(s).replace(/\s+/g, ' ').trim() : '') || s.alt || s.title || (s.kind === 'chart' ? s.chart?.title : '') || '';
  return words ? `${kind}: ${words.slice(0, 160)}` : kind;
}

/** Are a slide's formatted notes (from the opened file) still the same words as its notes? */
const notesFormatted = (sl) => htmlToText(sl.notesHtml || '').replace(/\s+/g, ' ').trim() === String(sl.notes || '').replace(/\s+/g, ' ').trim();
/** Pictures embedded as data: URLs larger than this go to the media store (shared decks stay small). */
const BIG_DATA_URL = 20000;
/** A co-editing change larger than this (characters) moves its embedded pictures to the media store first. */
const BIG_OPS = 400000;

function ShapeView({ shape: s, theme, prompts, editing, textRef, paras, live, fld }) {
  const deckOf = useContext(DeckCtx);
  // Shrink text on overflow: the text is drawn smaller (as PowerPoint does) until it fits the box.
  const fitRef = useRef(null);
  const [fitZ, setFitZ] = useState(1);
  const shrink = s.text?.fit === 'shrink' && !editing;
  useLayoutEffect(() => {
    const el = fitRef.current;
    if (!shrink || !el) { if (fitZ !== 1) setFitZ(1); return; }
    const fits = (z) => { el.style.width = `${100 / z}%`; el.style.height = `${100 / z}%`; return el.scrollHeight <= el.clientHeight + 1; };
    let z = 1;
    if (!fits(1)) { let lo = 0.25; let hi = 1; for (let n = 0; n < 7; n += 1) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; } z = lo; }
    fits(z);
    if (Math.abs(z - fitZ) > 0.005) setFitZ(z);
  }, [shrink, fitZ, s.html, s.w, s.h, s.text]);
  // Only stored / embedded media (and https pictures) are drawn, whatever the deck holds.
  // Video and audio are loaded only where they play (the show, a live view); the editor and thumbnails draw a
  // placeholder, so they don't hold whole video files in memory.
  const mediaSrc = useMediaSrc(s.kind === 'media' && (s.media === 'online' || !live) ? null : safeMediaSrc(s.kind === 'image' || s.kind === 'media' ? s.src : s.kind === 'ext' ? s.preview : null, { web: s.kind === 'image' }));
  const d = textDefaults(s, theme);
  const flip = s.flipH || s.flipV ? `scale(${s.flipH ? -1 : 1},${s.flipV ? -1 : 1})` : undefined;
  const style = { left: s.x, top: s.y, width: Math.max(1, s.w), height: Math.max(1, s.h), transform: s.rot ? `rotate(${s.rot}deg)` : undefined, filter: effectFilter(s) || undefined, ...effectCss(s) };
  const aria = { role: 'img', 'aria-label': shapeAria(s) };
  if (s.kind === 'ext') {
    // An object kept from the original .pptx: its chart, its preview picture, or a labelled placeholder.
    return (
      <div className="pp-shape" style={style} data-id={s.id} {...aria}>
        {s.chart && s.data ? <ChartView s={s} theme={theme} />
          : <div className="pp-ext">{mediaSrc && <img src={mediaSrc} alt="" draggable={false} />}{!mediaSrc && <><span>{extLabel(s.label)}</span><small>{t('Kept from the original file')}</small></>}</div>}
      </div>
    );
  }
  if (s.kind === 'zoom') {
    const zt = deckOf?.deck.slides.find((x) => x.id === s.slideId);
    const { w: W0, h: H0 } = SIZES[deckOf?.deck.size] || SIZES['16:9'];
    const l = s.line && s.line !== 'none' ? s.line : null;
    return (
      <div className="pp-shape pp-zoom" style={{ ...style, overflow: 'hidden', outline: l ? `${l.w}px solid ${l.color}` : undefined }} data-id={s.id} {...aria}>
        {zt && deckOf.depth < 1 ? <div style={{ transform: `scale(${s.w / W0})`, transformOrigin: '0 0', width: W0, height: H0, pointerEvents: 'none' }}><DeckCtx.Provider value={{ ...deckOf, depth: deckOf.depth + 1 }}><SlideView deck={deckOf.deck} slide={zt} /></DeckCtx.Provider></div>
          : <div className="pp-media"><span>{zt ? t('Slide Zoom') : t('Missing slide')}</span></div>}
      </div>
    );
  }
  if (s.kind === 'chart' || s.kind === 'smartart') {
    return <div className="pp-shape" style={style} data-id={s.id} {...aria}>{s.kind === 'chart' ? <ChartView s={s} theme={theme} /> : <SmartArtView s={s} />}</div>;
  }
  if (s.kind === 'ink') {
    const st = s.stroke || { pts: [] };
    return (
      <div className="pp-shape" style={style} data-id={s.id} {...aria}>
        <svg width="100%" height="100%" viewBox={`0 0 ${s.vw || s.w} ${s.vh || s.h}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, overflow: 'visible', transform: flip }} aria-hidden="true">
          <path d={inkPath(st.pts)} pathLength="1" fill="none" stroke={st.color} strokeWidth={st.w} strokeOpacity={st.pen === 'highlighter' ? 0.5 : 1} strokeLinecap={st.pen === 'highlighter' ? 'square' : 'round'} strokeLinejoin="round" />
        </svg>
      </div>
    );
  }
  if (s.kind === 'media') {
    const label = s.media === 'audio' ? t('Audio') : t('Video');
    return (
      <div className="pp-shape" style={style} data-id={s.id} {...(live ? {} : aria)}>
        <div className={`pp-media ${s.media === 'audio' ? 'audio' : ''}`}>
          {live && s.media === 'online' && embedUrl(s.src) ? <iframe src={embedUrl(s.src)} title={s.alt || s.title || t('Online video')} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" referrerPolicy="strict-origin-when-cross-origin" />
            : live && s.media === 'video' ? <video src={mediaSrc || undefined} controls autoPlay={!!s.autoplay} aria-label={s.alt || s.title} />
              : live && s.media === 'audio' ? <audio src={mediaSrc || undefined} controls autoPlay={!!s.autoplay} aria-label={s.alt || s.title} />
                : live && s.media === 'online' && s.src ? <a className="pp-video-link" href={s.src} target="_blank" rel="noopener noreferrer"><PlayIcon size={Math.min(56, s.h / 3)} aria-hidden="true" /><span>{t('Open video')}</span><small>{(() => { try { return new URL(s.src).hostname; } catch { return ''; } })()}</small></a>
                : <><PlayIcon size={Math.min(56, s.h / 3)} aria-hidden="true" />{s.media !== 'audio' && <span>{s.media === 'online' ? t('Online video') : label}</span>}{s.media !== 'audio' && <small>{s.title}</small>}</>}
        </div>
      </div>
    );
  }
  if (s.kind === 'image') {
    const l = s.line && s.line !== 'none' ? s.line : null;
    return (
      <div className="pp-shape" style={style} data-id={s.id} {...aria}>
        <div className="pp-pic" style={{ position: 'absolute', inset: 0, overflow: 'hidden', clipPath: maskClip(s), border: l ? `${l.w}px ${l.dash === 'dot' ? 'dotted' : l.dash === 'dash' ? 'dashed' : 'solid'} ${l.color}` : undefined, boxSizing: 'border-box', borderRadius: s.mask === 'ellipse' ? '50%' : undefined }}>
          {mediaSrc ? <img src={mediaSrc} alt={s.alt || ''} draggable={false} style={{ display: 'block', transform: flip, filter: pictureFilter(s.adj) || undefined, ...cropImgStyle(s.crop) }} /> : <div style={{ position: 'absolute', inset: 0, background: '#eee' }} />}
        </div>
      </div>
    );
  }
  if (s.kind === 'line') {
    const l = s.line && s.line !== 'none' ? s.line : { color: theme.accent, w: 2 };
    const [x1, y1, x2, y2] = [s.flipH ? s.w : 0, s.flipV ? s.h : 0, s.flipH ? 0 : s.w, s.flipV ? 0 : s.h];
    const mid = `ah-${s.id}`;
    const arrow = s.arrow || (s.geom === 'arrow' ? 'end' : null);
    return (
      <div className="pp-shape" style={{ ...style, width: Math.max(1, s.w), height: Math.max(1, s.h), overflow: 'visible' }} data-id={s.id} {...aria}>
        <svg width={Math.max(1, s.w)} height={Math.max(1, s.h)} style={{ overflow: 'visible', position: 'absolute', left: 0, top: 0 }}>
          {arrow && <defs><marker id={mid} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill={l.color} /></marker></defs>}
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={l.color} strokeWidth={l.w || 2} strokeDasharray={dashOf(l)} markerEnd={arrow === 'end' || arrow === 'both' ? `url(#${mid})` : undefined} markerStart={arrow === 'start' || arrow === 'both' ? `url(#${mid})` : undefined} strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  const isText = s.kind === 'text';
  const vf = validFill(s.fill);
  const grad = vf?.type === 'gradient' ? vf : null;
  const fill = grad ? `url(#gf-${s.id})` : isText ? (vf && vf !== 'none' ? vf : 'transparent') : vf === 'none' ? 'transparent' : vf || theme.accent;
  const line = isText ? (s.line && s.line !== 'none' ? s.line : null) : s.line === 'none' ? null : s.line || { color: darker(theme.accent), w: 1 };
  const path = !isText && (s.path || geomPath(s.geom));
  const empty = !s.html || s.html === '<p><br></p>';
  const prompt = prompts && s.ph && empty && !editing;
  const textStyle = {
    fontFamily: `'${d.font}', Aptos, Calibri, sans-serif`, fontSize: `${d.size}pt`, color: d.color, textAlign: d.align,
    justifyContent: d.valign === 'middle' ? 'center' : d.valign === 'bottom' ? 'flex-end' : 'flex-start',
    fontWeight: d.b ? 700 : undefined, fontStyle: d.i ? 'italic' : undefined, textDecoration: d.u ? 'underline' : undefined,
    lineHeight: s.text?.lh || undefined, opacity: s.text?.muted ? 0.8 : undefined,
    ...(s.text?.padX != null || s.text?.padY != null ? { padding: `${s.text?.padY ?? 4.8}px ${s.text?.padX ?? 9.6}px` } : {}),
    ...(s.text?.wrap === false ? { whiteSpace: 'pre', overflowWrap: 'normal' } : {}),
    ...textEffectCss(s.text),
    ...textDirCss(s.text?.dir),
    ...columnsCss(s.text?.cols),
    ...(shrink && fitZ < 1 ? { width: `${100 / fitZ}%`, height: `${100 / fitZ}%`, transform: `scale(${fitZ})`, transformOrigin: '0 0' } : {}),
  };
  const viewHtml = paras ? markParas(s.html) : fld ? liveFields(s.html, fld.n, fld.date) : s.html || '';
  return (
    <div className="pp-shape" style={style} data-id={s.id} {...(editing ? {} : aria)}>
      {path ? (
        <svg className="pp-geom" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ transform: flip, overflow: 'visible' }}>
          {grad && <defs><linearGradient id={`gf-${s.id}`} gradientTransform={`rotate(${grad.angle - 90} 0.5 0.5)`}><stop offset="0" stopColor={grad.c1} /><stop offset="1" stopColor={grad.c2} /></linearGradient></defs>}
          <path d={path} fill={fill} stroke={line ? line.color : 'none'} strokeWidth={line ? line.w : 0} strokeDasharray={dashOf(line)} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="pp-geom" style={{ background: grad ? `linear-gradient(${grad.angle}deg, ${grad.c1}, ${grad.c2})` : fill, boxShadow: innerShadow(s), border: line ? `${line.w}px ${line.dash === 'dot' ? 'dotted' : line.dash === 'dash' ? 'dashed' : 'solid'} ${line.color}` : undefined, borderRadius: s.geom === 'ellipse' ? '50%' : s.geom === 'roundRect' ? Math.min(s.w, s.h) * 0.17 : undefined }} />
      )}
      {(isText || s.html || editing) && (editing ? (
        <div key="edit" ref={textRef} className={`pp-text pp-editing ${s.text?.wa || ''}`} style={textStyle} contentEditable suppressContentEditableWarning spellCheck role="textbox" aria-multiline="true" aria-label={t('Shape text')} />
      ) : prompt ? (
        <div key="prompt" className="pp-text pp-prompt" style={{ ...textStyle, color: undefined }}>{s.ph === 'body' ? <ul><li>{t(PROMPT.body)}</li></ul> : <p>{t(PROMPT[s.ph] || PROMPT.body)}</p>}</div>
      ) : (
        <div key="view" ref={fitRef} className={`pp-text ${s.text?.wa || ''}`} style={textStyle} dangerouslySetInnerHTML={{ __html: viewHtml }} />
      ))}
    </div>
  );
}

/** One slide drawn at its design size (callers scale it). */
export function SlideView({ deck, slide, prompts = false, editingId = null, textRef, animParas, live = false }) {
  const theme = themeOf(deck);
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  const today = new Date().toLocaleDateString(undefined, { dateStyle: 'long' });
  const hf = hfShapes(deck, slide, deck.slides.indexOf(slide), { w, h }, today);
  const fld = { n: deck.slides.indexOf(slide) + 1, date: today }; // slide number and date fields show live values
  const outer = useContext(DeckCtx);
  // Objects on the original file's master and layout (an opened .pptx), shown behind the slide's own.
  const layer = slide !== deck.master && slide.srcLayout && slide.srcPkg && slide.srcPkg === deck.pkg?.ref ? deck.layers?.[slide.srcLayout] : null;
  const bg = slide.bg || (slide !== deck.master ? deck.master?.bg || layer?.bg || null : null);
  useMediaSrc(bg?.type === 'image' ? bg.src : null); // re-render when a background picture has loaded
  return (
    <DeckCtx.Provider value={outer && outer.deck === deck ? outer : { deck, depth: 0 }}>
    <div className="pp-slide-view" style={{ width: w, height: h, ...bgCss(bg, theme), '--pp-accent': theme.accent, '--pp-accent2': theme.accent2 }}>
      {layer && !slide.hideGraphics && [...(layer.hideMaster ? [] : layer.master || []), ...(layer.layout || [])].filter((s) => !s.hidden).map((s) => <ShapeView key={s.id} shape={s} theme={theme} />)}
      {!slide.hideGraphics && themeDecor(theme, deck).map((s, i) => <ShapeView key={`deco${i}`} shape={{ ...s, id: `deco${i}` }} theme={theme} />)}
      {!slide.hideGraphics && slide !== deck.master && (deck.master?.shapes || []).filter((s) => !s.hidden).map((s) => <ShapeView key={`m-${s.id}`} shape={{ ...s, id: `m-${s.id}` }} theme={theme} live={live} />)}
      {hf.map((s) => <ShapeView key={s.id} shape={s} theme={theme} />)}
      {slide.shapes.filter((s) => !s.hidden).map((s) => <ShapeView key={s.id} shape={s} theme={theme} prompts={prompts} editing={editingId === s.id} textRef={editingId === s.id ? textRef : undefined} paras={!!animParas?.has(s.id)} live={live} fld={fld} />)}
    </div>
    </DeckCtx.Provider>
  );
}

function Thumb({ deck, slide, width, prompts = false }) {
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  const k = width / w;
  return (
    <div className="pp-thumb-box" style={{ width, height: h * k }} aria-hidden="true">
      <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: w, height: h, pointerEvents: 'none' }}><SlideView deck={deck} slide={slide} prompts={prompts} /></div>
    </div>
  );
}

/**
 * A slide in the slide rail. Big decks: drawn only once scrolled near (and kept), and drawn again only when that
 * slide (`rev`), the deck's look (`sig`), its number or the width changed, not on every change anywhere.
 */
const RailThumb = memo(function RailThumb({ deck, slide, width }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !ref.current) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: '600px 0px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  if (seen) return <Thumb deck={deck} slide={slide} width={width} />;
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  return <div ref={ref} className="pp-thumb-box" style={{ width, height: (h * width) / w }} aria-hidden="true" />;
}, (a, b) => a.rev === b.rev && a.sig === b.sig && a.width === b.width && a.n === b.n && a.slide.id === b.slide.id);
/** A short fingerprint of a string (FNV-1a), to notice that a slide changed. */
const fingerprint = (str) => { let x = 0x811c9dc5; for (let i = 0; i < str.length; i += 1) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193); } return `${str.length}:${x >>> 0}`; };

/* ---------------- HTML helpers for whole-shape formatting ---------------- */

function editHtml(html, fn) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  fn(doc.body);
  return sanitizeHtml(doc.body.innerHTML);
}
/**
 * Find & replace inside a shape's HTML. Text is matched per paragraph (or cell) across formatting changes — "Hel"
 * in bold and "lo" in italics is one match for "Hello" — so the count and the replacements agree.
 */
const FIND_BLOCK = /^(P|LI|TD|TH|DIV|H[1-6]|UL|OL|TABLE|TR|BODY)$/;
function textRuns(root) {
  const runs = [];
  let run = null; let lastBlock = null;
  const tw = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = tw.nextNode(); t; t = tw.nextNode()) {
    let b = t.parentNode;
    while (b && b !== root && !FIND_BLOCK.test(b.nodeName)) b = b.parentNode;
    if (!run || b !== lastBlock) { run = { nodes: [], text: '' }; runs.push(run); lastBlock = b; }
    run.nodes.push({ n: t, start: run.text.length });
    run.text += t.nodeValue;
  }
  return runs;
}
const findRe = (q, matchCase) => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
/** Matches in a shape's HTML ([{ run, a, b }] in document order). */
function matchesIn(root, re) {
  const out = [];
  textRuns(root).forEach((run) => { re.lastIndex = 0; for (let m = re.exec(run.text); m; m = re.exec(run.text)) { if (!m[0]) { re.lastIndex += 1; continue; } out.push({ run, a: m.index, b: m.index + m[0].length }); } });
  return out;
}
export function countInHtml(html, q, matchCase) {
  if (!q || !html) return 0;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return matchesIn(doc.body, findRe(q, matchCase)).length;
}
/** Replace match number `only` (or every match when only < 0); the new text takes the formatting where the match starts. */
function replaceInRoot(root, q, matchCase, repl, only = -1) {
  const list = matchesIn(root, findRe(q, matchCase));
  const pick = only < 0 ? list : list.slice(only, only + 1);
  for (const { run, a, b } of [...pick].reverse()) {
    let first = true;
    for (const { n, start } of run.nodes) {
      const end = start + n.nodeValue.length;
      if (end <= a || start >= b) continue;
      const from = Math.max(a, start) - start; const to = Math.min(b, end) - start;
      n.nodeValue = n.nodeValue.slice(0, from) + (first ? repl : '') + n.nodeValue.slice(to);
      first = false;
    }
  }
  return pick.length;
}
const stripProp = (root, prop) => root.querySelectorAll('[style]').forEach((el) => { el.style.removeProperty(prop); if (!el.getAttribute('style')) el.removeAttribute('style'); });
const unwrap = (root, sel) => root.querySelectorAll(sel).forEach((el) => el.replaceWith(...el.childNodes));
const caseOf = (mode, text) => {
  let out = ''; let start = true; let word = true;
  for (const c of text) {
    const L = /\p{L}/u.test(c);
    let n = c;
    if (mode === 'upper') n = c.toUpperCase(); else if (mode === 'lower') n = c.toLowerCase(); else if (mode === 'toggle') n = c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase();
    else if (mode === 'title') n = word ? c.toUpperCase() : c.toLowerCase(); else if (mode === 'sentence') n = L && start ? c.toUpperCase() : c.toLowerCase();
    if (n.length !== 1) n = c;
    out += n;
    if (L) { start = false; word = false; } else word = /[\s\-–—/(]/.test(c);
    if (/[.!?]/.test(c)) start = true;
  }
  return out;
};

/* ---------------- Slide show ---------------- */

/**
 * The slide show. mode: 'show' (full screen), 'reading' (in the window), 'presenter' (current and next slide, notes,
 * timer) or 'rehearse' (records how long each slide is shown; onTimings gets { slideId: seconds }).
 */
/** The Presenter View's audience window (kept across a remount). */
const audience = { win: null, closing: 0 };

/**
 * What Escape does in a slide show, one thing at a time: close the open menu ('menu') or slide grid ('grid'), else
 * put the pen / laser away ('tool'), else end the show ('finish').
 */
export function showEscapeStep({ menu, grid, tool }) {
  if (menu) return 'menu';
  if (grid) return 'grid';
  if (tool && tool !== 'arrow') return 'tool';
  return 'finish';
}

function SlideShow({ deck, start, here = false, onClose, mode = 'show', custom = null, onTimings, onNarration, onInk, subs = false }) {
  useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage); // the show's controls in a newly chosen language
  const drags = useDrags();
  useSlideCss();
  const settings = { ...validShow(deck.show), subs: validShow(deck.show).subs && subs };
  const [jumped, setJumped] = useState([]); // hidden slides the presenter jumped to (they join the show, as in PowerPoint)
  const order = useMemo(() => showOrder(deck, { custom, start: here ? start : null, extra: jumped }), [deck, start, here, custom, jumped]);
  const seqs = useMemo(() => deck.slides.map((s) => buildSequence(s)), [deck]);
  const trigs = useMemo(() => deck.slides.map((s) => triggerMap(s)), [deck]);
  const [trig, setTrig] = useState({}); // trigger shape id → times clicked on this slide
  const first = (si) => (!settings.anims ? seqs[si]?.length || 0 : seqs[si]?.[0]?.auto ? 1 : 0);
  const trDur = (si) => (deck.slides[si]?.transition?.type && deck.slides[si].transition.type !== 'none' ? deck.slides[si].transition.dur || 0.6 : 0);
  const [at, setAt] = useState(() => { const p = Math.max(0, order.indexOf(start)); return { pos: p, step: first(order[p]), still: !settings.anims, offset: 0, n: 0 }; });
  const [prev, setPrev] = useState(null);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const phone = usePhone();
  const [idle, setIdle] = useState(false);
  const [tool, setTool] = useState('arrow'); // arrow | laser | pen | highlighter | eraser
  const [ink, setInk] = useState({}); // slide index → strokes drawn during the show
  const [live, setLive] = useState(null);
  const [laser, setLaser] = useState(null);
  const [screen, setScreen] = useState(null); // 'black' | 'white'
  const [grid, setGrid] = useState(false);
  const [toolMenu, setToolMenu] = useState(false);
  const [typed, setTyped] = useState('');
  const [clockNow, setClockNow] = useState(Date.now());
  const [rh, setRh] = useState({ slide: 0, total: 0, paused: false });
  const times = useRef({});
  const auto = mode === 'export' || settings.kiosk; // advance on their own (Export to Video, kiosk)
  const [caption, setCaption] = useState('');
  // Record: one narration clip per slide, from the microphone.
  const rec = useRef({ stream: null, recorder: null, chunks: [], slideId: null, clips: {} });
  const root = useRef(null);
  const stageEl = useRef(null);
  const { w, h } = SIZES[deck.size];
  const windowed = mode === 'reading';
  const presenter = mode === 'presenter';
  const areaW = presenter ? view.w * 0.62 - 40 : view.w;
  const areaH = presenter ? view.h - 220 : view.h - (windowed ? 84 : 0);
  const k = Math.max(0.05, Math.min(areaW / w, areaH / h));
  const { pos } = at;
  const ended = pos >= order.length;
  const si = order[pos];
  const cur = deck.slides[si];

  // Presenter View: the audience sees the slides in a separate window (same page, so it stays in step); the notes
  // stay here. When the browser blocks the window, the presenter view shows everything in one window as before.
  const [aud, setAud] = useState(null); // { win, root, w, h }
  const onKeyRef = useRef(null);
  useEffect(() => {
    if (mode !== 'presenter') return undefined;
    clearTimeout(audience.closing);
    let win = audience.win && !audience.win.closed ? audience.win : null;
    try { win = win || window.open('', 'wd-audience', 'popup=yes,width=1100,height=660'); } catch { win = null; }
    if (!win || !win.document) return undefined;
    audience.win = win;
    const d = win.document;
    d.title = t('Slide Show');
    d.head.replaceChildren(...[...document.querySelectorAll('style, link[rel="stylesheet"]')].map((n) => n.cloneNode(true)));
    d.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') || 'light');
    d.body.style.cssText = 'margin:0;background:#000;overflow:hidden;';
    d.body.replaceChildren();
    const root = d.createElement('div');
    d.body.appendChild(root);
    const size = () => setAud((a) => ({ ...(a || {}), win, root, w: win.innerWidth, h: win.innerHeight }));
    const key = (e) => onKeyRef.current?.(e);
    win.addEventListener('resize', size);
    win.addEventListener('keydown', key);
    const gone = () => setAud(null);
    win.addEventListener('pagehide', gone);
    size();
    return () => {
      win.removeEventListener('pagehide', gone); win.removeEventListener('resize', size); win.removeEventListener('keydown', key);
      // closed a moment later, so a remount (development) keeps the same window
      audience.closing = setTimeout(() => { try { audience.win?.close(); } catch { /* closed */ } audience.win = null; }, 80);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Presenter View: videos and audio play for the audience. Play, pause and seek on the presenter's (muted) copy
  // do the same in the audience window.
  useEffect(() => {
    const el = stageEl.current;
    if (mode !== 'presenter' || !aud?.root || !el) return undefined;
    const twin = (m) => {
      const id = m.closest('[data-id]')?.getAttribute('data-id');
      return id ? aud.root.querySelector(`[data-id="${CSS.escape(id)}"] video, [data-id="${CSS.escape(id)}"] audio`) : null;
    };
    const mute = () => el.querySelectorAll('video, audio').forEach((m) => { m.muted = true; });
    const on = (e) => {
      const m = e.target;
      if (!m || !/^(VIDEO|AUDIO)$/.test(m.tagName)) return;
      const t = twin(m);
      if (!t) return;
      if (Math.abs((t.currentTime || 0) - (m.currentTime || 0)) > 0.3) t.currentTime = m.currentTime;
      if (e.type === 'play') t.play?.().catch(() => {});
      if (e.type === 'pause') t.pause?.();
    };
    mute();
    const watch = new MutationObserver(mute);
    watch.observe(el, { childList: true, subtree: true });
    ['play', 'pause', 'seeked'].forEach((t) => el.addEventListener(t, on, true));
    return () => { watch.disconnect(); ['play', 'pause', 'seeked'].forEach((t) => el.removeEventListener(t, on, true)); };
  }, [mode, aud?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  const recordTime = () => { if ((mode === 'rehearse' || mode === 'record') && cur) times.current[cur.id] = Math.round(rh.slide); };
  const stopClip = () => new Promise((res) => {
    const r = rec.current;
    if (!r.recorder || r.recorder.state !== 'recording') { res(); return; }
    const id = r.slideId;
    r.recorder.onstop = () => { const blob = new Blob(r.chunks, { type: r.recorder.mimeType || 'audio/webm' }); if (blob.size) r.clips[id] = blob; res(); };
    r.recorder.stop();
  });
  const startClip = (slideId) => {
    const r = rec.current;
    if (!r.stream || typeof MediaRecorder === 'undefined') return;
    r.chunks = []; r.slideId = slideId;
    r.recorder = new MediaRecorder(r.stream);
    r.recorder.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    r.recorder.start();
  };
  const toSlide = (p, back, ord = order) => { // ord: the order with a just-jumped-to hidden slide in it
    let n = Math.max(0, Math.min(ord.length, p));
    if (n === ord.length && (settings.loop || settings.kiosk) && mode !== 'rehearse' && mode !== 'record' && mode !== 'export') n = 0;
    if (n === at.pos && ord === order) return;
    recordTime();
    if (n < ord.length) setPrev({ i: order[at.pos] ?? null, key: Date.now(), dir: back ? -1 : 1 });
    const s2 = ord[n];
    setAt((a) => ({ pos: n, step: back || !settings.anims ? seqs[s2]?.length || 0 : first(s2), still: !!back || !settings.anims, offset: back ? 0 : trDur(s2), n: a.n + 1 }));
    if (!back) playSound(deck.slides[s2]?.transition?.sound);
    setRh((r) => ({ ...r, slide: 0 }));
    setTrig({});
    if (mode === 'record') stopClip().then(() => { if (n < ord.length) startClip(deck.slides[ord[n]].id); });
  };
  /** Go to slide index n (a typed number, a link, a zoom): a hidden slide is shown too, and joins the show's order. */
  const jumpTo = (n) => {
    if (!(n >= 0 && n < deck.slides.length)) return;
    const p = order.indexOf(n);
    if (p >= 0) { toSlide(p, p < pos); return; }
    if (custom) return; // a custom show plays its own slides
    const ext = [...jumped, n];
    const ord = showOrder(deck, { start: here ? start : null, extra: ext });
    const q = ord.indexOf(n);
    if (q < 0) return;
    setJumped(ext);
    toSlide(q, q <= pos, ord);
  };
  const next = () => {
    setScreen(null);
    if (!ended && at.step < (seqs[si]?.length || 0)) {
      playSound(seqs[si][at.step]?.items.find((it) => it.anim.sound)?.anim.sound);
      setAt((a) => ({ ...a, step: a.step + 1, still: false, offset: 0, n: a.n + 1 }));
      return;
    }
    if (ended) finish(); else toSlide(pos + 1);
  };
  const back = () => {
    setScreen(null);
    if (!ended && at.step > first(si)) { setAt((a) => ({ ...a, step: a.step - 1, still: true, offset: 0, n: a.n + 1 })); return; }
    toSlide(pos - 1, true);
  };
  const finishing = useRef(false);
  const finish = async () => {
    if (finishing.current) return; // Esc leaving fullscreen and the End button can both arrive
    finishing.current = true;
    if (mode === 'rehearse') { recordTime(); onTimings?.({ ...times.current }, Math.round(rh.total)); }
    if (mode === 'record') {
      recordTime();
      await stopClip();
      rec.current.stream?.getTracks().forEach((t) => t.stop());
      onNarration?.({ ...rec.current.clips }, { ...times.current });
    }
    // Pen and highlighter ink: the editor asks whether to keep it on the slides (as PowerPoint asks).
    const drawn = Object.entries(ink).filter(([, list]) => list.length);
    if (drawn.length && onInk && mode !== 'export') onInk(Object.fromEntries(drawn.map(([i, list]) => [deck.slides[i].id, list])));
    onClose();
  };
  // The fullscreen listener is set up once; it calls the current finish (with this moment's timings and ink).
  const finishRef = useRef(finish);
  finishRef.current = finish;
  // A menu (pen / laser tools) or the slide grid open: Escape closes that first, the show only on the next Escape.
  const openRef = useRef(null);
  openRef.current = { menu: toolMenu, grid };
  const closeOpen = (step) => { if (step === 'menu') setToolMenu(false); else if (step === 'grid') setGrid(false); };
  // Record: ask for the microphone and start the first clip.
  useEffect(() => {
    if (mode !== 'record') return undefined;
    let dead = false;
    const r = rec.current;
    navigator.mediaDevices?.getUserMedia?.({ audio: true }).then((st) => { if (dead) { st.getTracks().forEach((t) => t.stop()); return; } r.stream = st; startClip(deck.slides[order[at.pos]]?.id); })
      .catch(() => { r.stream = null; });
    return () => { dead = true; r.stream?.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Narration recorded for a slide plays when the slide appears.
  useEffect(() => {
    if (mode === 'record' || !settings.narr || !cur?.narration || ended) return undefined;
    // narration is a stored reference (wdmedia:…), not a playable URL: resolve it to a Blob first (as Export to Video does).
    let dead = false;
    let a = null;
    let url = '';
    const src = cur.narration;
    (isMediaRef(src) ? mediaBlob(src) : Promise.resolve(null)).then((blob) => {
      if (dead) return;
      if (isMediaRef(src) && !blob) { console.warn('Slide show: narration could not be loaded', src); return; }
      if (blob) url = URL.createObjectURL(blob);
      a = new Audio(url || src);
      a.play().catch((err) => console.warn('Slide show: narration could not be played', err));
    }).catch((err) => console.warn('Slide show: narration could not be loaded', err));
    return () => { dead = true; a?.pause(); if (url) URL.revokeObjectURL(url); };
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps
  // Live subtitles (Slide Show → Always Use Subtitles): the browser's speech recognition.
  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!settings.subs || !SR) return undefined;
    const r = new SR();
    r.continuous = true; r.interimResults = true; r.lang = navigator.language || 'en-US';
    let alive = true;
    r.onresult = (e) => { const last = e.results[e.results.length - 1]; setCaption(last[0].transcript); };
    r.onend = () => { if (alive) { try { r.start(); } catch { /* already running */ } } };
    try { r.start(); } catch { /* not allowed */ }
    return () => { alive = false; try { r.stop(); } catch { /* stopped */ } };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Export to Video and kiosk mode: play each click's animations, then move on.
  useEffect(() => {
    if (!auto || ended || grid) return undefined;
    if (at.step < (seqs[si]?.length || 0)) { const t = setTimeout(next, 1200); return () => clearTimeout(t); }
    return undefined;
  }, [at.n, pos]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = root.current;
    el?.focus();
    if (!windowed) el?.requestFullscreen?.().catch(() => {});
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight });
    // Esc leaves fullscreen: end the show the same way as its End button, so rehearsal timings, recorded narration
    // and the "keep your ink?" question aren't lost.
    // The browser leaves fullscreen on Esc by itself; with a menu or the slide grid open that Esc only closes it (the
    // show goes on in the window, and the next Esc ends it).
    const onFs = () => {
      if (windowed || document.fullscreenElement || !el?.isConnected) return;
      const step = showEscapeStep({ ...openRef.current, tool: 'arrow' }); // (the pen tool doesn't keep fullscreen)
      if (step !== 'finish') { closeOpen(step); el.focus(); return; } // (reads openRef; the setters never change)
      finishRef.current();
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => { window.removeEventListener('resize', onResize); document.removeEventListener('fullscreenchange', onFs); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!prev) return undefined; const t = setTimeout(() => setPrev(null), (cur?.transition?.dur || 0.6) * 1000 + 50); return () => clearTimeout(t); }, [prev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIdle(false); const t = setTimeout(() => setIdle(true), 2500); return () => clearTimeout(t); }, [pos]);
  // "Go to slide N": a slide number being typed is dropped on any move and after a short pause.
  useEffect(() => { setTyped(''); }, [at.n, pos]);
  useEffect(() => { if (!typed) return undefined; const t = setTimeout(() => setTyped(''), 3000); return () => clearTimeout(t); }, [typed]);
  // Slide timings: advance on their own after slide.transition.after seconds.
  useEffect(() => {
    const after = cur?.transition?.after ?? (auto ? 5 : null);
    if (ended && mode === 'export') { const t = setTimeout(finish, 800); return () => clearTimeout(t); }
    if (ended || mode === 'rehearse' || mode === 'record' || (!settings.timings && !auto) || after == null || grid || screen) return undefined;
    if (auto && at.step < (seqs[si]?.length || 0)) return undefined; // wait for the slide's animations first
    const t = setTimeout(() => toSlide(pos + 1), Math.max(0, after * 1000 + trDur(si) * 1000));
    return () => clearTimeout(t);
  }, [pos, grid, screen, at.step, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  // Timers for presenter view and rehearsal.
  useEffect(() => {
    if (mode !== 'presenter' && mode !== 'rehearse' && mode !== 'record') return undefined;
    const t = setInterval(() => {
      setClockNow(Date.now());
      setRh((r) => (r.paused ? r : { ...r, slide: r.slide + 0.5, total: r.total + 0.5 }));
    }, 500);
    return () => clearInterval(t);
  }, [mode]);

  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'F5') e.preventDefault();
    if (grid) { if (e.key === 'Escape' || e.key === '-') { e.preventDefault(); setGrid(false); } return; }
    // Enter or Space on a focused control (End show, the pen menu, Pause, Exit Reading View...) presses that control.
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a[href], input, textarea, select, [role=menuitem], [role=button]')) return;
    if (/^\d$/.test(e.key)) { setTyped((t) => (t + e.key).slice(-4)); return; }
    if (e.key === 'Enter' && typed) { e.preventDefault(); const n = Number(typed) - 1; setTyped(''); jumpTo(n); return; }
    const key = e.key.toLowerCase();
    if (screen && !['b', 'w', '.', ','].includes(key)) { e.preventDefault(); setScreen(null); return; }
    if ((e.ctrlKey || e.metaKey) && ['p', 'l', 'i', 'e', 'a'].includes(key)) { e.preventDefault(); setTool({ p: 'pen', l: 'laser', i: 'highlighter', e: 'eraser', a: 'arrow' }[key]); return; }
    if (key === 'e' && !e.ctrlKey) { e.preventDefault(); setInk((m) => ({ ...m, [si]: [] })); return; }
    if (key === 'b' || key === '.') { e.preventDefault(); setScreen((s) => (s === 'black' ? null : 'black')); return; }
    if (key === 'w' || key === ',') { e.preventDefault(); setScreen((s) => (s === 'white' ? null : 'white')); return; }
    if (key === 'g' || key === '-') { e.preventDefault(); setGrid(true); return; }
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N'].includes(e.key)) { e.preventDefault(); next(); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(e.key)) { e.preventDefault(); back(); }
    else if (e.key === 'Home') { e.preventDefault(); toSlide(0, true); } else if (e.key === 'End') { e.preventDefault(); toSlide(order.length - 1); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      const step = showEscapeStep({ menu: toolMenu, grid, tool });
      if (step === 'tool') setTool('arrow'); else if (step === 'finish') finish(); else closeOpen(step);
    }
  };
  // Pointer: links, ink and the laser.
  const toStage = (e) => { const r = stageEl.current.getBoundingClientRect(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
  const onDown = (e) => {
    if (e.button !== 0 || !stageEl.current?.contains(e.target) || ended) return;
    if (tool === 'pen' || tool === 'highlighter') {
      e.preventDefault();
      const stroke = { pts: [toStage(e)], color: tool === 'pen' ? settings.pen : '#FFF100', w: tool === 'pen' ? 3 : 18, hl: tool === 'highlighter' };
      setLive(stroke);
      const move = (ev) => { stroke.pts = [...stroke.pts, toStage(ev)]; setLive({ ...stroke }); };
      const up = () => { offDrag(drags, move, up); setLive(null); setInk((m) => ({ ...m, [si]: [...(m[si] || []), { ...stroke, pts: thinPoints(stroke.pts) }] })); };
      onDrag(drags, move, up);
    } else if (tool === 'eraser') {
      e.preventDefault();
      const erase = (ev) => { const [x, y] = toStage(ev); setInk((m) => ({ ...m, [si]: (m[si] || []).filter((st) => !st.pts.some(([px, py]) => Math.hypot(px - x, py - y) < 14 + st.w / 2)) })); };
      erase(e);
      const up = () => { offDrag(drags, erase, up); };
      onDrag(drags, erase, up);
    }
  };
  // Phones: swipe left / right for the next / previous slide; a tap on the left third of the screen goes back.
  const swipe = useRef(null);
  const onSwipeDown = (e) => { swipe.current = e.pointerType === 'touch' && tool === 'arrow' && !e.target.closest('.pp-show-bar, .pp-show-grid, .pp-show-menu, .pp-rehearse') ? { x: e.clientX, y: e.clientY } : null; };
  const onSwipeUp = (e) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const dx = e.clientX - s.x; const dy = e.clientY - s.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swipe.current = { swiped: true }; if (dx < 0) next(); else back(); }
  };
  const onClickShow = (e) => {
    if (swipe.current?.swiped) { swipe.current = null; return; }
    if (e.target.closest('.pp-show-bar, .pp-rehearse, .pp-pv-side, .pp-show-grid, .pp-show-menu, video, audio, iframe')) return;
    if (screen) { setScreen(null); return; }
    if (tool === 'pen' || tool === 'highlighter' || tool === 'eraser') return;
    const a = e.target.closest('a[href]');
    if (a) {
      e.preventDefault();
      const href = a.getAttribute('href') || '';
      const jump = /^#slide-(.+)$/.exec(href);
      if (jump) { jumpTo(deck.slides.findIndex((x) => x.id === jump[1])); return; }
      const u = href.startsWith('#') ? null : validUrl(href);
      if (u) window.open(u, '_blank', 'noopener');
      return;
    }
    const sid = e.target.closest('.pp-anim-on [data-id]')?.dataset.id;
    const sh = sid && cur?.shapes.find((s) => s.id === sid);
    // A trigger: clicking this object plays the animations set to start on its click.
    if (sid && trigs[si]?.has(sid)) {
      playSound(trigs[si].get(sid).find((a) => a.sound)?.sound);
      setTrig((t) => ({ ...t, [sid]: (t[sid] || 0) + 1 }));
      setAt((a) => ({ ...a, still: true, offset: 0, n: a.n + 1 }));
      return;
    }
    if (sh?.link?.url) { const u = validUrl(sh.link.url); if (u) window.open(u, '_blank', 'noopener'); return; }
    if (sh?.link?.action) { const tgt = actionTarget(sh.link.action, pos, order.length); if (tgt === 'end') finish(); else if (tgt != null) toSlide(tgt, tgt < pos); return; }
    if (sh?.kind === 'zoom') { jumpTo(deck.slides.findIndex((x) => x.id === sh.slideId)); return; }
    if (sh?.link?.slide) { jumpTo(deck.slides.findIndex((s) => s.id === sh.link.slide)); return; }
    if ((cur?.transition?.click === false || settings.kiosk || mode === 'export') && !ended) return;
    if (phone && !ended && pos > 0 && e.clientX < view.w * 0.3) { back(); return; }
    next();
  };
  const tr = cur?.transition || { type: 'none' };
  const animOf = (s2, step, still, offset, scope) => {
    const groups = seqs[s2] || [];
    const tm = trigs[s2] || new Map();
    if (!groups.length && !tm.size) return null;
    const tg = [...tm].map(([id, list]) => ({ id, groups: buildSequence(deck.slides[s2], { only: list, allAfter: true }) }));
    const paras = new Set([...groups, ...tg.flatMap((x) => x.groups)].flatMap((g) => g.items.filter((it) => it.para != null).map((it) => it.shape.id)));
    const trigCss = tg.map((x) => sequenceCss(x.groups, { pos: s2 === si && trig[x.id] ? 1 : 0, size: { w, h }, scope: `.${scope}` })).join('\n');
    return { css: `${sequenceCss(groups, { pos: step, still, offset, size: { w, h }, scope: `.${scope}` })}\n${trigCss}`, paras };
  };
  // Morph: shapes on both slides glide from their old place to the new one; the rest fade.
  const morph = tr.type === 'morph' && prev && prev.i != null ? morphPairs(deck.slides[prev.i], cur) : null;
  const trCls = `d-${tr.dir || dirsOf(tr.type)?.[0] || 'x'}`;
  const layer = (s2, cls, key, anim, scope, slideOverride, kk = k) => (
    <div key={key} className={`pp-show-slide ${cls} ${trCls}${/\bout\b/.test(cls) && (tr.type === 'uncover' || /in$/.test(tr.dir || '')) ? ' ontop' : ''}`}
      style={{ width: w * kk, height: h * kk, animationDuration: `${tr.dur || 0.6}s`, ...transitionVars(tr), '--tback': prev?.dir < 0 ? -1 : 1 }}>
      {anim && <style>{anim.css}</style>}
      {morph && /\bin\b/.test(cls) && <style>{morphCss(morph, tr.dur || 0.6, `.${scope}`)}</style>}
      <div key={`a${at.n}`} className={scope} style={{ transform: `scale(${kk})`, transformOrigin: '0 0', width: w, height: h }}><SlideView deck={deck} slide={slideOverride || deck.slides[s2]} animParas={anim?.paras} live /></div>
    </div>
  );
  const strokes = [...(ink[si] || []), ...(live ? [live] : [])];
  /** The slide as the audience sees it, at scale kk (the presenter's own stage gets the pointer tools). */
  const renderStage = (kk, main) => (ended ? <div className="pp-show-end">{t('End of slide show, click to exit.')}</div> : (
    <div className={`pp-show-stage tool-${tool}`} ref={main ? stageEl : undefined} style={{ width: w * kk, height: h * kk }} onPointerDown={main ? onDown : undefined}
      onPointerMove={main ? (e) => { if (tool === 'laser') { const [x, y] = toStage(e); setLaser({ x, y }); } } : undefined} onPointerLeave={main ? () => setLaser(null) : undefined}>
      {prev && prev.i != null && tr.type !== 'none' && layer(prev.i, `out t-${tr.type}`, `p${prev.key}`, animOf(prev.i, seqs[prev.i]?.length || 0, true, 0, 'pp-anim-prev'), 'pp-anim-prev', morph ? { ...deck.slides[prev.i], shapes: morph.removed } : null, kk)}
      {layer(si, prev && tr.type !== 'none' ? `in t-${tr.type} ${prev.dir < 0 ? 'back' : ''}` : '', `c${si}`, animOf(si, at.step, at.still, at.offset, 'pp-anim-on'), 'pp-anim-on', null, kk)}
      {strokes.length > 0 && (
        <svg className="pp-show-ink" viewBox={`0 0 ${w} ${h}`} width={w * kk} height={h * kk} aria-hidden="true">
          {strokes.map((st, i) => <path key={i} d={inkPath(st.pts)} stroke={st.color} strokeWidth={st.w} strokeOpacity={st.hl ? 0.45 : 1} fill="none" strokeLinecap={st.hl ? 'square' : 'round'} strokeLinejoin="round" />)}
        </svg>
      )}
      {tool === 'laser' && laser && <span className="pp-laser" style={{ left: laser.x * kk, top: laser.y * kk }} aria-hidden="true" />}
      {screen && <div className={`pp-show-screen ${screen}`} aria-label={screen === 'black' ? t('Black screen') : t('White screen')} />}
    </div>
  ));
  const stage = renderStage(k, true);
  onKeyRef.current = onKey;
  const toolBtn = (tl, label, I) => <button type="button" className={tool === tl ? 'on' : ''} onClick={() => { setTool(tl); setToolMenu(false); }} aria-pressed={tool === tl}><I size={15} /> {label}</button>;
  const bar = (
    <div className="pp-show-bar" role="toolbar" aria-label={t('Slide show controls')} onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={back} aria-label={t('Previous slide')}><ChevronLeft size={18} /></button>
      <span>{Math.min(pos + 1, order.length)} / {order.length}</span>
      <button type="button" onClick={next} aria-label={t('Next slide')}><ChevronRight size={18} /></button>
      <span className="pp-show-tools">
        <button type="button" onClick={() => setToolMenu(!toolMenu)} aria-label={t('Pen and laser pointer tools')} aria-expanded={toolMenu} className={tool !== 'arrow' ? 'on' : ''}><PenLine size={17} /></button>
        {toolMenu && (
          <div className="pp-show-menu" role="menu">
            {toolBtn('arrow', t('Arrow'), MousePointer2)}
            {toolBtn('laser', t('Laser Pointer'), Crosshair)}
            {toolBtn('pen', t('Pen'), PenLine)}
            {toolBtn('highlighter', t('Highlighter'), Highlighter)}
            {toolBtn('eraser', t('Eraser'), Eraser)}
            <button type="button" onClick={() => { setInk((m) => ({ ...m, [si]: [] })); setToolMenu(false); }}><Trash2 size={15} /> {t('Erase All Ink on Slide')}</button>
          </div>
        )}
      </span>
      <button type="button" onClick={() => setGrid(true)} aria-label={t('See all slides')}><LayoutGrid size={17} /></button>
      <button type="button" onClick={() => setScreen(screen ? null : 'black')} aria-label={t('Black or unblack screen')}><Square size={16} fill="currentColor" /></button>
      <button type="button" onClick={finish} aria-label={t('End show')}><X size={18} /></button>
    </div>
  );
  const gridView = grid && (
    <div className="pp-show-grid" role="dialog" aria-label={t('All slides')} onClick={(e) => e.stopPropagation()}>
      <div className="pp-show-grid-head"><strong>{t('All slides')}</strong><button type="button" onClick={() => setGrid(false)} aria-label={t('Close')}><X size={18} /></button></div>
      <div className="pp-show-grid-list">
        {order.map((s2, p) => (
          <button key={deck.slides[s2].id} type="button" className={p === pos ? 'on' : ''} autoFocus={p === Math.min(pos, order.length - 1)} onClick={() => { setGrid(false); toSlide(p, p < pos); }} aria-label={t('Slide {n}', { n: s2 + 1 })}>
            <RailThumb deck={deck} slide={deck.slides[s2]} width={220} n={s2} rev={0} sig="" /><span>{s2 + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
  if (presenter) {
    const nxt = deck.slides[order[pos + 1]];
    const ak = aud?.w ? Math.max(0.05, Math.min(aud.w / w, aud.h / h)) : 1;
    return createPortal(
      <div className={`pp-show pp-presenter tool-${tool}`} ref={root} tabIndex={-1} onKeyDown={onKey} role="dialog" aria-label={t('Presenter view')} onClick={onClickShow}>
        {aud?.root && createPortal(
          <div className={`pp-show tool-${tool}`} style={{ position: 'fixed', inset: 0, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClickShow} role="presentation">
            {renderStage(ak, false)}
            {!aud.win.document.fullscreenElement && <button type="button" className="pp-aud-fs" style={{ position: 'fixed', right: 12, bottom: 12, opacity: 0.7, background: '#222', color: '#fff', border: '1px solid #555', borderRadius: 4, padding: '6px 10px' }} onClick={(e) => { e.stopPropagation(); aud.win.document.documentElement.requestFullscreen?.().catch(() => {}); }}>{t('Full screen')}</button>}
          </div>, aud.root)}
        <div className="pp-pv-top" onClick={(e) => e.stopPropagation()}>
          <span className="pp-pv-timer" aria-label={t('Time presenting')}>{clock(rh.total)}</span>
          <button type="button" onClick={() => setRh((r) => ({ ...r, paused: !r.paused }))}>{rh.paused ? tc('Resume (continue)') : t('Pause')}</button>
          <button type="button" onClick={() => setRh({ slide: 0, total: 0, paused: false })}>{t('Reset')}</button>
          <span className="grow" />
          <span className="pp-pv-where" role="status">{aud?.root ? t('The audience sees the slides in the other window (move it to the projector).') : t('Pop-ups are blocked: the audience view is not open, so this window shows the slides.')}</span>
          <span>{new Date(clockNow).toLocaleTimeString(currentLocale(), { hour: 'numeric', minute: '2-digit' })}</span>
          <button type="button" onClick={finish}>{t('End Slide Show')}</button>
        </div>
        <div className="pp-pv-main">
          <div className="pp-pv-cur">{stage}{bar}</div>
          <div className="pp-pv-side" onClick={(e) => e.stopPropagation()}>
            <div className="pp-pv-label">{nxt ? t('Next slide') : t('End of slide show')}</div>
            {nxt ? <Thumb deck={deck} slide={nxt} width={Math.min(360, view.w * 0.3)} /> : <div className="pp-pv-endbox">{t('End of slide show')}</div>}
            <div className="pp-pv-label">{t('Notes')}</div>
            {/* the notes' formatting from the opened file, while they are unchanged here */}
            {cur?.notesHtml && notesFormatted(cur) ? <div className="pp-pv-notes" dangerouslySetInnerHTML={{ __html: sanitizeHtml(cur.notesHtml) }} />
              : <div className="pp-pv-notes">{cur?.notes || <span className="muted">{t('No notes for this slide.')}</span>}</div>}
          </div>
        </div>
        {gridView}
      </div>,
      document.body,
    );
  }
  return createPortal(
    <div className={`pp-show ${idle || mode === 'export' ? 'idle' : ''} ${windowed ? 'windowed' : ''} ${mode === 'export' ? 'exporting' : ''} tool-${tool}`} ref={root} tabIndex={-1} onKeyDown={onKey} role="dialog" aria-label={windowed ? t('Reading view') : t('Slide show')}
      onMouseMove={() => setIdle(false)} onClick={onClickShow} onContextMenu={(e) => { e.preventDefault(); back(); }}
      onPointerDown={phone ? onSwipeDown : undefined} onPointerUp={phone ? onSwipeUp : undefined}>
      {windowed && <div className="pp-reading-top" onClick={(e) => e.stopPropagation()}><strong>{deckToSlides(deck)[si]?.title || t('Presentation')}</strong><button type="button" onClick={finish}>{t('Exit Reading View')}</button></div>}
      {stage}
      {bar}
      {caption && <div className="pp-subs" aria-live="polite">{caption}</div>}
      {mode === 'record' && <div className="pp-rec-flag" aria-live="polite">{t('● Recording narration')}{rec.current.stream ? '' : ` ${t('(no microphone — timings only)')}`}</div>}
      {(mode === 'rehearse' || mode === 'record') && <RehearseBar slideSec={rh.slide} totalSec={rh.total} paused={rh.paused} onNext={next} onPause={() => setRh((r) => ({ ...r, paused: !r.paused }))} onRepeat={() => setRh((r) => ({ ...r, total: r.total - r.slide, slide: 0 }))} onEnd={finish} />}
      {typed && <div className="pp-show-typed" aria-live="polite">{t('Go to slide {n}', { n: typed })}</div>}
      {gridView}
    </div>,
    document.body,
  );
}

/* ---------------- Printing ---------------- */

/** Print / Save as PDF; with `perPage` (1, 2, 3, 4, 6 or 9) it prints handouts on portrait pages instead. */
/** The pictures a printout shows (not video or audio, which print as placeholders). */
function printRefs(deck) {
  const out = [];
  const shapes = (list) => (list || []).forEach((sh) => { if (sh.kind === 'image') out.push(sh.src); if (sh.kind === 'ext') out.push(sh.preview); });
  (deck.slides || []).forEach((sl) => { if (!sl.hidden) shapes(sl.shapes); out.push(sl.bg?.src); });
  shapes(deck.master?.shapes); out.push(deck.master?.bg?.src);
  Object.values(deck.layers || {}).forEach((l) => { shapes(l?.master); shapes(l?.layout); });
  return out.filter(Boolean);
}
async function printDeck(deck, title, perPage = 0) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  // Every picture loaded first: printing reads them as they are, so one still loading would print blank.
  await loadAll(printRefs(deck)).catch(() => {});
  const { w, h } = SIZES[deck.size];
  const list = deck.slides.filter((s) => !s.hidden);
  if (perPage) {
    const cols = perPage <= 3 ? 1 : perPage <= 6 ? 2 : 3;
    const rows = Math.ceil(perPage / cols);
    const cellW = perPage === 3 ? 330 : (720 - 40 * (cols - 1)) / cols;
    const k = Math.min(cellW / w, ((960 - 60 * (rows - 1)) / rows) / h);
    const pagesH = [];
    for (let i = 0; i < list.length; i += perPage) {
      const cells = list.slice(i, i + perPage).map((s) => `<div class="cell"><div class="thumb" style="width:${w * k}px;height:${h * k}px"><div style="transform:scale(${k});transform-origin:0 0;width:${w}px;height:${h}px">${renderToStaticMarkup(<SlideView deck={deck} slide={s} />)}</div></div>${perPage === 3 ? '<div class="lines"><i></i><i></i><i></i><i></i><i></i><i></i></div>' : ''}</div>`).join('');
      pagesH.push(`<div class="hpage" style="grid-template-columns:repeat(${cols},1fr)">${cells}</div>`);
    }
    const css = `@page{size:8.5in 11in;margin:0.5in}html,body{margin:0;font-family:Aptos,Calibri,sans-serif}.hpage{display:grid;gap:40px;break-after:page;page-break-after:always;align-content:start}.cell{display:flex;gap:24px;align-items:flex-start}.thumb{border:1px solid #999;overflow:hidden;flex:none}.lines{flex:1;display:flex;flex-direction:column;gap:28px;padding-top:10px}.lines i{display:block;border-bottom:1px solid #999}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${SLIDE_CSS}`;
    return printHtml(title, css, pagesH.join(''));
  }
  const pages = list.map((s) => `<div class="page">${renderToStaticMarkup(<SlideView deck={deck} slide={s} />)}</div>`).join('');
  return printHtml(title, `@page{size:${w / 96}in ${h / 96}in;margin:0}html,body{margin:0}.page{width:${w}px;height:${h}px;overflow:hidden;break-after:page;page-break-after:always}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${SLIDE_CSS}`, pages);
}
function printHtml(title, css, body) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${String(title).replace(/</g, '&lt;')}</title><style>${css}</style></head><body>${body}</body></html>`);
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  // Print once the pictures in the page have loaded (at most 15 s), not after a fixed moment.
  const imgs = [...doc.images].map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; }))).filter(Boolean);
  Promise.race([Promise.all(imgs), new Promise((r) => setTimeout(r, 15000))]).then(() => setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 50));
}

// Touch screens get bigger resize / rotate handles (a fingertip, not a mouse pointer).
const touchK = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 2 : 1;

/* ---------------- Editor ---------------- */

/**
 * PowerPoint-style presentation editor. `deck` is read when it opens; changes go to onChange(deck).
 * readOnly shows the slides (rail, slide, notes, slide show) without editing.
 */
/** Outside services used this session (Smart Lookup / Translate send text to Bing; subtitles send audio to the browser's speech service). */
const consent = { web: false, speech: false };

export default function SlideEditor({ deck: initial, onChange, name = 'Presentation', onSave, toast = () => {}, readOnly = false, author = 'You', flushRef, collab = null, peers = [], onPending, importNotes = null }) {
  const drags = useDrags();
  useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage); // show the ribbon in a newly chosen language
  useSlideCss();
  useEditorCss();
  const deckRef = useRef(null);
  const importNotesRef = useRef(null);
  if (!deckRef.current) {
    deckRef.current = normalizeDeck(cloneDeck(initial));
    // what an opened .pptx shows differently (pptxToDeck): a one-time notice, never saved with the deck
    // (a live deck's come separately: they are not part of the shared deck)
    importNotesRef.current = Array.isArray(initial?.importNotes) ? initial.importNotes : Array.isArray(importNotes) ? importNotes : null;
  }
  const deck = deckRef.current;
  // Live co-editing (server mode): each change is sent as operations (./collab.js); `lastRef` is the deck as last
  // sent or received, `own` this person's own changes for undo (others' changes are never undone).
  const collabRef = useRef(collab);
  collabRef.current = collab;
  const lastRef = useRef(null);
  if (!lastRef.current) lastRef.current = cloneDeck(deck);
  const own = useRef({ stack: [], i: 0 });
  const [ver, setVer] = useState(0); // bumped by every change (the deck is changed in place)
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState([]);
  const [editing, setEditing] = useState(null);
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null);
  const [zoom, setZoom] = useState('fit');
  const [stage, setStage] = useState({ w: 900, h: 500 });
  // Phones: notes open as a sheet on demand (the slide gets the room); the ribbon is in the "More" sheet.
  const phone = usePhone();
  const [moreOpen, setMoreOpen] = useState(false);
  const kb = useKeyboardInset(phone);
  const [notesOpen, setNotesOpen] = useState(() => !isPhone() && (!readOnly || deck.slides.some((s) => s.notes)));
  const [sorter, setSorter] = useState(false);
  const [show, setShow] = useState(null);
  const [guides, setGuides] = useState([]);
  const [marquee, setMarquee] = useState(null);
  const [insertMode, setInsertMode] = useState(null);
  const [gridlines, setGridlines] = useState(false);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [find, setFind] = useState({ open: false, replace: false, text: '', repl: '', matchCase: false, idx: 0 });
  const [dragSlide, setDragSlide] = useState(null);
  const [fontColor, setFontColor] = useState('#C00000');
  const [hiColor, setHiColor] = useState('#FFFF00');
  const [fillColor, setFillColor] = useState('#156082');
  const [lineColor, setLineColor] = useState('#000000');
  const [ctx, setCtx] = useState(null);
  // Animations tab
  const [selAnim, setSelAnim] = useState(null);
  const [animPlay, setAnimPlay] = useState(null); // { css, paras, key } while previewing
  const [autoPreview, setAutoPreview] = useState(true);
  // (the Animation Pane is one of the task panes: only one pane is open at a time, as in PowerPoint)
  const [animPainter, setAnimPainter] = useState(null);
  const previewTimer = useRef(0);
  // Insert, Design, Review and View tabs
  const [dlg, setDlg] = useState(null);
  const [pane, setPane] = useState(null); // 'spell' | 'thes' | 'a11y' | 'comments' | 'bg' | 'anim' | … (one at a time)
  const animPane = pane === 'anim';
  const setAnimPane = (on) => setPane(on ? 'anim' : null);
  const [proof, setProof] = useState({ issue: null, checked: 0 });
  const [thes, setThes] = useState({ word: '', list: [] });
  const [a11y, setA11y] = useState([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [iconQuery, setIconQuery] = useState('');
  const [viewMode, setViewMode] = useState('normal'); // normal | outline | notes
  const [colorMode, setColorMode] = useState('color'); // color | gray | bw
  const [guidesOn, setGuidesOn] = useState(false);
  const [rulerOn, setRulerOn] = useState(false);
  const mediaInput = useRef(null);
  const rootRef = useRef(null);
  const ribbonRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const rangeRef = useRef(null);
  const fileInput = useRef(null);
  const clip = useRef(null);
  const painter = useRef(null);
  const findInput = useRef(null);
  const history = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const live = useRef({});
  const [masterView, setMasterView] = useState(false);
  live.current = { cur, sel, editing, master: masterView };
  useMenuDismiss(menu, setMenu);
  useMenuPlacement(rootRef, menu, setMenu);
  // The right-click menu: Escape closes only the menu. Taken before anything else sees it, so the file preview
  // around the editor doesn't treat it as "close the presentation"; the next Escape does that.
  useEffect(() => {
    if (!ctx) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCtx(null); focusCanvas(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  // Phones: when the on-screen keyboard comes up, keep the text being typed in view above it.
  useEffect(() => {
    if (phone && kb) (textRef.current || (document.activeElement?.closest?.('.pp-root') ? document.activeElement : null))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [phone, kb]);
  useRibbonFold(ribbonRef, `${tab}:${readOnly}:${sel.length ? 's' : ''}`);
  useF6Regions(rootRef, ['.wd-tablist [role="tab"][aria-selected="true"]', '.pp-canvas', '.pp-rail-list', '.wd-status']);

  if (!deck.master) deck.master = { shapes: [] };
  const slide = masterView ? deck.master : deck.slides[Math.min(cur, deck.slides.length - 1)];
  /** The slide being edited: the current slide, or the Slide Master in Slide Master view. */
  const target = (d) => (live.current.master ? (d.master || (d.master = { shapes: [] })) : d.slides[live.current.cur]);
  const theme = themeOf(deck);
  const { w: SW, h: SH } = SIZES[deck.size];
  // the slide fills the width on a phone (small margins), with room around it elsewhere
  const narrow = typeof window !== 'undefined' && window.innerWidth <= 760;
  const fit = Math.max(0.1, Math.min((stage.w - (narrow ? 14 : 48)) / SW, (stage.h - (narrow ? 14 : 40)) / SH));
  const scale = zoom === 'fit' ? fit : zoom;
  const selShapes = slide.shapes.filter((s) => sel.includes(s.id));
  const one = selShapes.length === 1 ? selShapes[0] : null;
  // exactly one whole group is selected
  const groupSel = selShapes.length > 1 && selShapes[0].group && selShapes.every((s) => s.group === selShapes[0].group) && slide.shapes.filter((s) => s.group === selShapes[0].group).length === selShapes.length;

  if (!history.current) { history.current = createHistory(); if (!readOnly) history.current.reset(deck, { cur: 0, sel: [] }); }

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStage({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [sorter]);

  /* ----- Changes & history ----- */
  // Undo history: compact snapshots (unchanged slides shared, large strings kept once), capped by size (history.js).
  const syncHist = () => { const h = history.current; setHist({ undo: h.canUndo(), redo: h.canRedo() }); };
  const record = () => { if (history.current.record(deckRef.current, { cur: live.current.cur, sel: live.current.sel })) syncHist(); };
  /** Send what changed since the last send (co-editing). `undoable`: keep it for this person's undo. */
  const sendChanges = (undoable = true, tryMove = true) => {
    const co = collabRef.current;
    if (!co || readOnly) return;
    // Pictures of an earlier change are still being stored: this change waits and goes with it (sent now, it would
    // carry those pictures inline, as their data, instead of their stored references).
    if (movingRef.current) { queuedSend.current = { undoable: undoable || !!queuedSend.current?.undoable }; return; }
    const before = lastRef.current;
    const after = deckRef.current;
    const ops = diffDeck(before, after);
    if (!ops.length) return;
    // A very large change: its embedded pictures go to the media store first (once; pictures that can't be stored
    // aren't tried again), then the change is sent whatever happened. Others' changes arriving meanwhile wait (see
    // onRemote), so this change isn't replaced by the room's deck before it is sent.
    if (tryMove && JSON.stringify(ops).length > BIG_OPS && bigDataUrls(after, BIG_DATA_URL, unmovable.current).length) {
      movingRef.current = true;
      // The references are written into the deck as it is when they're ready (edits meanwhile may have replaced
      // the shapes holding the pictures).
      moveDataUrls(() => deckRef.current, storeDataUrl, BIG_DATA_URL, unmovable.current).catch(() => 0).then(() => {
        movingRef.current = false;
        const queued = queuedSend.current;
        queuedSend.current = null;
        // Edits made meanwhile may have added pictures of their own: those are stored too before anything is sent.
        sendChanges(undoable || !!queued?.undoable, !!queued);
        if (movingRef.current) return; // storing those first: the held changes wait for that send
        if (heldRemote.current) { heldRemote.current = false; const v = collabRef.current?.view?.(); if (v) showRemote(v); }
      });
      return;
    }
    if (undoable) {
      const o = own.current;
      o.stack = o.stack.slice(0, o.i);
      o.stack.push({ ops, inv: diffDeck(after, before), meta: { cur: live.current.cur, sel: live.current.sel } });
      if (o.stack.length > 200) o.stack.shift();
      o.i = o.stack.length;
      setHist({ undo: o.i > 0, redo: false });
    }
    lastRef.current = cloneDeck(after);
    co.send(ops, { slides: deckToSlides(after), size: JSON.stringify(after).length + 8192 });
  };
  const movingRef = useRef(false); // embedded pictures are being moved to the media store before a change is sent
  const queuedSend = useRef(null); // edits made meanwhile ({ undoable }): sent with that change
  const heldRemote = useRef(false); // others' changes arrived meanwhile (shown once this change is sent)
  const unmovable = useRef(new Set()); // embedded pictures the media store refused (not tried again)
  const changed = () => {
    if (collabRef.current) sendChanges(); else record();
    setVer((v) => v + 1);
    onChangeRef.current?.(deckRef.current);
  };
  const [finalNudge, setFinalNudge] = useState(0);
  /** Marked as Final: nothing changes until Edit Anyway (the banner says so, and is pointed out again). */
  const blockedByFinal = () => { if (!deckRef.current.final) return false; setFinalNudge((n) => n + 1); return true; };
  /** Change the deck (fn gets the deck and the current slide), then record it for undo and report it. */
  const mutate = (fn) => {
    if (readOnly) return;
    if (blockedByFinal()) return;
    fn(deckRef.current, target(deckRef.current));
    changed();
  };
  const restore = (e) => {
    if (!e) return;
    const keep = deckRef.current;
    deckRef.current = normalizeDeck(e.deck);
    if (keep.pkg && !deckRef.current.pkg) deckRef.current.pkg = keep.pkg;
    if (keep.layers && !deckRef.current.layers) deckRef.current.layers = keep.layers;
    setCur(Math.min(e.meta.cur || 0, deckRef.current.slides.length - 1));
    setSel(e.meta.sel || []);
    setEditing(null);
    setVer((v) => v + 1);
    onChangeRef.current?.(deckRef.current);
    syncHist();
  };
  /** Co-editing undo / redo: apply this person's own change backwards (or again) as a new change. */
  const applyOwn = (ops, meta) => {
    applyDeckOps(deckRef.current, ops);
    deckRef.current = normalizeDeck(deckRef.current);
    lastRef.current = cloneDeck(deckRef.current);
    setCur(Math.min(meta?.cur || 0, deckRef.current.slides.length - 1));
    setSel(meta?.sel || []);
    setEditing(null);
    setVer((v) => v + 1);
    onChangeRef.current?.(deckRef.current);
    collabRef.current?.send(ops, { slides: deckToSlides(deckRef.current) });
    const o = own.current;
    setHist({ undo: o.i > 0, redo: o.i < o.stack.length });
  };
  const undo = () => {
    commitText();
    if (blockedByFinal()) return;
    if (collabRef.current) { const o = own.current; if (o.i > 0) { o.i -= 1; applyOwn(o.stack[o.i].inv, o.stack[o.i].meta); } return; }
    restore(history.current.undo());
  };
  const redo = () => {
    commitText(); // words being typed are kept first (as Undo does)
    if (blockedByFinal()) return;
    if (collabRef.current) { const o = own.current; if (o.i < o.stack.length) { const e = o.stack[o.i]; o.i += 1; applyOwn(e.ops, e.meta); } return; }
    restore(history.current.redo());
  };
  // Others' changes: show the room's deck (the text box being typed in keeps its text: it isn't drawn from the deck).
  // While a change of this person's waits for its pictures to be stored, they wait too (the room's deck doesn't have
  // that change yet); the room's deck is shown once it is sent.
  useEffect(() => {
    if (!collab) return undefined;
    return collab.onRemote((view) => { if (movingRef.current) heldRemote.current = true; else showRemote(view); });
  }, [collab]); // eslint-disable-line react-hooks/exhaustive-deps
  const showRemote = (view) => {
    const keepPkg = deckRef.current;
    const next = normalizeDeck(view);
    if (keepPkg.pkg && !next.pkg) next.pkg = keepPkg.pkg;
    if (keepPkg.layers && !next.layers) next.layers = keepPkg.layers;
    // keep the pictures this browser already rendered for charts and SmartArt
    const pngs = new Map();
    for (const sl of keepPkg.slides) for (const sh of sl.shapes) if (sh.png) pngs.set(sh.id, sh);
    for (const sl of next.slides) for (const sh of sl.shapes) { const o = pngs.get(sh.id); if (o && !sh.png) { sh.png = o.png; sh.pngSig = o.pngSig; } }
    // Stay on the same slide (by id): others may have added or removed slides before it.
    const curId = keepPkg.slides[live.current.cur]?.id;
    deckRef.current = next;
    lastRef.current = cloneDeck(next);
    const at = next.slides.findIndex((x) => x.id === curId);
    setCur((c) => (at >= 0 ? at : Math.min(c, next.slides.length - 1)));
    setSel((cur) => cur.filter((id) => next.slides.some((sl) => sl.shapes.some((sh) => sh.id === id))));
    setVer((v) => v + 1);
    onChangeRef.current?.(next);
  };
  // The slides' titles and text for previews and search, once edits settle.
  useEffect(() => {
    if (!collab) return;
    collab.setDerive?.(() => ({ slides: deckToSlides(deckRef.current), size: JSON.stringify(deckRef.current).length + 8192 }));
  }, [collab]);
  // Tell the others which slide this person is on and what they have selected (or are typing in).
  const presenceSlide = masterView ? MASTER : slide.id;
  useEffect(() => {
    if (!collab) return;
    collab.sendCursor({ sl: presenceSlide, sel, editing: editing || null });
  }, [collab, presenceSlide, sel.join(','), editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const updShapes = (ids, fn) => mutate((_, sl) => { sl.shapes = sl.shapes.map((s) => (ids.includes(s.id) ? fn({ ...s, text: { ...(s.text || {}) } }) || s : s)); });
  // (not while typing in a text box: a quick double-click starts editing before this runs)
  const focusCanvas = () => setTimeout(() => { if (!live.current.editing) canvasRef.current?.focus({ preventScroll: true }); }, 0);

  /* ----- Text editing ----- */
  // Typing in a text box or the speaker notes reaches the deck while it happens (every short pause), so the file
  // shows unsaved changes, drafts are autosaved, closing asks first, and co-editors see it; leaving the box commits the rest.
  const typingTimer = useRef(0);
  const notesTimer = useRef(0);
  const onPendingRef = useRef(onPending);
  onPendingRef.current = onPending;
  const pendingOn = useRef(false);
  const setPending = (on) => { if (pendingOn.current !== on) { pendingOn.current = on; onPendingRef.current?.(on); } };
  /** Write what is typed in the open text box into the deck, keeping the box open. */
  const syncText = () => {
    clearTimeout(typingTimer.current); typingTimer.current = 0;
    const id = live.current.editing;
    const el = textRef.current;
    if (!id || !el || readOnly) return;
    const holder = (d) => (d.master?.shapes?.some((x) => x.id === id) ? d.master : d.slides.find((sl) => sl.shapes.some((x) => x.id === id)));
    const sh = holder(deckRef.current)?.shapes.find((s) => s.id === id);
    if (!sh) return;
    const html = sanitizeHtml(el.innerHTML.replace(/[\u200B\uFEFF]/g, ''));
    const clean = html === '<p><br></p>' || html === '<ul><li><br></li></ul>' || !el.textContent.trim() && !/<img|<table/.test(html) ? '' : html;
    if (clean !== (sh.html || '') && !deckRef.current.final) mutate((d) => { const sl = holder(d); if (sl) sl.shapes = sl.shapes.map((s) => (s.id === id ? { ...s, html: clean } : s)); });
  };
  /** The speaker notes being typed (either notes box), written into their slide (by id: slides may move meanwhile). */
  const notesEl = useRef(null); // the notes box last typed in
  const syncNotes = (target) => {
    clearTimeout(notesTimer.current); notesTimer.current = 0;
    const n = (target?.dataset ? target : null) || (notesEl.current?.isConnected ? notesEl.current : null) || notesRef.current;
    const id = n?.dataset?.slide;
    const sl = id && deckRef.current.slides.find((x) => x.id === id);
    if (!n || !sl || readOnly || deckRef.current.final || n.value === (sl.notes || '')) return;
    mutate((d) => { const x = d.slides.find((y) => y.id === id); if (x) x.notes = n.value; });
  };
  const onTyping = () => {
    if (readOnly) return;
    setPending(true);
    onChangeRef.current?.(deckRef.current); // there are unsaved changes (the text follows in a moment)
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => { syncText(); if (!notesTimer.current) setPending(false); }, 600);
  };
  const onNotesTyping = (e) => {
    if (readOnly) return;
    notesEl.current = e?.target || null;
    setPending(true);
    onChangeRef.current?.(deckRef.current);
    clearTimeout(notesTimer.current);
    notesTimer.current = setTimeout(() => { syncNotes(); if (!typingTimer.current) setPending(false); }, 600);
  };
  const commitText = () => {
    const id = live.current.editing;
    clearTimeout(typingTimer.current); typingTimer.current = 0;
    if (!notesTimer.current) setPending(false);
    if (!id) return;
    const el = textRef.current;
    setEditing(null);
    // No text box on screen (the view it was in has closed): there is nothing to read, so the shape keeps its text
    // rather than being emptied.
    if (!el) return;
    const html = sanitizeHtml(el.innerHTML.replace(/[\u200B\uFEFF]/g, ''));
    // The shape's slide is found by the shape itself: in a co-edited deck, others may have added or removed slides
    // since typing started, so the slide's position can't be trusted.
    const holder = (d) => (d.master?.shapes?.some((x) => x.id === id) ? d.master : d.slides.find((sl) => sl.shapes.some((x) => x.id === id)));
    const sh = holder(deckRef.current)?.shapes.find((s) => s.id === id);
    if (!sh) { if (collabRef.current && html && el.textContent.trim()) toast(t('Someone else deleted the slide or shape you were typing in.'), { type: 'warning' }); return; }
    const clean = html === '<p><br></p>' || html === '<ul><li><br></li></ul>' || !el.textContent.trim() && !/<img|<table/.test(html) ? '' : html;
    if (clean !== (sh.html || '')) mutate((d) => { const sl = holder(d); if (sl) sl.shapes = sl.shapes.map((s) => (s.id === id ? { ...s, html: clean } : s)); });
  };
  // Save / Cancel / close commit the text box and speaker notes being typed in first.
  const notesRef = useRef(null);
  const flushAll = () => {
    commitText();
    syncNotes();
    setPending(false);
  };
  if (flushRef) flushRef.current = flushAll;
  // Closing the editor (or the file) commits what is still being typed. A layout-effect cleanup runs before the
  // co-editing room closes, so the last change still goes out.
  const flushAllRef = useRef(flushAll);
  flushAllRef.current = flushAll;
  useLayoutEffect(() => () => { try { flushAllRef.current(); } catch { /* already gone */ } }, []);
  // The text box being typed in reports its typing (it is drawn once and then left to the browser).
  useEffect(() => {
    const el = textRef.current;
    if (!editing || !el) return undefined;
    el.addEventListener('input', onTyping);
    return () => el.removeEventListener('input', onTyping);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  // Notes boxes aren't redrawn from the deck while typed in; otherwise they show the deck (undo, others' changes, Replace).
  useLayoutEffect(() => {
    for (const n of rootRef.current?.querySelectorAll('.pp-notes, .pp-np-notes') || []) {
      const sl = deckRef.current.slides.find((x) => x.id === n.dataset.slide);
      if (sl && document.activeElement !== n && n.value !== (sl.notes || '')) n.value = sl.notes || '';
    }
  });
  // Media memory: what this editor showed is let go when it closes (object URLs revoked; stored media stays stored).
  useEffect(() => () => { clearTimeout(typingTimer.current); clearTimeout(notesTimer.current); releaseMedia(); }, []);
  // Media (pictures, video, audio, the original .pptx) live in the media store, not in the deck: store what an
  // opened file brought in, and move media still embedded in older decks out of it.
  const [importNote, setImportNote] = useState(() => (!readOnly && importNotesRef.current?.length ? importNotesRef.current : null));
  useEffect(() => {
    if (readOnly) return undefined;
    let alive = true;
    (async () => {
      const failed = await persistDeckMedia(deckRef.current);
      if (failed && alive) toast(t('{n, plural, one {# media file of this presentation couldn’t be stored (storage may be full, or the server can’t be reached). Saving keeps the slides, but that file may be missing later.} other {# media files of this presentation couldn’t be stored (storage may be full, or the server can’t be reached). Saving keeps the slides, but those files may be missing later.}}', { n: failed }), { type: 'error', duration: 9000 });
      // older decks: media embedded as data: URLs move to the media store (keeps saves small)
      const big = [];
      const visit = (s) => { if ((s.kind === 'media' || s.kind === 'image') && /^data:/.test(s.src || '') && s.src.length > BIG_DATA_URL) big.push(s); };
      deckRef.current.slides.forEach((sl) => sl.shapes.forEach(visit));
      let moved = 0;
      for (const s of big) {
        try { const blob = await (await fetch(s.src)).blob(); const ref = await putMedia(blob); if (!alive) return; const old = s.src; deckRef.current.slides.forEach((sl) => sl.shapes.forEach((x) => { if (x.src === old) x.src = ref; })); moved += 1; } catch { /* stays embedded */ }
      }
      for (const sl of deckRef.current.slides) {
        if (/^data:audio/.test(sl.narration || '')) { try { sl.narration = await putMedia(await (await fetch(sl.narration)).blob()); moved += 1; } catch { /* stays */ } }
      }
      // (co-editing: not sent just for opening the file — it goes along with the first real change)
      if (moved && alive) { history.current.reset(deckRef.current, { cur: live.current.cur, sel: [] }); syncHist(); setVer((v) => v + 1); if (!collabRef.current) onChangeRef.current?.(deckRef.current); }
    })();
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Keep a file's bytes in the media store; resolves to its reference (or rejects with a message to show). */
  const storeMedia = async (blob) => {
    try { return await putMedia(blob); } catch (err) { throw new Error(t('This file couldn’t be stored ({reason}). It was not added.', { reason: err?.message || t('storage is full or blocked') })); }
  };
  /** A data: URL (pictures made here) moved to the media store; kept as is when it can't be stored. */
  const storeDataUrl = async (src) => {
    if (!/^data:/.test(src || '') || src.length < BIG_DATA_URL) return src;
    try { return await putMedia(await (await fetch(src)).blob()); } catch { return src; }
  };
  const startEditing = (id, at) => {
    if (readOnly) return;
    if (blockedByFinal()) { setSel([id]); return; }
    // Someone else is typing in this box right now: two people typing in one box would overwrite each other's
    // words (its text is saved as a whole), so wait for them, as PowerPoint Online does.
    const typing = peers.find((p) => p.cursor?.editing === id);
    if (typing) { setSel([id]); toast(t('{name} is typing in this box. You can edit it once they click out of it.', { name: typing.name || t('Someone') }), { type: 'info' }); return; }
    commitText();
    setSel([id]);
    setEditing(id);
    pendingCaret.current = at || null;
  };
  const pendingCaret = useRef(null);
  useLayoutEffect(() => {
    if (!editing) return;
    const el = textRef.current;
    const sh = slide.shapes.find((s) => s.id === editing);
    if (!el || !sh) return;
    el.innerHTML = sh.html || (sh.ph === 'body' ? '<ul><li><br></li></ul>' : '<p><br></p>');
    el.focus({ preventScroll: true });
    const sel2 = window.getSelection();
    let r = null;
    const at = pendingCaret.current;
    if (at?.x != null && document.caretRangeFromPoint) { const p = document.caretRangeFromPoint(at.x, at.y); if (p && el.contains(p.startContainer)) r = p; }
    if (!r) r = defaultCaret(el); // a table: its first cell; otherwise the end of the text
    sel2.removeAllRanges(); sel2.addRange(r);
    pendingCaret.current = null;
    // A key typed on the selected box goes in at the caret (added to its text, never replacing it).
    if (at?.text) { document.execCommand('insertText', false, at.text); onTyping(); }
    rangeRef.current = sel2.rangeCount ? sel2.getRangeAt(0).cloneRange() : r.cloneRange();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  // While typing in a box: the formatting at the caret, so Bold, Italic, alignment, Bullets… show as pressed.
  const [caretFmt, setCaretFmt] = useState(null);
  const readCaret = () => {
    const s = window.getSelection();
    if (!s.rangeCount || !textRef.current?.contains(s.getRangeAt(0).commonAncestorContainer)) return;
    const q = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
    const node = s.getRangeAt(0).startContainer;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const block = el?.closest('p,li,div,h1,h2,h3,td,th');
    const ta = block ? getComputedStyle(block).textAlign : '';
    const next = { b: q('bold'), i: q('italic'), u: q('underline'), s: q('strikeThrough'), ul: !!el?.closest('ul'), ol: !!el?.closest('ol'),
      align: ta === 'center' ? 'center' : ta === 'right' || ta === 'end' ? 'right' : ta === 'justify' ? 'justify' : 'left' };
    setCaretFmt((cur) => (cur && Object.keys(next).every((k) => cur[k] === next[k]) ? cur : next));
  };
  const readCaretRef = useRef(readCaret);
  readCaretRef.current = readCaret;
  useEffect(() => {
    const onSel = () => { const s = window.getSelection(); if (s.rangeCount && textRef.current?.contains(s.getRangeAt(0).commonAncestorContainer)) { rangeRef.current = s.getRangeAt(0).cloneRange(); readCaretRef.current(); } };
    const onInput = () => readCaretRef.current(); // formatting commands change the state without moving the caret
    document.addEventListener('selectionchange', onSel);
    document.addEventListener('input', onInput, true);
    return () => { document.removeEventListener('selectionchange', onSel); document.removeEventListener('input', onInput, true); };
  }, []);
  useEffect(() => { if (!editing) setCaretFmt(null); }, [editing]);
  // What the ribbon shows as pressed: the caret's formatting while typing, the shape's otherwise.
  const on = (k, v) => (editing ? (caretFmt ? (v === undefined ? !!caretFmt[k] : caretFmt[k] === v) : false) : v === undefined ? !!td?.[k] : td?.[k] === v);
  const restoreRange = () => {
    const el = textRef.current;
    if (!el) return null;
    el.focus({ preventScroll: true });
    const s = window.getSelection();
    if (rangeRef.current && el.contains(rangeRef.current.commonAncestorContainer)) { s.removeAllRanges(); s.addRange(rangeRef.current); }
    return s.rangeCount ? s.getRangeAt(0) : null;
  };
  /** Apply inline CSS to the selected text (Word-style "font" trick so every browser wraps it the same way). */
  const inlineStyle = (styles) => {
    const r = restoreRange();
    if (!r) return;
    if (r.collapsed) {
      const span = document.createElement('span');
      Object.entries(styles).forEach(([k2, v]) => span.style.setProperty(k2, v));
      span.textContent = '\u200B';
      r.insertNode(span);
      const nr = document.createRange(); nr.setStart(span.firstChild, 1); nr.collapse(true);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(nr);
      return;
    }
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontName', false, 'pp-mark');
    document.execCommand('styleWithCSS', false, true);
    const made = [];
    textRef.current.querySelectorAll('font[face="pp-mark"]').forEach((f) => {
      const span = document.createElement('span');
      span.append(...f.childNodes);
      span.querySelectorAll('[style]').forEach((x) => Object.keys(styles).forEach((k2) => x.style.removeProperty(k2)));
      Object.entries(styles).forEach(([k2, v]) => span.style.setProperty(k2, v));
      f.replaceWith(span);
      made.push(span);
    });
    if (made.length) { const nr = document.createRange(); nr.setStart(made[0], 0); const last = made[made.length - 1]; nr.setEnd(last, last.childNodes.length); const s = window.getSelection(); s.removeAllRanges(); s.addRange(nr); }
  };
  const selectedBlocks = () => {
    const r = restoreRange();
    const el = textRef.current;
    if (!r || !el) return [];
    const all = [...el.querySelectorAll('p,li,div')].filter((b) => r.intersectsNode(b) && b !== el);
    const leaves = all.filter((b) => !all.some((o) => o !== b && b.contains(o)));
    if (leaves.length) return leaves;
    const n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const b = n?.closest('p,li,div');
    return b && el.contains(b) && b !== el ? [b] : [];
  };
  /** Bullets / numbering inside the text being edited (built here; the browser's list command nests lists inside paragraphs). */
  const listInEdit = (tag) => {
    const el = textRef.current;
    const blocks = selectedBlocks();
    if (!el || !blocks.length) return;
    const want = tag.toUpperCase();
    if (blocks.every((b) => b.tagName === 'LI' && b.parentElement.tagName === want)) {
      for (const li of blocks) {
        const list = li.parentElement;
        const after = [...list.children].slice([...list.children].indexOf(li) + 1);
        const p = document.createElement('p'); p.append(...li.childNodes); if (!p.firstChild) p.innerHTML = '<br>';
        list.after(p); li.remove();
        if (after.length) { const rest = document.createElement(list.tagName.toLowerCase()); rest.append(...after); p.after(rest); }
        if (!list.children.length) list.remove();
      }
    } else {
      let list = null;
      for (const b of blocks) {
        if (b.tagName === 'LI') { if (b.parentElement.tagName !== want) { const n = document.createElement(tag); n.append(...b.parentElement.childNodes); b.parentElement.replaceWith(n); } continue; }
        const li = document.createElement('li'); li.append(...b.childNodes); if (!li.firstChild) li.innerHTML = '<br>';
        if (!list || list.nextSibling !== b) { list = document.createElement(tag); b.before(list); }
        list.append(li); b.remove();
      }
    }
  };

  /* ----- Formatting: in the text being edited, or on whole selected shapes ----- */
  const textShapes = () => selShapes.filter((s) => s.kind === 'text' || s.kind === 'shape');
  const fmtText = (kind, value) => {
    if (editing) {
      const cmd = { b: 'bold', i: 'italic', u: 'underline', s: 'strikeThrough' }[kind];
      if (cmd) { restoreRange(); document.execCommand('styleWithCSS', false, false); document.execCommand(cmd); return; }
      if (kind === 'size') { inlineStyle({ 'font-size': `${value}pt` }); return; }
      if (kind === 'font') { inlineStyle({ 'font-family': `'${value}'` }); return; }
      if (kind === 'color') { restoreRange(); document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, value); return; }
      if (kind === 'hl') { restoreRange(); document.execCommand('styleWithCSS', false, true); document.execCommand('hiliteColor', false, value || 'transparent'); return; }
      if (kind === 'align') { selectedBlocks().forEach((b) => { b.style.textAlign = value; }); return; }
      if (kind === 'lh') { selectedBlocks().forEach((b) => { b.style.lineHeight = value; }); return; }
      if (kind === 'list') { listInEdit(value); return; }
      if (kind === 'clear') { restoreRange(); document.execCommand('removeFormat'); return; }
      if (kind === 'case') {
        const r = restoreRange();
        if (!r || r.collapsed) return;
        const walker = document.createTreeWalker(textRef.current, NodeFilter.SHOW_TEXT);
        const segs = [];
        for (let t = walker.nextNode(); t; t = walker.nextNode()) { if (!r.intersectsNode(t)) continue; const a = t === r.startContainer ? r.startOffset : 0; const b = t === r.endContainer ? r.endOffset : t.nodeValue.length; if (b > a) segs.push({ t, a, b }); }
        const out = caseOf(value, segs.map((g) => g.t.nodeValue.slice(g.a, g.b)).join(''));
        let i = 0;
        segs.forEach((g) => { const n = g.b - g.a; g.t.nodeValue = g.t.nodeValue.slice(0, g.a) + out.slice(i, i + n) + g.t.nodeValue.slice(g.b); i += n; });
        return;
      }
      if (kind === 'grow') {
        const cur2 = parseFloat(getComputedStyle(rangeRef.current?.startContainer.parentElement || textRef.current).fontSize) * 0.75;
        const next = value > 0 ? SIZES_PT.find((x) => x > cur2 + 0.1) || cur2 + 8 : [...SIZES_PT].reverse().find((x) => x < cur2 - 0.1) || Math.max(1, cur2 - 2);
        inlineStyle({ 'font-size': `${next}pt` });
        return;
      }
      if (kind === 'indent') { const lis = selectedBlocks().filter((b) => b.tagName === 'LI'); lis.forEach((li) => { if (value > 0) { const prev = li.previousElementSibling; if (prev) { let sub = [...prev.children].find((c) => c.tagName === 'UL' || c.tagName === 'OL'); if (!sub) { sub = document.createElement(li.parentElement.tagName.toLowerCase()); prev.append(sub); } sub.append(li); } } else { const parentLi = li.parentElement.parentElement; if (parentLi?.tagName === 'LI') parentLi.after(li); } }); return; }
      return;
    }
    const ids = textShapes().map((s) => s.id);
    if (!ids.length) return;
    updShapes(ids, (s) => {
      const d = textDefaults(s, theme);
      switch (kind) {
        case 'b': case 'i': case 'u': {
          const on = !d[kind];
          s.text[kind] = on;
          s.html = editHtml(s.html, (r) => { unwrap(r, { b: 'b,strong', i: 'i,em', u: 'u' }[kind]); stripProp(r, { b: 'font-weight', i: 'font-style', u: 'text-decoration' }[kind]); });
          break;
        }
        case 's': s.html = editHtml(s.html, (r) => { const had = r.querySelector('s'); if (had) unwrap(r, 's'); else r.querySelectorAll('p,li').forEach((p) => { const x = r.ownerDocument.createElement('s'); x.append(...p.childNodes); p.append(x); }); }); break;
        case 'size': s.text.size = Number(value); s.html = editHtml(s.html, (r) => stripProp(r, 'font-size')); break;
        case 'grow': {
          const curSize = d.size;
          const next = value > 0 ? SIZES_PT.find((x) => x > curSize) || curSize + 8 : [...SIZES_PT].reverse().find((x) => x < curSize) || Math.max(1, curSize - 2);
          const k = next / curSize;
          s.text.size = next;
          s.html = editHtml(s.html, (r) => r.querySelectorAll('[style]').forEach((el) => { const m = /([\d.]+)pt/.exec(el.style.fontSize || ''); if (m) el.style.fontSize = `${Math.round(Number(m[1]) * k * 2) / 2}pt`; }));
          break;
        }
        case 'font': s.text.font = value; s.html = editHtml(s.html, (r) => stripProp(r, 'font-family')); break;
        case 'color': s.text.color = value; s.html = editHtml(s.html, (r) => stripProp(r, 'color')); break;
        case 'hl': s.html = editHtml(s.html, (r) => { stripProp(r, 'background-color'); if (value) r.querySelectorAll('p,li').forEach((p) => { const x = r.ownerDocument.createElement('span'); x.style.backgroundColor = value; x.append(...p.childNodes); p.append(x); }); }); break;
        case 'align': s.text.align = value; s.html = editHtml(s.html, (r) => stripProp(r, 'text-align')); break;
        case 'valign': s.text.valign = value; break;
        case 'lh': s.text.lh = value; s.html = editHtml(s.html, (r) => stripProp(r, 'line-height')); break;
        case 'clear': s.text = { size: s.text.size, align: s.ph ? s.text.align : undefined, valign: s.text.valign }; s.html = editHtml(s.html, (r) => { unwrap(r, 'b,strong,i,em,u,s,span'); r.querySelectorAll('[style]').forEach((x) => x.removeAttribute('style')); }); break;
        case 'case': s.html = editHtml(s.html, (r) => { const tw = r.ownerDocument.createTreeWalker(r, NodeFilter.SHOW_TEXT); const nodes = []; for (let t = tw.nextNode(); t; t = tw.nextNode()) nodes.push(t); const out = caseOf(value, nodes.map((t) => t.nodeValue).join('')); let i = 0; nodes.forEach((t) => { const n = t.nodeValue.length; t.nodeValue = out.slice(i, i + n); i += n; }); }); break;
        case 'list': s.html = editHtml(s.html, (r) => {
          const tag = value.toUpperCase();
          const lists = [...r.querySelectorAll(':scope > ul, :scope > ol')];
          if (lists.length && lists.every((l) => l.tagName === tag) && !r.querySelector(':scope > p')) {
            lists.forEach((l) => { const frag = r.ownerDocument.createDocumentFragment(); [...l.children].forEach((li) => { const p = r.ownerDocument.createElement('p'); p.append(...li.childNodes); frag.append(p); }); l.replaceWith(frag); });
          } else {
            const items = [...r.childNodes].flatMap((n) => (n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL') ? [...n.children].map((li) => [...li.childNodes]) : n.nodeType === 1 ? [[...n.childNodes]] : n.nodeValue?.trim() ? [[n]] : []));
            const list = r.ownerDocument.createElement(value);
            items.forEach((kids) => { const li = r.ownerDocument.createElement('li'); li.append(...kids); list.append(li); });
            r.replaceChildren(list);
          }
        }); break;
        case 'indent': { const moved = shiftListLevels(s.html, value); if (moved != null) s.html = sanitizeHtml(moved); break; } // list items move a level (the size stays)
        default: break;
      }
      return s;
    });
  };
  const fmtShape = (patch) => updShapes(sel, (s) => ({ ...s, ...patch }));

  /* ----- Slides ----- */
  const goSlide = (i) => { commitText(); setCur(Math.max(0, Math.min(i, deckRef.current.slides.length - 1))); setSel([]); };
  // Slide Master view edits the master: commands for the slides (new, duplicate, delete, move, layout, reset, copy /
  // paste slides) do nothing there, so they never reach the hidden current slide.
  const inMaster = () => live.current.master;
  const addSlide = (layout) => {
    if (inMaster()) return;
    commitText();
    const at = cur + 1;
    // a slide of the opened file's template: the new one uses the same layout (a cover is followed by content)
    const fl = fileLayouts(deckRef.current);
    const own = slide.srcLayout && fl.find((l) => l.path === slide.srcLayout);
    const lay = layout || (own ? (own.type === 'title' ? fl.find((l) => l.type === 'content')?.key || 'content' : own.key)
      : slide.layout === 'title' ? 'content' : LAYOUTS[slide.layout] ? slide.layout : 'content');
    mutate((d) => { d.slides.splice(at, 0, newSlide(d, lay === 'title' && d.slides.length ? 'content' : lay)); });
    setCur(at); setSel([]);
  };
  const duplicateSlide = (i = cur) => { if (inMaster()) return; commitText(); mutate((d) => { d.slides.splice(i + 1, 0, copySlide(d.slides[i], animId)); }); setCur(i + 1); setSel([]); };
  const deleteSlide = (i = cur) => {
    if (inMaster()) return;
    commitText();
    if (deckRef.current.slides.length < 2) { mutate((d) => { d.slides = [newSlide(d, 'title')]; }); setCur(0); return; }
    mutate((d) => { d.slides.splice(i, 1); });
    setCur(Math.min(i, deckRef.current.slides.length - 1)); setSel([]);
  };
  const moveSlide = (from, to) => { if (from === to || to < 0 || inMaster()) return; mutate((d) => { const [x] = d.slides.splice(from, 1); d.slides.splice(to > from ? to - 1 : to, 0, x); }); setCur(to > from ? to - 1 : to); };
  const setLayout = (layout) => { if (inMaster()) return; commitText(); mutate((d, sl) => { d.slides[cur] = applyLayout(sl, layout, d); }); setSel([]); };
  const resetSlide = () => !inMaster() && mutate((d, sl) => {
    const fresh = layoutShapes(sl.layout, d);
    let i = 0;
    sl.shapes = sl.shapes.map((s) => { if (!s.ph) return s; const f = fresh[i++]; return f ? { ...s, x: f.x, y: f.y, w: f.w, h: f.h, rot: 0, text: { ...f.text } } : s; });
  });
  const setTheme = (k) => mutate((d) => { d.theme = k; });
  /** Design → Slide Size: when the shape of the slide changes, ask Maximize or Ensure Fit (as PowerPoint does). */
  const setSize = (sz) => {
    if (sz === deck.size) return;
    const a = SIZES[deck.size]; const b = SIZES[sz];
    if (Math.abs(a.w / a.h - b.w / b.h) < 0.001) { applySize(sz, 'fit'); return; }
    commitText();
    setDlg({ kind: 'size', to: sz });
  };
  const applySize = (sz, mode) => {
    // the slides, the Slide Master and an opened file's own masters and layouts all move the same way
    mutate((d) => { resizeDeck(d, SIZES[d.size], SIZES[sz], mode); d.size = sz; });
  };

  /* ----- Shapes ----- */
  const addShapes = (shapes, { edit, anims } = {}) => {
    commitText();
    mutate((_, sl) => { sl.shapes.push(...shapes); if (anims?.length) sl.anims = [...(sl.anims || []), ...anims]; });
    setSel(shapes.map((s) => s.id));
    if (edit) setTimeout(() => startEditing(shapes[0].id), 0); else focusCanvas();
  };
  const makeShape = (kind, x, y, w, h, extra = {}) => {
    if (kind === 'textbox') return { id: uid('sh'), kind: 'text', x, y, w: Math.max(w, 40), h: Math.max(h, 40), rot: 0, html: '', text: { size: 18 } };
    if (kind === 'line' || kind === 'arrow') return { id: uid('sh'), kind: 'line', geom: kind, x, y, w, h, rot: 0, line: { color: theme.accent, w: 2 }, ...extra };
    return { id: uid('sh'), kind: 'shape', geom: kind, x, y, w, h, rot: 0, html: '', text: {}, ...extra };
  };
  const pickShape = (kind) => { setMenu(null); if (blockedByFinal()) return; setInsertMode(kind); focusCanvas(); };
  const deleteShapes = () => { if (!sel.length) return; mutate((_, sl) => { sl.shapes = sl.shapes.filter((s) => !sel.includes(s.id)); sl.anims = (sl.anims || []).filter((a) => !sel.includes(a.shapeId)); }); setSel([]); };
  const duplicateShapes = () => {
    if (!sel.length) return;
    // New ids, and a copied group is a new group (not added to the original one); one undo step.
    const { copies, ids } = freshShapes(selShapes);
    copies.forEach((c) => { c.x += 20; c.y += 20; c.ph = null; });
    // Duplicates keep their animations (as in PowerPoint).
    const extra = (slide.anims || []).filter((a) => ids[a.shapeId]).map((a) => ({ ...a, id: animId(), shapeId: ids[a.shapeId], ...(a.trigger ? { trigger: ids[a.trigger] || a.trigger } : {}) }));
    addShapes(copies, { anims: extra });
  };
  const arrange = (op) => mutate((_, sl) => {
    const ids = new Set(sel);
    const picked = sl.shapes.filter((s) => ids.has(s.id));
    const rest = sl.shapes.filter((s) => !ids.has(s.id));
    if (op === 'front') sl.shapes = [...rest, ...picked];
    else if (op === 'back') sl.shapes = [...picked, ...rest];
    else {
      const arr = [...sl.shapes];
      const order = op === 'forward' ? [...arr.keys()].reverse() : [...arr.keys()];
      for (const i of order) {
        if (!ids.has(arr[i].id)) continue;
        const j = op === 'forward' ? i + 1 : i - 1;
        if (j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      sl.shapes = arr;
    }
  });
  const align = (how) => {
    if (!sel.length) return;
    const box = selShapes.length > 1 ? bounds(selShapes) : { x: 0, y: 0, w: SW, h: SH };
    updShapes(sel, (s) => {
      if (how === 'left') s.x = box.x; if (how === 'center') s.x = box.x + (box.w - s.w) / 2; if (how === 'right') s.x = box.x + box.w - s.w;
      if (how === 'top') s.y = box.y; if (how === 'middle') s.y = box.y + (box.h - s.h) / 2; if (how === 'bottom') s.y = box.y + box.h - s.h;
      s.x = Math.round(s.x); s.y = Math.round(s.y);
      return s;
    });
  };
  const distribute = (axis) => {
    if (selShapes.length < 3) { toast(t('Select three or more shapes to distribute them'), { type: 'info' }); return; }
    const [pos, size] = axis === 'h' ? ['x', 'w'] : ['y', 'h'];
    const sorted = [...selShapes].sort((a, b) => a[pos] - b[pos]);
    const first = sorted[0]; const last = sorted[sorted.length - 1];
    const gap = (last[pos] + last[size] - first[pos] - sorted.reduce((t, s) => t + s[size], 0)) / (sorted.length - 1);
    let at = first[pos];
    const target = {};
    sorted.forEach((s) => { target[s.id] = Math.round(at); at += s[size] + gap; });
    updShapes(sel, (s) => ({ ...s, [pos]: target[s.id] }));
  };

  /* ----- Clipboard ----- */
  const copyShapes = (e, cut) => {
    if (editing || !sel.length) return;
    // Shared with other presentations (and tabs): Paste in another deck works.
    setClip('shapes', cloneDeck(selShapes));
    const text = selShapes.map(shapeText).filter(Boolean).join('\n');
    if (e?.clipboardData) { e.clipboardData.setData('text/plain', text || ' '); e.clipboardData.setData('application/x-workdrive-shapes', 'shapes'); e.preventDefault(); }
    if (cut) deleteShapes();
  };
  const pasteShapes = () => {
    const c = getClip('shapes');
    if (!c) return false;
    // Each paste of the same copy lands a little further down and right; a new copy starts again.
    if (clip.current?.at !== c.at) clip.current = { at: c.at, n: 0 };
    clip.current.n += 1;
    const n = clip.current.n;
    addShapes(freshShapes(c.data).copies.map((s) => ({ ...s, ph: null, x: s.x + 20 * n, y: s.y + 20 * n })));
    return true;
  };
  const insertPicture = async (file, at) => {
    if (!file || !/^image\//.test(file.type)) { toast(t('Choose a picture file (PNG, JPG or GIF)'), { type: 'warning' }); return; }
    try {
      const { src: data, natW, natH } = await imageToDataUrl(file, 1600);
      const src = await storeDataUrl(data);
      const k = Math.min(1, (SW * 0.6) / natW, (SH * 0.6) / natH);
      const w = Math.round(natW * k); const h = Math.round(natH * k);
      addShapes([{ id: uid('sh'), kind: 'image', x: Math.round(at ? at.x - w / 2 : (SW - w) / 2), y: Math.round(at ? at.y - h / 2 : (SH - h) / 2), w, h, rot: 0, src, alt: file.name.replace(/\.[^.]+$/, '') }]);
    } catch (err) { toast(errText(err, 'Could not insert the picture'), { type: 'error' }); }
  };
  const onPaste = (e) => {
    if (readOnly) return;
    if (editing) {
      // Paste into text: keep simple formatting only.
      const html = e.clipboardData.getData('text/html');
      e.preventDefault();
      if (html) document.execCommand('insertHTML', false, sanitizeHtml(html.replace(/^[\s\S]*<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, '')));
      else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      return;
    }
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); insertPicture(file); return; }
    if (e.clipboardData.types.includes('application/x-workdrive-shapes') && pasteShapes()) { e.preventDefault(); return; }
    const text = e.clipboardData.getData('text/plain');
    if (text) { e.preventDefault(); addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 200, w: SW - 240, h: 80, rot: 0, html: sanitizeHtml(text.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '<br>'}</p>`).join('')), text: { size: 18 } }]); }
  };

  /* ----- Pointer interaction on the slide ----- */
  const toSlide = (e) => { const r = canvasRef.current.querySelector('.pp-canvas-slide').getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; };
  const bounds = (list) => {
    const x1 = Math.min(...list.map((s) => s.x)); const y1 = Math.min(...list.map((s) => s.y));
    const x2 = Math.max(...list.map((s) => s.x + s.w)); const y2 = Math.max(...list.map((s) => s.y + s.h));
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };
  const draggingRef = useRef(0); // when a drag last moved something (the rail waits for its end)
  const liveEdit = (fn) => { draggingRef.current = Date.now(); fn(target(deckRef.current)); setVer((v) => v + 1); };
  const endLive = () => { draggingRef.current = 0; changed(); };
  // Each slide's fingerprint for the rail, worked out once per change (not during drags).
  const railRevs = useRef({ ver: -1, revs: new Map(), sig: '' });
  if (railRevs.current.ver !== ver && Date.now() - draggingRef.current > 1500) {
    const d = deckRef.current;
    railRevs.current = { ver, revs: new Map(d.slides.map((sl) => [sl.id, fingerprint(JSON.stringify(sl))])),
      sig: fingerprint(JSON.stringify([d.size, d.theme, d.variant, d.custom, d.hf, d.master, d.pkg?.ref, Object.keys(d.layers || {}).length])) };
  }

  /** Phones: a sideways swipe on the slide (not on an object) goes to the next or previous slide. */
  const swipeSlides = (e) => {
    const x0 = e.clientX; const y0 = e.clientY;
    const onMove = () => {};
    const onUp = (ev) => {
      offDrag(drags, onMove, onUp);
      const dx = ev.clientX - x0; const dy = ev.clientY - y0;
      if (ev.type === 'pointerup' && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) goSlide(live.current.cur + (dx < 0 ? 1 : -1));
    };
    onDrag(drags, onMove, onUp);
  };
  const onSlideDown = (e) => {
    if (e.button !== 0) return;
    setCtx(null);
    if (editing && textRef.current?.contains(e.target)) return; // clicks inside the text being edited place the caret
    const p = toSlide(e);
    if (insertMode) {
      e.preventDefault();
      const kind = insertMode;
      const start = p;
      let rect = null;
      const onMove = (ev) => {
        const q = toSlide(ev);
        let x = Math.min(start.x, q.x); let y = Math.min(start.y, q.y); let w = Math.abs(q.x - start.x); let h = Math.abs(q.y - start.y);
        if (ev.shiftKey && kind !== 'line' && kind !== 'arrow') { const m = Math.max(w, h); w = m; h = m; x = q.x < start.x ? start.x - m : start.x; y = q.y < start.y ? start.y - m : start.y; }
        rect = { x, y, w, h, flipH: q.x < start.x, flipV: q.y < start.y };
        setMarquee({ ...rect, draw: kind });
      };
      const onUp = () => {
        offDrag(drags, onMove, onUp);
        setMarquee(null); setInsertMode(null);
        const tiny = !rect || (rect.w < 5 && rect.h < 5);
        const [dw, dh] = kind === 'textbox' ? [400, 60] : kind === 'line' || kind === 'arrow' ? [240, 0] : [200, 150];
        const r = tiny ? { x: start.x - (kind === 'textbox' ? 0 : dw / 2), y: start.y - dh / 2, w: dw, h: dh } : rect;
        const extra = kind === 'line' || kind === 'arrow' ? { flipH: !tiny && rect.flipH !== rect.flipV ? true : undefined } : {};
        addShapes([makeShape(kind, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h), extra)], { edit: kind === 'textbox' });
      };
      onDrag(drags, onMove, onUp);
      return;
    }
    const cropH = e.target.closest('[data-crop]')?.dataset.crop;
    if (cropH && one && cropId === one.id) { startCropDrag(e, cropH, { ...one }); return; }
    if (cropId) setCropId(null);
    const handle = e.target.closest('[data-handle]')?.dataset.handle;
    const hitEl = e.target.closest('.pp-canvas-slide .pp-shape[data-id]');
    const hitId = hitEl?.dataset.id;
    const hitShape = hitId && slide.shapes.find((s) => s.id === hitId);
    if (!readOnly && handle?.startsWith('g-') && groupSel) { e.preventDefault(); if (blockedByFinal()) return; startGroupDrag(e, handle.slice(2)); return; }
    if (!readOnly && /^end[01]$/.test(handle || '') && one?.kind === 'line') { e.preventDefault(); if (blockedByFinal()) return; startLineDrag(e, Number(handle.slice(3)), { ...one }); return; }
    if (!readOnly && handle && one) { e.preventDefault(); if (blockedByFinal()) return; commitText(); startHandleDrag(e, handle, { ...one }); return; } // a snapshot: the live shape changes while dragging
    if (!hitShape) {
      commitText();
      if (!e.shiftKey) setSel([]);
      if (phone && e.pointerType === 'touch' && !masterView) { swipeSlides(e); return; } // phones: a finger swipes between slides
      if (readOnly) return;
      const start = p;
      const base = e.shiftKey ? sel : [];
      const onMove = (ev) => {
        const q = toSlide(ev);
        const r = { x: Math.min(start.x, q.x), y: Math.min(start.y, q.y), w: Math.abs(q.x - start.x), h: Math.abs(q.y - start.y) };
        setMarquee(r);
        const inside = slide.shapes.filter((s) => s.x >= r.x && s.y >= r.y && s.x + s.w <= r.x + r.w && s.y + s.h <= r.y + r.h).map((s) => s.id);
        setSel(expandGroups(slide.shapes, [...new Set([...base, ...inside])]));
      };
      const onUp = () => { offDrag(drags, onMove, onUp); setMarquee(null); focusCanvas(); };
      onDrag(drags, onMove, onUp);
      return;
    }
    e.preventDefault();
    if (editing && editing !== hitId) commitText();
    if (readOnly) { setSel([hitId]); return; }
    // Format painter: one click copies the formatting onto this shape.
    if (painter.current) {
      const f = painter.current;
      painter.current = null;
      updShapes([hitId], (s) => ({ ...s, fill: f.fill, line: f.line, shadow: f.shadow, text: { ...s.text, ...f.text } }));
      setSel([hitId]);
      return;
    }
    const wasOnly = sel.length === 1 && sel[0] === hitId;
    const members = groupMembers(slide.shapes, hitId);
    // A click selects the whole group; a second click on it selects just that object (as in PowerPoint).
    const wasGroup = members.length > 1 && sel.length === members.length && members.every((m) => sel.includes(m));
    let ids = sel;
    if (e.shiftKey || e.ctrlKey) { ids = sel.includes(hitId) ? sel.filter((x) => !members.includes(x)) : [...new Set([...sel, ...members])]; setSel(ids); return; }
    if (!sel.includes(hitId)) { ids = members; setSel(ids); }
    // Empty placeholders go straight into typing, like PowerPoint.
    if (hitShape.ph && !hitShape.html && editing !== hitId) { startEditing(hitId); return; }
    // A click on a box's words (or in a table cell) puts the caret there once the button is let go, as in PowerPoint;
    // a click on the box's empty part or edge only selects it, and a drag moves it.
    const onText = members.length === 1 && (hitShape.kind === 'text' || hitShape.kind === 'shape') && editing !== hitId
      && pointOnText(hitEl.querySelector('.pp-text'), e.clientX, e.clientY, e.target);
    const startPos = Object.fromEntries(slide.shapes.filter((s) => ids.includes(s.id)).map((s) => [s.id, { x: s.x, y: s.y }]));
    const others = slide.shapes.filter((s) => !ids.includes(s.id));
    let moved = false;
    const onMove = (ev) => {
      const q = toSlide(ev);
      let dx = q.x - p.x; let dy = q.y - p.y;
      if (!moved && Math.hypot(dx, dy) * scale < 4) return;
      // Marked as Final: moving shapes is a change like any other (the resize handles check this too).
      if (!moved && blockedByFinal()) { offDrag(drags, onMove, onUp); return; }
      moved = true;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      // Smart guides: snap edges / centres to the slide and to other shapes.
      const cur0 = bounds(slide.shapes.filter((s) => ids.includes(s.id)).map((s) => ({ ...s, x: startPos[s.id].x, y: startPos[s.id].y })));
      const xs = [0, SW / 2, SW, ...others.flatMap((s) => [s.x, s.x + s.w / 2, s.x + s.w])];
      const ys = [0, SH / 2, SH, ...others.flatMap((s) => [s.y, s.y + s.h / 2, s.y + s.h])];
      const snap = (v0, size, cands, d) => {
        let best = null;
        for (const [off, kind] of [[0, 's'], [size / 2, 'c'], [size, 'e']]) for (const c of cands) { const diff = c - (v0 + d + off); if (Math.abs(diff) <= 6 / scale && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, at: c, kind }; }
        return best;
      };
      const sx2 = ev.altKey ? null : snap(cur0.x, cur0.w, xs, dx);
      const sy2 = ev.altKey ? null : snap(cur0.y, cur0.h, ys, dy);
      if (sx2) dx += sx2.diff;
      if (sy2) dy += sy2.diff;
      setGuides([...(sx2 ? [{ v: true, at: sx2.at }] : []), ...(sy2 ? [{ v: false, at: sy2.at }] : [])]);
      liveEdit((sl) => sl.shapes.forEach((s) => { if (startPos[s.id]) { s.x = Math.round(startPos[s.id].x + dx); s.y = Math.round(startPos[s.id].y + dy); } }));
    };
    const onUp = (ev) => {
      offDrag(drags, onMove, onUp);
      setGuides([]);
      if (moved) endLive();
      else if (wasGroup) setSel([hitId]);
      else if ((wasOnly || onText) && (hitShape.kind === 'text' || hitShape.kind === 'shape')) startEditing(hitId, { x: ev.clientX, y: ev.clientY });
      else focusCanvas();
    };
    onDrag(drags, onMove, onUp);
  };

  /** Resize a selected group as one box: members move and scale with it (Shift keeps the proportions). */
  const startGroupDrag = (e, h) => {
    const start = toSlide(e);
    const members = selShapes.map((s) => ({ ...s }));
    const box = bounds(members);
    const onMove = (ev) => {
      const q = toSlide(ev);
      const nb = dragBox(box, h, q.x - start.x, q.y - start.y, ev.shiftKey || members.some((m) => m.kind === 'image'));
      const next = new Map(resizeGroup(members, box, nb).map((m) => [m.id, m]));
      liveEdit((sl) => sl.shapes.forEach((s) => { const m = next.get(s.id); if (m) Object.assign(s, { x: m.x, y: m.y, w: m.w, h: m.h }); }));
    };
    const onUp = () => { offDrag(drags, onMove, onUp); endLive(); focusCanvas(); };
    onDrag(drags, onMove, onUp);
  };
  /** Drag one end of a line (Shift snaps to 45°). */
  const startLineDrag = (e, end, s0) => {
    const other = lineEnds(s0)[1 - end];
    const onMove = (ev) => {
      let q = toSlide(ev);
      if (ev.shiftKey) { const a = Math.round(Math.atan2(q.y - other.y, q.x - other.x) / (Math.PI / 4)) * (Math.PI / 4); const r = Math.hypot(q.x - other.x, q.y - other.y); q = { x: other.x + r * Math.cos(a), y: other.y + r * Math.sin(a) }; }
      const n = moveLineEnd(s0, end, q.x, q.y);
      liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) { Object.assign(s, { x: n.x, y: n.y, w: n.w, h: n.h }); if (n.flipH) s.flipH = true; else delete s.flipH; if (n.flipV) s.flipV = true; else delete s.flipV; } });
    };
    const onUp = () => { offDrag(drags, onMove, onUp); endLive(); focusCanvas(); };
    onDrag(drags, onMove, onUp);
  };
  const startHandleDrag = (e, handle, s0) => {
    const c = { x: s0.x + s0.w / 2, y: s0.y + s0.h / 2 };
    const th = ((s0.rot || 0) * Math.PI) / 180;
    const cos = Math.cos(th); const sin = Math.sin(th);
    const start = toSlide(e);
    const onMove = (ev) => {
      const q = toSlide(ev);
      if (handle === 'rot') {
        let ang = (Math.atan2(q.y - c.y, q.x - c.x) * 180) / Math.PI + 90;
        if (ev.shiftKey) ang = Math.round(ang / 15) * 15;
        ang = ((Math.round(ang) % 360) + 360) % 360;
        liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) s.rot = ang; });
        return;
      }
      const dx = q.x - start.x; const dy = q.y - start.y;
      const lx = dx * cos + dy * sin; const ly = -dx * sin + dy * cos;
      const sxs = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
      const sys = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
      let w1 = s0.w + sxs * lx; let h1 = s0.h + sys * ly;
      const minW = s0.kind === 'line' ? 0 : 8;
      w1 = Math.max(minW, w1); h1 = Math.max(s0.kind === 'line' ? 0 : 8, h1);
      if ((ev.shiftKey || s0.kind === 'image') && sxs && sys && s0.w && s0.h) { const k = Math.max(w1 / s0.w, h1 / s0.h); w1 = s0.w * k; h1 = s0.h * k; }
      const ax = c.x + (-sxs * s0.w / 2) * cos - (-sys * s0.h / 2) * sin;
      const ay = c.y + (-sxs * s0.w / 2) * sin + (-sys * s0.h / 2) * cos;
      const ncx = ax + (sxs * w1 / 2) * cos - (sys * h1 / 2) * sin;
      const ncy = ay + (sxs * w1 / 2) * sin + (sys * h1 / 2) * cos;
      // The opposite handle stays put (in the shape's own rotated frame).
      liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) { s.w = Math.round(w1); s.h = Math.round(h1); s.x = Math.round(ncx - w1 / 2); s.y = Math.round(ncy - h1 / 2); } });
    };
    const onUp = () => { offDrag(drags, onMove, onUp); endLive(); focusCanvas(); };
    onDrag(drags, onMove, onUp);
  };

  /* ----- Keyboard ----- */
  const onCanvasKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openLink(); return; }
    if (k === 'F7') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) openThesaurus(); else startSpelling(); return; }
    if (editing) {
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); commitText(); focusCanvas(); return; }
      if (mod && ['b', 'i', 'u'].includes(k.toLowerCase())) { e.preventDefault(); fmtText(k.toLowerCase()); return; }
      if (mod && k.toLowerCase() === 'z') { e.preventDefault(); document.execCommand(e.shiftKey ? 'redo' : 'undo'); return; }
      if (mod && k.toLowerCase() === 'y') { e.preventDefault(); document.execCommand('redo'); return; }
      if (k === 'Tab' && !mod && caretCell()) {
        // Tab moves between table cells; Tab in the last cell adds a row (as in PowerPoint).
        e.preventDefault();
        const cell = caretCell();
        const table = cell.closest('table');
        const all = [...table.querySelectorAll('td,th')];
        let next = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
        if (!next && !e.shiftKey) next = insertRow(table, cell, true).cells[0];
        if (next) { const r = document.createRange(); r.selectNodeContents(next); const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r); rangeRef.current = r.cloneRange(); }
        return;
      }
      if (k === 'Tab' && !mod) {
        const an = window.getSelection()?.anchorNode;
        const li = (an?.nodeType === 1 ? an : an?.parentElement)?.closest('li');
        e.preventDefault();
        if (li) fmtText('indent', e.shiftKey ? -1 : 1); else document.execCommand('insertText', false, '\t');
      }
      if (mod && (k === ']' || k === '[')) { e.preventDefault(); fmtText('grow', k === ']' ? 1 : -1); }
      if (mod && ['e', 'l', 'r', 'j'].includes(k.toLowerCase())) { e.preventDefault(); fmtText('align', { e: 'center', l: 'left', r: 'right', j: 'justify' }[k.toLowerCase()]); }
      return; // other keys type into the text (Ctrl+S reaches the preview)
    }
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'F5') { handled(); startShow(e.altKey ? { mode: 'presenter' } : e.shiftKey ? {} : { start: 0 }); return; }
    if (k === 'Escape' && drawTool != null) { handled(); setDrawTool(null); return; }
    if ((k === 'Escape' || k === 'Enter') && cropId) { handled(); setCropId(null); return; }
    // Ctrl+Arrow nudges the selection by a single point (handled with the other arrow keys below).
    const fineNudge = e.ctrlKey && sel.length && !readOnly && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k);
    if (mod && !fineNudge) {
      const lk = k.toLowerCase();
      if (lk === 'g') { handled(); if (e.shiftKey) doUngroup(); else doGroup(); return; }
      if (lk === 'z') { handled(); if (e.shiftKey) redo(); else undo(); return; }
      if (lk === 'y') { handled(); redo(); return; }
      if (lk === 'a' && !readOnly) { handled(); setSel(slide.shapes.map((s) => s.id)); return; }
      if (lk === 'd' && !readOnly) { handled(); duplicateShapes(); return; }
      if (lk === 'm' && !readOnly) { handled(); addSlide(); return; }
      if (lk === 'f') { handled(); openFind(false); return; }
      if (lk === 'h' && !readOnly) { handled(); openFind(true); return; }
      if (lk === 'p') { handled(); printDeck(deckRef.current, name); return; }
      if (['b', 'i', 'u'].includes(lk) && sel.length && !readOnly) { handled(); fmtText(lk); return; }
      if ((k === ']' || k === '[') && sel.length && !readOnly) { handled(); fmtText('grow', k === ']' ? 1 : -1); return; }
      if (['e', 'l', 'r', 'j'].includes(lk) && sel.length && !readOnly) { handled(); fmtText('align', { e: 'center', l: 'left', r: 'right', j: 'justify' }[lk]); return; }
      return;
    }
    if (k === 'Escape') { if (insertMode) { handled(); setInsertMode(null); return; } if (sel.length) { handled(); setSel([]); return; } return; }
    if ((k === 'PageDown' || k === 'PageUp') || (!sel.length && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(k))) {
      handled();
      goSlide(cur + (['PageDown', 'ArrowDown', 'ArrowRight'].includes(k) ? 1 : -1));
      return;
    }
    if (readOnly) return;
    if ((k === 'Delete' || k === 'Backspace') && sel.length) { handled(); deleteShapes(); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k) && sel.length) {
      handled();
      const step = e.ctrlKey ? 1 : e.shiftKey ? 24 : 6;
      const [dx, dy] = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[k];
      updShapes(sel, (s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
      return;
    }
    if ((k === 'Enter' || k === 'F2') && one && (one.kind === 'text' || one.kind === 'shape')) { handled(); startEditing(one.id); return; }
    if (k === 'Tab' && slide.shapes.length) {
      handled();
      const i = slide.shapes.findIndex((s) => s.id === sel[0]);
      const n = slide.shapes[(i + (e.shiftKey ? -1 : 1) + slide.shapes.length) % slide.shapes.length];
      setSel([n.id]);
      return;
    }
    // Typing on a selected shape opens it for typing, at once, so the next keys land in the text. The key is added
    // at the end of its text (in a table: in its first cell); a stray key never wipes a box's words or a table.
    // (Someone else typing in the box: startEditing says so and nothing changes.)
    if (k.length === 1 && !e.altKey && one && (one.kind === 'text' || one.kind === 'shape')) {
      handled();
      startEditing(one.id, { text: k });
    }
  };
  /** Copy slides (with fresh ids when pasted). */
  const copySlides = (cut) => {
    if (inMaster()) return;
    commitText();
    setClip('slide', cloneDeck(deckRef.current.slides[cur]));
    toast(cut ? t('Slide cut') : t('Slide copied'), { type: 'info', duration: 1500 });
    if (cut) deleteSlide(cur);
  };
  const pasteSlides = () => {
    if (inMaster()) return;
    const c = getClip('slide')?.data;
    if (!c) { toast(t('Copy or cut a slide first'), { type: 'info' }); return; }
    const copy = copySlide(c, animId);
    // From another presentation: its layout and original-file links don't apply here.
    if (!deckRef.current.slides.some((x) => x.id === c.id) && c.srcPkg !== deckRef.current.pkg?.ref) { delete copy.srcLayout; delete copy.srcPkg; }
    mutate((d) => { d.slides.splice(cur + 1, 0, copy); });
    setCur(cur + 1); setSel([]);
  };
  const onRailKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    // Ctrl+Up / Ctrl+Down move the slide; with Shift, to the start / end
    if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !readOnly) {
      e.preventDefault(); e.stopPropagation();
      const n = deckRef.current.slides.length;
      const to = e.shiftKey ? (e.key === 'ArrowUp' ? 0 : n) : e.key === 'ArrowUp' ? cur - 1 : cur + 2;
      if (to >= 0 && to <= n && to !== cur && to !== cur + 1) moveSlide(cur, to);
      return;
    }
    if (mod && !readOnly && ['c', 'x', 'v'].includes(e.key.toLowerCase())) {
      e.preventDefault(); e.stopPropagation();
      if (e.key.toLowerCase() === 'v') pasteSlides(); else copySlides(e.key.toLowerCase() === 'x');
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); goSlide(cur + (e.key === 'ArrowDown' || e.key === 'PageDown' ? 1 : -1)); return; }
    if (e.key === 'Home') { e.preventDefault(); goSlide(0); return; }
    if (e.key === 'End') { e.preventDefault(); goSlide(deck.slides.length - 1); return; }
    if (readOnly) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSlide(); return; }
    if (e.key === 'Enter' && !mod) { e.preventDefault(); addSlide(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSlide(); return; }
    if (mod && e.key.toLowerCase() === 'm') { e.preventDefault(); addSlide(); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  };

  /* ----- Find & replace (across all slides) ----- */
  // Every occurrence on every slide — in shapes (across formatting changes) and in the speaker notes — as { si, id | notes, k }.
  const matches = useMemo(() => {
    if (!find.open || !find.text) return [];
    const out = [];
    const re = findRe(find.text, find.matchCase);
    deck.slides.forEach((sl, si) => {
      sl.shapes.forEach((s) => { if (s.html) for (let k = 0, n = countInHtml(s.html, find.text, find.matchCase); k < n; k++) out.push({ si, id: s.id, k }); });
      const notes = String(sl.notes || '');
      re.lastIndex = 0;
      let k = 0;
      for (let m = re.exec(notes); m; m = re.exec(notes)) { if (!m[0]) { re.lastIndex += 1; continue; } out.push({ si, notes: true, k: k++ }); }
    });
    return out;
  }, [find.open, find.text, find.matchCase, deck, deck.slides, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const goMatch = (i) => {
    if (!matches.length) return;
    const k = ((i % matches.length) + matches.length) % matches.length;
    setFind((f) => ({ ...f, idx: k }));
    commitText();
    setCur(matches[k].si);
    if (matches[k].notes) { setNotesOpen(true); setSel([]); } else setSel([matches[k].id]);
  };
  const notesReplace = (text, k) => {
    const re = findRe(find.text, find.matchCase);
    let n = -1;
    return text.replace(re, (m) => { n += 1; return k < 0 || n === k ? find.repl : m; });
  };
  const replaceOne = () => {
    const m = matches[find.idx % matches.length];
    if (!m) return;
    commitText();
    if (m.notes) mutate((d) => { const sl = d.slides[m.si]; if (sl) sl.notes = notesReplace(sl.notes || '', m.k); });
    else mutate((d) => { const s = d.slides[m.si].shapes.find((x) => x.id === m.id); if (s) s.html = editHtml(s.html, (r) => replaceInRoot(r, find.text, find.matchCase, find.repl, m.k)); });
  };
  const replaceAll = () => {
    commitText();
    let n = 0;
    mutate((d) => d.slides.forEach((sl) => {
      sl.shapes.forEach((s) => { if (s.html && countInHtml(s.html, find.text, find.matchCase)) s.html = editHtml(s.html, (r) => { n += replaceInRoot(r, find.text, find.matchCase, find.repl, -1); }); });
      if (sl.notes) { const before = sl.notes; let c = 0; sl.notes = before.replace(findRe(find.text, find.matchCase), () => { c += 1; return find.repl; }); n += c; }
    }));
    toast(n ? t('{n, plural, one {Replaced # occurrence} other {Replaced # occurrences}}', { n }) : t('Nothing to replace'), { type: n ? 'success' : 'info' });
  };
  const openFind = (replace) => { setFind((f) => ({ ...f, open: true, replace: replace && !readOnly, idx: 0 })); setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0); };

  /** Options for writing .pptx here: pictures of slides (Slide Zoom) and of SmartArt drawn by the editor. */
  const pptxOpts = () => {
    const deck = deckRef.current;
    return {
      slideImage: async (sl) => (await import('./render.jsx')).slideImage(deck, sl, 960),
      graphicImage: async (x) => { const g = graphicElement(x, themeOf(deck)); return svgToPng(g.el, g.w, g.h); },
    };
  };
  const download = async () => {
    setMenu(null);
    commitText();
    try {
      const blob = await deckToPptx(deckRef.current, pptxOpts());
      if (import.meta.env?.DEV) { const { readZip } = await import('../utils/zip'); const problems = checkPackage(await readZip(blob)); if (problems.length) console.warn('pptx structure problems', problems); } // eslint-disable-line no-console
      saveBlob(blob, `${name.replace(/\.[^.]+$/, '') || 'Presentation'}.pptx`);
    } catch (err) { toast(errText(err, 'Could not create the PowerPoint file'), { type: 'error' }); }
  };

  /* ----- Ribbon ----- */
  const P = { menu, setMenu };
  const selAnnounce = !masterView && slide && sel.length === 1 && slide.shapes.some((x) => x.id === sel[0])
    ? t('Selected: {what}, {n} of {total}', { what: shapeAria(slide.shapes.find((x) => x.id === sel[0])), n: slide.shapes.findIndex((x) => x.id === sel[0]) + 1, total: slide.shapes.length })
    : sel.length > 1 ? t('{n} objects selected', { n: sel.length }) : '';
  // the opened file's layouts, each drawn as a slide (with its placeholders' prompts)
  const fileLayoutPreviews = useMemo(() => fileLayouts(deck).map((l) => ({ ...l, preview: { ...newSlide(deck, l.key), id: `lp-${l.path}` } })), [deck.layers, deck.pkg?.ref]); // eslint-disable-line react-hooks/exhaustive-deps
  const tShape = one && (one.kind === 'text' || one.kind === 'shape') ? one : textShapes()[0];
  const td = tShape ? textDefaults(tShape, theme) : null;
  const curSize = td?.size ?? 18;
  const curFont = td?.font ?? theme.body;
  /** The layouts to pick from: the opened file's own (its template, drawn as they look), then the built-in ones. */
  const layoutButtons = (onPick, current) => (
    <>
      {fileLayoutPreviews.length > 0 && (
        <>
          <div className="pp-layouts-head">{t('From this presentation')}</div>
          <div className="pp-layouts">
            {fileLayoutPreviews.map(({ key, name, preview }) => (
              <button key={key} type="button" className={`pp-layout ${current === key ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); onPick(key); }}>
                <span className="pp-layout-mini file"><Thumb deck={deck} slide={preview} width={102} prompts /></span>
                <span>{name}</span>
              </button>
            ))}
          </div>
          <div className="pp-layouts-head">{t('Built-in')}</div>
        </>
      )}
      <div className="pp-layouts">
        {Object.entries(LAYOUTS).map(([k, l]) => (
          <button key={k} type="button" className={`pp-layout ${current === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); onPick(k); }}>
            <span className="pp-layout-mini">{l.phs.map((p, i) => <i key={i} className={p.ph} style={{ left: `${(p.x / 1280) * 100}%`, top: `${(p.y / 720) * 100}%`, width: `${(p.w / 1280) * 100}%`, height: `${(p.h / 720) * 100}%` }} />)}</span>
            <span>{t(l.name)}</span>
          </button>
        ))}
      </div>
    </>
  );
  const layoutPicker = (onPick, id, label, big, current) => (
    <Drop id={id} {...P} big={big} icon={LayoutTemplate} label={label} showLabel={!big}>
      {layoutButtons(onPick, slide?.srcLayout && fileLayoutPreviews.some((l) => l.path === slide.srcLayout) ? FILE_LAYOUT + slide.srcLayout : current)}
    </Drop>
  );
  const shapesGallery = (id, big) => (
    <Drop id={id} {...P} big={big} icon={Shapes} label={t('Shapes')}>
      <div className="pp-shape-grid">
        {SHAPE_GALLERY.map(([k, l]) => (
          <button key={k} type="button" className="pp-shape-pick" onMouseDown={keep} onClick={() => pickShape(k)} aria-label={t(l)} data-tip={t(l)}>
            <svg viewBox="-4 -4 108 108" width="26" height="26">
              {k === 'line' ? <line x1="0" y1="100" x2="100" y2="0" stroke="currentColor" strokeWidth="8" /> : k === 'arrow' ? <><line x1="0" y1="100" x2="88" y2="12" stroke="currentColor" strokeWidth="8" /><path d="M100 0 L60 10 L90 40 Z" fill="currentColor" /></>
                : k === 'textbox' ? <><rect x="2" y="2" width="96" height="96" fill="none" stroke="currentColor" strokeWidth="6" /><text x="50" y="72" fontSize="60" textAnchor="middle" fill="currentColor">A</text></>
                  : k === 'rect' ? <rect x="2" y="12" width="96" height="76" fill="none" stroke="currentColor" strokeWidth="6" /> : k === 'roundRect' ? <rect x="2" y="12" width="96" height="76" rx="16" fill="none" stroke="currentColor" strokeWidth="6" />
                    : k === 'ellipse' ? <ellipse cx="50" cy="50" rx="48" ry="40" fill="none" stroke="currentColor" strokeWidth="6" /> : <path d={geomPath(k)} fill="none" stroke="currentColor" strokeWidth="6" />}
            </svg>
          </button>
        ))}
      </div>
    </Drop>
  );
  const outlineMenu = (
    <>
      <Palette none noneLabel={t('No Outline')} onPick={(c) => { setMenu(null); if (c) setLineColor(c); fmtShape({ line: c ? { ...(one?.line && one.line !== 'none' ? one.line : { w: 1 }), color: c } : 'none' }); }} />
      <div className="sx-menu-head">{t('Weight')}</div>
      {[0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => <MenuItem key={w} label={t('{w} pt', { w })} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, line: { color: (s.line && s.line !== 'none' ? s.line.color : null) || lineColor, w, dash: s.line?.dash } })); }} />)}
      <div className="sx-menu-head">{t('Dashes')}</div>
      {[['solid', 'Solid'], ['dash', 'Dash'], ['dot', 'Round Dot']].map(([k, l]) => <MenuItem key={k} label={t(l)} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, line: { color: lineColor, w: 1.5, ...(s.line && s.line !== 'none' ? s.line : {}), dash: k } })); }} />)}
    </>
  );

  /* ----- Insert: pictures drawn from SVG (charts, SmartArt, icons) ----- */
  const today = new Date().toLocaleDateString(undefined, { dateStyle: 'long' });
  const insertDrawn = async (el, w, h, alt) => {
    setDlg(null); setMenu(null);
    try {
      const src = await storeDataUrl(await svgToPng(el, w, h));
      const k = Math.min(1, (SW * 0.7) / w, (SH * 0.7) / h);
      const ww = Math.round(w * k); const hh = Math.round(h * k);
      addShapes([{ id: uid('sh'), kind: 'image', x: Math.round((SW - ww) / 2), y: Math.round((SH - hh) / 2), w: ww, h: hh, rot: 0, src, alt: String(alt || '').slice(0, 200) }]);
    } catch (err) { toast(errText(err, 'Could not insert it'), { type: 'error' }); }
  };
  const insertWordArt = (wa) => {
    setMenu(null);
    addShapes([{ id: uid('sh'), kind: 'text', x: Math.round(SW / 2 - 360), y: Math.round(SH / 2 - 70), w: 720, h: 140, rot: 0, html: `<p>${escHtml(t('Your text here'))}</p>`, text: { size: 66, align: 'center', valign: 'middle', b: true, wa } }], { edit: true });
  };
  const insertMedia = async (file, media) => {
    if (!file) return;
    if (file.size > MAX_MEDIA_FILE) { toast(t('That file is too big (the limit is {mb} MB). Use Online Video for longer clips.', { mb: MAX_MEDIA_FILE / 1024 / 1024 }), { type: 'warning' }); return; }
    if (blockedByFinal()) return;
    // The file is kept as a separate media file (not inside the presentation's data), so saving stays small and fast.
    const src = await storeMedia(file);
    const [w, h] = media === 'audio' ? [96, 96] : [640, 360];
    addShapes([{ id: uid('sh'), kind: 'media', media, src, title: file.name, alt: file.name.replace(/\.[^.]+$/, ''), x: Math.round((SW - w) / 2), y: Math.round((SH - h) / 2), w, h, rot: 0 }]);
  };
  const insertOnlineVideo = ({ url, title }) => {
    const src = onlineVideoSrc(url);
    if (!src) { toast(t('Paste the https:// address of the video'), { type: 'warning' }); return; }
    if (!embedUrl(url)) toast(t('This site can’t be played inside the slide: in the slide show the video opens in a new tab. YouTube, Vimeo, Dailymotion, Loom and Stream videos play in the slide.'), { type: 'info', duration: 7000 });
    setDlg(null);
    addShapes([{ id: uid('sh'), kind: 'media', media: 'online', src, title: title || url, alt: title || 'Online video', x: Math.round((SW - 640) / 2), y: Math.round((SH - 360) / 2), w: 640, h: 360, rot: 0 }]);
  };
  /** Insert → Link (Ctrl+K): a link on the text being edited, or on the selected objects. */
  const openLink = () => {
    setMenu(null);
    if (editing) { restoreRange(); linkRange.current = rangeRef.current?.cloneRange() || null; setDlg({ kind: 'link', text: true }); return; }
    if (!sel.length) { toast(t('Select an object or some text to link'), { type: 'info' }); return; }
    setDlg({ kind: 'link', link: one?.link || null });
  };
  const linkRange = useRef(null);
  const applyLink = (link) => {
    const d = dlg;
    setDlg(null);
    if (d?.text) {
      const el = textRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const s2 = window.getSelection();
      if (linkRange.current) { s2.removeAllRanges(); s2.addRange(linkRange.current); }
      const href = link.url || `#slide-${link.slide}`;
      if (s2.isCollapsed) document.execCommand('insertHTML', false, `<a href="${href.replace(/"/g, '&quot;')}">${href.replace(/</g, '&lt;')}</a>`);
      else document.execCommand('createLink', false, href);
      return;
    }
    updShapes(sel, (s) => ({ ...s, link }));
  };
  const setHf = (hf, all = true) => { setDlg(null); mutate((d, sl) => { if (all) { d.hf = validHf(hf); d.slides.forEach((x) => { delete x.hf; }); } else sl.hf = validHf(hf); }); };

  /* ----- Home → Sections ----- */
  const sections = sectionRanges(deck);
  const sectionAt = (i) => sections.find((s) => i >= s.start && i <= s.end) || null;
  const addSection = () => { setMenu(null); setDlg({ kind: 'section', name: 'Untitled Section' }); };
  const renameSection = (sec = sectionAt(cur)) => {
    setMenu(null);
    if (!sec || sec.id === '_default') { if (sec) addSection(); return; }
    setDlg({ kind: 'section', id: sec.id, name: sec.name });
  };
  const saveSection = (d0, name) => {
    setDlg(null);
    const nm = name.trim() || 'Untitled Section';
    if (d0.id) mutate((d) => { d.sections = d.sections.map((s) => (s.id === d0.id ? { ...s, name: nm } : s)); });
    else mutate((d) => { d.sections = [...(d.sections || []).filter((s) => s.first !== d.slides[cur].id), { id: uid('sec'), name: nm, first: d.slides[cur].id }]; });
  };
  const removeSection = (sec = sectionAt(cur), withSlides = false) => {
    setMenu(null);
    if (!sec) return;
    mutate((d) => {
      if (withSlides) { const ids = new Set(d.slides.slice(sec.start, sec.end + 1).map((s) => s.id)); d.slides = d.slides.filter((s) => !ids.has(s.id)); if (!d.slides.length) d.slides.push(newSlide(d, 'title')); }
      d.sections = (d.sections || []).filter((s) => s.id !== sec.id);
    });
    if (withSlides) setCur(Math.max(0, Math.min(sec.start, deckRef.current.slides.length - 1)));
  };
  const foldSections = (collapsed, sec) => mutate((d) => { d.sections = (d.sections || []).map((s) => (!sec || s.id === sec.id ? { ...s, collapsed } : s)); });

  /* ----- Draw ----- */
  const [pens, setPens] = useState(() => [
    { kind: 'pen', color: '#000000', w: 2.5 }, { kind: 'pen', color: '#E00000', w: 2.5 }, { kind: 'pencil', color: '#404040', w: 1.5 }, { kind: 'highlighter', color: '#FFF100', w: 16 },
  ]);
  const [drawTool, setDrawTool] = useState(null); // index of a pen, 'eraser', or null (select)
  const [inkToShape, setInkToShape] = useState(false);
  const [liveInk, setLiveInk] = useState(null);
  const penOf = (t) => (typeof t === 'number' ? pens[t] : null);
  const onDrawDown = (e) => {
    const pen = penOf(drawTool);
    e.preventDefault(); e.stopPropagation();
    if (drawTool === 'eraser') {
      const erase = (ev) => { const p = toSlide(ev); const hit = deckRef.current.slides[cur].shapes.filter((s) => inkHit(s, p.x, p.y, 8 / scale)).map((s) => s.id); if (hit.length) mutate((_, sl) => { sl.shapes = sl.shapes.filter((s) => !hit.includes(s.id)); }); };
      erase(e);
      const up = () => { offDrag(drags, erase, up); };
      onDrag(drags, erase, up);
      return;
    }
    if (!pen) return;
    const p0 = toSlide(e);
    const pts = [[p0.x, p0.y]];
    setLiveInk({ pts: [...pts], pen });
    const move = (ev) => { const p = toSlide(ev); pts.push([p.x, p.y]); setLiveInk({ pts: [...pts], pen }); };
    const up = () => {
      offDrag(drags, move, up);
      setLiveInk(null);
      const thin = thinPoints(pts);
      if (!thin.length) return;
      const guess = inkToShape && recognizeShape(thin);
      if (guess) {
        const geom = { rect: 'rect', ellipse: 'ellipse', triangle: 'triangle', diamond: 'diamond' }[guess.shape];
        const shape = guess.shape === 'line' || guess.shape === 'lineUp'
          ? { id: uid('sh'), kind: 'line', geom: 'line', x: Math.round(guess.x), y: Math.round(guess.y), w: Math.round(guess.w), h: Math.round(guess.h), rot: 0, line: { color: pen.color, w: Math.max(1, pen.w) }, ...(guess.shape === 'lineUp' ? { flipH: true } : {}) }
          : { id: uid('sh'), kind: 'shape', geom, x: Math.round(guess.x), y: Math.round(guess.y), w: Math.round(guess.w), h: Math.round(guess.h), rot: 0, fill: 'none', line: { color: pen.color, w: Math.max(1, pen.w) }, html: '' };
        mutate((_, sl) => { sl.shapes.push(shape); });
        return;
      }
      mutate((_, sl) => { sl.shapes.push(inkShape(uid('sh'), thin, pen)); });
    };
    onDrag(drags, move, up);
  };

  /* ----- Design ----- */
  const setVariant = (v) => mutate((d) => { d.variant = v; });
  const setBg = (bg) => mutate((_, sl) => { sl.bg = validBg(bg); });
  const pickBgPicture = () => bgInput.current?.click();
  const bgInput = useRef(null);
  const onBgFile = async (file) => {
    if (!file || !/^image\//.test(file.type)) return;
    try { const { src } = await imageToDataUrl(file, 1920); setBg({ type: 'image', src: await storeDataUrl(src) }); } catch (err) { toast(errText(err, 'Could not use that picture'), { type: 'error' }); }
  };

  /* ----- Review: spelling, thesaurus, accessibility, comments ----- */
  const wordsMod = useRef(null);
  const loadWords = async () => {
    if (!wordsMod.current) { const m = await import('../sheet/words'); wordsMod.current = { ...m.loadDictionary(), synonyms: m.synonyms }; }
    try { JSON.parse(localStorage.getItem('wd-dict') || '[]').forEach((w) => wordsMod.current.dict.add(String(w).toLowerCase())); } catch { /* none */ }
    return wordsMod.current;
  };
  const ignored = useRef(new Set());
  /** The next misspelling from slide `from` (and shape `afterShape`) on, wrapping round once. */
  const findMisspelling = (m, from, afterShape) => {
    const d = deckRef.current;
    for (let n = 0; n <= d.slides.length; n += 1) {
      const si = (from + n) % d.slides.length;
      const sl = d.slides[si];
      let shapes = sl.shapes;
      if (n === 0 && afterShape) shapes = shapes.slice(shapes.findIndex((s) => s.id === afterShape) + 1);
      for (const s of shapes) {
        if (s.text?.noProof) continue;
        const text = shapeText(s);
        for (const w of wordsIn(text)) {
          if (ignored.current.has(w.word.toLowerCase()) || isKnown(w.word, m.dict)) continue;
          return { slide: si, shapeId: s.id, kind: 'Spelling', text: w.word, start: w.start, before: text.slice(Math.max(0, w.start - 30), w.start), after: text.slice(w.start + w.word.length, w.start + w.word.length + 30), suggestions: suggest(w.word, m.dict, m.rank), message: '' };
        }
      }
    }
    return null;
  };
  const startSpelling = async () => {
    commitText(); setMenu(null);
    const m = await loadWords();
    const issue = findMisspelling(m, cur);
    setPane('spell'); setProof({ issue, checked: deckRef.current.slides.length });
    if (issue) { setCur(issue.slide); setSel([issue.shapeId]); }
  };
  const replaceIn = (s, from, to, all) => {
    let done = false;
    const html = editHtml(s.html, (root) => {
      const walker = root.ownerDocument.createTreeWalker(root, 4);
      const re = new RegExp(`(^|[^\\p{L}\\p{N}'])(${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}\\p{N}'])`, all ? 'gu' : 'u');
      for (let t = walker.nextNode(); t && !(done && !all); t = walker.nextNode()) {
        if (re.test(t.nodeValue)) { t.nodeValue = t.nodeValue.replace(re, (_, pre) => `${pre}${to}`); done = true; }
        re.lastIndex = 0;
      }
    });
    return done ? { ...s, html } : s;
  };
  const proofNext = async (issue) => {
    const m = await loadWords();
    const nextIssue = findMisspelling(m, issue.slide, issue.shapeId) || findMisspelling(m, issue.slide);
    setProof((p) => ({ ...p, issue: nextIssue }));
    if (nextIssue) { setCur(nextIssue.slide); setSel([nextIssue.shapeId]); }
  };
  const proofChange = (to, all) => {
    const issue = proof.issue;
    if (!issue) return;
    mutate((d) => {
      if (all) d.slides.forEach((sl) => { sl.shapes = sl.shapes.map((s) => (s.html ? replaceIn(s, issue.text, to, true) : s)); });
      else { const sl = d.slides[issue.slide]; sl.shapes = sl.shapes.map((s) => (s.id === issue.shapeId ? replaceIn(s, issue.text, to, false) : s)); }
    });
    proofNext(issue);
  };
  const proofIgnore = (all, add) => {
    const issue = proof.issue;
    if (!issue) return;
    const w = issue.text.toLowerCase();
    ignored.current.add(w);
    if (add) { try { const list = JSON.parse(localStorage.getItem('wd-dict') || '[]'); localStorage.setItem('wd-dict', JSON.stringify([...new Set([...list, w])])); } catch { /* storage blocked */ } }
    if (!all && !add) { /* Ignore Once still skips this word for the rest of the check */ }
    proofNext(issue);
  };
  const openThesaurus = async () => {
    setMenu(null);
    const s2 = window.getSelection();
    const word = (editing && s2 ? s2.toString() : '').trim().split(/\s+/)[0] || '';
    const m = await loadWords();
    setThes({ word, list: word ? m.synonyms(word) : [] });
    setPane('thes');
  };
  const runA11y = () => {
    commitText(); setMenu(null);
    const issues = accessibilityIssues(deckRef.current, {
      textOf: shapeText, colorOf: (s) => textDefaults(s, theme).color,
      bgOf: (sl) => { const b = validBg(sl.bg); return typeof b === 'string' ? b : b?.type === 'gradient' ? b.c1 : theme.bg; },
    });
    // (the issue names and texts stay English in extras.js; shown here in the chosen language)
    const where = (text) => text.replace(/^Slide (\d+)(?:: (Video or audio|Picture)$)?/, (m, n, what) => (what ? t('Slide {n}: {what}', { n, what: t(what) }) : t('Slide {n}', { n })));
    setA11y(issues.map((x) => ({ ...x, group: x.kind, title: where(x.text), why: A11Y_WHY[x.kind] ? t(A11Y_WHY[x.kind]) : '', fix: x.fix === 'alt' ? 'alt' : undefined })));
    setPane('a11y');
  };
  const myName = author || 'You';
  const comments = slide.comments || [];
  const addComment = (text) => {
    mutate((_, sl) => { sl.comments = [...(sl.comments || []), { id: uid('cm'), author: myName, at: Date.now(), text, ...(one ? { shapeId: one.id } : {}), replies: [] }]; });
    setCommentDraft('');
  };
  const editComment = (id, fn) => mutate((_, sl) => { sl.comments = (sl.comments || []).map((c) => (c.id === id ? fn({ ...c, replies: [...(c.replies || [])] }) : c)); });
  const stepComment = (dir) => {
    const d = deckRef.current;
    for (let n = 1; n <= d.slides.length; n += 1) {
      const i = (cur + dir * n + d.slides.length * n) % d.slides.length;
      if (d.slides[i].comments?.length) { goSlide(i); setPane('comments'); return; }
    }
    if (comments.length) setPane('comments'); else toast(t('There are no comments in this presentation'), { type: 'info' });
  };

  /* ----- View: outline ----- */
  const setOutlineTitle = (si, text) => mutate((d) => {
    const sl = d.slides[si];
    let t = sl.shapes.find((s) => s.ph === 'title');
    if (!t) { t = layoutShapes('titleOnly', d)[0]; sl.shapes.unshift(t); }
    t.html = text.trim() ? `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` : '';
  });
  const setOutlineBody = (si, text) => mutate((d) => {
    const sl = d.slides[si];
    let b = sl.shapes.find((s) => s.ph === 'body' || s.ph === 'subtitle');
    if (!b) { if (!text.trim()) return; b = layoutShapes('content', d)[1]; sl.shapes.push(b); }
    b.html = linesToHtml(text, b.ph === 'body');
  });
  const keepTimings = (times, total) => {
    if (!Object.keys(times).length) return;
    setDlg({ kind: 'confirm', title: t('Rehearse Timings'), message: t('The total time for the slide show was {time}. Do you want to keep the new slide timings?', { time: clock(total) }), okLabel: t('Keep Timings'), cancelLabel: t('Don’t Keep'),
      onOk: () => { mutate((d) => d.slides.forEach((s) => { if (times[s.id] != null) s.transition = { ...(s.transition || { type: 'none', dur: 0.6 }), after: times[s.id] }; })); toast(t('Slide timings saved'), { type: 'success' }); } });
  };

  /* ----- Shape Format / Picture Format ----- */
  const [cropId, setCropId] = useState(null);
  const changePicInput = useRef(null);
  /** Apply a patch (object, or function of the shape) to every selected shape. */
  const patchSel = (patch) => updShapes(sel, (s) => (typeof patch === 'function' ? patch(s) : { ...s, ...patch }));
  const patchFx = (fx) => patchSel((s) => { const n = { ...s, fx: { ...(s.fx || {}), ...fx } }; if ('shadow' in fx) delete n.shadow; Object.keys(n.fx).forEach((k) => { if (n.fx[k] == null || n.fx[k] === false) delete n.fx[k]; }); return n; });
  const doGroup = () => {
    if (sel.length < 2) { toast(t('Select two or more objects to group'), { type: 'info' }); return; }
    const gid = uid('grp');
    mutate((_, sl) => { sl.shapes = groupShapes(sl.shapes.map((s) => (sel.includes(s.id) ? (({ group, ...r }) => r)(s) : s)), sel, gid); });
  };
  const doUngroup = () => { if (!selShapes.some((s) => s.group)) return; mutate((_, sl) => { sl.shapes = ungroupShapes(sl.shapes, sel); }); };
  const shapePath2D = (s) => {
    const d = s.kind === 'shape' && geomPath(s.geom);
    if (d) return new Path2D(scalePath(d, s.w, s.h));
    const p = new Path2D();
    if (s.geom === 'ellipse') p.ellipse(s.w / 2, s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
    else if (s.geom === 'roundRect' && p.roundRect) p.roundRect(0, 0, s.w, s.h, Math.min(s.w, s.h) * 0.17);
    else p.rect(0, 0, s.w, s.h);
    return p;
  };
  /** Shape Format → Merge Shapes: draw the shapes' outlines combined and keep the result as a picture. */
  const mergeShapes = async (op) => {
    setMenu(null);
    const list = selShapes.filter((s) => s.kind === 'shape' || s.kind === 'text');
    if (list.length < 2) { toast(t('Select two or more shapes to merge'), { type: 'info' }); return; }
    const bb = bounds(list);
    const k = 2;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(bb.w * k)); cv.height = Math.max(1, Math.ceil(bb.h * k));
    const g = cv.getContext('2d');
    g.scale(k, k);
    const f0 = validFill(list[0].fill);
    const color = typeof f0 === 'string' && f0 !== 'none' ? f0 : f0?.c1 || theme.accent;
    list.forEach((s, i) => {
      g.save();
      g.globalCompositeOperation = i === 0 ? 'source-over' : MERGE_OPS[op][1];
      g.translate(s.x - bb.x + s.w / 2, s.y - bb.y + s.h / 2);
      g.rotate(((s.rot || 0) * Math.PI) / 180);
      g.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
      g.translate(-s.w / 2, -s.h / 2);
      g.fillStyle = color;
      g.fill(shapePath2D(s));
      g.restore();
    });
    const merged = { id: uid('sh'), kind: 'image', x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.w), h: Math.round(bb.h), rot: 0, src: await storeDataUrl(cv.toDataURL('image/png')), alt: `Merged shape (${MERGE_OPS[op][0]})` };
    const ids = list.map((s) => s.id);
    mutate((_, sl) => {
      const at = sl.shapes.findIndex((s) => ids.includes(s.id));
      sl.shapes = sl.shapes.filter((s) => !ids.includes(s.id));
      sl.shapes.splice(Math.max(0, at), 0, merged);
      sl.anims = (sl.anims || []).filter((a) => !ids.includes(a.shapeId));
    });
    setSel([merged.id]);
  };
  const startCropDrag = (e, h, s0) => {
    e.preventDefault(); e.stopPropagation();
    // in the picture's own frame, so a rotated picture crops along its own edges
    const onMove = (ev) => { const q = toSlide(ev); const patch = cropRotated(s0, h, q.x, q.y); liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) { Object.assign(s, patch); if (!patch.crop) delete s.crop; } }); };
    const onUp = () => { offDrag(drags, onMove, onUp); endLive(); };
    onDrag(drags, onMove, onUp);
  };
  const startCrop = () => {
    setMenu(null);
    const pic = selShapes.find((s) => s.kind === 'image');
    if (!pic) { toast(t('Select a picture to crop it'), { type: 'info' }); return; }
    commitText(); setSel([pic.id]); setCropId(cropId === pic.id ? null : pic.id); focusCanvas();
  };
  const cropRatio = (rw, rh) => { setMenu(null); updShapes(selShapes.filter((s) => s.kind === 'image').map((s) => s.id), (s) => { const p = cropToRatio(s, rw, rh); const n = { ...s, ...p }; if (!p.crop) delete n.crop; return n; }); };
  const changePicture = async (file) => {
    if (!file || !one || one.kind !== 'image') return;
    try {
      const { src: data, natW, natH } = await imageToDataUrl(file, 1600);
      const src = await storeDataUrl(data);
      updShapes([one.id], (s) => { const n = { ...s, src, h: Math.round((s.w * natH) / natW), alt: file.name.replace(/\.[^.]+$/, '') }; delete n.crop; return n; });
    } catch (err) { toast(errText(err, 'Could not use that picture'), { type: 'error' }); }
  };
  const resetPicture = () => { setMenu(null); patchSel((s) => { const n = { ...s }; ['adj', 'alpha', 'fx', 'mask', 'shadow'].forEach((k) => delete n[k]); n.line = 'none'; return n; }); };
  const selMove = (id, d) => mutate((_, sl) => {
    const i = sl.shapes.findIndex((s) => s.id === id); const j = i + d;
    if (i < 0 || j < 0 || j >= sl.shapes.length) return;
    [sl.shapes[i], sl.shapes[j]] = [sl.shapes[j], sl.shapes[i]];
  });

  /* ----- Table Design / Layout ----- */
  const [tblPen, setTblPen] = useState({ color: '#000000', w: 1 });
  const [, setTblVer] = useState(0);
  const isTableShape = (s) => !!s && s.kind === 'text' && /<table[\s>]/i.test(s.html || '');
  const caretCell = () => { const a = window.getSelection()?.anchorNode; const el = a && (a.nodeType === 1 ? a : a.parentElement); return el && textRef.current?.contains(el) ? el.closest('td,th') : null; };
  const tableShape = one && isTableShape(one) ? one : null;
  /** Cells the selection covers (the caret's cell when nothing is selected). */
  const selectedCells = (table) => {
    const s2 = window.getSelection();
    if (!s2?.rangeCount) return [];
    const r = s2.getRangeAt(0);
    const cells = [...table.querySelectorAll('td,th')].filter((c) => r.intersectsNode(c));
    if (r.collapsed || cells.length <= 1) { const c = caretCell(); return c ? [c] : cells; }
    return cells;
  };
  /**
   * Run a table command. While typing in the table it changes the table in place (and keeps the caret); otherwise
   * it changes the selected table shape, using its first cell for row/column commands.
   */
  const tableOp = (fn) => {
    setMenu(null);
    if (editing && textRef.current) {
      const table = caretCell()?.closest('table') || textRef.current.querySelector('table');
      if (!table) return;
      const cells = selectedCells(table);
      const keepCell = fn(table, cells.length ? cells : [table.rows[0]?.cells[0]].filter(Boolean));
      const focus = (keepCell && keepCell.isConnected && keepCell) || table.querySelector('td,th');
      if (focus && textRef.current.contains(focus)) {
        const r = document.createRange(); r.selectNodeContents(focus); r.collapse(true);
        const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r); rangeRef.current = r.cloneRange();
      }
      setTblVer((v) => v + 1);
      return;
    }
    if (!tableShape) return;
    updShapes([tableShape.id], (s) => ({ ...s, html: editHtml(s.html, (root) => { const t = root.querySelector('table'); if (t) fn(t, [t.rows[0]?.cells[0]].filter(Boolean)); }) }));
  };
  /** The classes of the table being edited or selected (for the ribbon's checkboxes and style). */
  const tableCls = (() => {
    if (editing && textRef.current) return textRef.current.querySelector('table')?.getAttribute('class') || '';
    const m = /<table[^>]*class="([^"]*)"/i.exec(tableShape?.html || '');
    return m ? m[1] : '';
  })();
  const setTableClass = (fn) => tableOp((t) => {
    const cls = new Set((t.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    cls.add('pp-tbl');
    fn(cls);
    t.setAttribute('class', [...cls].join(' '));
  });
  const styleCells = (css) => tableOp((t, cells) => { cells.forEach((c) => Object.entries(css).forEach(([k, v]) => { if (v == null) c.style.removeProperty(k); else c.style.setProperty(k, v); })); return cells[0]; });
  const splitTarget = useRef(null);

  /* ----- Insert: equation, screenshot, screen recording, action buttons, zoom, 3D models ----- */
  const [recording, setRecording] = useState(null); // { stop } while a screen recording runs
  const insertEquation = (src) => {
    setDlg(null);
    if (!src.trim()) return;
    if (editing) { restoreRange(); document.execCommand('insertHTML', false, `${eqHtml(src)}&nbsp;`); return; }
    addShapes([{ id: uid('sh'), kind: 'text', x: Math.round(SW / 2 - 300), y: Math.round(SH / 2 - 50), w: 600, h: 100, rot: 0, html: `<p>${eqHtml(src)}</p>`, text: { size: 32, align: 'center', valign: 'middle' } }]);
  };
  const screenshot = async () => {
    setMenu(null);
    if (!navigator.mediaDevices?.getDisplayMedia) { toast(t('This browser can’t take screenshots'), { type: 'warning' }); return; }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const v = document.createElement('video'); v.srcObject = stream; v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 300));
      const cv = document.createElement('canvas'); cv.width = v.videoWidth; cv.height = v.videoHeight;
      cv.getContext('2d').drawImage(v, 0, 0);
      const src = await storeDataUrl(cv.toDataURL('image/jpeg', 0.85));
      const k = Math.min(1, (SW * 0.8) / cv.width, (SH * 0.8) / cv.height);
      const w = Math.round(cv.width * k); const h = Math.round(cv.height * k);
      addShapes([{ id: uid('sh'), kind: 'image', x: Math.round((SW - w) / 2), y: Math.round((SH - h) / 2), w, h, rot: 0, src, alt: 'Screenshot' }]);
    } catch (err) { if (err?.name !== 'NotAllowedError') toast(errText(err, 'Could not take the screenshot'), { type: 'error' }); }
    finally { stream?.getTracks().forEach((t) => t.stop()); }
  };
  const screenRecording = async () => {
    if (recording) { recording.stop(); return; }
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') { toast(t('This browser can’t record the screen'), { type: 'warning' }); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm', videoBitsPerSecond: 1_200_000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(null);
        const blob = new Blob(chunks, { type: 'video/webm' });
        insertMedia(new File([blob], 'Screen Recording.webm', { type: 'video/webm' }), 'video').catch((err) => toast(errText(err, 'Could not insert it'), { type: 'error' }));
      };
      stream.getVideoTracks()[0].addEventListener('ended', () => { if (rec.state === 'recording') rec.stop(); });
      rec.start(1000);
      setRecording({ stop: () => { if (rec.state === 'recording') rec.stop(); } });
      toast(t('Recording the screen. Choose Stop Recording (or stop sharing) when you’re done.'), { type: 'info' });
    } catch (err) { if (err?.name !== 'NotAllowedError') toast(errText(err, 'Could not record the screen'), { type: 'error' }); }
  };
  const insertAction = (action) => {
    setMenu(null);
    const [label, sym] = ACTIONS[action];
    addShapes([{ id: uid('sh'), kind: 'shape', geom: 'roundRect', x: Math.round(SW - 150), y: Math.round(SH - 110), w: 90, h: 64, rot: 0, fill: theme.accent, line: 'none', html: `<p>${sym}</p>`, text: { size: 24, align: 'center', valign: 'middle' }, link: { action }, name: `Action Button: ${label}`, alt: label }]);
  };
  /** Zoom: a live thumbnail of another slide that jumps to it in the slide show. */
  const zoomShape = (slideId, x, y, w) => ({ id: uid('sh'), kind: 'zoom', slideId, x, y, w, h: Math.round((w * SH) / SW), rot: 0, line: { color: '#BFBFBF', w: 1 }, name: 'Slide Zoom' });
  // Zooms jump between slides: not on the master (a summary slide added there would be hidden behind master view).
  const insertSlideZoom = (slideId) => { setMenu(null); if (inMaster()) return; addShapes([zoomShape(slideId, Math.round(SW / 2 - 200), Math.round(SH / 2 - 120), 400)]); };
  const insertSummaryZoom = () => {
    setMenu(null);
    if (inMaster()) return;
    commitText();
    const targets = deckRef.current.slides.filter((s) => !s.hidden).slice(0, 12);
    if (!targets.length) { toast(t('Add more slides first'), { type: 'info' }); return; }
    const cols = Math.min(4, targets.length); const rows = Math.ceil(targets.length / cols);
    const gap = 24; const w = Math.floor((SW - 160 - gap * (cols - 1)) / cols); const th = Math.round((w * SH) / SW);
    const top = Math.max(170, Math.round((SH - rows * th - (rows - 1) * gap) / 2) + 40);
    mutate((d) => {
      const sl = newSlide(d, 'titleOnly', [`<p>${escHtml(t('Summary'))}</p>`]);
      targets.forEach((t, i) => sl.shapes.push(zoomShape(t.id, 80 + (i % cols) * (w + gap), top + Math.floor(i / cols) * (th + gap), w)));
      d.slides.splice(cur + 1, 0, sl);
    });
    setCur(cur + 1); setSel([]);
  };
  const insertModel = (m) => insertDrawn(m.svg(), 200, 200, `3D model: ${m.label}`);

  /* ----- Home: text direction, columns, Replace Fonts, Reuse Slides, Designer ----- */
  const setTextProp = (k, v) => { setMenu(null); patchSel((x) => ((x.kind === 'text' || x.kind === 'shape') ? { ...x, text: { ...(x.text || {}), [k]: v } } : x)); };
  const reuseInput = useRef(null);
  const onReuseFile = async (file) => {
    if (!file) return;
    try {
      const other = await pptxToDeck(file);
      setDlg({ kind: 'reuse', other, pick: other.slides.map((s) => s.id) });
    } catch (err) { toast(errText(err, 'Could not read that presentation'), { type: 'error' }); }
  };
  const reuseSlides = (other, ids) => {
    setDlg(null);
    const picked = other.slides.filter((s) => ids.includes(s.id));
    if (!picked.length) return;
    mutate((d) => {
      // new ids, with animation triggers following their shapes; the other file's comments, layout and original-file links stay behind
      const copies = picked.map((s) => { const c = copySlide(s, animId); delete c.srcLayout; delete c.srcPkg; return c; });
      d.slides.splice(cur + 1, 0, ...copies);
    });
    toast(t('{n, plural, one {# slide added} other {# slides added}}', { n: picked.length }), { type: 'success' });
    persistDeckMedia(deckRef.current).then((n) => { if (n) toast(t('Some pictures or objects of the inserted slides couldn’t be stored in this browser'), { type: 'warning' }); });
  };
  const applyIdea = (idea) => mutate((_, sl) => {
    sl.shapes = idea.shapes.map((x) => (String(x.id).startsWith('dz-') ? { ...x, id: uid('sh') } : x)).map((x) => { const n = { ...x }; if (n.crop === undefined) delete n.crop; return n; });
  });

  /* ----- Draw: lasso, ink replay ----- */
  const [lasso, setLasso] = useState(null);
  const [inkReplay, setInkReplay] = useState(0);
  const onLassoDown = (e) => {
    e.preventDefault(); e.stopPropagation();
    const pts = [[toSlide(e).x, toSlide(e).y]];
    setLasso([...pts]);
    const move = (ev) => { const p2 = toSlide(ev); pts.push([p2.x, p2.y]); setLasso([...pts]); };
    const up = () => {
      offDrag(drags, move, up);
      setLasso(null);
      const inside = slide.shapes.filter((x) => !x.hidden && pointInPoly([x.x + x.w / 2, x.y + x.h / 2], pts)).map((x) => x.id);
      setSel(expandGroups(slide.shapes, inside)); // Lasso Select stays on until Esc or Select
    };
    onDrag(drags, move, up);
  };
  const replayCss = () => {
    const inks = slide.shapes.filter((x) => x.kind === 'ink');
    return inks.map((x, i) => `.pp-ink-replay [data-id="${x.id}"] path{stroke-dasharray:1;stroke-dashoffset:1;animation:pp-ink-draw 0.7s linear ${(i * 0.5).toFixed(2)}s forwards;}`).join('\n');
  };

  /* ----- Review: compare, language, Smart Lookup, Translate ----- */
  const compareInput = useRef(null);
  const onCompareFile = async (file) => {
    if (!file) return;
    try {
      const other = await pptxToDeck(file, { keepPackage: false });
      setDlg({ kind: 'compare', name: file.name, diffs: compareDecks(deckToSlides(deckRef.current), deckToSlides(other)), other });
    } catch (err) { toast(errText(err, 'Could not read that presentation'), { type: 'error' }); }
  };
  const lookupText = () => {
    const s2 = window.getSelection()?.toString().trim();
    return s2 || (one ? shapeText(one).trim().slice(0, 200) : '');
  };
  const openWeb = (url) => { setMenu(null); window.open(url, '_blank', 'noopener'); };
  const notAvailable = (k) => { setMenu(null); toast(t('{command} is not available in this version of the presentation editor.', { command: t(NOT_AVAILABLE[k]) }), { type: 'info', duration: 5000 }); };
  /** Smart Lookup and Translate send the selected text to Microsoft Bing: ask once per session first. */
  const webLookup = (what) => {
    const q = lookupText();
    if (!q) { toast(t('Select some text first'), { type: 'info' }); return; }
    const url = what === 'translate' ? `https://www.bing.com/translator?text=${encodeURIComponent(q)}` : `https://www.bing.com/search?q=${encodeURIComponent(q)}`;
    if (consent.web) { openWeb(url); return; }
    setMenu(null);
    setDlg({ kind: 'confirm', title: what === 'translate' ? t('Translate') : t('Smart Lookup'), okLabel: t('Send and Open'), cancelLabel: t('Cancel'),
      message: t('{command} sends the selected text to Microsoft Bing, an outside service, and opens the result in a new tab:\n\n“{text}”\n\nDon’t use it for confidential text. You won’t be asked again in this session.', { command: what === 'translate' ? t('Translate') : t('Smart Lookup'), text: `${q.slice(0, 160)}${q.length > 160 ? '…' : ''}` }),
      onOk: () => { consent.web = true; openWeb(url); } });
  };

  /* ----- Record tab, Export to Video, ink kept after a show, Mark as Final ----- */
  const keepNarration = async (clips, times) => {
    const urls = {};
    let big = 0;
    for (const [id, blob] of Object.entries(clips)) { try { urls[id] = await storeMedia(blob); } catch { big += 1; } }
    mutate((d) => d.slides.forEach((sl) => {
      if (urls[sl.id]) sl.narration = urls[sl.id];
      if (times[sl.id] != null) sl.transition = { ...(sl.transition || { type: 'none', dur: 0.6 }), after: times[sl.id] };
    }));
    const n = Object.keys(urls).length;
    toast(n ? t('{n, plural, one {Narration recorded on # slide} other {Narration recorded on # slides}}', { n }) + (big ? ` ${t('({n} couldn’t be stored)', { n: big })}` : '') : t('Slide timings recorded'), { type: big ? 'warning' : 'success' });
  };
  const keepInk = (map) => setDlg({ kind: 'confirm', title: t('Ink Annotations'), message: t('Do you want to keep your ink annotations? Kept ink is added to the slides as drawings.'), okLabel: t('Keep'), cancelLabel: t('Discard'),
    onOk: () => mutate((d) => d.slides.forEach((sl) => {
      (map[sl.id] || []).forEach((st) => { if (st.pts.length) sl.shapes.push(inkShape(uid('sh'), st.pts, { kind: st.hl ? 'highlighter' : 'pen', color: st.color, w: st.w })); });
    })) });
  const clearRecording = (what, all) => {
    setMenu(null);
    mutate((d) => (all ? d.slides : [d.slides[cur]]).forEach((sl) => {
      if (what === 'narration') delete sl.narration;
      if (what === 'timing' && sl.transition) delete sl.transition.after;
    }));
  };
  const exportRec = useRef(null);
  const [videoJob, setVideoJob] = useState(null); // { done, total, ext, abort } while Export to Video runs
  /** Record → Export to Video: the slides are drawn by the editor's own renderer onto a canvas and recorded (no screen sharing). */
  const exportVideo = async () => {
    setMenu(null); commitText();
    if (videoJob) return;
    const r = await import('./render.jsx');
    const fmt = r.videoFormat();
    if (!fmt) { toast(t('This browser can’t record video'), { type: 'warning' }); return; }
    const abort = new AbortController();
    setVideoJob({ done: 0, total: 0, ext: fmt.ext, abort });
    try {
      const out = await r.recordVideo(deckRef.current, { signal: abort.signal, onProgress: (done, total) => setVideoJob((j) => (j ? { ...j, done, total } : j)) });
      saveBlob(out.blob, `${name.replace(/\.[^.]+$/, '') || 'Presentation'}.${out.ext}`);
      toast(out.ext === 'mp4' ? t('Video saved (MP4)') : t('Video saved as WebM — this browser can’t record MP4. WebM plays in Chrome, Edge, Firefox and VLC; convert it to MP4 for PowerPoint or older players.'), { type: 'success', duration: out.ext === 'mp4' ? 4000 : 9000 });
    } catch (err) { if (err?.name !== 'AbortError') toast(errText(err, 'Could not export the video'), { type: 'error' }); }
    finally { setVideoJob(null); }
  };
  const setFinal = (on) => { setMenu(null); deckRef.current.final = on || undefined; if (!on) delete deckRef.current.final; changed(); if (on) toast(t('Marked as final: this asks people not to edit (anyone can still choose Edit Anyway — it isn’t a security control)'), { type: 'info' }); };

  const sectionsGroup = (
    <Drop id="sections" {...P} icon={FolderPlus} label={t('Section')} showLabel>
      <MenuItem icon={FolderPlus} label={t('Add Section')} onClick={addSection} />
      <MenuItem label={t('Rename Section')} onClick={() => renameSection()} />
      <MenuItem label={t('Remove Section')} onClick={() => removeSection()} />
      <MenuItem label={t('Remove All Sections')} onClick={() => { setMenu(null); mutate((d) => { d.sections = []; }); }} />
      <div className="wd-sep" />
      <MenuItem label={t('Collapse All')} onClick={() => { setMenu(null); foldSections(true); }} />
      <MenuItem label={t('Expand All')} onClick={() => { setMenu(null); foldSections(false); }} />
    </Drop>
  );

  const home = (
    <>
      <Group label={t('Clipboard')}>
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={async () => { if (!pasteShapes()) { try { const t = await navigator.clipboard.readText(); if (t) addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 200, w: SW - 240, h: 80, rot: 0, html: sanitizeHtml(t.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '<br>'}</p>`).join('')), text: { size: 18 } }]); } catch { toast(t('Press Ctrl+V to paste'), { type: 'info' }); } } }} aria-label={t('Paste')} data-tip={t('Paste (Ctrl+V)')}><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">{t('Paste')}</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label={t('Paste options')} aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && <div className="wd-pop" role="menu" onKeyDown={menuKeys}><MenuItem icon={ClipboardPaste} label={t('Paste')} detail="Ctrl+V" onClick={() => { setMenu(null); if (!pasteShapes()) toast(t('Press Ctrl+V to paste from other apps'), { type: 'info' }); }} /><MenuItem icon={ImageIcon} label={t('Picture…')} onClick={() => { setMenu(null); fileInput.current?.click(); }} /></div>}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label={t('Cut')} tip={t('Cut (Ctrl+X)')} disabled={!sel.length && !editing} onClick={() => { if (editing) { restoreRange(); document.execCommand('cut'); } else { copyShapes(null, true); } }} />
          <Btn icon={Copy} label={t('Copy')} tip={t('Copy (Ctrl+C)')} disabled={!sel.length && !editing} onClick={() => { if (editing) { restoreRange(); document.execCommand('copy'); } else copyShapes(null); }} />
          <Btn icon={Paintbrush} label={t('Format Painter')} tip={t('Format Painter: copy a shape\'s look, then click another shape')} disabled={!one} onClick={() => { painter.current = { fill: one.fill, line: one.line, shadow: one.shadow, text: { ...one.text } }; toast(t('Click the shape to apply the formatting to'), { type: 'info' }); }} />
        </div>
      </Group>
      {!masterView && <Group label={t('Slides')}>
        <div className="wd-drop split big-split" data-menu="newslide">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => addSlide()} aria-label={t('New Slide')} data-tip={t('New Slide (Ctrl+M)')}><Plus size={24} strokeWidth={1.6} /><span className="wd-btn-label">{t('New Slide')}</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'newslide' ? null : 'newslide')} aria-label={t('New Slide layouts')} aria-expanded={menu === 'newslide'}><ChevronDown size={12} /></button>
          {menu === 'newslide' && (
            <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
              {layoutButtons((k) => addSlide(k), null)}
              <div className="wd-sep" />
              <MenuItem icon={CopyPlus} label={t('Duplicate Selected Slides')} detail="Ctrl+D" onClick={() => { setMenu(null); duplicateSlide(); }} />
              <MenuItem icon={FileDown} label={t('Reuse Slides…')} detail={t('From another .pptx')} onClick={() => { setMenu(null); reuseInput.current?.click(); }} />
            </div>
          )}
        </div>
        <div className="wd-col wide">
          {layoutPicker(setLayout, 'layout', t('Layout'), false, slide.layout)}
          <Btn icon={RotateCcw} label={t('Reset')} showLabel tip={t('Reset the placeholders to the layout\'s positions')} onClick={resetSlide} />
          <Btn icon={Trash2} label={t('Delete')} showLabel tip={t('Delete slide')} onClick={() => deleteSlide()} />
        </div>
        <div className="wd-col wide">
          {sectionsGroup}
        </div>
      </Group>}
      <Group label={t('Font')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label={t('Font')} value={curFont} options={FONTS} width={140} onPick={(v) => fmtText('font', v)} render={(f) => <span style={{ fontFamily: `'${f}'` }}>{f}</span>} />
            <Combo id="size" {...P} label={t('Font size')} value={curSize} options={SIZES_PT} width={58} onPick={(v) => { const n = Number(v); if (n >= 1 && n <= 400) fmtText('size', n); }} />
            <Btn icon={AArrowUp} label={t('Increase Font Size')} tip={t('Increase Font Size (Ctrl+])')} onClick={() => fmtText('grow', 1)} />
            <Btn icon={AArrowDown} label={t('Decrease Font Size')} tip={t('Decrease Font Size (Ctrl+[)')} onClick={() => fmtText('grow', -1)} />
            <Btn icon={RemoveFormatting} label={t('Clear All Formatting')} onClick={() => fmtText('clear')} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label={t('Bold')} tip={t('Bold (Ctrl+B)')} active={on('b')} onClick={() => fmtText('b')} />
            <Btn icon={Italic} label={t('Italic')} tip={t('Italic (Ctrl+I)')} active={on('i')} onClick={() => fmtText('i')} />
            <Btn icon={Underline} label={t('Underline')} tip={t('Underline (Ctrl+U)')} active={on('u')} onClick={() => fmtText('u')} />
            <Btn icon={Strikethrough} label={t('Strikethrough')} active={editing ? !!caretFmt?.s : false} onClick={() => fmtText('s')} />
            <Btn icon={Sparkles} label={t('Text Shadow')} tip={t('Shape shadow')} active={!!one?.shadow} onClick={() => fmtShape({ shadow: !one?.shadow })} disabled={!sel.length} />
            <Drop id="case" {...P} icon={CaseSensitive} label={t('Change Case')}>
              {[['sentence', 'Sentence case.'], ['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Capitalize Each Word'], ['toggle', 'tOGGLE cASE']].map(([k, l]) => <MenuItem key={k} label={t(l)} onClick={() => { setMenu(null); fmtText('case', k); }} />)}
            </Drop>
            <Drop id="hl" {...P} icon={Highlighter} label={t('Text Highlight Color')} swatch={hiColor} main={() => fmtText('hl', hiColor)}>
              <div className="wd-pal-grid hl">{HIGHLIGHTS.map((c) => <button key={c} type="button" className="wd-color big" style={{ background: c }} onMouseDown={keep} onClick={() => { setMenu(null); setHiColor(c); fmtText('hl', c); }} aria-label={c} />)}</div>
              <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => { setMenu(null); fmtText('hl', null); }}><span className="wd-chip none" /> {t('No Color')}</button>
            </Drop>
            <Drop id="fcolor" {...P} icon={Baseline} label={t('Font Color')} swatch={fontColor} main={() => fmtText('color', fontColor)}>
              <Palette automatic={theme.text} onPick={(c) => { setMenu(null); setFontColor(c); fmtText('color', c); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Paragraph')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={List} label={t('Bullets')} active={editing ? !!caretFmt?.ul : false} onClick={() => fmtText('list', 'ul')} />
            <Btn icon={ListOrdered} label={t('Numbering')} active={editing ? !!caretFmt?.ol : false} onClick={() => fmtText('list', 'ol')} />
            <Btn icon={IndentDecrease} label={t('Decrease List Level')} tip={t('Decrease List Level (Shift+Tab)')} onClick={() => fmtText('indent', -1)} />
            <Btn icon={IndentIncrease} label={t('Increase List Level')} tip={t('Increase List Level (Tab)')} onClick={() => fmtText('indent', 1)} />
            <Drop id="lh" {...P} icon={ChevronsUpDown} label={t('Line Spacing')}>
              {['1.0', '1.15', '1.5', '2.0', '2.5', '3.0'].map((v) => <MenuItem key={v} label={v} onClick={() => { setMenu(null); fmtText('lh', String(Number(v))); }} />)}
            </Drop>
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label={t('Align Left')} tip={t('Align Left (Ctrl+L)')} active={on('align', 'left')} onClick={() => fmtText('align', 'left')} />
            <Btn icon={AlignCenter} label={t('Center')} tip={t('Center (Ctrl+E)')} active={on('align', 'center')} onClick={() => fmtText('align', 'center')} />
            <Btn icon={AlignRight} label={t('Align Right')} tip={t('Align Right (Ctrl+R)')} active={on('align', 'right')} onClick={() => fmtText('align', 'right')} />
            <Btn icon={AlignJustify} label={t('Justify')} tip={t('Justify (Ctrl+J)')} active={on('align', 'justify')} onClick={() => fmtText('align', 'justify')} />
            <Drop id="valign" {...P} icon={AlignVerticalJustifyCenter} label={t('Align Text')}>
              <MenuItem icon={AlignVerticalJustifyStart} label={t('Top')} active={td?.valign === 'top'} onClick={() => { setMenu(null); fmtText('valign', 'top'); }} />
              <MenuItem icon={AlignVerticalJustifyCenter} label={t('Middle')} active={td?.valign === 'middle'} onClick={() => { setMenu(null); fmtText('valign', 'middle'); }} />
              <MenuItem icon={AlignVerticalJustifyEnd} label={t('Bottom')} active={td?.valign === 'bottom'} onClick={() => { setMenu(null); fmtText('valign', 'bottom'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Text')}>
        <div className="wd-col wide">
          <Drop id="tdir" {...P} icon={ArrowDownUp} label={t('Text Direction')} showLabel>
            {Object.entries(TEXT_DIRS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={(one?.text?.dir || 'horz') === k} onClick={() => setTextProp('dir', k === 'horz' ? undefined : k)} />)}
          </Drop>
          <Drop id="tcols" {...P} icon={Columns2} label={t('Columns')} showLabel>
            {[1, 2, 3].map((n) => <MenuItem key={n} label={t(['One Column', 'Two Columns', 'Three Columns'][n - 1])} active={(one?.text?.cols || 1) === n} onClick={() => setTextProp('cols', n > 1 ? n : undefined)} />)}
          </Drop>
        </div>
      </Group>
      <Group label={t('Designer')}>
        <Btn big icon={Sparkles} label={t('Designer')} tip={t('Design Ideas for this slide')} active={pane === 'designer'} onClick={() => setPane(pane === 'designer' ? null : 'designer')} />
      </Group>
      <Group label={t('Convert')}>
        <Drop id="tosmart" {...P} big icon={Network} label={t('Convert to SmartArt')}>
          {Object.entries(SMARTART).map(([k, v]) => (
            <MenuItem key={k} label={t(v.label)} onClick={() => {
              setMenu(null);
              const src = one && (one.kind === 'text' || one.kind === 'shape') && shapeText(one).trim() ? one : null;
              if (!src) { toast(t('Select a text box or placeholder with some lines of text'), { type: 'info' }); return; }
              commitText();
              const items = shapeText(src).split('\n').map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean).slice(0, 12);
              mutate((_, sl) => { const i = sl.shapes.findIndex((x) => x.id === src.id); if (i >= 0) sl.shapes[i] = { id: src.id, kind: 'smartart', layout: k, items, x: src.x, y: src.y, w: src.w, h: src.h, rot: 0, alt: `SmartArt: ${items.join(', ')}` }; });
            }} />
          ))}
        </Drop>
      </Group>
      <Group label={t('Drawing')}>
        {shapesGallery('shapes', true)}
        <Drop id="arrange" {...P} big icon={Layers} label={t('Arrange')}>
          <div className="sx-menu-head">{t('Order Objects')}</div>
          <MenuItem icon={BringToFront} label={t('Bring to Front')} onClick={() => { setMenu(null); arrange('front'); }} />
          <MenuItem icon={SendToBack} label={t('Send to Back')} onClick={() => { setMenu(null); arrange('back'); }} />
          <MenuItem icon={ArrowUpToLine} label={t('Bring Forward')} onClick={() => { setMenu(null); arrange('forward'); }} />
          <MenuItem icon={ArrowDownToLine} label={t('Send Backward')} onClick={() => { setMenu(null); arrange('backward'); }} />
          <div className="sx-menu-head">{selShapes.length > 1 ? t('Position Objects (to selection)') : t('Position Objects (to slide)')}</div>
          <MenuItem icon={AlignStartVertical} label={t('Align Left')} onClick={() => { setMenu(null); align('left'); }} />
          <MenuItem icon={AlignCenterVertical} label={t('Align Center')} onClick={() => { setMenu(null); align('center'); }} />
          <MenuItem icon={AlignEndVertical} label={t('Align Right')} onClick={() => { setMenu(null); align('right'); }} />
          <MenuItem icon={AlignStartHorizontal} label={t('Align Top')} onClick={() => { setMenu(null); align('top'); }} />
          <MenuItem icon={AlignCenterHorizontal} label={t('Align Middle')} onClick={() => { setMenu(null); align('middle'); }} />
          <MenuItem icon={AlignEndHorizontal} label={t('Align Bottom')} onClick={() => { setMenu(null); align('bottom'); }} />
          <MenuItem label={t('Distribute Horizontally')} onClick={() => { setMenu(null); distribute('h'); }} />
          <MenuItem label={t('Distribute Vertically')} onClick={() => { setMenu(null); distribute('v'); }} />
          <div className="sx-menu-head">{t('Rotate')}</div>
          <MenuItem icon={RotateCw} label={t('Rotate Right 90°')} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, rot: ((s.rot || 0) + 90) % 360 })); }} />
          <MenuItem icon={RotateCcw} label={t('Rotate Left 90°')} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, rot: ((s.rot || 0) + 270) % 360 })); }} />
          <MenuItem icon={FlipVertical2} label={t('Flip Vertical')} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, flipV: !s.flipV })); }} />
          <MenuItem icon={FlipHorizontal2} label={t('Flip Horizontal')} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, flipH: !s.flipH })); }} />
        </Drop>
        <Drop id="quick" {...P} big icon={Wand2} label={t('Quick Styles')}>
          <div className="pp-quick">
            {QUICK_STYLES.map((q) => (
              <button key={q.name} type="button" className="pp-quick-style" onMouseDown={keep} data-tip={t(q.name)} aria-label={t(q.name)}
                style={{ background: q.fill === 'none' ? '#fff' : q.fill, color: q.color, border: q.line === 'none' ? '1px solid transparent' : `${Math.max(1, q.line.w)}px solid ${q.line.color}`, boxShadow: q.shadow ? '2px 3px 5px rgba(0,0,0,.35)' : undefined }}
                onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, fill: q.fill, line: q.line, shadow: !!q.shadow, text: { ...s.text, color: q.color } })); }}>Abc</button>
            ))}
          </div>
        </Drop>
        <div className="wd-col">
          <Drop id="sfill" {...P} icon={PaintBucket} label={t('Shape Fill')} swatch={fillColor} main={() => fmtShape({ fill: fillColor })}>
            <Palette none noneLabel={t('No Fill')} onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtShape({ fill: c || 'none' }); }} />
          </Drop>
          <Drop id="sline" {...P} icon={PenLine} label={t('Shape Outline')} swatch={lineColor} main={() => updShapes(sel, (s) => ({ ...s, line: { w: 1, ...(s.line && s.line !== 'none' ? s.line : {}), color: lineColor } }))}>
            {outlineMenu}
          </Drop>
          <Drop id="seff" {...P} icon={Sparkles} label={t('Shape Effects')}>
            <MenuItem label={t('Shadow')} active={!!one?.shadow} onClick={() => { setMenu(null); fmtShape({ shadow: true }); }} />
            <MenuItem label={t('No Shadow')} onClick={() => { setMenu(null); fmtShape({ shadow: false }); }} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Editing')}>
        <div className="wd-col wide">
          <Btn icon={Search} label={t('Find')} showLabel tip={t('Find (Ctrl+F)')} onClick={() => openFind(false)} />
          <Drop id="replacemenu" {...P} icon={Replace} label={t('Replace')} showLabel>
            <MenuItem icon={Replace} label={t('Replace…')} detail="Ctrl+H" onClick={() => { setMenu(null); openFind(true); }} />
            <MenuItem icon={Type} label={t('Replace Fonts…')} onClick={() => { setMenu(null); const fonts = fontsUsed(deck, theme); setDlg({ kind: 'replacefonts', from: fonts[0], to: 'Aptos', fonts }); }} />
          </Drop>
          <Drop id="select" {...P} icon={MousePointer2} label={t('Select')} showLabel>
            <MenuItem label={t('Select All')} detail="Ctrl+A" onClick={() => { setMenu(null); commitText(); setSel(slide.shapes.map((s) => s.id)); focusCanvas(); }} />
          </Drop>
        </div>
      </Group>
    </>
  );

  const fx1 = one?.fx || {};
  const effectsMenu = (
    <>
      <div className="sx-menu-head">{t('Shadow')}</div>
      <MenuItem label={t('No Shadow')} active={!fx1.shadow && !one?.shadow} onClick={() => { setMenu(null); patchFx({ shadow: null }); }} />
      {Object.entries(SHADOWS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={fx1.shadow === k || (k === 'outer' && one?.shadow && !fx1.shadow)} onClick={() => { setMenu(null); patchFx({ shadow: k }); }} />)}
      <div className="sx-menu-head">{t('Glow')}</div>
      <MenuItem label={t('No Glow')} active={!fx1.glow} onClick={() => { setMenu(null); patchFx({ glow: null }); }} />
      <div className="pp-glow-grid">
        {['#156082', '#E97132', '#196B24', '#FFC000', '#A02B93', '#0F9ED5'].map((c) => GLOW_SIZES.slice(0, 3).map((g) => (
          <button key={c + g} type="button" className="pp-glow" onMouseDown={keep} onClick={() => { setMenu(null); patchFx({ glow: { color: c, size: g } }); }} aria-label={t('Glow {n} point, {color}', { n: g, color: c })} data-tip={t('{n} pt glow', { n: g })}
            style={{ boxShadow: `0 0 ${g}px ${c}` }} />
        )))}
      </div>
      <div className="sx-menu-head">{t('Soft Edges')}</div>
      <div className="pp-chip-row">{SOFT_SIZES.map((v) => <button key={v} type="button" className={`pp-chip ${(fx1.soft || 0) === v ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); patchFx({ soft: v || null }); }}>{v ? t('{w} pt', { w: v }) : t('None')}</button>)}</div>
      <div className="sx-menu-head">{t('Reflection')}</div>
      <MenuItem label={fx1.reflect ? t('No Reflection') : t('Tight Reflection')} onClick={() => { setMenu(null); patchFx({ reflect: fx1.reflect ? null : true }); }} />
      <div className="wd-sep" />
      <MenuItem label={t('More Effects Options…')} onClick={() => { setMenu(null); setPane('format'); }} />
    </>
  );
  const arrangeGroup = (
    <Group label={t('Arrange')}>
      <div className="wd-col wide">
        <Btn icon={BringToFront} label={t('Bring Forward')} showLabel onClick={() => arrange('forward')} />
        <Btn icon={SendToBack} label={t('Send Backward')} showLabel onClick={() => arrange('backward')} />
        <Btn icon={Layers} label={t('Selection Pane')} showLabel active={pane === 'selection'} onClick={() => setPane(pane === 'selection' ? null : 'selection')} />
      </div>
      <div className="wd-col wide">
        <Drop id="falign" {...P} icon={AlignStartVertical} label={t('Align')} showLabel>
          {[['left', 'Align Left', AlignStartVertical], ['center', 'Align Center', AlignCenterVertical], ['right', 'Align Right', AlignEndVertical], ['top', 'Align Top', AlignStartHorizontal], ['middle', 'Align Middle', AlignCenterHorizontal], ['bottom', 'Align Bottom', AlignEndHorizontal]].map(([k, l, I]) => <MenuItem key={k} icon={I} label={t(l)} onClick={() => { setMenu(null); align(k); }} />)}
          <div className="wd-sep" />
          <MenuItem label={t('Distribute Horizontally')} onClick={() => { setMenu(null); distribute('h'); }} />
          <MenuItem label={t('Distribute Vertically')} onClick={() => { setMenu(null); distribute('v'); }} />
        </Drop>
        <Drop id="fgroup" {...P} icon={GroupIcon} label={t('Group')} showLabel>
          <MenuItem icon={GroupIcon} label={t('Group')} detail="Ctrl+G" onClick={() => { setMenu(null); doGroup(); }} />
          <MenuItem icon={Ungroup} label={t('Ungroup')} detail="Ctrl+Shift+G" onClick={() => { setMenu(null); doUngroup(); }} />
        </Drop>
        <Drop id="frotate" {...P} icon={RotateCw} label={t('Rotate')} showLabel>
          <MenuItem icon={RotateCw} label={t('Rotate Right 90°')} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, rot: ((s.rot || 0) + 90) % 360 })); }} />
          <MenuItem icon={RotateCcw} label={t('Rotate Left 90°')} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, rot: ((s.rot || 0) + 270) % 360 })); }} />
          <MenuItem icon={FlipVertical2} label={t('Flip Vertical')} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, flipV: !s.flipV })); }} />
          <MenuItem icon={FlipHorizontal2} label={t('Flip Horizontal')} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, flipH: !s.flipH })); }} />
        </Drop>
      </div>
    </Group>
  );
  const sizeGroup = one && (
    <Group label={t('Size')} launcher={() => setPane('format')} launcherTip={t('Size & Position')}>
      <div className="wd-rows pp-size">
        <SizeBox label={t('Height')} value={inches(one.h)} onCommit={(v) => patchSel((s) => (s.lockRatio || s.kind === 'image' ? { ...s, h: fromInches(v), w: Math.round((fromInches(v) * s.w) / Math.max(1, s.h)) } : { ...s, h: fromInches(v) }))} />
        <SizeBox label={t('Width')} value={inches(one.w)} onCommit={(v) => patchSel((s) => (s.lockRatio || s.kind === 'image' ? { ...s, w: fromInches(v), h: Math.round((fromInches(v) * s.h) / Math.max(1, s.w)) } : { ...s, w: fromInches(v) }))} />
      </div>
    </Group>
  );
  const textShape = one && (one.kind === 'text' || one.kind === 'shape');
  const shapeFormatTab = (
    <>
      <Group label={t('Insert Shapes')}>
        {shapesGallery('fshapes', true)}
        <Drop id="chgshape" {...P} big icon={Shapes} label={t('Edit Shape')} wide>
          <div className="sx-menu-head">{t('Change Shape')}</div>
          <div className="pp-geom-grid">
            {Object.entries(GEOMS).map(([k, l]) => (
              <button key={k} type="button" className="wd-shape" onMouseDown={keep} data-tip={t(l)} aria-label={t(l)} onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'shape' ? { ...s, geom: k } : s)); }}>
                <svg width="20" height="20" viewBox="-4 -4 108 108" aria-hidden="true">{geomPath(k) ? <path d={geomPath(k)} fill="none" stroke="currentColor" strokeWidth="7" /> : k === 'ellipse' ? <ellipse cx="50" cy="50" rx="50" ry="50" fill="none" stroke="currentColor" strokeWidth="7" /> : <rect x="0" y="0" width="100" height="100" rx={k === 'roundRect' ? 18 : 0} fill="none" stroke="currentColor" strokeWidth="7" />}</svg>
              </button>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label={t('Shape Styles')} launcher={() => setPane('format')} launcherTip={t('Format Shape')}>
        <div className="pp-anim-quick">
          {QUICK_STYLES.slice(0, 5).map((q) => (
            <button key={q.name} type="button" className="pp-quick-style pp-quick-inline" onMouseDown={keep} data-tip={t(q.name)} aria-label={t(q.name)}
              style={{ background: q.fill === 'none' ? '#fff' : q.fill, color: q.color, border: q.line === 'none' ? '1px solid transparent' : `${Math.max(1, q.line.w)}px solid ${q.line.color}` }}
              onClick={() => patchSel((s) => ({ ...s, fill: q.fill, line: q.line, shadow: !!q.shadow, text: { ...s.text, color: q.color } }))}>
              <svg width="32" height="16" aria-hidden="true"><text x="16" y="12.5" textAnchor="middle" fill={q.color} fontSize="12" fontWeight="600" fontFamily="Aptos, Calibri, sans-serif">Abc</text></svg>
            </button>
          ))}
        </div>
        <div className="wd-col">
          <Drop id="ffill" {...P} icon={PaintBucket} label={t('Shape Fill')} showLabel swatch={fillColor} main={() => patchSel({ fill: fillColor })}>
            <Palette none noneLabel={t('No Fill')} onPick={(c) => { setMenu(null); if (c) setFillColor(c); patchSel({ fill: c || 'none' }); }} />
            <div className="sx-menu-head">{t('Gradient')}</div>
            <div className="pp-chip-row">
              {[[180, 'Linear Down'], [90, 'Linear Right'], [135, 'Linear Diagonal'], [0, 'Linear Up']].map(([a, l]) => (
                <button key={a} type="button" className="pp-grad" onMouseDown={keep} data-tip={t(l)} aria-label={t(l)} style={{ background: `linear-gradient(${a}deg, ${fillColor}, #FFFFFF)` }}
                  onClick={() => { setMenu(null); patchSel({ fill: { type: 'gradient', c1: fillColor, c2: '#FFFFFF', angle: a } }); }} />
              ))}
            </div>
          </Drop>
          <Drop id="fline" {...P} icon={PenLine} label={t('Shape Outline')} showLabel swatch={lineColor} main={() => patchSel((s) => ({ ...s, line: { w: 1, ...(s.line && s.line !== 'none' ? s.line : {}), color: lineColor } }))}>
            {outlineMenu}
            {selShapes.some((s) => s.kind === 'line') && (
              <>
                <div className="sx-menu-head">{t('Arrows')}</div>
                {[['none', 'No Arrows'], ['end', 'End Arrow'], ['start', 'Start Arrow'], ['both', 'Both Ends']].map(([k, l]) => <MenuItem key={k} label={t(l)} onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'line' ? { ...s, geom: 'line', arrow: k === 'none' ? undefined : k } : s)); }} />)}
              </>
            )}
          </Drop>
          <Drop id="ffx" {...P} icon={Sparkles} label={t('Shape Effects')} showLabel>{effectsMenu}</Drop>
        </div>
      </Group>
      {textShape && (
        <Group label={t('WordArt Styles')}>
          <div className="pp-anim-quick">
            {WORDART_STYLES.slice(0, 4).map((w) => <button key={w.cls} type="button" className="pp-wa pp-wa-inline" onMouseDown={keep} onClick={() => patchSel((s) => ({ ...s, text: { ...(s.text || {}), wa: s.text?.wa === w.cls ? undefined : w.cls } }))} aria-label={t(w.label)} data-tip={t(w.label)}><span className={`pp-text-wa ${w.cls}`}>A</span></button>)}
          </div>
          <div className="wd-col">
            <Drop id="tfill" {...P} icon={Baseline} label={t('Text Fill')} showLabel swatch={fontColor} main={() => fmtText('color', fontColor)}>
              <Palette automatic={theme.text} onPick={(c) => { setMenu(null); setFontColor(c); fmtText('color', c); }} />
            </Drop>
            <Drop id="tline" {...P} icon={Type} label={t('Text Outline')} showLabel>
              <Palette none noneLabel={t('No Outline')} onPick={(c) => { setMenu(null); patchSel((s) => ({ ...s, text: { ...(s.text || {}), stroke: c ? { color: c, w: s.text?.stroke?.w || 1 } : undefined } })); }} />
            </Drop>
            <Drop id="tfx" {...P} icon={Sparkles} label={t('Text Effects')} showLabel>
              <MenuItem label={t('No Effect')} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, text: { ...(s.text || {}), tfx: undefined } })); }} />
              <MenuItem label={t('Shadow')} active={one?.text?.tfx === 'shadow'} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, text: { ...(s.text || {}), tfx: 'shadow' } })); }} />
              <MenuItem label={t('Glow')} active={one?.text?.tfx === 'glow'} onClick={() => { setMenu(null); patchSel((s) => ({ ...s, text: { ...(s.text || {}), tfx: 'glow' } })); }} />
            </Drop>
          </div>
        </Group>
      )}
      <Group label={t('Accessibility')}>
        <Btn big icon={Captions} label={t('Alt Text')} onClick={() => setDlg({ kind: 'alt' })} disabled={!one} />
      </Group>
      {arrangeGroup}
      <Group label={t('Merge')}>
        <Drop id="merge" {...P} big icon={Combine} label={t('Merge Shapes')}>
          {Object.entries(MERGE_OPS).map(([k, [l]]) => <MenuItem key={k} label={t(l)} onClick={() => mergeShapes(k)} />)}
        </Drop>
      </Group>
      {sizeGroup}
    </>
  );

  const pic = selShapes.find((s) => s.kind === 'image');
  const picThumb = (style) => pic && <span className="pp-pic-thumb" style={style}><img src={pic.src} alt="" style={{ filter: style.filter }} /></span>;
  const pictureFormatTab = (
    <>
      <Group label={t('Adjust')}>
        <Drop id="pcorr" {...P} big icon={SunMedium} label={t('Corrections')} wide>
          <div className="sx-menu-head">{t('Brightness/Contrast')}</div>
          <div className="pp-pic-grid">
            {[-40, -20, 0, 20, 40].map((c) => [-40, -20, 0, 20, 40].map((b) => (
              <button key={`${b}${c}`} type="button" className={`pp-pic-opt ${(pic?.adj?.bright || 0) === b && (pic?.adj?.contrast || 0) === c ? 'on' : ''}`} onMouseDown={keep} aria-label={t('Brightness {b}%, contrast {c}%', { b, c })} data-tip={t('Brightness: {b}% Contrast: {c}%', { b, c })}
                onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? { ...s, adj: { ...(s.adj || {}), bright: b || undefined, contrast: c || undefined } } : s)); }}>
                {picThumb({ filter: pictureFilter({ bright: b, contrast: c }) })}
              </button>
            )))}
          </div>
          <MenuItem label={t('Picture Corrections Options…')} onClick={() => { setMenu(null); setPane('format'); }} />
        </Drop>
        <Drop id="pcolor" {...P} big icon={PaletteIcon} label={t('Color')} wide>
          <div className="sx-menu-head">{t('Color Saturation')}</div>
          <div className="pp-pic-grid row">
            {[0, 0.33, 0.66, 1, 1.33, 2].map((v) => (
              <button key={v} type="button" className={`pp-pic-opt ${(pic?.adj?.sat ?? 1) === v ? 'on' : ''}`} onMouseDown={keep} aria-label={t('Saturation {n}%', { n: Math.round(v * 100) })} data-tip={t('Saturation: {n}%', { n: Math.round(v * 100) })}
                onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? { ...s, adj: { ...(s.adj || {}), sat: v === 1 ? undefined : v } } : s)); }}>{picThumb({ filter: pictureFilter({ sat: v }) })}</button>
            ))}
          </div>
          <div className="sx-menu-head">{t('Recolor')}</div>
          <div className="pp-pic-grid row">
            {[['', 'No Recolor'], ...Object.entries(RECOLORS)].map(([k, l]) => (
              <button key={k || 'none'} type="button" className={`pp-pic-opt ${(pic?.adj?.recolor || '') === k ? 'on' : ''}`} onMouseDown={keep} aria-label={t(l)} data-tip={t(l)}
                onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? { ...s, adj: { ...(s.adj || {}), recolor: k || undefined } } : s)); }}>{picThumb({ filter: pictureFilter({ recolor: k }) })}</button>
            ))}
          </div>
        </Drop>
        <Drop id="ptrans" {...P} big icon={Droplet} label={t('Transparency')}>
          <div className="pp-pic-grid row">
            {[0, 15, 30, 50, 65, 80, 95].map((tp) => (
              <button key={tp} type="button" className={`pp-pic-opt ${Math.round((1 - (pic?.alpha ?? 1)) * 100) === tp ? 'on' : ''}`} onMouseDown={keep} aria-label={t('Transparency {n}%', { n: tp })} data-tip={t('Transparency: {n}%', { n: tp })}
                onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? { ...s, alpha: tp ? 1 - tp / 100 : undefined } : s)); }}>{picThumb({ opacity: 1 - tp / 100 })}</button>
            ))}
          </div>
        </Drop>
        <div className="wd-col wide">
          <Btn icon={ImageIcon} label={t('Change Picture')} showLabel onClick={() => changePicInput.current?.click()} />
          <Btn icon={RotateCcw} label={t('Reset Picture')} showLabel onClick={resetPicture} />
        </div>
      </Group>
      <Group label={t('Picture Styles')} launcher={() => setPane('format')} launcherTip={t('Format Picture')}>
        <div className="pp-anim-quick pp-picstyles">
          {PICTURE_STYLES.slice(0, 6).map((st) => (
            <button key={st.id} type="button" className="pp-picstyle" onMouseDown={keep} data-tip={t(st.name)} aria-label={t(st.name)}
              onClick={() => patchSel((s) => (s.kind === 'image' ? (() => { const n = { ...s, line: st.line, fx: { ...st.fx } }; delete n.shadow; if (st.mask) n.mask = st.mask; else delete n.mask; return n; })() : s))}>
              <span className={`pp-picstyle-${st.id}`} />
            </button>
          ))}
          <Drop id="pstyles" {...P} icon={null} label={t('More picture styles')} className="pp-anim-more" wide>
            <div className="pp-picstyle-grid">
              {PICTURE_STYLES.map((st) => (
                <button key={st.id} type="button" className="pp-picstyle" onMouseDown={keep} data-tip={t(st.name)} aria-label={t(st.name)}
                  onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? (() => { const n = { ...s, line: st.line, fx: { ...st.fx } }; delete n.shadow; if (st.mask) n.mask = st.mask; else delete n.mask; return n; })() : s)); }}>
                  <span className={`pp-picstyle-${st.id}`} />
                </button>
              ))}
            </div>
          </Drop>
        </div>
        <div className="wd-col">
          <Drop id="pborder" {...P} icon={PenLine} label={t('Picture Border')} showLabel>{outlineMenu}</Drop>
          <Drop id="pfx" {...P} icon={Sparkles} label={t('Picture Effects')} showLabel>{effectsMenu}</Drop>
        </div>
      </Group>
      <Group label={t('Accessibility')}>
        <Btn big icon={Captions} label={t('Alt Text')} onClick={() => setDlg({ kind: 'alt' })} disabled={!one} />
      </Group>
      {arrangeGroup}
      <Group label={t('Size')} launcher={() => setPane('format')} launcherTip={t('Size & Position')}>
        <Drop id="pcrop" {...P} big icon={Crop} label={t('Crop')} active={!!cropId}>
          <MenuItem icon={Crop} label={t('Crop')} onClick={startCrop} />
          <div className="sx-menu-head">{t('Crop to Shape')}</div>
          <div className="pp-geom-grid">
            {['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'pentagon', 'hexagon', 'star5', 'heart', 'rightArrow', 'chevron', 'parallelogram'].map((k) => (
              <button key={k} type="button" className="wd-shape" onMouseDown={keep} data-tip={t(GEOMS[k])} aria-label={t('Crop to {shape}', { shape: t(GEOMS[k]) })} onClick={() => { setMenu(null); patchSel((s) => (s.kind === 'image' ? (() => { const n = { ...s, mask: k }; if (k === 'rect') delete n.mask; return n; })() : s)); }}>
                <svg width="20" height="20" viewBox="-4 -4 108 108" aria-hidden="true">{geomPath(k) ? <path d={geomPath(k)} fill="none" stroke="currentColor" strokeWidth="7" /> : k === 'ellipse' ? <ellipse cx="50" cy="50" rx="50" ry="50" fill="none" stroke="currentColor" strokeWidth="7" /> : <rect x="0" y="0" width="100" height="100" rx={k === 'roundRect' ? 18 : 0} fill="none" stroke="currentColor" strokeWidth="7" />}</svg>
              </button>
            ))}
          </div>
          <div className="sx-menu-head">{t('Aspect Ratio')}</div>
          <div className="pp-chip-row">{[[1, 1], [4, 3], [3, 4], [16, 9], [3, 2], [2, 3]].map(([a, b2]) => <button key={`${a}:${b2}`} type="button" className="pp-chip" onMouseDown={keep} onClick={() => cropRatio(a, b2)}>{a}:{b2}</button>)}</div>
          <MenuItem label={t('Reset Crop')} onClick={() => { setMenu(null); patchSel((s) => { if (s.kind !== 'image' || !s.crop) return s; const F = fullBox(s); const n = { ...s, x: Math.round(F.x), y: Math.round(F.y), w: Math.round(F.w), h: Math.round(F.h) }; delete n.crop; return n; }); }} />
        </Drop>
        {one && (
          <div className="wd-rows pp-size">
            <SizeBox label={t('Height')} value={inches(one.h)} onCommit={(v) => patchSel((s) => ({ ...s, h: fromInches(v), w: Math.round((fromInches(v) * s.w) / Math.max(1, s.h)) }))} />
            <SizeBox label={t('Width')} value={inches(one.w)} onCommit={(v) => patchSel((s) => ({ ...s, w: fromInches(v), h: Math.round((fromInches(v) * s.h) / Math.max(1, s.w)) }))} />
          </div>
        )}
      </Group>
    </>
  );

  const tableDesignTab = (
    <>
      <Group label={t('Table Style Options')}>
        <div className="pp-tbl-opts">
          {Object.entries(TABLE_OPTIONS).map(([k, l]) => (
            <label key={k} className="wd-check" onMouseDown={keep}><input type="checkbox" checked={tableCls.split(/\s+/).includes(k)} onChange={(e) => setTableClass((c) => { if (e.target.checked) c.add(k); else c.delete(k); })} /> {t(l)}</label>
          ))}
        </div>
      </Group>
      <Group label={t('Table Styles')}>
        <div className="pp-tbl-styles">
          {Object.entries(TABLE_STYLES).map(([k, l]) => (
            <button key={k} type="button" className={`pp-tbl-style ${tableCls.includes(`ts-${k}`) ? 'on' : ''}`} onMouseDown={keep} aria-label={t(l)} data-tip={t(l)} aria-pressed={tableCls.includes(`ts-${k}`)}
              onClick={() => setTableClass((c) => { Object.keys(TABLE_STYLES).forEach((x) => c.delete(`ts-${x}`)); c.add(`ts-${k}`); })}>
              <span className="pp-text" style={{ position: 'static', padding: 0, '--pp-accent': theme.accent, '--pp-accent2': theme.accent2 }}>
                <table className={`pp-tbl ts-${k} tb-hdr tb-band`}><tbody>{[0, 1, 2, 3].map((r) => <tr key={r}>{[0, 1, 2].map((c) => <td key={c} />)}</tr>)}</tbody></table>
              </span>
            </button>
          ))}
        </div>
        <div className="wd-col">
          <Drop id="tshade" {...P} icon={PaintBucket} label={t('Shading')} showLabel>
            <Palette none noneLabel={t('No Fill')} onPick={(c) => styleCells({ 'background-color': c || null })} />
          </Drop>
          <Drop id="tborders" {...P} icon={Grid2x2} label={t('Borders')} showLabel>
            {[['all', 'All Borders'], ['outside', 'Outside Borders'], ['inside', 'Inside Borders'], ['none', 'No Border'], ['top', 'Top Border'], ['bottom', 'Bottom Border'], ['left', 'Left Border'], ['right', 'Right Border']].map(([k, l]) => (
              <MenuItem key={k} label={t(l)} onClick={() => tableOp((tb, cells) => { setBorders(tb, cells, k, `${tblPen.w}px solid ${tblPen.color}`); return cells[0]; })} />
            ))}
          </Drop>
        </div>
      </Group>
      <Group label={t('Draw Borders')}>
        <div className="wd-col wide">
          <Drop id="tpenw" {...P} icon={Minus} label={t('Pen Weight: {w} pt', { w: tblPen.w })} showLabel>
            {[0.5, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => <MenuItem key={w} label={t('{w} pt', { w })} active={tblPen.w === w} onClick={() => { setMenu(null); setTblPen({ ...tblPen, w }); }} />)}
          </Drop>
          <Drop id="tpenc" {...P} icon={PenLine} label={t('Pen Color')} showLabel swatch={tblPen.color}>
            <Palette onPick={(c) => { setMenu(null); setTblPen({ ...tblPen, color: c }); }} />
          </Drop>
        </div>
      </Group>
    </>
  );

  const tableLayoutTab = (
    <>
      <Group label={t('Table')}>
        <Drop id="tselect" {...P} big icon={MousePointer2} label={t('Select')}>
          {[['cols', 'Select Column'], ['rows', 'Select Row'], ['table', 'Select Table']].map(([k, l]) => (
            <MenuItem key={k} label={t(l)} onClick={() => tableOp((t, cells) => {
              const { grid } = gridOf(t);
              const p = posOf(grid, cells[0]) || { r: 0, c: 0 };
              const list = k === 'table' ? [...t.querySelectorAll('td,th')] : k === 'rows' ? [...new Set(grid[p.r])] : [...new Set(grid.map((row) => row[p.c]).filter(Boolean))];
              setTimeout(() => { const r = document.createRange(); r.setStartBefore(list[0]); r.setEndAfter(list[list.length - 1]); const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r); rangeRef.current = r.cloneRange(); }, 0);
              return null;
            })} />
          ))}
        </Drop>
      </Group>
      <Group label={t('Rows & Columns')}>
        <Drop id="tdelete" {...P} big icon={Trash2} label={t('Delete')}>
          <MenuItem label={t('Delete Columns')} onClick={() => tableOp((t, cells) => { deleteCols(t, cells); return null; })} />
          <MenuItem label={t('Delete Rows')} onClick={() => tableOp((t, cells) => { deleteRows(t, cells); return null; })} />
          <MenuItem label={t('Delete Table')} onClick={() => { setMenu(null); const id = (editing && slide.shapes.find((x) => x.id === editing)?.id) || tableShape?.id; if (editing) commitText(); if (id) mutate((_, sl) => { sl.shapes = sl.shapes.filter((x) => x.id !== id); }); setSel([]); }} />
        </Drop>
        <Btn big icon={ArrowUpToLine} label={t('Insert Above')} onClick={() => tableOp((t, cells) => insertRow(t, cells[0], false).cells[0])} />
        <Btn big icon={ArrowDownToLine} label={t('Insert Below')} onClick={() => tableOp((t, cells) => insertRow(t, cells[cells.length - 1], true).cells[0])} />
        <div className="wd-col wide">
          <Btn icon={ArrowLeftToLine} label={t('Insert Left')} showLabel onClick={() => tableOp((t, cells) => { insertCol(t, cells[0], false); return cells[0]; })} />
          <Btn icon={ArrowRightToLine} label={t('Insert Right')} showLabel onClick={() => tableOp((t, cells) => { insertCol(t, cells[cells.length - 1], true); return cells[0]; })} />
        </div>
      </Group>
      <Group label={t('Merge')}>
        <div className="wd-col wide">
          <Btn icon={TableCellsMerge} label={t('Merge Cells')} showLabel onClick={() => tableOp((tb, cells) => { if (cells.length < 2) { toast(t('Select two or more cells to merge'), { type: 'info' }); return cells[0]; } return mergeCells(tb, cells); })} />
          <Btn icon={TableCellsSplit} label={t('Split Cells')} showLabel onClick={() => { if (!editing) { toast(t('Click in the cell you want to split'), { type: 'info' }); return; } splitTarget.current = caretCell(); setDlg({ kind: 'split' }); }} />
        </div>
      </Group>
      <Group label={t('Cell Size')}>
        <div className="wd-col wide">
          <Btn icon={ChevronsUpDown} label={t('Distribute Rows')} showLabel onClick={() => tableOp((t, cells) => { distributeTable(t, 'rows', (editing ? slide.shapes.find((x) => x.id === editing) : tableShape)?.h || 200); return cells[0]; })} />
          <Btn icon={Columns3} label={t('Distribute Columns')} showLabel onClick={() => tableOp((t, cells) => { distributeTable(t, 'cols'); return cells[0]; })} />
        </div>
      </Group>
      <Group label={t('Alignment')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={AlignLeft} label={t('Align Left')} onClick={() => styleCells({ 'text-align': null })} />
            <Btn icon={AlignCenter} label={t('Center')} onClick={() => styleCells({ 'text-align': 'center' })} />
            <Btn icon={AlignRight} label={t('Align Right')} onClick={() => styleCells({ 'text-align': 'right' })} />
          </div>
          <div className="wd-row">
            <Btn icon={AlignVerticalJustifyStart} label={t('Align Top')} onClick={() => styleCells({ 'vertical-align': null })} />
            <Btn icon={AlignVerticalJustifyCenter} label={t('Center Vertically')} onClick={() => styleCells({ 'vertical-align': 'middle' })} />
            <Btn icon={AlignVerticalJustifyEnd} label={t('Align Bottom')} onClick={() => styleCells({ 'vertical-align': 'bottom' })} />
          </div>
        </div>
      </Group>
      {arrangeGroup}
    </>
  );

  /* Chart Design / SmartArt Design */
  const chartDesignTab = one?.kind === 'chart' && (
    <>
      <Group label={t('Chart Layouts')}>
        <Drop id="chelem" {...P} big icon={ListPlus} label={t('Add Chart Element')}>
          <MenuItem label={t('Chart Title')} active={!!one.chart?.title} onClick={() => { setMenu(null); updShapes([one.id], (x) => ({ ...x, chart: { ...x.chart, title: x.chart?.title ? '' : 'Chart Title' } })); }} />
          <MenuItem label={t('Legend')} active={one.chart?.legend !== false} onClick={() => { setMenu(null); updShapes([one.id], (x) => ({ ...x, chart: { ...x.chart, legend: x.chart?.legend === false ? undefined : false } })); }} />
        </Drop>
      </Group>
      <Group label={t('Chart Styles')}>
        <Drop id="chcolors" {...P} big icon={PaletteIcon} label={t('Change Colors')}>
          {Object.entries(CHART_PALETTES).map(([k, l]) => (
            <button key={k} type="button" role="menuitem" className={`wd-menu-item pp-pal-row ${(one.palette || 'colorful') === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); updShapes([one.id], (x) => ({ ...x, palette: k })); }}>
              <span className="pp-pal-chips">{paletteColors(k, theme).slice(0, 6).map((c) => <i key={c} style={{ background: c }} />)}</span>{t(l)}
            </button>
          ))}
        </Drop>
      </Group>
      <Group label={t('Data')}>
        <Btn big icon={ArrowRightLeft} label={t('Switch Row/Column')} onClick={() => updShapes([one.id], (x) => ({ ...x, data: transposeCsv(x.data) }))} />
        <Btn big icon={Table} label={t('Edit Data')} onClick={() => setDlg({ kind: 'chartdata' })} />
      </Group>
      <Group label={t('Type')}>
        <Drop id="chtype" {...P} big icon={ChartColumn} label={t('Change Chart Type')}>
          {Object.entries(CHART_KINDS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={(one.chart?.kind || 'column') === k} onClick={() => { setMenu(null); updShapes([one.id], (x) => ({ ...x, chart: { ...x.chart, kind: k } })); }} />)}
        </Drop>
      </Group>
    </>
  );
  const smartArtDesignTab = one?.kind === 'smartart' && (
    <>
      <Group label={t('Create Graphic')}>
        <Btn big icon={Plus} label={t('Add Shape')} onClick={() => updShapes([one.id], (x) => ({ ...x, items: [...(x.items || []), 'Text'].slice(0, 12) }))} />
        <Btn big icon={Type} label={t('Text Pane')} onClick={() => setDlg({ kind: 'smarttext' })} />
      </Group>
      <Group label={t('Layouts')}>
        <div className="pp-anim-quick">
          {Object.entries(SMARTART).map(([k, v]) => (
            <button key={k} type="button" className={`pp-anim-tile ${one.layout === k ? 'on' : ''}`} onMouseDown={keep} aria-pressed={one.layout === k} data-tip={t(v.label)} onClick={() => updShapes([one.id], (x) => ({ ...x, layout: k }))}>
              <Network size={20} aria-hidden="true" /><span>{v.label}</span>
            </button>
          ))}
        </div>
      </Group>
      <Group label={t('Convert')}>
        <div className="wd-col wide">
          <Btn icon={Type} label={t('Convert to Text')} showLabel onClick={() => mutate((_, sl) => { const i = sl.shapes.findIndex((x) => x.id === one.id); if (i >= 0) sl.shapes[i] = { id: one.id, kind: 'text', x: one.x, y: one.y, w: one.w, h: one.h, rot: 0, html: linesToHtml((one.items || []).join('\n'), true), text: { size: 24 } }; })} />
          <Btn icon={Shapes} label={t('Convert to Shapes')} showLabel tip={t('Convert to Shapes: a group of shapes you can edit one by one')} onClick={() => { const made = smartArtShapes(one, uid, theme.accent); mutate((_, sl) => { const i = sl.shapes.findIndex((x) => x.id === one.id); if (i >= 0) { sl.shapes.splice(i, 1, ...made); sl.anims = (sl.anims || []).filter((a) => a.shapeId !== one.id); } }); setSel(made.map((x) => x.id)); }} />
        </div>
      </Group>
    </>
  );
  // SmartArt keeps a picture of itself for .pptx files (refreshed shortly after it changes); charts are written as charts.
  const graphicSig = (x) => JSON.stringify([x.kind, x.chart, x.data, x.palette, x.layout, x.items, Math.round(x.w), Math.round(x.h), theme.accent, theme.accent2]);
  const pngTimer = useRef(0);
  useEffect(() => {
    if (readOnly) return undefined;
    const stale = deckRef.current.slides.flatMap((sl) => sl.shapes).filter((x) => x.kind === 'smartart' && x.pngSig !== graphicSig(x));
    if (!stale.length) return undefined;
    clearTimeout(pngTimer.current);
    pngTimer.current = setTimeout(async () => {
      for (const x of stale) {
        try {
          const g = graphicElement(x, theme);
          const src = await svgToPng(g.el, g.w, g.h);
          deckRef.current.slides.forEach((sl) => sl.shapes.forEach((y) => { if (y.id === x.id) { y.png = src; y.pngSig = graphicSig(x); } }));
        } catch { /* keep the old picture */ }
      }
      onChangeRef.current?.(deckRef.current);
    }, 600);
    return () => clearTimeout(pngTimer.current);
  });

  const colorsFontsMenus = (
    <div className="wd-col wide">
      <Drop id="thcolors" {...P} icon={PaletteIcon} label={t('Colors')} showLabel>
        <MenuItem label={t('Customize Colors…')} onClick={() => { setMenu(null); setDlg({ kind: 'colors' }); }} />
        <MenuItem label={t('Reset Theme Colors')} onClick={() => { setMenu(null); mutate((d) => { if (d.custom) { ['bg', 'title', 'text', 'accent', 'accent2'].forEach((k) => delete d.custom[k]); if (!Object.keys(d.custom).length) delete d.custom; } }); }} />
      </Drop>
      <Drop id="thfonts" {...P} icon={Type} label={t('Fonts')} showLabel>
        {FONT_PAIRS.map(([n, h, b]) => (
          <button key={n} type="button" role="menuitem" className={`wd-menu-item pp-font-pair ${theme.heading === h && theme.body === b ? 'on' : ''}`} onMouseDown={keep}
            onClick={() => { setMenu(null); mutate((d) => { d.custom = { ...(d.custom || {}), heading: h, body: b }; }); }}>
            <span className="wd-mi-text"><span>{n}</span><small style={{ fontFamily: `'${h}'` }}>{h}</small><small style={{ fontFamily: `'${b}'` }}>{b}</small></span>
          </button>
        ))}
        <div className="wd-sep" />
        <MenuItem label={t('Customize Fonts…')} onClick={() => { setMenu(null); setDlg({ kind: 'fonts' }); }} />
      </Drop>
    </div>
  );
  const openMaster = () => { commitText(); setSel([]); setMasterView(true); setTab('master'); setPane(null); };
  const closeMaster = () => { commitText(); setSel([]); setMasterView(false); setTab('home'); };
  const masterTab = (
    <>
      <Group label={t('Edit Master')}>
        <Btn big icon={LayoutTemplate} label={t('Slide Master')} active tip={t('Objects you add here appear on every slide')} />
      </Group>
      <Group label={t('Edit Theme')}>
        <Drop id="mthemes" {...P} big icon={PaletteIcon} label={t('Themes')} wide>
          <div className="pp-themes">
            {Object.entries(THEMES).map(([k, th]) => (
              <button key={k} type="button" className={`pp-theme ${deck.theme === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); setTheme(k); }} data-tip={t(th.name)} aria-label={t(th.name)} style={{ background: th.bg, color: th.title, fontFamily: `'${th.heading}'` }}>
                <span>Aa</span><i style={{ background: th.accent }} /><i style={{ background: th.accent2 }} />
              </button>
            ))}
          </div>
        </Drop>
        {colorsFontsMenus}
      </Group>
      <Group label={t('Background')}>
        <Btn big icon={PaletteIcon} label={t('Background Styles')} tip={t('Background for every slide')} active={pane === 'bg'} onClick={() => setPane(pane === 'bg' ? null : 'bg')} />
      </Group>
      <Group label={t('Size')}>
        <Drop id="mssize" {...P} big icon={Ratio} label={t('Slide Size')}>
          {Object.entries(SIZES).map(([k, sz]) => <MenuItem key={k} label={t(sz.label)} active={deck.size === k} onClick={() => { setMenu(null); setSize(k); }} />)}
        </Drop>
      </Group>
      <Group label={t('Close')}>
        <Btn big icon={X} label={t('Close Master View')} onClick={closeMaster} />
      </Group>
    </>
  );

  const recordTab = (
    <>
      <Group label={t('Record')}>
        <Drop id="recfrom" {...P} big icon={Mic} label={t('Record')}>
          <MenuItem label={t('From Current Slide')} onClick={() => startShow({ mode: 'record' })} />
          <MenuItem label={t('From Beginning')} onClick={() => startShow({ start: 0, mode: 'record' })} />
        </Drop>
        <Drop id="recclear" {...P} big icon={Trash2} label={t('Clear')}>
          <MenuItem label={t('Clear Timing on Current Slide')} onClick={() => clearRecording('timing', false)} />
          <MenuItem label={t('Clear Timings on All Slides')} onClick={() => clearRecording('timing', true)} />
          <MenuItem label={t('Clear Narration on Current Slide')} onClick={() => clearRecording('narration', false)} />
          <MenuItem label={t('Clear Narrations on All Slides')} onClick={() => clearRecording('narration', true)} />
        </Drop>
      </Group>
      <Group label={t('Export')}>
        <Btn big icon={Film} label={t('Export to Video')} tip={t('Saves the slide show as a video (MP4 when this browser can record it, else WebM)')} onClick={exportVideo} disabled={!!videoJob} />
      </Group>
      <Group label={t('Content')}>
        <Btn big icon={Monitor} label={t('Screenshot')} onClick={screenshot} />
        <Btn big icon={Disc} label={recording ? t('Stop Recording') : t('Screen Recording')} active={!!recording} onClick={screenRecording} />
        <Btn big icon={Music} label={t('Audio')} onClick={() => { mediaInput.current.dataset.kind = 'audio'; mediaInput.current.accept = 'audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm'; mediaInput.current.click(); }} />
        <Btn big icon={Video} label={t('Cameo')} tip={t('Cameo: record yourself with the camera')} onClick={() => notAvailable('camera')} />
      </Group>
    </>
  );

  // Slide Master view edits the one master: slide commands (New Slide, Zoom to other slides) aren't offered there.
  const insertTab = (
    <>
      {!masterView && <Group label={t('Slides')}>
        <Btn big icon={Plus} label={t('New Slide')} tip={t('New Slide (Ctrl+M)')} onClick={() => addSlide()} />
      </Group>}
      <Group label={t('Tables')}>
        <Drop id="table" {...P} big icon={Table} label={t('Table')}>
          <div className="wd-table-pick"><div className="wd-pal-title">{t('Insert Table')}</div>
            <div className="wd-tgrid">{Array.from({ length: 6 }, (_, r) => Array.from({ length: 8 }, (__, c) => (
              <button key={`${r}-${c}`} type="button" className="wd-tcell" onMouseDown={keep} aria-label={t('{c} by {r} table', { c: c + 1, r: r + 1 })}
                onClick={() => { setMenu(null); const rows = Array.from({ length: r + 1 }, (___, ri) => `<tr>${Array.from({ length: c + 1 }, () => (ri === 0 ? '<th><br></th>' : '<td><br></td>')).join('')}</tr>`).join(''); addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 180, w: SW - 240, h: 60 * (r + 1), rot: 0, html: `<table class="${NEW_TABLE_CLASS}"><tbody>${rows}</tbody></table>`, text: { size: 18 } }], { edit: true }); }} />
            )))}</div></div>
        </Drop>
      </Group>
      <Group label={t('Images')}>
        <Btn big icon={ImageIcon} label={t('Pictures')} tip={t('Insert a picture from this device')} onClick={() => fileInput.current?.click()} />
        <Btn big icon={ImageIcon} label={t('Stock Images')} onClick={() => notAvailable('stock')} />
      </Group>
      <Group label={t('Illustrations')}>
        {shapesGallery('shapes2', true)}
        <Drop id="icons" {...P} big icon={Smile} label={t('Icons')} wide>
          <input className="input wd-icon-search" placeholder={t('Search icons')} value={iconQuery} onChange={(e) => setIconQuery(e.target.value)} aria-label={t('Search icons')} />
          <div className="wd-icon-grid">
            {ICON_NAMES.filter((n) => n.toLowerCase().includes(iconQuery.toLowerCase())).slice(0, 81).map((n) => (
              <button key={n} type="button" className="wd-shape" onMouseDown={keep} data-tip={n} aria-label={n} onClick={() => insertDrawn(<IconSvg name={n} size={256} color={theme.accent} />, 256, 256, n)}><IconSvg name={n} size={20} color="currentColor" /></button>
            ))}
          </div>
        </Drop>
        <Drop id="models" {...P} big icon={BoxIcon} label={t('3D Models')}>
          <div className="wd-model-grid">{MODELS.map((m) => <button key={m.id} type="button" className="wd-model" onMouseDown={keep} onClick={() => insertModel(m)} aria-label={t(m.label)}>{m.svg()}<span>{t(m.label)}</span></button>)}</div>
        </Drop>
        <Btn big icon={Network} label={t('SmartArt')} onClick={() => { setMenu(null); setDlg({ kind: 'smartart' }); }} />
        <Btn big icon={ChartColumn} label={t('Chart')} onClick={() => { setMenu(null); setDlg({ kind: 'chart' }); }} />
      </Group>
      <Group label={t('Links')}>
        {!masterView && <Drop id="zoom" {...P} big icon={ZoomIcon} label={t('Zoom')}>
          <MenuItem label={t('Summary Zoom')} detail={t('A new slide that jumps to each slide')} onClick={insertSummaryZoom} />
          <div className="sx-menu-head">{t('Slide Zoom')}</div>
          {deck.slides.map((x, i) => <MenuItem key={x.id} label={`${i + 1}. ${deckToSlides(deck)[i]?.title || t('(no title)')}`} onClick={() => insertSlideZoom(x.id)} />)}
        </Drop>}
        <Btn big icon={Link2} label={t('Link')} tip={t('Link (Ctrl+K)')} onClick={openLink} />
        <Drop id="action" {...P} big icon={MousePointerClick} label={t('Action')}>
          <div className="sx-menu-head">{t('Action Buttons')}</div>
          {Object.entries(ACTIONS).map(([k, [l, sym]]) => <MenuItem key={k} label={`${sym}  ${t(l)}`} onClick={() => insertAction(k)} />)}
          {one && <><div className="wd-sep" /><MenuItem label={t('Run on click: go to next slide')} onClick={() => { setMenu(null); patchSel((x) => ({ ...x, link: { action: 'next' } })); }} /></>}
        </Drop>
      </Group>
      <Group label={t('Comments')}>
        <Btn big icon={MessageSquarePlus} label={t('Comment')} onClick={() => { commitText(); setPane('comments'); }} />
      </Group>
      <Group label={t('Text')}>
        <Btn big icon={Type} label={t('Text Box')} onClick={() => pickShape('textbox')} />
        <Btn big icon={PanelBottom} label={t('Header & Footer')} onClick={() => { commitText(); setDlg({ kind: 'hf' }); }} />
        <Drop id="wordart" {...P} big icon={ALargeSmall} label={t('WordArt')}>
          <div className="pp-wa-grid">
            {WORDART_STYLES.map((w) => <button key={w.cls} type="button" className="pp-wa" onMouseDown={keep} onClick={() => insertWordArt(w.cls)} aria-label={t(w.label)} data-tip={t(w.label)}><span className={`pp-text-wa ${w.cls}`}>A</span></button>)}
          </div>
        </Drop>
        <div className="wd-col wide">
          <Btn icon={CalendarDays} label={t('Date & Time')} showLabel onClick={() => { commitText(); setDlg({ kind: 'hf' }); }} />
          <Btn icon={Hash} label={t('Slide Number')} showLabel active={deck.hf?.number} onClick={() => mutate((d) => { d.hf = { ...validHf(d.hf), number: !validHf(d.hf).number }; })} />
        </div>
      </Group>
      <Group label={t('Symbols')}>
        <Btn big icon={Sigma} label={t('Equation')} tip={t('Equation (Alt+=)')} onClick={() => { setMenu(null); setDlg({ kind: 'equation' }); }} />
        <Drop id="sym" {...P} big icon={Omega} label={t('Symbol')}>
          <div className="wd-sym-grid">{SYMBOLS.map((c) => <button key={c} type="button" className="wd-sym" onMouseDown={keep} onClick={() => { setMenu(null); if (editing) { restoreRange(); document.execCommand('insertText', false, c); } else addShapes([{ id: uid('sh'), kind: 'text', x: SW / 2 - 40, y: SH / 2 - 40, w: 80, h: 80, rot: 0, html: `<p>${c}</p>`, text: { size: 40, align: 'center', valign: 'middle' } }]); }} aria-label={t('Insert {symbol}', { symbol: c })}>{c}</button>)}</div>
        </Drop>
      </Group>
      <Group label={t('Media')}>
        <Drop id="video" {...P} big icon={Video} label={t('Video')}>
          <MenuItem label={t('This Device…')} onClick={() => { setMenu(null); mediaInput.current.dataset.kind = 'video'; mediaInput.current.accept = 'video/mp4,video/webm,video/ogg'; mediaInput.current.click(); }} />
          <MenuItem label={t('Online Video…')} onClick={() => { setMenu(null); setDlg({ kind: 'video' }); }} />
        </Drop>
        <Btn big icon={Disc} label={recording ? t('Stop Recording') : t('Screen Recording')} active={!!recording} onClick={screenRecording} />
        <Btn big icon={Monitor} label={t('Screenshot')} tip={t('Screenshot: pick a window or screen to capture')} onClick={screenshot} />
        <Btn big icon={Music} label={t('Audio')} tip={t('Audio on My PC')} onClick={() => { mediaInput.current.dataset.kind = 'audio'; mediaInput.current.accept = 'audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm'; mediaInput.current.click(); }} />
        {one?.kind === 'media' && one.media !== 'online' && !one.narration && (
          <Btn big icon={PlayIcon} label={t('Start Automatically')} tip={t('Start Automatically: the video or audio plays as soon as its slide is shown')} active={!!one.autoplay}
            onClick={() => updShapes([one.id], (x) => { if (x.autoplay) delete x.autoplay; else x.autoplay = true; return x; })} />
        )}
      </Group>
    </>
  );

  const drawTab = (
    <>
      <Group label={t('Drawing Tools')}>
        <Btn big icon={MousePointer2} label={t('Select')} active={drawTool == null} onClick={() => setDrawTool(null)} />
        {pens.map((p, i) => (
          <Drop key={i} id={`pen${i}`} {...P} big icon={p.kind === 'highlighter' ? Highlighter : p.kind === 'pencil' ? Pencil : PenLine} label={`${p.kind === 'highlighter' ? t('Highlighter') : p.kind === 'pencil' ? t('Pencil') : t('Pen')}: ${COLOR_NAMES[p.color] ? t(COLOR_NAMES[p.color]) : p.color}${pens.filter((x) => x.kind === p.kind && x.color === p.color).length > 1 ? ` ${i + 1}` : ''}`}
            active={drawTool === i} main={() => setDrawTool(drawTool === i ? null : i)} swatch={p.color}>
            <div className="wd-pal-title">{t('Thickness')}</div>
            <div className="pp-pen-sizes">{(p.kind === 'highlighter' ? [8, 12, 16, 22, 30] : [1, 1.5, 2.5, 4, 6]).map((w) => <button key={w} type="button" className={`pp-pen-size ${p.w === w ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setPens(pens.map((x, j) => (j === i ? { ...x, w } : x))); setDrawTool(i); setMenu(null); }} aria-label={t('{n} point', { n: w })}><i style={{ height: Math.min(14, Math.max(1, w / (p.kind === 'highlighter' ? 2 : 1))), background: p.color }} /></button>)}</div>
            <div className="wd-pal-title">{t('Colors')}</div>
            <div className="wd-pal-grid">{(p.kind === 'highlighter' ? ['#FFF100', '#00FF00', '#00FFFF', '#FF00FF', '#FF8C00', '#7FBA00'] : ['#000000', '#7F7F7F', '#FFFFFF', '#E00000', '#FF8C00', '#FFF100', '#0F8A3C', '#00B0F0', '#1F4E99', '#7030A0']).map((c) => <button key={c} type="button" className="wd-color" style={{ background: c }} onMouseDown={keep} onClick={() => { setPens(pens.map((x, j) => (j === i ? { ...x, color: c } : x))); setDrawTool(i); setMenu(null); }} aria-label={COLOR_NAMES[c] ? t(COLOR_NAMES[c]) : c} />)}</div>
          </Drop>
        ))}
        <Btn big icon={Eraser} label={t('Eraser')} tip={t('Eraser: click or drag over ink to remove it')} active={drawTool === 'eraser'} onClick={() => setDrawTool(drawTool === 'eraser' ? null : 'eraser')} />
        <Btn big icon={Lasso} label={t('Lasso Select')} tip={t('Lasso Select: draw around objects to select them')} active={drawTool === 'lasso'} onClick={() => setDrawTool(drawTool === 'lasso' ? null : 'lasso')} />
      </Group>
      <Group label={t('Replay')}>
        <Btn big icon={History} label={t('Ink Replay')} tip={t('Ink Replay: watch the ink on this slide being drawn')} onClick={() => { if (!slide.shapes.some((x) => x.kind === 'ink')) { toast(t('There is no ink on this slide'), { type: 'info' }); return; } setInkReplay(Date.now()); setTimeout(() => setInkReplay(0), (slide.shapes.filter((x) => x.kind === 'ink').length * 0.5 + 1.2) * 1000); }} />
      </Group>
      <Group label={t('Convert')}>
        <Btn big icon={Shapes} label={t('Ink to Shape')} tip={t('Ink to Shape: drawings become neat shapes')} active={inkToShape} onClick={() => setInkToShape(!inkToShape)} />
        <Btn big icon={Type} label={t('Ink to Text')} onClick={() => notAvailable('inkText')} />
        <Btn big icon={Sigma} label={t('Ink to Math')} onClick={() => notAvailable('inkMath')} />
      </Group>
    </>
  );

  const designTab = (
    <>
      <Group label={t('Themes')}>
        <div className="pp-themes">
          {Object.entries(THEMES).map(([k, th]) => (
            <button key={k} type="button" className={`pp-theme ${deck.theme === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { mutate((d) => { d.variant = 0; }); setTheme(k); }} data-tip={t(th.name)} aria-label={t(th.name)} aria-pressed={deck.theme === k}
              style={{ background: th.bg, color: th.title, fontFamily: `'${th.heading}'` }}>
              <span>Aa</span><i style={{ background: th.accent }} /><i style={{ background: th.accent2 }} />
            </button>
          ))}
        </div>
      </Group>
      <Group label={t('Variants')}>
        <div className="pp-themes">
          {variantsOf(deck.theme, THEMES[deck.theme] || THEMES.office).map((v, i) => {
            const th = { ...(THEMES[deck.theme] || THEMES.office), ...v };
            return (
              <button key={i} type="button" className={`pp-theme pp-variant ${(deck.variant || 0) === i ? 'on' : ''}`} onMouseDown={keep} onClick={() => setVariant(i)} aria-label={t('Variant {n}', { n: i + 1 })} aria-pressed={(deck.variant || 0) === i} data-tip={t('Variant {n}', { n: i + 1 })}
                style={{ background: th.bg, color: th.title }}>
                <span>Aa</span><i style={{ background: th.accent }} /><i style={{ background: th.accent2 }} />
              </button>
            );
          })}
        </div>
      </Group>
      <Group label={t('Theme Colors & Fonts')}>
        {colorsFontsMenus}
      </Group>
      <Group label={t('Customize')}>
        <Drop id="ssize" {...P} big icon={Ratio} label={t('Slide Size')}>
          {Object.entries(SIZES).map(([k, s]) => <MenuItem key={k} label={t(s.label)} active={deck.size === k} onClick={() => { setMenu(null); setSize(k); }} />)}
        </Drop>
        <Btn big icon={PaletteIcon} label={t('Format Background')} active={pane === 'bg'} onClick={() => { setMenu(null); setPane(pane === 'bg' ? null : 'bg'); }} />
      </Group>
    </>
  );

  const transitionsExtra = (
    <Group label={t('Advance Slide')}>
      <div className="wd-rows pp-timing">
        <label className="wd-dlg-check"><input type="checkbox" checked={slide.transition?.click !== false} onChange={(e) => mutate((_, sl) => { sl.transition = { ...(sl.transition || { type: 'none', dur: 0.6 }), click: e.target.checked ? undefined : false }; })} /> {t('On Mouse Click')}</label>
        <div className="pp-after">
          <label className="wd-dlg-check"><input type="checkbox" checked={slide.transition?.after != null} onChange={(e) => mutate((_, sl) => { const tr = { ...(sl.transition || { type: 'none', dur: 0.6 }) }; if (e.target.checked) tr.after = 5; else delete tr.after; sl.transition = tr; })} /> {t('After:')}</label>
          <SecondsBox label="" value={slide.transition?.after ?? null} disabled={slide.transition?.after == null} max={3600} onCommit={(v) => mutate((_, sl) => { sl.transition = { ...(sl.transition || { type: 'none', dur: 0.6 }), after: v }; })} />
        </div>
      </div>
    </Group>
  );

  /** Start the show; live subtitles (browser speech recognition, which sends audio to the browser maker) are asked for first. */
  const startShow = (opts) => {
    commitText(); setMenu(null);
    const o = { start: live.current.cur, ...opts, here: opts.start === undefined }; // here: from the current slide (shown even if hidden)
    if (o.mode === 'presenter' && isPhone()) delete o.mode; // a phone has no second screen: the ordinary show
    setMoreOpen(false);
    if (validShow(deckRef.current.show).subs && !consent.speech && o.mode !== 'export') {
      setDlg({ kind: 'confirm', title: t('Live Subtitles'), okLabel: t('Use Subtitles'), cancelLabel: t('Show Without Subtitles'),
        message: t('Live subtitles use your browser’s speech recognition. In most browsers (Chrome, Edge) this sends what the microphone hears to the browser maker’s online speech service while the show runs.\n\nUse subtitles for this session?'),
        onOk: () => { consent.speech = true; setShow({ ...o, subs: true }); }, onCancel: () => setShow({ ...o, subs: false }) });
      return;
    }
    setShow({ ...o, subs: consent.speech });
  };
  // F5 / Shift+F5 / Alt+F5 start the show from anywhere in the editor (the browser would reload the page otherwise).
  const startShowRef = useRef(startShow);
  startShowRef.current = startShow;
  useEffect(() => {
    // Viewers too: presenting doesn't change the file.
    const onKey = (e) => {
      if (e.key !== 'F5' || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (document.querySelector('.pp-show') || document.querySelector('.sx-dialog-back')) return;
      e.stopPropagation();
      startShowRef.current(e.altKey ? { mode: 'presenter' } : e.shiftKey ? {} : { start: 0 });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const showTab = (
    <>
      <Group label={t('Start Slide Show')}>
        <Btn big icon={Play} label={t('From Beginning')} tip={t('From Beginning (F5)')} onClick={() => startShow({ start: 0 })} />
        <Btn big icon={MonitorPlay} label={t('From Current Slide')} tip={t('From Current Slide (Shift+F5)')} onClick={() => startShow({})} />
        <Drop id="custom" {...P} big icon={ListChecks} label={t('Custom Slide Show')}>
          {(deck.customShows || []).map((c) => <MenuItem key={c.id} label={c.name} onClick={() => startShow({ start: 0, custom: c.id })} />)}
          {(deck.customShows || []).length > 0 && <div className="wd-sep" />}
          <MenuItem label={t('Custom Shows…')} onClick={() => { setMenu(null); setDlg({ kind: 'custom' }); }} />
        </Drop>
      </Group>
      <Group label={t('Set Up')}>
        <Btn big icon={Presentation} label={t('Set Up Slide Show')} onClick={() => { setMenu(null); setDlg({ kind: 'setup' }); }} />
        <Btn big icon={slide.hidden ? Eye : EyeOff} label={slide.hidden ? t('Unhide Slide') : t('Hide Slide')} active={slide.hidden} onClick={() => mutate((_, sl) => { sl.hidden = !sl.hidden; })} />
        <Btn big icon={Timer} label={t('Rehearse Timings')} onClick={() => startShow({ start: 0, mode: 'rehearse' })} />
        <div className="wd-col wide">
          <label className="wd-check"><input type="checkbox" checked={validShow(deck.show).timings} onChange={(e) => mutate((d) => { d.show = { ...validShow(d.show), timings: e.target.checked }; })} /> {t('Use Timings')}</label>
          <label className="wd-check"><input type="checkbox" checked={!validShow(deck.show).anims} onChange={(e) => mutate((d) => { d.show = { ...validShow(d.show), anims: !e.target.checked }; })} /> {t('Without Animation')}</label>
        </div>
      </Group>
      <Group label={t('Captions & Subtitles')}>
        <label className="wd-check" data-tip={t('Live subtitles use the browser’s speech recognition, which sends microphone audio to the browser maker’s service — you are asked before the show starts')}><input type="checkbox" checked={validShow(deck.show).subs} onChange={(e) => mutate((d) => { d.show = { ...validShow(d.show), subs: e.target.checked }; })} /> <CaptionsIcon size={15} /> {t('Always Use Subtitles')}</label>
      </Group>
      <Group label={t('Monitors')}>
        <Btn big icon={Users} label={t('Presenter View')} tip={t('Presenter View: the audience sees the slides in a separate window; your notes, the next slide and a timer stay here (Alt+F5)')} onClick={() => startShow({ mode: 'presenter' })} />
        <Btn big icon={Globe} label={t('Present Online')} onClick={() => notAvailable('online')} />
      </Group>
    </>
  );

  const reviewTab = (
    <>
      <Group label={t('Proofing')}>
        <Btn big icon={SpellCheck} label={t('Spelling')} tip={t('Spelling (F7)')} onClick={startSpelling} />
        <Btn big icon={BookA} label={t('Thesaurus')} tip={t('Thesaurus (Shift+F7)')} onClick={openThesaurus} />
      </Group>
      <Group label={t('Accessibility')}>
        <Btn big icon={Accessibility} label={t('Check Accessibility')} onClick={runA11y} />
        <Btn big icon={Captions} label={t('Alt Text')} tip={t('Alt Text: describe the selected picture or video')} disabled={!one || !['image', 'media', 'shape'].includes(one.kind)} onClick={() => setDlg({ kind: 'alt' })} />
      </Group>
      <Group label={t('Insights')}>
        <Btn big icon={Search} label={t('Smart Lookup')} tip={t('Smart Lookup: search the web (Bing) for the selected text — asks before sending it')} onClick={() => webLookup('search')} />
      </Group>
      <Group label={t('Language')}>
        <Btn big icon={Globe} label={t('Translate')} tip={t('Translate the selected text with Microsoft Translator (Bing) — asks before sending it')} onClick={() => webLookup('translate')} />
        <Btn big icon={Languages} label={t('Language')} onClick={() => setDlg({ kind: 'language' })} />
      </Group>
      <Group label={t('Comments')}>
        <Btn big icon={MessageSquarePlus} label={t('New Comment')} onClick={() => { commitText(); setPane('comments'); }} />
        <Drop id="delcomm" {...P} big icon={Trash2} label={t('Delete')}>
          <MenuItem label={t('Delete All Comments on This Slide')} onClick={() => { setMenu(null); mutate((_, sl) => { sl.comments = []; }); }} />
          <MenuItem label={t('Delete All Comments in This Presentation')} onClick={() => { setMenu(null); setDlg({ kind: 'confirm', title: t('Delete All Comments'), message: t('Delete all comments in this presentation? You can undo this.'), okLabel: t('Delete All'), danger: true, onOk: () => mutate((d) => d.slides.forEach((s) => { s.comments = []; })) }); }} />
        </Drop>
        <div className="wd-col wide">
          <Btn icon={ChevronLeft} label={t('Previous')} showLabel onClick={() => stepComment(-1)} />
          <Btn icon={ChevronRight} label={t('Next')} showLabel onClick={() => stepComment(1)} />
          <Btn icon={MessageSquare} label={t('Show Comments')} showLabel active={pane === 'comments'} onClick={() => setPane(pane === 'comments' ? null : 'comments')} />
        </div>
      </Group>
      <Group label={t('Compare')}>
        <Btn big icon={GitCompare} label={t('Compare')} tip={t('Compare with another version of this presentation (.pptx)')} onClick={() => compareInput.current?.click()} />
      </Group>
    </>
  );

  const viewTab = (
    <>
      <Group label={t('Presentation Views')}>
        <Btn big icon={Square} label={t('Normal')} active={!sorter && viewMode === 'normal'} onClick={() => { commitText(); setSorter(false); setViewMode('normal'); }} />
        <Btn big icon={ListTree} label={t('Outline View')} active={!sorter && viewMode === 'outline'} onClick={() => { commitText(); setSorter(false); setViewMode('outline'); }} />
        <Btn big icon={LayoutGrid} label={t('Slide Sorter')} active={sorter} onClick={() => { commitText(); setSorter(true); }} />
        <Btn big icon={NotebookText} label={t('Notes Page')} active={!sorter && viewMode === 'notes'} onClick={() => { commitText(); setSorter(false); setViewMode('notes'); }} />
        <Btn big icon={BookOpen} label={t('Reading View')} onClick={() => startShow({ mode: 'reading' })} />
      </Group>
      <Group label={t('Master Views')}>
        <Btn big icon={LayoutTemplate} label={t('Slide Master')} onClick={openMaster} />
        <div className="wd-col wide">
          <Btn icon={NotebookText} label={t('Notes Master')} showLabel onClick={() => notAvailable('notesMaster')} />
          <Btn icon={Printer} label={t('Handout Master')} showLabel onClick={() => notAvailable('handoutMaster')} />
        </div>
      </Group>
      <Group label={t('Show')}>
        <div className="wd-col wd-checks">
          <label className="wd-check"><input type="checkbox" checked={gridlines} onChange={(e) => setGridlines(e.target.checked)} /> {t('Gridlines')}</label>
          <label className="wd-check"><input type="checkbox" checked={rulerOn} onChange={(e) => setRulerOn(e.target.checked)} /> {t('Ruler')}</label>
          <label className="wd-check"><input type="checkbox" checked={guidesOn} onChange={(e) => setGuidesOn(e.target.checked)} /> {t('Guides')}</label>
          <label className="wd-check"><input type="checkbox" checked={notesOpen} onChange={(e) => setNotesOpen(e.target.checked)} /> {t('Notes')}</label>
        </div>
      </Group>
      <Group label={t('Zoom')}>
        <Drop id="zoomdlg" {...P} big icon={Search} label={t('Zoom')}>
          {[400, 300, 200, 100, 66, 50, 33].map((z) => <MenuItem key={z} label={`${z}%`} active={Math.round(scale * 100) === z} onClick={() => { setMenu(null); setZoom(z / 100); }} />)}
        </Drop>
        <Btn big icon={Maximize} label={t('Fit to Window')} active={zoom === 'fit'} onClick={() => setZoom('fit')} />
      </Group>
      <Group label={t('Color/Grayscale')}>
        <div className="wd-col wide">
          <Btn icon={PaletteIcon} label={t('Color')} showLabel active={colorMode === 'color'} onClick={() => setColorMode('color')} />
          <Btn icon={Contrast} label={t('Grayscale')} showLabel active={colorMode === 'gray'} onClick={() => setColorMode('gray')} />
          <Btn icon={Square} label={t('Black and White')} showLabel active={colorMode === 'bw'} onClick={() => setColorMode('bw')} />
        </div>
      </Group>
    </>
  );

  const [preview, setPreview] = useState(0);
  const transitionsTab = (
    <>
      <Group label={t('Preview')}>
        <Btn big icon={Play} label={t('Preview')} onClick={() => setPreview((n) => n + 1)} />
      </Group>
      <Group label={t('Transition to This Slide')}>
        <div className="pp-transitions">
          {TRANSITIONS.map(([k, l]) => (
            <button key={k} type="button" className={`pp-transition ${slide.transition?.type === k ? 'on' : ''}`} onMouseDown={keep} aria-pressed={slide.transition?.type === k}
              onClick={() => { mutate((_, sl) => { sl.transition = { ...(sl.transition || {}), type: k }; }); setPreview((n) => n + 1); }}>
              <span className={`pp-tr-icon t-${k}`} /><span>{t(l)}</span>
            </button>
          ))}
        </div>
      </Group>
      <Group label={t('Effect Options')}>
        <Drop id="tropts" {...P} big icon={SlidersHorizontal} label={t('Effect Options')}>
          {dirsOf(slide.transition?.type) ? dirsOf(slide.transition.type).map((d) => (
            <MenuItem key={d} label={t(DIR_LABEL[d])} active={(slide.transition.dir || dirsOf(slide.transition.type)[0]) === d} onClick={() => { setMenu(null); mutate((_, sl) => { sl.transition = { ...sl.transition, dir: d }; }); setPreview((n) => n + 1); }} />
          )) : <div className="wd-dlg-note pp-pop-note">{t('This transition has no options.')}</div>}
        </Drop>
      </Group>
      <Group label={t('Timing')}>
        <div className="wd-rows">
          <label className="wd-mini">{t('Sound')}
            <select value={slide.transition?.sound || 'none'} onChange={(e) => { const v = e.target.value; mutate((_, sl) => { sl.transition = { ...(sl.transition || { type: 'none', dur: 0.6 }), sound: v === 'none' ? undefined : v }; }); playSound(v); }} aria-label={t('Transition sound')}>
              {Object.entries(SOUNDS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <label className="wd-mini">{t('Duration')}
            <select value={String(slide.transition?.dur ?? 0.6)} onChange={(e) => mutate((_, sl) => { sl.transition = { ...(sl.transition || { type: 'none' }), dur: Number(e.target.value) }; })} aria-label={t('Transition duration')}>
              {[0.3, 0.6, 1, 1.5, 2].map((v) => <option key={v} value={v}>{v.toFixed(2)} s</option>)}
            </select>
          </label>
          <Btn icon={Layers} label={t('Apply To All')} showLabel onClick={() => { const tr = slide.transition; mutate((d) => d.slides.forEach((s) => { s.transition = { ...tr }; })); toast(t('Transition applied to all slides'), { type: 'success' }); }} />
        </div>
      </Group>
      {transitionsExtra}
    </>
  );

  /* ----- Animations ----- */
  const shapeIds = new Set(slide.shapes.map((s) => s.id));
  const anims = (slide.anims || []).filter((a) => shapeIds.has(a.shapeId));
  const curAnim = anims.find((a) => a.id === selAnim && (!sel.length || sel.includes(a.shapeId))) || anims.find((a) => sel.includes(a.shapeId)) || null;
  /** The animations the Timing group and Effect Options change: the one picked in the pane, else the selected objects'. */
  const targetAnims = () => (curAnim && anims.some((a) => a.id === selAnim) ? [curAnim] : anims.filter((a) => sel.includes(a.shapeId)));
  const stopPreview = () => { clearTimeout(previewTimer.current); setAnimPlay(null); };
  /** Play animations on the slide in the editor (all of them back to back, or just `ids`; `from` plays from one on). */
  const previewAnims = ({ ids, from } = {}) => {
    commitText();
    const sl = deckRef.current.slides[live.current.cur];
    let list = (sl.anims || []).filter((a) => sl.shapes.some((s) => s.id === a.shapeId));
    if (ids) list = list.filter((a) => ids.includes(a.id));
    if (from) list = list.slice(Math.max(0, list.findIndex((a) => a.id === from)));
    if (!list.length) { toast(t('There are no animations to preview'), { type: 'info' }); return; }
    const groups = buildSequence(sl, { only: list, allAfter: true });
    const css = sequenceCss(groups, { pos: 1, size: { w: SW, h: SH }, scope: '.pp-anim-on' });
    const paras = new Set(groups.flatMap((g) => g.items.filter((it) => it.para != null).map((it) => it.shape.id)));
    clearTimeout(previewTimer.current);
    setAnimPlay({ css, paras, key: Date.now() });
    previewTimer.current = setTimeout(() => setAnimPlay(null), (sequenceLength(groups) + 0.4) * 1000);
  };
  useEffect(() => () => clearTimeout(previewTimer.current), []);
  /** Animation gallery (replaces the selected object's animation) or Add Animation (adds another). */
  const pickEffect = (cls, effect, add = false) => {
    setMenu(null);
    commitText();
    if (!sel.length) { toast(t('Select an object on the slide to animate it'), { type: 'info' }); return; }
    const made = [];
    mutate((_, sl) => {
      sl.anims = sl.anims || [];
      sel.forEach((sid, i) => {
        const shape = sl.shapes.find((s) => s.id === sid);
        if (!shape) return;
        const existing = !add && (sl.anims.find((a) => a.id === curAnim?.id && a.shapeId === sid) || sl.anims.find((a) => a.shapeId === sid));
        const e = EFFECTS[cls][effect];
        if (existing) {
          const keepDir = e.dirs?.some(([d]) => d === existing.dir);
          Object.assign(existing, { cls, effect, dur: e.dur, dir: e.dirs ? (keepDir ? existing.dir : e.dirs[0][0]) : undefined });
          if (!e.dirs) delete existing.dir;
          made.push(existing.id);
        } else {
          const byPara = shape.ph === 'body' && paraCount(shape.html) > 1 && cls !== 'path';
          const a = makeAnim(sid, cls, effect, { start: i === 0 ? 'click' : 'with', ...(byPara ? { seq: 'para' } : {}) });
          sl.anims.push(a);
          made.push(a.id);
        }
      });
    });
    if (made.length) setSelAnim(made[made.length - 1]);
    if (autoPreview && made.length) setTimeout(() => previewAnims({ ids: made }), 0);
  };
  const removeAnims = (ids) => {
    stopPreview();
    mutate((_, sl) => { sl.anims = (sl.anims || []).filter((a) => !ids.includes(a.id)); });
    setSelAnim(null);
  };
  const setAnimProps = (patch) => {
    const ids = targetAnims().map((a) => a.id);
    if (!ids.length) return;
    mutate((_, sl) => { sl.anims.forEach((a) => { if (ids.includes(a.id)) Object.assign(a, patch); if (patch.seq === 'one' && ids.includes(a.id)) delete a.seq; }); });
  };
  /** Move Earlier / Move Later. */
  const moveAnim = (d) => {
    const a = curAnim;
    if (!a) return;
    mutate((_, sl) => {
      const i = sl.anims.findIndex((x) => x.id === a.id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= sl.anims.length) return;
      [sl.anims[i], sl.anims[j]] = [sl.anims[j], sl.anims[i]];
    });
    setSelAnim(a.id);
  };
  const selectAnim = (a) => { commitText(); setSelAnim(a.id); setSel([a.shapeId]); };
  // Animation Painter: copy the selected object's animations, then click another object to give it the same ones.
  useEffect(() => {
    const p = animPainter;
    if (!p || sel.length !== 1 || sel[0] === p.from) return;
    const to = sel[0];
    mutate((_, sl) => {
      sl.anims = (sl.anims || []).filter((a) => a.shapeId !== to);
      p.anims.forEach((a, i) => sl.anims.push({ ...a, id: animId(), shapeId: to, start: i === 0 ? 'click' : a.start }));
    });
    setAnimPainter(null);
    toast(t('Animation copied'), { type: 'success' });
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const animBadges = () => {
    if (tab !== 'animations' || animPlay || !anims.length) return null;
    const nums = new Map();
    buildSequence({ ...slide, anims }).forEach((g) => g.items.forEach((it) => {
      const l = nums.get(it.shape.id) || [];
      if (!l.includes(it.num)) l.push(it.num);
      nums.set(it.shape.id, l);
    }));
    return slide.shapes.filter((s) => nums.has(s.id)).map((s) => {
      const list = nums.get(s.id);
      const on = curAnim?.shapeId === s.id;
      return (
        <button key={`badge-${s.id}`} type="button" className={`pp-anim-badge ${on ? 'on' : ''}`} style={{ left: s.x, top: s.y, transform: `translate(-100%, 0) translate(${-3 / scale}px, 0) scale(${1 / scale})` }}
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); const a = anims.find((x) => x.shapeId === s.id); if (a) selectAnim(a); }}
          aria-label={t('Animations {list}', { list: list.join(', ') })}>
          {list.length > 3 ? `${list[0]}–${list[list.length - 1]}` : list.join(',')}
        </button>
      );
    });
  };
  useEffect(() => { stopPreview(); setSelAnim(null); }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps

  const curEffect = curAnim ? EFFECTS[curAnim.cls][curAnim.effect] : null;
  const canPara = !!curAnim && (() => { const s = slide.shapes.find((x) => x.id === curAnim.shapeId); return !!s && (s.kind === 'text' || s.kind === 'shape') && paraCount(s.html) > 0; })();
  const QUICK = [['entr', 'appear'], ['entr', 'fade'], ['entr', 'fly'], ['entr', 'float'], ['entr', 'split'], ['entr', 'wipe'], ['entr', 'zoom']];
  const animationsTab = (
    <>
      <Group label={t('Preview')}>
        <Btn big icon={Play} label={t('Preview')} tip={t('Preview the animations on this slide')} onClick={() => (animPlay ? stopPreview() : previewAnims())} active={!!animPlay} />
        <div className="wd-col wide">
          <Btn icon={Eye} label={t('AutoPreview')} showLabel tip={t('AutoPreview: play an effect when you choose it')} active={autoPreview} onClick={() => setAutoPreview(!autoPreview)} />
        </div>
      </Group>
      <Group label={t('Animation')}>
        <div className="pp-anim-quick">
          <button type="button" className={`pp-anim-tile ${!curAnim ? 'on' : ''}`} onMouseDown={keep} onClick={() => { if (sel.length) removeAnims(anims.filter((a) => sel.includes(a.shapeId)).map((a) => a.id)); }} data-tip={t('None: remove the animation')} disabled={!sel.length}>
            <Ban size={20} color="#888" aria-hidden="true" /><span>{t('None')}</span>
          </button>
          {QUICK.map(([c, e]) => <EffectTile key={e} cls={c} effect={e} active={curAnim?.cls === c && curAnim?.effect === e} onPick={(cl, ef) => pickEffect(cl, ef)} />)}
          <Drop id="agallery" {...P} icon={null} label={t('More effects')} tip={t('More effects')} className="pp-anim-more" wide>
            <EffectGallery current={curAnim} onPick={(cl, ef) => pickEffect(cl, ef)} onNone={() => { setMenu(null); if (sel.length) removeAnims(anims.filter((a) => sel.includes(a.shapeId)).map((a) => a.id)); }} />
          </Drop>
        </div>
        <Drop id="aopts" {...P} big icon={SlidersHorizontal} label={t('Effect Options')} tip={t('Effect Options: direction and sequence')}>
          {!curAnim && <div className="wd-dlg-note pp-pop-note">{t('Select an animated object first.')}</div>}
          {curEffect?.dirs && (
            <>
              <div className="sx-menu-head">{t('Direction')}</div>
              {curEffect.dirs.map(([d, l]) => <MenuItem key={d} label={t(l)} active={curAnim.dir === d} onClick={() => { setMenu(null); setAnimProps({ dir: d }); if (autoPreview) setTimeout(() => previewAnims({ ids: targetAnims().map((a) => a.id) }), 0); }} />)}
            </>
          )}
          {canPara && (
            <>
              <div className="sx-menu-head">{t('Sequence')}</div>
              <MenuItem label={t('As One Object')} active={curAnim.seq !== 'para'} onClick={() => { setMenu(null); setAnimProps({ seq: 'one' }); }} />
              <MenuItem label={t('By Paragraph')} active={curAnim.seq === 'para'} onClick={() => { setMenu(null); setAnimProps({ seq: 'para' }); }} />
            </>
          )}
          {curAnim && !curEffect?.dirs && !canPara && <div className="wd-dlg-note pp-pop-note">{t('This effect has no options.')}</div>}
        </Drop>
      </Group>
      <Group label={t('Advanced Animation')}>
        <Drop id="aadd" {...P} big icon={Sparkles} label={t('Add Animation')} tip={t('Add Animation: give the selected object another effect')} wide>
          <EffectGallery current={null} onPick={(cl, ef) => pickEffect(cl, ef, true)} />
        </Drop>
        <div className="wd-col wide">
          <Btn icon={PanelRight} label={t('Animation Pane')} showLabel active={animPane} onClick={() => setAnimPane(!animPane)} />
          <Btn icon={Paintbrush} label={t('Animation Painter')} showLabel tip={t('Animation Painter: copy this object\'s animation to another object')} active={!!animPainter}
            onClick={() => {
              if (animPainter) { setAnimPainter(null); return; }
              const one1 = sel.length === 1 ? sel[0] : null;
              const list = anims.filter((a) => a.shapeId === one1);
              if (!list.length) { toast(t('Select an animated object to copy its animation'), { type: 'info' }); return; }
              setAnimPainter({ from: one1, anims: list.map((a) => ({ ...a })) });
              toast(t('Now click the object to give this animation to'), { type: 'info' });
            }} />
          <Drop id="atrigger" {...P} icon={MousePointerClick} label={t('Trigger')} showLabel>
            <div className="sx-menu-head">{t('On Click of')}</div>
            <MenuItem label={t('(No trigger: play in sequence)')} active={!curAnim?.trigger} onClick={() => { setMenu(null); setAnimProps({ trigger: undefined }); }} />
            {slide.shapes.filter((x) => x.id !== curAnim?.shapeId).map((x) => <MenuItem key={x.id} label={shapeLabel(x, slide.shapes.indexOf(x))} active={curAnim?.trigger === x.id} onClick={() => { setMenu(null); if (!curAnim) return; setAnimProps({ trigger: x.id }); }} />)}
          </Drop>
        </div>
      </Group>
      <Group label={t('Timing')}>
        <div className="wd-rows pp-timing">
          <label className="wd-mini">{t('Repeat:')}
            <select value={curAnim?.repeat || 1} disabled={!curAnim} onChange={(e) => setAnimProps({ repeat: Number(e.target.value) > 1 ? Number(e.target.value) : undefined })} aria-label={t('Repeat')}>
              {[1, 2, 3, 4, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? t('(none)') : n}</option>)}
            </select>
          </label>
          <label className="wd-mini">{t('Sound:')}
            <select value={curAnim?.sound || 'none'} disabled={!curAnim} onChange={(e) => { setAnimProps({ sound: e.target.value === 'none' ? undefined : e.target.value }); playSound(e.target.value); }} aria-label={t('Animation sound')}>
              {Object.entries(SOUNDS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <label className="wd-check"><input type="checkbox" checked={!!curAnim?.rewind} disabled={!curAnim} onChange={(e) => setAnimProps({ rewind: e.target.checked || undefined })} /> {t('Rewind when done')}</label>
        </div>
        <div className="wd-rows pp-timing">
          <label className="wd-mini">{t('Start:')}
            <select value={curAnim?.start || 'click'} disabled={!curAnim} onChange={(e) => setAnimProps({ start: e.target.value })} aria-label={t('Start')}>
              {Object.entries(STARTS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <SecondsBox label={t('Duration:')} value={curAnim ? curAnim.dur : null} disabled={!curAnim} onCommit={(v) => setAnimProps({ dur: v })} />
          <SecondsBox label={t('Delay:')} value={curAnim ? curAnim.delay : null} disabled={!curAnim} onCommit={(v) => setAnimProps({ delay: v })} />
        </div>
        <div className="wd-col wide">
          <div className="sx-menu-head pp-reorder-head">{t('Reorder Animation')}</div>
          <Btn icon={ArrowUp} label={t('Move Earlier')} showLabel disabled={!curAnim || anims[0]?.id === curAnim.id} onClick={() => moveAnim(-1)} />
          <Btn icon={ArrowDown} label={t('Move Later')} showLabel disabled={!curAnim || anims[anims.length - 1]?.id === curAnim.id} onClick={() => moveAnim(1)} />
        </div>
      </Group>
    </>
  );

  /* ----- Selection handles ----- */
  /** The shapes others have selected on this slide (co-editing), outlined in their colour with their name. */
  const peerOutlines = () => peers.flatMap((p) => {
    const cu = p.cursor;
    if (!cu || cu.sl !== (masterView ? MASTER : slide.id)) return [];
    return slide.shapes.filter((x) => (cu.sel || []).includes(x.id)).map((x) => (
      <div key={`peer-${p.conn}-${x.id}`} className={`pp-peer${cu.editing === x.id ? ' editing' : ''}`} style={{ left: x.x, top: x.y, width: Math.max(1, x.w), height: Math.max(1, x.h), transform: x.rot ? `rotate(${x.rot}deg)` : undefined, borderWidth: 2 / scale, '--peer': p.color }}>
        <span className="pp-peer-tag" style={{ fontSize: 11 / scale, padding: `0 ${5 / scale}px`, top: -16 / scale }}>{p.name}</span>
      </div>
    ));
  });
  const handles = () => {
    if (readOnly || !selShapes.length || animPlay) return null;
    if (cropId && one?.id === cropId && one.kind === 'image') {
      const F = fullBox(one);
      const hs = (12 * touchK) / scale;
      const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
      const cx = one.x + one.w / 2; const cy = one.y + one.h / 2;
      return (
        <div style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, transform: one.rot ? `rotate(${one.rot}deg)` : undefined, transformOrigin: `${cx}px ${cy}px` }}>
          <img className="pp-crop-ghost" src={mediaUrl(one.src)} alt="" style={{ left: F.x, top: F.y, width: F.w, height: F.h }} />
          <div className="pp-crop-box" style={{ left: one.x, top: one.y, width: one.w, height: one.h, borderWidth: 1.5 / scale }}>
            {Object.entries(pos).map(([k, [fx, fy]]) => (
              <span key={k} data-crop={k} className={`pp-crop-h h-${k}`} style={{ left: `calc(${fx * 100}% - ${hs / 2}px)`, top: `calc(${fy * 100}% - ${hs / 2}px)`, width: hs, height: hs, borderWidth: 3 / scale }} />
            ))}
          </div>
        </div>
      );
    }
    // A whole group selected: one box with handles around it (the group resizes as one).
    if (groupSel && !editing) {
      const b = bounds(selShapes);
      const hs = (9 * touchK) / scale;
      const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
      return (
        <>
          {selShapes.map((s) => <div key={s.id} className="pp-sel" style={{ left: s.x, top: s.y, width: Math.max(1, s.w), height: Math.max(1, s.h), transform: s.rot ? `rotate(${s.rot}deg)` : undefined, borderWidth: 1 / scale, opacity: 0.45 }} />)}
          <div className="pp-sel pp-group-sel" style={{ left: b.x, top: b.y, width: Math.max(1, b.w), height: Math.max(1, b.h), borderWidth: 1.5 / scale }} role="group" aria-label={t('Group')}>
            {Object.entries(pos).map(([k, [fx, fy]]) => <span key={k} data-handle={`g-${k}`} className={`pp-h h-${k}`} style={{ left: `calc(${fx * 100}% - ${hs / 2}px)`, top: `calc(${fy * 100}% - ${hs / 2}px)`, width: hs, height: hs, borderWidth: 1 / scale }} />)}
          </div>
        </>
      );
    }
    // A line: a handle at each end.
    if (one && one.kind === 'line' && !one.rot && !editing) {
      const hs = (10 * touchK) / scale;
      return (
        <>
          <div className="pp-sel" style={{ left: one.x, top: one.y, width: Math.max(1, one.w), height: Math.max(1, one.h), borderWidth: 1 / scale, borderStyle: 'dashed', opacity: 0.5 }} />
          {lineEnds(one).map((p, i) => <span key={i} data-handle={`end${i}`} className="pp-h pp-line-end" role="presentation" style={{ position: 'absolute', left: p.x - hs / 2, top: p.y - hs / 2, width: hs, height: hs, borderWidth: 1 / scale, borderRadius: '50%', cursor: 'crosshair' }} />)}
        </>
      );
    }
    return selShapes.map((s) => {
      const showHandles = selShapes.length === 1 && !editing;
      const hs = (9 * touchK) / scale;
      const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
      return (
        <div key={s.id} className={`pp-sel ${editing === s.id ? 'editing' : ''}`} style={{ left: s.x, top: s.y, width: Math.max(1, s.w), height: Math.max(1, s.h), transform: s.rot ? `rotate(${s.rot}deg)` : undefined, borderWidth: 1.5 / scale }}>
          {showHandles && Object.entries(pos).map(([k, [fx, fy]]) => (
            <span key={k} data-handle={k} className={`pp-h h-${k}`} style={{ left: `calc(${fx * 100}% - ${hs / 2}px)`, top: `calc(${fy * 100}% - ${hs / 2}px)`, width: hs, height: hs, borderWidth: 1 / scale }} />
          ))}
          {showHandles && s.kind !== 'line' && <span data-handle="rot" className="pp-h-rot" style={{ left: `calc(50% - ${hs / 2}px)`, top: -28 / scale, width: hs * 1.2, height: hs * 1.2, borderWidth: 1 / scale }} aria-hidden="true"><RotateCw size={hs} /></span>}
        </div>
      );
    });
  };

  // Phones: one row of the most-used commands instead of the ribbon (which opens as a sheet from More). With an
  // object selected the row shows what applies to it (bold, italic, colour, arrange, delete); otherwise what adds things.
  const objectTools = sel.length > 0 || !!editing;
  const mobileBar = (
    <div className="pp-mbar" role="toolbar" aria-label={t('Quick tools')}>
      <Btn icon={Undo2} label={t('Undo')} onClick={undo} disabled={!hist.undo} />
      <Btn icon={Redo2} label={t('Redo')} onClick={redo} disabled={!hist.redo} />
      <span className="pp-mbar-sep" aria-hidden="true" />
      {objectTools ? (
        <>
          <Btn icon={Bold} label={t('Bold')} active={on('b')} onClick={() => fmtText('b')} />
          <Btn icon={Italic} label={t('Italic')} active={on('i')} onClick={() => fmtText('i')} />
          <Drop id="mfcolor" {...P} icon={Baseline} label={t('Font Color')}>
            <Palette automatic={theme.text} onPick={(c) => { setMenu(null); setFontColor(c); fmtText('color', c); }} />
          </Drop>
          <Drop id="marrange" {...P} icon={Layers} label={t('Arrange')} disabled={!sel.length}>
            <MenuItem icon={BringToFront} label={t('Bring to Front')} onClick={() => { setMenu(null); arrange('front'); }} />
            <MenuItem icon={ArrowUpToLine} label={t('Bring Forward')} onClick={() => { setMenu(null); arrange('forward'); }} />
            <MenuItem icon={ArrowDownToLine} label={t('Send Backward')} onClick={() => { setMenu(null); arrange('backward'); }} />
            <MenuItem icon={SendToBack} label={t('Send to Back')} onClick={() => { setMenu(null); arrange('back'); }} />
          </Drop>
          <Btn icon={Trash2} label={t('Delete')} onClick={() => { commitText(); deleteShapes(); }} disabled={!sel.length} />
        </>
      ) : (
        <>
          <Btn icon={Plus} label={t('New Slide')} onClick={() => addSlide()} disabled={masterView} />
          <Btn icon={Type} label={t('Text Box')} active={insertMode === 'textbox'} onClick={() => pickShape('textbox')} />
          <Btn icon={ImageIcon} label={t('Picture')} onClick={() => fileInput.current?.click()} />
          {shapesGallery('mshapes', false)}
        </>
      )}
      <span className="grow" />
      {!objectTools && <Btn icon={Play} label={t('Start Slide Show')} onClick={() => startShow({})} />}
      <Btn icon={MoreHorizontal} label={t('More')} active={moreOpen} aria-expanded={moreOpen} aria-haspopup="dialog" onClick={() => { commitText(); setMenu(null); setMoreOpen(!moreOpen); }} />
    </div>
  );
  const tabs = readOnly ? [] : masterView ? [['master', 'Slide Master'], ['home', 'Home'], ['insert', 'Insert'], ['draw', 'Draw'], ['review', 'Review'], ['view', 'View']] : [['home', 'Home'], ['insert', 'Insert'], ['draw', 'Draw'], ['design', 'Design'], ['transitions', 'Transitions'], ['animations', 'Animations'], ['show', 'Slide Show'], ['record', 'Record'], ['review', 'Review'], ['view', 'View']];
  const inTable = (editing && isTableShape(slide.shapes.find((x) => x.id === editing))) || (!editing && selShapes.length === 1 && isTableShape(selShapes[0]));
  const fmtTabs = readOnly ? [] : inTable ? [['tbldesign', 'Table Design'], ['tbllayout', 'Layout (ribbon tab)']] : !selShapes.length || editing ? [] : [
    ...(one?.kind === 'chart' ? [['chartdesign', 'Chart Design']] : []),
    ...(one?.kind === 'smartart' ? [['smartdesign', 'SmartArt Design']] : []),
    ...(selShapes.some((x) => x.kind !== 'image' && x.kind !== 'media') ? [['shapefmt', 'Shape Format']] : []),
    ...(selShapes.some((x) => x.kind === 'image') ? [['picfmt', 'Picture Format']] : []),
  ];
  const tabNow = (['shapefmt', 'picfmt', 'tbldesign', 'tbllayout', 'chartdesign', 'smartdesign'].includes(tab) && !fmtTabs.some(([k]) => k === tab)) || (tab === 'master' && !masterView) ? 'home' : tab;
  const stripRail = typeof window !== 'undefined' && window.innerWidth <= 760;
  const tabListRef = useRef(null);
  const tabHint = useScrollHints(tabListRef, `${fmtTabs.length}:${masterView}`);
  // Thumbnails fill the rail's real inner width (what's left after its scrollbar), so they never slide under it.
  const railListRef = useRef(null);
  const [railInner, setRailInner] = useState(0);
  useEffect(() => {
    const el = railListRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setRailInner(el.clientWidth));
    ro.observe(el);
    setRailInner(el.clientWidth);
    return () => ro.disconnect();
  }, [sorter]);
  // Number column (22px + 4px gap, hidden on phones) and room for the 2.5px selection ring.
  const thumbW = stripRail ? 112 : railInner ? Math.max(48, Math.floor(railInner - 26 - 3)) : 176; // a phone shows a strip of small thumbnails

  return (
    <div className={`pp-root wd-editor ${readOnly ? 'readonly' : ''}${phone && kb ? ' pp-kb' : ''}`} ref={rootRef} style={phone && kb ? { '--pp-kb': `${kb}px` } : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape' && e.target.closest?.('.pp-main > aside')) { e.preventDefault(); e.stopPropagation(); if (e.target.closest('.pp-anim-pane')) setAnimPane(false); else setPane(null); focusCanvas(); } }} onPaste={onPaste} onCopy={(e) => copyShapes(e, false)} onCut={(e) => { if (!readOnly) copyShapes(e, true); }}>
      {!readOnly && (
        <>
          {phone && mobileBar}
          {phone && <div className="pp-msheet-back" hidden={!moreOpen} onClick={() => setMoreOpen(false)} />}
          {(() => { const ribbonUi = (<>
          <div className="wd-tabs">
            <div className="wd-drop" data-menu="file">
              <button type="button" className={`wd-tab wd-file pp-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'}>{t('File')}</button>
              {menu === 'file' && (
                <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
                  {onSave && <MenuItem icon={Save} label={t('Save')} detail="Ctrl+S" onClick={() => { setMenu(null); commitText(); setTimeout(() => onSave(), 0); }} />}
                  <MenuItem icon={FileDown} label={t('Download as PowerPoint (.pptx)')} onClick={download} />
                  <MenuItem icon={Printer} label={t('Print / Save as PDF')} detail="Ctrl+P" onClick={() => { setMenu(null); commitText(); printDeck(deckRef.current, name); }} />
                  <MenuItem icon={Printer} label={t('Print Handouts…')} onClick={() => { setMenu(null); commitText(); setDlg({ kind: 'handouts', per: 3 }); }} />
                  <MenuItem icon={Film} label={t('Export to Video')} onClick={exportVideo} />
                  <MenuItem icon={Play} label={t('Slide Show')} detail="F5" onClick={() => startShow({ start: 0 })} />
                  <div className="wd-sep" />
                  <MenuItem icon={BadgeCheck} label={deck.final ? t('Unmark as Final') : t('Mark as Final')} detail={t('Ask others not to edit (not a security control)')} onClick={() => setFinal(!deck.final)} />
                  <MenuItem icon={BadgeCheck} label={t('Encrypt with Password…')} onClick={() => { setMenu(null); notAvailable('password'); }} />
                </div>
              )}
            </div>
            <div className="pp-tabs-wrap">
              {tabHint.left && <button type="button" className="pp-tab-arrow left" tabIndex={-1} aria-hidden="true" onClick={() => tabListRef.current?.scrollBy({ left: -160, behavior: 'smooth' })}><ChevronLeft size={16} /></button>}
              <div className="wd-tablist" role="tablist" aria-label={t('Ribbon')} ref={tabListRef}>
                {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tabNow === k} className={`wd-tab ${tabNow === k ? 'on' : ''}`} onMouseDown={keep} onClick={(ev) => { setTab(k); ev.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }}>{t(l)}</button>)}
                {fmtTabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tabNow === k} className={`wd-tab ctx ${tabNow === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{tc(l)}</button>)}
              </div>
              {tabHint.right && <button type="button" className="pp-tab-arrow right" tabIndex={-1} aria-hidden="true" onClick={() => tabListRef.current?.scrollBy({ left: 160, behavior: 'smooth' })}><ChevronRight size={16} /></button>}
            </div>
            <div className="wd-tabs-right">
              <Btn icon={Undo2} label={t('Undo')} tip={t('Undo (Ctrl+Z)')} onClick={undo} disabled={!hist.undo} />
              <Btn icon={Redo2} label={t('Redo')} tip={t('Redo (Ctrl+Y)')} onClick={redo} disabled={!hist.redo} />
              <Btn icon={Play} label={t('Start Slide Show')} tip={t('Slide Show from the current slide (Shift+F5)')} onClick={() => startShow({})} />
            </div>
          </div>
          <div className="wd-ribbon pp-ribbon" ref={ribbonRef} role="toolbar" aria-label={t('{tab} tools', { tab: tc(([...tabs, ...fmtTabs].find(([k]) => k === tabNow) || [tab, tab])[1]) })}>
            {tabNow === 'master' && masterTab}
            {tabNow === 'home' && home}
            {tabNow === 'insert' && insertTab}
            {tabNow === 'draw' && drawTab}
            {tabNow === 'review' && reviewTab}
            {tabNow === 'design' && designTab}
            {tabNow === 'transitions' && transitionsTab}
            {tabNow === 'animations' && animationsTab}
            {tabNow === 'show' && showTab}
            {tabNow === 'view' && viewTab}
            {tabNow === 'record' && recordTab}
            {tabNow === 'shapefmt' && shapeFormatTab}
            {tabNow === 'picfmt' && pictureFormatTab}
            {tabNow === 'tbldesign' && tableDesignTab}
            {tabNow === 'tbllayout' && tableLayoutTab}
            {tabNow === 'chartdesign' && chartDesignTab}
            {tabNow === 'smartdesign' && smartArtDesignTab}
          </div>
          </>);
          // Phones: the whole ribbon (its tabs and groups) is a bottom sheet opened from the toolbar's More button.
          return phone ? (
            <div className="pp-msheet" hidden={!moreOpen} role="dialog" aria-label={t('More tools')}
              onKeyDown={(e) => { if (e.key === 'Escape' && !menu) { e.stopPropagation(); setMoreOpen(false); } }}
              onClick={(e) => { if (e.target.closest('.wd-pop .wd-menu-item, .wd-pop button:not(.wd-drop-btn), .pp-ribbon button.wd-btn:not(.wd-drop-btn):not(.pp-fold-btn)')) setTimeout(() => setMoreOpen(false), 0); }}>
              <div className="pp-msheet-head"><strong>{t('More tools')}</strong><button type="button" className="icon-btn pp-msheet-close" onClick={() => setMoreOpen(false)} aria-label={t('Close more tools')}><X size={20} /></button></div>
              {ribbonUi}
            </div>
          ) : ribbonUi; })()}
        </>
      )}
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) insertPicture(f); }} />
      {deck.final && !readOnly && <div key={finalNudge} className={`pp-final-bar pp-final-strong ${finalNudge ? 'nudge' : ''}`} role="alert"><BadgeCheck size={16} /> <strong>{t('Marked as Final.')}</strong> {t('An author has marked this presentation as final to ask people not to edit it (a request, not a lock): editing is off here until you choose Edit Anyway.')}{finalNudge > 0 && <em> {t('(Your change wasn’t made.)')}</em>} <button type="button" className="btn btn-primary btn-sm" onClick={() => setFinal(false)}>{t('Edit Anyway')}</button></div>}
      {importNote && (
        <div className="pp-import-bar" role="status">
          <BadgeCheck size={16} aria-hidden="true" />
          <div className="grow"><strong>{t('Opened from PowerPoint.')}</strong> {t('Slide masters, layouts and the theme are kept as they are in the file.')}<ul>{importNote.map((n) => <li key={n}>{t(n)}</li>)}</ul></div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setImportNote(null)}>{t('OK')}</button>
        </div>
      )}
      {videoJob && (
        <div className="pp-video-bar" role="status" aria-live="polite">
          <Film size={15} aria-hidden="true" /> {t('Exporting video ({format})…', { format: videoJob.ext.toUpperCase() })} <progress max={videoJob.total || 1} value={videoJob.done} aria-label={t('Export progress')} /> {t('{n} of {total}', { n: videoJob.done, total: videoJob.total || '…' })}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => videoJob.abort.abort()}>{t('Cancel')}</button>
        </div>
      )}
      <input ref={reuseInput} type="file" accept=".pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onReuseFile(f); }} />
      <input ref={compareInput} type="file" accept=".pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onCompareFile(f); }} />
      {recording && <button type="button" className="pp-rec-bar" onClick={() => recording.stop()}><Disc size={14} /> {t('Stop Recording')}</button>}
      <input ref={changePicInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; changePicture(f); }} />
      <input ref={mediaInput} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; const kind = e.target.dataset.kind || 'video'; e.target.value = ''; if (f) insertMedia(f, kind).catch((err) => toast(err.message, { type: 'error' })); }} />
      <input ref={bgInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onBgFile(f); }} />

      {sorter ? (
        <div className="pp-sorter" role="listbox" aria-label={t('Slides')} tabIndex={0} onKeyDown={onRailKey} aria-activedescendant={deck.slides[cur] ? `sort-${deck.slides[cur].id}` : undefined}>
          {deck.slides.map((sl, i) => (
            <div key={sl.id} id={`sort-${sl.id}`} className={`pp-sort-item ${i === cur ? 'on' : ''} ${sl.hidden ? 'hidden-slide' : ''}`} role="option" aria-selected={i === cur} draggable={!readOnly}
              onClick={() => goSlide(i)} onDoubleClick={() => { goSlide(i); setSorter(false); }}
              onDragStart={(e) => { setDragSlide(i); e.dataTransfer.effectAllowed = 'move'; }} onDragOver={(e) => { e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); if (dragSlide != null) moveSlide(dragSlide, i); setDragSlide(null); }}>
              <RailThumb deck={deck} slide={sl} width={240} n={i} rev={railRevs.current.revs.get(sl.id) || ver} sig={railRevs.current.sig} />
              <span className="pp-sort-n"><span className="sr-only">{t('Slide')} </span>{i + 1}{sl.hidden ? ` ${t('(hidden)')}` : ''}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="pp-main">
          <div className="pp-rail">
            {masterView ? (
              <div className="pp-rail-list" role="listbox" aria-label={t('Slide Master')}>
                <div className="pp-rail-item on" role="option" aria-selected="true"><span className="pp-rail-n">M</span><Thumb deck={deck} slide={deck.master} width={thumbW} /></div>
                <p className="wd-comments-empty">{t('Objects, text and pictures you add to the master appear on every slide (behind the slide\'s own content). Use Close Master View to go back.')}</p>
              </div>
            ) : viewMode === 'outline' ? (
              <div className="pp-outline" role="list" aria-label={t('Outline')}>
                {outlineOf(deck, shapeText).map((o, i) => (
                  <div key={o.id} role="listitem" className={`pp-outline-item ${i === cur ? 'on' : ''}`} onClick={() => { if (i !== cur) goSlide(i); }}>
                    <span className="pp-outline-n">{i + 1}</span>
                    <div className="pp-outline-text">
                      <input key={`t${o.id}${o.title}`} className="pp-outline-title" defaultValue={o.title} placeholder={t('Slide title')} aria-label={t('Slide {n} title', { n: i + 1 })} readOnly={readOnly}
                        onBlur={(e) => { if (e.target.value !== o.title) setOutlineTitle(i, e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
                      <textarea key={`b${o.id}${o.body}`} className="pp-outline-body" defaultValue={o.body} placeholder={t('Text')} rows={Math.max(1, o.body.split('\n').length)} aria-label={t('Slide {n} text', { n: i + 1 })} readOnly={readOnly}
                        onBlur={(e) => { if (e.target.value !== o.body) setOutlineBody(i, e.target.value); }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div className="pp-rail-list" ref={railListRef} role="listbox" aria-label={t('Slides (Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D copy, cut, paste and duplicate; Ctrl+Up and Ctrl+Down move)')} tabIndex={0} onKeyDown={onRailKey} aria-activedescendant={deck.slides[cur] ? `rail-${deck.slides[cur].id}` : undefined}>
            {deck.slides.map((sl, i) => {
              const sec = sections.find((x) => x.start === i);
              const folded = sections.find((x) => i >= x.start && i <= x.end)?.collapsed;
              return (
              <Fragment key={sl.id}>
              {sec && (
                <div className="pp-section" role="presentation">
                  <button type="button" className="pp-section-btn" onClick={() => foldSections(!sec.collapsed, sec)} onDoubleClick={() => renameSection(sec)} aria-expanded={!sec.collapsed}>
                    {sec.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}<span>{sec.name}</span><small>({sec.end - sec.start + 1})</small>
                  </button>
                </div>
              )}
              {!folded && <div id={`rail-${sl.id}`} className={`pp-rail-item ${i === cur ? 'on' : ''} ${sl.hidden ? 'hidden-slide' : ''} ${dragSlide != null && dragSlide !== i ? 'drop-ok' : ''}`} role="option" aria-selected={i === cur}
                draggable={!readOnly} onClick={() => goSlide(i)}
                onContextMenu={(e) => { e.preventDefault(); goSlide(i); if (!readOnly) setCtx({ x: e.clientX, y: e.clientY, kind: 'slide', i }); }}
                onDragStart={(e) => { setDragSlide(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDragSlide(null)}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (dragSlide != null) { const r = e.currentTarget.getBoundingClientRect(); moveSlide(dragSlide, e.clientY > r.top + r.height / 2 ? i + 1 : i); } setDragSlide(null); }}>
                <span className="pp-rail-n"><span className="sr-only">{t('Slide')} </span>{i + 1}{sl.hidden ? <span className="sr-only">{t(', hidden')}</span> : null}{sl.comments?.length ? <i className="pp-rail-cm" title={t('Has comments')} aria-hidden="true">💬</i> : null}{(sl.transition?.type && sl.transition.type !== 'none') || sl.anims?.length ? <i title={t('Has a transition or animations')} aria-hidden="true">★</i> : null}</span>
                <RailThumb deck={deck} slide={sl} width={thumbW} n={i} rev={railRevs.current.revs.get(sl.id) || ver} sig={railRevs.current.sig} />
              </div>}
              </Fragment>
              );
            })}
            </div>
            )}
            {!readOnly && !masterView && <button type="button" className="pp-rail-add" onClick={() => addSlide()}><Plus size={14} /> {t('New slide')}</button>}
          </div>
          <div className="pp-center">
            {find.open && (
              <div className="wd-find pp-find" role="search" aria-label={find.replace ? t('Find and replace') : t('Find')} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind((f) => ({ ...f, open: false })); focusCanvas(); } }}>
                <div className="wd-find-row">
                  <Search size={15} aria-hidden="true" />
                  <input ref={findInput} className="input" value={find.text} placeholder={t('Find in presentation')} aria-label={t('Find in presentation')} onChange={(e) => setFind((f) => ({ ...f, text: e.target.value, idx: 0 }))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goMatch(find.idx + (e.shiftKey ? -1 : 0) + (sel[0] === matches[find.idx % (matches.length || 1)]?.id && !e.shiftKey ? 1 : 0)); } }} />
                  <span className="wd-find-count" role="status" aria-live="polite">{find.text ? (matches.length ? t('{n} of {total}', { n: (find.idx % matches.length) + 1, total: matches.length }) : t('No results')) : ''}</span>
                  <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx - 1)} disabled={!matches.length} aria-label={t('Previous match')}><ChevronUp size={16} /></button>
                  <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx + 1)} disabled={!matches.length} aria-label={t('Next match')}><ChevronDown size={16} /></button>
                  <button type="button" className="icon-btn sm" onClick={() => { setFind((f) => ({ ...f, open: false })); focusCanvas(); }} aria-label={t('Close find')}><X size={16} /></button>
                </div>
                {find.replace && (
                  <div className="wd-find-row">
                    <Replace size={15} aria-hidden="true" />
                    <input className="input" value={find.repl} placeholder={t('Replace with')} aria-label={t('Replace with')} onChange={(e) => setFind((f) => ({ ...f, repl: e.target.value }))} />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!matches.length}>{t('Replace')}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!matches.length}>{t('Replace All')}</button>
                  </div>
                )}
                <div className="wd-find-opts"><label><input type="checkbox" checked={find.matchCase} onChange={(e) => setFind((f) => ({ ...f, matchCase: e.target.checked, idx: 0 }))} /> {t('Match case')}</label>{!find.replace && !readOnly && <button type="button" className="link-btn" onClick={() => setFind((f) => ({ ...f, replace: true }))}>{t('Replace…')}</button>}</div>
              </div>
            )}
            {insertMode && <div className="pp-hint" role="status">{insertMode === 'textbox' ? t('Click or drag on the slide to add a text box (Esc to cancel)') : t('Drag on the slide to draw the shape, or click for the default size (Esc to cancel)')}</div>}
            {tab === 'draw' && drawTool === 'lasso' && <div className="pp-hint" role="status">{t('Lasso Select: draw around objects to select them. Esc or Select to stop.')}</div>}
            <div className="pp-stage" ref={stageRef}>
              <div className={`pp-canvas ${insertMode || drawTool != null ? 'drawing' : ''} cm-${colorMode}`} ref={canvasRef} tabIndex={0} role="group" aria-label={t('Slide {n} of {total}', { n: cur + 1, total: deck.slides.length })}
                onKeyDown={onCanvasKey} onPointerDown={onSlideDown}
                onDoubleClick={(e) => { const id = e.target.closest('.pp-canvas-slide .pp-shape[data-id]')?.dataset.id; const s = id && slide.shapes.find((x) => x.id === id); if (s && !readOnly && (s.kind === 'text' || s.kind === 'shape') && editing !== id) startEditing(id, { x: e.clientX, y: e.clientY }); if (s && !readOnly && s.kind === 'chart') { setSel([id]); setDlg({ kind: 'chartdata' }); } if (s && !readOnly && s.kind === 'smartart') { setSel([id]); setDlg({ kind: 'smarttext' }); } }}
                onContextMenu={(e) => { if (readOnly || editing) return; e.preventDefault(); const id = e.target.closest('.pp-canvas-slide .pp-shape[data-id]')?.dataset.id; if (id && !sel.includes(id)) setSel([id]); setCtx({ x: e.clientX, y: e.clientY, kind: id ? 'shape' : 'slide-bg' }); }}
                onDragOver={(e) => { if ([...e.dataTransfer.items].some((it) => it.type.startsWith('image/'))) e.preventDefault(); }}
                onDrop={(e) => { const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f && !readOnly) { e.preventDefault(); e.stopPropagation(); insertPicture(f, toSlide(e)); } }}>
                <div className="pp-canvas-slide" style={{ width: SW * scale, height: SH * scale }}>
                  {rulerOn && (
                    <>
                      <div className="pp-ruler h" aria-hidden="true">{Array.from({ length: Math.floor(SW / 12) + 1 }, (_, i) => <i key={i} className={i % 8 === 0 ? 'big' : i % 4 === 0 ? 'mid' : ''} style={{ left: i * 12 * scale }}>{i % 8 === 0 && i ? Math.round(Math.abs(i / 8 - SW / 192)) : ''}</i>)}</div>
                      <div className="pp-ruler v" aria-hidden="true">{Array.from({ length: Math.floor(SH / 12) + 1 }, (_, i) => <i key={i} className={i % 8 === 0 ? 'big' : i % 4 === 0 ? 'mid' : ''} style={{ top: i * 12 * scale }}>{i % 8 === 0 && i ? Math.round(Math.abs(i / 8 - SH / 192)) : ''}</i>)}</div>
                    </>
                  )}
                  {animPlay && <style>{animPlay.css}</style>}
                  {inkReplay > 0 && <style>{replayCss()}</style>}
                  {preview > 0 && slide.transition?.type === 'morph' && cur > 0 && !masterView && <style>{morphCss(morphPairs(deck.slides[cur - 1], slide), slide.transition.dur || 0.6, '.pp-morph-pv')}</style>}
                  <div key={`pv${preview}-${animPlay?.key || 0}`} className={`pp-scale ${preview && slide.transition?.type !== 'none' ? `pp-preview t-${slide.transition?.type} d-${slide.transition?.dir || dirsOf(slide.transition?.type)?.[0] || 'x'}` : ''}${preview && slide.transition?.type === 'morph' ? ' pp-morph-pv' : ''}${animPlay ? ' pp-anim-on' : ''}${inkReplay ? ' pp-ink-replay' : ''}`} style={{ transform: `scale(${scale})`, width: SW, height: SH, animationDuration: `${slide.transition?.dur || 0.6}s`, ...transitionVars(slide.transition) }}>
                    <SlideView deck={deck} slide={slide} prompts={!readOnly && !animPlay} editingId={editing} textRef={textRef} animParas={animPlay?.paras} />
                    {gridlines && <div className="pp-gridlines" />}
                    {guides.map((g, i) => <div key={i} className={`pp-guide ${g.v ? 'v' : 'h'}`} style={g.v ? { left: g.at, borderLeftWidth: 1 / scale } : { top: g.at, borderTopWidth: 1 / scale }} />)}
                    {masterView && (
                      <>
                        <span className="pp-master-badge">{t('Slide Master')}</span>
                        {(LAYOUTS.content.phs || []).map((ph, i) => <div key={i} className="pp-master-ph" style={{ left: ph.x * (SW / 1280), top: ph.y, width: ph.w * (SW / 1280), height: ph.h, fontSize: ph.size * 0.75 }}>{ph.ph === 'title' ? t('Click to edit Master title style') : `• ${t('Click to edit Master text styles')}`}</div>)}
                      </>
                    )}
                    {handles()}
                    {peerOutlines()}
                    {animBadges()}
                    {guidesOn && <><div className="pp-guide v fixed" style={{ left: SW / 2, borderLeftWidth: 1 / scale }} /><div className="pp-guide h fixed" style={{ top: SH / 2, borderTopWidth: 1 / scale }} /></>}
                    {(tab === 'review' || pane === 'comments') && comments.map((c, ci) => {
                      const anchor = c.shapeId && slide.shapes.find((x) => x.id === c.shapeId);
                      return <button key={c.id} type="button" className={`pp-cm-marker ${c.resolved ? 'resolved' : ''}`} style={{ left: anchor ? anchor.x + anchor.w : 12 + ci * 30 / scale, top: anchor ? anchor.y : 12, transform: `scale(${1 / scale})` }}
                        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setPane('comments'); }} aria-label={t('Comment by {name}', { name: c.author })}><MessageSquare size={18} /></button>;
                    })}
                    {tab === 'draw' && drawTool === 'lasso' && !readOnly && (
                      <div className="pp-draw-layer" onPointerDown={onLassoDown}>
                        {lasso && <svg width={SW} height={SH} aria-hidden="true"><polygon points={lasso.map((q) => q.join(',')).join(' ')} fill="rgba(24,90,189,0.08)" stroke="#185abd" strokeDasharray="6 4" strokeWidth={1.5 / scale} /></svg>}
                      </div>
                    )}
                    {tab === 'draw' && drawTool != null && drawTool !== 'lasso' && !readOnly && (
                      <div className={`pp-draw-layer ${drawTool === 'eraser' ? 'erase' : ''}`} onPointerDown={onDrawDown}>
                        {liveInk && <svg width={SW} height={SH} aria-hidden="true"><path d={inkPath(liveInk.pts)} fill="none" stroke={liveInk.pen.color} strokeWidth={liveInk.pen.w} strokeOpacity={liveInk.pen.kind === 'highlighter' ? 0.5 : 1} strokeLinecap="round" strokeLinejoin="round" /></svg>}
                      </div>
                    )}
                    {marquee && <div className={`pp-marquee ${marquee.draw ? 'draw' : ''}`} style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / scale }} />}
                  </div>
                </div>
              </div>
            </div>
            {viewMode === 'notes' && !sorter && (
              <div className="pp-notes-page" role="region" aria-label={t('Notes page')}>
                <div className="pp-np-sheet">
                  <Thumb deck={deck} slide={slide} width={Math.min(560, Math.max(240, stage.w - 160))} />
                  <textarea key={`np${slide.id}`} data-slide={slide.id} className="pp-np-notes" placeholder={readOnly || deck.final ? '' : t('Click to add text')} aria-label={t('Speaker notes')} readOnly={readOnly || !!deck.final} defaultValue={slide.notes}
                    onInput={onNotesTyping} onBlur={(e) => syncNotes(e.target)} />
                </div>
              </div>
            )}
            {notesOpen && viewMode !== 'notes' && !masterView && (() => { const notesBox = (
              <textarea ref={notesRef} className="pp-notes" placeholder={readOnly || deck.final ? '' : t('Click to add notes')} aria-label={t('Speaker notes')} readOnly={readOnly || !!deck.final}
                key={slide.id} data-slide={slide.id} defaultValue={slide.notes} onFocus={commitText}
                onInput={onNotesTyping} onBlur={(e) => syncNotes(e.target)}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.target.blur(); focusCanvas(); } }} />
            );
            // Phones: the notes are a bottom sheet with a close button.
            return phone ? (
              <div className="pp-mnotes" role="region" aria-label={t('Speaker notes')}>
                <div className="pp-mnotes-head"><strong>{t('Speaker notes')} · {t('Slide {n}', { n: cur + 1 })}</strong><button type="button" className="icon-btn" onClick={() => setNotesOpen(false)} aria-label={t('Close speaker notes')}><X size={20} /></button></div>
                {notesBox}
              </div>
            ) : notesBox; })()}
          </div>
          {pane === 'spell' && <SpellingPane key={proof.issue ? `${proof.issue.slide}:${proof.issue.shapeId}:${proof.issue.text}` : 'done'} issue={proof.issue} checked={proof.checked} onClose={() => setPane(null)}
            onChange={(w) => proofChange(w, false)} onChangeAll={(w) => proofChange(w, true)} onIgnore={() => proofIgnore(false)} onIgnoreAll={() => proofIgnore(true)} onAdd={() => proofIgnore(true, true)} />}
          {pane === 'thes' && <ThesaurusPane key={thes.word} word={thes.word} list={thes.list} onClose={() => setPane(null)} onSearch={async (w) => { const m = await loadWords(); setThes({ word: w, list: m.synonyms(w) }); }}
            onInsert={(w) => { if (editing) { restoreRange(); document.execCommand('insertText', false, w); } else toast(t('Click into some text to insert the word'), { type: 'info' }); }} />}
          {pane === 'a11y' && <AccessibilityPane issues={a11y} running={false} onRunning={() => {}} onClose={() => setPane(null)}
            onGo={(x) => { goSlide(x.slide); if (x.shapeId) setSel([x.shapeId]); }} onFix={(x) => { goSlide(x.slide); if (x.shapeId) { setSel([x.shapeId]); setDlg({ kind: 'alt', id: x.shapeId }); } }} />}
          {pane === 'comments' && <CommentsPane key={`cm${cur}`} comments={comments} slideNo={cur + 1} draft={commentDraft} setDraft={setCommentDraft} onAdd={addComment} onClose={() => setPane(null)}
            onReply={(id, text) => editComment(id, (c) => ({ ...c, replies: [...c.replies, { author: myName, at: Date.now(), text }] }))}
            onResolve={(id, on) => editComment(id, (c) => { const n = { ...c }; if (on) n.resolved = true; else delete n.resolved; return n; })}
            onDelete={(id) => mutate((_, sl) => { sl.comments = (sl.comments || []).filter((c) => c.id !== id); })}
            onGo={(c) => { if (c.shapeId) setSel([c.shapeId]); }} shapeName={(id) => { const i = slide.shapes.findIndex((x) => x.id === id); return i >= 0 ? shapeText(slide.shapes[i]).slice(0, 60) || t('Object {n}', { n: i + 1 }) : ''; }} />}
          {pane === 'designer' && !readOnly && (
            <aside className="wd-comments pp-side-pane" aria-label={t('Designer')}>
              <div className="wd-comments-head"><strong>{t('Designer')}</strong><button type="button" className="icon-btn sm" onClick={() => setPane(null)} aria-label={t('Close Designer')}><X size={16} /></button></div>
              {(() => { const ideas = designIdeas(slide, { w: SW, h: SH }, theme); return ideas.length ? ideas.map((idea) => (
                <button key={idea.name} type="button" className="pp-idea" onClick={() => applyIdea(idea)} aria-label={t('Design idea: {name}', { name: t(idea.name) })}>
                  <Thumb deck={deck} slide={{ ...slide, shapes: idea.shapes }} width={250} /><span>{t(idea.name)}</span>
                </button>
              )) : <p className="wd-comments-empty">{t('Add a title or a picture to this slide to see design ideas.')}</p>; })()}
            </aside>
          )}
          {pane === 'format' && !readOnly && <FormatPane shape={one || selShapes[0]} themeAccent={theme.accent} onClose={() => setPane(null)} onPatch={patchSel} />}
          {pane === 'selection' && !readOnly && <SelectionPane shapes={slide.shapes} selected={sel} onClose={() => setPane(null)}
            onSelect={(id, add) => { commitText(); setSel(add ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id]); }}
            onToggle={(id) => updShapes([id], (x) => { const n = { ...x }; if (n.hidden) delete n.hidden; else n.hidden = true; return n; })}
            onRename={(id, nm) => updShapes([id], (x) => ({ ...x, name: nm.slice(0, 80) }))} onMove={selMove}
            onShowAll={(show) => mutate((_, sl) => { sl.shapes = sl.shapes.map((x) => { const n = { ...x }; if (show) delete n.hidden; else n.hidden = true; return n; }); })} />}
          {pane === 'bg' && !readOnly && <BackgroundPane bg={validBg(slide.bg)} theme={theme} hideGraphics={slide.hideGraphics} onChange={setBg} onPicture={pickBgPicture} onClose={() => setPane(null)}
            onHideGraphics={(on) => mutate((_, sl) => { if (on) sl.hideGraphics = true; else delete sl.hideGraphics; })}
            onReset={() => mutate((_, sl) => { sl.bg = null; delete sl.hideGraphics; })}
            onApplyAll={() => { const b = slide.bg; const hg = slide.hideGraphics; mutate((d) => d.slides.forEach((x) => { x.bg = b; if (hg) x.hideGraphics = true; else delete x.hideGraphics; })); toast(t('Background applied to all slides'), { type: 'success' }); }} />}
          {animPane && !readOnly && (
            <AnimationPane slide={{ ...slide, anims }} selected={curAnim?.id} onSelect={selectAnim} onClose={() => setAnimPane(false)}
              onPlay={(from) => previewAnims(from ? { from } : {})} onMove={moveAnim} onRemove={(id) => removeAnims([id])} />
          )}
        </div>
      )}

      {/* screen readers hear what is selected (what the canvas shows only visually) */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">{selAnnounce}</div>
      <div className="wd-status pp-status" role="status" aria-live="off">
        <span>{masterView ? t('Slide Master') : t('Slide {n} of {total}', { n: cur + 1, total: deck.slides.length })}</span>
        {!masterView && <span className="hide-narrow">{LAYOUTS[slide.layout] ? t(LAYOUTS[slide.layout].name) : t('Custom')}</span>}
        {readOnly && <span className="sx-ro">{t('Read-only')}</span>}
        <span className="grow" />
        <button type="button" className={`wd-status-btn ${notesOpen ? 'on' : ''}`} onClick={() => setNotesOpen(!notesOpen)} aria-pressed={notesOpen} aria-label={t('Notes')}><StickyNote size={14} /> <span className="hide-narrow">{t('Notes')}</span></button>
        <button type="button" className={`wd-status-btn ${!sorter ? 'on' : ''}`} onClick={() => { commitText(); setSorter(false); }} aria-label={t('Normal view')} data-tip={t('Normal')}><Square size={14} /></button>
        <button type="button" className={`wd-status-btn ${sorter ? 'on' : ''}`} onClick={() => { commitText(); setSorter(true); }} aria-label={t('Slide Sorter view')} data-tip={t('Slide Sorter')}><LayoutGrid size={14} /></button>
        <button type="button" className="wd-status-btn" onClick={() => startShow({})} aria-label={t('Slide Show')} data-tip={t('Slide Show')}><Play size={14} /></button>
        <button type="button" className="wd-status-btn" onClick={() => setZoom(Math.max(0.1, Math.round(((zoom === 'fit' ? fit : zoom) - 0.1) * 10) / 10))} aria-label={t('Zoom out')}><Minus size={14} /></button>
        <input type="range" className="wd-zoom" min="10" max="400" step="5" value={Math.round(scale * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label={t('Zoom')} />
        <button type="button" className="wd-status-btn" onClick={() => setZoom(Math.min(4, Math.round(((zoom === 'fit' ? fit : zoom) + 0.1) * 10) / 10))} aria-label={t('Zoom in')}><Plus size={14} /></button>
        <button type="button" className="wd-status-btn wd-zoom-val" onClick={() => setZoom('fit')} aria-label={t('Zoom {n}%, fit slide to window', { n: Math.round(scale * 100) })} data-tip={t('Fit slide to window')}>{Math.round(scale * 100)}%</button>
      </div>

      {ctx && (
        <>
          <div className="sx-ctx-back" onMouseDown={() => setCtx(null)} onContextMenu={(e) => { e.preventDefault(); setCtx(null); }} />
          <div className="sx-ctx" style={{ left: Math.min(ctx.x, window.innerWidth - 230), top: Math.min(ctx.y, window.innerHeight - 330) }} role="menu">
            {ctx.kind === 'slide' ? (
              <>
                <MenuItem icon={Plus} label={t('New Slide')} onClick={() => { setCtx(null); addSlide(); }} />
                <MenuItem icon={Copy} label={t('Copy Slide')} detail="Ctrl+C" onClick={() => { setCtx(null); copySlides(false); }} />
                <MenuItem icon={Scissors} label={t('Cut Slide')} detail="Ctrl+X" onClick={() => { setCtx(null); copySlides(true); }} />
                <MenuItem icon={ClipboardPaste} label={t('Paste Slide')} detail="Ctrl+V" onClick={() => { setCtx(null); pasteSlides(); }} />
                <MenuItem icon={CopyPlus} label={t('Duplicate Slide')} detail="Ctrl+D" onClick={() => { setCtx(null); duplicateSlide(ctx.i); }} />
                <MenuItem icon={ArrowUp} label={t('Move Slide Up')} detail="Ctrl+Up" onClick={() => { setCtx(null); if (ctx.i > 0) moveSlide(ctx.i, ctx.i - 1); }} />
                <MenuItem icon={ArrowDown} label={t('Move Slide Down')} detail="Ctrl+Down" onClick={() => { setCtx(null); if (ctx.i < deck.slides.length - 1) moveSlide(ctx.i, ctx.i + 2); }} />
                <MenuItem icon={Trash2} label={t('Delete Slide')} onClick={() => { setCtx(null); deleteSlide(ctx.i); }} />
                <MenuItem icon={deck.slides[ctx.i]?.hidden ? Eye : EyeOff} label={deck.slides[ctx.i]?.hidden ? t('Unhide Slide') : t('Hide Slide')} onClick={() => { setCtx(null); mutate((d) => { d.slides[ctx.i].hidden = !d.slides[ctx.i].hidden; }); }} />
              </>
            ) : ctx.kind === 'shape' ? (
              <>
                <MenuItem icon={Scissors} label={t('Cut')} onClick={() => { setCtx(null); copyShapes(null, true); }} />
                <MenuItem icon={Copy} label={t('Copy')} onClick={() => { setCtx(null); copyShapes(null); }} />
                <MenuItem icon={ClipboardPaste} label={t('Paste')} onClick={() => { setCtx(null); pasteShapes(); }} />
                <MenuItem icon={CopyPlus} label={t('Duplicate')} detail="Ctrl+D" onClick={() => { setCtx(null); duplicateShapes(); }} />
                <MenuItem icon={Trash2} label={t('Delete')} detail="Del" onClick={() => { setCtx(null); deleteShapes(); }} />
                <div className="wd-sep" />
                <MenuItem icon={BringToFront} label={t('Bring to Front')} onClick={() => { setCtx(null); arrange('front'); }} />
                <MenuItem icon={SendToBack} label={t('Send to Back')} onClick={() => { setCtx(null); arrange('back'); }} />
                {one && (one.kind === 'text' || one.kind === 'shape') && <MenuItem icon={Type} label={t('Edit Text')} onClick={() => { setCtx(null); startEditing(one.id); }} />}
              </>
            ) : (
              <>
                <MenuItem icon={ClipboardPaste} label={t('Paste')} onClick={() => { setCtx(null); pasteShapes(); }} />
                {!masterView && layoutPicker(setLayout, 'ctxlayout', t('Layout'), false, slide.layout)}
                <MenuItem icon={PaletteIcon} label={t('Format Background…')} onClick={() => { setCtx(null); setTab('design'); setMenu('bg'); }} />
              </>
            )}
          </div>
        </>
      )}
      {show && <SlideShow deck={deck} start={show.start} here={!!show.here} mode={show.mode} custom={show.custom} subs={!!show.subs} onTimings={keepTimings} onNarration={keepNarration} onInk={readOnly ? undefined : keepInk}
        onClose={() => { if (show.mode === 'export' && exportRec.current?.state === 'recording') exportRec.current.stop(); exportRec.current = null; setShow(null); focusCanvas(); }} />}
      {dlg?.kind === 'handouts' && (
        <Shell title={t('Print Handouts')} width={380} onCancel={() => setDlg(null)} okLabel={t('Print')} onOk={() => { const per = dlg.per; setDlg(null); printDeck(deckRef.current, name, per); }}>
          <label className="wd-dlg-field">{t('Slides per page')}
            <select value={dlg.per} onChange={(e) => setDlg({ ...dlg, per: Number(e.target.value) })}>{[1, 2, 3, 4, 6, 9].map((n) => <option key={n} value={n}>{n}{n === 3 ? ` ${t('(with lines for notes)')}` : ''}</option>)}</select>
          </label>
        </Shell>
      )}
      {dlg?.kind === 'split' && <FieldsDialog title={t('Split Cells')} okLabel={t('OK')} onCancel={() => setDlg(null)}
        fields={[{ key: 'cols', label: t('Number of columns'), value: '2', type: 'number', min: 1, max: 20 }, { key: 'rows', label: t('Number of rows'), value: '1', type: 'number', min: 1, max: 20 }]}
        valid={(v) => Number(v.cols) >= 1 && Number(v.rows) >= 1 && Number(v.cols) * Number(v.rows) > 1}
        onOk={(v) => { setDlg(null); const cell = splitTarget.current; if (!cell?.isConnected) return; textRef.current?.focus({ preventScroll: true }); const t = cell.closest('table'); const made = splitCell(t, cell, Math.min(20, Math.round(Number(v.cols))), Math.min(20, Math.round(Number(v.rows)))); const r = document.createRange(); r.selectNodeContents(made[0]); r.collapse(true); const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r); setTblVer((x) => x + 1); }} />}
      {dlg?.kind === 'colors' && <CustomColorsDialog theme={theme} onCancel={() => setDlg(null)} onOk={(c) => { setDlg(null); mutate((d) => { d.custom = { ...(d.custom || {}), ...c }; }); }}
        onReset={() => { setDlg(null); mutate((d) => { if (d.custom) { ['bg', 'title', 'text', 'accent', 'accent2'].forEach((k) => delete d.custom[k]); if (!Object.keys(d.custom).length) delete d.custom; } }); }} />}
      {dlg?.kind === 'fonts' && <CustomFontsDialog theme={theme} onCancel={() => setDlg(null)} onOk={(f) => { setDlg(null); mutate((d) => { d.custom = { ...(d.custom || {}), ...f }; }); }} />}
      {dlg?.kind === 'equation' && <EquationDialog onCancel={() => setDlg(null)} onOk={insertEquation} />}
      {dlg?.kind === 'replacefonts' && (
        <Shell title={t('Replace Font')} width={400} onCancel={() => setDlg(null)} okLabel={t('Replace')} onOk={() => { const { from, to } = dlg; setDlg(null); let n = 0; mutate((d) => { n = replaceFont(d, from, to); const th = themeOf(d); if (th.heading === from) { d.custom = { ...(d.custom || {}), heading: to }; n += 1; } if (th.body === from) { d.custom = { ...(d.custom || {}), body: to }; n += 1; } }); toast(n ? t('{n, plural, one {Replaced {from} with {to} in # place} other {Replaced {from} with {to} in # places}}', { n, from, to }) : t('{font} isn’t used on any slide', { font: from }), { type: n ? 'success' : 'info' }); }}>
          <label className="wd-dlg-field">{t('Replace')}<select value={dlg.from} onChange={(e) => setDlg({ ...dlg, from: e.target.value })}>{dlg.fonts.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
          <label className="wd-dlg-field">{t('With')}<select value={dlg.to} onChange={(e) => setDlg({ ...dlg, to: e.target.value })}>{FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        </Shell>
      )}
      {dlg?.kind === 'reuse' && (
        <Shell title={t('Reuse Slides')} width={620} onCancel={() => setDlg(null)} okLabel={t('Insert')} okDisabled={!dlg.pick.length} onOk={() => reuseSlides(dlg.other, dlg.pick)}>
          <p className="wd-dlg-note">{t('Choose the slides to insert after slide {n}. They keep their own formatting.', { n: cur + 1 })}</p>
          <div className="pp-reuse-grid">
            {dlg.other.slides.map((x, i) => (
              <label key={x.id} className={`pp-reuse ${dlg.pick.includes(x.id) ? 'on' : ''}`}>
                <input type="checkbox" checked={dlg.pick.includes(x.id)} onChange={(e) => setDlg({ ...dlg, pick: e.target.checked ? [...dlg.pick, x.id] : dlg.pick.filter((y) => y !== x.id) })} />
                <Thumb deck={dlg.other} slide={x} width={170} /><span>{i + 1}</span>
              </label>
            ))}
          </div>
        </Shell>
      )}
      {dlg?.kind === 'compare' && (
        <Shell title={t('Compare with {name}', { name: dlg.name })} width={640} onCancel={() => setDlg(null)}>
          {dlg.diffs.length === 0 ? <p className="wd-dlg-note">{t('The two presentations have the same slides and text.')}</p> : (
            <div className="pp-cmp-list">
              {dlg.diffs.map((x, i) => (
                <div key={i} className={`pp-cmp ${x.kind}`}>
                  <strong>{x.kind === 'added' ? t('Only in the other version') : x.kind === 'removed' ? t('Only in this presentation') : t('Changed')}: {x.title || t('(no title)')}</strong>
                  {x.before && <div className="pp-cmp-before">{x.before}</div>}
                  {x.after && <div className="pp-cmp-after">{x.after}</div>}
                  {x.kind === 'added' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => reuseSlides(dlg.other, [dlg.other.slides[x.other].id])}>{t('Insert this slide')}</button>}
                </div>
              ))}
            </div>
          )}
        </Shell>
      )}
      {dlg?.kind === 'language' && (
        <Shell title={t('Language')} width={420} onCancel={() => setDlg(null)} onOk={() => { const { noProof } = dlg; setDlg(null); if (one) patchSel((x) => ({ ...x, text: { ...(x.text || {}), noProof: noProof || undefined } })); }}>
          <p className="wd-dlg-note">{t('Spelling is checked in English. You can turn checking off for the selected text box.')}</p>
          <label className="wd-dlg-check"><input type="checkbox" disabled={!one} checked={!!dlg.noProof} onChange={(e) => setDlg({ ...dlg, noProof: e.target.checked })} /> {one ? t('Do not check spelling or grammar in the selected text box') : t('Do not check spelling or grammar (select a text box first)')}</label>
        </Shell>
      )}
      {dlg?.kind === 'hf' && <HeaderFooterDialog hf={slide.hf || deck.hf} today={today} onApply={setHf} onCancel={() => setDlg(null)} canApplyOne={!masterView} />}
      {dlg?.kind === 'link' && <LinkDialog link={dlg.link} slides={deckToSlides(deck).map((x, i) => ({ id: deck.slides[i].id, title: x.title }))} onOk={applyLink} onCancel={() => setDlg(null)}
        onRemove={() => { setDlg(null); updShapes(sel, (x) => { const n = { ...x }; delete n.link; return n; }); }} />}
      {dlg?.kind === 'smartart' && <SmartArtDialog onCancel={() => setDlg(null)} onOk={(layout, items) => { setDlg(null); const a2 = smartArt(layout, items); const k2 = Math.min(1, (SW * 0.75) / a2.w, (SH * 0.6) / a2.h); const w2 = Math.round(a2.w * k2); const h2 = Math.round(a2.h * k2); addShapes([{ id: uid('sh'), kind: 'smartart', layout, items, x: Math.round((SW - w2) / 2), y: Math.round((SH - h2) / 2), w: w2, h: h2, rot: 0, alt: `SmartArt: ${items.join(', ')}` }]); }} />}
      {dlg?.kind === 'chart' && <ChartDataDialog insert theme={theme} onCancel={() => setDlg(null)} onOk={(v) => { setDlg(null); const w2 = Math.round(SW * 0.6); const h2 = Math.round(SH * 0.6); addShapes([{ id: uid('sh'), kind: 'chart', ...v, x: Math.round((SW - w2) / 2), y: Math.round((SH - h2) / 2), w: w2, h: h2, rot: 0, alt: v.chart.title || 'Chart' }]); }} />}
      {dlg?.kind === 'chartdata' && one?.kind === 'chart' && <ChartDataDialog shape={one} theme={theme} onCancel={() => setDlg(null)} onOk={(v) => { setDlg(null); updShapes([one.id], (x) => ({ ...x, ...v })); }} />}
      {dlg?.kind === 'smarttext' && one?.kind === 'smartart' && <SmartArtTextDialog shape={one} onCancel={() => setDlg(null)} onOk={(v) => { setDlg(null); updShapes([one.id], (x) => ({ ...x, ...v })); }} />}
      {dlg?.kind === 'video' && <FieldsDialog title={t('Online Video')} okLabel={t('Insert')} onCancel={() => setDlg(null)} note={t('Paste the address of a YouTube or Vimeo video, or any video page. It plays during the slide show.')}
        fields={[{ key: 'url', label: t('Video address'), placeholder: 'https://www.youtube.com/watch?v=…' }, { key: 'title', label: t('Title (optional)'), placeholder: t('Product demo') }]}
        valid={(v) => !!onlineVideoSrc(v.url)} onOk={insertOnlineVideo} />}
      {dlg?.kind === 'alt' && (() => { const target = slide.shapes.find((x) => x.id === (dlg.id || one?.id)); return target ? (
        <FieldsDialog title={t('Alt Text')} okLabel={t('OK')} onCancel={() => setDlg(null)} note={t('How would you describe this to someone who can’t see it? (1–2 sentences recommended)')}
          fields={[{ key: 'alt', label: t('Description'), value: target.alt || '' }]} onOk={(v) => { setDlg(null); updShapes([target.id], (x) => ({ ...x, alt: v.alt.trim() })); if (pane === 'a11y') setTimeout(runA11y, 0); }} />
      ) : null; })()}
      {dlg?.kind === 'setup' && <SetUpShowDialog show={validShow(deck.show)} onCancel={() => setDlg(null)} onOk={(v) => { setDlg(null); mutate((d) => { d.show = validShow(v); }); }} />}
      {dlg?.kind === 'custom' && <CustomShowsDialog shows={deck.customShows || []} slides={deckToSlides(deck).map((x, i) => ({ id: deck.slides[i].id, title: x.title }))} onCancel={() => setDlg(null)}
        onSave={(list) => { setDlg(null); mutate((d) => { d.customShows = list; }); }} onShow={(id) => { setTimeout(() => startShow({ start: 0, custom: id }), 0); }} />}
      {dlg?.kind === 'section' && <FieldsDialog title={dlg.id ? t('Rename Section') : t('Add Section')} okLabel={dlg.id ? t('Rename') : t('Add')} onCancel={() => setDlg(null)}
        fields={[{ key: 'name', label: t('Section name'), value: dlg.name }]} valid={(v) => !!v.name.trim()} onOk={(v) => saveSection(dlg, v.name)} />}
      {dlg?.kind === 'confirm' && <ConfirmDialog title={dlg.title} message={dlg.message} okLabel={dlg.okLabel} cancelLabel={dlg.cancelLabel} danger={dlg.danger}
        onOk={() => { const f = dlg.onOk; setDlg(null); f?.(); }} onCancel={() => setDlg(null)} onSecondary={() => { const f = dlg.onCancel; setDlg(null); f?.(); }} />}
      {dlg?.kind === 'size' && (
        <ConfirmDialog title={t('Slide Size')} okLabel={t('Ensure Fit')} cancelLabel={t('Maximize')} onCancel={() => setDlg(null)}
          message={t('You are changing to {size}. Do you want to maximize the size of your content, or scale it down to make sure it fits on the new slides? Text is resized with it.', { size: t(SIZES[dlg.to].label) })}
          onOk={() => { setDlg(null); applySize(dlg.to, 'fit'); }} onSecondary={() => { setDlg(null); applySize(dlg.to, 'max'); }} />
      )}
    </div>
  );
}
