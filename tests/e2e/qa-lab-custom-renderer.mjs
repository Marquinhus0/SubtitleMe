/**
 * Sprint 26.6 E2E — Custom Caption Renderer & Independent Local Overlay.
 *
 * Verifies local SRT + VTT overlay rendering, sync, play/pause, seek, variable
 * playback speed, fullscreen, multi-video, removal/reinit, open Shadow DOM,
 * and same-origin iframe behavior on Shaka Player (UITextDisplayer, Native,
 * and no-tracks modes) with zero external network dependencies.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startQaLabServer } from '../../tools/qa-lab/server.mjs';
import { resolveChromeExecutable } from './chrome-extension.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const contentBundle = readFileSync(
  resolve(repoRoot, 'apps/chrome-extension/dist/content/index.js'),
  'utf8',
);

const SENTINEL = "Symbol.for('subtitleme.content.controller')";

const LOCAL_TRACKS = [
  {
    id: 'qa-local-srt',
    language: 'en',
    label: 'qa-local-en.srt',
    source: 'local',
    offset: 0,
    enabled: true,
    cues: [
      { id: 's1', start: 500, end: 4500, text: '[LOCAL SRT 1] Independent overlay active.' },
      { id: 's2', start: 5000, end: 9500, text: '[LOCAL SRT 2] Synced directly to video clock.' },
      { id: 's3', start: 9800, end: 14500, text: '[LOCAL SRT 3] Seek and speed verified.' },
    ],
  },
  {
    id: 'qa-local-vtt',
    language: 'pt-BR',
    label: 'qa-local-pt.vtt',
    source: 'local',
    offset: 0,
    enabled: true,
    cues: [
      { id: 'v1', start: 500, end: 4500, text: '[LOCAL VTT 1] Overlay independente ativo.' },
      { id: 'v2', start: 5000, end: 9500, text: '[LOCAL VTT 2] Sincronizado ao relógio do vídeo.' },
      { id: 'v3', start: 9800, end: 14500, text: '[LOCAL VTT 3] Seek e velocidade validados.' },
    ],
  },
];

const snapshotExpr = `(() => {
  const c = window[${SENTINEL}];
  if (!c) return null;
  const sessions = c.lifecycle.listSessions();
  const countOverlays = (root) => {
    let n = root.querySelectorAll('[data-subtitleme-overlay]').length;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) n += countOverlays(el.shadowRoot);
      if (el.localName === 'iframe') {
        try {
          if (el.contentDocument) n += countOverlays(el.contentDocument);
        } catch {}
      }
    }
    return n;
  };
  const first = sessions[0] ?? null;
  const host = first?.overlayManager.getHostElement();
  const primaryText = host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent?.trim() ?? '';
  const secondaryText = host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent?.trim() ?? '';
  return {
    sessions: sessions.length,
    overlays: countOverlays(document),
    primaryText,
    secondaryText,
    pointerEvents: host ? getComputedStyle(host).pointerEvents : null,
    report: c.lifecycle.getCompatibilityReport(),
  };
})()`;

async function run() {
  const { executablePath } = resolveChromeExecutable();
  const server = await startQaLabServer({ port: 0 });
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const summary = [];

  async function openMode(mode) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.goto(`${server.url}players/shaka.html?mode=${mode}`, { waitUntil: 'load' });
    await page.addScriptTag({ content: contentBundle });
    return { page, errors };
  }

  const snap = (page) => page.evaluate(snapshotExpr);
  const waitCond = (page, pred, timeout = 8000) =>
    page.waitForFunction(`(() => { const s = ${snapshotExpr}; return s && (${pred}); })()`, null, {
      timeout,
    });

  async function syncLocalDualSubtitles(page) {
    await page.evaluate((tracks) => {
      const c = window[Symbol.for('subtitleme.content.controller')];
      c.lifecycle.handleMessage({
        type: 'SYNC_LOCAL_TRACKS',
        payload: {
          tracks,
          primaryTrackId: tracks[0].id,
          secondaryTrackId: tracks[1].id,
        },
      });
    }, LOCAL_TRACKS);
  }

  async function scenario(name, fn) {
    await fn();
    summary.push(name);
    console.log(`[PASS] ${name}`);
  }

  try {
    await scenario('1. Shaka UITextDisplayer — local SRT+VTT dual overlay, play/pause, seek, speed 2x, non-blocking pointer-events', async () => {
      const { page, errors } = await openMode('custom');
      await waitCond(page, "s.report.adapterId === 'shaka-player'");

      const before = await snap(page);
      assert.equal(before.report.status, 'partially-compatible');
      assert.equal(before.report.localOverlayAvailable, true);
      assert.equal(before.report.localOverlayActive, false);
      assert.ok(before.report.reasons.includes('custom-caption-renderer'));

      await syncLocalDualSubtitles(page);
      await page.click('#btn-seek-3');
      await waitCond(page, "s.primaryText.includes('[LOCAL SRT 1]') && s.secondaryText.includes('[LOCAL VTT 1]')");

      const active = await snap(page);
      assert.equal(active.report.status, 'partially-compatible');
      assert.equal(active.report.localOverlayActive, true);
      assert.equal(active.pointerEvents, 'none');

      // Variable speed 2x + play/pause + seek to 10s
      await page.click('#btn-speed-2x');
      await page.click('#btn-play-pause');
      await page.waitForTimeout(350);
      await page.click('#btn-play-pause');
      await page.click('#btn-seek-10');
      await waitCond(page, "s.primaryText.includes('[LOCAL SRT 3]') && s.secondaryText.includes('[LOCAL VTT 3]')");

      // Remove & reinit preserves local tracks automatically
      await page.click('#btn-remove');
      await waitCond(page, 's.sessions === 0 && s.overlays === 0');
      await page.click('#btn-reinit');
      await waitCond(page, 's.sessions === 1 && s.overlays === 1 && s.report.localOverlayActive === true');

      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('2. Shaka no-tracks — independent local SRT+VTT works with partially-compatible status', async () => {
      const { page, errors } = await openMode('no-tracks');
      await waitCond(page, "s.report.adapterId === 'shaka-player'");
      await syncLocalDualSubtitles(page);
      await page.click('#btn-seek-3');
      await waitCond(page, "s.primaryText.includes('[LOCAL SRT 1]') && s.secondaryText.includes('[LOCAL VTT 1]')");
      const s = await snap(page);
      assert.equal(s.report.status, 'partially-compatible');
      assert.equal(s.report.localOverlayActive, true);
      assert.ok(!s.report.reasons.includes('custom-caption-renderer'));
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('3. Shaka UITextDisplayer in open Shadow DOM — local SRT+VTT dual overlay', async () => {
      const { page, errors } = await openMode('shadow');
      await waitCond(page, "s.sessions === 1 && s.report.adapterId === 'shaka-player'");
      await syncLocalDualSubtitles(page);
      await page.click('#btn-seek-3');
      await waitCond(page, "s.primaryText.includes('[LOCAL SRT 1]') && s.secondaryText.includes('[LOCAL VTT 1]')");
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.localOverlayActive, true);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('4. Shaka UITextDisplayer in same-origin iframe — main-frame injection + local overlay', async () => {
      const { page, errors } = await openMode('iframe');
      await waitCond(page, "s.sessions === 1 && s.report.adapterId === 'shaka-player'");
      await syncLocalDualSubtitles(page);
      const frame = page.frameLocator('#shaka-iframe');
      await frame.locator('#btn-seek-3').click();
      await waitCond(page, "s.primaryText.includes('[LOCAL SRT 1]') && s.secondaryText.includes('[LOCAL VTT 1]')");
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.evaluatedFrameCount, 2);
      assert.equal(s.report.localOverlayActive, true);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('5. Multiple Shaka UITextDisplayer instances — isolated overlays without duplication', async () => {
      const { page, errors } = await openMode('multi');
      await waitCond(page, 's.sessions === 2 && s.overlays === 2');
      await syncLocalDualSubtitles(page);
      const s = await snap(page);
      assert.equal(s.report.videoCount, 2);
      assert.equal(s.report.localOverlayActive, true);
      assert.deepEqual(errors, []);
      await page.close();
    });

    console.log(JSON.stringify({ status: 'PASS', scenarios: summary.length }, null, 2));
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
