// Restoring (or uploading) a version on a server: the live echo of this tab's own change can arrive before the
// answer to its request, with the versions' contents moved out of the list (stored apart). That is no conflict.
import { describe, it, expect } from 'vitest';
import { __test } from '../../src/store/DriveStore.jsx';
import { asStored, isEcho, hashValue } from '../../src/data/sync/core.js';

const { findClashes, adoptEchoes } = __test;

const v1 = { id: 'v_1', no: 1, at: 1, by: 'u1', size: 20, note: '', mime: 'text/plain', hasBlob: true, stored: true };
const v2light = { id: 'v_2', no: 2, at: 2, by: 'u1', size: 28, note: 'Replaced by upload', mime: 'text/plain', hasBlob: false, stored: true };
// What the browser sends when restoring version 1 of a file at version 2: the current contents become version 2.
const v2sent = { id: 'v_2', no: 2, at: 2, by: 'u1', size: 28, note: 'Replaced by upload', content: 'version TWO\n', html: null, book: null, deck: null, sheet: null, slides: null, dataUrl: null, mime: 'text/plain', hasBlob: false };

const file = (over) => ({ id: 'f1', name: 'report.txt', type: 'file', size: 28, content: 'version TWO\n', version: 2, versions: [v1], modifiedAt: 10, modifiedBy: 'u1', ...over });
const st = (it) => ({ items: { f1: it } });

describe('restoring a version: own change echoed back', () => {
  const base = st(file());
  const mine = st(file({ size: 20, content: 'version ONE\n', version: 3, versions: [v2sent, v1], versionNote: 'Restored from version 1', modifiedAt: 20 }));
  // The server's copy: version 2's contents are kept apart (see externalize on the server).
  const echoed = st({ ...mine.items.f1, versions: [v2light, v1] });

  it('the stored form of the sent list is what the server sends back', () => {
    expect(hashValue(asStored('versions', mine.items.f1.versions))).toBe(hashValue([v2light, v1]));
    expect(isEcho('versions', mine.items.f1.versions, [v2light, v1])).toBe(true);
    // Other fields are compared as they are.
    expect(isEcho('content', 'a', 'a')).toBe(true);
    expect(isEcho('content', 'a', 'b')).toBe(false);
  });

  it('is no clash while the request is in flight', () => {
    expect(findClashes(base, mine, echoed, ['f1'], mine)).toEqual([]);
  });

  it('takes the stored form, so the version list is not sent again', () => {
    const merged = { ...mine.items.f1 };
    const out = adoptEchoes(merged, mine.items.f1, echoed.items.f1);
    expect(out.versions).toBe(echoed.items.f1.versions);
    expect(out.content).toBe('version ONE\n');
    // Changed again since it was sent: left alone.
    const later = { ...merged, versions: [{ ...v2sent, note: 'edited' }, v1] };
    expect(adoptEchoes(later, mine.items.f1, echoed.items.f1)).toBe(later);
  });

  it('someone else really changing the versions meanwhile is still a clash', () => {
    const v9 = { id: 'v_9', no: 3, at: 5, by: 'u2', size: 5, note: 'Their upload', mime: 'text/plain', hasBlob: true, stored: true };
    const theirs = st(file({ size: 5, version: 3, versions: [v9, { ...v2light, id: 'v_2' }, v1], modifiedAt: 15, modifiedBy: 'u2' }));
    const c = findClashes(base, mine, theirs, ['f1'], mine);
    expect(c).toHaveLength(1);
    expect(c[0].fields).toContain('versions');
    // And with nothing of this tab in flight (an edit not yet sent).
    expect(findClashes(base, mine, theirs, ['f1'], null)[0].fields).toContain('versions');
  });

  it('a version whose contents differ from what was sent is not taken for an echo', () => {
    const other = [{ ...v2light, size: 99 }, v1];
    expect(isEcho('versions', mine.items.f1.versions, other)).toBe(false);
    expect(findClashes(base, mine, st({ ...mine.items.f1, versions: other }), ['f1'], mine)[0].fields).toEqual(['versions']);
  });
});
