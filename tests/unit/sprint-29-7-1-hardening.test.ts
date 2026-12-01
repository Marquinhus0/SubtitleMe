// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BoundedFifoSet,
  BoundedLruCache,
  MAX_BRIDGE_CACHE_ENTRIES,
  MAX_SUBTITLE_URL_LENGTH,
  createFetchSubtitleText,
} from '../../apps/chrome-extension/src/content/ott-bridge-utils';
import {
  MAX_MPD_BYTES,
  fetchBoundedMpdText,
} from '../../apps/chrome-extension/src/content/max-main-observer';
import { NetflixTrackBridge } from '../../apps/chrome-extension/src/content/netflix-bridge';

describe('Sprint 29.7.1 — SEC-29.7-01 (Stremio Configure safe DOM construction)', () => {
  it('uses textContent/createElement instead of innerHTML for probe results and neutralizes HTML payloads', () => {
    const source = readFileSync(
      resolve('apps/stremio-addon/src/configure/configure-page.ts'),
      'utf8',
    );
    const probeSectionStart = source.indexOf("getElementById('test-sources-btn')");
    const probeSectionEnd = source.indexOf('async function generateInstallUrls()');
    expect(probeSectionStart).toBeGreaterThan(-1);
    expect(probeSectionEnd).toBeGreaterThan(probeSectionStart);

    const probeSection = source.slice(probeSectionStart, probeSectionEnd);
    expect(probeSection).not.toContain('innerHTML');
    expect(probeSection).toContain('textContent');
    expect(probeSection).toContain('replaceChildren');

    // Verify safe DOM construction neutralizes malicious payload
    const grid = document.createElement('div');
    const maliciousStatus = '<img src=x onerror=alert(1)><script>window.__xss=1</script>';
    const d = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = 'OS v1';
    const detailEl = document.createElement('div');
    detailEl.textContent = '✗ ' + maliciousStatus;
    d.append(strong, detailEl);
    grid.appendChild(d);

    expect(grid.querySelectorAll('img, script')).toHaveLength(0);
    expect(detailEl.textContent).toBe('✗ ' + maliciousStatus);
  });
});

describe('Sprint 29.7.1 — SEC-29.7-02 (Redirect validation & 2 MB streaming MPD cap)', () => {
  it('rejects non-HTTPS initial URLs before calling fetch', async () => {
    const fetchSpy = vi.fn();
    const fetcher = createFetchSubtitleText(1024, fetchSpy);
    await expect(fetcher('http://insecure.example/sub.vtt')).rejects.toThrow(/unsafe/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects responses redirected to non-HTTPS destinations (HTTPS -> HTTP downgrade)', async () => {
    const fakeRes = new Response('WEBVTT\n', { status: 200 });
    Object.defineProperty(fakeRes, 'url', {
      value: 'http://downgraded.example/sub.vtt',
      configurable: true,
    });
    const fetchSpy = vi.fn().mockResolvedValue(fakeRes);
    const fetcher = createFetchSubtitleText(1024, fetchSpy);

    await expect(fetcher('https://cdn.example.com/sub.vtt')).rejects.toThrow(/redirect/i);
  });

  it('supports HTTPS->HTTPS CDN redirects with byte cap under default follow policy and rejects redirects when redirect="error"', async () => {
    const redirectedHttps = new Response('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEdge CDN', {
      status: 200,
    });
    Object.defineProperty(redirectedHttps, 'url', {
      value: 'https://edge-2.cdn.example.com/sub.vtt',
      configurable: true,
    });
    const followFetch = vi.fn().mockResolvedValue(redirectedHttps);
    const followFetcher = createFetchSubtitleText(1024, followFetch);

    const text = await followFetcher('https://edge-1.cdn.example.com/sub.vtt');
    expect(text).toContain('Edge CDN');
    expect(followFetch).toHaveBeenCalledWith('https://edge-1.cdn.example.com/sub.vtt', {
      credentials: 'omit',
      redirect: 'follow',
    });

    const strictFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch (redirect error)'));
    const strictFetcher = createFetchSubtitleText(1024, strictFetch, { redirect: 'error' });
    await expect(strictFetcher('https://edge-1.cdn.example.com/sub.vtt')).rejects.toThrow(
      /redirect/i,
    );
    expect(strictFetch).toHaveBeenCalledWith('https://edge-1.cdn.example.com/sub.vtt', {
      credentials: 'omit',
      redirect: 'error',
    });
  });

  it('fast-rejects MPD manifests exceeding Content-Length > 2 MB without reading body', async () => {
    const res = new Response('small', {
      status: 200,
      headers: { 'content-length': String(MAX_MPD_BYTES + 1) },
    });
    const fetchSpy = vi.fn().mockResolvedValue(res);

    await expect(fetchBoundedMpdText('https://cdn.hbomax.com/manifest.mpd', fetchSpy)).rejects.toThrow(
      /safety size limit/i,
    );
  });

  it('cancels streaming MPD reader immediately when chunks exceed byte cap', async () => {
    let chunksPulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream, { status: 200 });
    const fetchSpy = vi.fn().mockResolvedValue(res);

    await expect(
      fetchBoundedMpdText('https://cdn.hbomax.com/huge.mpd', fetchSpy, 100),
    ).rejects.toThrow(/safety size limit/i);

    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(3);
  });

  it('accepts valid HTTPS MPD manifests within size limit and rejects HTTP errors', async () => {
    const okRes = new Response('<MPD><AdaptationSet /></MPD>', { status: 200 });
    const okFetch = vi.fn().mockResolvedValue(okRes);
    const text = await fetchBoundedMpdText('https://cdn.hbomax.com/valid.mpd', okFetch);
    expect(text).toContain('<MPD>');

    const errFetch = vi.fn().mockResolvedValue(new Response('err', { status: 502 }));
    await expect(fetchBoundedMpdText('https://cdn.hbomax.com/bad.mpd', errFetch)).rejects.toThrow(
      /502/,
    );
  });
});

describe('Sprint 29.7.1 — SEC-29.7-03 (Netflix URL validation)', () => {
  it('accepts valid HTTPS URLs and rejects unsafe/malformed/oversized URLs in NETFLIX_TRACK_URL_RESOLVED', async () => {
    const video = document.createElement('video');
    document.body.appendChild(video);

    const fetchedUrls: string[] = [];
    const bridge = new NetflixTrackBridge(
      video,
      'nf-sec',
      {
        onTracksDiscovered: () => undefined,
        onTrackCuesLoaded: () => undefined,
      },
      async (url) => {
        fetchedUrls.push(url);
        return 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello';
      },
    );

    bridge.start();
    bridge.handleDiscoveredPayload({
      movieId: '800001',
      tracks: [
        {
          id: 'raw-en',
          language: 'en',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          url: null,
          format: 'vtt',
        },
      ],
    });

    const badUrls = [
      'http://nflxvideo.net/en.vtt',
      'javascript:alert(1)',
      'data:text/vtt,WEBVTT',
      'file:///etc/passwd',
      'https://',
      'not-a-url',
      `https://nflxvideo.net/${'a'.repeat(MAX_SUBTITLE_URL_LENGTH)}`,
    ];

    for (const badUrl of badUrls) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          origin: window.location.origin,
          data: {
            source: 'subtitleme-netflix-main',
            type: 'NETFLIX_TRACK_URL_RESOLVED',
            payload: { trackId: 'raw-en', url: badUrl },
          },
        }),
      );
    }

    await Promise.resolve();
    expect(fetchedUrls).toHaveLength(0);

    // Valid HTTPS URL is accepted and fetched
    const validUrl = 'https://ipv4-c001.nflxvideo.net/en.vtt';
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          source: 'subtitleme-netflix-main',
          type: 'NETFLIX_TRACK_URL_RESOLVED',
          payload: { trackId: 'raw-en', url: validUrl },
        },
      }),
    );

    await vi.waitFor(() => {
      expect(fetchedUrls).toEqual([validUrl]);
    });

    bridge.dispose();
    video.remove();
  });
});

describe('Sprint 29.7.1 — ARCH-29.7-01 (Bounded LRU/FIFO caches)', () => {
  it('enforces max capacity (24), evicts LRU entries, and protects actively used entries in long sessions', () => {
    const cache = new BoundedLruCache<string, number>(MAX_BRIDGE_CACHE_ENTRIES);

    // Fill 24 entries
    for (let i = 0; i < MAX_BRIDGE_CACHE_ENTRIES; i += 1) {
      cache.set(`track-${i}`, i);
    }
    expect(cache.size).toBe(24);

    // Promote track-0 and track-1 as active playback tracks
    expect(cache.get('track-0')).toBe(0);
    expect(cache.get('track-1')).toBe(1);

    // Simulate 10 more episodes (20 tracks) while periodically accessing active track-0
    for (let i = 24; i < 44; i += 1) {
      cache.set(`track-${i}`, i);
      cache.get('track-0');
    }

    expect(cache.size).toBe(24);
    expect(cache.has('track-0')).toBe(true); // Active track protected by LRU promotion
    expect(cache.has('track-2')).toBe(false); // Oldest inactive track evicted
  });

  it('bounds BoundedFifoSet to 24 entries and evicts oldest URLs cleanly', () => {
    const set = new BoundedFifoSet<string>(MAX_BRIDGE_CACHE_ENTRIES);
    for (let i = 0; i < 40; i += 1) {
      set.add(`https://cdn.hbomax.com/m-${i}.mpd`);
    }
    expect(set.size).toBe(24);
    expect(set.has('https://cdn.hbomax.com/m-0.mpd')).toBe(false);
    expect(set.has('https://cdn.hbomax.com/m-39.mpd')).toBe(true);
  });
});
