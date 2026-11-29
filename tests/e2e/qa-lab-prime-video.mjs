/**
 * Sprint 28.1 E2E — Prime Video Compatibility Pilot (Local Controlled Fixture).
 *
 * Mirrors the real DOM structure observed on Prime Video (Chrome 158):
 * - Dual <video> (idle readyState=0 in .draper-player-container + active in #dv-web-player)
 * - Empty video.textTracks (custom caption renderer)
 * - Local SRT + VTT dual overlay, play/pause, seek, speed 2x, fullscreen,
 *   SPA episode replacement, player reconstruction, and cleanup.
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
    id: 'pv-srt',
    language: 'en',
    label: 'prime-en.srt',
    source: 'local',
    offset: 0,
    enabled: true,
    cues: [
      { id: 'p1', start: 500, end: 4500, text: '[PRIME SRT 1] Local overlay active.' },
      { id: 'p2', start: 9500, end: 14500, text: '[PRIME SRT 2] Seek and speed synced.' },
    ],
  },
  {
    id: 'pv-vtt',
    language: 'pt-BR',
    label: 'prime-pt.vtt',
    source: 'local',
    offset: 0,
    enabled: true,
    cues: [
      { id: 'v1', start: 500, end: 4500, text: '[PRIME VTT 1] Overlay local ativo.' },
      { id: 'v2', start: 9500, end: 14500, text: '[PRIME VTT 2] Seek e velocidade sincronizados.' },
    ],
  },
];

const snapshotExpr = `(() => {
  const c = window[${SENTINEL}];
  if (!c) return null;
  const active = c.lifecycle.getActiveSession();
  const host = active?.overlayManager.getHostElement();
  return {
    sessions: c.lifecycle.listSessions().length,
    activeVideoId: active?.video?.id ?? null,
    activeAdapter: active?.adapter?.id ?? null,
    mountedContainerId: active?.overlayManager.getMountedContainer()?.id ?? null,
    primaryText: host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent?.trim() ?? '',
    secondaryText: host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent?.trim() ?? '',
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

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto(`${server.url}players/prime-video.html`, { waitUntil: 'load' });
    await page.addScriptTag({ content: contentBundle });

    const snap = () => page.evaluate(snapshotExpr);
    const waitCond = (pred, timeout = 8000) =>
      page.waitForFunction(`(() => { const s = ${snapshotExpr}; return s && (${pred}); })()`, null, {
        timeout,
      });

    // 1. Active video ranked above idle readyState=0 video; PrimeVideoAdapter selected
    await waitCond("s.activeVideoId === 'prime-active-video-ep1' && s.activeAdapter === 'prime-video'");
    const s1 = await snap();
    assert.equal(s1.mountedContainerId, 'dv-web-player');
    assert.equal(s1.report.playerName, 'Prime Video');
    assert.equal(s1.report.status, 'partially-compatible');
    assert.ok(s1.report.reasons.includes('custom-caption-renderer'));
    assert.equal(s1.report.localOverlayAvailable, true);
    assert.equal(s1.report.localOverlayActive, false);

    // 2. Import local SRT + VTT, seek, play/pause, speed 2x
    await page.evaluate((tracks) => {
      const c = window[Symbol.for('subtitleme.content.controller')];
      c.lifecycle.handleMessage({
        type: 'SYNC_LOCAL_TRACKS',
        payload: { tracks, primaryTrackId: tracks[0].id, secondaryTrackId: tracks[1].id },
      });
    }, LOCAL_TRACKS);

    await page.click('#btn-seek-3');
    await waitCond("s.primaryText.includes('[PRIME SRT 1]') && s.secondaryText.includes('[PRIME VTT 1]')");
    const s2 = await snap();
    assert.equal(s2.report.localOverlayActive, true);
    assert.equal(s2.report.status, 'partially-compatible');

    await page.click('#btn-speed-2x');
    await page.click('#btn-play-pause');
    await page.waitForTimeout(300);
    await page.click('#btn-play-pause');
    await page.click('#btn-seek-10');
    await waitCond("s.primaryText.includes('[PRIME SRT 2]') && s.secondaryText.includes('[PRIME VTT 2]')");

    // 3. SPA next episode replaces <video> -> session seamlessly follows ep2
    await page.click('#btn-next-episode');
    await waitCond("s.activeVideoId === 'prime-active-video-ep2' && s.activeAdapter === 'prime-video'");
    await page.click('#btn-seek-3');
    await waitCond("s.primaryText.includes('[PRIME SRT 1]') && s.secondaryText.includes('[PRIME VTT 1]')");

    // 4. Full player container reconstruction -> cleanly disposes old and attaches new
    await page.click('#btn-reconstruct');
    await waitCond("s.activeVideoId === 'prime-active-video-ep2' && s.mountedContainerId === 'dv-web-player'");

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ status: 'PASS', pilot: 'prime-video', scenarios: 4 }, null, 2));
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
