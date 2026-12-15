// Formula auditing for the Formulas tab: precedents / dependents (tracer arrows), error checking, and Evaluate
// Formula's step-by-step evaluation.
import { parsed, cellName, isErr, formatGeneral, quoteSheet } from './formula';

const sheetIndex = (book, name, si) => (name == null ? si : book.sheets.findIndex((s) => s.name.toUpperCase() === String(name).toUpperCase()));

/** References used by a formula (names resolved), as { si, r1, c1, r2, c2 } with si = -1 for unknown sheets. */
export function formulaRefs(book, si, raw, depth = 0) {
  if (typeof raw !== 'string' || raw[0] !== '=' || depth > 8) return [];
  const ast = parsed(raw.slice(1));
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.t === 'ref') out.push({ si: sheetIndex(book, n.sheet, si), r1: n.r, c1: n.c, r2: n.r, c2: n.c });
    else if (n.t === 'range') out.push({ si: sheetIndex(book, n.sheet, si), r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 });
    else if (n.t === 'spill') out.push({ si: sheetIndex(book, n.sheet, si), r1: n.r, c1: n.c, r2: n.r, c2: n.c }); // A1#: its anchor
    else if (n.t === 'name') { const d = book.names?.[n.v]; if (d) out.push(...formulaRefs(book, si, `=${String(d.ref).replace(/^=/, '')}`, depth + 1)); }
    for (const k of ['a', 'b', 'f']) if (n[k]) walk(n[k]);
    if (n.args) n.args.forEach(walk);
  };
  walk(ast);
  return out;
}

const inRange = (g, si, r, c) => g.si === si && r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

/** Formula cells anywhere in the workbook that refer to (si, r, c). */
export function dependentsOf(book, si, r, c, limit = 500) {
  const out = [];
  book.sheets.forEach((s, fsi) => {
    s.data.forEach((row, rr) => row.forEach((raw, cc) => {
      if (out.length >= limit || typeof raw !== 'string' || raw[0] !== '=') return;
      if (formulaRefs(book, fsi, raw).some((g) => inRange(g, si, r, c))) out.push({ si: fsi, r: rr, c: cc });
    }));
  });
  return out;
}

/** Cells on a sheet whose value is an error, in reading order. */
export function errorCells(engine, s, si, limit = 2000) {
  const out = [];
  s.data.forEach((row, r) => row.forEach((raw, c) => {
    if (out.length >= limit || raw === '' || raw == null) return;
    const v = engine.value(si, r, c);
    if (isErr(v)) out.push({ r, c, code: v.code, raw });
  }));
  return out;
}

/* ---------------- Evaluate Formula ---------------- */

const PREC = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };
const showValue = (v) => {
  if (v == null) return '0';
  if (isErr(v)) return v.code;
  if (typeof v === 'number') return formatGeneral(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object' && v.rows) {
    const cells = v.rows.flat();
    const shown = cells.slice(0, 12).map(showValue).join(',');
    return `{${shown}${cells.length > 12 ? ',…' : ''}}`;
  }
  if (typeof v === 'object') return '#CALC!'; // a LAMBDA that isn't called
  return `"${String(v).replace(/"/g, '""')}"`;
};

/** Formula text for a (partly evaluated) tree; parentheses only where precedence needs them. */
function render(n) {
  if (n.shown != null) return n.shown;
  switch (n.t) {
    case 'num': return formatGeneral(n.v);
    case 'str': return `"${n.v.replace(/"/g, '""')}"`;
    case 'bool': return n.v ? 'TRUE' : 'FALSE';
    case 'err': return n.v.code;
    case 'missing': return '';
    case 'ref': return `${n.sheet ? `${quoteSheet(n.sheet)}!` : ''}${cellName(n.r, n.c)}`;
    case 'range': return `${n.sheet ? `${quoteSheet(n.sheet)}!` : ''}${cellName(n.r1, n.c1)}:${cellName(n.r2, n.c2)}`;
    case 'spill': return `${n.sheet ? `${quoteSheet(n.sheet)}!` : ''}${cellName(n.r, n.c)}#`;
    case 'call': return `${render(n.f)}(${n.args.map(render).join(',')})`;
    case 'name': return n.label || n.v;
    case 'un': return `${n.op}${render(n.a)}`;
    case 'pct': return `${render(n.a)}%`;
    case 'at': return `@${render(n.a)}`;
    case 'union': return `(${n.args.map(render).join(',')})`;
    case 'bin': {
      const wrap = (x, right) => (x.t === 'bin' && !x.shown && (PREC[x.op] < PREC[n.op] || (right && PREC[x.op] === PREC[n.op])) ? `(${render(x)})` : render(x));
      return `${wrap(n.a, false)}${n.op}${wrap(n.b, true)}`;
    }
    case 'fn': return `${n.name}(${n.args.map(render).join(',')})`;
    default: return '';
  }
}

const literalNode = (v) => {
  if (v == null) return { t: 'missing' };
  if (isErr(v)) return { t: 'err', v };
  if (typeof v === 'number') return { t: 'num', v };
  if (typeof v === 'boolean') return { t: 'bool', v };
  if (typeof v === 'string') return { t: 'str', v };
  return null; // a range / array result stays as its expression
};
const atomic = (n) => !n || ['num', 'str', 'bool', 'err', 'missing', 'range'].includes(n.t) || n.shown != null;

/**
 * Evaluate Formula: the formula as text after each step, innermost / leftmost first — references become their
 * values, then operators and functions whose inputs are all values are worked out — ending with the result.
 */
export function evaluationSteps(engine, si, r, c, raw, max = 80) {
  if (typeof raw !== 'string' || raw[0] !== '=') return [];
  const ast = parsed(raw.slice(1));
  if (!ast) return [raw, '#NAME?'];
  let tree = JSON.parse(JSON.stringify(ast, (k, v) => (v && v.code && typeof v.code === 'string' && k === 'v' ? { __err: v.code } : v)));
  // JSON loses FErr instances; put back the originals from the parsed tree by walking both.
  const restore = (copy, orig) => {
    if (!copy || typeof copy !== 'object') return;
    if (copy.t === 'err') copy.v = orig.v;
    if (copy.t === 'name') copy.label = engine.book.names?.[copy.v]?.name; // shown as defined, not upper-cased
    for (const k of ['a', 'b', 'f']) if (copy[k]) restore(copy[k], orig[k]);
    if (copy.args) copy.args.forEach((x, i) => restore(x, orig.args[i]));
  };
  restore(tree, ast);
  const steps = [`=${render(tree)}`];
  const prev = engine.cur;
  engine.cur = { r, c };
  const evalNode = (n) => { try { return engine.eval(n, si); } catch (e) { return isErr(e) ? e : null; } };
  // Find and reduce the first node (depth-first, left to right) whose inputs are already values.
  const reduceOne = (n, parent, key, idx) => {
    if (!n || atomic(n)) return false;
    // LET / LAMBDA and what calls a LAMBDA are worked out as a whole (their names mean nothing outside them).
    // (So are the reference operators: a range's cells, an intersection, a union, @.)
    const whole = n.t === 'call' || n.t === 'union' || n.t === 'at' || (n.t === 'bin' && n.op === ' ') || (n.t === 'fn' && (/^(LET|LAMBDA)$/.test(n.name) || n.args.some((x) => x?.t === 'fn' && x.name === 'LAMBDA')));
    if (whole) {
      const v = evalNode(n);
      const next = literalNode(v) || { ...n, shown: showValue(v) };
      if (!parent) tree = next; else if (key === 'args') parent.args[idx] = next; else parent[key] = next;
      return true;
    }
    const kids = [...(n.a ? [['a', n.a]] : []), ...(n.b ? [['b', n.b]] : []), ...(n.args ? n.args.map((x, i) => ['args', x, i]) : [])];
    for (const [k, child, i] of kids) if (reduceOne(child, n, k, i)) return true;
    const ready = n.t === 'ref' || n.t === 'name' || kids.every(([, child]) => atomic(child));
    if (!ready) return false;
    const v = evalNode(n);
    const lit = literalNode(v && typeof v === 'object' && v.rows && n.t === 'ref' ? v.rows[0][0] : v);
    const next = lit || { ...n, shown: showValue(v) };
    if (!parent) tree = next; else if (key === 'args') parent.args[idx] = next; else parent[key] = next;
    return true;
  };
  for (let i = 0; i < max && !atomic(tree); i++) {
    if (!reduceOne(tree, null)) break;
    const text = `=${render(tree)}`;
    if (text !== steps[steps.length - 1]) steps.push(text);
  }
  engine.cur = prev;
  const final = engine.value(si, r, c);
  const last = showValue(final);
  if (steps[steps.length - 1] !== `=${last}`) steps.push(`=${last}`);
  return steps;
}
