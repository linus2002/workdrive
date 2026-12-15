import { describe, it, expect } from 'vitest';
import { newSheet, normalizeBook } from '../../src/sheet/workbook';
import {
  protectionViolation, cellEditable, defaultAllow, cellChanges, recordChanges, describeChange,
  workbookStats, performanceIssues, cleanEmptyFormatted, accessibilityIssues, contrast, wordsIn, isKnown, suggest,
  nextMisspelling, replaceWord, annotatedCells, stepAnnotated, notesToComments,
} from '../../src/sheet/review';
import { loadDictionary, synonyms } from '../../src/sheet/words';

const clone = (b) => JSON.parse(JSON.stringify(b));
/** Copy of each sheet's typed contents, as cellChanges compares them (the editor keeps its own copy). */
const dataSnapshot = (book) => book.sheets.map((s) => ({ name: s.name, data: s.data.map((r) => r.slice()) }));
const bookWith = (rows, extra = {}) => normalizeBook({ sheets: [{ ...newSheet('Sales', rows), ...extra }] });

describe('sheet protection', () => {
  it('blocks locked cells and allows unlocked ones', () => {
    const b = bookWith([['a', 'b']], { protect: { hash: null, allow: defaultAllow() }, fmt: { '0,1': { unlocked: true } } });
    const a1 = clone(b); a1.sheets[0].data[0][0] = 'x';
    expect(protectionViolation(b, a1)).toBe('sheet');
    const b1 = clone(b); b1.sheets[0].data[0][1] = 'y';
    expect(protectionViolation(b, b1)).toBe(null);
  });
  it('formatting needs "Format cells", but typing a % into an unlocked cell may format it', () => {
    const b = bookWith([['a', '']], { protect: { hash: null, allow: defaultAllow() }, fmt: { '0,1': { unlocked: true } } });
    const f = clone(b); f.sheets[0].fmt['0,0'] = { b: true };
    expect(protectionViolation(b, f)).toBe('sheet');
    const typed = clone(b); typed.sheets[0].data[0][1] = '0.12'; typed.sheets[0].fmt['0,1'] = { unlocked: true, nf: 'percent' };
    expect(protectionViolation(b, typed)).toBe(null);
    const allowed = clone(b); allowed.sheets[0].protect.allow.formatCells = true;
    const f2 = clone(allowed); f2.sheets[0].fmt['0,0'] = { b: true };
    expect(protectionViolation(allowed, f2)).toBe(null);
  });
  it('edit ranges with a password open only after unlocking', () => {
    const s = { ...newSheet('S', [['1']]), protect: { allow: {} }, editRanges: [{ id: 'r1', title: 'Inputs', range: { r1: 0, c1: 0, r2: 0, c2: 0 }, hash: { x: 1 } }] };
    expect(cellEditable(s, 0, 0)).toBe(false);
    expect(cellEditable(s, 0, 0, new Set(['r1']))).toBe(true);
  });
  it('workbook structure protection blocks adding sheets', () => {
    const b = bookWith([['a']]); b.protect = { structure: true, hash: null };
    const a = clone(b); a.sheets.push(newSheet('Sheet2'));
    expect(protectionViolation(b, a)).toBe('structure');
  });
});

describe('show changes', () => {
  it('records single cells and summarizes big edits', () => {
    const b = bookWith([['a', 'b']]);
    const snap = dataSnapshot(b);
    b.sheets[0].data[0][0] = 'z';
    const g = cellChanges(snap, b);
    recordChanges(b, g, 'Ann', 1);
    expect(b.changes).toHaveLength(1);
    expect(describeChange(b.changes[0])).toBe('Changed A1 from “a” to “z”');
    const snap2 = dataSnapshot(b);
    for (let r = 1; r < 30; r++) b.sheets[0].data[r] = ['n'];
    recordChanges(b, cellChanges(snap2, b), 'Ann', 2);
    expect(describeChange(b.changes[1])).toBe('Edited 29 cells in A2:A30');
  });
});

describe('statistics, performance, accessibility', () => {
  it('counts workbook contents', () => {
    const b = bookWith([['Name', '=1+1'], ['x', '']], { notes: { '0,0': 'n' }, objects: [{ id: 'o', type: 'chart' }] });
    const st = workbookStats(b, 0);
    expect(st.sheet).toMatchObject({ end: 'B2', cells: 3, formulas: 1, charts: 1, notes: 1 });
    expect(st.book.sheets).toBe(1);
  });
  it('finds and cleans formatting past the data', () => {
    const b = bookWith([['a']], { fmt: { '0,0': { b: true }, '50,0': { fill: '#FF0000' }, '0,9': { b: true } } });
    expect(performanceIssues(b)).toEqual([{ si: 0, name: 'Sales', count: 2 }]);
    expect(cleanEmptyFormatted(b.sheets[0])).toBe(2);
    expect(Object.keys(b.sheets[0].fmt)).toEqual(['0,0']);
  });
  it('flags missing alt text, merges, low contrast and default sheet names', () => {
    const b = normalizeBook({ sheets: [{ ...newSheet('Sheet1', [['hi', 'x']]), objects: [{ id: 'p', type: 'image' }], merges: [{ r1: 2, c1: 0, r2: 2, c2: 1 }], fmt: { '0,1': { color: '#FFFF00' } } }] });
    const kinds = accessibilityIssues(b).map((x) => x.kind).sort();
    expect(kinds).toEqual(['alt', 'contrast', 'merge', 'name']);
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
  });
});

describe('spelling and thesaurus', () => {
  const { dict, rank } = loadDictionary();
  const known = (w) => isKnown(w, dict);
  it('understands inflections and skips acronyms, numbers and addresses', () => {
    expect(['reports', 'running', 'quarterly', 'approved', 'Invoices', "customer's", 'unpaid', 'happily'].every(known)).toBe(true);
    expect(known('recieve')).toBe(false);
    expect(wordsIn('Q3 USA report 2nd see www.x.com or a@b.co').map((x) => x.word)).toEqual(['report', 'see', 'or']);
  });
  it('suggests corrections and replaces whole words', () => {
    expect(suggest('recieve', dict, rank)).toContain('receive');
    expect(suggest('Teh', dict, rank)[0]).toBe('The');
    expect(replaceWord('teh cat, teh hat; tehx', 'teh', 'the')).toBe('the cat, the hat; tehx');
  });
  it('walks misspellings cell by cell', () => {
    const s = newSheet('S', [['Total', 'Quartrly'], ['=SUM(A1)', 'good recieve']]);
    const area = { r1: 0, c1: 0, r2: 5, c2: 5 };
    const a = nextMisspelling(s, area, { r: 0, c: 0 }, known);
    expect(a).toMatchObject({ r: 0, c: 1, word: 'Quartrly' });
    const b = nextMisspelling(s, area, { r: 0, c: 2 }, known);
    expect(b).toMatchObject({ r: 1, c: 1, word: 'recieve', start: 5 });
  });
  it('finds synonyms both ways', () => {
    expect(synonyms('revenue')).toContain('sales');
    expect(synonyms('increase')).toContain('rise');
  });
});

describe('comments and notes', () => {
  it('steps through annotated cells and converts notes', () => {
    const s = { ...newSheet('S'), notes: { '3,1': 'b', '0,2': 'a' } };
    const list = annotatedCells(s, 'notes');
    expect(stepAnnotated(list, 0, 2, 1)).toEqual({ r: 3, c: 1 });
    expect(stepAnnotated(list, 3, 1, 1)).toEqual({ r: 0, c: 2 });
    expect(stepAnnotated(list, 0, 0, -1)).toEqual({ r: 3, c: 1 });
    expect(notesToComments(s, 'Ann', 5)).toBe(2);
    expect(Object.keys(s.notes)).toEqual([]);
    expect(s.comments['3,1'].thread[0]).toMatchObject({ author: 'Ann', text: 'b' });
  });
});
