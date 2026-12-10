// Large co-editing changes move their embedded pictures to the media store once: pictures that can't be stored
// (too small to move, or refused by the store) are not tried again, so sending never loops.
import { describe, it, expect } from 'vitest';
import { bigDataUrls, moveDataUrls } from '../../src/slides/collab';

const MIN = 20000;
const big = (c) => `data:image/png;base64,${c.repeat(MIN)}`;
const small = 'data:image/png;base64,AAAA';
const deck = () => ({
  slides: [
    { id: 's1', shapes: [{ id: 'a', kind: 'image', src: big('A') }, { id: 'b', kind: 'image', src: small }] },
    { id: 's2', shapes: [{ id: 'c', kind: 'media', src: 'wdmedia:abcd1234', poster: big('P') }] },
  ],
  master: { shapes: [{ id: 'm', kind: 'image', src: big('M') }] },
});

describe('moving embedded pictures before a large change is sent', () => {
  it('finds only the big data: URLs (slides and master), not small ones or stored media', () => {
    const found = bigDataUrls(deck(), MIN, new Set()).map(([x, k]) => `${x.id}.${k}`);
    expect(found).toEqual(['a.src', 'c.poster', 'm.src']);
  });

  it('moves what the store accepts', async () => {
    const d = deck();
    let n = 0;
    const moved = await moveDataUrls(d, async () => { n += 1; return `wdmedia:ref${n}xx`; }, MIN, new Set());
    expect(moved).toBe(3);
    expect(d.slides[0].shapes[0].src).toBe('wdmedia:ref1xx');
    expect(d.slides[0].shapes[1].src).toBe(small);
    expect(d.master.shapes[0].src).toBe('wdmedia:ref3xx');
    expect(bigDataUrls(d, MIN, new Set())).toHaveLength(0);
  });

  it('a refused or failing store leaves the pictures and marks them, so nothing is tried again', async () => {
    const d = deck();
    const skip = new Set();
    let calls = 0;
    const store = async (src) => { calls += 1; if (calls === 1) throw new Error('full'); return src; };
    expect(await moveDataUrls(d, store, MIN, skip)).toBe(0);
    expect(calls).toBe(3);
    expect(d.slides[0].shapes[0].src).toBe(big('A'));
    // the check before sending now finds nothing to move: the change is sent as it is (no loop)
    expect(bigDataUrls(d, MIN, skip)).toHaveLength(0);
    expect(await moveDataUrls(d, store, MIN, skip)).toBe(0);
    expect(calls).toBe(3);
  });
});
