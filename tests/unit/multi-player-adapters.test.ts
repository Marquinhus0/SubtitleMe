// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import {
  PlyrAdapter,
  ShakaPlayerAdapter,
  VideoJsAdapter,
  createDefaultPlatformRegistry,
} from '../../apps/chrome-extension/src/content/adapters';
import { collectCompatibilityDiagnostics } from '../../apps/chrome-extension/src/content/compatibility-diagnostics';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import CompatibilityPanel from '../../apps/chrome-extension/src/components/CompatibilityPanel.vue';
import type { CompatibilityReport } from '@subtitleme/shared-types';

function attachMockTextTracks(
  video: HTMLVideoElement,
  specs: Array<{ language: string; label: string; kind?: TextTrackKind; cues?: Array<{ start: number; end: number; text: string }> }>,
): void {
  const tracks = specs.map((spec, idx) => {
    const cues = (spec.cues ?? []).map((c, i) => ({
      id: `cue-${idx}-${i}`,
      startTime: c.start,
      endTime: c.end,
      text: c.text,
    }));
    const listeners = new Map<string, Set<EventListener>>();
    return {
      id: `track-${spec.language}`,
      kind: spec.kind ?? 'subtitles',
      label: spec.label,
      language: spec.language,
      mode: 'hidden' as TextTrackMode,
      cues,
      activeCues: [],
      addEventListener: (type: string, fn: EventListener) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
    };
  });

  const trackList = Object.assign([...tracks], {
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  Object.defineProperty(video, 'textTracks', {
    configurable: true,
    get: () => trackList,
  });
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Sprint 26.5 Multi-Player Adapters', () => {
  it('registers Video.js, Netflix, Prime Video, Plyr, and Shaka above html5-generic fallback in deterministic priority order', () => {
    const registry = createDefaultPlatformRegistry();
    expect(registry.list().map((a) => a.id)).toEqual([
      'videojs',
      'netflix',
      'prime-video',
      'max',
      'plyr',
      'shaka-player',
    ]);
    expect(registry.getFallback()?.id).toBe('html5-generic');
  });

  it('matches Video.js via .video-js / .vjs-tech and mounts overlay on .video-js container', () => {
    const container = document.createElement('div');
    container.className = 'video-js';
    const video = document.createElement('video');
    video.className = 'vjs-tech';
    container.appendChild(video);
    document.body.appendChild(container);

    const registry = createDefaultPlatformRegistry();
    const selection = registry.select(video);
    expect(selection?.adapter.id).toBe('videojs');
    expect(selection?.adapter.playerName).toBe('Video.js');
    expect(selection?.isFallback).toBe(false);
    expect(selection?.adapter.getOverlayContainer(video)).toBe(container);
  });

  it('matches Plyr via .plyr / .plyr__video-wrapper and mounts overlay on .plyr root', () => {
    const root = document.createElement('div');
    root.className = 'plyr plyr--video';
    const wrapper = document.createElement('div');
    wrapper.className = 'plyr__video-wrapper';
    const video = document.createElement('video');
    wrapper.appendChild(video);
    root.appendChild(wrapper);
    document.body.appendChild(root);

    const registry = createDefaultPlatformRegistry();
    const selection = registry.select(video);
    expect(selection?.adapter.id).toBe('plyr');
    expect(selection?.adapter.playerName).toBe('Plyr');
    expect(selection?.isFallback).toBe(false);
    expect(selection?.adapter.getOverlayContainer(video)).toBe(root);
  });

  it('falls back to html5-generic for bare HTML5 / HLS.js videos without invasive inspection', () => {
    const wrapper = document.createElement('div');
    const video = document.createElement('video');
    wrapper.appendChild(video);
    document.body.appendChild(wrapper);

    attachMockTextTracks(video, [
      { language: 'en', label: 'English (HLS)', cues: [{ start: 1, end: 3, text: 'Hello' }] },
      { language: 'pt-BR', label: 'Português (HLS)', cues: [{ start: 1, end: 3, text: 'Olá' }] },
    ]);

    const registry = createDefaultPlatformRegistry();
    const selection = registry.select(video);
    expect(selection?.adapter.id).toBe('html5-generic');
    expect(selection?.adapter.playerName).toBe('HTML5 Native');
    expect(selection?.isFallback).toBe(true);

    const report = collectCompatibilityDiagnostics({
      video,
      videoCount: 1,
      registry,
    });
    expect(report.status).toBe('compatible');
    expect(report.adapterId).toBe('html5-generic');
    expect(report.playerName).toBe('HTML5 Native');
    expect(report.languages).toEqual(['en', 'pt-BR']);
    expect(report.cueCount).toBe(2);
  });

  it('reports Shaka Player with .shaka-text-container and no native tracks as partially-compatible with custom-caption-renderer', () => {
    const container = document.createElement('div');
    container.className = 'shaka-video-container';
    const video = document.createElement('video');
    video.setAttribute('data-shaka-player', '');
    const textContainer = document.createElement('div');
    textContainer.className = 'shaka-text-container';
    container.append(video, textContainer);
    document.body.appendChild(container);

    attachMockTextTracks(video, []);

    const registry = createDefaultPlatformRegistry();
    const report = collectCompatibilityDiagnostics({
      video,
      videoCount: 1,
      registry,
    });

    expect(report.adapterId).toBe('shaka-player');
    expect(report.playerName).toBe('Shaka Player');
    expect(report.usedFallback).toBe(false);
    expect(report.overlayContainerAvailable).toBe(true);
    expect(report.status).toBe('partially-compatible');
    expect(report.reasons).toContain('no-text-tracks');
    expect(report.reasons).toContain('custom-caption-renderer');
  });

  it('reports Shaka Player with native TextTrack cues as compatible without custom-caption-renderer reason', () => {
    const container = document.createElement('div');
    container.className = 'shaka-video-container';
    const video = document.createElement('video');
    video.setAttribute('data-shaka-player', '');
    container.appendChild(video);
    document.body.appendChild(container);

    attachMockTextTracks(video, [
      { language: 'en', label: 'English', cues: [{ start: 1, end: 4, text: 'Shaka native' }] },
    ]);

    const registry = createDefaultPlatformRegistry();
    const report = collectCompatibilityDiagnostics({
      video,
      videoCount: 1,
      registry,
    });

    expect(report.adapterId).toBe('shaka-player');
    expect(report.playerName).toBe('Shaka Player');
    expect(report.status).toBe('compatible');
    expect(report.reasons).toEqual([]);
  });

  it('prevents duplicate sessions and handles removal + reinitialization cleanly in PlayerLifecycleManager', () => {
    const container = document.createElement('div');
    container.className = 'video-js';
    const video = document.createElement('video');
    video.className = 'vjs-tech';
    container.appendChild(video);
    document.body.appendChild(container);
    attachMockTextTracks(video, [
      { language: 'en', label: 'English', cues: [{ start: 1, end: 3, text: 'Line 1' }] },
    ]);

    const lifecycle = new PlayerLifecycleManager({ root: document });
    lifecycle.start();

    expect(lifecycle.listSessions()).toHaveLength(1);
    expect(lifecycle.listSessions()[0]?.adapter.id).toBe('videojs');

    // Duplicate registration attempt must return existing session without creating a second one
    const first = lifecycle.listSessions()[0];
    const again = lifecycle.registerVideo(video);
    expect(again).toBe(first);
    expect(lifecycle.listSessions()).toHaveLength(1);

    // Unregister & re-register with a new Plyr player
    lifecycle.unregisterVideo(video);
    expect(lifecycle.listSessions()).toHaveLength(0);

    const plyrRoot = document.createElement('div');
    plyrRoot.className = 'plyr';
    const plyrWrap = document.createElement('div');
    plyrWrap.className = 'plyr__video-wrapper';
    const plyrVideo = document.createElement('video');
    plyrWrap.appendChild(plyrVideo);
    plyrRoot.appendChild(plyrWrap);
    document.body.appendChild(plyrRoot);
    attachMockTextTracks(plyrVideo, [
      { language: 'pt-BR', label: 'Português', cues: [{ start: 1, end: 3, text: 'Linha 1' }] },
    ]);

    lifecycle.refresh();
    expect(lifecycle.listSessions()).toHaveLength(1);
    expect(lifecycle.listSessions()[0]?.adapter.id).toBe('plyr');
    expect(lifecycle.getCompatibilityReport().playerName).toBe('Plyr');

    lifecycle.dispose();
  });

  it('renders playerName and custom-caption-renderer guidance cleanly in CompatibilityPanel', () => {
    setActivePinia(createPinia());
    const report: CompatibilityReport = {
      status: 'partially-compatible',
      videoDetected: true,
      videoCount: 1,
      isTopFrame: true,
      adapterId: 'shaka-player',
      playerName: 'Shaka Player',
      usedFallback: false,
      textTrackCount: 0,
      subtitleTrackKinds: [],
      languages: [],
      cueCount: 0,
      overlayContainerAvailable: true,
      fullscreen: false,
      reasons: ['no-text-tracks', 'custom-caption-renderer'],
    };

    const w = mount(CompatibilityPanel, { props: { report } });
    expect(w.get('[data-testid=compat-status]').text()).toBe('Partially compatible');
    expect(w.get('[data-testid=compat-adapter]').text()).toBe('Shaka Player');
    expect(w.get('[data-testid=compat-message]').text()).toContain('Import File');
  });

  it('handles adapter edge cases safely (non-matching videos)', () => {
    const bare = document.createElement('video');
    document.body.appendChild(bare);
    expect(new VideoJsAdapter().matches(bare)).toBe(false);
    expect(new PlyrAdapter().matches(bare)).toBe(false);
    expect(new ShakaPlayerAdapter().matches(bare)).toBe(false);
  });
});
