/* global chrome */
/**
 * EXPERIMENTAL (Sprint 26.3) — subframe feasibility measurements.
 *
 * IMPORTANT METHODOLOGY NOTE: Playwright injects through the DevTools protocol,
 * which is NOT subject to extension permissions. Strategies E1–E3 therefore
 * measure what SubtitleMe's code does once it is *present* in a frame (or reaches
 * into a frame the browser lets the parent reach); they do NOT prove that Chrome
 * would permit an extension to inject there. Section R exercises the real
 * chrome.scripting API of the loaded extension. activeTab can only be granted by
 * a real user gesture, which automation cannot produce (and must not fake), so R
 * records the no-grant baseline only.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startQaLabServer } from '../../tools/qa-lab/server.mjs';
import { aggregateFrameReports, classifyInjectionError } from '../../tools/subframe-prototype/frame-analysis.mjs';
import { resolveChromeExecutable } from './chrome-extension.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const probe = readFileSync(resolve(repoRoot, 'tools/subframe-prototype/dist/probe.js'), 'utf8');
const extensionDir = resolve(repoRoot, 'apps/chrome-extension/dist');

const SCENARIOS = [
  ['S1', 'main', 'Main page with video'],
  ['S2', 'same', 'Same-origin iframe (video + 3 WebVTT tracks)'],
  ['S3', 'cross', 'Cross-origin iframe (other port)'],
  ['S4a', 'nested-same', 'Nested iframe, all same-origin'],
  ['S4b', 'nested-cross', 'Nested: same-origin parent frame, cross-origin child'],
  ['S5', 'two', 'Two iframes with distinct videos (same + cross)'],
  ['S6', 'dynamic', 'Iframe inserted dynamically after injection'],
  ['S7', 'removal', 'Iframe removed during playback'],
  ['S8', 'no-video', 'Frame without video'],
  ['S9', 'sandboxed', 'Sandboxed iframe (opaque origin)'],
];

const results = { generatedFrom: 'tests/e2e/subframe-prototype.mjs', scenarios: {}, real: {} };

async function frameSnapshot(frame) {
  return frame.evaluate(() => window.__sfApi?.snapshot(document) ?? null).catch(() => null);
}
async function startIn(frame) {
  await frame.addScriptTag({ content: probe });
  return frame.evaluate(() => window.__sfApi.start(document));
}
const settle = (page, ms = 900) => page.waitForTimeout(ms);

async function run() {
  const { executablePath } = resolveChromeExecutable();
  const A = await startQaLabServer({ port: 0 });
  const B = await startQaLabServer({ port: 0 });
  const xo = B.url.replace(/\/$/, '');
  const urlFor = (fx) => `${A.url}subframes/index.html?fx=${fx}&xo=${encodeURIComponent(xo)}`;
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu'] });

  try {
    for (const [id, fx, title] of SCENARIOS) {
      const row = { title, fx };

      // ---- E1: main frame only (today's production behaviour)
      {
        const page = await browser.newPage();
        await page.goto(urlFor(fx), { waitUntil: 'load' });
        await startIn(page.mainFrame());
        await settle(page);
        if (fx === 'dynamic') await page.evaluate(() => window.__sf.addDynamicFrame());
        if (fx === 'removal') await page.evaluate(() => window.__sf.removeFrames());
        await settle(page);
        const s = await frameSnapshot(page.mainFrame());
        row.mainOnly = {
          framesInTab: page.frames().length,
          framesReached: 1,
          videosDetected: s.videos,
          sessions: s.sessions,
          overlays: s.overlays,
          nativeTracks: s.report.textTrackCount,
          diagnostic: s.report.status,
        };
        assert.equal(s.overlays, s.sessions, `${id} E1 overlays==sessions`);
        await page.close();
      }

      // ---- E2: simulated allFrames delivery (upper bound; NOT a permission test)
      {
        const page = await browser.newPage();
        await page.goto(urlFor(fx), { waitUntil: 'load' });
        for (const f of page.frames()) await startIn(f);
        await settle(page, 1200);
        let dynamicNote = null;
        if (fx === 'dynamic') {
          const before = page.frames().length;
          await page.evaluate(() => window.__sf.addDynamicFrame());
          await settle(page, 1200);
          const fresh = page.frames().find((f) => f !== page.mainFrame());
          const hasController = fresh ? await frameSnapshot(fresh) : null;
          dynamicNote = {
            framesBefore: before,
            framesAfter: page.frames().length,
            newFrameHasSubtitleMe: hasController !== null,
            note: 'executeScript is one-shot: frames created later are not covered until re-injection',
          };
        }
        let removalNote = null;
        if (fx === 'removal') {
          await page.evaluate(() => window.__sf.removeFrames());
          await settle(page, 600);
          removalNote = { framesAfterRemoval: page.frames().length };
        }
        const per = [];
        let doubleInjectNew = null;
        for (const f of page.frames()) {
          const snap = await frameSnapshot(f);
          per.push({ frameKey: `f${per.length}`, ok: snap !== null, errorKind: snap ? undefined : 'internal', report: snap?.report, raw: snap });
        }
        // Re-injection must be idempotent per frame (no duplicate sessions/overlays).
        const mainF = page.mainFrame();
        doubleInjectNew = await startIn(mainF);
        const agg = aggregateFrameReports(per.map((p) => ({ frameKey: p.frameKey, ok: p.ok, errorKind: p.errorKind, report: p.report })));
        const sessions = per.reduce((n, p) => n + (p.raw?.sessions ?? 0), 0);
        const overlays = per.reduce((n, p) => n + (p.raw?.overlays ?? 0), 0);
        row.allFramesSimulated = {
          framesInTab: page.frames().length,
          framesReached: agg.framesReached,
          videosDetected: per.reduce((n, p) => n + (p.raw?.videos ?? 0), 0),
          sessions,
          overlays,
          nativeTracks: per.reduce((n, p) => n + (p.raw?.report.textTrackCount ?? 0), 0),
          aggregateDiagnostic: agg.status,
          perFrameDiagnostics: agg.perFrame.map((p) => p.status),
          reinjectionCreatedDuplicate: doubleInjectNew,
          ...(dynamicNote ? { dynamic: dynamicNote } : {}),
          ...(removalNote ? { removal: removalNote } : {}),
        };
        assert.equal(overlays, sessions, `${id} E2 overlays==sessions`);
        assert.equal(doubleInjectNew, false, `${id} re-injection must be idempotent`);
        await page.close();
      }

      // ---- E3: zero-permission alternative — parent reaches same-origin iframes only
      {
        const page = await browser.newPage();
        await page.goto(urlFor(fx), { waitUntil: 'load' });
        const main = page.mainFrame();
        await startIn(main);
        await settle(page, 600);
        const reach = await main.evaluate(() => {
          const r = window.__sfApi.reachableFrameDocuments(document);
          return { reached: r.reached.length, blocked: r.blocked };
        });
        const sameOriginVideos = await main.evaluate(() => {
          const r = window.__sfApi.reachableFrameDocuments(document);
          return r.reached.reduce((n, d) => n + d.querySelectorAll('video').length, 0);
        });
        // Try the production lifecycle on each reachable document from the parent realm.
        const cross = await main.evaluate(() => {
          const r = window.__sfApi.reachableFrameDocuments(document);
          let started = 0;
          let sessions = 0;
          for (const d of r.reached) {
            try {
              if (window.__sfApi.start(d)) started += 1;
              sessions += window.__sfApi.snapshot(d)?.sessions ?? 0;
            } catch (e) {
              return { error: String(e) };
            }
          }
          return { started, sessions };
        });
        await settle(page, 800);
        const sessionsAfter = await main.evaluate(() => {
          const r = window.__sfApi.reachableFrameDocuments(document);
          return r.reached.reduce((n, d) => n + (window.__sfApi.snapshot(d)?.sessions ?? 0), 0);
        });
        row.parentTraversal = {
          iframesReachable: reach.reached,
          iframesBlockedByBrowser: reach.blocked,
          videosInReachableFrames: sameOriginVideos,
          lifecyclesStarted: cross.started ?? 0,
          sessionsCreated: sessionsAfter,
          error: cross.error ?? null,
        };
        await page.close();
      }

      results.scenarios[id] = row;
      console.log(`[DONE] ${id} ${title}`);
    }

    // ---- R: real chrome.scripting behaviour of the loaded extension (no activeTab grant possible)
    const userDataDir = mkdtempSync(resolve(tmpdir(), 'subtitleme-sf-'));
    const ctx = await chromium.launchPersistentContext(userDataDir, {
      executablePath,
      headless: false,
      args: ['--headless=new', '--no-sandbox', '--disable-gpu', `--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    });
    try {
      let [sw] = ctx.serviceWorkers();
      if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
      const manifest = await sw.evaluate(() => {
        const m = chrome.runtime.getManifest();
        return { version: m.version, permissions: m.permissions, host_permissions: m.host_permissions ?? null };
      });
      const page = await ctx.newPage();
      await page.goto(urlFor('same'), { waitUntil: 'load' });
      await page.bringToFront();
      const attempt = (opts) =>
        sw.evaluate(async (o) => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (!tab) return { ok: false, message: 'no active tab' };
          try {
            const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, ...o }, files: ['content/index.js'] });
            return { ok: true, frames: res.length };
          } catch (e) {
            return { ok: false, message: String(e?.message ?? e) };
          }
        }, opts);
      const mainOnly = await attempt({});
      const all = await attempt({ allFrames: true });
      results.real = {
        manifest,
        activeTabGranted: false,
        mainOnly: { ...mainOnly, kind: classifyInjectionError(mainOnly.message) },
        allFrames: { ...all, kind: classifyInjectionError(all.message) },
        note: 'activeTab requires a real user gesture (toolbar click, shortcut, context menu). Automation cannot grant it, so only the no-grant baseline is measured. Grant-dependent behaviour is documented from Chrome documentation, not measured.',
      };
      assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'scripting', 'storage']);
      assert.equal(manifest.host_permissions, null);
    } finally {
      await ctx.close();
    }
  } finally {
    await browser.close();
    await A.close();
    await B.close();
  }

  const out = resolve(repoRoot, 'docs/sprint26-3-subframe-results.json');
  writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results, null, 2));
  console.log('[PASS] Subframe prototype measurements completed');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
