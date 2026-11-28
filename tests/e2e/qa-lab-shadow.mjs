import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startQaLabServer } from '../../tools/qa-lab/server.mjs';
import { resolveChromeExecutable } from './chrome-extension.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bundle = readFileSync(resolve(repoRoot, 'apps/chrome-extension/dist/content/index.js'), 'utf8');

const SENTINEL = "Symbol.for('subtitleme.content.controller')";

// Runs inside the page (main world only because this is a local test harness).
const snapshotFn = `() => {
  const c = window[${SENTINEL}];
  const lifecycle = c.lifecycle;
  const sessions = lifecycle.listSessions();
  const countOverlays = (root) => {
    let n = root.querySelectorAll('[data-subtitleme-overlay]').length;
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) n += countOverlays(el.shadowRoot);
    return n;
  };
  return {
    sessions: sessions.length,
    uniqueVideos: new Set(sessions.map((s) => s.video)).size,
    overlays: countOverlays(document),
    report: lifecycle.getCompatibilityReport(),
  };
}`;

async function main() {
  const { executablePath } = resolveChromeExecutable();
  const lab = await startQaLabServer({ port: 0 });
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const results = [];
  const base = lab.url.replace(/\/$/, '') + '/shadow-dom.html';
  const snap = (page) => page.evaluate(`(${snapshotFn})()`);
  const waitSessions = (page, n) =>
    page.waitForFunction(`(${snapshotFn})().sessions === ${n}`, null, { timeout: 5000 });

  async function open(fx) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}?fx=${fx}`, { waitUntil: 'load' });
    await page.addScriptTag({ content: bundle });
    return { page, errors };
  }
  async function record(name, fn) {
    await fn();
    results.push(`[PASS] ${name}`);
    console.log(`[PASS] ${name}`);
  }

  try {
    await record('FX1 conventional DOM video', async () => {
      const { page, errors } = await open('1');
      await waitSessions(page, 1);
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.adapterId, 'html5-generic');
      await page.waitForFunction(`(${snapshotFn})().report.status === 'compatible'`, null, { timeout: 8000 });
      const r = (await snap(page)).report;
      assert.equal(r.textTrackCount, 3);
      assert.deepEqual(r.languages, ['en', 'es', 'pt-BR']);
      assert.ok(r.cueCount > 0);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await record('FX2 open shadow root video + diagnostics + sync', async () => {
      const { page, errors } = await open('2');
      await waitSessions(page, 1);
      assert.equal((await snap(page)).overlays, 1);
      await page.waitForFunction(`(${snapshotFn})().report.status === 'compatible'`, null, { timeout: 8000 });
      // Playback + seek inside the shadow tree must drive the (single) session.
      await page.evaluate(`(async () => {
        const find = (root) => { const v = root.querySelector('video'); if (v) return v;
          for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { const r = find(el.shadowRoot); if (r) return r; } return null; };
        const v = find(document); await v.play(); v.currentTime = 3; })()`);
      await page.waitForFunction(`(() => {
        const o = (function f(root){ const h = root.querySelector('[data-subtitleme-overlay]'); if (h) return h;
          for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { const r = f(el.shadowRoot); if (r) return r; } return null; })(document);
        return !!o && o.shadowRoot && o.shadowRoot.textContent.trim().length > 0; })()`, null, { timeout: 8000 });
      assert.deepEqual(errors, []);
      await page.close();
    });

    await record('FX3 nested open shadow roots', async () => {
      const { page } = await open('3');
      await waitSessions(page, 1);
      const s = await snap(page);
      assert.equal(s.uniqueVideos, 1);
      assert.equal(s.overlays, 1);
      await page.close();
    });

    await record('FX4 dynamically added open shadow video (no duplicates)', async () => {
      const { page } = await open('4');
      assert.equal((await snap(page)).sessions, 0);
      assert.equal((await snap(page)).report.status, 'unknown');
      await page.evaluate('window.__lab.addDynamic()');
      await waitSessions(page, 1);
      await page.waitForTimeout(500);
      const s = await snap(page);
      assert.equal(s.sessions, 1);
      assert.equal(s.overlays, 1);
      await page.close();
    });

    await record('FX5 dynamic removal disposes session and overlay', async () => {
      const { page } = await open('5');
      await page.evaluate('window.__lab.addDynamic()');
      await waitSessions(page, 1);
      await page.evaluate('window.__lab.removeDynamic()');
      await waitSessions(page, 0);
      assert.equal((await snap(page)).overlays, 0);
      // Re-adding after removal works (no stale observer state).
      await page.evaluate('window.__lab.addDynamic()');
      await waitSessions(page, 1);
      await page.close();
    });

    await record('FX6 two videos in distinct shadow roots', async () => {
      const { page } = await open('6');
      await waitSessions(page, 2);
      const s = await snap(page);
      assert.equal(s.uniqueVideos, 2);
      assert.equal(s.overlays, 2);
      assert.equal(s.report.videoCount, 2);
      await page.close();
    });

    await record('FX7 closed shadow root is never accessed', async () => {
      const { page } = await open('7');
      await page.waitForTimeout(800);
      const s = await snap(page);
      assert.equal(s.sessions, 0);
      assert.equal(s.report.status, 'unknown');
      const hostShadow = await page.evaluate("document.querySelector('[data-fixture-host=closed]').shadowRoot");
      assert.equal(hostShadow, null);
      await page.close();
    });

    await record('FX-L shadow attached after insertion is picked up on user interaction', async () => {
      const { page } = await open('4');
      await page.evaluate('window.__lab.addLateShadow()');
      await page.waitForTimeout(500);
      const before = (await snap(page)).sessions; // known limitation: may be 0
      await page.mouse.click(20, 60);
      await page.evaluate('window.__lab.addLateShadow && document.querySelector("[data-fixture-host=late]").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }))');
      await waitSessions(page, 1);
      console.log(`       (sessions before interaction: ${before})`);
      await page.close();
    });
  } finally {
    await browser.close();
    await lab.close?.();
  }
  console.log(`[PASS] Shadow DOM QA Lab: ${results.length} scenarios`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
