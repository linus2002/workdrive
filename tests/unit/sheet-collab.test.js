// Workbook co-editing operations: diff/apply round trips, undo, and edits that follow their cell when someone
// else inserts or deletes rows / columns at the same time.
import { describe, it, expect } from 'vitest';
import { diffBook, applyOps, invertOps, transformOps, ensureSheetIds } from '../../src/sheet/collab';
import { normalizeBook, newSheet } from '../../src/sheet/workbook';

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const int = (n) => Math.floor(rnd() * n);
const clone = (v) => JSON.parse(JSON.stringify(v));
// Trailing empty cells and rows mean nothing (the editor trims them too).
const strip = (b) => {
  const c = clone(b); delete c.active;
  for (const sh of c.sheets) { for (const row of sh.data) while (row.length && row[row.length - 1] === '') row.pop(); while (sh.data.length && !sh.data[sh.data.length - 1].length) sh.data.pop(); }
  return c;
};

function randomBook() {
  const book = normalizeBook({ sheets: [newSheet('Data'), newSheet('Sums')] });
  ensureSheetIds(book);
  for (const s of book.sheets) for (let r = 0; r < 8; r++) for (let c = 0; c < 5; c++) if (rnd() < 0.6) {
    while (s.data.length <= r) s.data.push([]);
    while (s.data[r].length <= c) s.data[r].push('');
    s.data[r][c] = rnd() < 0.2 ? `=A${1 + int(8)}+1` : `v${int(100)}`;
  }
  book.sheets[0].fmt['1,1'] = { b: true };
  book.sheets[0].rowH[2] = 30;
  book.sheets[0].merges = [{ r1: 4, c1: 0, r2: 5, c2: 1 }];
  return book;
}

function randomEdit(book) {
  const s = book.sheets[int(book.sheets.length)];
  const k = int(7);
  if (k === 0) { while (s.data.length <= 9) s.data.push([]); s.data[int(10)][int(6)] = `x${int(50)}`; }
  else if (k === 1) s.fmt[`${int(10)},${int(6)}`] = { i: true, fill: '#ff0' };
  else if (k === 2) delete s.fmt['1,1'];
  else if (k === 3) s.colW[int(6)] = 40 + int(80);
  else if (k === 4) s.freeze = { r: int(3), c: int(2) };
  else if (k === 5) book.names = { Total: { ref: 'Data!$A$1:$A$5' } };
  else s.notes[`${int(5)},${int(5)}`] = { text: 'note', author: 'Ann' };
  // keep data rectangular-ish (the editor trims empty tails the same way)
  for (const row of s.data) for (let c = 0; c < row.length; c++) if (row[c] == null) row[c] = '';
}

describe('workbook co-editing operations', () => {
  it('diff then apply turns one workbook into the other', () => {
    for (let n = 0; n < 200; n++) {
      const a = randomBook();
      const b = clone(a);
      for (let k = 0; k < 1 + int(5); k++) randomEdit(b);
      if (rnd() < 0.3) b.sheets.push({ ...newSheet('New'), id: `new${n}` });
      if (rnd() < 0.3) b.sheets.reverse();
      const got = applyOps(clone(a), diffBook(a, b));
      expect(strip(got)).toEqual(strip(b));
    }
  });

  it('undo restores the workbook exactly, including deleted rows and sheets', () => {
    for (let n = 0; n < 150; n++) {
      const before = randomBook();
      const sid = before.sheets[0].id;
      const macros = [];
      const k = int(5);
      if (k === 4) macros.push({ t: 'perm', s: sid, r1: 1, c1: 0, c2: 3, order: [3, 1, 4, 2] });
      else if (k === 0) macros.push({ t: 'shift', s: sid, axis: 'row', at: 1 + int(5), count: -(1 + int(2)) });
      else if (k === 1) macros.push({ t: 'shift', s: sid, axis: 'col', at: int(4), count: 1 + int(2) });
      else if (k === 2) macros.push({ t: 'rename', s: sid, name: `Renamed${n}` });
      else macros.push({ t: 'delSheet', s: before.sheets[1].id });
      const mid = applyOps(clone(before), macros);
      const after = clone(mid);
      randomEdit(after);
      const ops = [...macros, ...diffBook(mid, after)];
      expect(strip(applyOps(clone(before), ops))).toEqual(strip(after));
      const undo = invertOps(before, after, ops);
      expect(strip(applyOps(clone(after), undo))).toEqual(strip(before));
    }
  });

  // Each row is tagged in column A; an edit aimed at a tagged row must land on that row after someone else's
  // insert / delete, or disappear if that row was deleted.
  const tagged = () => {
    const b = normalizeBook({ sheets: [newSheet('T')] });
    ensureSheetIds(b);
    b.sheets[0].data = Array.from({ length: 12 }, (_, r) => [`row${r}`, '', `col${r}`]);
    return b;
  };
  const shuffled = (lo, n) => { const o = Array.from({ length: n }, (_, i) => lo + i); for (let i = n - 1; i > 0; i--) { const j = int(i + 1); [o[i], o[j]] = [o[j], o[i]]; } return o; };
  it('a cell edit follows its row past a sort (random sorts)', () => {
    for (let n = 0; n < 300; n++) {
      const base = tagged();
      const s = base.sheets[0].id;
      const r1 = int(6); const len = 2 + int(6);
      const m = { t: 'perm', s, r1, c1: 0, c2: 2, order: shuffled(r1, len) };
      const row = int(12);
      const after = applyOps(clone(base), [m]);
      applyOps(after, transformOps([{ t: 'cell', s, r: row, c: 1, v: `edit${n}` }], [m]));
      const data = after.sheets[0].data;
      expect(data[data.findIndex((r) => r[0] === `row${row}`)][1]).toBe(`edit${n}`);
      expect(data.filter((r) => r[1] === `edit${n}`)).toHaveLength(1);
    }
  });
  it('a sort past an insert or delete keeps its records in the order it chose', () => {
    for (let n = 0; n < 300; n++) {
      const base = tagged();
      const s = base.sheets[0].id;
      const r1 = int(6); const len = 2 + int(5);
      const p = { t: 'perm', s, r1, c1: 0, c2: 2, order: shuffled(r1, len) };
      const wanted = p.order.map((r) => `row${r}`); // the sorter's intended order of these records
      const m = { t: 'shift', s, axis: 'row', at: int(12), count: rnd() < 0.5 ? 1 + int(3) : -(1 + int(3)) };
      const after = applyOps(clone(base), [m]);
      const moved = transformOps([p], [m]);
      applyOps(after, moved);
      if (!moved.length) continue; // dropped: some of its rows were deleted meanwhile
      const got = after.sheets[0].data.map((r) => r?.[0]).filter((t) => wanted.includes(t));
      expect(got, `case ${n} ${JSON.stringify(m)}`).toEqual(wanted);
    }
  });
  it('a cell edit follows its row and column past inserts and deletes', () => {
    for (let n = 0; n < 400; n++) {
      const base = tagged();
      const s = base.sheets[0].id;
      const row = int(12);
      const edit = { t: 'cell', s, r: row, c: 1, v: `edit${n}` };
      const axis = rnd() < 0.7 ? 'row' : 'col';
      const m = { t: 'shift', s, axis, at: int(12), count: rnd() < 0.5 ? 1 + int(3) : -(1 + int(3)) };
      const after = applyOps(clone(base), [m]);
      const moved = transformOps([edit], [m]);
      applyOps(after, moved);
      const data = after.sheets[0].data;
      // Column changes never move rows (and may delete the tag column itself).
      const where = axis === 'col' ? row : data.findIndex((r) => r[0] === `row${row}`);
      const deletedRow = axis === 'row' && m.count < 0 && row >= m.at && row < m.at - m.count;
      const deletedCol = axis === 'col' && m.count < 0 && 1 >= m.at && 1 < m.at - m.count;
      if (deletedRow || deletedCol) {
        expect(moved).toEqual([]);
      } else {
        const col = axis !== 'col' ? 1 : m.count > 0 ? (1 >= m.at ? 1 + m.count : 1) : (1 >= m.at - m.count ? 1 + m.count : 1);
        expect(data[where][col], `case ${n} ${JSON.stringify(m)}`).toBe(`edit${n}`);
      }
    }
  });

  it('a delete past another insert or delete removes exactly the rows that were meant', () => {
    for (let n = 0; n < 400; n++) {
      const base = tagged();
      const s = base.sheets[0].id;
      const lo = int(10); const cnt = 1 + int(3);
      const del = { t: 'shift', s, axis: 'row', at: lo, count: -cnt };
      const meant = new Set(Array.from({ length: cnt }, (_, i) => `row${lo + i}`).filter((x) => Number(x.slice(3)) < 12));
      const m = { t: 'shift', s, axis: 'row', at: int(12), count: rnd() < 0.5 ? 1 + int(3) : -(1 + int(3)) };
      const after = applyOps(clone(base), [m]);
      const goneByM = new Set(base.sheets[0].data.map((r) => r[0]).filter((t) => !after.sheets[0].data.some((r) => r[0] === t)));
      applyOps(after, transformOps([del], [m]));
      const left = new Set(after.sheets[0].data.map((r) => r[0]).filter(Boolean));
      for (let r = 0; r < 12; r++) {
        const t = `row${r}`;
        expect(left.has(t), `case ${n}: ${t} del ${JSON.stringify(del)} m ${JSON.stringify(m)}`).toBe(!meant.has(t) && !goneByM.has(t));
      }
    }
  });
});

describe('sorting while others edit (perm)', () => {
  const book = () => ensureSheetIds({ sheets: [{ name: 'S', data: [['Name', 'Qty'], ['Cara', '3'], ['Ana', '1'], ['Ben', '2']], fmt: { '1,1': { b: true } } }] });
  const sort = (b) => ({ t: 'perm', s: b.sheets[0].id, r1: 1, c1: 0, c2: 1, order: [2, 3, 1] }); // by name
  it('reorders the rows with their formatting', () => {
    const b = book();
    applyOps(b, [sort(b)]);
    expect(b.sheets[0].data.map((r) => r[0])).toEqual(['Name', 'Ana', 'Ben', 'Cara']);
    expect(b.sheets[0].fmt).toEqual({ '3,1': { b: true } });
  });
  it('an edit made meanwhile in a sorted row lands in that row', () => {
    const b = book();
    const p = sort(b);
    const edit = { t: 'cell', s: b.sheets[0].id, r: 1, c: 1, v: '30' }; // Cara's quantity, typed before the sort arrived
    applyOps(b, [p, ...transformOps([edit], [p])]);
    expect(b.sheets[0].data[3]).toEqual(['Cara', '30']);
    expect(b.sheets[0].data[1]).toEqual(['Ana', '1']);
  });
  it('undo puts the rows back', () => {
    const b0 = book(); const b = clone(b0);
    const p = sort(b);
    applyOps(b, [p]);
    applyOps(b, invertOps(b0, b, [p]));
    expect(strip(b)).toEqual(strip(b0));
  });
  it('two people sorting the same block: the later order is kept', () => {
    const b = book();
    const first = { ...sort(b), order: [3, 2, 1] }; // by quantity, descending: Cara, Ben, Ana… (rows 1, 3, 2 → here simply reversed)
    const later = sort(b); // by name
    applyOps(b, [first, ...transformOps([later], [first])]);
    expect(b.sheets[0].data.map((r) => r[0])).toEqual(['Name', 'Ana', 'Ben', 'Cara']);
  });
  it('rows inserted above move the sort down; inside keep their place', () => {
    const b = book();
    const p = sort(b);
    const above = { t: 'shift', s: b.sheets[0].id, axis: 'row', at: 0, count: 1 };
    applyOps(b, [above, ...transformOps([p], [above])]);
    expect(b.sheets[0].data.map((r) => r[0] ?? '')).toEqual(['', 'Name', 'Ana', 'Ben', 'Cara']);
    const b2 = book();
    const inside = { t: 'shift', s: b2.sheets[0].id, axis: 'row', at: 2, count: 1 };
    applyOps(b2, [inside, ...transformOps([sort(b2)], [inside])]);
    expect(b2.sheets[0].data.map((r) => r[0] ?? '')).toEqual(['Name', 'Ana', '', 'Ben', 'Cara']);
  });
  it('a malformed order is ignored', () => {
    const b = book();
    applyOps(b, [{ ...sort(b), order: [1, 1, 2] }]);
    expect(b.sheets[0].data[1][0]).toBe('Cara');
  });
});

describe('formatted tables keep their stripes', () => {
  it('banding follows the row position, through sorts and inserts', async () => {
    const { effFmt } = await import('../../src/sheet/workbook');
    const b = ensureSheetIds({ sheets: [{ name: 'S', data: [['H'], ['c'], ['a'], ['b']], tables: [{ r1: 0, c1: 0, r2: 3, c2: 0, head: '#156082', band: '#C0E4F5' }] }] });
    const sh = () => b.sheets[0];
    const fills = () => [1, 2, 3].map((r) => effFmt(sh(), r, 0).fill || null);
    expect(fills()).toEqual(['#C0E4F5', null, '#C0E4F5']);
    applyOps(b, [{ t: 'perm', s: sh().id, r1: 1, c1: 0, c2: 0, order: [2, 3, 1] }]);
    expect(fills()).toEqual(['#C0E4F5', null, '#C0E4F5']);
    applyOps(b, [{ t: 'shift', s: sh().id, axis: 'row', at: 2, count: 1 }]);
    expect(sh().tables[0].r2).toBe(4);
    expect([1, 2, 3, 4].map((r) => effFmt(sh(), r, 0).fill || null)).toEqual(['#C0E4F5', null, '#C0E4F5', null]);
  });
});
