import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLOUD_BORDER_AUTH_HEADER,
  COMPANION_CSRF_HEADER,
  COMPANION_TOKEN_HEADER,
  StremioOpenSubtitlesV3Provider,
  SubtitleFileService,
  assertLoopbackHost,
  attachGracefulShutdown,
  readMountedSecretFile,
  resolveBindHost,
  resolveSecretFromFileOrEnv,
  resolveServerMode,
  startStremioAddonServer,
  validatePublicBaseUrl,
} from '../src/index';

const MOCK_EN_SRT = `1\n00:00:01,000 --> 00:00:04,000\nCloud subtitle EN.\n`;
const MOCK_PT_SRT = `1\n00:00:01,000 --> 00:00:04,000\nLegenda cloud PT.\n`;

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function sendHttpRequest(options: {
  port: number;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolveRes, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolveRes({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe('Sprint 32.1 — Cloud Infrastructure Foundation', () => {
  it('enforces explicit SERVER_MODE and strict bind separation (0.0.0.0 allowed ONLY in cloud mode)', async () => {
    expect(resolveServerMode(undefined)).toBe('companion');
    expect(resolveServerMode('companion')).toBe('companion');
    expect(resolveServerMode('CLOUD')).toBe('cloud');
    expect(() => resolveServerMode('serverless')).toThrow(/Invalid SERVER_MODE/);

    // Local Companion remains strictly loopback-only
    expect(() => assertLoopbackHost('0.0.0.0')).toThrow(/127\.0\.0\.1/);
    expect(() => resolveBindHost('companion', '0.0.0.0')).toThrow(/127\.0\.0\.1/);
    expect(resolveBindHost('companion', undefined)).toBe('127.0.0.1');
    await expect(
      startStremioAddonServer({ mode: 'companion', host: '0.0.0.0', port: 0 }),
    ).rejects.toThrow(/127\.0\.0\.1/);

    // Cloud mode binds 0.0.0.0 cleanly and never changes Companion defaults
    expect(resolveBindHost('cloud', undefined)).toBe('0.0.0.0');
    expect(resolveBindHost('cloud', '0.0.0.0')).toBe('0.0.0.0');

    const cloudServer = await startStremioAddonServer({
      mode: 'cloud',
      host: '0.0.0.0',
      port: 0,
      publicBaseUrl: 'https://addon.subtitleme.com',
    });
    try {
      expect(cloudServer.mode).toBe('cloud');
      expect(cloudServer.host).toBe('0.0.0.0');
      expect(cloudServer.baseUrl).toBe('https://addon.subtitleme.com');
    } finally {
      await cloudServer.close();
    }
  });

  it('validates PUBLIC_BASE_URL strictly (HTTPS required in production, rejects userinfo/query/arbitrary values)', () => {
    expect(validatePublicBaseUrl('https://addon.subtitleme.com/')).toBe('https://addon.subtitleme.com');
    expect(() => validatePublicBaseUrl(undefined)).toThrow(/PUBLIC_BASE_URL is required/);
    expect(() => validatePublicBaseUrl('http://addon.subtitleme.com')).toThrow(/https:\/\//);
    expect(() => validatePublicBaseUrl('https://user:pass@addon.subtitleme.com')).toThrow(
      /userinfo/,
    );
    expect(() => validatePublicBaseUrl('https://addon.subtitleme.com?foo=bar')).toThrow(
      /query strings/,
    );
    // HTTP loopback only permitted when explicitly opted in outside production
    expect(
      validatePublicBaseUrl('http://127.0.0.1:7000/', {
        allowHttpLoopback: true,
        nodeEnv: 'test',
      }),
    ).toBe('http://127.0.0.1:7000');
    expect(() =>
      validatePublicBaseUrl('http://127.0.0.1:7000', {
        allowHttpLoopback: true,
        nodeEnv: 'production',
      }),
    ).toThrow(/https:\/\//);
  });

  it('generates /generated/:token.* URLs using PUBLIC_BASE_URL (never spoofed Host header) and supports relative baseUrl', async () => {
    // 1. Relative baseUrl contract
    const relService = new SubtitleFileService({ baseUrl: '' });
    const relDelivery = relService.generateCombinedVtt(
      'tt1254207',
      { sourceId: 'p1', language: 'en', format: 'srt', content: MOCK_EN_SRT },
      { sourceId: 's1', language: 'pt-BR', format: 'srt', content: MOCK_PT_SRT },
      {
        primaryLanguage: 'en',
        secondaryLanguage: 'pt-BR',
        primaryOffsetMs: 0,
        secondaryOffsetMs: 0,
        order: 'primary-top',
        bilingualEnabled: true,
      },
    );
    expect(relDelivery.url).toMatch(/^\/generated\/[a-f0-9]{32,64}\.vtt$/);

    // 2. Cloud absolute PUBLIC_BASE_URL with mocked external provider & zero Companion
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/subtitles/movie/tt0133093.json')) {
        return new Response(
          JSON.stringify({
            subtitles: [
              { id: 'en1', lang: 'eng', url: 'https://subs5.strem.io/en.srt' },
              { id: 'pt1', lang: 'pob', url: 'https://subs5.strem.io/pt.srt' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://subs5.strem.io/en.srt') return new Response(MOCK_EN_SRT, { status: 200 });
      if (url === 'https://subs5.strem.io/pt.srt') return new Response(MOCK_PT_SRT, { status: 200 });
      return new Response('Not found', { status: 404 });
    };

    const cloudServer = await startStremioAddonServer({
      mode: 'cloud',
      port: 0,
      publicBaseUrl: 'https://addon.example.com',
      discoveryProviders: [new StremioOpenSubtitlesV3Provider({ enabled: true, fetchFn: mockFetch })],
    });
    try {
      // Request arrives with an attacker Host header -> server MUST still use PUBLIC_BASE_URL
      const subRes = await sendHttpRequest({
        port: cloudServer.port,
        path: '/subtitles/movie/tt0133093.json',
        headers: { Host: 'evil-spoof.example.net' },
      });
      expect(subRes.statusCode).toBe(200);
      expect(subRes.headers['access-control-allow-origin']).toBe('*');

      const parsed = JSON.parse(subRes.body) as { subtitles: Array<{ url: string }> };
      expect(parsed.subtitles).toHaveLength(1);
      const trackUrl = parsed.subtitles[0]?.url ?? '';
      expect(trackUrl).toMatch(/^https:\/\/addon\.example\.com\/generated\/[a-f0-9]{32,64}\.vtt$/);
      expect(trackUrl).not.toContain('evil-spoof');
      expect(trackUrl).not.toContain('127.0.0.1');

      // Relative path of generated token is served over HTTP directly
      const tokenPath = new URL(trackUrl).pathname;
      const vttRes = await sendHttpRequest({ port: cloudServer.port, path: tokenPath });
      expect(vttRes.statusCode).toBe(200);
      expect(vttRes.headers['access-control-allow-origin']).toBe('*');
      expect(vttRes.body).toContain('Cloud subtitle EN.');
      expect(vttRes.body).toContain('Legenda cloud PT.');
    } finally {
      await cloudServer.close();
    }
  });

  it('initializes cloud server completely without LocalDiscoveryProvider and disables local Companion endpoints', async () => {
    const cloudServer = await startStremioAddonServer({
      mode: 'cloud',
      port: 0,
      publicBaseUrl: 'https://addon.example.com',
      cloudAdminBorderSecret: '0123456789abcdef0123456789abcdef',
    });
    try {
      expect(
        cloudServer.discoveryOrchestrator
          .getProviders()
          .some((p) => p.name === 'local-companion-discovery'),
      ).toBe(false);

      // Local-only Companion routes must return 404 even when border auth header is present
      for (const localPath of [
        '/companion/health',
        '/companion/subtitles',
        '/companion/subtitles/local-12345678',
        '/companion/preview',
        '/companion/storage',
        '/companion/storage/consent',
      ]) {
        const res = await sendHttpRequest({
          port: cloudServer.port,
          path: localPath,
          method: localPath.includes('consent') || localPath.includes('preview') ? 'POST' : 'GET',
          headers: {
            Host: 'addon.example.com',
            [CLOUD_BORDER_AUTH_HEADER]: '0123456789abcdef0123456789abcdef',
          },
        });
        expect(res.statusCode).toBe(404);
      }

      // Public Stremio manifest remains reachable without border auth or Basic Auth
      const manifestRes = await sendHttpRequest({
        port: cloudServer.port,
        path: '/manifest.json',
      });
      expect(manifestRes.statusCode).toBe(200);
      expect(manifestRes.headers['access-control-allow-origin']).toBe('*');
    } finally {
      await cloudServer.close();
    }
  });

  it('blocks /configure, /, and admin routes fail-closed in cloud mode and never leaks sessionToken without border auth', async () => {
    const noBorderServer = await startStremioAddonServer({
      mode: 'cloud',
      port: 0,
      publicBaseUrl: 'https://addon.example.com',
    });
    try {
      const secretToken = noBorderServer.companionAuth.getSessionToken();

      for (const path of ['/', '/configure', '/companion/settings', '/companion/opensubtitles']) {
        const res = await sendHttpRequest({
          port: noBorderServer.port,
          path,
          headers: { Host: 'addon.example.com' },
        });
        expect(res.statusCode).toBe(403);
        expect(res.body).not.toContain(secretToken);
        expect(res.body).not.toContain('subtitleme-token');
      }
    } finally {
      await noBorderServer.close();
    }

    // With border secret configured: rejects spoofed Host, missing header, wrong header, foreign Origin
    const borderSecret = 'super-strong-border-secret-32bytes!';
    const guardedServer = await startStremioAddonServer({
      mode: 'cloud',
      port: 0,
      publicBaseUrl: 'https://addon.example.com',
      cloudAdminBorderSecret: borderSecret,
    });
    try {
      const sessionToken = guardedServer.companionAuth.getSessionToken();

      const missingHeader = await sendHttpRequest({
        port: guardedServer.port,
        path: '/configure',
        headers: { Host: 'addon.example.com' },
      });
      expect(missingHeader.statusCode).toBe(403);
      expect(missingHeader.body).not.toContain(sessionToken);

      const wrongHost = await sendHttpRequest({
        port: guardedServer.port,
        path: '/configure',
        headers: {
          Host: '127.0.0.1:7000',
          [CLOUD_BORDER_AUTH_HEADER]: borderSecret,
        },
      });
      expect(wrongHost.statusCode).toBe(403);
      expect(wrongHost.body).not.toContain(sessionToken);

      const foreignOrigin = await sendHttpRequest({
        port: guardedServer.port,
        path: '/companion/settings',
        method: 'POST',
        headers: {
          Host: 'addon.example.com',
          Origin: 'https://attacker.example',
          [CLOUD_BORDER_AUTH_HEADER]: borderSecret,
          [COMPANION_TOKEN_HEADER]: sessionToken,
          [COMPANION_CSRF_HEADER]: '1',
        },
        body: '{}',
      });
      expect(foreignOrigin.statusCode).toBe(403);

      // Valid border-authenticated request succeeds and generates stremio:// deep link from https://
      const validCfg = await sendHttpRequest({
        port: guardedServer.port,
        path: '/configure',
        headers: {
          Host: 'addon.example.com',
          [CLOUD_BORDER_AUTH_HEADER]: borderSecret,
        },
      });
      expect(validCfg.statusCode).toBe(200);
      expect(validCfg.body).toContain('SubtitleMe — Stremio Cloud Studio');
      expect(validCfg.body).toContain('stremio://addon.example.com/manifest.json');
      expect(validCfg.body).toContain(sessionToken);
    } finally {
      await guardedServer.close();
    }
  });

  it('serves /health and /ready accurately and shuts down gracefully even with open keep-alive sockets', async () => {
    let isReady = true;
    const cloudServer = await startStremioAddonServer({
      mode: 'cloud',
      port: 0,
      publicBaseUrl: 'https://addon.example.com',
      readinessCheck: () => (isReady ? { ok: true } : { ok: false, reason: 'Vault unavailable' }),
    });
    const controller = attachGracefulShutdown(cloudServer);

    try {
      const healthRes = await sendHttpRequest({ port: cloudServer.port, path: '/health' });
      expect(healthRes.statusCode).toBe(200);
      expect(JSON.parse(healthRes.body)).toMatchObject({
        ok: true,
        mode: 'cloud',
        localOnly: false,
      });

      const readyOk = await sendHttpRequest({ port: cloudServer.port, path: '/ready' });
      expect(readyOk.statusCode).toBe(200);
      expect(readyOk.headers['access-control-allow-origin']).toBeUndefined();
      expect(JSON.parse(readyOk.body)).toMatchObject({ ok: true, ready: true, mode: 'cloud' });

      isReady = false;
      const readyFail = await sendHttpRequest({ port: cloudServer.port, path: '/ready' });
      expect(readyFail.statusCode).toBe(503);
      expect(JSON.parse(readyFail.body)).toMatchObject({ ok: false, ready: false });

      // Populate cache and open a keep-alive agent socket, then trigger shutdown
      cloudServer.fileService.getCache().set('a'.repeat(32), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n');
      const keepAliveAgent = new http.Agent({ keepAlive: true });
      await new Promise<void>((resolveReq, rejectReq) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: cloudServer.port,
            path: '/health',
            agent: keepAliveAgent,
          },
          (res) => {
            res.resume();
            res.on('end', resolveReq);
          },
        );
        req.on('error', rejectReq);
        req.end();
      });

      await controller.shutdown('SIGTERM');
      keepAliveAgent.destroy();
      expect(cloudServer.fileService.getCache().size()).toBe(0);
    } finally {
      controller.detach();
    }
  });

  it('reads mounted secrets from *_FILE safely without leaking values', () => {
    const dir = createTempDir('subtitleme-s321-secrets-');
    const secretFile = join(dir, 'border_secret');
    writeFileSync(secretFile, '  mounted-secret-token-value-123456  \n', 'utf-8');

    expect(readMountedSecretFile(secretFile)).toBe('mounted-secret-token-value-123456');
    expect(
      resolveSecretFromFileOrEnv({
        fileEnvName: 'TEST_SECRET_FILE',
        valueEnvName: 'TEST_SECRET',
        env: { TEST_SECRET_FILE: secretFile, TEST_SECRET: 'fallback' },
      }),
    ).toBe('mounted-secret-token-value-123456');

    expect(() =>
      resolveSecretFromFileOrEnv({
        fileEnvName: 'TEST_SECRET_FILE',
        env: { TEST_SECRET_FILE: join(dir, 'missing-file') },
      }),
    ).toThrow(/does not exist/);
  });

  it('validates direct dist/index.mjs startup in cloud mode (fail-closed persistence & missing PUBLIC_BASE_URL)', async () => {
    const distEntry = resolve(process.cwd(), 'apps/stremio-addon/dist/index.mjs');
    if (!existsSync(distEntry)) {
      return;
    }

    const failPersistence = await new Promise<{ code: number | null; stderr: string }>((resolveRun) => {
      const stderr: Buffer[] = [];
      const child = spawn(process.execPath, [distEntry], {
        env: {
          ...process.env,
          SERVER_MODE: 'cloud',
          PUBLIC_BASE_URL: 'https://addon.example.com',
          SUBTITLEME_PERSISTENCE: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stderr.on('data', (c: Buffer) => stderr.push(c));
      child.once('exit', (code) =>
        resolveRun({ code, stderr: Buffer.concat(stderr).toString('utf-8') }),
      );
    });
    expect(failPersistence.code).toBe(1);
    expect(failPersistence.stderr).toMatch(/KEK|PostgreSQL|persist/i);

    const failMissingUrl = await new Promise<{ code: number | null; stderr: string }>((resolveRun) => {
      const stderr: Buffer[] = [];
      const child = spawn(process.execPath, [distEntry], {
        env: {
          ...process.env,
          SERVER_MODE: 'cloud',
          SUBTITLEME_PERSISTENCE: '0',
          PUBLIC_BASE_URL: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stderr.on('data', (c: Buffer) => stderr.push(c));
      child.once('exit', (code) =>
        resolveRun({ code, stderr: Buffer.concat(stderr).toString('utf-8') }),
      );
    });
    expect(failMissingUrl.code).toBe(1);
    expect(failMissingUrl.stderr).toContain('PUBLIC_BASE_URL');

    // Successful direct cloud boot binding 0.0.0.0 + mounted secrets never leaked in stdout/stderr
    const freePort = await new Promise<number>((resolvePort, rejectPort) => {
      const srv = net.createServer();
      srv.once('error', rejectPort);
      srv.listen(0, '0.0.0.0', () => {
        const addr = srv.address();
        if (typeof addr === 'object' && addr) {
          const { port } = addr;
          srv.close(() => resolvePort(port));
        } else {
          srv.close(() => rejectPort(new Error('Failed to allocate ephemeral port')));
        }
      });
    });

    const secDir = createTempDir('subtitleme-s321-boot-sec-');
    const subdlKeyFile = join(secDir, 'subdl_key');
    const borderFile = join(secDir, 'border_secret');
    writeFileSync(subdlKeyFile, 'top-secret-subdl-key-999\n', 'utf-8');
    writeFileSync(borderFile, 'border-secret-value-1234567890\n', 'utf-8');

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const child = spawn(process.execPath, [distEntry], {
      env: {
        ...process.env,
        SERVER_MODE: 'cloud',
        BIND_HOST: '0.0.0.0',
        PORT: String(freePort),
        PUBLIC_BASE_URL: 'https://addon.example.com',
        SUBTITLEME_PERSISTENCE: '0',
        SUBDL_ENABLED: '1',
        SUBDL_API_KEY_FILE: subdlKeyFile,
        CLOUD_ADMIN_BORDER_SECRET_FILE: borderFile,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (c: Buffer) => stdoutChunks.push(c));
    child.stderr.on('data', (c: Buffer) => stderrChunks.push(c));

    try {
      let ready = false;
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(`http://127.0.0.1:${freePort}/ready`);
          if (r.ok) {
            ready = true;
            break;
          }
        } catch {
          // Server still starting
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(ready).toBe(true);

      const manifestRes = await fetch(`http://127.0.0.1:${freePort}/manifest.json`);
      expect(manifestRes.status).toBe(200);

      const blockedCfg = await fetch(`http://127.0.0.1:${freePort}/configure`);
      expect(blockedCfg.status).toBe(403);
    } finally {
      if (child.exitCode === null) {
        child.kill();
        await new Promise<void>((resolveExit) => {
          child.once('exit', () => resolveExit());
        });
      }
    }

    const logs = `${Buffer.concat(stdoutChunks).toString('utf-8')}\n${Buffer.concat(stderrChunks).toString('utf-8')}`;
    expect(logs).toContain('listening at http://0.0.0.0:');
    expect(logs).toContain('https://addon.example.com/manifest.json');
    expect(logs).not.toContain('top-secret-subdl-key-999');
    expect(logs).not.toContain('border-secret-value-1234567890');
  });

  it('verifies Dockerfile, docker-compose.yml, and Caddyfile security invariants statically', () => {
    const dockerfile = readFileSync(resolve(process.cwd(), 'Dockerfile'), 'utf-8');
    expect(dockerfile).toContain('FROM node:22-slim AS builder');
    expect(dockerfile).toContain('USER node');
    expect(dockerfile).toContain('--prod --frozen-lockfile --ignore-scripts');
    expect(dockerfile).toContain('/ready');

    const compose = readFileSync(resolve(process.cwd(), 'docker-compose.yml'), 'utf-8');
    expect(compose).toContain('SERVER_MODE: cloud');
    expect(compose).toContain('BIND_HOST: 0.0.0.0');
    expect(compose).toContain('read_only: true');
    expect(compose).toContain('postgres:17-alpine');
    expect(compose).not.toMatch(/["']?5432:5432["']?/);
    expect(compose).not.toMatch(/["']?7000:7000["']?/);

    const caddyfile = readFileSync(resolve(process.cwd(), 'deploy/caddy/Caddyfile'), 'utf-8');
    expect(caddyfile).toContain('basic_auth');
    expect(caddyfile).toContain('request_header -X-SubtitleMe-Border-Auth');
    expect(caddyfile).toContain('@stremio_public');
  });
});
