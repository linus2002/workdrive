// Security headers for the app's own pages and files (index.html, /assets/…, the service worker). Uploaded file
// bytes get their own stricter, sandboxed policy in app.js. `npm run preview:prod` sends these same headers, so a
// change that breaks the app under this policy shows up locally first.
//
// What the policy allows, and why:
//   script-src  cdn.jsdelivr.net + wasm-unsafe-eval   OCR engine (tesseract.js) loads its worker/WebAssembly from there
//   connect-src cdn.jsdelivr.net + Google Fonts      OCR language data; the service worker caches the fonts itself
//   worker-src  blob:                                tesseract starts its worker from a blob; pdf.js worker is same-origin
//   style-src   'unsafe-inline' + Google Fonts css   React style attributes; Poppins/handwriting fonts
//   font-src    fonts.gstatic.com
//   img-src     https: data: blob:                   uploaded files, thumbnails, images in Markdown files
//   frame-src   blob:                                the browser's own PDF viewer shows uploaded PDFs from a blob URL
// Anything new that loads from another site has to be added here.

const csp = (frameAncestors) => [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com https://fonts.gstatic.com blob: data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "frame-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${frameAncestors}`,
].join('; ');

const common = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
};

/** Every app page: may only be shown in a frame by WorkDrive itself. */
export const PAGE_HEADERS = Object.freeze({
  ...common,
  'Content-Security-Policy': csp("'self'"),
  'X-Frame-Options': 'SAMEORIGIN',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
});

/** /embed/… pages, which other sites may show in an iframe. */
export const EMBED_HEADERS = Object.freeze({ ...common, 'Content-Security-Policy': csp('*') });

/** Only sent over HTTPS (browsers ignore it otherwise, and it must never pin plain-HTTP test installs). */
export const HSTS = Object.freeze({ 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' });
