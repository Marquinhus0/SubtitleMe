/**
 * Sprint 26.4 E2E — Same-Origin Iframe Compatibility.
 *
 * Injects the production content script bundle (`dist/content/index.js`) ONLY
 * into the main frame (matching `activeTab` + `scripting` without `allFrames`)
 * and verifies real Chromium behavior across all same-origin, nested, Shadow
 * DOM, dynamic, navigation, removal, multi-document, and cross-origin fixtures.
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
  return {
    sessions: sessions.length,
    uniqueVideos: new Set(sessions.map((s) => s.video)).size,
    overlays: countOverlays(document),
    report: c.lifecycle.getCompatibilityReport(),
  };
})()`;

async function run() {
  const { executablePath } = resolveChromeExecutable();
  const serverA = await startQaLabServer({ port: 0 });
  const serverB = await startQaLabServer({ port: 0 });
  const xo = serverB.url.replace(/\/$/, '');
  const urlFor = (fx) =>
    `${serverA.url}subframes/index.html?fx=${fx}&xo=${encodeURIComponent(xo)}`;

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const summary = [];

  async function openMainOnly(fx) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(urlFor(fx), { waitUntil: 'load' });
    // Inject ONLY in main frame — no allFrames!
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
    await scenario('1. Main document video (complete coverage)', async () => {
      const { page, errors } = await openMainOnly('main');
      await waitCond(page, "s.report.status === 'compatible'");
      const s = await snap(page);
      assert.equal(s.sessions, 1);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.evaluatedFrameCount, 1);
      assert.equal(s.report.compatibleFrameCount, 1);
      assert.equal(s.report.textTrackCount, 3);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('2. Same-origin iframe video + live subtitle sync', async () => {
      const { page, errors } = await openMainOnly('same');
      await waitCond(page, "s.sessions === 1 && s.report.status === 'compatible'");
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.evaluatedFrameCount, 2);
      assert.equal(s.report.compatibleFrameCount, 1);
      assert.deepEqual(s.report.languages, ['en', 'es', 'pt-BR']);

      // Drive playback & seek inside the iframe and verify overlay renders cues
      await page.evaluate(`(async () => {
        const doc = document.querySelector('iframe').contentDocument;
        const v = doc.querySelector('video');
        await v.play();
        v.currentTime = 3;
      })()`);
      await page.waitForFunction(
        `(() => {
          const doc = document.querySelector('iframe').contentDocument;
          const host = doc.querySelector('[data-subtitleme-overlay]');
          return Boolean(host && host.shadowRoot && host.shadowRoot.textContent.trim().length > 0);
        })()`,
        null,
        { timeout: 8000 },
      );
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('3. Same-origin iframe with open Shadow DOM', async () => {
      const { page, errors } = await openMainOnly('same-shadow');
      await waitCond(page, "s.sessions === 1 && s.report.status === 'compatible'");
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.textTrackCount, 3);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('4. Nested same-origin iframe', async () => {
      const { page, errors } = await openMainOnly('nested-same');
      await waitCond(page, "s.sessions === 1 && s.report.status === 'compatible'");
      const s = await snap(page);
      assert.equal(s.overlays, 1);
      assert.equal(s.report.evaluatedFrameCount, 3);
      assert.equal(s.report.coverage, 'complete');
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('5. Dynamically inserted same-origin iframe', async () => {
      const { page, errors } = await openMainOnly('dynamic');
      await waitCond(page, 's.sessions === 0');
      await page.evaluate('window.__sf.addDynamicFrame()');
      await waitCond(page, "s.sessions === 1 && s.report.status === 'compatible'");
      const s = await snap(page);
      assert.equal(s.uniqueVideos, 1);
      assert.equal(s.overlays, 1);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('6. Iframe removed during playback & reinserted cleanly', async () => {
      const { page, errors } = await openMainOnly('removal');
      await waitCond(page, 's.sessions === 1');
      await page.evaluate('window.__sf.removeFrames()');
      await waitCond(page, 's.sessions === 0 && s.overlays === 0');
      await page.evaluate('window.__sf.reinsert()');
      await waitCond(page, "s.sessions === 1 && s.overlays === 1 && s.report.status === 'compatible'");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('7. Iframe document replaced by navigation disposes old session', async () => {
      const { page, errors } = await openMainOnly('navigate');
      await waitCond(page, "s.sessions === 1 && s.report.status === 'compatible'");
      await page.evaluate("window.__sf.navigateFirstFrame('frame-empty.html')");
      await waitCond(page, 's.sessions === 0 && s.overlays === 0');
      await page.evaluate("window.__sf.navigateFirstFrame('frame-video.html')");
      await waitCond(page, "s.sessions === 1 && s.overlays === 1 && s.report.status === 'compatible'");
      assert.deepEqual(errors, []);
      await page.close();
    });

    await scenario('8. Cross-origin iframe marked inaccessible (partial coverage)', async () => {
      const { page, errors } = await openMainOnly('cross');
      await waitCond(page, 's.report.inaccessibleFrameCount === 1');
      const s = await snap(page);
      assert.equal(s.sessions, 0);
      assert.equal(s.report.coverage, 'partial');
      assert.ok(s.report.reasons.includes('inaccessible-frames'));
      assert.notEqual(s.report.status, 'compatible');
      assert.deepEqual(errors, []);
      await page.close();

      // Mixed same-origin + cross-origin must NEVER declare full 'compatible'
      const mixed = await openMainOnly('two');
      await waitCond(mixed.page, 's.sessions === 1 && s.report.inaccessibleFrameCount === 1');
      const ms = await snap(mixed.page);
      assert.equal(ms.report.coverage, 'partial');
      assert.equal(ms.report.status, 'partially-compatible');
      assert.equal(ms.report.compatibleFrameCount, 1);
      assert.ok(ms.report.reasons.includes('inaccessible-frames'));
      assert.deepEqual(mixed.errors, []);
      await mixed.page.close();
    });

    await scenario('9. Multiple videos across main document and same-origin iframe', async () => {
      const { page, errors } = await openMainOnly('multi-doc');
      await waitCond(
        page,
        "s.sessions === 2 && s.overlays === 2 && s.report.status === 'compatible' && s.report.evaluatedFrameCount === 2 && s.report.compatibleFrameCount === 2 && s.report.textTrackCount === 6",
      );
      const s = await snap(page);
      assert.equal(s.uniqueVideos, 2);
      assert.equal(s.overlays, 2);
      assert.equal(s.report.coverage, 'complete');
      assert.equal(s.report.evaluatedFrameCount, 2);
      assert.equal(s.report.compatibleFrameCount, 2);
      assert.equal(s.report.textTrackCount, 6);
      assert.deepEqual(errors, []);
      await page.close();
    });
  } finally {
    await browser.close();
    await serverA.close();
    await serverB.close();
  }

  console.log(`[PASS] Sprint 26.4 Same-Origin Iframes E2E: ${summary.length}/9 scenarios`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
