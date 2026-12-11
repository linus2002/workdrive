// Folder uploads into a big workspace: the folders a tree needs are found through an index and planned in one go
// (was: a scan of every item per missing folder level, and one workspace change per new folder).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planFolderPaths } from '../../src/store/DriveStore.jsx';
import { uniqueName } from '../../src/store/selectors.js';

const item = (id, name, o = {}) => ({ id, name, type: 'file', parentId: null, space: 'my', trashed: false, ...o });
const folder = (id, name, o = {}) => item(id, name, { type: 'folder', ...o });

describe('planFolderPaths', () => {
  const state = () => ({
    meId: 'u1',
    items: {
      d: folder('d', 'Docs'),
      s: folder('s', 'Sub', { parentId: 'd' }),
      x: folder('x', 'Old', { trashed: true }),
      y: folder('y', 'Inside', { parentId: 'x' }), // in Trash with its folder
      f: item('f', 'Notes'), // a file with a folder's name
      t: folder('t', 'Docs', { space: 't1' }),
    },
  });

  it('reuses existing folders (same place, exact name) and creates only what is missing, outermost first', () => {
    const { leaves, add } = planFolderPaths(state(), [['Docs', 'Sub'], ['Docs', 'Sub', 'Deep'], ['Docs', 'New']], null, 'my');
    expect(leaves[0]).toBe('s');
    expect(add.map((f) => [f.name, f.parentId])).toEqual([['Deep', 's'], ['New', 'd']]);
    expect(leaves[1]).toBe(add[0].id);
    expect(leaves[2]).toBe(add[1].id);
  });

  it('never reuses a folder in Trash, nor one of another space', () => {
    const { leaves, add } = planFolderPaths(state(), [['Old', 'Inside'], ['Docs']], null, 't1');
    expect(leaves[1]).toBe('t');
    expect(add.map((f) => f.name)).toEqual(['Old', 'Inside']);
  });

  it('keeps names unique beside files and among the new folders, and one name gets one folder', () => {
    const { leaves, add } = planFolderPaths(state(), [['Notes'], ['notes'], ['Notes', 'a'], ['Notes', 'b']], null, 'my');
    expect(add.map((f) => f.name)).toEqual(['Notes (1)', 'notes (2)', 'a', 'b']);
    expect(leaves[2] !== leaves[3]).toBe(true);
    expect(add[2].parentId).toBe(leaves[0]);
    expect(add[3].parentId).toBe(leaves[0]);
  });

  it('a second call before the state changes finds the folders the first one planned', () => {
    const s = state();
    const a = planFolderPaths(s, [['Fresh', 'One']], null, 'my');
    const b = planFolderPaths(s, [['Fresh', 'One', 'Two']], null, 'my');
    expect(b.add.map((f) => [f.name, f.parentId])).toEqual([['Two', a.leaves[0]]]);
  });

  it('stays quick: ~200 subfolders and ~1000 files into a 20,000-item workspace', () => {
    const items = {};
    for (let i = 0; i < 20000; i++) items[`f${i}`] = i % 50 ? item(`f${i}`, `file ${i}.txt`, { parentId: i > 100 ? `f${i % 100}` : null }) : folder(`f${i}`, `Folder ${i}`);
    const paths = [];
    for (let a = 0; a < 10; a++) for (let b = 0; b < 20; b++) for (let k = 0; k < 5; k++) paths.push(['Upload', `A${a}`, `B${b}`]);
    const t0 = performance.now();
    const { leaves, add } = planFolderPaths({ meId: 'u1', items }, paths, null, 'my');
    const ms = performance.now() - t0;
    expect(add.length).toBe(1 + 10 + 200);
    expect(new Set(leaves).size).toBe(200);
    expect(ms).toBeLessThan(1000);
  });
});

describe('uniqueName over many folders', () => {
  it('names in any folder come from one pass over the workspace', () => {
    const items = {};
    for (let i = 0; i < 20000; i++) items[`f${i}`] = item(`f${i}`, `n${i % 7}`, { parentId: `p${i % 400}` });
    const s = { items };
    const t0 = performance.now();
    for (let p = 0; p < 400; p++) expect(uniqueName(s, 'n1', `p${p}`, 'my')).toMatch(/^n1( \(1\))?$/);
    expect(uniqueName(s, 'n1', 'p1', 'my')).toBe('n1 (1)');
    expect(uniqueName(s, 'other', 'p1', 'my')).toBe('other');
    expect(uniqueName(s, 'n1', 'nowhere', 'my')).toBe('n1');
    expect(performance.now() - t0).toBeLessThan(1000); // was one scan of all 20,000 per folder
  });
});

describe('folder uploads make their folders in one change', () => {
  it('the upload collects every file’s folder and asks for them in one ensureFolderPaths call', () => {
    const src = readFileSync(join(__dirname, '../../src/store/UploadContext.jsx'), 'utf8');
    expect(src).toMatch(/api\.ensureFolderPaths\(withDir\.map\(dirOf\)/);
    expect(src).not.toMatch(/api\.ensureFolderPath\(/);
  });
});
