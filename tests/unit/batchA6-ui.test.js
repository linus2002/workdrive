// Audit 6, U1: keyboard and screen-reader users can select items that aren't next to each other again
// (Ctrl+arrows move the focus only, Ctrl+Space toggles the focused item), as in Google Drive.
import { describe, it, expect, vi } from 'vitest';
import { createElement as h } from 'react';
import { readFileSync } from 'node:fs';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const { mockState } = await import('./helpers.jsx');
const drive = { state: { ...mockState(), settings: { language: 'en' } } };
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
vi.mock('../../src/search/searchIndex', async (importOriginal) => ({ ...(await importOriginal()), useSearchIndex: () => null }));

const { keyMovesFocusOnly, isToggleKey, enterTarget } = await import('../../src/components/files/FileBrowser.jsx');
const { keyLabel, SHORTCUT_GROUPS } = await import('../../src/components/dialogs/ProductivityDialogs.jsx');
const { FileRow } = await import('../../src/components/files/FileList.jsx');
const { FileCard, FolderTile } = await import('../../src/components/files/FileGrid.jsx');
const { render } = await import('./helpers.jsx');

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const key = (k, mods = {}) => ({ key: k, code: k === ' ' ? 'Space' : k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe('U1 keys that move focus without selecting', () => {
  it('Ctrl or ⌘ with an arrow, Home or End moves focus only', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      expect(keyMovesFocusOnly(key(k, { ctrlKey: true }))).toBe(true);
      expect(keyMovesFocusOnly(key(k, { metaKey: true }))).toBe(true);
    }
  });
  it('plain arrows and Shift+arrows still select (replace / extend)', () => {
    expect(keyMovesFocusOnly(key('ArrowDown'))).toBe(false);
    expect(keyMovesFocusOnly(key('ArrowDown', { shiftKey: true }))).toBe(false);
    expect(keyMovesFocusOnly(key('ArrowDown', { ctrlKey: true, shiftKey: true }))).toBe(false); // Shift wins: range
    expect(keyMovesFocusOnly(key('a', { ctrlKey: true }))).toBe(false); // Ctrl+A stays select all
  });
  it('Ctrl+Space and ⌘+Space toggle; plain Space (preview) and Shift+Space do not', () => {
    expect(isToggleKey(key(' ', { ctrlKey: true }))).toBe(true);
    expect(isToggleKey(key(' ', { metaKey: true }))).toBe(true);
    expect(isToggleKey(key(' '))).toBe(false);
    expect(isToggleKey(key(' ', { shiftKey: true }))).toBe(false);
    expect(isToggleKey(key('Enter', { ctrlKey: true }))).toBe(false);
  });
});

describe('U1 the key handler', () => {
  const code = src('components/files/FileBrowser.jsx');
  it('leaves the selection alone on focus-only moves and toggles with Ctrl+Space', () => {
    expect(code).toMatch(/else if \(!focusOnly\) \{ setSelected\(new Set\(\[next\.id\]\)\)/);
    expect(code.match(/else if \(!focusOnly\)/g)).toHaveLength(2); // arrows and Home/End
    expect(code).toMatch(/isToggleKey\(e\)\) \{[\s\S]{0,400}toggleSelect\(item\)/);
  });
  it('the Ctrl+Space branch comes before plain Space (preview), which ignores Ctrl/⌘', () => {
    expect(code.indexOf('isToggleKey(e)')).toBeLessThan(code.indexOf("e.key === ' ' && !e.ctrlKey && !e.metaKey"));
  });
  it('announces what Ctrl+Space did in a polite live region', () => {
    expect(code).toMatch(/aria-live="polite"[^>]*>\{liveMsg\}/);
    expect(code).toMatch(/setLiveMsg\(t\('\{n\} selected'/);
  });
  it('a pointer press turns the keyboard focus ring off again', () => {
    expect(code).toMatch(/onPointerDown=\{\(\) => \{ if \(kbNav\) setKbNav\(false\); \}\}/);
    expect(code).toMatch(/kbNav \? 'kbd-nav' : ''/);
  });
});

describe('U1 Enter after moving focus with Ctrl+arrows', () => {
  const a = { id: 'a' }, b = { id: 'b' };
  it('opens the focused item when the keys moved focus off the selection', () => {
    expect(enterTarget(b, new Set(['a']), [a], true)).toBe(b);
  });
  it('otherwise opens the single selected item, or the focused one when nothing is selected', () => {
    expect(enterTarget(b, new Set(['a']), [a], false)).toBe(a); // mouse Ctrl+click left focus elsewhere: as before
    expect(enterTarget(a, new Set(['a']), [a], true)).toBe(a);
    expect(enterTarget(b, new Set(), [], false)).toBe(b);
    expect(enterTarget(a, new Set(['a', 'b']), [a, b], true)).toBe(null); // several selected: nothing to open
  });
});

describe('U1 selection is exposed to screen readers', () => {
  const state = mockState();
  const file = Object.values(state.items).find((i) => i.type === 'file' && !i.trashed);
  const folder = Object.values(state.items).find((i) => i.type === 'folder' && !i.trashed);
  const common = { state, query: '', selectedIds: new Set(), selectionMode: false, onOpen() {}, onContext() {}, onMore() {}, toggleSelect() {}, draggable: false, context: 'browse' };
  it('rows and tiles carry aria-selected true/false', () => {
    for (const sel of [true, false]) {
      const row = render(h(FileRow, { ...common, item: file, columns: ['modified'], selected: sel, focused: false, rowIndex: 2, onRowClick() {}, canDropInto: false }));
      expect(row).toMatch(new RegExp(`role="row"[^>]*aria-selected="${sel}"`));
      const card = render(h(FileCard, { ...common, item: file, selected: sel, focused: false, onClick() {} }));
      expect(card).toMatch(new RegExp(`role="row"[^>]*aria-selected="${sel}"`));
      const tile = render(h(FolderTile, { ...common, item: folder, selected: sel, focused: false, onClick() {}, canDropInto: false }));
      expect(tile).toMatch(new RegExp(`role="row"[^>]*aria-selected="${sel}"`));
    }
  });
  it('list and grids are multi-selectable grids, and the list tells how to select', () => {
    const code = src('components/files/FileBrowser.jsx');
    expect(code.match(/role="grid"[^>]*aria-multiselectable="true"/g)).toHaveLength(3);
    expect(code).toMatch(/aria-activedescendant=/);
    expect(code).toContain('Ctrl+Space to select or deselect');
  });
});

describe('U1 the focused item is visible', () => {
  const css = src('styles/global.css');
  it('after keyboard moves the focused row/tile has a ring, selected or not', () => {
    expect(css).toMatch(/\.browser-body\.kbd-nav:focus-within \.file-row\.focused \{ box-shadow: inset 0 0 0 2px var\(--primary\)/);
    expect(css).toMatch(/\.browser-body\.kbd-nav:focus-within \.file-card\.focused \{ box-shadow: 0 0 0 2px var\(--primary\)/);
    expect(css).toMatch(/\.browser-body\.kbd-nav:focus-within \.folder-tile\.focused,/);
  });
  it('keeps the mouse look: no checkboxes with a fine pointer', () => {
    expect(css).toMatch(/@media \(pointer: fine\) \{[\s\S]{0,200}\.file-row > \.cell-check \{ visibility: hidden/);
  });
});

describe('U1 the new keys are in the shortcuts sheet and Help, translated', () => {
  const rows = SHORTCUT_GROUPS.find(([g]) => g === 'Selection')[1];
  it('lists Ctrl+arrows and Ctrl+Space', () => {
    expect(rows).toContainEqual(['Ctrl + ↑ ↓ ← →', 'Move focus without selecting']);
    expect(rows).toContainEqual(['Ctrl + Space', 'Select or deselect the focused item']);
    const help = src('components/dialogs/MiscDialogs.jsx');
    expect(help).toContain("'Ctrl + ↑ ↓ ← →', 'Ctrl + Space'");
    expect(help).toContain('.slice(0, 14)');
  });
  it('shows ⌃ (not ⌘, which opens Spotlight) for Ctrl+Space on a Mac', () => {
    expect(keyLabel('Ctrl + Space', true)).toBe('⌃ + Space');
    expect(keyLabel('Ctrl + Space', false)).toBe('Ctrl + Space');
    expect(keyLabel('Ctrl + ↑ ↓ ← →', true)).toBe('⌘ + ↑ ↓ ← →');
  });
  it('has Spanish and Filipino text for every new string', () => {
    for (const s of ['Move focus without selecting', 'Select or deselect the focused item',
      'Files. Use arrow keys to move, Ctrl+arrow keys to move without selecting, Ctrl+Space to select or deselect, Enter to open, Shift+F10 for actions.']) {
      expect(es[s], s).toBeTruthy();
      expect(fil[s], s).toBeTruthy();
    }
  });
});
