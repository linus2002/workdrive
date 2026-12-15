// Charts and sparklines for the spreadsheet editor, drawn as SVG from a range of cells.
import { getRaw, effFmt } from './workbook';
import { minOf, maxOf } from './formula';
import { display, DATE_FORMATS, isDateCode } from './format';
import { t } from '../i18n/core';

/** Office's default chart colours. */
export const CHART_COLORS = ['#156082', '#E97132', '#196B24', '#0F9ED5', '#A02B93', '#4EA72E', '#7F7F7F', '#FFC000'];

export const CHART_KINDS = {
  column: 'Clustered Column', bar: 'Clustered Bar', line: 'Line', area: 'Area', pie: 'Pie', doughnut: 'Doughnut', scatter: 'Scatter',
};

/**
 * Series from a range, as Excel reads it: a first row of text is the series names, a first column of text is the
 * categories. Values that aren't numbers count as gaps (null).
 */
export function chartData(engine, s, si, g) {
  const val = (r, c) => (getRaw(s, r, c) === '' ? null : engine.value(si, r, c));
  const isText = (v) => v != null && typeof v !== 'number';
  const rows = g.r2 - g.r1 + 1;
  const cols = g.c2 - g.c1 + 1;
  let headRow = false; let headCol = false;
  for (let c = g.c1 + (cols > 1 ? 1 : 0); c <= g.c2; c++) if (isText(val(g.r1, c))) headRow = true;
  for (let r = g.r1 + (rows > 1 ? 1 : 0); r <= g.r2; r++) if (isText(val(r, g.c1))) headCol = true;
  if (cols > 1 && rows > 1 && val(g.r1, g.c1) == null) { headRow = true; headCol = true; }
  // A first column headed like a timeline (Year, Order Date, Month…) is the categories even when it holds numbers.
  if (cols > 1 && rows > 1 && /^([\w-]+\s+)?(timeline|date|time|year|month|quarter|period|week|day)s?$/i.test(String(val(g.r1, g.c1) ?? '').trim())) { headRow = true; headCol = true; }
  // So is a first column of dates (numbers shown with a date format), as in Excel.
  const isDateCell = (r, c) => { const f = effFmt(s, r, c); return typeof val(r, c) === 'number' && (DATE_FORMATS.has(f.nf) || (f.nf === 'custom' && isDateCode(f.code))); };
  if (cols > 1 && !headCol) {
    let dates = 0; let other = 0;
    for (let r = g.r1; r <= g.r2 && r < g.r1 + 500; r++) { if (isDateCell(r, g.c1)) dates++; else if (typeof val(r, g.c1) === 'number') other++; }
    if (dates && !other) headCol = true;
  }
  const r0 = g.r1 + (headRow && rows > 1 ? 1 : 0);
  const c0 = g.c1 + (headCol && cols > 1 ? 1 : 0);
  // Labels are shown with the cell's number format (a date as a date, 1234.5 as "$1,234.50"…).
  const label = (r, c) => {
    const v = val(r, c);
    if (v == null) return '';
    if (typeof v === 'number') { const f = effFmt(s, r, c); return !f.nf || f.nf === 'general' ? String(Number(v.toPrecision(10))) : display(v, f).text; }
    return String(display(v).text);
  };
  const categories = [];
  const catValues = []; // the category cells' own values (scatter charts plot them as X)
  for (let r = r0; r <= g.r2; r++) {
    categories.push(headCol && c0 > g.c1 ? label(r, g.c1) : String(r - r0 + 1));
    const v = headCol && c0 > g.c1 ? val(r, g.c1) : r - r0 + 1;
    catValues.push(typeof v === 'number' ? v : null);
  }
  const series = [];
  for (let c = c0; c <= g.c2 && series.length < 12; c++) {
    const values = [];
    for (let r = r0; r <= g.r2 && values.length < 500; r++) { const v = val(r, c); values.push(typeof v === 'number' && Number.isFinite(v) ? v : null); }
    series.push({ name: headRow && r0 > g.r1 ? label(g.r1, c) : `Series${series.length + 1}`, values });
  }
  // r0 / c0: where values start (after the header row / category column), for exporting real chart references.
  return { categories: categories.slice(0, 500), catValues: catValues.slice(0, 500), series, r0, c0, catCol: headCol && c0 > g.c1 ? g.c1 : null, nameRow: headRow && r0 > g.r1 ? g.r1 : null };
}

/** Excel's Recommended Charts, simplified: a pie for one short series, a line for long ones, columns otherwise. */
export function recommendKind(data) {
  if (data.series.length === 1 && data.categories.length <= 8 && data.series[0].values.every((v) => v == null || v >= 0)) return 'pie';
  if (data.categories.length > 12) return 'line';
  return 'column';
}

/** Round axis bounds and step for [min, max]. */
export function niceScale(min, max, ticks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: 0, hi: 1, step: 0.2 };
  if (min === max) { if (min === 0) return { lo: 0, hi: 1, step: 0.2 }; min = Math.min(0, min); max = Math.max(0, max); } // eslint-disable-line no-param-reassign
  const span = max - min;
  const raw = span / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) || mag * 10;
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}
const fmtTick = (n) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(n / 1e3).toFixed(1)}K`;
  return String(+n.toFixed(2));
};
const trunc = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A whole chart (title, plot, axes, legend) filling w × h. */
export function ChartSvg({ chart, data, w, h, colors = CHART_COLORS }) {
  const kind = chart.kind || 'column';
  const title = chart.title ?? '';
  const pad = 10;
  const titleH = title ? 26 : 6;
  const radial = kind === 'pie' || kind === 'doughnut';
  const legendItems = radial ? data.categories.map((c, i) => ({ name: c, color: colors[i % colors.length] }))
    : data.series.map((s, i) => ({ name: s.name, color: colors[i % colors.length] }));
  const showLegend = chart.legend !== false && (legendItems.length > 1 || radial);
  const legendH = showLegend ? 22 : 0;
  const box = { x: pad, y: titleH, w: Math.max(10, w - pad * 2), h: Math.max(10, h - titleH - legendH - pad) };
  const empty = !data.series.length || data.series.every((s) => s.values.every((v) => v == null));

  let plot = null;
  if (empty) {
    plot = <text x={w / 2} y={h / 2} textAnchor="middle" className="sx-ch-muted">{t('No numbers in the selected data')}</text>;
  } else if (radial) {
    const vals = (data.series[0]?.values || []).map((v) => Math.max(0, v || 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const r = Math.max(4, Math.min(box.w, box.h) / 2 - 4);
    const cx = box.x + box.w / 2; const cy = box.y + box.h / 2;
    const inner = kind === 'doughnut' ? r * 0.55 : 0;
    let a0 = -Math.PI / 2;
    plot = vals.map((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, rad) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
      const full = v / total > 0.9999;
      const d = full
        ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${r * 2} 0 a ${r} ${r} 0 1 0 ${-r * 2} 0${inner ? ` M ${cx - inner} ${cy} a ${inner} ${inner} 0 1 1 ${inner * 2} 0 a ${inner} ${inner} 0 1 1 ${-inner * 2} 0` : ''}`
        : inner
          ? `M ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} L ${p(a1, inner)} A ${inner} ${inner} 0 ${large} 0 ${p(a0, inner)} Z`
          : `M ${cx} ${cy} L ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} Z`;
      const mid = (a0 + a1) / 2;
      const lr = inner ? (r + inner) / 2 : r * 0.62;
      const pct = Math.round((v / total) * 100);
      const out = (
        <g key={i}>
          <path d={d} fill={colors[i % colors.length]} stroke="#fff" strokeWidth="1" fillRule="evenodd"><title>{`${data.categories[i]}: ${v}`}</title></path>
          {pct >= 6 && <text x={cx + lr * Math.cos(mid)} y={cy + lr * Math.sin(mid)} textAnchor="middle" dominantBaseline="central" className="sx-ch-slice">{pct}%</text>}
        </g>
      );
      a0 = a1;
      return out;
    });
  } else {
    const all = data.series.flatMap((s) => s.values).filter((v) => v != null);
    const horizontal = kind === 'bar';
    const scatter = kind === 'scatter';
    const { lo, hi, step } = niceScale(Math.min(0, ...all), Math.max(0, ...all));
    // X values for scatter: the categories when they're numbers, else 1..n.
    const xs = data.categories.map((c, i) => { const v = data.catValues?.[i]; return scatter && v != null ? v : scatter && c !== '' && !Number.isNaN(Number(c)) ? Number(c) : i + 1; });
    const xScale = scatter ? niceScale(minOf(xs), maxOf(xs)) : null;
    const labelW = horizontal ? Math.min(90, 8 + maxOf(data.categories.slice(0, 500).map((c) => trunc(c, 14).length)) * 6) : Math.max(28, 8 + String(fmtTick(hi)).length * 6.5);
    const axisH = 18;
    const pb = { x: box.x + labelW, y: box.y + 4, w: Math.max(10, box.w - labelW - 4), h: Math.max(10, box.h - axisH - 4) };
    const n = data.categories.length || 1;
    const vPos = (v) => (horizontal ? pb.x + ((v - lo) / (hi - lo)) * pb.w : pb.y + pb.h - ((v - lo) / (hi - lo)) * pb.h);
    const grid = [];
    for (let t = lo; t <= hi + step / 2; t += step) {
      const p = vPos(t);
      grid.push(horizontal
        ? <g key={t}><line x1={p} x2={p} y1={pb.y} y2={pb.y + pb.h} className="sx-ch-grid" /><text x={p} y={pb.y + pb.h + 13} textAnchor="middle" className="sx-ch-axis">{fmtTick(t)}</text></g>
        : <g key={t}><line x1={pb.x} x2={pb.x + pb.w} y1={p} y2={p} className="sx-ch-grid" /><text x={pb.x - 5} y={p + 3.5} textAnchor="end" className="sx-ch-axis">{fmtTick(t)}</text></g>);
    }
    const band = (horizontal ? pb.h : pb.w) / n;
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((horizontal ? pb.h : pb.w) / 46))));
    const catLabels = scatter ? (() => {
      const out = [];
      for (let t = xScale.lo; t <= xScale.hi + xScale.step / 2; t += xScale.step) {
        const x = pb.x + ((t - xScale.lo) / (xScale.hi - xScale.lo)) * pb.w;
        out.push(<text key={t} x={x} y={pb.y + pb.h + 13} textAnchor="middle" className="sx-ch-axis">{fmtTick(t)}</text>);
      }
      return out;
    })() : data.categories.map((c, i) => (i % every ? null : horizontal
      ? <text key={i} x={pb.x - 5} y={pb.y + band * (i + 0.5) + 3.5} textAnchor="end" className="sx-ch-axis">{trunc(c, 14)}</text>
      : <text key={i} x={pb.x + band * (i + 0.5)} y={pb.y + pb.h + 13} textAnchor="middle" className="sx-ch-axis">{trunc(c, Math.max(4, Math.floor(band * every / 6)))}</text>));
    const zero = vPos(Math.max(lo, Math.min(hi, 0)));
    const ns = data.series.length;
    let marks;
    if (kind === 'column' || kind === 'bar') {
      const gw = band * 0.72; const bw = gw / ns;
      marks = data.series.map((s, si) => s.values.map((v, i) => {
        if (v == null) return null;
        const p = vPos(v);
        const start = band * i + (band - gw) / 2 + bw * si;
        return horizontal
          ? <rect key={`${si}-${i}`} x={Math.min(p, zero)} y={pb.y + start} width={Math.max(0.5, Math.abs(p - zero))} height={Math.max(0.5, bw - 1)} fill={colors[si % colors.length]}><title>{`${s.name} · ${data.categories[i]}: ${v}`}</title></rect>
          : <rect key={`${si}-${i}`} x={pb.x + start} y={Math.min(p, zero)} width={Math.max(0.5, bw - 1)} height={Math.max(0.5, Math.abs(p - zero))} fill={colors[si % colors.length]}><title>{`${s.name} · ${data.categories[i]}: ${v}`}</title></rect>;
      }));
    } else {
      const xAt = (i) => (scatter ? pb.x + ((xs[i] - xScale.lo) / (xScale.hi - xScale.lo || 1)) * pb.w : pb.x + band * (i + 0.5));
      marks = data.series.map((s, si) => {
        const color = colors[si % colors.length];
        const pts = s.values.map((v, i) => (v == null ? null : [xAt(i), vPos(v)]));
        const segs = [];
        let cur = [];
        for (const p of pts) { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } }
        if (cur.length) segs.push(cur);
        return (
          <g key={si}>
            {kind === 'area' && segs.map((seg, k) => <path key={`a${k}`} d={`M ${seg[0][0]} ${zero} ${seg.map((p) => `L ${p[0]} ${p[1]}`).join(' ')} L ${seg[seg.length - 1][0]} ${zero} Z`} fill={color} opacity="0.55" />)}
            {kind !== 'scatter' && segs.map((seg, k) => <polyline key={`l${k}`} points={seg.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth="2.25" strokeLinejoin="round" />)}
            {(kind === 'scatter' || (kind === 'line' && n <= 40)) && pts.map((p, i) => (p ? <circle key={i} cx={p[0]} cy={p[1]} r={kind === 'scatter' ? 3.5 : 2.6} fill={kind === 'scatter' ? color : '#fff'} stroke={color} strokeWidth="1.5"><title>{`${s.name} · ${data.categories[i]}: ${s.values[i]}`}</title></circle> : null))}
          </g>
        );
      });
    }
    plot = (
      <>
        {grid}
        <line x1={horizontal ? zero : pb.x} x2={horizontal ? zero : pb.x + pb.w} y1={horizontal ? pb.y : zero} y2={horizontal ? pb.y + pb.h : zero} className="sx-ch-zero" />
        {catLabels}
        {marks}
      </>
    );
  }

  // Legend: as many entries as fit on one line.
  let lx = 0;
  const legend = showLegend ? legendItems.map((it, i) => {
    const text = trunc(it.name || '', 16);
    const iw = 14 + text.length * 6.2 + 12;
    if (lx + iw > w - pad * 2) return null;
    const x = lx; lx += iw;
    return <g key={i} transform={`translate(${x},0)`}><rect width="9" height="9" y="-8" fill={it.color} rx="1.5" /><text x="13" className="sx-ch-legend">{text}</text></g>;
  }) : null;

  return (
    <svg className="sx-chart-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${t(CHART_KINDS[kind] || 'Chart')}${title ? `: ${title}` : ''}`}>
      <rect width={w} height={h} className="sx-ch-bg" />
      {title && <text x={w / 2} y={19} textAnchor="middle" className="sx-ch-title">{trunc(title, Math.max(8, Math.floor(w / 8)))}</text>}
      {plot}
      {showLegend && <g transform={`translate(${(w - lx) / 2},${h - 9})`}>{legend}</g>}
    </svg>
  );
}

export const SPARK_KINDS = { line: 'Line', column: 'Column', winloss: 'Win/Loss' };

/** In-cell sparkline: values across w × h. */
export function Sparkline({ kind, values, w, h }) {
  const pts = values.filter((v) => v != null);
  if (!pts.length || w < 6 || h < 6) return null;
  const pad = 2;
  const W = w - pad * 2; const H = h - pad * 2;
  const n = values.length;
  if (kind === 'line') {
    const lo = minOf(pts); const hi = maxOf(pts);
    const y = (v) => pad + H - ((v - lo) / (hi - lo || 1)) * H;
    const x = (i) => pad + (n === 1 ? W / 2 : (i / (n - 1)) * W);
    const line = values.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ');
    const last = values.length - 1 - [...values].reverse().findIndex((v) => v != null);
    return (
      <svg className="sx-spark" width={w} height={h} aria-hidden="true">
        <polyline points={line} fill="none" stroke="#156082" strokeWidth="1.5" strokeLinejoin="round" />
        <circle cx={x(last)} cy={y(values[last])} r="1.8" fill="#E97132" />
      </svg>
    );
  }
  const bw = W / n;
  if (kind === 'winloss') {
    return (
      <svg className="sx-spark" width={w} height={h} aria-hidden="true">
        {values.map((v, i) => (v == null || v === 0 ? null : <rect key={i} x={pad + i * bw + bw * 0.12} y={v > 0 ? pad : pad + H / 2} width={Math.max(1, bw * 0.76)} height={H / 2} fill={v > 0 ? '#156082' : '#C00000'} />))}
      </svg>
    );
  }
  const lo = Math.min(0, ...pts); const hi = Math.max(0, ...pts);
  const y = (v) => pad + H - ((v - lo) / (hi - lo || 1)) * H;
  return (
    <svg className="sx-spark" width={w} height={h} aria-hidden="true">
      {values.map((v, i) => (v == null ? null : <rect key={i} x={pad + i * bw + bw * 0.12} y={Math.min(y(v), y(0))} width={Math.max(1, bw * 0.76)} height={Math.max(0.8, Math.abs(y(v) - y(0)))} fill={v < 0 ? '#C00000' : '#156082'} />))}
    </svg>
  );
}

/** A sparkline's numbers: its range read as one row or one column. */
export function sparkValues(engine, s, si, g) {
  const out = [];
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2 && out.length < 400; c++) {
    if (getRaw(s, r, c) === '') { out.push(null); continue; }
    const v = engine.value(si, r, c);
    out.push(typeof v === 'number' && Number.isFinite(v) ? v : null);
  }
  return out;
}
