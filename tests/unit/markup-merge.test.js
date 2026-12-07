import { describe, it, expect } from 'vitest';
import { mergeMarks } from '../../src/viewing/annotations';

const m = (id, text = id) => ({ id, kind: 'note', text });

describe('saving markup alongside a colleague', () => {
  it('keeps their new marks and applies mine', () => {
    const base = [m('a'), m('b'), m('c')];
    const mine = [m('a', 'edited by me'), m('c'), m('mine')]; // I changed a, deleted b, added "mine"
    const current = [m('a'), m('b'), m('c', 'edited by them'), m('theirs')]; // they changed c, added "theirs"
    expect(mergeMarks(base, mine, current)).toEqual([m('a', 'edited by me'), m('c', 'edited by them'), m('theirs'), m('mine')]);
  });
  it("doesn't bring back a mark the colleague deleted", () => {
    expect(mergeMarks([m('a'), m('b')], [m('a'), m('b')], [m('a')])).toEqual([m('a')]);
  });
});
