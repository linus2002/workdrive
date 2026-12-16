// Audit 5 (Sheets) E6–E8: an empty criteria cell means 0 in COUNTIF(S) / SUMIF(S) / AVERAGEIF(S) / MAXIFS / MINIFS
// (E6), SUMIFS / COUNTIFS with their own date window on every row stay fast (E7), and PivotTables group, sort,
// total and label their items as Excel does (E8).
import { describe, it, expect } from 'vitest';
import { Engine, parseCellName, matcher } from '../../src/sheet/formula.js';
import { pivotRows } from '../../src/sheet/workbook.js';
import { display } from '../../src/sheet/format.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const show = (v) => (v && v.code ? v.code : v);
function bookOf(cells, fmt = {}) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
  return { sheets: [{ name: 'S', data, fmt }] };
}
function ev(f, cells = {}, at = 'Z99') {
  const p = parseCellName(at);
  return show(new Engine(bookOf({ ...cells, [at]: f })).value(0, p.r, p.c));
}

describe('E6: an empty criteria cell is the criterion 0, as in Excel', () => {
  // Excel's COUNTIFS help: "If the criteria argument is a reference to an empty cell, the COUNTIFS function treats
  // the empty cell as a 0 value." So with A1:A3 = (empty), 0, "x" and an empty C1, the criterion C1 matches the 0 in
  // A2 — not the blank A1 — in every function of the family. A criterion that is the text "" (typed "", a formula
  // giving "", or C1&"") still means "is blank", as in Excel.
  const T = { A2: '0', A3: 'x', B1: '1', B2: '2', B3: '4' };
  it('SUMIFS / SUMIF / COUNTIF / COUNTIFS with an empty criteria cell match 0, not blanks', () => {
    expect(ev('=SUMIFS(B1:B3,A1:A3,C1)', T)).toBe(2);
    expect(ev('=SUMIF(A1:A3,C1,B1:B3)', T)).toBe(2);
    expect(ev('=COUNTIF(A1:A3,C1)', T)).toBe(1);
    expect(ev('=COUNTIFS(A1:A3,C1)', T)).toBe(1);
    expect(ev('=COUNTIFS(A1:A3,C1,B1:B3,">0")', T)).toBe(1);
  });
  it('AVERAGEIF / AVERAGEIFS / MAXIFS / MINIFS too', () => {
    expect(ev('=AVERAGEIF(A1:A3,C1,B1:B3)', T)).toBe(2);
    expect(ev('=AVERAGEIFS(B1:B3,A1:A3,C1)', T)).toBe(2);
    expect(ev('=MAXIFS(B1:B3,A1:A3,C1)', T)).toBe(2);
    expect(ev('=MINIFS(B1:B3,A1:A3,C1)', T)).toBe(2);
  });
  it('no zeros: an empty criteria cell matches nothing (blank cells are not 0)', () => {
    expect(ev('=COUNTIF(A1:A3,A2)', { A3: 'x' })).toBe(0);
    expect(ev('=SUMIFS(B1:B3,A1:A3,A2)', { A3: 'x', B1: '1', B2: '2', B3: '4' })).toBe(0);
  });
  it('the text "" still matches blank cells', () => {
    expect(ev('=COUNTIF(A1:A3,"")', T)).toBe(1);
    expect(ev('=SUMIFS(B1:B3,A1:A3,"")', T)).toBe(1);
    expect(ev('=SUMIF(A1:A3,C1&"",B1:B3)', T)).toBe(1);
    expect(ev('=SUMIF(A1:A3,D1,B1:B3)', { ...T, D1: '=IF(1,"")' })).toBe(1);
  });
  it('the same on long column ranges (read in place) and per item of a criteria array', () => {
    const big = {};
    for (let r = 1; r <= 60; r++) { big[`A${r}`] = r % 3 === 0 ? '0' : r % 3 === 1 ? '' : 'x'; big[`B${r}`] = String(r); }
    // rows with A = 0: 3, 6, … 60 (20 of them, total 630); blank rows: 1, 4, … 58 (20 rows, total 590)
    expect(ev('=SUMIFS(B1:B60,A1:A60,C1)', big)).toBe(630);
    expect(ev('=SUMIF(A1:A60,C1,B1:B60)', big)).toBe(630);
    expect(ev('=COUNTIF(A1:A60,C1)', big)).toBe(20);
    expect(ev('=SUMIFS(B1:B60,A1:A60,"")', big)).toBe(590);
    expect(ev('=SUM(COUNTIF(A1:A60,C1:C2))', big)).toBe(40);
  });
});

describe('E7: SUMIFS / COUNTIFS with a different window on every row', () => {
  /** A table of n rows: A dates (3 a day), B amounts with cents, D text keys, E mixed values. */
  function table(n, formula) {
    const cells = {};
    for (let i = 1; i <= n; i++) {
      cells[`A${i}`] = String(45000 + Math.floor(i / 3));
      cells[`B${i}`] = String(((i * 37) % 101) + 0.15);
      cells[`D${i}`] = `k${i % 7}`;
      cells[`E${i}`] = i % 11 === 0 ? '' : i % 5 === 0 ? 'apple' : i % 7 === 0 ? 'TRUE' : String(i % 13);
      if (formula) cells[`C${i}`] = formula(i, n);
    }
    return cells;
  }
  /** The reference result: every cell tested by matcher one by one, in order (what Excel does). */
  function naive(cells, n, sumCol, pairs) {
    const val = (a) => { const raw = cells[a] ?? ''; if (raw === '') return null; if (raw === 'TRUE') return true; const x = Number(raw); return raw.trim() !== '' && !Number.isNaN(x) ? x : raw; };
    let total = 0; let count = 0;
    for (let i = 1; i <= n; i++) {
      if (!pairs.every(([col, crit]) => matcher(crit)(val(`${col}${i}`)))) continue;
      count++;
      const x = sumCol ? val(`${sumCol}${i}`) : null;
      if (typeof x === 'number') total += x;
    }
    return { total, count };
  }

  it('gives exactly the results of testing every cell, for windows and mixed criteria', () => {
    const n = 400;
    const cells = table(n);
    const e = new Engine(bookOf(cells));
    const at = (f) => show(e.formulaAt(f, 0, 0, 25));
    for (let i = 1; i <= n; i += 17) {
      const d = 45000 + Math.floor(i / 3);
      // Asked twice: the second time works from the sorted index / cached mask.
      for (let rep = 0; rep < 2; rep++) {
        const w = naive(cells, n, 'B', [['A', `>=${d}`], ['A', `<${d + 7}`]]);
        expect(at(`SUMIFS($B$1:$B$${n},$A$1:$A$${n},">="&${d},$A$1:$A$${n},"<"&(${d}+7))`)).toBe(w.total);
        expect(at(`COUNTIFS($A$1:$A$${n},">="&${d},$A$1:$A$${n},"<"&(${d}+7))`)).toBe(w.count);
        const m = naive(cells, n, 'B', [['A', `>${d}`], ['D', `<>k${i % 7}`]]);
        expect(at(`SUMIFS($B$1:$B$${n},$A$1:$A$${n},">${d}",$D$1:$D$${n},"<>k${i % 7}")`)).toBe(m.total);
        const one = naive(cells, n, 'B', [['A', `<=${d}`]]);
        expect(at(`SUMIF($A$1:$A$${n},"<=${d}",$B$1:$B$${n})`)).toBe(one.total);
        expect(at(`COUNTIF($A$1:$A$${n},"<=${d}")`)).toBe(one.count);
      }
    }
    for (const crit of ['>5', '<=5', '<>5', '5', 'apple', '<>apple', 'a*', '', '<>', 'TRUE', '>=apple']) {
      for (let rep = 0; rep < 2; rep++) {
        const r = naive(cells, n, 'B', [['E', crit]]);
        expect(at(`SUMIFS($B$1:$B$${n},$E$1:$E$${n},"${crit}")`)).toBe(r.total);
        expect(at(`COUNTIFS($E$1:$E$${n},"${crit}")`)).toBe(r.count);
        const r2 = naive(cells, n, 'B', [['E', crit], ['A', `<${45000 + 60}`]]);
        expect(at(`SUMIFS($B$1:$B$${n},$E$1:$E$${n},"${crit}",$A$1:$A$${n},"<${45000 + 60}")`)).toBe(r2.total);
      }
    }
  });

  it('whole columns: COUNTIFS still counts the blank cells past the data', () => {
    const cells = { A1: 'x', A2: '', A3: 'y', B1: '1', B3: '2' };
    expect(ev('=COUNTIFS(A:A,"<>x")', cells)).toBe(1048575);
    expect(ev('=COUNTIFS(A:A,"<>x",B:B,"")', cells)).toBe(1048574);
    expect(ev('=COUNTIFS(A:A,"x")', cells)).toBe(1);
  });

  it('a rolling 7-day SUMIFS filled down 10,000 rows works out in seconds, not tens of seconds', () => {
    const n = 10000;
    const run = (formula) => {
      const cells = table(n, formula);
      const t0 = performance.now();
      const e = new Engine(bookOf(cells));
      let last = 0;
      for (let r = 0; r < n; r++) last = e.value(0, r, 2);
      return { ms: performance.now() - t0, last, cells };
    };
    // The same table with a plain SUMIFS per row (one "equals" criterion, answered from the value index): the
    // yardstick, so a busy machine slows both alike.
    const plain = run((i, N) => `=SUMIFS($B$1:$B$${N},$D$1:$D$${N},D${i})`);
    const rolling = run((i, N) => `=SUMIFS($B$1:$B$${N},$A$1:$A$${N},">="&A${i},$A$1:$A$${N},"<"&(A${i}+7))`);
    // Before: ~25 s at 10,000 rows, about 40 times the plain SUMIFS (each row built and cached two full masks of
    // the range). Now ~1.5 s on an idle machine, a few times the plain one.
    expect(rolling.ms).toBeLessThan(Math.max(12 * plain.ms, 3000));
    expect(rolling.ms).toBeLessThan(45000);
    const d = 45000 + Math.floor(n / 3);
    expect(rolling.last).toBe(naive(rolling.cells, n, 'B', [['A', `>=${d}`], ['A', `<${d + 7}`]]).total);
  }, 120000);
});

describe('E8: PivotTables group, sort, total and label as Excel does', () => {
  /** A sheet whose A column holds keys (raw, fmt) and B values, with headers in row 1. */
  function pivot(keys, vals, { keyFmt, valFmt, agg = 'sum', t } = {}) {
    const cells = { A1: 'Key', B1: 'Amount' };
    const fmt = {};
    keys.forEach((k, i) => { cells[`A${i + 2}`] = k; if (keyFmt) fmt[`${i + 1},0`] = keyFmt; });
    vals.forEach((v, i) => { cells[`B${i + 2}`] = v; if (valFmt) fmt[`${i + 1},1`] = valFmt; });
    const book = bookOf(cells, fmt);
    const e = new Engine(book);
    const g = { r1: 0, c1: 0, r2: keys.length, c2: 1 };
    return pivotRows(book.sheets[0], e, 0, g, 0, 1, agg, t);
  }
  it('dates are sorted by date, (blank) last', () => {
    // 1 Jan, 8 Feb, 1 Mar 2024 as serials, shown dd-mmm-yyyy, in a mixed order, with a blank key.
    const rows = pivot(['45383', '', '45292', '45330'], ['1', '2', '3', '4'], { keyFmt: { nf: 'custom', code: 'dd-mmm-yyyy' } });
    expect(rows.map((r) => r[0])).toEqual(['Key', '01-Jan-2024', '08-Feb-2024', '01-Apr-2024', '(blank)', 'Grand Total']);
    expect(rows.map((r) => r[1])).toEqual(['Sum of Amount', '3', '4', '1', '2', '10']);
  });
  it('months (mmmm) are sorted by date, not alphabetically', () => {
    const rows = pivot(['45337', '45292', '45362'], ['1', '2', '3'], { keyFmt: { nf: 'custom', code: 'mmmm' } });
    expect(rows.slice(1, -1).map((r) => r[0])).toEqual(['January', 'February', 'March']);
  });
  it('numbers sort as numbers, then text, then logicals', () => {
    const rows = pivot(['10', 'b', '9', 'TRUE', 'a', '100'], ['1', '1', '1', '1', '1', '1'], { agg: 'count' });
    expect(rows.slice(1, -1).map((r) => r[0])).toEqual(['9', '10', '100', 'a', 'b', 'TRUE']);
  });
  it('case variants are one item, labelled as first met', () => {
    const rows = pivot(['North', 'north', 'NORTH', 'South'], ['1', '2', '4', '8']);
    expect(rows.slice(1)).toEqual([['North', '7'], ['South', '8'], ['Grand Total', '15']]);
  });
  it('sums keep their cents, without float drift, and the values keep the source number format', () => {
    const peso = { nf: 'currency', dp: 2, sym: '₱' };
    const rows = pivot(['a', 'a', 'a', 'b'], ['0.1', '0.2', '28.46', '1234.56'], { valFmt: peso });
    expect(rows[1]).toEqual(['a', '28.76']); // not 28.760000000000002
    expect(rows.at(-1)).toEqual(['Grand Total', '1263.32']);
    expect(rows.valueFmt).toEqual(peso);
    expect(display(Number(rows[2][1]), rows.valueFmt).text).toContain('1,234.56');
    // A General source column stays General; counts are whole numbers.
    expect(pivot(['a'], ['1.5']).valueFmt).toBe(null);
    expect(pivot(['a'], ['1.5'], { valFmt: peso, agg: 'count' }).valueFmt).toEqual({ nf: 'number', dp: 0, sep: true });
  });
  it('labels go through t(), with Spanish and Filipino entries', () => {
    const fill = (cat) => (k, vars) => String(cat[k] ?? k).replace(/\{(\w+)\}/g, (m, x) => (vars && x in vars ? vars[x] : m));
    const rows = pivot(['x', ''], ['1', '2'], { t: fill(es) });
    expect(rows.map((r) => r[0])).toEqual(['Key', 'x', '(en blanco)', 'Total general']);
    expect(rows[0][1]).toBe('Suma de Amount');
    for (const agg of ['count', 'average', 'max', 'min']) expect(pivot(['x'], ['1'], { agg, t: fill(es) })[0][1]).not.toMatch(/ of /);
    const f = pivot(['x', ''], ['1', '2'], { t: fill(fil), agg: 'count' });
    expect(f.map((r) => r[0])).toEqual(['Key', 'x', '(blangko)', 'Kabuuang lahat']);
    expect(f[0][1]).toBe('Bilang ng Amount');
    for (const k of ['Row Labels', 'Grand Total', '(blank)', 'Sum of {field}', 'Count of {field}', 'Average of {field}', 'Max of {field}', 'Min of {field}']) {
      expect(es[k]).toBeTruthy();
      expect(fil[k]).toBeTruthy();
    }
  });
});
