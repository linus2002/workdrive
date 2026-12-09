import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const SRC = join(__dirname, '../../src');

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'i18n') sourceFiles(p, out); } else if (/\.(js|jsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** The text of a JS string literal body (between its quotes), with escapes resolved. */
export function unescapeJs(body) {
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, e) => {
    if (e[0] === 'u') return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ''), 16));
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '' }[e] ?? e;
  });
}

/** Keys of literal t('…') / t("…") / t(`…`) calls (template literals only without ${…}). */
export function literalKeys(code) {
  const keys = [];
  const re = /(?<![\w$.])t\(\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)"|`((?:\\[\s\S]|[^`\\$])*)`)\s*[,)]/g;
  for (const m of code.matchAll(re)) keys.push(unescapeJs(m[1] ?? m[2] ?? m[3]));
  return keys;
}

describe('translation key scanner', () => {
  it('reads escaped quotes and both quote styles', () => {
    expect(literalKeys("t('Can\\'t open') + t(\"Say \\\"hi\\\"\") + t(`Plain`)")).toEqual(["Can't open", 'Say "hi"', 'Plain']);
  });
  it('skips non-literal and interpolated arguments, and other functions ending in t', () => {
    expect(literalKeys('t(label); t(`a ${b}`); split(\'x\'); set(\'y\'); obj.t(\'z\')')).toEqual([]);
  });
  it('keeps text with braces, plurals and vars', () => {
    expect(literalKeys("t('{n, plural, one {# item} other {# items}}', { n })")).toEqual(['{n, plural, one {# item} other {# items}}']);
  });
});

describe('translation catalogs', () => {
  // Read the catalogs and the code as they are now (other changes add keys too), not a fixed list.
  const used = new Map(); // key -> first file using it
  for (const f of sourceFiles(SRC)) {
    for (const k of literalKeys(readFileSync(f, 'utf8'))) if (!used.has(k)) used.set(k, relative(SRC, f));
  }
  it('finds the keys used in the app', () => {
    expect(used.size).toBeGreaterThan(1000);
  });
  for (const [name, catalog] of [['es', es], ['fil', fil]]) {
    it(`has every literal t('…') key in ${name}.js`, () => {
      const missing = [...used].filter(([k]) => !Object.prototype.hasOwnProperty.call(catalog, k)).map(([k, file]) => `${file}: ${k}`);
      expect(missing).toEqual([]);
    });
  }
});
