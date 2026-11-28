import { describe, expect, it } from 'vitest';
// @ts-expect-error experimental plain-JS prototype helper
import { aggregateFrameReports, classifyInjectionError } from '../../tools/subframe-prototype/frame-analysis.mjs';

const rep = (status: string, videoCount = 1, videoDetected = true) => ({ status, videoCount, videoDetected });

describe('classifyInjectionError (prototype)', () => {
  it.each([
    ['Cannot access contents of the page. Extension manifest must request permission to access the respective host.', 'permission'],
    ['The extensions gallery cannot be scripted.', 'restricted-url'],
    ['Cannot access contents of url "chrome://settings". Extension manifest must request permission', 'restricted-url'],
    ['No frame with id 5 in tab 1.', 'frame-gone'],
    ['Something odd', 'internal'],
    ['', 'none'],
  ])('%s => %s', (msg, kind) => {
    expect(classifyInjectionError(msg)).toBe(kind);
  });
});

describe('aggregateFrameReports (prototype)', () => {
  it('picks the best frame and flags partial coverage', () => {
    const a = aggregateFrameReports([
      { frameKey: 0, ok: true, report: rep('unknown', 0, false) },
      { frameKey: 3, ok: true, report: rep('partially-compatible') },
      { frameKey: 5, ok: true, report: rep('compatible', 2) },
      { frameKey: 7, ok: false, errorKind: 'permission' },
    ]);
    expect(a.status).toBe('compatible');
    expect(a.bestFrameKey).toBe(5);
    expect(a.videoCount).toBe(3);
    expect(a.partialCoverage).toBe(true);
    expect(a.failuresByKind).toEqual({ permission: 1 });
  });
  it('is unknown without any video and has no partial coverage when all frames work', () => {
    const a = aggregateFrameReports([{ frameKey: 0, ok: true, report: rep('unknown', 0, false) }]);
    expect(a.status).toBe('unknown');
    expect(a.partialCoverage).toBe(false);
  });
  it('contains only opaque frame keys, no URLs or text', () => {
    const a = aggregateFrameReports([{ frameKey: 1, ok: true, report: rep('compatible') }]);
    expect(JSON.stringify(a)).not.toMatch(/http|hostname|cue/i);
  });
});
