// Spreadsheet editor fixes, batch 2: Find & Replace on what the formula bar shows (E5), Remove Duplicates taking
// rows out (E6), the clipboard carrying cells with their formulas (E7), fast change tracking on big sheets (E8),
// Freeze Panes leaving room to scroll (E10) and the Show Changes log sent entry by entry (E12).
import { describe, it, expect } from 'vitest';
import { Engine, shiftFormula } from '../../src/sheet/formula';
import { normalizeBook, newSheet, setRaw, pasteBlock, copyBlock, patchFmt } from '../../src/sheet/workbook';
import { shiftAxis, permuteRows } from '../../src/sheet/structure';
import { editText, parseInput } from '../../src/sheet/format';
import { recordChanges } from '../../src/sheet/review';
import { diffBook, applyOps, invertOps, ensureSheetIds, copyBook, trackBook, ownBook } from '../../src/sheet/collab';
import { setCellRaw, textMatches, replaceText, removeDuplicateRows, clipText, clipAttr, readClip, clampFreeze, CLIP_MAX_CELLS } from '../../src/sheet/editorOps';

const book = (sheets) => ensureSheetIds(normalizeBook({ sheets: sheets.map(([name, data]) => newSheet(name, data)) }));
const plain = (b) => JSON.parse(JSON.stringify({ ...b, active: 0 }));

/** A change made the way the editor's mutate makes it: tracked, then diffed and inverted. */
function change(b, fn) {
  const t = trackBook(b);
  try { fn(b.sheets[0], b); } finally { t.finish(); }
  const before = t.finish();
  ensureSheetIds(b);
  const ops = diffBook(before, b);
  return { before, ops, inv: invertOps(before, b, ops) };
}

describe('Find & Replace works on the formula bar text (E5)', () => {
  const find = (text, repl, more = {}) => ({ text, repl, matchCase: false, whole: false, ...more });
  it('a date: replacing 5 with 6 in 1/5/2024 gives 1/6/2024, not a new serial number', () => {
    const f = { nf: 'shortDate' };
    const raw = parseInput('1/5/2024', f).raw;
    expect(editText(raw, f)).toBe('1/5/2024');
    const next = replaceText(editText(raw, f), find('5', '6'));
    expect(next).toBe('1/6/2024');
    expect(Number(parseInput(next, f).raw)).toBe(Number(raw) + 1);
  });
  it('2024 → 2025 changes the year (it used to change nothing yet count a replacement)', () => {
    const f = { nf: 'shortDate' };
    const raw = parseInput('1/5/2024', f).raw;
    const next = replaceText(editText(raw, f), find('2024', '2025'));
    expect(next).toBe('1/5/2025');
    expect(parseInput(next, f).raw).not.toBe(raw);
  });
  it('nothing to replace is null (so it is not counted)', () => {
    expect(replaceText('abc', find('x', 'y'))).toBeNull();
    expect(replaceText('abc', find('b', 'b'))).toBeNull();
    expect(replaceText('Abc', find('a', 'z', { matchCase: true }))).toBeNull();
  });
  it('match case, whole cell and formulas', () => {
    expect(replaceText('Apple apple', find('apple', 'pear'))).toBe('pear pear');
    expect(replaceText('Apple apple', find('apple', 'pear', { matchCase: true }))).toBe('Apple pear');
    expect(replaceText('apple pie', find('apple', 'x', { whole: true }))).toBeNull();
    expect(replaceText('APPLE', find('apple', 'x', { whole: true }))).toBe('x');
    expect(replaceText('=SUM(A1:A5)', find('A5', 'A9'))).toBe('=SUM(A1:A9)');
    expect(replaceText('a.b', find('.', '$&'))).toBe('a$&b'); // special characters are literal
    expect(textMatches('1/5/2024', find('2024'))).toBe(true);
  });
});

describe('Remove Duplicates takes the duplicate rows out (E6)', () => {
  const rows = () => [['Item', 'Qty', 'Price', 'Total'], ['A', '1', '10', '=B2*C2'], ['A', '1', '10', '=B3*C3'], ['B', '2', '5', '=B4*C4']];
  const keyOf = (b, g) => (r) => { const e = new Engine(b); return Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => String(e.value(0, r, g.c1 + i))).join('\u0001'); };
  it('the row moved up keeps its own references (=B3*C3, total 10)', () => {
    const b = book([['S', rows()]]);
    const sh = b.sheets[0];
    sh.notes['3,0'] = 'B note'; sh.links['3,1'] = 'https://example.com'; sh.comments = { '3,2': { id: 'c', thread: [] } };
    sh.fmt['3,3'] = { b: true }; sh.fmt['2,3'] = { i: true };
    const g = { r1: 0, c1: 0, r2: 3, c2: 3 };
    const keys = keyOf(b, g);
    const k = []; for (let r = 1; r <= 3; r++) k[r] = keys(r);
    const res = removeDuplicateRows(sh, g, 1, (r) => k[r]);
    expect(res).toEqual({ removed: 1, kept: 2 });
    expect(sh.data[2]).toEqual(['B', '2', '5', '=B3*C3']);
    expect(sh.data[3] || []).toEqual([]);
    expect(new Engine(b).value(0, 2, 3)).toBe(10);
    expect(sh.notes).toEqual({ '2,0': 'B note' });
    expect(sh.links).toEqual({ '2,1': 'https://example.com' });
    expect(Object.keys(sh.comments)).toEqual(['2,2']);
    expect(sh.fmt).toEqual({ '2,3': { b: true } });
  });
  it('cells outside the columns stay where they are', () => {
    const b = book([['S', [['x', '1', 'keep1'], ['x', '2', 'keep2'], ['y', '3', 'keep3']]]]);
    const sh = b.sheets[0];
    removeDuplicateRows(sh, { r1: 0, c1: 0, r2: 2, c2: 0 }, 0, (r) => sh.data[r][0]);
    expect(sh.data.map((r) => r.join('|'))).toEqual(['x|1|keep1', 'y|2|keep2', '|3|keep3']);
  });
  it('co-editing: sent as a reordering plus the cells emptied, replayed the same elsewhere', () => {
    const b = book([['S', rows()]]);
    const other = copyBook(b);
    const sh = b.sheets[0];
    const macros = [];
    const t = trackBook(b);
    removeDuplicateRows(sh, { r1: 0, c1: 0, r2: 3, c2: 3 }, 1, (r) => sh.data[r].slice(0, 3).join('|'), (s2, r1, c1, c2, order) => { macros.push({ t: 'perm', s: s2.id, r1, c1, c2, order }); permuteRows(s2, r1, c1, c2, order); });
    const before = t.finish();
    const ops = [...macros, ...diffBook(applyOps(copyBook(before), macros), b)];
    applyOps(other, ops);
    expect(other.sheets[0].data).toEqual(b.sheets[0].data);
    const back = applyOps(copyBook(b), invertOps(before, b, ops));
    expect(back.sheets[0].data).toEqual(rows());
  });
});

describe('the clipboard carries the cells (E7)', () => {
  it('General numbers go as stored, formatted ones as shown', () => {
    expect(clipText(1234.567, {}, '1234.57')).toBe('1234.567');
    expect(clipText(100000000001, { nf: 'general' }, '1E+11')).toBe('100000000001');
    expect(clipText(0.1 + 0.2, {}, '0.3')).toBe('0.3');
    expect(clipText(1234.567, { nf: 'currency', dp: 2 }, '$1,234.57')).toBe('$1,234.57');
    expect(clipText(45296, { nf: 'shortDate' }, '1/5/2024')).toBe('1/5/2024');
    expect(clipText('text', {}, 'text')).toBe('text');
  });
  it('formulas, values and formatting survive the HTML; a paste shifts relative references', () => {
    const src = book([['S', [['1', '2', '=A1+B1'], ['1234.567', '"x"<&>\'', '=SUM($A$1:A2)']]]]);
    src.sheets[0].fmt['0,2'] = { b: true, nf: 'currency' };
    const block = copyBlock(src.sheets[0], { r1: 0, c1: 0, r2: 1, c2: 2 });
    const html = `<html><body><!--StartFragment--><table${clipAttr(block, { r: 0, c: 0 })}><tr><td>1</td></tr></table><!--EndFragment--></body></html>`;
    const p = readClip(html);
    expect(p.cells.map((r) => r.map((x) => x.raw))).toEqual([['1', '2', '=A1+B1'], ['1234.567', '"x"<&>\'', '=SUM($A$1:A2)']]);
    expect(p.cells[0][2].fmt).toEqual({ b: true, nf: 'currency' });
    const dst = book([['T', []]]);
    pasteBlock(dst.sheets[0], 4, 1, p.cells, { from: p.from, fromRows: p.fromRows });
    expect(dst.sheets[0].data[4][3]).toBe('=B5+C5');
    expect(dst.sheets[0].data[5][3]).toBe('=SUM($A$1:B6)');
    expect(dst.sheets[0].data[5][1]).toBe('1234.567');
    expect(dst.sheets[0].fmt['4,3']).toEqual({ b: true, nf: 'currency' });
  });
  it('rows left out of a copy: each row shifts from where it came from', () => {
    const block = [[{ raw: '=A1', fmt: null }], [{ raw: '=A5', fmt: null }]];
    const p = readClip(`<table${clipAttr(block, { r: 0, c: 1 }, [0, 4])}>`);
    expect(p.fromRows).toEqual([0, 4]);
    const dst = book([['T', []]]);
    pasteBlock(dst.sheets[0], 10, 1, p.cells, { from: p.from, fromRows: p.fromRows });
    expect(dst.sheets[0].data[10][1]).toBe(shiftFormula('=A1', 10, 0));
    expect(dst.sheets[0].data[11][1]).toBe(shiftFormula('=A5', 7, 0));
  });
  it('HTML from elsewhere (Excel, Sheets, broken data) is not ours', () => {
    expect(readClip('<table><tr><td>1</td></tr></table>')).toBeNull();
    expect(readClip('<table data-wd-cells="{nope">')).toBeNull();
    expect(readClip('<table data-wd-cells="{&quot;v&quot;:1,&quot;cells&quot;:[[{&quot;raw&quot;:5}]]}">')).toBeNull();
    expect(readClip('')).toBeNull();
  });
  it('a block too big to carry goes as text only', () => {
    const big = Array.from({ length: CLIP_MAX_CELLS + 1 }, () => [{ raw: '1', fmt: null }]);
    expect(clipAttr(big, { r: 0, c: 0 })).toBe('');
  });
});

describe('change tracking on big sheets (E8)', () => {
  const big = (n = 200000) => {
    const data = []; const fmt = {};
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < 10; c++) row.push(c === 9 ? `=A${r + 1}*2` : String(r * c)); data.push(row); fmt[`${r},3`] = { nf: 'number', dp: 2 }; }
    const b = { sheets: [{ name: 'S', data, fmt }] };
    return ensureSheetIds(b);
  };
  it('a one-cell edit on 200,000 rows with a formatted column is fast and sends one operation', { retry: 2 }, () => {
    const b = big();
    change(b, (s) => setRaw(s, 1, 1, 'warm-up'));
    const times = [];
    let last;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      last = change(b, (s) => setRaw(s, 5, 2, `x${i}`));
      times.push(performance.now() - t);
    }
    expect(last.ops).toEqual([{ t: 'cell', s: b.sheets[0].id, r: 5, c: 2, v: 'x2' }]);
    expect(last.inv).toEqual([{ t: 'cell', s: b.sheets[0].id, r: 5, c: 2, v: 'x1' }]);
    // ~15–30 ms alone (it was ~850 ms); generous for a busy test machine.
    expect(Math.min(...times)).toBeLessThan(250);
    const t = performance.now();
    const fm = change(b, (s) => { s.fmt['5,2'] = { b: true }; });
    expect(performance.now() - t).toBeLessThan(250);
    expect(fm.ops).toEqual([{ t: 'map', s: b.sheets[0].id, f: 'fmt', k: '5,2', v: { b: true } }]);
    expect(fm.inv).toEqual([{ t: 'map', s: b.sheets[0].id, f: 'fmt', k: '5,2', v: null }]);
  });
  it('clearing a cell on 200,000 rows is fast too, and tidies the row and the empty rows at the end', { retry: 2 }, () => {
    const b = big();
    const n = b.sheets[0].data.length;
    change(b, (s) => setCellRaw(s, 3, 9, ''));
    expect(b.sheets[0].data[3]).toHaveLength(9);
    const times = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      const { ops } = change(b, (s) => setCellRaw(s, 10 + i, 4, ''));
      times.push(performance.now() - t);
      expect(ops).toEqual([{ t: 'cell', s: b.sheets[0].id, r: 10 + i, c: 4, v: '' }]);
    }
    expect(Math.min(...times)).toBeLessThan(250);
    change(b, (s) => { for (let c = 0; c < 10; c++) setCellRaw(s, n - 1, c, ''); });
    expect(b.sheets[0].data).toHaveLength(n - 1);
  });
  it('the live workbook gets its own rows and maps back (no watchers left behind)', () => {
    const b = big(10);
    const data = b.sheets[0].data; const fmt = b.sheets[0].fmt;
    change(b, (s) => { setRaw(s, 2, 2, 'q'); s.fmt['1,1'] = { i: true }; });
    expect(b.sheets[0].data).toBe(data);
    expect(b.sheets[0].fmt).toBe(fmt);
  });

  // Every kind of change gives the same operations and undo as comparing full copies did.
  const edits = {
    'type in cells': (s) => { setRaw(s, 0, 0, 'a'); setRaw(s, 3, 7, '=A1'); setRaw(s, 12, 1, 'new row'); },
    'clear cells (rows trimmed)': (s) => { for (let c = 0; c < 10; c++) setRaw(s, 9, c, ''); setRaw(s, 2, 5, ''); },
    'format in place and delete': (s) => { s.fmt['0,0'] = { b: true }; delete s.fmt['1,3']; patchFmt(s, { r1: 2, c1: 0, r2: 3, c2: 1 }, { i: true }); },
    'replace a map whole': (s) => { s.notes = { '1,1': 'n' }; s.fmt = { ...s.fmt, '4,4': { u: true } }; },
    'set and unset the same entry': (s) => { s.fmt['7,7'] = { b: true }; delete s.fmt['7,7']; },
    'rows replaced and spliced': (s) => { s.data[1] = ['x']; s.data.splice(3, 2); s.data.push(['tail']); },
    'whole sheet rewritten': (s) => { s.data = s.data.map((r) => r.map((v) => `${v}!`)); },
    'read everything, change one': (s) => { let n = 0; for (const row of s.data) n += row.length; setRaw(s, 4, 4, String(n)); },
    'other fields': (s, b) => { s.freeze = { r: 1, c: 0 }; s.merges.push({ r1: 0, c1: 0, r2: 1, c2: 1 }); b.calc = 'manual'; },
    'add a sheet': (s, b) => { b.sheets.push({ ...newSheet('New', [['1']]) }); },
  };
  for (const [label, fn] of Object.entries(edits)) {
    it(`${label}: same as with full copies`, () => {
      const a = big(10);
      const b = copyBook(a);
      const original = plain(a);
      const { ops, inv } = change(a, fn);
      // The old way: a full copy first.
      const before = copyBook(b);
      fn(b.sheets[0], b);
      ensureSheetIds(b);
      b.sheets.forEach((s, i) => { if (!a.sheets[i]) return; s.id = a.sheets[i].id; });
      const opsOld = diffBook(before, b);
      // (Entries of a map may come in another order: they are separate cells.)
      const norm = (list) => list.filter((o) => o.t !== 'addSheet').map((o) => JSON.stringify(o)).sort();
      expect(norm(ops)).toEqual(norm(opsOld));
      // Replayed on another copy, it gives the same workbook; its undo gives the original back.
      const elsewhere = applyOps(JSON.parse(JSON.stringify(original)), ops);
      expect(plain(elsewhere).sheets.map((s) => s.data)).toEqual(plain(a).sheets.map((s) => s.data));
      const back = applyOps(copyBook(a), inv);
      expect(plain(back).sheets.map((s) => ({ data: s.data, fmt: s.fmt, notes: s.notes, freeze: s.freeze, merges: s.merges }))).toEqual(original.sheets.map((s) => ({ data: s.data, fmt: s.fmt, notes: s.notes, freeze: s.freeze, merges: s.merges })));
    });
  }
  it('a failed change goes back to the workbook as it was', () => {
    const b = big(10);
    const original = plain(b);
    const t = trackBook(b);
    setRaw(b.sheets[0], 0, 0, 'half'); b.sheets[0].fmt['0,0'] = { b: true }; delete b.sheets[0].fmt['1,3']; b.sheets[0].data.splice(2, 3);
    const back = ownBook(t.finish());
    expect(plain(back)).toEqual(original);
    back.sheets[0].fmt['9,9'] = { b: true }; // its own maps: can be changed
    expect(back.sheets[0].fmt['9,9']).toEqual({ b: true });
  });
  it('protection checks and structural changes still see the change', () => {
    const b = big(10);
    const before = (() => { const t = trackBook(b); shiftAxis(b, 0, 'row', 2, -1); return t.finish(); })();
    const ops = [{ t: 'shift', s: b.sheets[0].id, name: 'S', axis: 'row', at: 2, count: -1 }];
    const back = applyOps(copyBook(b), invertOps(before, b, ops));
    expect(back.sheets[0].data).toEqual(before.sheets[0].data);
  });
});

describe('Freeze Panes leaves room to scroll (E10)', () => {
  const tops = (n, h) => Float64Array.from({ length: n + 1 }, (_, i) => i * h);
  it('at a cell far down / right it stops short of the window', () => {
    const rowTop = tops(1000, 20); const colLeft = tops(100, 64);
    expect(clampFreeze(5, 2, rowTop, colLeft, 600, 1000, 40, 64)).toEqual({ r: 5, c: 2 });
    expect(clampFreeze(400, 50, rowTop, colLeft, 600, 1000, 40, 64)).toEqual({ r: 28, c: 14 });
    expect(clampFreeze(0, 0, rowTop, colLeft, 600, 1000, 40, 64)).toEqual({ r: 0, c: 0 });
  });
});

describe('Show Changes log goes entry by entry (E12)', () => {
  it('two people editing keep both their entries; undo takes out only one\'s own', () => {
    const base = book([['S', [['1', '2']]]]);
    const server = copyBook(base);
    const ann = copyBook(base); const bo = copyBook(base);
    const edit = (b, who, r, c, v) => {
      const t = trackBook(b);
      const old = b.sheets[0].data[r]?.[c] ?? '';
      setRaw(b.sheets[0], r, c, v);
      const before = t.finish();
      const ops = diffBook(before, b);
      const had = b.changes;
      recordChanges(b, [{ sheet: 'S', cells: [{ r, c, old, new: v }] }], who);
      const add = b.changes.filter((x) => !(had || []).some((y) => y.id === x.id));
      ops.push({ t: 'log', f: 'changes', add });
      return { ops, inv: invertOps(before, b, ops) };
    };
    const a1 = edit(ann, 'Ann', 0, 0, 'A');
    const b1 = edit(bo, 'Bo', 0, 1, 'B');
    expect(a1.ops.some((o) => o.t === 'bf')).toBe(false);
    applyOps(server, a1.ops); applyOps(server, b1.ops);
    applyOps(ann, b1.ops); applyOps(bo, a1.ops);
    expect(server.changes.map((x) => x.author).sort()).toEqual(['Ann', 'Bo']);
    expect(ann.changes.map((x) => x.id).sort()).toEqual(server.changes.map((x) => x.id).sort());
    // Ann undoes: her entry goes, Bo's stays.
    applyOps(server, a1.inv); applyOps(ann, a1.inv); applyOps(bo, a1.inv);
    for (const b of [server, ann, bo]) expect(b.changes.map((x) => x.author)).toEqual(['Bo']);
    expect(server.sheets[0].data[0]).toEqual(['1', 'B']);
  });
  it('the log keeps the latest 300 and never takes the same entry twice', () => {
    const b = { sheets: [] };
    const entries = Array.from({ length: 320 }, (_, i) => ({ id: `e${i}`, at: i }));
    applyOps(b, [{ t: 'log', f: 'changes', add: entries.slice(0, 200) }, { t: 'log', f: 'changes', add: entries.slice(150) }]);
    expect(b.changes).toHaveLength(300);
    expect(b.changes[0].id).toBe('e20');
    expect(new Set(b.changes.map((x) => x.id)).size).toBe(300);
    applyOps(b, [{ t: 'log', f: 'other', add: [{ id: 'x' }] }]);
    expect(b.other).toBeUndefined();
  });
  it('the log is never sent whole', () => {
    const a = book([['S', [['1']]]]); const b = copyBook(a);
    b.changes = [{ id: 'x', at: 1 }];
    expect(diffBook(a, b)).toEqual([]);
  });
});
