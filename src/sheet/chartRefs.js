/**
 * Chart series kept as Excel keeps them: each series with its own sheet-qualified references (name, categories,
 * values), so a chart can use cells that aren't side by side, or that are on another sheet. A chart object holds
 * `series: [{ val, cat?, nameRef?, name?, kind? }]` (references like "'Q1 Data'!$B$2:$B$6", without "="; `kind`
 * only for a series drawn differently from the chart, as in a combo chart). No browser APIs and explicit import
 * extensions: structure.js (also run by the server) moves these references with their cells.
 */
import { parseRangeName } from './formula.js';

/** Reference keys of a series. */
export const SERIES_REFS = ['val', 'cat', 'nameRef'];

/** Does chart object `o` keep its own series references? */
export const hasSeries = (o) => o?.type === 'chart' && Array.isArray(o.series) && o.series.length > 0;

/** "'Q1 Data'!$A$2:$A$6" → { sheet: 'Q1 Data', g: { r1, c1, r2, c2 } }; null for anything else (#REF!, a name…). */
export function splitRef(ref) {
  const m = /^(?:'((?:[^']|'')+)'|([^'!:[\]]+))!(\$?[A-Z]{1,3}\$?\d{1,7}(?::\$?[A-Z]{1,3}\$?\d{1,7})?)$/i.exec(String(ref ?? '').trim());
  if (!m) return null;
  const g = parseRangeName(m[3].replace(/\$/g, '').toUpperCase());
  if (!g) return null;
  return { sheet: (m[1] ?? m[2]).replace(/''/g, "'"), g };
}

/**
 * Chart object `o` with `fix(formula)` applied to each of its series references (as "=ref", the way formulas are
 * moved on an insert / delete / rename). The same object when nothing changes.
 */
export function mapChartRefs(o, fix) {
  if (!hasSeries(o)) return o;
  let changed = false;
  const series = o.series.map((sr) => {
    let out = sr;
    for (const k of SERIES_REFS) {
      if (typeof sr?.[k] !== 'string' || !sr[k]) continue;
      const nv = String(fix(`=${sr[k]}`)).replace(/^=/, '');
      if (nv !== sr[k]) { out = out === sr ? { ...sr } : out; out[k] = nv; changed = true; }
    }
    return out;
  });
  return changed ? { ...o, series } : o;
}

/** A list of sheet objects with `fix` applied to every chart's series references (the same list when unchanged). */
export function mapObjectsRefs(objects, fix) {
  if (!Array.isArray(objects) || !objects.some(hasSeries)) return objects;
  let changed = false;
  const out = objects.map((o) => { const n = mapChartRefs(o, fix); if (n !== o) changed = true; return n; });
  return changed ? out : objects;
}
