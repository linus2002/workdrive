import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  validView, validImmersive, levelOfTag, tagOfLevel, shiftLevel, outlineRows, headingTree, currentHeading, searchResults,
  rulerTicks, snapIn, zoomFor, clampZoom, readPages,
} from '../../src/editor/docView';
import { NavigationPane, HRuler, ZoomDialog } from '../../src/editor/viewUI';

describe('view settings', () => {
  it('keeps known views and drops junk; Split never persists', () => {
    expect(validView({ mode: 'outline', ruler: 1, nav: true, split: true })).toEqual({ mode: 'outline', ruler: true, grid: false, nav: true, split: false });
    expect(validView({ mode: 'bogus' }).mode).toBe('print');
    expect(validView(null)).toEqual({ mode: 'print', ruler: false, grid: false, nav: false, split: false });
  });
  it('validates Immersive Reader settings', () => {
    expect(validImmersive({ width: 'wide', color: 'sepia', lineFocus: 3, spacing: false })).toEqual({ width: 'wide', color: 'sepia', lineFocus: 3, spacing: false });
    expect(validImmersive({ width: 'x', color: 'x', lineFocus: 4 })).toEqual({ width: 'moderate', color: 'none', lineFocus: 0, spacing: true });
  });
});

describe('outline levels', () => {
  it('maps headings to levels and back', () => {
    expect(levelOfTag('H2')).toBe(2);
    expect(levelOfTag('p')).toBe(0);
    expect(levelOfTag('LI')).toBe(0);
    expect(tagOfLevel(3)).toBe('h3');
    expect(tagOfLevel(0)).toBe('p');
  });
  it('promotes and demotes as Word does', () => {
    expect(shiftLevel(2, -1)).toBe(1);
    expect(shiftLevel(1, -1)).toBe(1); // Heading 1 is the top
    expect(shiftLevel(0, -1, 3)).toBe(3); // body text takes the level of the heading above
    expect(shiftLevel(0, -1, 0)).toBe(1);
    expect(shiftLevel(2, 1)).toBe(3);
    expect(shiftLevel(6, 1)).toBe(0); // Heading 6 demoted is body text
    expect(shiftLevel(0, 1)).toBe(0);
    expect(shiftLevel(4, 'top')).toBe(1);
    expect(shiftLevel(4, 'body')).toBe(0);
  });
  it('indents body text under its heading and filters by Show Level', () => {
    const items = [1, 0, 2, 0, 3, 1, 0];
    const all = outlineRows(items);
    expect(all.map((r) => r.depth)).toEqual([0, 1, 1, 2, 2, 0, 1]);
    expect(all.map((r) => r.hasKids)).toEqual([true, false, true, false, false, true, false]);
    expect(all.every((r) => !r.hidden)).toBe(true);
    const lv2 = outlineRows(items, { showLevel: 2 });
    expect(lv2.map((r) => r.hidden)).toEqual([false, true, false, true, true, false, true]);
  });
  it('hides what is under a collapsed heading, up to the next heading of its level', () => {
    const items = [1, 0, 2, 0, 1, 0];
    const rows = outlineRows(items, { collapsed: new Set([0]) });
    expect(rows.map((r) => r.hidden)).toEqual([false, true, true, true, false, false]);
    const inner = outlineRows(items, { collapsed: new Set([2]) });
    expect(inner.map((r) => r.hidden)).toEqual([false, false, false, true, false, false]);
  });
});

describe('Navigation pane', () => {
  const hs = [{ level: 1, text: 'Intro' }, { level: 2, text: 'Why' }, { level: 3, text: 'Detail' }, { level: 1, text: 'Plan' }];
  it('builds a heading tree with collapse', () => {
    const t = headingTree(hs);
    expect(t.map((h) => [h.text, h.depth, h.hasKids])).toEqual([['Intro', 0, true], ['Why', 1, true], ['Detail', 2, false], ['Plan', 0, false]]);
    expect(headingTree(hs, new Set([0])).map((h) => h.text)).toEqual(['Intro', 'Plan']);
    expect(headingTree(hs, new Set([1])).map((h) => h.text)).toEqual(['Intro', 'Why', 'Plan']);
    // Depth counts from the highest level used, so a document that starts at Heading 2 isn't indented.
    expect(headingTree([{ level: 2, text: 'A' }, { level: 3, text: 'B' }]).map((h) => h.depth)).toEqual([0, 1]);
  });
  it('finds the heading the caret is under', () => {
    expect(currentHeading([0, 4, 9], 5)).toBe(1);
    expect(currentHeading([2, 4], 1)).toBe(-1);
  });
  it('searches with context, case and whole words', () => {
    const texts = ['The cat sat on the mat.', 'Concatenate CAT'];
    const r = searchResults(texts, 'cat');
    expect(r.map((x) => [x.block, x.start, x.match])).toEqual([[0, 4, 'cat'], [1, 3, 'cat'], [1, 12, 'CAT']]);
    expect(r[0].before).toBe('The ');
    expect(r[0].after).toBe(' sat on the mat.');
    expect(searchResults(texts, 'cat', { wholeWord: true }).map((x) => x.match)).toEqual(['cat', 'CAT']);
    expect(searchResults(texts, 'CAT', { matchCase: true })).toHaveLength(1);
    expect(searchResults(texts, '  ')).toEqual([]);
    expect(searchResults(['a.b a+b'], 'a+b')).toHaveLength(1); // regex characters are literal
    const long = searchResults(['x'.repeat(100) + 'needle' + 'y'.repeat(100)], 'needle', { context: 10 });
    expect(long[0].before.startsWith('…')).toBe(true);
    expect(long[0].after.endsWith('…')).toBe(true);
  });
});

describe('rulers and zoom', () => {
  it('numbers whole inches from the margin both ways', () => {
    const t = rulerTicks(8.5, 1);
    const nums = t.filter((x) => x.kind === 'num');
    expect(nums.map((x) => [x.at, x.label])).toEqual([[2, '1'], [3, '2'], [4, '3'], [5, '4'], [6, '5'], [7, '6'], [8, '7']]);
    expect(t.find((x) => x.at === 0.5)).toMatchObject({ kind: 'half' });
    expect(t.find((x) => x.at === 1.125)).toMatchObject({ kind: 'minor' });
    expect(rulerTicks(8.5, 1.5).find((x) => x.at === 0.5)).toMatchObject({ kind: 'num', label: '1' });
    expect(rulerTicks(8.5, 1, 40).some((x) => x.at === 1.125)).toBe(false); // coarser at small zoom
  });
  it('snaps drags to 1/16 inch within limits', () => {
    expect(snapIn(1.03, 0, 2)).toBe(1.0);
    expect(snapIn(1.04, 0, 2)).toBe(1.0625);
    expect(snapIn(-1, 0, 2)).toBe(0);
    expect(snapIn(9, 0, 2)).toBe(2);
  });
  it('computes Zoom dialog presets', () => {
    const page = { w: 816, h: 1056, textW: 624 };
    expect(zoomFor('pageWidth', { w: 1000, h: 600 }, page)).toBe(1.22);
    expect(zoomFor('textWidth', { w: 1000, h: 600 }, page)).toBe(1.6);
    expect(zoomFor('wholePage', { w: 1000, h: 600 }, page)).toBe(0.56);
    expect(zoomFor('75', { w: 1, h: 1 }, page)).toBe(0.75);
    expect(clampZoom(9)).toBe(5);
    expect(clampZoom(0.01)).toBe(0.1);
  });
  it('counts Read Mode screens', () => {
    expect(readPages(2112, 704)).toBe(3);
    expect(readPages(10, 704)).toBe(1);
  });
});

describe('View tab UI (server render)', () => {
  it('renders the Navigation pane headings', () => {
    const html = renderToStaticMarkup(<NavigationPane headings={[{ level: 1, text: 'Intro' }, { level: 2, text: 'Why' }]} current={1} onGoHeading={() => {}}
      pages={[{ n: 1, lines: [] }]} curPage={1} onGoPage={() => {}} search={() => []} onGoResult={() => {}} version="" onClose={() => {}} />);
    expect(html).toContain('Intro');
    expect(html).toContain('aria-label="Search document"');
    expect(html).toMatch(/aria-selected="true"[^>]*class="wd-nav-h on/);
  });
  it('renders the ruler with margins and indent markers', () => {
    const html = renderToStaticMarkup(<HRuler pageW={8.5} mar={[1, 1, 1, 1]} zoom={1} indents={{ left: 0, right: 0, first: 0.5 }} onMargin={() => {}} onIndent={() => {}} onSetup={() => {}} />);
    expect(html).toContain('width:816px');
    expect(html).toContain('wd-ind first" style="left:144px"'); // 1in margin + 0.5in first-line indent
  });
  it('renders the Zoom dialog', () => {
    const html = renderToStaticMarkup(<ZoomDialog zoom={1.25} onOk={() => {}} onCancel={() => {}} />);
    expect(html).toContain('Page width');
    expect(html).toContain('value="125"');
  });
});
