// Copies the OCR engine (Tesseract.js worker + WebAssembly core) and the English language data from node_modules
// into public/ocr, so text recognition works on an intranet or offline (no CDN). Runs before dev and build.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'public', 'ocr');
fs.mkdirSync(out, { recursive: true });
const copy = (from, to = path.basename(from)) => {
  const src = path.join(root, 'node_modules', from);
  const dst = path.join(out, to);
  if (fs.existsSync(dst) && fs.statSync(dst).size === fs.statSync(src).size) return;
  fs.copyFileSync(src, dst);
};
copy('tesseract.js/dist/worker.min.js');
for (const f of fs.readdirSync(path.join(root, 'node_modules', 'tesseract.js-core'))) {
  if (/^tesseract-core.*\.(js|wasm)$/.test(f)) copy(`tesseract.js-core/${f}`);
}
copy('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
