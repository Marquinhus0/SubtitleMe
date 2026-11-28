// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { parseSrt, parseVtt } from '@subtitleme/subtitle-parser';
import type { CompatibilityReport, SubtitleTrack } from '@subtitleme/shared-types';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import {
  OverlayManager,
  isValidOverlayContainer,
} from '../../apps/chrome-extension/src/content/overlay-manager';
import { ShakaPlayerAdapter } from '../../apps/chrome-extension/src/content/adapters';
import CompatibilityPanel from '../../apps/chrome-extension/src/components/CompatibilityPanel.vue';
import FileImporter from '../../apps/chrome-extension/src/components/FileImporter.vue';
import { useSettingsStore } from '../../apps/chrome-extension/src/stores/settings.store';

function createShakaCustomDom(): { container: HTMLDivElement; video: HTMLVideoElement } {
  const container = document.createElement('div');
  container.className = 'shaka-video-container';
  container.setAttribute('data-shaka-player-container', '');
  const video = document.createElement('video');
  video.setAttribute('data-shaka-player', '');
  const textContainer = document.createElement('div');
  textContainer.className = 'shaka-text-container';
  container.append(video, textContainer);
  document.body.appendChild(container);

  const emptyTracks = Object.assign([], {
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  Object.defineProperty(video, 'textTracks', {
    configurable: true,
    get: () => emptyTracks,
  });

  return { container, video };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Sprint 26.6 Custom Caption Renderer & Independent Local Overlay', () => {
  it('validates overlay containers strictly via isValidOverlayContainer', () => {
    const { container, video } = createShakaCustomDom();
    const detached = document.createElement('div');

    expect(isValidOverlayContainer(container, video)).toBe(true);
    expect(isValidOverlayContainer(document.body, video)).toBe(true);
    expect(isValidOverlayContainer(video, video)).toBe(false);
    expect(isValidOverlayContainer(detached, video)).toBe(false);
    expect(isValidOverlayContainer(null, video)).toBe(false);
  });

  it('prevents duplicate overlay attachment in OverlayManager and reports video-element fullscreen', () => {
    const { container, video } = createShakaCustomDom();
    const adapter = new ShakaPlayerAdapter();
    const manager = new OverlayManager('shaka-1');

    manager.attachToVideo(video, adapter);
    const firstHost = manager.getHostElement();
    manager.attachToVideo(video, adapter);

    expect(manager.getHostElement()).toBe(firstHost);
    expect(container.querySelectorAll('[data-subtitleme-overlay]')).toHaveLength(1);
    expect(manager.isVideoElementFullscreen()).toBe(false);

    manager.dispose();
    expect(container.querySelectorAll('[data-subtitleme-overlay]')).toHaveLength(0);
  });

  it('renders local SRT and VTT subtitles independently of TextTrack on Shaka UITextDisplayer without inflating status to compatible', () => {
    const { video } = createShakaCustomDom();
    const lifecycle = new PlayerLifecycleManager({ root: document });
    lifecycle.start();

    const beforeReport = lifecycle.getCompatibilityReport();
    expect(beforeReport.adapterId).toBe('shaka-player');
    expect(beforeReport.status).toBe('partially-compatible');
    expect(beforeReport.reasons).toContain('custom-caption-renderer');
    expect(beforeReport.localOverlayAvailable).toBe(true);
    expect(beforeReport.localOverlayActive).toBe(false);

    const srt = parseSrt('1\n00:00:01,000 --> 00:00:05,000\nLocal SRT Primary Line\n');
    const vtt = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nLinha VTT Secundária Local\n');

    const primaryTrack: SubtitleTrack = {
      id: 'local-srt-1',
      language: 'en',
      label: 'local-en.srt',
      source: 'local',
      cues: srt.cues,
      offset: 0,
      enabled: true,
    };
    const secondaryTrack: SubtitleTrack = {
      id: 'local-vtt-1',
      language: 'pt-BR',
      label: 'local-pt.vtt',
      source: 'local',
      cues: vtt.cues,
      offset: 0,
      enabled: true,
    };

    lifecycle.syncLocalTracks([primaryTrack, secondaryTrack], primaryTrack.id, secondaryTrack.id);

    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 2.5 });
    const session = lifecycle.listSessions()[0];
    session?.syncController.forceSync();

    const host = session?.overlayManager.getHostElement();
    expect(host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent).toBe(
      'Local SRT Primary Line',
    );
    expect(host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent).toBe(
      'Linha VTT Secundária Local',
    );

    const activeReport = lifecycle.getCompatibilityReport();
    // Crucial: status MUST remain partially-compatible when only local overlay is active
    expect(activeReport.status).toBe('partially-compatible');
    expect(activeReport.localOverlayAvailable).toBe(true);
    expect(activeReport.localOverlayActive).toBe(true);
    expect(activeReport.reasons).toContain('custom-caption-renderer');

    lifecycle.dispose();
  });

  it('distinguishes all required diagnostic states in CompatibilityPanel (EN and PT-BR)', () => {
    setActivePinia(createPinia());
    const base: CompatibilityReport = {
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
      localOverlayAvailable: true,
      localOverlayActive: true,
      fullscreen: false,
      reasons: ['no-text-tracks', 'custom-caption-renderer'],
    };

    // EN: custom renderer with active local overlay
    const wEn = mount(CompatibilityPanel, { props: { report: base } });
    expect(wEn.get('[data-testid=compat-status]').text()).toBe('Partially compatible');
    expect(wEn.get('[data-testid=compat-local-overlay]').text()).toBe('Active (.srt/.vtt)');
    expect(wEn.get('[data-testid=compat-message]').text()).toContain('local .srt/.vtt overlay is active');

    // PT-BR: custom renderer with active local overlay
    const store = useSettingsStore();
    store.settings.general.uiLanguage = 'pt-BR';
    const wPt = mount(CompatibilityPanel, { props: { report: base } });
    expect(wPt.get('[data-testid=compat-status]').text()).toBe('Parcialmente compatível');
    expect(wPt.get('[data-testid=compat-local-overlay]').text()).toBe('Ativo (.srt/.vtt)');
    expect(wPt.get('[data-testid=compat-message]').text()).toContain('overlay local (.srt/.vtt) está ativo');

    // Direct <video> fullscreen warning (PT-BR and EN)
    const wFsPt = mount(CompatibilityPanel, {
      props: { report: { ...base, fullscreen: true, videoElementFullscreen: true } },
    });
    expect(wFsPt.get('[data-testid=compat-message]').text()).toContain('tela cheia direta');

    store.settings.general.uiLanguage = 'en';
    const wFsEn = mount(CompatibilityPanel, {
      props: { report: { ...base, fullscreen: true, videoElementFullscreen: true } },
    });
    expect(wFsEn.get('[data-testid=compat-message]').text()).toContain('direct fullscreen');

    // Custom renderer without compatible overlay container
    const wUnsupported = mount(CompatibilityPanel, {
      props: {
        report: {
          ...base,
          status: 'unsupported',
          overlayContainerAvailable: false,
          localOverlayAvailable: false,
          localOverlayActive: false,
          reasons: ['overlay-container-unavailable', 'custom-caption-renderer'],
        },
      },
    });
    expect(wUnsupported.get('[data-testid=compat-status]').text()).toBe('Not compatible');
    expect(wUnsupported.get('[data-testid=compat-local-overlay]').text()).toBe('Unavailable');
    expect(wUnsupported.get('[data-testid=compat-message]').text()).toContain('compatible overlay container');
  });

  it('applies subtle highlight to compact FileImporter when custom-caption-renderer has no active local overlay', () => {
    setActivePinia(createPinia());
    const wHighlighted = mount(FileImporter, {
      props: { compact: true, highlighted: true },
    });
    expect(wHighlighted.get('button').attributes('data-highlighted')).toBe('true');

    const wDefault = mount(FileImporter, {
      props: { compact: true, highlighted: false },
    });
    expect(wDefault.get('button').attributes('data-highlighted')).toBeUndefined();
  });
});
