// More PowerPoint features: Designer layout ideas, Compare, Replace Fonts, text direction and columns, action buttons.
// Pure logic (no DOM).

/** Action Buttons (Insert → Shapes → Action Buttons): what each does in the slide show. */
export const ACTIONS = { prev: ['Back or Previous', '◀'], next: ['Forward or Next', '▶'], first: ['Beginning', '⏮'], last: ['End', '⏭'], home: ['Home', '⌂'], end: ['End Show', '■'] };
/** The slide index an action goes to (or 'end' to stop the show). */
export function actionTarget(action, pos, count) {
  if (action === 'next') return Math.min(count, pos + 1);
  if (action === 'prev') return Math.max(0, pos - 1);
  if (action === 'first' || action === 'home') return 0;
  if (action === 'last') return count - 1;
  if (action === 'end') return 'end';
  return null;
}

/** Text Direction (Home → Paragraph): CSS for the text box. */
export const TEXT_DIRS = { horz: 'Horizontal', rot90: 'Rotate all text 90°', rot270: 'Rotate all text 270°', stacked: 'Stacked' };
export function textDirCss(dir) {
  if (dir === 'rot90') return { writingMode: 'vertical-rl' };
  if (dir === 'rot270') return { writingMode: 'vertical-rl', transform: 'rotate(180deg)' };
  if (dir === 'stacked') return { writingMode: 'vertical-rl', textOrientation: 'upright' };
  return {};
}
export const columnsCss = (n) => (n > 1 ? { display: 'block', columnCount: n, columnGap: '0.3in' } : {});

/* ---------------- Replace Fonts ---------------- */

const FONT_RE = /font-family:\s*([^;"]+)/gi;
const first = (ff) => String(ff || '').split(',')[0].replace(/['"]/g, '').trim();
/** Every font the presentation uses (shape fonts and fonts inside text). */
export function fontsUsed(deck, theme) {
  const set = new Set([theme.heading, theme.body]);
  const scan = (s) => {
    if (s.text?.font) set.add(s.text.font);
    for (const m of String(s.html || '').matchAll(FONT_RE)) set.add(first(m[1]));
  };
  deck.slides.forEach((sl) => sl.shapes.forEach(scan));
  (deck.master?.shapes || []).forEach(scan);
  return [...set].filter(Boolean).sort();
}
/** Replace font `from` with `to` everywhere; returns how many shapes changed. */
export function replaceFont(deck, from, to) {
  let n = 0;
  const fix = (s) => {
    let changed = false;
    if (s.text?.font === from) { s.text = { ...s.text, font: to }; changed = true; }
    if (s.html && s.html.includes(from)) {
      const html = s.html.replace(FONT_RE, (m, ff) => (first(ff) === from ? `font-family: '${to}'` : m));
      if (html !== s.html) { s.html = html; changed = true; }
    }
    if (changed) n += 1;
  };
  deck.slides.forEach((sl) => sl.shapes.forEach(fix));
  (deck.master?.shapes || []).forEach(fix);
  return n;
}

/* ---------------- Compare ---------------- */

/** Review → Compare: slides added, removed and changed between two decks (by slide title and text). */
export function compareDecks(mine, theirs) {
  const key = (s) => s.title.trim().toLowerCase() || s.body.slice(0, 40).toLowerCase();
  const used = new Set();
  const out = [];
  mine.forEach((a, i) => {
    const j = theirs.findIndex((b, k) => !used.has(k) && key(b) === key(a));
    if (j < 0) { out.push({ kind: 'removed', slide: i, title: a.title, before: a.body, after: '' }); return; }
    used.add(j);
    const b = theirs[j];
    if (a.title !== b.title || a.body !== b.body) out.push({ kind: 'changed', slide: i, other: j, title: a.title || b.title, before: a.body, after: b.body });
  });
  theirs.forEach((b, j) => { if (!used.has(j)) out.push({ kind: 'added', other: j, title: b.title, before: '', after: b.body }); });
  return out;
}

/* ---------------- Designer ---------------- */

/**
 * Designer: a few layouts for the slide's title, text and first picture. Each idea is the slide's shapes with new
 * positions (and maybe a colour band), so applying it keeps the content.
 */
export function designIdeas(slide, size, theme) {
  const title = slide.shapes.find((s) => s.ph === 'title') || null;
  const pic = slide.shapes.find((s) => s.kind === 'image') || null;
  const body = slide.shapes.find((s) => s !== title && (s.ph === 'body' || s.ph === 'subtitle' || (s.kind === 'text' && s !== title))) || null;
  if (!title && !pic) return [];
  const { w: W, h: H } = size;
  const m = Math.round(W * 0.06);
  const place = (s, box, extra = {}) => (s ? { ...s, ...box, ...extra, text: { ...(s.text || {}), ...(extra.text || {}) } } : null);
  const rest = (keep) => slide.shapes.filter((s) => !keep.includes(s));
  const band = (id, box, fill) => ({ id, kind: 'shape', geom: 'rect', ...box, rot: 0, fill, line: 'none', html: '' });
  const ideas = [];
  if (pic) {
    const r = pic.w / Math.max(1, pic.h);
    // 1. picture filling the right half
    ideas.push({ name: 'Picture right', shapes: [...rest([title, body, pic]), place(pic, { x: Math.round(W / 2), y: 0, w: Math.round(W / 2), h: H, crop: undefined }), place(title, { x: m, y: Math.round(H * 0.12), w: Math.round(W / 2 - m * 1.5), h: Math.round(H * 0.22) }), place(body, { x: m, y: Math.round(H * 0.38), w: Math.round(W / 2 - m * 1.5), h: Math.round(H * 0.5) })].filter(Boolean) });
    // 2. full-bleed picture with a dark band for the title
    ideas.push({ name: 'Full picture', shapes: [place(pic, { x: 0, y: 0, w: W, h: H }), band('dz-band', { x: 0, y: Math.round(H * 0.62), w: W, h: Math.round(H * 0.38) }, '#000000'), ...rest([title, body, pic]), place(title, { x: m, y: Math.round(H * 0.66), w: W - 2 * m, h: Math.round(H * 0.16) }, { text: { color: '#FFFFFF' } }), place(body, { x: m, y: Math.round(H * 0.82), w: W - 2 * m, h: Math.round(H * 0.14) }, { text: { color: '#FFFFFF' } })].filter(Boolean).map((s) => (s.id === 'dz-band' ? { ...s, alpha: 0.55 } : s)) });
    // 3. picture on the left, framed
    const ph = Math.round(H * 0.7); const pw = Math.min(Math.round(ph * r), Math.round(W * 0.45));
    ideas.push({ name: 'Picture left', shapes: [...rest([title, body, pic]), place(pic, { x: m, y: Math.round((H - ph) / 2), w: pw, h: ph }, { line: { color: '#FFFFFF', w: 8 }, fx: { shadow: 'outer' } }), place(title, { x: m * 2 + pw, y: Math.round(H * 0.15), w: W - pw - m * 3, h: Math.round(H * 0.2) }), place(body, { x: m * 2 + pw, y: Math.round(H * 0.38), w: W - pw - m * 3, h: Math.round(H * 0.5) })].filter(Boolean) });
  }
  // 4. accent band behind the title
  ideas.push({ name: 'Title band', shapes: [band('dz-accent', { x: 0, y: 0, w: W, h: Math.round(H * 0.26) }, theme.accent), ...rest([title, body]), place(title, { x: m, y: Math.round(H * 0.04), w: W - 2 * m, h: Math.round(H * 0.18) }, { text: { color: '#FFFFFF' } }), place(body, { x: m, y: Math.round(H * 0.32), w: W - 2 * m, h: Math.round(H * 0.6) })].filter(Boolean) });
  // 5. side bar
  ideas.push({ name: 'Side bar', shapes: [band('dz-side', { x: 0, y: 0, w: Math.round(W * 0.32), h: H }, theme.accent), ...rest([title, body]), place(title, { x: m * 0.6, y: Math.round(H * 0.3), w: Math.round(W * 0.32 - m * 1.2), h: Math.round(H * 0.4) }, { text: { color: '#FFFFFF', valign: 'middle' } }), place(body, { x: Math.round(W * 0.36), y: Math.round(H * 0.12), w: Math.round(W * 0.6), h: Math.round(H * 0.76) })].filter(Boolean) });
  return ideas;
}
