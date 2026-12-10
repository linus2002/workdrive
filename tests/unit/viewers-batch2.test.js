import { describe, it, expect } from 'vitest';
import { makeZip } from '../../src/utils/exporters.js';
import { readZipIndex } from '../../src/utils/zip.js';
import { readZipListing, blobReader, urlReader, ZipTooLargeError, MAX_ZIP_WHOLE } from '../../src/components/preview/zipListing.js';
import { waveformAllowed, MAX_WAVEFORM_BYTES } from '../../src/viewing/AudioPlayer.jsx';
import { slideSrc } from '../../src/viewing/Gallery.jsx';

const enc = new TextEncoder();
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** A reader that records every range it was asked for. */
function counting(read) {
  const calls = [];
  const fn = async (s, e) => { calls.push([s, e]); return read(s, e); };
  fn.calls = calls;
  fn.bytes = () => calls.reduce((n, [s, e]) => n + (e - s), 0);
  return fn;
}

describe('zip preview reads only the directory (F8)', () => {
  it('lists the same entries as reading the whole file', async () => {
    const zip = makeZip([{ path: 'a.txt', data: 'hello' }, { path: 'dir/b.txt', data: 'world' }, { path: 'c.bin', data: new Uint8Array(10) }]);
    const whole = readZipIndex(await bytesOf(zip)).map((e) => [e.path, e.size]);
    const listed = (await readZipListing(zip.size, blobReader(zip))).map((e) => [e.path, e.size]);
    expect(listed).toEqual(whole);
  });

  it('reads just the end of a large archive', async () => {
    // Random-ish bytes so the big entry doesn't compress away.
    const big = new Uint8Array(400_000);
    let x = 1;
    for (let i = 0; i < big.length; i++) { x = (x * 1103515245 + 12345) >>> 0; big[i] = x >>> 24; }
    const zip = makeZip([{ path: 'big.bin', data: big }, { path: 'small.txt', data: enc.encode('hi') }]);
    const read = counting(blobReader(zip));
    const list = await readZipListing(zip.size, read);
    expect(list.map((e) => e.path)).toEqual(['big.bin', 'small.txt']);
    expect(read.bytes()).toBeLessThan(70_000);
  });

  it('rejects a directory too big to read', async () => {
    const eocd = new Uint8Array(22);
    const v = new DataView(eocd.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(10, 3, true);
    v.setUint32(12, 100 * 1024 * 1024, true); // directory size
    v.setUint32(16, 0, true);
    await expect(readZipListing(22, blobReader(new Blob([eocd])))).rejects.toBeInstanceOf(ZipTooLargeError);
  });

  it('uses HTTP byte ranges, and refuses a whole large file when ranges are ignored', async () => {
    const zip = makeZip([{ path: 'x.txt', data: 'x' }]);
    const all = await bytesOf(zip);
    const ranged = async (url, opts) => {
      const [, s, e] = /bytes=(\d+)-(\d+)/.exec(opts.headers.Range);
      return { status: 206, ok: true, arrayBuffer: async () => all.slice(Number(s), Number(e) + 1).buffer };
    };
    expect((await readZipListing(zip.size, urlReader('/f', zip.size, ranged))).map((e) => e.path)).toEqual(['x.txt']);

    const noRanges = async () => ({ status: 200, ok: true, arrayBuffer: async () => all.slice().buffer });
    expect((await readZipListing(zip.size, urlReader('/f', zip.size, noRanges))).map((e) => e.path)).toEqual(['x.txt']);
    await expect(urlReader('/f', MAX_ZIP_WHOLE + 1, noRanges)(0, 10)).rejects.toBeInstanceOf(ZipTooLargeError);
  });
});

describe('audio waveform limit (F7)', () => {
  it('decodes only files up to the limit', () => {
    expect(MAX_WAVEFORM_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(waveformAllowed(5 * 1024 * 1024)).toBe(true);
    expect(waveformAllowed(MAX_WAVEFORM_BYTES + 1)).toBe(false);
    expect(waveformAllowed(60 * 1024 * 1024)).toBe(false);
  });
});

describe('image slideshow source (F4)', () => {
  const reg = (map) => ({ get: (id) => map[id] });
  it('uses the image itself, also for a large file on the server', () => {
    const big = { id: 'i1', type: 'file', ext: 'jpg', size: 9 * 1024 * 1024 };
    expect(slideSrc(big, reg({ i1: { blob: null, url: '/api/files/i1/content', remote: true } }))).toBe('/api/files/i1/content');
    expect(slideSrc(big, reg({ i1: { blob: {}, url: 'blob:abc' } }))).toBe('blob:abc');
  });
  it('never invents a placeholder for a real image', () => {
    expect(slideSrc({ id: 'i2', type: 'file', ext: 'png', size: 5_000_000, mime: 'image/png' }, reg({}))).toBe(null);
  });
  it('shows the generated picture of a sample file', () => {
    expect(slideSrc({ id: 'i3', type: 'file', ext: 'png', thumb: 'gen:2' }, reg({}))).toMatch(/^data:image\/svg/);
  });
});
