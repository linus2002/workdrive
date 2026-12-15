// Editable charts and SmartArt on slides (Chart Design and SmartArt Design tabs).
//   chart shape:    { kind: 'chart', chart: { kind, title, legend }, data: 'CSV text', palette, png? }
//   smartart shape: { kind: 'smartart', layout, items: [text], png? }
// They are drawn live; `png` is a picture of them kept for .pptx files.
import { useMemo, useState } from 'react';
import { Shell, parseChartData, smartArt, SMARTART } from '../editor/insertTools';
import { ChartSvg, CHART_KINDS, CHART_COLORS } from '../sheet/charts';
import { t } from '../i18n/core';

export const CHART_SAMPLE_CSV = 'Category, Series 1, Series 2, Series 3\nCategory 1, 4.3, 2.4, 2\nCategory 2, 2.5, 4.4, 2\nCategory 3, 3.5, 1.8, 3\nCategory 4, 4.5, 2.8, 5';
export const CHART_SVG_CSS = `.sx-chart-svg{font-family:Aptos,Calibri,'Segoe UI',Arial,sans-serif}.sx-ch-bg{fill:transparent}.sx-ch-title{font-size:14px;font-weight:600;fill:#404040}
.sx-ch-axis{font-size:10.5px;fill:#595959}.sx-ch-grid{stroke:#e6e6e6;stroke-width:1}.sx-ch-zero{stroke:#bfbfbf;stroke-width:1}
.sx-ch-legend{font-size:11px;fill:#404040}.sx-ch-slice{font-size:10.5px;font-weight:600;fill:#fff}.sx-ch-muted{font-size:12px;fill:#808080}
.pp-chart svg,.pp-smartart svg{width:100%;height:100%;display:block}`;

const shade = (hex, k) => {
  const n = parseInt(String(hex).slice(1), 16);
  const ch = (s) => { const v = (n >> s) & 255; return Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k)); };
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
export const CHART_PALETTES = { colorful: 'Colorful', mono1: 'Monochromatic: Accent 1', mono2: 'Monochromatic: Accent 2', gray: 'Grayscale' };
export function paletteColors(key, theme) {
  if (key === 'mono1' || key === 'mono2') { const a = key === 'mono1' ? theme.accent : theme.accent2; return [-0.3, 0, 0.3, 0.55, -0.5, 0.75, 0.15, -0.15].map((k) => shade(a, k)); }
  if (key === 'gray') return ['#404040', '#7F7F7F', '#A6A6A6', '#262626', '#BFBFBF', '#595959', '#D9D9D9', '#0D0D0D'];
  return [theme.accent, theme.accent2, ...CHART_COLORS.slice(2)];
}
/** Swap rows and columns of the chart's data (Switch Row/Column). */
export function transposeCsv(csv) {
  const rows = String(csv || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(/[,\t]/).map((c) => c.trim()));
  const n = Math.max(0, ...rows.map((r) => r.length));
  return Array.from({ length: n }, (_, c) => rows.map((r) => r[c] ?? '').join(', ')).join('\n');
}

/** Charts are drawn at a smaller size and scaled up, so their text is readable on a slide. */
const CHART_K = 1.7;
export function ChartView({ s, theme }) {
  const data = useMemo(() => parseChartData(s.data), [s.data]);
  return (
    <div className="pp-chart" style={{ position: 'absolute', inset: 0 }}>
      <ChartSvg chart={s.chart || { kind: 'column' }} data={data} w={Math.max(40, s.w / CHART_K)} h={Math.max(40, s.h / CHART_K)} colors={paletteColors(s.palette, theme)} />
    </div>
  );
}
export function SmartArtView({ s }) {
  const art = useMemo(() => smartArt(s.layout || 'process', s.items || []), [s.layout, JSON.stringify(s.items)]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="pp-smartart" style={{ position: 'absolute', inset: 0 }}>{art.el}</div>;
}
/** The picture kept for .pptx (charts and SmartArt are written as pictures). */
export function graphicElement(s, theme) {
  if (s.kind === 'chart') { const w = Math.max(40, s.w / CHART_K); const h = Math.max(40, s.h / CHART_K); return { el: <ChartSvg chart={s.chart || { kind: 'column' }} data={parseChartData(s.data)} w={w} h={h} colors={paletteColors(s.palette, theme)} />, w, h }; }
  const art = smartArt(s.layout || 'process', s.items || []);
  return { el: art.el, w: art.w, h: art.h };
}

/** Chart Design → Edit Data / Change Chart Type: the data as rows of text, with a live preview. */
export function ChartDataDialog({ shape, theme, onOk, onCancel, insert }) {
  const [kind, setKind] = useState(shape?.chart?.kind || 'column');
  const [title, setTitle] = useState(shape?.chart?.title ?? 'Chart Title');
  const [text, setText] = useState(shape?.data ?? CHART_SAMPLE_CSV);
  const data = useMemo(() => parseChartData(text), [text]);
  return (
    <Shell title={insert ? t('Insert Chart') : t('Edit Data')} width={760} onCancel={onCancel} okLabel={insert ? t('Insert') : t('OK')} okDisabled={!data.series.length}
      onOk={() => onOk({ chart: { ...(shape?.chart || {}), kind, title }, data: text })}>
      <div className="pp-chart-dlg">
        <div className="pp-dlg-col">
          <label className="wd-dlg-field">{t('Chart type')}
            <select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(CHART_KINDS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
          </label>
          <label className="wd-dlg-field">{t('Chart title')} <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="wd-dlg-field">{t('Data (first row: series names; first column: categories)')}
            <textarea className="input mono" rows={9} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          </label>
        </div>
        <div className="pp-chart-preview" aria-label={t('Preview')}><ChartSvg chart={{ kind, title, legend: shape?.chart?.legend }} data={data} w={340} h={240} colors={paletteColors(shape?.palette, theme)} /></div>
      </div>
    </Shell>
  );
}

/** SmartArt Design → Text Pane: one line per shape. */
export function SmartArtTextDialog({ shape, onOk, onCancel }) {
  const [layout, setLayout] = useState(shape.layout || 'process');
  const [text, setText] = useState((shape.items || []).join('\n'));
  const items = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12);
  const art = useMemo(() => smartArt(layout, items), [layout, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Shell title={t('Type your text here')} width={720} onCancel={onCancel} okDisabled={!items.length} onOk={() => onOk({ layout, items })}>
      <div className="pp-chart-dlg">
        <div className="pp-dlg-col">
          <label className="wd-dlg-field">{t('Layout')}
            <select value={layout} onChange={(e) => setLayout(e.target.value)}>{Object.entries(SMARTART).map(([k, v]) => <option key={k} value={k}>{t(v.label)}</option>)}</select>
          </label>
          <label className="wd-dlg-field">{t('Text (one line per shape)')}<textarea className="input" rows={9} value={text} onChange={(e) => setText(e.target.value)} /></label>
        </div>
        <div className="pp-chart-preview pp-smartart" aria-label={t('Preview')}>{art.el}</div>
      </div>
    </Shell>
  );
}
