/**
 * Sprint 26.5 E2E — Multi-Player Adapter Expansion.
 *
 * Injects the compiled content script bundle (`apps/chrome-extension/dist/content/index.js`)
 * into real Chromium pages hosting Video.js, Plyr, HLS.js, and Shaka Player local fixtures
 * (plus multi-video, track switch, seeks, fullscreen, removal, reinit, open Shadow DOM,
 * and same-origin iframes). Zero external network dependencies.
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
  const firstSession = sessions[0] ?? null;
  const firstHost = firstSession?.overlayManager.getHostElement();
  const primaryText = firstHost?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent?.trim() ?? '';
  const secondaryText = firstHost?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent?.trim() ?? '';
  return {
    sessions: sessions.length,
    uniqueVideos: new Set(sessions.map((s) => s.video)).size,
    adapters: sessions.map((s) => s.adapter.id),
    mountedContainers: sessions.map((s) => s.overlayManager.getMountedContainer()?.className ?? ''),
    overlays: countOverlays(document),
    primaryText,
    secondaryText,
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

  async function openFixture(path) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.goto(`${server.url}${path.replace(/^\/+/, '')}`, { waitUntil: 'load' });
    await page.addScriptTag({ content: contentBundle });
    return { page, errors };
  }

  const snap = (page) => page.evaluate(snapshotExpr);
  const waitCond = (page, pred, timeout = 8000) =>
    page.waitForFunction(`(() => { const s = ${snapshotExpr}; return s && (${pred}); })()`, null, {
      timeout,
    });

  async function scenario(name, fn) {
    await fn();
    summary.push(name);
    console.log(`[PASS] ${name}`);
  }

  try {
    await scenario('1. Video.js — detection, 3 tracks, dual overlay, seek, multi-video, remove/reinit, Shadow DOM', async () => {
      const { page, errors } = await openFixture('/players/videojs.html');
      await waitCond(page, "s.report.status === 'compatible' && s.report.adapterId === 'videojs'");

      await page.click('#btn-seek-3');
      await waitCond(page, 's.primaryText.length > 0 && s.secondaryText.length > 0');
      const s1 = await snap(page);
      assert.equal(s1.sessions, 1);
      assert.equal(s1.uniqueVideos, 1);
      assert.equal(s1.overlays, 1);
      assert.equal(s1.report.playerName, 'Video.js');
      assert.equal(s1.report.textTrackCount, 3);
      assert.ok(s1.mountedContainers[0].includes('video-js'));

      // Seek forward -> cues update
      const prevPrimary = s1.primaryText;
      await page.click('#btn-seek-10');
      await waitCond(page, `s.primaryText.length > 0 && s.primaryText !== ${JSON.stringify(prevPrimary)}`);

      // Multi-video without session duplication
      await page.click('#btn-add-second');
      await waitCond(page, 's.sessions === 2 && s.overlays === 2');
      const s2 = await snap(page);
      assert.equal(s2.uniqueVideos, 2);
      assert.deepEqual(s2.adapters, ['videojs', 'videojs']);

      // Open Shadow DOM Video.js
      await page.click('#btn-mount-shadow');
      await waitCond(page, 's.sessions === 3 && s.overlays === 3');

      // Remove & reinit primary player
      await page.click('#btn-remove');
      await waitCond(page, 's.sessions === 2 && s.overlays === 2');
      await page.click('#btn-reinit');
      await waitCond(page, 's.sessions === 3 && s.overlays === 3');

      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('2. Plyr — detection, 3 tracks, dual overlay on .plyr root, seek, remove/reinit', async () => {
      const { page, errors } = await openFixture('/players/plyr.html');
      await waitCond(page, "s.report.status === 'compatible' && s.report.adapterId === 'plyr'");

      await page.click('#btn-seek-3');
      await waitCond(page, 's.primaryText.length > 0 && s.secondaryText.length > 0');
      const s1 = await snap(page);
      assert.equal(s1.sessions, 1);
      assert.equal(s1.overlays, 1);
      assert.equal(s1.report.playerName, 'Plyr');
      assert.equal(s1.report.textTrackCount, 3);
      assert.ok(s1.mountedContainers[0].includes('plyr'));

      // Remove & reinit
      await page.click('#btn-remove');
      await waitCond(page, 's.sessions === 0 && s.overlays === 0');
      await page.click('#btn-reinit');
      await waitCond(page, "s.sessions === 1 && s.report.adapterId === 'plyr'");

      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('3. HLS.js behavior — NativeTextTrackAdapter fallback, dynamic addTextTrack, ABR switch, reinit', async () => {
      const { page, errors } = await openFixture('/players/hlsjs.html');
      await waitCond(page, "s.report.status === 'compatible' && s.report.adapterId === 'html5-generic'");

      await page.click('#btn-seek-3');
      await waitCond(page, "s.primaryText.includes('[HLS EN 1]') && s.secondaryText.includes('[HLS PT 1]')");

      // ABR quality switch preserves tracks and overlay
      await page.click('#btn-abr-switch');
      await page.click('#btn-seek-10');
      await waitCond(page, "s.primaryText.includes('[HLS EN 3]') && s.secondaryText.includes('[HLS PT 3]')");

      // Dynamic track addition (ES)
      await page.click('#btn-add-es');
      await waitCond(page, "s.report.textTrackCount === 3 && s.report.languages.includes('es')");

      // Reinit stream
      await page.click('#btn-reinit');
      await waitCond(page, 's.sessions === 1 && s.overlays === 1 && s.report.textTrackCount === 2');

      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('4. Shaka Player (UITextDisplayer custom DOM) — honest partially-compatible + custom-caption-renderer', async () => {
      const { page, errors } = await openFixture('/players/shaka.html?mode=custom');
      await waitCond(page, "s.report.adapterId === 'shaka-player'");
      const s = await snap(page);
      assert.equal(s.sessions, 1);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.playerName, 'Shaka Player');
      assert.equal(s.report.status, 'partially-compatible');
      assert.ok(s.report.reasons.includes('no-text-tracks'));
      assert.ok(s.report.reasons.includes('custom-caption-renderer'));
      assert.ok(s.mountedContainers[0].includes('shaka-video-container'));
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('5. Shaka Player (NativeTextDisplayer) — compatible with 3 native tracks + dual overlay', async () => {
      const { page, errors } = await openFixture('/players/shaka.html?mode=native');
      await waitCond(page, "s.report.status === 'compatible' && s.report.adapterId === 'shaka-player'");
      await page.click('#btn-seek-3');
      await waitCond(page, 's.primaryText.length > 0 && s.secondaryText.length > 0');
      const s = await snap(page);
      assert.equal(s.report.playerName, 'Shaka Player');
      assert.equal(s.report.textTrackCount, 3);
      assert.deepEqual(s.report.reasons, []);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('6. Same-origin iframe hosting Video.js — main-frame injection only', async () => {
      const { page, errors } = await openFixture('/players/index.html?iframe=/players/videojs.html');
      await waitCond(page, "s.report.status === 'compatible' && s.report.adapterId === 'videojs'");
      const s = await snap(page);
      assert.equal(s.sessions, 1);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.playerName, 'Video.js');
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.evaluatedFrameCount, 2);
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
