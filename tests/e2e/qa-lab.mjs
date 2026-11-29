import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startQaLabServer } from '../../tools/qa-lab/server.mjs';
import { resolveChromeExecutable } from './chrome-extension.mjs';

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '../..');
const localContentBundlePath = resolve(repoRoot, 'apps/chrome-extension/dist/content/index.js');
const screenshotDir = resolve(tmpdir(), 'subtitleme-qa-lab-evidence');

async function run() {
  const { executablePath, source } = resolveChromeExecutable();
  const lab = await startQaLabServer({ port: 0 });
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // =========================================================================
    // SUITE 1 — Automated QA Lab Environment Verification (QA-01, QA-02, QA-03)
    // =========================================================================
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(lab.url, { waitUntil: 'networkidle' });

    // QA-01: Video element exists, metadata & frames load, duration ~25s, playback works
    await page.waitForFunction(() => {
      const v = document.getElementById('qa-video');
      return Boolean(v && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration >= 24);
    });

    const videoInfo = await page.evaluate(() => {
      const v = document.getElementById('qa-video');
      return {
        duration: Number(v.duration.toFixed(2)),
        width: v.videoWidth,
        height: v.videoHeight,
        readyState: v.readyState,
        textTrackCount: v.textTracks.length,
      };
    });
    assert.equal(videoInfo.width, 960, 'Expected 960px video width');
    assert.equal(videoInfo.height, 540, 'Expected 540px video height');
    assert.equal(videoInfo.textTrackCount, 3, 'Expected 3 native tracks in video.textTracks');

    // Play & pause verification
    const playbackCheck = await page.evaluate(async () => {
      const v = document.getElementById('qa-video');
      v.muted = true;
      v.currentTime = 0.2;
      await v.play();
      await new Promise((r) => setTimeout(r, 450));
      const playedTime = v.currentTime;
      const wasPlaying = !v.paused;
      v.pause();
      return { playedTime, wasPlaying, pausedAfter: v.paused };
    });
    assert.ok(playbackCheck.wasPlaying, 'Video should enter playing state');
    assert.ok(playbackCheck.playedTime > 0.3, 'Video currentTime should advance during playback');
    assert.ok(playbackCheck.pausedAfter, 'Video should pause cleanly');

    // QA-02: Load all 3 native WebVTT tracks and confirm real cues (6 per language)
    await page.click('#btn-preload-hidden');
    await page.waitForFunction(() => {
      const v = document.getElementById('qa-video');
      if (!v || v.textTracks.length !== 3) return false;
      return Array.from(v.textTracks).every((t) => t.cues && t.cues.length === 6);
    });

    const tracksSnapshot = await page.evaluate(() => {
      const v = document.getElementById('qa-video');
      return Array.from(v.textTracks).map((t) => ({
        label: t.label,
        language: t.language,
        kind: t.kind,
        mode: t.mode,
        cueCount: t.cues ? t.cues.length : 0,
      }));
    });
    assert.deepEqual(
      tracksSnapshot.map((t) => t.language),
      ['pt-BR', 'en', 'es'],
      'Expected exact native track languages pt-BR, en, es',
    );
    for (const track of tracksSnapshot) {
      assert.equal(track.kind, 'subtitles');
      assert.equal(track.cueCount, 6, `Expected 6 cues for ${track.language}`);
    }

    // QA-03: Select each language individually at t = 1.5s and confirm distinct active cue
    await page.evaluate(() => {
      document.getElementById('qa-video').currentTime = 1.5;
    });

    const individualResults = {};
    for (const [btnId, lang, expectedToken] of [
      ['#btn-lang-pt', 'pt-BR', '[PT-BR 1/6]'],
      ['#btn-lang-en', 'en', '[EN 1/6]'],
      ['#btn-lang-es', 'es', '[ES 1/6]'],
    ]) {
      await page.click(btnId);
      await page.waitForFunction(
        ({ targetLang, token }) => {
          const v = document.getElementById('qa-video');
          const track = Array.from(v.textTracks).find((t) => t.language === targetLang);
          return Boolean(
            track &&
              track.mode === 'showing' &&
              track.activeCues &&
              track.activeCues.length > 0 &&
              track.activeCues[0].text.includes(token),
          );
        },
        { targetLang: lang, token: expectedToken },
      );
      individualResults[lang] = await page.evaluate((targetLang) => {
        const v = document.getElementById('qa-video');
        const track = Array.from(v.textTracks).find((t) => t.language === targetLang);
        return track?.activeCues?.[0]?.text ?? '';
      }, lang);
    }

    // Confirm diagnostic panel reflects real tracks and events
    const diagSummary = await page.evaluate(() => ({
      trackCountText: document.getElementById('diag-track-count')?.textContent?.trim(),
      tableRowCount: document.querySelectorAll('#diag-tracks-body tr').length,
      recordedEventNames: [...new Set((window.__qaLabEvents || []).map((e) => e.name))],
    }));
    assert.equal(diagSummary.trackCountText, '3');
    assert.equal(diagSummary.tableRowCount, 3);
    for (const expectedEvt of ['loadedmetadata', 'loadeddata', 'play', 'pause', 'cuechange']) {
      assert.ok(
        diagSummary.recordedEventNames.includes(expectedEvt),
        `Expected diagnostic event "${expectedEvt}" to be recorded`,
      );
    }

    // =========================================================================
    // SUITE 2 — Automated Local Chrome Extension Integration (QA-04, QA-05, QA-06)
    // Uses local apps/chrome-extension/dist/content/index.js without touching CWS ZIP
    // =========================================================================
    let extensionIntegration = { executed: false, reason: 'Local dist/content/index.js not found' };
    if (existsSync(localContentBundlePath)) {
      const extPage = await browser.newPage({ viewport: { width: 1280, height: 860 } });
      extPage.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      extPage.on('pageerror', (err) => pageErrors.push(err.message));

      await extPage.goto(lab.url, { waitUntil: 'networkidle' });
      await extPage.waitForFunction(() => {
        const v = document.getElementById('qa-video');
        return Boolean(v && v.readyState >= 2 && v.textTracks.length === 3);
      });

      const contentBundle = readFileSync(localContentBundlePath, 'utf-8');
      await extPage.addScriptTag({ content: contentBundle });
      await extPage.waitForSelector('#qa-player-container [data-subtitleme-overlay]');

      // Observer should ensure all 3 native tracks are active (not disabled) with 6 cues loaded each
      await extPage.waitForFunction(() => {
        const v = document.getElementById('qa-video');
        return (
          v &&
          v.textTracks.length === 3 &&
          Array.from(v.textTracks).every(
            (t) => t.mode !== 'disabled' && t.cues && t.cues.length === 6,
          )
        );
      });

      // Verify simultaneous dual cues across seek positions (Cue 1 -> Cue 3 -> Cue 5 -> Cue 1)
      const syncChecks = [];
      for (const [seekBtn, expectedCueNum] of [
        ['#btn-seek-start', '1/6'],
        ['#btn-seek-mid', '3/6'],
        ['#btn-seek-late', '5/6'],
        ['#btn-seek-start', '1/6'],
      ]) {
        await extPage.click(seekBtn);
        await extPage.waitForFunction((cueNum) => {
          const host = document.querySelector('#qa-player-container [data-subtitleme-overlay]');
          const p = host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent ?? '';
          const s = host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent ?? '';
          return p.includes(cueNum) && s.includes(cueNum) && p !== s;
        }, expectedCueNum);

        const pair = await extPage.evaluate(() => {
          const host = document.querySelector('#qa-player-container [data-subtitleme-overlay]');
          return {
            primary: host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent?.trim() ?? '',
            secondary: host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent?.trim() ?? '',
          };
        });
        syncChecks.push({ seekBtn, expectedCueNum, ...pair });
      }

      // Capture visual evidence screenshot into a unique temporary path (AUD-29.3-06)
      mkdirSync(screenshotDir, { recursive: true });
      await extPage.click('#btn-seek-mid');
      await extPage.waitForTimeout(200);
      const evidenceFile = resolve(screenshotDir, `qa-lab-evidence-${Date.now()}-${process.pid}.png`);
      await extPage.screenshot({ path: evidenceFile });

      extensionIntegration = {
        executed: true,
        allThreeTracksLoadedByObserver: true,
        syncChecks,
      };
      await extPage.close();
    }

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          browserSource: source,
          videoInfo,
          playbackCheck,
          tracksSnapshot,
          individualResults,
          diagSummary,
          extensionIntegration,
          consoleErrors: consoleErrors.length,
          pageErrors: pageErrors.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    await lab.close();
  }
}

run().catch((err) => {
  console.error('[FAIL] SubtitleMe Local QA Lab E2E failed:', err);
  process.exitCode = 1;
});
