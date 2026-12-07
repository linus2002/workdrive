import { describe, it, expect } from 'vitest';
import { zipPlan } from '../../src/store/selectors';

const items = {
  root: { id: 'root', type: 'folder', name: 'Root', parentId: null },
  a: { id: 'a', type: 'file', name: 'a.pdf', parentId: 'root' },
  sub: { id: 'sub', type: 'folder', name: 'Sub', parentId: 'root' },
  b: { id: 'b', type: 'file', name: 'b.pdf', parentId: 'sub' },
  gone: { id: 'gone', type: 'file', name: 'gone.pdf', parentId: 'sub', trashed: true },
  emptyDir: { id: 'emptyDir', type: 'folder', name: 'Empty', parentId: 'root' },
  sc: { id: 'sc', type: 'shortcut', name: 'Link', parentId: 'root' },
  x1: { id: 'x1', type: 'file', name: 'Report.docx', parentId: null },
  x2: { id: 'x2', type: 'file', name: 'report.docx', parentId: 'sub' },
  x3: { id: 'x3', type: 'file', name: '.env', parentId: null },
  x4: { id: 'x4', type: 'file', name: '.env', parentId: null },
};

describe('zipPlan', () => {
  it('keeps each file under its folders, with its own name', () => {
    const { files, empty } = zipPlan(items, [items.root]);
    expect(files.map((f) => f.path).sort()).toEqual(['Root/Sub/b.pdf', 'Root/Sub/report.docx', 'Root/a.pdf']);
    expect(empty).toEqual(['Root/Empty/']);
  });
  it('numbers repeated names instead of overwriting', () => {
    const { files } = zipPlan(items, [items.x1, items.x2, items.x3, items.x4]);
    expect(files.map((f) => f.path)).toEqual(['Report.docx', 'report (2).docx', '.env', '.env (2)']);
  });
  it('an empty folder is kept as a folder', () => {
    expect(zipPlan(items, [items.emptyDir]).empty).toEqual(['Empty/']);
  });
});
