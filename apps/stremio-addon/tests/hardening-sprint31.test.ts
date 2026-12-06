import { describe, expect, it } from 'vitest';
import {
  BoundedByteTtlCache,
  OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
  OpenSubtitlesDiscoveryProvider,
  STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS,
  StremioOpenSubtitlesV3Provider,
  SubdlDiscoveryProvider,
  SubtitleDiscoveryOrchestrator,
  SubtitleSyncAddonProvider,
  UnsafeUrlError,
  fetchWithStrictAllowlist,
  parseStremioContentId,
  validateAllowedHttpsUrl,
  validateCompanionUpload,
} from '../src/index';

const VALID_SRT = `1
00:00:01,000 --> 00:00:03,000
Hello world!
`;

const VALID_VTT = `WEBVTT

00:00:01.000 --> 00:00:03.000
Hello WebVTT!
`;

const VALID_ASS = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\i1}Hello ASS!{\\i0}
`;

const VALID_SSA = `[Script Info]
ScriptType: v4.00

[V4 Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: Marked=0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello SSA!
`;

function mustId(id: string) {
  const parsed = parseStremioContentId({ type: 'movie', id });
  if (!parsed) throw new Error(`Invalid id ${id}`);
  return parsed;
}

describe('Sprint 31.1 — Hardening (SEC-01 SSRF, PERF-01 Memory Cache, ARCH-01 ASS/SSA Consistency)', () => {
  describe('SEC-01 — SSRF protection across OpenSubtitles v1, OpenSubtitles v3, and SubtitleSync', () => {
    it('enforces exact HTTPS allowlists and blocks HTTP, unauthorized hosts/subdomains, IP literals, userinfo, and non-standard ports', () => {
      // Authorized URLs
      expect(
        validateAllowedHttpsUrl(
          'https://downloads.opensubtitles.com/temp/1.srt?sig=abc&expires=999',
          OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
        ).hostname,
      ).toBe('downloads.opensubtitles.com');
      expect(
        validateAllowedHttpsUrl(
          'https://subs5.strem.io/en/sub.srt',
          STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS,
        ).hostname,
      ).toBe('subs5.strem.io');

      // Blocked vectors
      const badUrls = [
        'http://downloads.opensubtitles.com/1.srt', // HTTP
        'https://evil.example.com/1.srt', // unauthorized host
        'https://evil.opensubtitles.com/1.srt', // unauthorized subdomain
        'https://opensubtitles.com.evil.com/1.srt', // suffix spoof
        'https://127.0.0.1/1.srt', // IPv4 loopback
        'https://169.254.169.254/latest/meta-data/', // cloud metadata IP
        'https://user:pass@downloads.opensubtitles.com/1.srt', // userinfo
        'https://downloads.opensubtitles.com:8443/1.srt', // non-standard port
      ];

      for (const bad of badUrls) {
        expect(() =>
          validateAllowedHttpsUrl(bad, OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS),
        ).toThrow(UnsafeUrlError);
      }

      // Subdomain bypass on strem.io must also fail
      expect(() =>
        validateAllowedHttpsUrl('https://evil.strem.io/1.srt', STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS),
      ).toThrow(UnsafeUrlError);
    });

    it('validates redirect hops, blocks disallowed redirects and excessive chains, strips sensitive headers cross-host, and preserves signed query params', async () => {
      const seenHeaders: Record<string, Record<string, string>> = {};
      const seenUrls: string[] = [];

      const res = await fetchWithStrictAllowlist(
        async (input, init) => {
          const url = String(input);
          seenUrls.push(url);
          const hdrs: Record<string, string> = {};
          if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
            for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
              hdrs[k.toLowerCase()] = v;
            }
          }
          seenHeaders[url] = hdrs;

          if (url.startsWith('https://downloads.opensubtitles.com/step1')) {
            return new Response(null, {
              status: 302,
              headers: {
                Location: 'https://www.opensubtitles.com/final.srt?sig=validSig&expires=123456',
              },
            });
          }
          return new Response(VALID_SRT, { status: 200 });
        },
        'https://downloads.opensubtitles.com/step1?sig=init',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'SubtitleMe',
            Authorization: 'Bearer secret-token',
            'Api-Key': 'secret-key',
          },
        },
        {
          timeoutMs: 5000,
          allowedHosts: OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
          sensitiveHeaders: ['authorization', 'api-key', 'x-api-key', 'cookie'],
        },
      );

      expect(res.status).toBe(200);
      expect(seenUrls[1]).toBe('https://www.opensubtitles.com/final.srt?sig=validSig&expires=123456');
      // Sensitive headers stripped on cross-host redirect
      expect(seenHeaders[seenUrls[1] ?? '']?.authorization).toBeUndefined();
      expect(seenHeaders[seenUrls[1] ?? '']?.['api-key']).toBeUndefined();
      expect(seenHeaders[seenUrls[1] ?? '']?.['user-agent']).toBe('SubtitleMe');

      // Redirect to unauthorized host -> blocked
      await expect(
        fetchWithStrictAllowlist(
          async () =>
            new Response(null, {
              status: 302,
              headers: { Location: 'https://169.254.169.254/secret' },
            }),
          'https://downloads.opensubtitles.com/step1',
          { method: 'GET' },
          { timeoutMs: 5000, allowedHosts: OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS },
        ),
      ).rejects.toThrow(UnsafeUrlError);

      // Excessive redirect chain (> 3 hops) -> blocked
      await expect(
        fetchWithStrictAllowlist(
          async () =>
            new Response(null, {
              status: 302,
              headers: { Location: 'https://downloads.opensubtitles.com/loop' },
            }),
          'https://downloads.opensubtitles.com/loop',
          { method: 'GET' },
          { timeoutMs: 5000, allowedHosts: OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS, maxRedirects: 2 },
        ),
      ).rejects.toThrow(UnsafeUrlError);
    });

    it('blocks unsafe download URLs in OpenSubtitles v1, OpenSubtitles v3, and SubtitleSync without breaking other providers', async () => {
      const movieId = mustId('tt0133093');

      const osV1Unsafe = new OpenSubtitlesDiscoveryProvider({
        enabled: true,
        apiKey: 'os-key',
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles?')) {
            return new Response(
              JSON.stringify({
                data: [{ attributes: { files: [{ file_id: 101, file_name: 'bad.srt' }] } }],
              }),
              { status: 200 },
            );
          }
          if (url.includes('/download')) {
            return new Response(
              JSON.stringify({ link: 'https://evil.opensubtitles.com/steal.srt' }),
              { status: 200 },
            );
          }
          throw new Error('Should never fetch disallowed host');
        },
      });

      const osV3GoodAndBad = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [
                  { id: 'bad-v3', lang: 'eng', url: 'https://evil.strem.io/bad.srt' },
                  { id: 'good-v3', lang: 'eng', url: 'https://subs5.strem.io/good.srt?token=ok' },
                ],
              }),
              { status: 200 },
            );
          }
          if (url === 'https://subs5.strem.io/good.srt?token=ok') {
            return new Response(VALID_SRT, { status: 200 });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        },
      });

      const subSyncUnsafe = new SubtitleSyncAddonProvider({
        enabled: true,
        manifestUrl: 'https://subtitlesync.stream/tok/manifest.json',
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [
                  { id: 'bad-sync', lang: 'eng', url: 'https://evil.subtitlesync.stream/bad.srt' },
                ],
              }),
              { status: 200 },
            );
          }
          throw new Error('Should never fetch unauthorized SubtitleSync download host');
        },
      });

      // OpenSubtitles v1 rejects unauthorized host cleanly with UNSAFE_URL
      const os1Cands = await osV1Unsafe.discover(movieId, 'en');
      expect(os1Cands).toHaveLength(1);
      expect(await os1Cands[0]?.loadAsset()).toBeNull();
      expect(osV1Unsafe.getDiagnostics().lastStatus).toBe('UNSAFE_URL');

      // SubtitleSync rejects unauthorized subdomain cleanly
      const syncCands = await subSyncUnsafe.discover(movieId, 'en');
      expect(syncCands).toHaveLength(1);
      expect(await syncCands[0]?.loadAsset()).toBeNull();

      // Orchestrator falls back cleanly to authorized OpenSubtitles v3 download
      const orch = new SubtitleDiscoveryOrchestrator([osV1Unsafe, subSyncUnsafe, osV3GoodAndBad]);
      const v3Cands = await osV3GoodAndBad.discover(movieId, 'en');
      expect(await v3Cands[0]?.loadAsset()).toBeNull(); // evil.strem.io blocked
      expect((await v3Cands[1]?.loadAsset())?.sourceId).toBe('osv3-good-v3'); // subs5.strem.io succeeds
      expect(orch.getProviders()).toHaveLength(3);
    });
  });

  describe('PERF-01 — BoundedByteTtlCache & provider memory-bounded download caches', () => {
    it('enforces entry count, total byte cap, LRU eviction, TTL expiry, replacement, deletion, oversized skip, and hit stability', () => {
      let now = 1_000;
      const cache = new BoundedByteTtlCache<Uint8Array>({
        ttlMs: 10_000,
        maxEntries: 3,
        maxTotalBytes: 100,
        maxEntryBytes: 60,
        nowProvider: () => now,
      });

      // Buffer & Uint8Array accounting
      expect(cache.set('a', Buffer.alloc(40))).toBe(true);
      expect(cache.set('b', new Uint8Array(40))).toBe(true);
      expect(cache.size()).toBe(2);
      expect(cache.getTotalBytes()).toBe(80);

      // Cache hit refreshes LRU and does NOT change byte accounting
      expect(cache.get('a')?.byteLength).toBe(40);
      expect(cache.getTotalBytes()).toBe(80);

      // Inserting 30 bytes exceeds 100 bytes -> evicts oldest ('b', since 'a' was touched)
      expect(cache.set('c', Buffer.alloc(30))).toBe(true);
      expect(cache.get('b')).toBeUndefined();
      expect(cache.get('a')).toBeDefined();
      expect(cache.getTotalBytes()).toBe(70);

      // Replacement updates byte total accurately
      expect(cache.set('a', Buffer.alloc(50))).toBe(true);
      expect(cache.getTotalBytes()).toBe(80);

      // Entry count cap (maxEntries = 3)
      expect(cache.set('d', Buffer.alloc(10))).toBe(true);
      expect(cache.size()).toBe(3);
      expect(cache.getTotalBytes()).toBe(90);
      expect(cache.set('e', Buffer.alloc(5))).toBe(true);
      expect(cache.size()).toBe(3);

      // Manual delete releases bytes
      expect(cache.delete('e')).toBe(true);
      expect(cache.getTotalBytes()).toBeLessThanOrEqual(85);

      // Oversized individual entry (> maxEntryBytes = 60) is NOT cached
      expect(cache.set('huge', Buffer.alloc(65))).toBe(false);
      expect(cache.get('huge')).toBeUndefined();

      // TTL eviction clears bytes
      now += 10_001;
      expect(cache.size()).toBe(0);
      expect(cache.getTotalBytes()).toBe(0);
    });

    it('processes oversized-for-cache subtitles normally, preserves singleflight under concurrency, and isolates provider caches', async () => {
      const movieId = mustId('tt0133093');
      let downloadCalls = 0;
      const bigSrt = `1\n00:00:01,000 --> 00:00:03,000\n${'X'.repeat(500)}\n`;

      const v3 = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        maxCachedDownloads: 10,
        maxCachedDownloadBytes: 300,
        maxCachedEntryBytes: 200, // bigSrt (~530 bytes) exceeds cache entry cap but is < 5 MB download cap
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [
                  { id: 'big', lang: 'eng', url: 'https://subs5.strem.io/big.srt' },
                  { id: 'small', lang: 'eng', url: 'https://subs5.strem.io/small.srt' },
                ],
              }),
              { status: 200 },
            );
          }
          downloadCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return new Response(url.endsWith('big.srt') ? bigSrt : VALID_SRT, { status: 200 });
        },
      });

      const subdl = new SubdlDiscoveryProvider({
        enabled: true,
        apiKey: 'key',
        maxCachedDownloadBytes: 500,
      });

      const cands = await v3.discover(movieId, 'en');
      // Concurrent download of 'small' -> singleflight deduplicates to 1 HTTP call
      const [s1, s2] = await Promise.all([cands[1]?.loadAsset(), cands[1]?.loadAsset()]);
      expect(s1?.content).toBe(VALID_SRT);
      expect(s2?.content).toBe(VALID_SRT);
      expect(downloadCalls).toBe(1);
      expect(v3.getDownloadCacheStats().entries).toBe(1);
      expect(subdl.getDownloadCacheStats().entries).toBe(0); // Isolated provider caches

      // Oversized-for-cache file ('big') is still returned & usable, but NOT stored in cache
      const bigAsset = await cands[0]?.loadAsset();
      expect(bigAsset?.content).toBe(bigSrt);
      expect(v3.getDownloadCacheStats().entries).toBe(1);
      expect(v3.getDownloadCacheStats().totalBytes).toBeLessThanOrEqual(300);
    });
  });

  describe('ARCH-01 — Consistent SRT/VTT/ASS/SSA validation across Companion & external providers', () => {
    it('validates local Companion uploads for SRT, VTT, ASS, and SSA and rejects mismatches, garbage, unknown formats, and oversized files', () => {
      // Valid SRT, VTT, ASS, SSA
      const rSrt = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'en',
        filename: 'movie.srt',
        content: VALID_SRT,
      });
      expect(rSrt.ok && rSrt.value.format).toBe('srt');

      const rVtt = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'en',
        filename: 'movie.vtt',
        content: VALID_VTT,
      });
      expect(rVtt.ok && rVtt.value.format).toBe('vtt');

      const rAss = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'en',
        filename: 'movie.ass',
        content: VALID_ASS,
      });
      expect(rAss.ok && rAss.value.format).toBe('ass');

      const rSsa = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'en',
        filename: 'movie.ssa',
        content: VALID_SSA,
      });
      expect(rSsa.ok && rSsa.value.format).toBe('ssa');

      // Mismatched extension vs content
      expect(
        validateCompanionUpload({
          contentId: 'tt0133093',
          language: 'en',
          filename: 'spoofed.ass',
          content: VALID_SRT,
        }).ok,
      ).toBe(false);

      expect(
        validateCompanionUpload({
          contentId: 'tt0133093',
          language: 'en',
          filename: 'spoofed.srt',
          content: VALID_ASS,
        }).ok,
      ).toBe(false);

      // Valid extension with arbitrary invalid content
      expect(
        validateCompanionUpload({
          contentId: 'tt0133093',
          language: 'en',
          filename: 'garbage.ass',
          content: 'just random text with no ASS structure',
        }).ok,
      ).toBe(false);

      // Unknown extension
      expect(
        validateCompanionUpload({
          contentId: 'tt0133093',
          language: 'en',
          filename: 'notes.txt',
          content: VALID_SRT,
        }).ok,
      ).toBe(false);

      // Oversized file -> HTTP 413
      const oversized = validateCompanionUpload(
        {
          contentId: 'tt0133093',
          language: 'en',
          filename: 'big.ass',
          content: VALID_ASS,
        },
        32,
      );
      expect(oversized.ok).toBe(false);
      if (!oversized.ok) {
        expect(oversized.statusCode).toBe(413);
      }
    });

    it('detects valid ASS/SSA structurally in OpenSubtitles v1, OpenSubtitles v3, and SubtitleSync and rejects arbitrary content', async () => {
      const movieId = mustId('tt0133093');

      const osV1Real = new OpenSubtitlesDiscoveryProvider({
        enabled: true,
        apiKey: 'os-key',
        fetchFn: async (input, init) => {
          const url = String(input);
          if (url.includes('/subtitles?')) {
            return new Response(
              JSON.stringify({
                data: [
                  { attributes: { files: [{ file_id: 1, file_name: 'mislabeled.srt' }] } },
                  { attributes: { files: [{ file_id: 2, file_name: 'garbage.ass' }] } },
                ],
              }),
              { status: 200 },
            );
          }
          if (url.endsWith('/download')) {
            const payload = JSON.parse(String(init?.body ?? '{}')) as { file_id?: number };
            const link =
              payload.file_id === 1
                ? 'https://downloads.opensubtitles.com/1.srt'
                : 'https://downloads.opensubtitles.com/2.ass';
            return new Response(JSON.stringify({ link }), { status: 200 });
          }
          if (url.endsWith('/1.srt')) {
            // Structural ASS content served even with .srt filename -> detected as 'ass'
            return new Response(VALID_ASS, { status: 200 });
          }
          return new Response('not a real subtitle', { status: 200 });
        },
      });

      const os1Cands = await osV1Real.discover(movieId, 'en');
      const assAsset = await os1Cands[0]?.loadAsset();
      expect(assAsset?.format).toBe('ass');
      expect(await os1Cands[1]?.loadAsset()).toBeNull();

      // OpenSubtitles v3 with SSA content
      const osV3 = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [{ id: 'ssa-1', lang: 'eng', url: 'https://subs5.strem.io/track.ssa' }],
              }),
              { status: 200 },
            );
          }
          return new Response(VALID_SSA, { status: 200 });
        },
      });
      const v3Cands = await osV3.discover(movieId, 'en');
      expect((await v3Cands[0]?.loadAsset())?.format).toBe('ssa');

      // SubtitleSync with ASS content
      const subSync = new SubtitleSyncAddonProvider({
        enabled: true,
        manifestUrl: 'https://subtitlesync.stream/tok/manifest.json',
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/subtitles/')) {
            return new Response(
              JSON.stringify({
                subtitles: [{ id: 'ass-sync', lang: 'eng', url: 'https://subtitlesync.stream/dl/1.ass' }],
              }),
              { status: 200 },
            );
          }
          return new Response(VALID_ASS, { status: 200 });
        },
      });
      const syncCands = await subSync.discover(movieId, 'en');
      expect((await syncCands[0]?.loadAsset())?.format).toBe('ass');
    });
  });
});
