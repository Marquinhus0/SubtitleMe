import { describe, expect, it } from 'vitest';
import {
  BoundedTtlCache,
  CompanionSubtitleStore,
  DeadUrlCache,
  HttpCancelledError,
  HttpConnectionError,
  HttpTimeoutError,
  LocalDiscoveryProvider,
  MAX_SOURCE_SUBTITLE_BYTES,
  OpenSubtitlesDiscoveryProvider,
  OpenSubtitlesSourceProvider,
  PayloadTooLargeError,
  ProviderCircuitBreaker,
  SingleflightGroup,
  StremioOpenSubtitlesV3Provider,
  SubtitleDiscoveryOrchestrator,
  SubtitleSyncAddonProvider,
  buildSortedQueryString,
  fetchWithTimeout,
  parseStremioContentId,
  readResponseBytesWithLimit,
  validateCompanionUpload,
} from '../src/index';

const SAMPLE_ACCENTED_SRT = `1\n00:00:01,000 --> 00:00:03,000\nOlá, coração! Café & pão.\n`;

function encodeUtf16LeWithBom(text: string): Uint8Array {
  const buf = Buffer.from(text, 'utf16le');
  const out = new Uint8Array(2 + buf.length);
  out[0] = 0xff;
  out[1] = 0xfe;
  out.set(buf, 2);
  return out;
}

function encodeUtf16BeWithBom(text: string): Uint8Array {
  const le = Buffer.from(text, 'utf16le');
  const out = new Uint8Array(2 + le.length);
  out[0] = 0xfe;
  out[1] = 0xff;
  for (let i = 0; i < le.length; i += 2) {
    out[2 + i] = le[i + 1] ?? 0;
    out[2 + i + 1] = le[i] ?? 0;
  }
  return out;
}

function encodeWindows1252(text: string): Uint8Array {
  // All characters in SAMPLE_ACCENTED_SRT are within Latin-1 / Windows-1252 (code point <= 0xFF)
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function encodeUtf8WithBom(text: string): Uint8Array {
  const utf8 = Buffer.from(text, 'utf-8');
  const out = new Uint8Array(3 + utf8.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(utf8, 3);
  return out;
}

function createChunkedResponse(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
  options?: { errorAfterChunk?: number; onCancel?: () => void; delayMs?: number },
): Response {
  let idx = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (options?.delayMs) {
        await new Promise((r) => setTimeout(r, options.delayMs));
      }
      if (options?.errorAfterChunk !== undefined && idx >= options.errorAfterChunk) {
        controller.error(new Error('Simulated stream interruption'));
        return;
      }
      const next = chunks[idx];
      idx += 1;
      if (!next) {
        controller.close();
        return;
      }
      controller.enqueue(next);
    },
    cancel() {
      options?.onCancel?.();
    },
  });
  return new Response(stream, { status: 200, headers });
}

function mustParseIdentity(
  input: Parameters<typeof parseStremioContentId>[0],
) {
  const parsed = parseStremioContentId(input);
  if (!parsed) throw new Error(`Expected valid Stremio content ID: ${input.id}`);
  return parsed;
}

describe('Sprint 30.1 — Network Reliability & Encoding', () => {
  describe('1. Encoding decoding across external HTTP subtitle providers', () => {
    const encodingCases: Array<{ label: string; bytes: Uint8Array }> = [
      { label: 'UTF-8', bytes: new Uint8Array(Buffer.from(SAMPLE_ACCENTED_SRT, 'utf-8')) },
      { label: 'UTF-8 BOM', bytes: encodeUtf8WithBom(SAMPLE_ACCENTED_SRT) },
      { label: 'UTF-16LE', bytes: encodeUtf16LeWithBom(SAMPLE_ACCENTED_SRT) },
      { label: 'UTF-16BE', bytes: encodeUtf16BeWithBom(SAMPLE_ACCENTED_SRT) },
      { label: 'Windows-1252', bytes: encodeWindows1252(SAMPLE_ACCENTED_SRT) },
    ];

    it.each(encodingCases)(
      'decodes $label accurately in OpenSubtitlesDiscoveryProvider, StremioOpenSubtitlesV3Provider, OpenSubtitlesSourceProvider, and SubtitleSyncAddonProvider',
      async ({ bytes }) => {
        const movieId = mustParseIdentity({ type: 'movie', id: 'tt0133093' });

        // 1. OpenSubtitlesDiscoveryProvider
        const osV1 = new OpenSubtitlesDiscoveryProvider({
          enabled: true,
          apiKey: 'k',
          fetchFn: async (input) => {
            const url = String(input);
            if (url.includes('/subtitles?')) {
              return new Response(
                JSON.stringify({
                  data: [{ attributes: { files: [{ file_id: 77, file_name: 'pt.srt' }] } }],
                }),
                { status: 200 },
              );
            }
            if (url.endsWith('/download')) {
              return new Response(
                JSON.stringify({ link: 'https://downloads.opensubtitles.com/77.srt' }),
                { status: 200 },
              );
            }
            return new Response(new Uint8Array(bytes), { status: 200 });
          },
        });
        const v1Candidates = await osV1.discover(movieId, 'pt-BR');
        const v1Asset = await v1Candidates[0]?.loadAsset();
        expect(v1Asset?.content).toContain('Olá, coração! Café & pão.');
        expect(v1Asset?.content).not.toContain('\uFFFD');

        // 2. StremioOpenSubtitlesV3Provider
        const osV3 = new StremioOpenSubtitlesV3Provider({
          enabled: true,
          fetchFn: async (input) => {
            const url = String(input);
            if (url.endsWith('.json')) {
              return new Response(
                JSON.stringify({
                  subtitles: [{ id: 's1', lang: 'pob', url: 'https://subs5.strem.io/s1.srt' }],
                }),
                { status: 200 },
              );
            }
            return new Response(new Uint8Array(bytes), { status: 200 });
          },
        });
        const v3Candidates = await osV3.discover(movieId, 'pt-BR');
        const v3Asset = await v3Candidates[0]?.loadAsset();
        expect(v3Asset?.content).toContain('Olá, coração! Café & pão.');
        expect(v3Asset?.content).not.toContain('\uFFFD');

        // 3. OpenSubtitlesSourceProvider (legacy source)
        const osLegacy = new OpenSubtitlesSourceProvider({
          enabled: true,
          apiKey: 'k',
          fetchFn: async (input) => {
            const url = String(input);
            if (url.includes('/subtitles?')) {
              return new Response(
                JSON.stringify({
                  data: [{ attributes: { files: [{ file_id: 88, file_name: 'pt.srt' }] } }],
                }),
                { status: 200 },
              );
            }
            if (url.endsWith('/download')) {
              return new Response(
                JSON.stringify({ link: 'https://downloads.opensubtitles.com/88.srt' }),
                { status: 200 },
              );
            }
            return new Response(new Uint8Array(bytes), { status: 200 });
          },
        });
        const legacyAsset = await osLegacy.fetchSubtitle({
          type: 'movie',
          videoId: 'tt0133093',
          language: 'pt-BR',
        });
        expect(legacyAsset?.content).toContain('Olá, coração! Café & pão.');
        expect(legacyAsset?.content).not.toContain('\uFFFD');

        // 4. SubtitleSyncAddonProvider
        const subSync = new SubtitleSyncAddonProvider({
          enabled: true,
          manifestUrl: 'https://subtitlesync.stream/tok/manifest.json',
          fetchFn: async (input) => {
            const url = String(input);
            if (url.endsWith('.json')) {
              return new Response(
                JSON.stringify({
                  subtitles: [
                    {
                      id: '✅ Sincronizada · Movie.WEB-DL',
                      label: '✅ Sincronizada · Movie.WEB-DL',
                      lang: 'pob',
                      url: 'https://subtitlesync.stream/dl/1.srt',
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            return new Response(new Uint8Array(bytes), { status: 200 });
          },
        });
        const syncCandidates = await subSync.discover(movieId, 'pt-BR');
        const syncAsset = await syncCandidates[0]?.loadAsset();
        expect(syncAsset?.content).toContain('Olá, coração! Café & pão.');
        expect(syncAsset?.content).not.toContain('\uFFFD');
      },
    );
  });

  describe('2. Streaming HTTP payload read limit (5 MB default)', () => {
    it('accepts payloads below and exactly at the 5 MB limit', async () => {
      const below = new Uint8Array(1024).fill(65);
      const resBelow = createChunkedResponse([below], { 'Content-Length': '1024' });
      const readBelow = await readResponseBytesWithLimit(resBelow);
      expect(readBelow.byteLength).toBe(1024);

      const exactChunk = new Uint8Array(MAX_SOURCE_SUBTITLE_BYTES).fill(66);
      const resExact = createChunkedResponse([exactChunk]);
      const readExact = await readResponseBytesWithLimit(resExact);
      expect(readExact.byteLength).toBe(MAX_SOURCE_SUBTITLE_BYTES);
    });

    it('rejects payloads above 5 MB immediately via Content-Length and cancels stream', async () => {
      let cancelled = false;
      const res = createChunkedResponse(
        [new Uint8Array(100)],
        { 'Content-Length': String(MAX_SOURCE_SUBTITLE_BYTES + 1) },
        { onCancel: () => { cancelled = true; } },
      );
      await expect(readResponseBytesWithLimit(res)).rejects.toBeInstanceOf(PayloadTooLargeError);
      expect(cancelled).toBe(true);
    });

    it('rejects payloads above limit without Content-Length and with lying smaller Content-Length', async () => {
      let cancelledNoHeader = false;
      const resNoHeader = createChunkedResponse(
        [new Uint8Array(600), new Uint8Array(600)],
        {},
        { onCancel: () => { cancelledNoHeader = true; } },
      );
      await expect(
        readResponseBytesWithLimit(resNoHeader, { maxBytes: 1000 }),
      ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE', maxBytes: 1000 });
      expect(cancelledNoHeader).toBe(true);

      // Lying Content-Length claims 100 bytes, actual stream sends 1200 bytes
      let cancelledLying = false;
      const resLying = createChunkedResponse(
        [new Uint8Array(600), new Uint8Array(600)],
        { 'Content-Length': '100' },
        { onCancel: () => { cancelledLying = true; } },
      );
      await expect(
        readResponseBytesWithLimit(resLying, { maxBytes: 1000 }),
      ).rejects.toBeInstanceOf(PayloadTooLargeError);
      expect(cancelledLying).toBe(true);
    });

    it('handles interrupted streams and caller cancellation during read cleanly', async () => {
      const broken = createChunkedResponse([new Uint8Array(50)], {}, { errorAfterChunk: 1 });
      await expect(readResponseBytesWithLimit(broken, { maxBytes: 1000 })).rejects.toBeInstanceOf(
        HttpConnectionError,
      );

      let cancelled = false;
      const controller = new AbortController();
      const slow = createChunkedResponse(
        [new Uint8Array(10), new Uint8Array(10)],
        {},
        {
          delayMs: 30,
          onCancel: () => {
            cancelled = true;
          },
        },
      );
      setTimeout(() => controller.abort(), 10);
      await expect(
        readResponseBytesWithLimit(slow, { maxBytes: 1000, signal: controller.signal }),
      ).rejects.toBeInstanceOf(HttpCancelledError);
      expect(cancelled).toBe(true);
    });
  });

  describe('3. Timeout, external cancellation, and connection error classification', () => {
    it('classifies normal completion, timeout, external cancel, and connection errors distinctly', async () => {
      // Normal completion
      const okRes = await fetchWithTimeout(
        async () => new Response('ok', { status: 200 }),
        'https://example.test/ok',
        { method: 'GET' },
        { timeoutMs: 200 },
      );
      expect(okRes.status).toBe(200);

      // Timeout
      await expect(
        fetchWithTimeout(
          async (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                reject(err);
              });
            }),
          'https://example.test/slow',
          { method: 'GET' },
          { timeoutMs: 15 },
        ),
      ).rejects.toBeInstanceOf(HttpTimeoutError);

      // External cancellation
      const caller = new AbortController();
      setTimeout(() => caller.abort(), 10);
      await expect(
        fetchWithTimeout(
          async (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                reject(err);
              });
            }),
          'https://example.test/cancel',
          { method: 'GET' },
          { timeoutMs: 500, signal: caller.signal },
        ),
      ).rejects.toBeInstanceOf(HttpCancelledError);

      // Connection error
      await expect(
        fetchWithTimeout(
          async () => {
            throw new TypeError('fetch failed: ECONNREFUSED');
          },
          'https://example.test/down',
          { method: 'GET' },
          { timeoutMs: 200 },
        ),
      ).rejects.toBeInstanceOf(HttpConnectionError);
    });
  });

  describe('4. OpenSubtitles REST v1 deterministic query parameter sorting', () => {
    it('sorts keys alphabetically, preserves special chars and repeated params', () => {
      const qs = buildSortedQueryString([
        ['order_direction', 'desc'],
        ['tag', 'second'],
        ['languages', 'pt-br,en'],
        ['tag', 'first'],
        ['imdb_id', '0133093'],
        ['query', 'hello world & more'],
      ]);
      expect(qs).toBe(
        'imdb_id=0133093&languages=pt-br%2Cen&order_direction=desc&query=hello+world+%26+more&tag=second&tag=first',
      );
    });

    it('emits alphabetically sorted query keys from OpenSubtitlesDiscoveryProvider', async () => {
      const seenUrls: string[] = [];
      const provider = new OpenSubtitlesDiscoveryProvider({
        enabled: true,
        apiKey: 'secret',
        fetchFn: async (input) => {
          seenUrls.push(String(input));
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      });
      const ep = mustParseIdentity({
        type: 'series',
        id: 'tt0903747:1:2',
        extra: { videoHash: '0123456789abcdef' },
      });
      await provider.discover(ep, 'pt-BR');
      expect(seenUrls).toHaveLength(1);
      const queryPart = seenUrls[0]?.split('?')[1] ?? '';
      const keys = Array.from(new URLSearchParams(queryPart).keys());
      expect(keys).toEqual([
        'episode_number',
        'languages',
        'moviehash',
        'order_by',
        'order_direction',
        'parent_imdb_id',
        'season_number',
      ]);
    });
  });

  describe('5. OpenSubtitles v3 strict hash matching (entry.m === "h")', () => {
    it('marks only entry.m === "h" as moviehashMatch, rejecting other m values, missing m, and incomplete entries', async () => {
      const provider = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              subtitles: [
                { id: 'exact-h', lang: 'eng', m: 'h', url: 'https://subs5.strem.io/h.srt' },
                { id: 'type-r', lang: 'eng', m: 'r', url: 'https://subs5.strem.io/r.srt' },
                { id: 'missing-m', lang: 'eng', url: 'https://subs5.strem.io/nom.srt' },
                { id: 'incomplete-no-url', lang: 'eng', m: 'h' },
                { id: 'incomplete-no-lang', m: 'h', url: 'https://subs5.strem.io/nolang.srt' },
                { id: 'insecure-http', lang: 'eng', m: 'h', url: 'http://subs5.strem.io/http.srt' },
              ],
            }),
            { status: 200 },
          ),
      });

      const identity = mustParseIdentity({
        type: 'movie',
        id: 'tt0133093',
        extra: { videoHash: '0123456789abcdef', videoSize: 12345678 },
      });

      const candidates = await provider.discover(identity, 'en');
      expect(candidates.map((c) => c.candidateId)).toEqual([
        'osv3:exact-h',
        'osv3:type-r',
        'osv3:missing-m',
      ]);

      const byId = new Map(candidates.map((c) => [c.candidateId, c]));
      expect(byId.get('osv3:exact-h')?.metadata.moviehashMatch).toBe(true);
      expect(byId.get('osv3:exact-h')?.confidence).toBe('exact');

      expect(byId.get('osv3:type-r')?.metadata.moviehashMatch).toBe(false);
      expect(byId.get('osv3:type-r')?.confidence).toBe('high');

      expect(byId.get('osv3:missing-m')?.metadata.moviehashMatch).toBe(false);
      expect(byId.get('osv3:missing-m')?.confidence).toBe('high');
    });
  });

  describe('6. Singleflight concurrency deduplication & consumer cancellation isolation', () => {
    it('shares identical concurrent work, isolates different keys, clears failed promises, and isolates single-consumer cancellation', async () => {
      const sf = new SingleflightGroup<string>();
      let calls = 0;

      // Identical concurrent calls share 1 execution
      const [r1, r2] = await Promise.all([
        sf.run('p1:tt1:en', async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return 'ok-en';
        }),
        sf.run('p1:tt1:en', async () => {
          calls += 1;
          return 'should-not-run';
        }),
      ]);
      expect(calls).toBe(1);
      expect(r1).toBe('ok-en');
      expect(r2).toBe('ok-en');
      expect(sf.inFlightCount()).toBe(0);

      // Different languages / providers do NOT share
      let otherCalls = 0;
      const [langA, langB, provB] = await Promise.all([
        sf.run('p1:tt1:en', async () => { otherCalls += 1; return 'en'; }),
        sf.run('p1:tt1:pt-BR', async () => { otherCalls += 1; return 'pt-BR'; }),
        sf.run('p2:tt1:en', async () => { otherCalls += 1; return 'p2-en'; }),
      ]);
      expect(otherCalls).toBe(3);
      expect([langA, langB, provB]).toEqual(['en', 'pt-BR', 'p2-en']);

      // Shared failure + removal after failure so next call retries cleanly
      let failAttempts = 0;
      const [f1, f2] = await Promise.allSettled([
        sf.run('fail-key', async () => {
          failAttempts += 1;
          await new Promise((r) => setTimeout(r, 10));
          throw new Error('boom');
        }),
        sf.run('fail-key', async () => {
          failAttempts += 1;
          throw new Error('boom2');
        }),
      ]);
      expect(failAttempts).toBe(1);
      expect(f1.status).toBe('rejected');
      expect(f2.status).toBe('rejected');
      expect(sf.inFlightCount()).toBe(0);

      const recovered = await sf.run('fail-key', async () => 'recovered');
      expect(recovered).toBe('recovered');

      // Cancelling ONE consumer must NOT cancel the shared upstream operation for the second consumer
      const cancelOne = new AbortController();
      setTimeout(() => cancelOne.abort(), 5);
      const [cancelledRes, survivorRes] = await Promise.allSettled([
        sf.run(
          'shared-cancel',
          async () => {
            await new Promise((r) => setTimeout(r, 25));
            return 'survived';
          },
          cancelOne.signal,
        ),
        sf.run('shared-cancel', async () => 'duplicate-unused'),
      ]);
      expect(cancelledRes.status).toBe('rejected');
      if (cancelledRes.status === 'rejected') {
        expect(cancelledRes.reason).toBeInstanceOf(HttpCancelledError);
      }
      expect(survivorRes).toEqual({ status: 'fulfilled', value: 'survived' });
      expect(sf.inFlightCount()).toBe(0);
    });
  });

  describe('7. Short-TTL external search cache & LocalDiscoveryProvider independence', () => {
    it('supports hit, miss, expiration, maxEntries eviction, purgeExpired, and language/provider isolation', () => {
      let now = 1_000;
      const cache = new BoundedTtlCache<string>({
        ttlMs: 500,
        maxEntries: 2,
        nowProvider: () => now,
      });

      expect(cache.get('p1:tt1:en')).toBeUndefined();
      cache.set('p1:tt1:en', 'res-en');
      cache.set('p1:tt1:pt-BR', 'res-pt');
      expect(cache.get('p1:tt1:en')).toBe('res-en');
      expect(cache.get('p1:tt1:pt-BR')).toBe('res-pt');
      expect(cache.get('p2:tt1:en')).toBeUndefined();

      // Exceeding maxEntries evicts LRU ('p1:tt1:en' was accessed before 'p1:tt1:pt-BR')
      cache.set('p2:tt1:en', 'res-p2');
      expect(cache.size()).toBe(2);
      expect(cache.get('p1:tt1:en')).toBeUndefined();
      expect(cache.get('p2:tt1:en')).toBe('res-p2');

      // Expiration + purge
      now += 600;
      expect(cache.purgeExpired()).toBe(2);
      expect(cache.size()).toBe(0);
    });

    it('never caches LocalDiscoveryProvider so uploads/deletions reflect immediately while external provider caches', async () => {
      let now = 10_000;
      let externalSearchCalls = 0;

      const store = new CompanionSubtitleStore();
      const local = new LocalDiscoveryProvider(store);
      const external = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        searchCacheTtlMs: 60_000,
        nowProvider: () => now,
        fetchFn: async () => {
          externalSearchCalls += 1;
          return new Response(
            JSON.stringify({
              subtitles: [{ id: 'ext-1', lang: 'eng', url: 'https://subs5.strem.io/ext-1.srt' }],
            }),
            { status: 200 },
          );
        },
      });

      const orchestrator = new SubtitleDiscoveryOrchestrator([local, external]);
      const movieId = mustParseIdentity({ type: 'movie', id: 'tt0133093' });

      // First discovery: external called once, local empty
      const res1 = await orchestrator.resolveBilingualAssets(movieId, 'en', 'pt-BR');
      expect(res1.status).toBe('incomplete');
      expect(externalSearchCalls).toBe(2); // 1 for 'en', 1 for 'pt-BR' (empty not cached)

      // Upload local EN + PT-BR -> LocalDiscoveryProvider sees them immediately without cache invalidation!
      const upEn = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'en',
        filename: 'en.srt',
        content: SAMPLE_ACCENTED_SRT,
      });
      const upPt = validateCompanionUpload({
        contentId: 'tt0133093',
        language: 'pt-BR',
        filename: 'pt.srt',
        content: SAMPLE_ACCENTED_SRT,
      });
      expect(upEn.ok && upPt.ok).toBe(true);
      if (upEn.ok) store.upsert(upEn.value);
      if (upPt.ok) store.upsert(upPt.value);

      const res2 = await orchestrator.resolveBilingualAssets(movieId, 'en', 'pt-BR');
      expect(res2.status).toBe('resolved');
      expect(res2.primaryProvider).toBe('local-companion-discovery');
      expect(res2.secondaryProvider).toBe('local-companion-discovery');
      // External 'en' hit searchCache (still 2 + 1 for empty pt-BR = 3)
      expect(externalSearchCalls).toBe(3);

      // Delete local PT-BR -> immediately reflected
      store.clear();
      now += 1000;
      const res3 = await orchestrator.resolveBilingualAssets(movieId, 'en', 'pt-BR');
      expect(res3.status).toBe('incomplete');
    });
  });

  describe('8. Dead URL Cache (404, 410, 469 on OSv3, timeout exclusion, expiration, URL isolation)', () => {
    it('caches 404, 410, and 469 without caching timeouts, expires after TTL, and isolates distinct URLs', async () => {
      let now = 1_000;
      const deadCache = new DeadUrlCache({
        ttlMs: 1_000,
        deadStatuses: [404, 410, 469],
        nowProvider: () => now,
      });

      expect(deadCache.markDead('https://subs5.strem.io/404.srt', 404)).toBe(true);
      expect(deadCache.markDead('https://subs5.strem.io/410.srt', 410)).toBe(true);
      expect(deadCache.markDead('https://subs5.strem.io/469.srt', 469)).toBe(true);
      expect(deadCache.markDead('https://subs5.strem.io/503.srt', 503)).toBe(false);

      expect(deadCache.isDead('https://subs5.strem.io/404.srt')).toBe(true);
      expect(deadCache.isDead('https://subs5.strem.io/410.srt')).toBe(true);
      expect(deadCache.isDead('https://subs5.strem.io/469.srt')).toBe(true);
      expect(deadCache.isDead('https://subs5.strem.io/503.srt')).toBe(false);
      expect(deadCache.isDead('https://subs5.strem.io/other.srt')).toBe(false);

      now += 1_500;
      expect(deadCache.isDead('https://subs5.strem.io/404.srt')).toBe(false);
      expect(deadCache.size()).toBe(0);
    });

    it('prevents repeated downloads of 469 URLs in StremioOpenSubtitlesV3Provider while not negative-caching timeouts', async () => {
      let now = 5_000;
      let dl469Calls = 0;
      let dlTimeoutCalls = 0;
      const provider = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        timeoutMs: 20,
        deadUrlCacheTtlMs: 10_000,
        nowProvider: () => now,
        fetchFn: async (input, init) => {
          const url = String(input);
          if (url.endsWith('.json')) {
            return new Response(
              JSON.stringify({
                subtitles: [
                  { id: 'gone', lang: 'eng', url: 'https://subs5.strem.io/gone.srt' },
                  { id: 'slow', lang: 'eng', url: 'https://subs5.strem.io/slow.srt' },
                ],
              }),
              { status: 200 },
            );
          }
          if (url.endsWith('/gone.srt')) {
            dl469Calls += 1;
            return new Response('Gone', { status: 469 });
          }
          if (url.endsWith('/slow.srt')) {
            dlTimeoutCalls += 1;
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('timeout');
                err.name = 'AbortError';
                reject(err);
              });
            });
          }
          return new Response('Not found', { status: 404 });
        },
      });

      const id = mustParseIdentity({ type: 'movie', id: 'tt0133093' });
      const candidates = await provider.discover(id, 'en');
      const gone = candidates.find((c) => c.candidateId === 'osv3:gone');
      const slow = candidates.find((c) => c.candidateId === 'osv3:slow');
      expect(gone).toBeDefined();
      expect(slow).toBeDefined();
      if (!gone || !slow) return;

      // First call hits 469 -> marked dead; second call skips fetch
      expect(await gone.loadAsset()).toBeNull();
      expect(await gone.loadAsset()).toBeNull();
      expect(dl469Calls).toBe(1);
      expect(provider.isUrlMarkedDead('https://subs5.strem.io/gone.srt')).toBe(true);

      // Timeout is NOT negative-cached -> both calls attempt fetch
      expect(await slow.loadAsset()).toBeNull();
      expect(await slow.loadAsset()).toBeNull();
      expect(dlTimeoutCalls).toBe(2);
      expect(provider.isUrlMarkedDead('https://subs5.strem.io/slow.srt')).toBe(false);

      // After TTL expiration, dead URL can be retried
      now += 15_000;
      expect(provider.isUrlMarkedDead('https://subs5.strem.io/gone.srt')).toBe(false);
    });
  });

  describe('9. Per-provider Circuit Breaker (401/403, 429 Retry-After, recovery, credential reset, provider isolation)', () => {
    it('handles 401/403, 429 with and without Retry-After, cooldown recovery, and reset', () => {
      let now = 10_000;
      const cb = new ProviderCircuitBreaker({
        authCooldownMs: 60_000,
        defaultRateLimitCooldownMs: 30_000,
        nowProvider: () => now,
      });

      expect(cb.isOpen()).toBe(false);

      // 401/403 auth failure
      cb.recordAuthFailure();
      expect(cb.getState()).toMatchObject({ open: true, reason: 'auth', retryAfterMs: 60_000 });
      cb.reset();
      expect(cb.isOpen()).toBe(false);

      // 429 with Retry-After seconds
      cb.recordRateLimit('45');
      expect(cb.getState()).toMatchObject({
        open: true,
        reason: 'rate_limit',
        retryAfterMs: 45_000,
      });

      // Recovery after cooldown
      now += 45_000;
      expect(cb.isOpen()).toBe(false);

      // 429 without Retry-After uses conservative default
      cb.recordRateLimit(null);
      expect(cb.getState()).toMatchObject({
        open: true,
        reason: 'rate_limit',
        retryAfterMs: 30_000,
      });
    });

    it('opens circuit on 401/403/429 in OpenSubtitlesDiscoveryProvider, resets on configure(), and isolates other providers', async () => {
      let now = 100_000;
      let osV1Calls = 0;
      let osV1Status = 401;

      const osV1 = new OpenSubtitlesDiscoveryProvider({
        enabled: true,
        apiKey: 'bad-key',
        authCooldownMs: 60_000,
        nowProvider: () => now,
        fetchFn: async (input) => {
          osV1Calls += 1;
          if (osV1Status !== 200) {
            return new Response('Error', {
              status: osV1Status,
              ...(osV1Status === 429 ? { headers: { 'Retry-After': '10' } } : {}),
            });
          }
          if (String(input).includes('/subtitles?')) {
            return new Response(
              JSON.stringify({
                data: [{ attributes: { files: [{ file_id: 1, file_name: 'en.srt' }] } }],
              }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 200 });
        },
      });

      const osV3 = new StremioOpenSubtitlesV3Provider({
        enabled: true,
        nowProvider: () => now,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              subtitles: [{ id: 'ok-v3', lang: 'eng', url: 'https://subs5.strem.io/ok.srt' }],
            }),
            { status: 200 },
          ),
      });

      const movieId = mustParseIdentity({ type: 'movie', id: 'tt0133093' });

      // 401 opens OSv1 circuit -> second call does NOT hit network
      expect(await osV1.discover(movieId, 'en')).toEqual([]);
      expect(osV1.getCircuitBreakerState().open).toBe(true);
      expect(osV1.getCircuitBreakerState().reason).toBe('auth');
      expect(await osV1.discover(movieId, 'en')).toEqual([]);
      expect(osV1Calls).toBe(1);

      // Isolation: OSv3 is completely unaffected!
      expect(osV3.getCircuitBreakerState().open).toBe(false);
      const v3Results = await osV3.discover(movieId, 'en');
      expect(v3Results).toHaveLength(1);

      // Reconfiguring credentials resets OSv1 circuit immediately
      osV1Status = 200;
      osV1.configure({ apiKey: 'new-valid-key' });
      expect(osV1.getCircuitBreakerState().open).toBe(false);
      const recovered = await osV1.discover(movieId, 'en');
      expect(recovered).toHaveLength(1);
      expect(osV1Calls).toBe(2);

      // 429 opens rate_limit circuit for 10s, then recovers automatically after 10s
      osV1.clearSearchCache();
      osV1Status = 429;
      expect(await osV1.discover(movieId, 'pt-BR')).toEqual([]);
      expect(osV1.getCircuitBreakerState()).toMatchObject({ open: true, reason: 'rate_limit' });
      expect(await osV1.discover(movieId, 'pt-BR')).toEqual([]);
      expect(osV1Calls).toBe(3);

      now += 10_000;
      osV1Status = 200;
      expect(osV1.getCircuitBreakerState().open).toBe(false);
      expect(await osV1.discover(movieId, 'pt-BR')).toHaveLength(1);
      expect(osV1Calls).toBe(4);
    });
  });
});
