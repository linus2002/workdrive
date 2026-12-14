// Batch B4, app UI: the selection bar never wraps (U2), and built-in names, chart months and template text follow
// the app's language without rewriting stored data (U5).
import { describe, it, expect, vi, afterAll, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mockState, render } from './helpers.jsx';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { setLanguage, t } from '../../src/i18n/core.js';
import { LABELS, DATA_TEMPLATES, TEMPLATES } from '../../src/data/defaults.js';
import {
  labelName, labelNameToStore, isBuiltinLabelName, localizeDataTemplate, delocalizeDataTemplate, optionLabel, localizeTemplate, tx,
} from '../../src/data/builtinText.js';
import { formatMonth } from '../../src/utils/format.js';
import { formatFieldValue, organizeText } from '../../src/store/selectors.js';

let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
const { default: FileToolbar } = await import('../../src/components/files/FileToolbar.jsx');

const CSS = readFileSync(join(__dirname, '../../src/styles/global.css'), 'utf8');

describe('U2: the selection bar keeps one line', () => {
  const props = (n = 1) => ({
    selectedItems: Array.from({ length: n }, (_, i) => ({ id: `f${i}`, name: `f${i}.txt`, type: 'file' })),
    clearSelection: () => {}, context: 'folder', detailsOpen: true, toggleDetails: () => {}, totalCount: 8, onSelectAll: () => {},
    actions: { menu: () => [{ id: 'share', label: 'Share' }, { id: 'trash', label: 'Move to Trash' }], share() {}, download() {}, move() {}, copy() {}, setFavorite() {}, trash() {} },
    filters: { type: 'all', modified: 'any', owner: 'any' }, setFilters() {}, sort: { key: 'name', dir: 'asc' }, setSort() {}, sortOptions: [{ key: 'name', label: 'Name' }], view: 'list', setView() {},
  });
  beforeAll(() => { drive = { state: { ...mockState(), settings: { language: 'en' } } }; });

  it('puts the action buttons in their own clipped row, with "More actions" outside it', () => {
    const html = render(<FileToolbar {...props()} />);
    const buttons = html.slice(html.indexOf('class="sel-buttons"'), html.indexOf('class="popover-anchor"'));
    for (const l of ['Share', 'Download', 'Move', 'Copy', 'Favorite', 'Move to Trash']) expect(buttons).toContain(`aria-label="${l}"`);
    expect(buttons).not.toContain('More actions');
    expect(html).toMatch(/class="sel-actions"><div class="sel-buttons">[\s\S]*<\/div><div class="popover-anchor"><button[^>]*aria-label="More actions"/);
    // Starts with labels; the fitting effect drops them (then the last buttons) only when they don't fit.
    expect(html).not.toContain('icons-only');
  });

  it('shows the filter bar when nothing is selected', () => {
    const html = render(<FileToolbar {...props(0)} />);
    expect(html).toContain('aria-label="File view options"');
    expect(html).not.toContain('sel-actions');
  });

  it('never lets the actions wrap onto a second line on desktop', () => {
    const rule = (sel) => CSS.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[2] || '';
    expect(rule('.sel-actions')).toContain('flex-wrap: nowrap');
    expect(rule('.sel-buttons')).toMatch(/flex-wrap: nowrap;.*overflow: hidden/);
    expect(CSS).toContain('.file-toolbar.selection-mode.icons-only .sel-buttons .tool-label { display: none; }');
    // The old language-specific guess (labels hidden for es/fil below 1366 px) is replaced by measuring.
    expect(CSS).not.toMatch(/:root\[lang='es'\] \.file-toolbar\.selection-mode \.tool-label/);
  });
});

describe('U5: built-in names in the app language', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });

  it('shows starter labels in Spanish while their names are unchanged', () => {
    const names = LABELS.map((l) => labelName(l));
    expect(names).toEqual(['Confidencial', 'Aprobado', 'Borrador', 'Urgente', 'Para clientes', 'Pendiente de revisión']);
    // An edited name is shown as written; so is any label someone created.
    expect(labelName({ id: 'lb-draft', name: 'Draft v2' })).toBe('Draft v2');
    expect(labelName({ id: 'lb-x', name: 'Draft' })).toBe('Draft');
    expect(isBuiltinLabelName({ id: 'lb-draft', name: 'Draft' })).toBe(true);
  });

  it('keeps the stored English when a translated label name is saved unchanged', () => {
    const draft = LABELS.find((l) => l.id === 'lb-draft');
    expect(labelNameToStore(draft, 'Borrador')).toBe('Draft');
    expect(labelNameToStore(draft, 'Borradores')).toBe('Borradores');
    expect(labelNameToStore({ id: 'lb-draft', name: 'Mine' }, 'Mine')).toBe('Mine');
  });

  it('localizes starter data templates for display and maps edits back to the stored values', () => {
    const inv = DATA_TEMPLATES.find((d) => d.id === 'dt-invoice');
    const shown = localizeDataTemplate(inv);
    expect(shown.name).toBe('Factura');
    expect(shown.description).toBe('Cuentas por pagar y por cobrar.');
    const status = shown.fields.find((f) => f.id === 'f-status');
    expect(status.name).toBe('Estado');
    expect(status.options).toEqual(['Unpaid', 'Paid', 'Overdue']); // the stored values files hold
    expect(status.options.map((o) => optionLabel(status, o))).toEqual(['Pendiente de pago', 'Pagada', 'Vencida']);
    expect(formatFieldValue(status, 'Paid')).toBe('Pagada');
    expect(inv.name).toBe('Invoice'); // nothing stored is rewritten

    // Saved from the Spanish dialog: untouched text goes back to English, edits stay as typed.
    const edited = {
      id: inv.id, name: 'Factura', description: 'Facturas de proveedores',
      fields: shown.fields.map(({ optionLabels, ...f }) => (f.id === 'f-status' ? { ...f, options: ['Pendiente de pago', 'Pagada', 'Vencida', 'Anulada'] } : f.id === 'f-vendor' ? { ...f, name: 'Proveedor principal' } : f)),
    };
    const back = delocalizeDataTemplate(inv, edited);
    expect(back.name).toBe('Invoice');
    expect(back.description).toBe('Facturas de proveedores');
    expect(back.fields.find((f) => f.id === 'f-status').options).toEqual(['Unpaid', 'Paid', 'Overdue', 'Anulada']);
    expect(back.fields.find((f) => f.id === 'f-vendor').name).toBe('Proveedor principal');
    expect(back.fields.find((f) => f.id === 'f-amount').name).toBe('Amount');
    // A template someone made is left alone.
    const own = { id: 'dt-own', name: 'Invoice', fields: [] };
    expect(localizeDataTemplate(own)).toBe(own);
  });

  it('finds labels and fields by their Spanish names too', () => {
    const state = mockState({ org: { labels: LABELS, dataTemplates: DATA_TEMPLATES } });
    const item = { id: 'x', labels: ['lb-confidential'], meta: { templateId: 'dt-invoice', values: { 'f-status': 'Paid' } } };
    const text = organizeText(state, item);
    expect(text).toContain('confidential');
    expect(text).toContain('confidencial');
    expect(text).toContain('factura');
    expect(text).toContain('pagada');
  });

  it('writes "New from template" text in Spanish, from the English each time', () => {
    const letter = localizeTemplate(TEMPLATES.find((x) => x.id === 'tp10'));
    expect(letter.name).toBe('Carta comercial');
    expect(letter.content).toContain('Escribe aquí el motivo de tu carta.');
    expect(letter.content).toContain('Atentamente,');
    expect(letter.content).not.toMatch(/Your Name|Dear Recipient/);
    expect(localizeTemplate(letter).content).toBe(letter.content); // localizing twice changes nothing
    const todo = localizeTemplate(TEMPLATES.find((x) => x.id === 'tp12'));
    expect(todo.sheet[0]).toEqual(['Hecho', 'Tarea', 'Vencimiento', 'Notas']); // "Done" as a column, not the "Listo" button
    const deck = localizeTemplate(TEMPLATES.find((x) => x.id === 'tp7'));
    expect(deck.slides[1]).toEqual({ title: 'El problema', body: '¿Qué problema resolvemos?' });
    expect(TEMPLATES.find((x) => x.id === 'tp10').content).toContain('Your Name');
  });

  it('formats chart months with Intl in the app language', () => {
    const feb = new Date(2026, 1, 28).getTime();
    expect(formatMonth(feb)).toBe(new Intl.DateTimeFormat('es-ES', { month: 'short', year: '2-digit' }).format(feb));
    expect(formatMonth(feb)).toMatch(/^feb/);
  });

  it('falls back to English for context text without an entry', () => {
    expect(tx('Template', 'Some new line')).toBe('Some new line');
    expect(t('Template|Done')).toBe('Hecho');
  });
});

describe('U5: every built-in string has Spanish and Filipino', () => {
  const plain = new Set([...LABELS.map((l) => l.name), ...DATA_TEMPLATES.flatMap((d) => [d.name, d.description, ...d.fields.map((f) => f.name)]),
    ...TEMPLATES.flatMap((x) => [x.name, x.description])]);
  const options = new Set(DATA_TEMPLATES.flatMap((d) => d.fields.flatMap((f) => f.options || [])));
  const lines = new Set();
  const add = (s) => { if (typeof s === 'string' && /[A-Za-z]/.test(s) && !/^(Alex|Sofia|Acme Pharmacy|City Clinic|Software)$/.test(s)) lines.add(s); };
  for (const x of TEMPLATES) {
    (x.content || '').split('\n').forEach(add);
    (x.sheet || []).flat().forEach(add);
    (x.slides || []).forEach((s) => { add(s.title); String(s.body).split('\n').forEach(add); });
  }
  for (const [name, catalog] of [['es', es], ['fil', fil]]) {
    it(`has them all in ${name}.js`, () => {
      const missing = [
        ...[...plain].filter((k) => !(k in catalog)),
        ...[...options].filter((k) => !(`Field option|${k}` in catalog)).map((k) => `Field option|${k}`),
        ...[...lines].filter((k) => !(`Template|${k}` in catalog)).map((k) => `Template|${k}`),
      ];
      expect(missing).toEqual([]);
    });
  }
  it('translates the starter labels into Spanish (not left in English)', () => {
    for (const l of LABELS) expect(es[l.name]).not.toBe(l.name);
  });
});
