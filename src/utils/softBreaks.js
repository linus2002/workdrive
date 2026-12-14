import { createElement, Fragment } from 'react';

const LONG = 24; // a word longer than this with no other break chance (a path, a long file name) may break at . / _

/** Where a word may wrap: after "@" in an email address; in a long word, after "/", "_" or ".". */
function breakAfter(word) {
  if (word.includes('@')) return /(?<=@)/;
  if (word.length > LONG) return /(?<=[/_.])/;
  return null;
}

/**
 * Text with line-break chances (<wbr>) where a narrow column should wrap it: an email address as "maria@" /
 * "example.com" instead of "maria@example.c" / "om", a long path after its slashes. Ordinary words and file names
 * still wrap at their spaces. CSS (overflow-wrap) breaks inside a part only when even that part doesn't fit.
 */
export function softBreaks(text) {
  const s = text == null ? '' : String(text);
  if (!s.includes('@') && !s.split(/\s+/).some((w) => w.length > LONG)) return s;
  const out = [];
  s.split(/(\s+)/).forEach((word) => {
    const at = /\S/.test(word) ? breakAfter(word) : null;
    if (!at) { out.push(word); return; }
    const parts = word.split(at);
    parts.forEach((p, i) => { out.push(p); if (i < parts.length - 1) out.push(createElement('wbr')); });
  });
  return out.map((x, i) => createElement(Fragment, { key: i }, x));
}
