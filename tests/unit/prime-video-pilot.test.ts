// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { parseSrt, parseVtt } from '@subtitleme/subtitle-parser';
import type { SubtitleTrack } from '@subtitleme/shared-types';
import {
  PrimeVideoAdapter,
  createDefaultPlatformRegistry,
} from '../../apps/chrome-extension/src/content/adapters';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import { scoreVideoCandidate } from '../../apps/chrome-extension/src/content/player-detector';

function mockVideoMedia(
  video: HTMLVideoElement,
  opts: { readyState: number; duration: number; paused?: boolean; currentTime?: number },
): void {
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => opts.readyState });
  Object.defineProperty(video, 'duration', { configurable: true, get: () => opts.duration });
  Object.defineProperty(video, 'paused', { configurable: true, get: () => opts.paused ?? true });
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    writable: true,
    value: opts.currentTime ?? 0,
  });
  Object.defineProperty(video, 'textTracks', {
    configurable: true,
    get: () => Object.assign([], { addEventListener: () => {}, removeEventListener: () => {} }),
  });
  video.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 1536,
      height: 730,
      top: 0,
      left: 0,
      right: 1536,
      bottom: 730,
      toJSON: () => ({}),
    }) as DOMRect;
}

function createPrimeVideoDom(): {
  idleVideo: HTMLVideoElement;
  activeRoot: HTMLDivElement;
  activeVideo: HTMLVideoElement;
} {
  const draper = document.createElement('div');
  draper.className = 'draper-player-container';
  const idleSurface = document.createElement('div');
  idleSurface.className = 'atvwebplayersdk-video-surface';
  const idleVideo = document.createElement('video');
  mockVideoMedia(idleVideo, { readyState: 0, duration: 0, paused: true, currentTime: 0 });
  idleSurface.appendChild(idleVideo);
  draper.appendChild(idleSurface);

  const activeRoot = document.createElement('div');
  activeRoot.id = 'dv-web-player';
  activeRoot.className = 'dv-player-fullscreen';
  const activeSurface = document.createElement('div');
  activeSurface.className = 'atvwebplayersdk-video-surface';
  const anonDiv = document.createElement('div');
  const activeVideo = document.createElement('video');
  mockVideoMedia(activeVideo, { readyState: 4, duration: 6204, paused: true, currentTime: 1664 });
  anonDiv.appendChild(activeVideo);
  activeSurface.appendChild(anonDiv);
  activeRoot.appendChild(activeSurface);

  document.body.append(draper, activeRoot);
  return { idleVideo, activeRoot, activeVideo };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Sprint 28.1 Prime Video Compatibility Pilot', () => {
  it('registers PrimeVideoAdapter in default PlatformRegistry without breaking existing priority order', () => {
    const registry = createDefaultPlatformRegistry();
    expect(registry.list().map((a) => a.id)).toEqual([
      'videojs',
      'netflix',
      'prime-video',
      'max',
      'plyr',
      'shaka-player',
    ]);
  });

  it('matches Prime Video via #dv-web-player / .atvwebplayersdk-video-surface and prefers #dv-web-player as overlay container', () => {
    const { activeRoot, activeVideo } = createPrimeVideoDom();
    const adapter = new PrimeVideoAdapter();
    expect(adapter.matches(activeVideo)).toBe(true);
    expect(adapter.getOverlayContainer(activeVideo)).toBe(activeRoot);
    expect(adapter.getLimitationReasons(activeVideo)).toEqual(['custom-caption-renderer']);
  });

  it('scores loaded readyState=4 Prime Video above idle readyState=0 draper placeholder', () => {
    const { idleVideo, activeVideo } = createPrimeVideoDom();
    const ctx = {
      fullscreenElement: null,
      lastInteractionTimestamps: new Map<HTMLVideoElement, number>(),
      now: Date.now(),
      viewportWidth: 1536,
      viewportHeight: 800,
    };
    const idleScore = scoreVideoCandidate(idleVideo, ctx);
    const activeScore = scoreVideoCandidate(activeVideo, ctx);
    expect(activeScore).toBeGreaterThan(idleScore);
  });

  it('renders local SRT + VTT dual overlay on Prime Video, survives SPA episode replacement, and cleans up cleanly', () => {
    const { activeRoot, activeVideo } = createPrimeVideoDom();
    const lifecycle = new PlayerLifecycleManager({ root: document });
    lifecycle.start();

    const activeSession = lifecycle.getActiveSession();
    expect(activeSession?.video).toBe(activeVideo);
    expect(activeSession?.adapter.id).toBe('prime-video');

    const reportBefore = lifecycle.getCompatibilityReport();
    expect(reportBefore.playerName).toBe('Prime Video');
    expect(reportBefore.status).toBe('partially-compatible');
    expect(reportBefore.reasons).toContain('custom-caption-renderer');
    expect(reportBefore.localOverlayAvailable).toBe(true);
    expect(reportBefore.localOverlayActive).toBe(false);

    const srt = parseSrt('1\n00:27:40,000 --> 00:27:50,000\nPrime SRT Primary\n');
    const vtt = parseVtt('WEBVTT\n\n00:27:40.000 --> 00:27:50.000\nPrime VTT Secundária\n');

    const t1: SubtitleTrack = {
      id: 'prime-srt',
      language: 'en',
      label: 'ep1-en.srt',
      source: 'local',
      cues: srt.cues,
      offset: 0,
      enabled: true,
    };
    const t2: SubtitleTrack = {
      id: 'prime-vtt',
      language: 'pt-BR',
      label: 'ep1-pt.vtt',
      source: 'local',
      cues: vtt.cues,
      offset: 0,
      enabled: true,
    };

    lifecycle.syncLocalTracks([t1, t2], t1.id, t2.id);
    activeSession?.syncController.forceSync();

    const host = activeSession?.overlayManager.getHostElement();
    expect(host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent).toBe(
      'Prime SRT Primary',
    );
    expect(host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent).toBe(
      'Prime VTT Secundária',
    );

    const reportActive = lifecycle.getCompatibilityReport();
    expect(reportActive.status).toBe('partially-compatible');
    expect(reportActive.localOverlayActive).toBe(true);

    // Simulate SPA episode replacement (old video removed, new video inserted)
    activeVideo.remove();
    const ep2Video = document.createElement('video');
    mockVideoMedia(ep2Video, { readyState: 4, duration: 3100, paused: false, currentTime: 1665 });
    activeRoot.querySelector('.atvwebplayersdk-video-surface')?.appendChild(ep2Video);
    lifecycle.refresh();

    expect(lifecycle.getActiveSession()?.video).toBe(ep2Video);
    // Duplicate register must not duplicate sessions
    const countBefore = lifecycle.listSessions().length;
    lifecycle.registerVideo(ep2Video);
    expect(lifecycle.listSessions()).toHaveLength(countBefore);

    lifecycle.dispose();
    expect(lifecycle.listSessions()).toHaveLength(0);
    expect(document.querySelectorAll('[data-subtitleme-overlay]')).toHaveLength(0);
  });
});
