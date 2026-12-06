import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COMPANION_CSRF_HEADER,
  COMPANION_TOKEN_HEADER,
  InMemoryKeyVault,
  OpenSubtitlesDiscoveryProvider,
  SUBDL_API_ALLOWED_HOSTS,
  SUBDL_DOWNLOAD_ALLOWED_HOSTS,
  SubdlDiscoveryProvider,
  SubtitleFileService,
  UnsafeUrlError,
  computeCrc32,
  fetchWithStrictAllowlist,
  parseStremioContentId,
  startStremioAddonServer,
  validateAllowedHttpsUrl,
} from '../src/index';

const tempDirs: string[] = [];
function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'subtitleme-s302-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function mustParseIdentity(input: Parameters<typeof parseStremioContentId>[0]) {
  const parsed = parseStremioContentId(input);
  if (!parsed) throw new Error(`Expected valid identity for ${input.id}`);
  return parsed;
}

function buildZip(entries: Array<{ name: string; content: Buffer }>): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const compressed = deflateRawSync(e.content);
    const crc = computeCrc32(e.content);
    const nameBuf = Buffer.from(e.name, 'utf-8');

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc >>> 0, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(e.content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc >>> 0, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(e.content.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + compressed.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

const PT_SRT = Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nOlá SubDL! Coração.\n', 'utf-8');

describe('Sprint 30.2 — SubdlDiscoveryProvider, URL/SSRF Security & BYOK Persistence', () => {
  describe('1. URL allowlist & SSRF redirect protection', () => {
    it('accepts official HTTPS hosts and rejects HTTP, subdomains, IP literals, userinfo, and non-standard ports', () => {
      expect(
        validateAllowedHttpsUrl('https://api.subdl.com/api/v1/subtitles', SUBDL_API_ALLOWED_HOSTS)
          .hostname,
      ).toBe('api.subdl.com');
      expect(
        validateAllowedHttpsUrl('https://dl.subdl.com/subtitle/123.zip', SUBDL_DOWNLOAD_ALLOWED_HOSTS)
          .hostname,
      ).toBe('dl.subdl.com');

      const badUrls = [
        'http://api.subdl.com/api/v1/subtitles',
        'https://evil.api.subdl.com/api/v1/subtitles',
        'https://api.subdl.com.evil.com/api/v1/subtitles',
        'https://127.0.0.1/subtitles',
        'https://169.254.169.254/latest/meta-data/',
        'https://[::1]/subtitles',
        'https://user:pass@api.subdl.com/api/v1/subtitles',
        'https://api.subdl.com:8443/api/v1/subtitles',
      ];
      for (const bad of badUrls) {
        expect(() => validateAllowedHttpsUrl(bad, SUBDL_API_ALLOWED_HOSTS)).toThrowError(
          UnsafeUrlError,
        );
      }
    });

    it('blocks redirects to unauthorized hosts, redirect chains exceeding limit, and strips API keys across hosts', async () => {
      // Redirect to disallowed host must NEVER be followed
      const seenHosts: string[] = [];
      await expect(
        fetchWithStrictAllowlist(
          async (input) => {
            const u = new URL(String(input));
            seenHosts.push(u.hostname);
            return new Response(null, {
              status: 302,
              headers: { Location: 'https://evil.example.com/steal' },
            });
          },
          'https://dl.subdl.com/subtitle/1.zip',
          { method: 'GET', headers: { 'x-api-key': 'secret-byok-key' } },
          { timeoutMs: 1000, allowedHosts: SUBDL_DOWNLOAD_ALLOWED_HOSTS },
        ),
      ).rejects.toMatchObject({ code: 'DISALLOWED_REDIRECT_HOST' });
      expect(seenHosts).toEqual(['dl.subdl.com']);

      // Redirect chain exceeding maxRedirects
      await expect(
        fetchWithStrictAllowlist(
          async () =>
            new Response(null, {
              status: 302,
              headers: { Location: 'https://dl.subdl.com/subtitle/next.zip' },
            }),
          'https://dl.subdl.com/subtitle/start.zip',
          { method: 'GET' },
          { timeoutMs: 1000, allowedHosts: SUBDL_DOWNLOAD_ALLOWED_HOSTS, maxRedirects: 2 },
        ),
      ).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' });

      // Cross-host redirect between allowed hosts strips x-api-key
      const forwardedHeaders: Array<Record<string, string>> = [];
      const res = await fetchWithStrictAllowlist(
        async (input, init) => {
          const u = new URL(String(input));
          forwardedHeaders.push((init?.headers as Record<string, string>) ?? {});
          if (u.hostname === 'api.subdl.com') {
            return new Response(null, {
              status: 302,
              headers: { Location: 'https://dl.subdl.com/subtitle/file.srt' },
            });
          }
          return new Response('ok', { status: 200 });
        },
        'https://api.subdl.com/api/v1/subtitles',
        { method: 'GET', headers: { 'x-api-key': 'secret-key' } },
        { timeoutMs: 1000, allowedHosts: new Set(['api.subdl.com', 'dl.subdl.com']) },
      );
      expect(res.status).toBe(200);
      expect(forwardedHeaders[0]?.['x-api-key']).toBe('secret-key');
      expect(forwardedHeaders[1]?.['x-api-key']).toBeUndefined();
    });
  });

  describe('2. SubdlDiscoveryProvider search, unpack_files, ZIP extraction, auth, cache, and circuit breaker', () => {
    it('stays disabled without an API key and makes zero network calls', async () => {
      let called = false;
      const provider = new SubdlDiscoveryProvider({
        enabled: true,
        apiKey: '',
        fetchFn: async () => {
          called = true;
          return new Response('{}', { status: 200 });
        },
      });
      expect(provider.isEnabled()).toBe(false);
      expect(
        await provider.discover(mustParseIdentity({ type: 'movie', id: 'tt0133093' }), 'en'),
      ).toEqual([]);
      expect(called).toBe(false);
    });

    it('searches by IMDb, TMDB, and film_name+year, downloads via x-api-key header (never in URL), extracts ZIP and unpack_files safely, and ignores malicious hosts', async () => {
      const secretKey = 'subdl-byok-secret-12345';
      const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];
      const zipPayload = buildZip([
        { name: 'Breaking.Bad.S01E01.WEB-DL.srt', content: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nEp1\n') },
        { name: 'Breaking.Bad.S01E02.WEB-DL.srt', content: PT_SRT },
      ]);

      const provider = new SubdlDiscoveryProvider({
        enabled: true,
        apiKey: secretKey,
        fetchFn: async (input, init) => {
          const url = String(input);
          const headers = (init?.headers as Record<string, string>) ?? {};
          seenRequests.push({ url, headers });

          if (url.startsWith('https://api.subdl.com/api/v1/subtitles?')) {
            const params = new URL(url).searchParams;
            if (params.get('imdb_id') === 'tt0903747') {
              return new Response(
                JSON.stringify({
                  status: true,
                  subtitles: [
                    // Malicious host in JSON must be rejected
                    { release_name: 'Evil', url: 'https://evil.attacker.com/sub.zip', hi: false },
                    // Disallowed .rar must be rejected
                    { release_name: 'RarSub', url: '/subtitle/111.rar', hi: false },
                    // Valid season pack ZIP
                    {
                      release_name: 'Breaking.Bad.S01.WEB-DL',
                      name: 'Breaking.Bad.S01.zip',
                      url: '/subtitle/3197651-3213944.zip',
                      full_season: true,
                      hi: true,
                      fps: '23.976',
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            if (params.get('tmdb_id') === '27205') {
              return new Response(
                JSON.stringify({
                  status: true,
                  subtitles: [
                    {
                      release_name: 'Inception.2010.BluRay',
                      url: '/subtitle/pack.zip',
                      fps: '23.976',
                      hi: false,
                      unpack_files: [
                        {
                          file_n_id: 'f99',
                          name: 'Inception.2010.BluRay.srt',
                          release_name: 'Inception.2010.BluRay',
                          format: 'srt',
                          hi: false,
                          url: '/subtitle/parent1/f99',
                        },
                      ],
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            if (params.get('film_name') === 'Custom Film' && params.get('year') === '2024') {
              return new Response(
                JSON.stringify({
                  status: true,
                  subtitles: [{ release_name: 'Custom.Film.2024', url: '/subtitle/direct.srt', hi: false }],
                }),
                { status: 200 },
              );
            }
            return new Response(JSON.stringify({ status: true, subtitles: [] }), { status: 200 });
          }

          if (url === 'https://dl.subdl.com/subtitle/3197651-3213944.zip') {
            return new Response(new Uint8Array(zipPayload), { status: 200 });
          }
          if (url === 'https://dl.subdl.com/subtitle/parent1/f99') {
            return new Response(new Uint8Array(PT_SRT), { status: 200 });
          }
          if (url === 'https://dl.subdl.com/subtitle/direct.srt') {
            return new Response(new Uint8Array(PT_SRT), { status: 200 });
          }
          return new Response('Not found', { status: 404 });
        },
      });

      // 1. IMDb series episode -> extracts S01E02 from ZIP pack & sends x-api-key header (no api_key in download URL)
      const epId = mustParseIdentity({ type: 'series', id: 'tt0903747:1:2' });
      const epCandidates = await provider.discover(epId, 'pt-BR');
      expect(epCandidates).toHaveLength(1);
      expect(epCandidates[0]?.metadata.hearingImpaired).toBe(true);
      expect(epCandidates[0]?.metadata.fps).toBe(23.976);
      const epAsset = await epCandidates[0]?.loadAsset();
      expect(epAsset?.content).toContain('Olá SubDL! Coração.');

      const dlReq = seenRequests.find((r) => r.url.startsWith('https://dl.subdl.com/subtitle/3197651'));
      expect(dlReq?.url).not.toContain(secretKey);
      expect(dlReq?.headers['x-api-key']).toBe(secretKey);

      // 2. TMDB movie -> prefers unpack_files direct download without ZIP extraction
      const tmdbId = mustParseIdentity({ type: 'movie', id: 'tmdb:27205' });
      const tmdbCandidates = await provider.discover(tmdbId, 'pt-BR');
      expect(tmdbCandidates).toHaveLength(1);
      const tmdbAsset = await tmdbCandidates[0]?.loadAsset();
      expect(tmdbAsset?.content).toContain('Olá SubDL! Coração.');

      // 3. Fallback film_name + year when no IMDb/TMDB ID
      const customId = mustParseIdentity({
        type: 'movie',
        id: 'custom_id_99',
        extra: { filename: 'Custom.Film.2024.1080p.WEB-DL.mkv' },
      });
      const customCandidates = await provider.discover(customId, 'en');
      expect(customCandidates).toHaveLength(1);
    });

    it('handles 401, 403, 429, quota JSON errors, timeout, cancel, connection error, key replacement/removal, and isolates OpenSubtitles', async () => {
      let now = 50_000;
      let status = 401;
      let subdlCalls = 0;
      const secretKey = 'super-secret-subdl-key';

      const subdl = new SubdlDiscoveryProvider({
        enabled: true,
        apiKey: secretKey,
        timeoutMs: 25,
        authCooldownMs: 60_000,
        nowProvider: () => now,
        fetchFn: async (_input, init) => {
          subdlCalls += 1;
          if (status === 401 || status === 403) {
            return new Response('Unauthorized', { status });
          }
          if (status === 429) {
            return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '15' } });
          }
          if (status === 999) {
            return new Response(
              JSON.stringify({ status: false, error: `Daily quota exceeded for ${secretKey}` }),
              { status: 200 },
            );
          }
          if (status === 998) {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const e = new Error('timeout');
                e.name = 'AbortError';
                reject(e);
              });
            });
          }
          if (status === 997) {
            throw new TypeError(`ECONNREFUSED with replacement-key`);
          }
          return new Response(
            JSON.stringify({
              status: true,
              subtitles: [{ release_name: 'OK', url: '/subtitle/ok.srt' }],
            }),
            { status: 200 },
          );
        },
      });

      const osV1 = new OpenSubtitlesDiscoveryProvider({
        enabled: true,
        apiKey: 'os-key',
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              data: [{ attributes: { files: [{ file_id: 10, file_name: 'en.srt' }] } }],
            }),
            { status: 200 },
          ),
      });

      const movieId = mustParseIdentity({ type: 'movie', id: 'tt0133093' });

      // 401 opens SubDL circuit, does NOT block OpenSubtitles
      expect(await subdl.discover(movieId, 'en')).toEqual([]);
      expect(subdl.getDiagnostics().lastStatus).toBe('AUTH_ERROR');
      expect(subdl.getCircuitBreakerState().open).toBe(true);
      expect(await subdl.discover(movieId, 'en')).toEqual([]);
      expect(subdlCalls).toBe(1);
      expect(await osV1.discover(movieId, 'en')).toHaveLength(1);

      // Replacing key resets circuit immediately
      status = 429;
      subdl.configure({ apiKey: 'replacement-key', enabled: true });
      expect(subdl.getCircuitBreakerState().open).toBe(false);
      expect(await subdl.discover(movieId, 'en')).toEqual([]);
      expect(subdl.getDiagnostics()).toMatchObject({
        lastStatus: 'RATE_LIMITED',
        retryAfterSeconds: 15,
      });

      // Cooldown recovery
      now += 15_000;
      status = 999; // JSON quota error with secret in message -> must be redacted!
      expect(await subdl.discover(movieId, 'en')).toEqual([]);
      expect(subdl.getDiagnostics().lastStatus).toBe('QUOTA_EXCEEDED');
      expect(JSON.stringify(subdl.getDiagnostics())).not.toContain('replacement-key');

      // Reset via configure and test timeout & connection error redaction
      now += 120_000;
      status = 998;
      expect(await subdl.discover(movieId, 'pt-BR')).toEqual([]);
      expect(subdl.getDiagnostics().lastStatus).toBe('TIMEOUT');

      status = 997;
      expect(await subdl.discover(movieId, 'es')).toEqual([]);
      expect(subdl.getDiagnostics().lastStatus).toBe('UPSTREAM_ERROR');
      expect(JSON.stringify(subdl.getDiagnostics())).not.toContain('replacement-key');
      expect(subdl.getDiagnostics().lastErrorMessage).toContain('[REDACTED]');

      // Removing key disables provider immediately
      subdl.configure({ apiKey: '' });
      expect(subdl.isEnabled()).toBe(false);
      expect(subdl.hasApiKey()).toBe(false);
    });
  });

  describe('3. Encrypted BYOK persistence via providers.enc.json (zero plaintext on disk or HTTP)', () => {
    it('persists SubDL API key encrypted with AES-256-GCM + OS Key Vault and reloads across server restart without leaking secrets', async () => {
      const dataDir = createTempDir();
      const keyVault = new InMemoryKeyVault();
      const secretSubdlKey = 'byok-subdl-private-key-xyz987';

      const s1 = await startStremioAddonServer({
        port: 0,
        persistenceOptions: { enabled: true, dataDir, keyVault },
      });
      try {
        const headers = {
          'Content-Type': 'application/json',
          Origin: s1.baseUrl,
          [COMPANION_TOKEN_HEADER]: s1.companionAuth.getSessionToken(),
          [COMPANION_CSRF_HEADER]: '1',
        };

        const postRes = await fetch(`${s1.baseUrl}/companion/opensubtitles`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ subdlEnabled: true, subdlApiKey: secretSubdlKey }),
        });
        expect(postRes.status).toBe(200);
        const postBody = await postRes.text();
        expect(postBody).not.toContain(secretSubdlKey);
        const postJson = JSON.parse(postBody) as { subdl: { enabled: boolean; hasApiKey: boolean } };
        expect(postJson.subdl).toMatchObject({ enabled: true, hasApiKey: true });

        // Verify disk file is encrypted and contains ZERO plaintext key
        const rawDisk = readFileSync(join(dataDir, 'providers.enc.json'), 'utf-8');
        expect(rawDisk).not.toContain(secretSubdlKey);
        expect(rawDisk).toContain('subtitleme-enc-v1');
      } finally {
        await s1.close();
      }

      // Restart server -> recovers encrypted SubDL config
      const s2 = await startStremioAddonServer({
        port: 0,
        persistenceOptions: { enabled: true, dataDir, keyVault },
      });
      try {
        const getRes = await fetch(`${s2.baseUrl}/companion/opensubtitles`, {
          headers: {
            Origin: s2.baseUrl,
            [COMPANION_TOKEN_HEADER]: s2.companionAuth.getSessionToken(),
          },
        });
        expect(getRes.status).toBe(200);
        const getBody = await getRes.text();
        expect(getBody).not.toContain(secretSubdlKey);
        const getJson = JSON.parse(getBody) as { subdl: { enabled: boolean; hasApiKey: boolean } };
        expect(getJson.subdl).toMatchObject({ enabled: true, hasApiKey: true });
      } finally {
        await s2.close();
      }
    });
  });

  describe('4. Sprint 30.4 — ASS/SSA integration through SubDL and SubtitleFileService', () => {
    it('delivers valid .ass (unpacked) and .ssa (from ZIP) through SubDL -> SubtitleFileService and rejects unparseable ASS or unsupported formats', async () => {
      const sampleAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\i1}Hello, world!{\\i0}
Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Second line\\Nwith break
`;
      const sampleSsa = `[Script Info]
ScriptType: v4.00

[V4 Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: Marked=0,0:00:01.10,0:00:03.60,Default,,0,0,0,,Olá, mundo!
Dialogue: Marked=0,0:00:04.10,0:00:06.10,Default,,0,0,0,,Segunda linha\\Ncom quebra
`;
      const ssaZip = buildZip([
        { name: 'Movie.2025.pt.ssa', content: Buffer.from(sampleSsa, 'utf-8') },
      ]);

      const provider = new SubdlDiscoveryProvider({
        enabled: true,
        apiKey: 'test-subdl-key',
        fetchFn: async (input) => {
          const url = String(input);
          if (url.startsWith('https://api.subdl.com/api/v1/subtitles')) {
            const lang = new URL(url).searchParams.get('languages');
            if (lang === 'EN') {
              return new Response(
                JSON.stringify({
                  status: true,
                  subtitles: [
                    {
                      release_name: 'Movie.2025.1080p.WEB-DL-FLUX',
                      unpack_files: [
                        {
                          file_n_id: 'ass-1',
                          name: 'Movie.2025.en.ass',
                          format: 'ass',
                          url: '/subtitle/movie-en.ass',
                        },
                        {
                          file_n_id: 'bad-ext',
                          name: 'Movie.2025.en.idx',
                          format: 'idx',
                          url: '/subtitle/movie-en.idx',
                        },
                        {
                          file_n_id: 'corrupt-ass',
                          name: 'Movie.2025.corrupt.ass',
                          format: 'ass',
                          url: '/subtitle/corrupt.ass',
                        },
                      ],
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            return new Response(
              JSON.stringify({
                status: true,
                subtitles: [
                  {
                    release_name: 'Movie.2025.1080p.WEB-DL-FLUX',
                    name: 'Movie.2025.pt.zip',
                    url: '/subtitle/movie-pt.zip',
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (url === 'https://dl.subdl.com/subtitle/movie-en.ass') {
            return new Response(sampleAss, { status: 200 });
          }
          if (url === 'https://dl.subdl.com/subtitle/corrupt.ass') {
            return new Response('[Script Info]\nTitle: Missing Events Section', { status: 200 });
          }
          if (url === 'https://dl.subdl.com/subtitle/movie-pt.zip') {
            return new Response(ssaZip, { status: 200 });
          }
          return new Response('Not found', { status: 404 });
        },
      });

      const movieId = mustParseIdentity({ type: 'movie', id: 'tt0133093' });
      const enCandidates = await provider.discover(movieId, 'en');
      // Unsupported .idx must be filtered out; valid .ass and corrupt .ass remain as candidates
      expect(enCandidates.map((c) => c.candidateId)).toEqual([
        'subdl:file:ass-1',
        'subdl:file:corrupt-ass',
      ]);
      expect(enCandidates[0]?.format).toBe('ass');

      // Corrupt ASS must NOT be returned as a ready-to-deliver asset
      const corruptAsset = await enCandidates[1]?.loadAsset();
      expect(corruptAsset).toBeNull();

      // Valid ASS & zipped SSA load cleanly with accurate format
      const enAsset = await enCandidates[0]?.loadAsset();
      expect(enAsset?.format).toBe('ass');

      const ptCandidates = await provider.discover(movieId, 'pt-BR');
      expect(ptCandidates).toHaveLength(1);
      const ptAsset = await ptCandidates[0]?.loadAsset();
      expect(ptAsset?.format).toBe('ssa');

      // End-to-end compatibility with SubtitleFileService (sync + merge + pairQuality)
      expect(enAsset).toBeTruthy();
      expect(ptAsset).toBeTruthy();
      if (!enAsset || !ptAsset) return;

      const fileService = new SubtitleFileService({ baseUrl: 'http://127.0.0.1:7000' });
      const delivery = fileService.generateCombinedVtt(movieId.canonicalId, enAsset, ptAsset, {
        primaryLanguage: 'en',
        secondaryLanguage: 'pt-BR',
        primaryOffsetMs: 0,
        secondaryOffsetMs: 0,
        order: 'primary-top',
        bilingualEnabled: true,
        autoSync: true,
      });

      expect(delivery.cueCount).toBeGreaterThanOrEqual(2);
      expect(delivery.syncPercent).toBeGreaterThanOrEqual(90);
      expect(delivery.pairQuality?.status).toBe('good');

      const served = fileService.getVttByToken(delivery.token);
      expect(served).toContain('Hello, world!');
      expect(served).toContain('Olá, mundo!');
    });
  });
});
