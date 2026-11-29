// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { DEFAULT_SETTINGS, type SubtitleTrack } from '@subtitleme/shared-types';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import {
  resetSubtitleRepository,
  setSubtitleRepository,
  useSubtitleStore,
} from '../../apps/chrome-extension/src/stores/subtitle.store';
import type { LocalSubtitleRecord, LocalSubtitleRepository } from '@subtitleme/subtitle-storage';

function makeLocalTrack(
  id: string,
  language: string,
  label: string,
  cues: Array<{ start: number; end: number; text: string }>,
): SubtitleTrack {
  return {
    id,
    language,
    label,
    source: 'local',
    offset: 0,
    enabled: true,
    cues: cues.map((c, idx) => ({
      id: `${id}-cue-${idx + 1}`,
      start: c.start,
      end: c.end,
      text: c.text,
    })),
  };
}

function createMockVideo(options: {
  width?: number;
  height?: number;
  readyState?: number;
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  playbackRate?: number;
} = {}): HTMLVideoElement {
  const video = document.createElement('video');
  const w = options.width ?? 1280;
  const h = options.height ?? 720;

  Object.defineProperty(video, 'readyState', {
    configurable: true,
    writable: true,
    value: options.readyState ?? 4,
  });
  Object.defineProperty(video, 'duration', {
    configurable: true,
    writable: true,
    value: options.duration ?? 3600,
  });
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    writable: true,
    value: options.currentTime ?? 0,
  });
  Object.defineProperty(video, 'paused', {
    configurable: true,
    writable: true,
    value: options.paused ?? false,
  });
  Object.defineProperty(video, 'playbackRate', {
    configurable: true,
    writable: true,
    value: options.playbackRate ?? 1,
  });
  Object.defineProperty(video, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(video, 'clientHeight', { configurable: true, value: h });
  video.getBoundingClientRect = () =>
    ({
      width: w,
      height: h,
      top: 0,
      left: 0,
      right: w,
      bottom: h,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  return video;
}

function getOverlayLines(host: HTMLElement | null): { primary: string; secondary: string } {
  const shadow = host?.shadowRoot;
  if (!shadow) return { primary: '', secondary: '' };
  const primaryEl = shadow.querySelector('[data-slot="primary"]');
  const secondaryEl = shadow.querySelector('[data-slot="secondary"]');
  return {
    primary: primaryEl && !primaryEl.classList.contains('sm-hidden') ? primaryEl.textContent ?? '' : '',
    secondary:
      secondaryEl && !secondaryEl.classList.contains('sm-hidden') ? secondaryEl.textContent ?? '' : '',
  };
}

describe('Sprint 28.4 — Dual Subtitle Experience (Hybrid Mode & Dual Local)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setActivePinia(createPinia());
  });

  afterEach(() => {
    document.body.innerHTML = '';
    resetSubtitleRepository();
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    });
  });

  it('renders two independent local tracks simultaneously with independent offsets, seek, pause, and playbackRate', () => {
    const wrapper = document.createElement('div');
    wrapper.className = 'watch-video--player-view';
    const video = createMockVideo({ currentTime: 2.0 });
    wrapper.appendChild(video);
    document.body.appendChild(wrapper);

    const lifecycle = new PlayerLifecycleManager({ root: document, initialSettings: DEFAULT_SETTINGS });
    lifecycle.start();

    const enTrack = makeLocalTrack('rec-en', 'en', 'episode.en.srt', [
      { start: 1000, end: 4000, text: 'Hello from English' },
      { start: 6000, end: 9000, text: 'Second English cue' },
    ]);
    const ptTrack = makeLocalTrack('rec-pt', 'pt-BR', 'episode.pt.vtt', [
      { start: 1000, end: 4000, text: 'Olá em Português' },
      { start: 6000, end: 9000, text: 'Segunda legenda em Português' },
    ]);

    lifecycle.syncLocalTracks([enTrack, ptTrack], 'rec-en', 'rec-pt');

    const session = lifecycle.getActiveSession();
    expect(session).not.toBeNull();
    if (!session) throw new Error('Expected active session');
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Hello from English',
      secondary: 'Olá em Português',
    });

    // Independent offset: delay secondary by +1500ms so at t=2000ms adjusted secondary time is 500ms (before 1000ms)
    lifecycle.handleMessage({
      type: 'SET_TRACK_OFFSET',
      payload: { slot: 'secondary', offsetMs: 1500 },
    });
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Hello from English',
      secondary: '',
    });

    // Seek forward to t=7.0s (primary: 7000ms -> cue 2; secondary adjusted: 5500ms -> gap; t=8.0s -> both cue 2)
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 8.0 });
    video.dispatchEvent(new Event('seeked'));
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Second English cue',
      secondary: 'Segunda legenda em Português',
    });

    // Playback rate change + pause keeps active cues rendered
    Object.defineProperty(video, 'playbackRate', { configurable: true, writable: true, value: 1.5 });
    video.dispatchEvent(new Event('ratechange'));
    Object.defineProperty(video, 'paused', { configurable: true, writable: true, value: true });
    video.dispatchEvent(new Event('pause'));
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Second English cue',
      secondary: 'Segunda legenda em Português',
    });

    lifecycle.dispose();
  });

  it('supports Hybrid Mode (visual platform caption + 1 local track) and cleanly clears deselected slots and swaps slots', () => {
    const wrapper = document.createElement('div');
    wrapper.id = 'dv-web-player';
    const nativeCaption = document.createElement('span');
    nativeCaption.className = 'atvwebplayersdk-captions-text';
    nativeCaption.textContent = 'Platform native caption';
    const video = createMockVideo({ currentTime: 2.0 });
    wrapper.appendChild(video);
    wrapper.appendChild(nativeCaption);
    document.body.appendChild(wrapper);

    const lifecycle = new PlayerLifecycleManager({ root: document, initialSettings: DEFAULT_SETTINGS });
    lifecycle.start();

    const enTrack = makeLocalTrack('rec-en', 'en', 'en.srt', [
      { start: 1000, end: 5000, text: 'Local EN' },
    ]);
    const ptTrack = makeLocalTrack('rec-pt', 'pt-BR', 'pt.srt', [
      { start: 1000, end: 5000, text: 'Local PT' },
    ]);

    // Start in Dual Local
    lifecycle.syncLocalTracks([enTrack, ptTrack], 'rec-en', 'rec-pt');
    const session = lifecycle.getActiveSession();
    if (!session) throw new Error('Expected active session');
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Local EN',
      secondary: 'Local PT',
    });

    // Switch to Hybrid Mode: deselect primary, keep only secondary local track; platform native DOM stays intact
    lifecycle.syncLocalTracks([enTrack, ptTrack], null, 'rec-pt');
    expect(session.trackManager.getSelectedTrack('primary')).toBeNull();
    expect(session.trackManager.getSelectedTrack('secondary')?.label).toBe('pt.srt');
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: '',
      secondary: 'Local PT',
    });
    expect(nativeCaption.textContent).toBe('Platform native caption');

    // Swap slots: move rec-pt to primary and rec-en to secondary without collision
    lifecycle.syncLocalTracks([enTrack, ptTrack], 'rec-pt', 'rec-en');
    expect(getOverlayLines(session.overlayManager.getHostElement())).toEqual({
      primary: 'Local PT',
      secondary: 'Local EN',
    });

    lifecycle.dispose();
  });

  it('handles fullscreen wrapper transitions, episode change, and player rebuild without duplicate overlays', () => {
    const wrapper = document.createElement('div');
    wrapper.className = 'watch-video--player-view';
    const video1 = createMockVideo({ currentTime: 2.0 });
    wrapper.appendChild(video1);
    document.body.appendChild(wrapper);

    const lifecycle = new PlayerLifecycleManager({ root: document, initialSettings: DEFAULT_SETTINGS });
    lifecycle.start();

    const track = makeLocalTrack('rec-1', 'pt-BR', 'ep1.srt', [
      { start: 1000, end: 4000, text: 'Episode cue' },
    ]);
    lifecycle.syncLocalTracks([track], 'rec-1', null);

    const session1 = lifecycle.getActiveSession();
    if (!session1) throw new Error('Expected active session1');
    // Enter wrapper fullscreen
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: wrapper });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(session1.overlayManager.getMountedContainer()).toBe(wrapper);
    expect(session1.overlayManager.getHostElement()?.style.position).toBe('fixed');

    // Exit fullscreen
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(session1.overlayManager.getHostElement()?.style.position).toBe('');

    // Simulate SPA episode change / player rebuild: remove old video, add new video
    video1.remove();
    const video2 = createMockVideo({ currentTime: 2.0 });
    wrapper.appendChild(video2);
    lifecycle.refresh();

    expect(lifecycle.listSessions()).toHaveLength(1);
    expect(document.querySelectorAll('[data-subtitleme-overlay]')).toHaveLength(1);
    const session2 = lifecycle.getActiveSession();
    if (!session2) throw new Error('Expected active session2');
    expect(session2.video).toBe(video2);
    expect(getOverlayLines(session2.overlayManager.getHostElement())).toEqual({
      primary: 'Episode cue',
      secondary: '',
    });

    lifecycle.dispose();
    expect(document.querySelectorAll('[data-subtitleme-overlay]')).toHaveLength(0);
  });

  it('hydrates primaryRecordId and secondaryRecordId in subtitle store from active tab playerStatus', async () => {
    const mockRecords: LocalSubtitleRecord[] = [
      {
        id: 'rec-en',
        fileName: 'en.srt',
        format: 'srt',
        language: 'en',
        cues: [{ id: '1', start: 0, end: 1000, text: 'Hi' }],
        cueCount: 1,
        durationMs: 1000,
        sizeBytes: 32,
        contentHash: 'hash-en',
        importedAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rec-pt',
        fileName: 'pt.vtt',
        format: 'vtt',
        language: 'pt-BR',
        cues: [{ id: '1', start: 0, end: 1000, text: 'Oi' }],
        cueCount: 1,
        durationMs: 1000,
        sizeBytes: 32,
        contentHash: 'hash-pt',
        importedAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];

    const repo: LocalSubtitleRepository = {
      getAllSubtitles: async () => mockRecords,
      getSubtitleById: async (id) => mockRecords.find((r) => r.id === id) ?? null,
      saveSubtitle: async (r) => r,
      updateSubtitle: async (id, patch) => {
        const found = mockRecords.find((r) => r.id === id);
        if (!found) throw new Error('Not found');
        return { ...found, ...patch };
      },
      deleteSubtitle: async () => true,
      clearAllSubtitles: async () => {},
      getStorageUsage: async () => ({ recordCount: 2, totalCues: 2, estimatedBytes: 64 }),
    };

    setSubtitleRepository(repo);
    const store = useSubtitleStore();
    await store.loadSubtitles();

    expect(store.primaryRecordId).toBeNull();
    expect(store.secondaryRecordId).toBeNull();

    store.setPlayerStatus({
      status: 'detected',
      videoCount: 1,
      activeVideoIndex: 0,
      activePlayerId: 'player-1',
      extensionEnabled: true,
      isFullscreen: false,
      playbackRate: 1,
      currentTimeMs: 2000,
      durationMs: 60000,
      paused: false,
      nativeTracks: [],
      localTrackCount: 2,
      selectedPrimaryTrackId: 'runtime:player-1:local:rec-en',
      selectedSecondaryTrackId: 'runtime:player-1:local:rec-pt',
      hostname: 'www.netflix.com',
    });

    expect(store.primaryRecordId).toBe('rec-en');
    expect(store.secondaryRecordId).toBe('rec-pt');
    expect(store.getSlotSource('primary')).toBe('local');
    expect(store.getSlotSource('secondary')).toBe('local');
  });
});
