import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/data/storage/mode.js', async (orig) => ({ ...(await orig()), isServerMode: () => true }));
const { fileStore } = await import('../../src/data/storage/fileStore.js');

const within = (p, ms = 1000) => Promise.race([p.then(() => 'done'), new Promise((r) => setTimeout(() => r('stuck'), ms))]);

describe('server file copies', () => {
  let calls;
  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => { calls.push(`${init?.method || 'GET'} ${url}`); return new Response('{}', { status: 200 }); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('copying an upload onto its own file (id@v9… → id) finishes instead of waiting on itself', async () => {
    expect(await within(fileStore.copy('f_abc@v9123', 'f_abc'))).toBe('done');
    expect(calls).toEqual(['POST /api/files/f_abc/copy']);
    expect(await within(fileStore.settled('f_abc'))).toBe('done');
  });

  it('copying the current bytes to a version key of the same file finishes too', async () => {
    expect(await within(fileStore.copy('f_abc', 'f_abc@v3'))).toBe('done');
  });

  it('a copy between two files runs after the source file\'s earlier change', async () => {
    const first = fileStore.copy('f_src@v2', 'f_src'); // queued on f_src
    const second = fileStore.copy('f_src', 'f_dst'); // must wait for f_src's queue
    expect(await within(Promise.all([first, second]))).toBe('done');
    expect(calls).toEqual(['POST /api/files/f_src/copy', 'POST /api/files/f_dst/copy']);
  });
});
