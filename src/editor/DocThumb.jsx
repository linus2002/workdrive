// The first page of a rich document, drawn with its real formatting (tables, pictures, colours, fonts, page
// margins and design) and scaled down to fit a grid card. Loaded on demand, so the file list doesn't carry the
// document code until a card needs it.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { splitDoc, sanitizeHtml, pageInches, marginsOf, columnStyle, numberingCss, PAGE_CSS } from './richText';
import { designVars, designClass } from './design';

const PX_PER_IN = 96;
const MAX_BLOCKS = 60; // more than a page's worth: the rest is never visible in a card

let cssAdded = false;
function addPageCss() {
  if (cssAdded || typeof document === 'undefined') return;
  cssAdded = true;
  if (document.getElementById('wd-thumb-css')) return;
  const s = document.createElement('style');
  s.id = 'wd-thumb-css';
  s.textContent = PAGE_CSS;
  document.head.appendChild(s);
}

/** The stored document → what one card needs: page setup, the opening blocks (cleaned) and their numbering CSS. */
const prepared = new Map();
function prepare(html) {
  const hit = prepared.get(html);
  if (hit) return hit;
  const d = splitDoc(String(html));
  const tpl = document.createElement('template');
  tpl.innerHTML = sanitizeHtml(d.body);
  // Only the opening blocks: a card shows part of page 1, and long documents would make every card heavy.
  // A page break ends page 1: nothing after it shows.
  const brk = tpl.content.querySelector(':scope > .page-break');
  if (brk) { while (brk.nextSibling) brk.nextSibling.remove(); brk.remove(); }
  while (tpl.content.childNodes.length > MAX_BLOCKS) tpl.content.lastChild.remove();
  const out = { setup: d.setup, body: tpl.innerHTML, numCss: numberingCss(tpl.content) };
  prepared.set(html, out);
  if (prepared.size > 200) prepared.delete(prepared.keys().next().value);
  return out;
}

export default function DocThumb({ html }) {
  addPageCss();
  const { setup, body, numCss } = useMemo(() => prepare(html), [html]);
  const pin = pageInches(setup);
  const mar = marginsOf(setup);
  const pw = pin.w * PX_PER_IN;
  const box = useRef(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = () => setScale(el.clientWidth / pw);
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pw]);
  return (
    <div className="tp-page tp-rich" ref={box} aria-hidden="true" inert="">
      <div className="tp-rich-page" style={{ width: `${pw}px`, minHeight: `${pin.h * PX_PER_IN}px`, transform: `scale(${scale})`, padding: `${mar[0]}in ${mar[1]}in ${mar[2]}in ${mar[3]}in`, ...designVars(setup.design, setup.text), ...(setup.design.pageColor ? { backgroundColor: setup.design.pageColor } : {}) }}>
        {numCss && <style>{numCss}</style>}
        <div className={`wd-body ${designClass(setup.design)}`} style={columnStyle(setup)} dangerouslySetInnerHTML={{ __html: body }} />
      </div>
    </div>
  );
}
