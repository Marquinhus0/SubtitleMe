// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isValidDiscoveredMaxTrack,
  MAX_SEGMENT_OFFSET_MS,
  MAX_SEGMENTS_PER_TRACK,
} from '../../apps/chrome-extension/src/content/max-bridge';
import { createPrimeSessionLifecycle } from '../../apps/chrome-extension/src/content/prime-video-main-observer';
import { PrimeVideoTrackBridge } from '../../apps/chrome-extension/src/content/prime-video-bridge';
import { createManagedResourceObserver } from '../../apps/chrome-extension/src/content/main-observer-lifecycle';
import {
  createFetchSubtitleText,
  isRecord,
  isSafeHttpsUrl,
  MAX_SUBTITLE_URL_LENGTH,
  setNativeCaptionSuppressionStyle,
} from '../../apps/chrome-extension/src/content/ott-bridge-utils';

function makeValidMaxTrack(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'en-sub-0',
    language: 'en',
    label: 'English',
    format: 'vtt',
    isForcedNarrative: false,
    isSdh: false,
    urls: ['https://cdn.hbomax.com/subs/en/seg1.vtt'],
    segments: [{ url: 'https://cdn.hbomax.com/subs/en/seg1.vtt', offsetMs: 0 }],
    ...overrides,
  };
}

describe('Sprint 29.4 Hardening — AUD-29.3-01 (Max segments validation)', () => {
  it('accepts valid segments with HTTPS URLs and finite non-negative offsets', () => {
    const track = makeValidMaxTrack({
      urls: [
        'https://cdn.hbomax.com/subs/en/p1.vtt',
        'https://cdn.hbomax.com/subs/en/p2.vtt',
      ],
      segments: [
        { url: 'https://cdn.hbomax.com/subs/en/p1.vtt', offsetMs: 15000 },
        { url: 'https://cdn.hbomax.com/subs/en/p2.vtt', offsetMs: 120500.5 },
      ],
    });
    expect(isValidDiscoveredMaxTrack(track)).toBe(true);
  });

  it('accepts omitted segments (undefined) when urls are valid HTTPS', () => {
    const track = makeValidMaxTrack();
    delete track['segments'];
    expect(isValidDiscoveredMaxTrack(track)).toBe(true);
  });

  it('rejects HTTP URLs in segments or urls', () => {
    expect(
      isValidDiscoveredMaxTrack(
        makeValidMaxTrack({
          segments: [{ url: 'http://cdn.hbomax.com/subs/en/seg1.vtt', offsetMs: 0 }],
        }),
      ),
    ).toBe(false);

    expect(
      isValidDiscoveredMaxTrack(
        makeValidMaxTrack({
          urls: ['http://cdn.hbomax.com/subs/en/seg1.vtt'],
        }),
      ),
    ).toBe(false);
  });

  it('rejects unsafe or malformed URLs in segments (javascript:, file:, data:, invalid)', () => {
    const badUrls = [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/vtt,WEBVTT',
      'https://',
      'not-a-url',
      '',
    ];
    for (const badUrl of badUrls) {
      expect(
        isValidDiscoveredMaxTrack(
          makeValidMaxTrack({
            segments: [{ url: badUrl, offsetMs: 0 }],
          }),
        ),
      ).toBe(false);
    }
  });

  it('rejects NaN, Infinity, -Infinity, negative, and >24h offsetMs', () => {
    const badOffsets = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      MAX_SEGMENT_OFFSET_MS + 1,
    ];
    for (const offsetMs of badOffsets) {
      expect(
        isValidDiscoveredMaxTrack(
          makeValidMaxTrack({
            segments: [{ url: 'https://cdn.hbomax.com/subs/en/seg1.vtt', offsetMs }],
          }),
        ),
      ).toBe(false);
    }
  });

  it('rejects wrong types for segments, segment entries, and offsetMs', () => {
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: null }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: 'invalid' }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: {} }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: [null] }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: ['https://a.com/1.vtt'] }))).toBe(false);
    expect(
      isValidDiscoveredMaxTrack(
        makeValidMaxTrack({
          segments: [{ url: 'https://cdn.hbomax.com/subs/en/seg1.vtt', offsetMs: '0' }],
        }),
      ),
    ).toBe(false);
  });

  it('rejects empty segments array and missing urls array', () => {
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: [] }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ urls: [] }))).toBe(false);
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ urls: undefined }))).toBe(false);
  });

  it('rejects excessively large segment arrays and overly long URLs', () => {
    const tooManySegments = Array.from({ length: MAX_SEGMENTS_PER_TRACK + 1 }, (_, i) => ({
      url: `https://cdn.hbomax.com/subs/en/seg-${i}.vtt`,
      offsetMs: i * 1000,
    }));
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ segments: tooManySegments }))).toBe(false);

    const tooManyUrls = Array.from(
      { length: MAX_SEGMENTS_PER_TRACK + 1 },
      (_, i) => `https://cdn.hbomax.com/subs/en/seg-${i}.vtt`,
    );
    expect(isValidDiscoveredMaxTrack(makeValidMaxTrack({ urls: tooManyUrls }))).toBe(false);

    const overlyLongUrl = `https://cdn.hbomax.com/${'a'.repeat(MAX_SUBTITLE_URL_LENGTH)}`;
    expect(
      isValidDiscoveredMaxTrack(
        makeValidMaxTrack({
          segments: [{ url: overlyLongUrl, offsetMs: 0 }],
        }),
      ),
    ).toBe(false);
  });
});

describe('Sprint 29.4 Hardening — AUD-29.3-02 (Prime Video session lifecycle)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  it('resets session and increments epoch when #dv-web-player is removed, without clearing active session', async () => {
    let resets = 0;
    const state: { lastPayload: string | null } = { lastPayload: null };

    const lifecycle = createPrimeSessionLifecycle({
      doc: document,
      onReset: () => {
        resets += 1;
        state.lastPayload = null;
      },
    });
    lifecycle.start();

    // 1. Player opens
    const player = document.createElement('div');
    player.id = 'dv-web-player';
    document.body.appendChild(player);
    await Promise.resolve();

    expect(lifecycle.isPlayerPresent()).toBe(true);
    const epoch1 = lifecycle.getEpoch();
    state.lastPayload = 'title-A';
    expect(resets).toBe(0);

    // 2. Episode switch inside active #dv-web-player does NOT trigger reset
    const videoEl = document.createElement('video');
    player.appendChild(videoEl);
    await Promise.resolve();
    expect(resets).toBe(0);
    expect(state.lastPayload).toBe('title-A');
    expect(lifecycle.getEpoch()).toBe(epoch1);

    // 3. Stale async response captured at epoch1
    const capturedEpoch = lifecycle.getEpoch();

    // 4. Player closes -> triggers reset + epoch increment
    player.remove();
    await Promise.resolve();

    expect(lifecycle.isPlayerPresent()).toBe(false);
    expect(resets).toBe(1);
    expect(state.lastPayload).toBeNull();
    expect(lifecycle.getEpoch()).toBe(epoch1 + 1);

    // Stale response check rejects old epoch
    expect(capturedEpoch === lifecycle.getEpoch()).toBe(false);

    // 5. Player rebuilds for a new session
    const player2 = document.createElement('div');
    player2.id = 'dv-web-player';
    document.body.appendChild(player2);
    await Promise.resolve();

    expect(lifecycle.isPlayerPresent()).toBe(true);
    expect(resets).toBe(1);
    state.lastPayload = 'title-B';
    expect(state.lastPayload).toBe('title-B');

    lifecycle.stop();
  });

  it('clears PrimeVideoTrackBridge state and suppression style on PRIME_SESSION_RESET message', () => {
    const player = document.createElement('div');
    player.id = 'dv-web-player';
    const video = document.createElement('video');
    player.appendChild(video);
    document.body.appendChild(player);

    const discoveredUpdates: Array<{ titleId: string; trackCount: number }> = [];
    const bridge = new PrimeVideoTrackBridge(video, 'player-1', {
      onTracksDiscovered: (update) => {
        discoveredUpdates.push({ titleId: update.titleId, trackCount: update.tracks.length });
      },
      onTrackCuesLoaded: () => undefined,
    });

    bridge.start();
    bridge.handleDiscoveredPayload({
      titleId: 'ASIN123',
      tracks: [
        {
          id: 'en-sub-0',
          language: 'en',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://dmqdd6hw24ucf.cloudfront.net/en.ttml2',
          format: 'ttml',
        },
      ],
    });
    bridge.setNativeVisualSuppression(true);

    expect(bridge.hasDiscoveredTracks()).toBe(true);
    expect(document.getElementById('subtitleme-prime-native-suppress-style')).not.toBeNull();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          source: 'subtitleme-prime-main',
          type: 'PRIME_SESSION_RESET',
        },
      }),
    );

    expect(bridge.hasDiscoveredTracks()).toBe(false);
    expect(document.getElementById('subtitleme-prime-native-suppress-style')).toBeNull();
    expect(discoveredUpdates).toEqual([
      { titleId: 'ASIN123', trackCount: 1 },
      { titleId: '', trackCount: 0 },
    ]);

    bridge.dispose();
  });
});

describe('Sprint 29.4 Hardening — AUD-29.3-03 (PerformanceObserver bfcache lifecycle)', () => {
  it('disconnects PerformanceObserver on pagehide, ignores post-cleanup callbacks, and reactivates cleanly on pageshow without duplication', () => {
    vi.useFakeTimers();

    const instances: Array<{
      callback: (list: { getEntries: () => Array<{ name: string }> }) => void;
      observeCalls: number;
      disconnectCalls: number;
    }> = [];

    class MockPerformanceObserver {
      private readonly record: {
        callback: (list: { getEntries: () => Array<{ name: string }> }) => void;
        observeCalls: number;
        disconnectCalls: number;
      };

      public constructor(callback: (list: { getEntries: () => Array<{ name: string }> }) => void) {
        this.record = { callback, observeCalls: 0, disconnectCalls: 0 };
        instances.push(this.record);
      }

      public observe(): void {
        this.record.observeCalls += 1;
      }

      public disconnect(): void {
        this.record.disconnectCalls += 1;
      }
    }

    const originalPO = (window as unknown as { PerformanceObserver?: unknown }).PerformanceObserver;
    (window as unknown as { PerformanceObserver?: unknown }).PerformanceObserver = MockPerformanceObserver;

    const observedUrls: string[] = [];
    const receivedMessages: unknown[] = [];
    let intervalTicks = 0;

    try {
      const handle = createManagedResourceObserver({
        win: window,
        onResourceUrl: (url) => observedUrls.push(url),
        onMessage: (event) => receivedMessages.push(event.data),
        onInterval: () => {
          intervalTicks += 1;
        },
        intervalMs: 500,
        seedExisting: () => false,
      });

      handle.activate();
      // Idempotent activate does not duplicate observers or intervals
      handle.activate();

      expect(handle.isActive()).toBe(true);
      expect(instances).toHaveLength(1);
      expect(instances[0]?.observeCalls).toBe(1);
      expect(intervalTicks).toBe(1);

      // Active callback works
      instances[0]?.callback({
        getEntries: () => [{ name: 'https://cdn.example.com/a.mpd' }],
      });
      expect(observedUrls).toEqual(['https://cdn.example.com/a.mpd']);

      // pagehide triggers cleanup
      window.dispatchEvent(new Event('pagehide'));
      expect(handle.isActive()).toBe(false);
      expect(instances[0]?.disconnectCalls).toBe(1);

      // Repeated cleanup is idempotent
      handle.cleanup();
      expect(instances[0]?.disconnectCalls).toBe(1);

      // Callbacks, timers, and messages after cleanup are ignored
      instances[0]?.callback({
        getEntries: () => [{ name: 'https://cdn.example.com/stale.mpd' }],
      });
      vi.advanceTimersByTime(2000);
      window.dispatchEvent(new MessageEvent('message', { data: 'ignored' }));

      expect(observedUrls).toEqual(['https://cdn.example.com/a.mpd']);
      expect(intervalTicks).toBe(1);
      expect(receivedMessages).toHaveLength(0);

      // pageshow (bfcache restore) reactivates cleanly with a fresh observer
      const pageShowEvent = new Event('pageshow') as Event & { persisted: boolean };
      Object.defineProperty(pageShowEvent, 'persisted', { value: true });
      window.dispatchEvent(pageShowEvent);

      expect(handle.isActive()).toBe(true);
      expect(instances).toHaveLength(2);
      expect(instances[1]?.observeCalls).toBe(1);

      // Second pageshow while already active does NOT duplicate
      window.dispatchEvent(pageShowEvent);
      expect(instances).toHaveLength(2);

      instances[1]?.callback({
        getEntries: () => [{ name: 'https://cdn.example.com/b.mpd' }],
      });
      window.dispatchEvent(new MessageEvent('message', { data: 'active-msg' }));
      expect(observedUrls).toEqual([
        'https://cdn.example.com/a.mpd',
        'https://cdn.example.com/b.mpd',
      ]);
      expect(receivedMessages).toEqual(['active-msg']);

      handle.dispose();
      expect(instances[1]?.disconnectCalls).toBe(1);
    } finally {
      (window as unknown as { PerformanceObserver?: unknown }).PerformanceObserver = originalPO;
      vi.useRealTimers();
    }
  });
});

describe('Sprint 29.4 Hardening — AUD-29.3-04 (Shared OTT bridge utils)', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('validates plain records and safe HTTPS URLs', () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);

    expect(isSafeHttpsUrl('https://cdn.example.com/sub.vtt')).toBe(true);
    expect(isSafeHttpsUrl('http://cdn.example.com/sub.vtt')).toBe(false);
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpsUrl(`https://cdn.example.com/${'x'.repeat(MAX_SUBTITLE_URL_LENGTH)}`)).toBe(false);
  });

  it('fetches text with credentials omit and enforces maxBytes limit', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi', { status: 200 }),
    );
    const fetchText = createFetchSubtitleText(100);
    const result = await fetchText('https://cdn.example.com/ok.vtt');
    expect(result).toContain('WEBVTT');
    expect(fetchSpy).toHaveBeenCalledWith('https://cdn.example.com/ok.vtt', {
      credentials: 'omit',
      redirect: 'follow',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('x'.repeat(101), { status: 200 }),
    );
    await expect(fetchText('https://cdn.example.com/large.vtt')).rejects.toThrow(
      /safety size limit/i,
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('fail', { status: 403 }));
    await expect(fetchText('https://cdn.example.com/forbidden.vtt')).rejects.toThrow(/403/);
  });

  it('injects and removes native caption suppression styles idempotently', () => {
    setNativeCaptionSuppressionStyle(document, 'sm-test-style', '.cap { opacity: 0; }', true);
    setNativeCaptionSuppressionStyle(document, 'sm-test-style', '.cap { opacity: 0; }', true);
    expect(document.head.querySelectorAll('#sm-test-style')).toHaveLength(1);

    setNativeCaptionSuppressionStyle(document, 'sm-test-style', '.cap { opacity: 0; }', false);
    setNativeCaptionSuppressionStyle(document, 'sm-test-style', '.cap { opacity: 0; }', false);
    expect(document.getElementById('sm-test-style')).toBeNull();
  });
});
