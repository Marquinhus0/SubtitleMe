// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@subtitleme/shared-types';
import { extractMaxTracksFromMpd } from '../../apps/chrome-extension/src/content/max-main-observer';
import { MaxAdapter } from '../../apps/chrome-extension/src/content/adapters/max-adapter';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';

const SAMPLE_MAX_MPD = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static">
  <Period id="0">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
      <Representation id="v2"><BaseURL>v/733362/v2.mp4</BaseURL></Representation>
    </AdaptationSet>
    <AdaptationSet id="2" contentType="text" mimeType="text/vtt" lang="en">
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="caption"/>
      <Label>English [CC]</Label>
      <Representation id="t10"><BaseURL>t/d0714d/t10/1.vtt</BaseURL></Representation>
    </AdaptationSet>
    <AdaptationSet id="3" contentType="text" mimeType="text/vtt" lang="en">
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="subtitle"/>
      <Label>English</Label>
      <Representation id="t11">
        <SegmentTemplate media="t/d0714d/$RepresentationID$/$Number$.vtt" startNumber="1"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet id="4" contentType="text" mimeType="text/vtt" lang="pt-BR">
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="subtitle"/>
      <Label>Português (Brasil)</Label>
      <Representation id="t37"><BaseURL>t/d0714d/t37/1.vtt</BaseURL></Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

const MAX_EN_VTT = `WEBVTT

00:00:01.000 --> 00:00:04.500
Max English subtitle
`;

const MAX_PT_VTT = `WEBVTT

00:00:01.000 --> 00:00:04.500
Legenda em Português da Max
`;

function createMaxVideo(currentTime = 2.0): { wrapper: HTMLDivElement; video: HTMLVideoElement } {
  const wrapper = document.createElement('div');
  wrapper.id = 'layer-root-player-screen';
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, writable: true, value: 4 });
  Object.defineProperty(video, 'duration', { configurable: true, writable: true, value: 4497 });
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: currentTime });
  Object.defineProperty(video, 'paused', { configurable: true, writable: true, value: false });
  Object.defineProperty(video, 'playbackRate', { configurable: true, writable: true, value: 1 });
  Object.defineProperty(video, 'clientWidth', { configurable: true, value: 1536 });
  Object.defineProperty(video, 'clientHeight', { configurable: true, value: 730 });
  video.getBoundingClientRect = () =>
    ({
      width: 1536,
      height: 730,
      top: 0,
      left: 0,
      right: 1536,
      bottom: 730,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  wrapper.appendChild(video);
  document.body.appendChild(wrapper);
  return { wrapper, video };
}

describe('Sprint 29.2 — Max Native Dual Subtitles Pilot', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('extracts WebVTT timed-text tracks from Max DASH .mpd manifests (BaseURL & SegmentTemplate)', () => {
    const manifestUrl =
      'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/manifest.mpd';
    const extracted = extractMaxTracksFromMpd(SAMPLE_MAX_MPD, manifestUrl);

    expect(extracted).not.toBeNull();
    expect(extracted?.contentId).toBe('8b814066-4993-42c8-9937-ffadfa148168');
    expect(extracted?.tracks.map((t) => ({ lang: t.language, isSdh: t.isSdh, url: t.urls[0] }))).toEqual([
      {
        lang: 'en',
        isSdh: false,
        url: 'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/t/d0714d/t11/1.vtt',
      },
      {
        lang: 'pt-BR',
        isSdh: false,
        url: 'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/t/d0714d/t37/1.vtt',
      },
      {
        lang: 'en',
        isSdh: true,
        url: 'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/t/d0714d/t10/1.vtt',
      },
    ]);

    // Multi-Period SSAI MPD with 30s pre-roll ad + 60s mid-roll ad computes exact per-Period offsets
    const multiPeriod = `<?xml version="1.0"?>
<MPD>
  <Period id="ad-pre" start="PT0S" duration="PT30S">
    <BaseURL>https://akm.latam-free.prd.media.max.com/latam/intro-id/</BaseURL>
    <AdaptationSet contentType="text" mimeType="text/vtt" lang="pt-BR">
      <Representation id="t0"><BaseURL>t/0_a3f017/t0/1.vtt</BaseURL></Representation>
    </AdaptationSet>
  </Period>
  <Period id="act-1" start="PT30S" duration="PT900S">
    <BaseURL>https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/</BaseURL>
    <AdaptationSet contentType="text" mimeType="text/vtt" lang="pt-BR">
      <Representation id="t37"><BaseURL>t/d0714d/t37/1.vtt</BaseURL></Representation>
    </AdaptationSet>
  </Period>
  <Period id="ad-mid" start="PT930S" duration="PT60S">
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <Representation id="ad"><BaseURL>ad.mp4</BaseURL></Representation>
    </AdaptationSet>
  </Period>
  <Period id="act-2" start="PT990S" duration="PT900S">
    <BaseURL>https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/</BaseURL>
    <AdaptationSet contentType="text" mimeType="text/vtt" lang="pt-BR">
      <Representation id="t37"><BaseURL>t/d0714d/t37/2.vtt</BaseURL></Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
    const picked = extractMaxTracksFromMpd(multiPeriod, manifestUrl);
    expect(picked?.tracks[0]?.segments).toEqual([
      {
        url: 'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/t/d0714d/t37/1.vtt',
        offsetMs: 30_000,
      },
      {
        url: 'https://akm.latam.prd.media.max.com/gcs/8b814066-4993-42c8-9937-ffadfa148168/t/d0714d/t37/2.vtt',
        offsetMs: 90_000,
      },
    ]);
  });

  it('integrates MaxAdapter and MaxTrackBridge into PlayerLifecycleManager and renders dual WebVTT cues', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = url.includes('/t11/') ? MAX_EN_VTT : MAX_PT_VTT;
      return new Response(body, { status: 200 });
    });

    createMaxVideo(2.0);
    const lifecycle = new PlayerLifecycleManager({
      root: document,
      initialSettings: DEFAULT_SETTINGS,
    });
    lifecycle.start();

    const session = lifecycle.getActiveSession();
    expect(session?.adapter.id).toBe('max');
    expect(session?.maxBridge).toBeDefined();

    session?.maxBridge?.handleDiscoveredPayload({
      contentId: '8b814066-4993-42c8-9937-ffadfa148168',
      tracks: [
        {
          id: 't11',
          language: 'en',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          urls: ['https://akm.latam.prd.media.max.com/gcs/test/t/d0714d/t11/1.vtt'],
          format: 'vtt',
        },
        {
          id: 't37',
          language: 'pt-BR',
          label: 'Português (Brasil)',
          isForcedNarrative: false,
          isSdh: false,
          urls: ['https://akm.latam.prd.media.max.com/gcs/test/t/d0714d/t37/1.vtt'],
          format: 'vtt',
        },
      ],
    });

    await vi.waitFor(() => {
      const host = session?.overlayManager.getHostElement();
      const primaryText = host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent ?? '';
      const secondaryText =
        host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent ?? '';
      expect(primaryText).toBe('Max English subtitle');
      expect(secondaryText).toBe('Legenda em Português da Max');
    });

    expect(document.getElementById('subtitleme-max-native-suppress-style')).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    lifecycle.dispose();
    expect(document.getElementById('subtitleme-max-native-suppress-style')).toBeNull();
  });

  it('does not match MaxAdapter on non-player homepage videos', () => {
    const hero = document.createElement('div');
    const previewVideo = document.createElement('video');
    hero.appendChild(previewVideo);
    document.body.appendChild(hero);

    const adapter = new MaxAdapter();
    expect(adapter.matches(previewVideo)).toBe(false);
  });
});
