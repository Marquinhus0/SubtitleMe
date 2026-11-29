// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@subtitleme/shared-types';
import { parseTtml, parseTtmlTimestampMs } from '@subtitleme/subtitle-parser';
import { extractNetflixTracksFromManifest } from '../../apps/chrome-extension/src/content/netflix-main-observer';
import { NetflixAdapter } from '../../apps/chrome-extension/src/content/adapters/netflix-adapter';
import { NetflixTrackBridge } from '../../apps/chrome-extension/src/content/netflix-bridge';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';

const SAMPLE_EN_TTML = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
  <body>
    <div>
      <p xml:id="c1" begin="10000000t" end="40000000t"><span>Yes. Like Spock.</span><br/><i>Live long &amp; prosper.</i></p>
      <p xml:id="c2" begin="00:00:05.000" dur="3.5s"><script>alert(1)</script>Second English cue</p>
    </div>
  </body>
</tt>`;

const SAMPLE_PT_TTML = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
  <body>
    <div>
      <p xml:id="p1" begin="10000000t" end="40000000t">Sim. Como o Spock.<br/>Vida longa e próspera.</p>
      <p xml:id="p2" begin="50000000t" end="85000000t">Segunda legenda em Português</p>
    </div>
  </body>
</tt>`;

function createNetflixVideo(currentTime = 2.0): { wrapper: HTMLDivElement; video: HTMLVideoElement } {
  const wrapper = document.createElement('div');
  wrapper.className = 'watch-video--player-view';
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, writable: true, value: 4 });
  Object.defineProperty(video, 'duration', { configurable: true, writable: true, value: 1364 });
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

describe('Sprint 29.0 — Netflix Native Dual Subtitles Pilot', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('parses TTML/DFXP timestamps (ticks, metric, clock) and XML cues safely without executable markup', () => {
    expect(parseTtmlTimestampMs('10000000t')).toBe(1000);
    expect(parseTtmlTimestampMs('1500ms')).toBe(1500);
    expect(parseTtmlTimestampMs('2.5s')).toBe(2500);
    expect(parseTtmlTimestampMs('01:02:03.450')).toBe(3_723_450);
    expect(parseTtmlTimestampMs('invalid')).toBeNull();

    const cues = parseTtml(SAMPLE_EN_TTML);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({
      id: 'c1',
      start: 1000,
      end: 4000,
      text: 'Yes. Like Spock.\nLive long & prosper.',
    });
    expect(cues[1]).toEqual({
      id: 'c2',
      start: 5000,
      end: 8500,
      text: 'Second English cue',
    });
  });

  it('extracts valid HTTPS timed-text tracks from Netflix manifest JSON and skips none/image tracks', () => {
    const manifest = {
      result: {
        movieId: 82013434,
        timedtexttracks: [
          { isNoneTrack: true, language: 'none', ttDownloadables: {} },
          {
            new_track_id: 'en-cc',
            language: 'en',
            languageDescription: 'English',
            trackType: 'CLOSEDCAPTIONS',
            isForcedNarrative: false,
            ttDownloadables: {
              'dfxp-ls-sdh': {
                downloadUrls: { '1': 'https://cdn.nflxvideo.net/en-cc.xml' },
              },
            },
          },
          {
            new_track_id: 'en-sub',
            language: 'en',
            languageDescription: 'English',
            trackType: 'SUBTITLES',
            isForcedNarrative: false,
            ttDownloadables: {
              'dfxp-ls-sdh': {
                downloadUrls: { '1': 'https://cdn.nflxvideo.net/en.xml' },
              },
            },
          },
          {
            new_track_id: 'pt-sub',
            language: 'pt-BR',
            languageDescription: 'Português (Brasil)',
            trackType: 'SUBTITLES',
            isForcedNarrative: false,
            ttDownloadables: {
              'webvtt-lssdh-ios8': {
                urls: [{ url: 'https://cdn.nflxvideo.net/pt.vtt' }],
              },
            },
          },
          {
            new_track_id: 'img-only',
            language: 'ja',
            languageDescription: 'Japanese',
            ttDownloadables: {
              'imsc1.1': {
                isImageBased: true,
                downloadUrls: { '1': 'https://cdn.nflxvideo.net/ja.png' },
              },
            },
          },
          {
            new_track_id: 'bad-proto',
            language: 'fr',
            languageDescription: 'French',
            ttDownloadables: {
              'dfxp-ls-sdh': {
                downloadUrls: { '1': 'javascript:alert(1)' },
              },
            },
          },
        ],
      },
    };

    const extracted = extractNetflixTracksFromManifest(manifest);
    expect(extracted).not.toBeNull();
    expect(extracted?.movieId).toBe('82013434');
    expect(extracted?.tracks.map((t) => ({ lang: t.language, fmt: t.format, isSdh: t.isSdh }))).toEqual([
      { lang: 'en', fmt: 'ttml', isSdh: false },
      { lang: 'pt-BR', fmt: 'vtt', isSdh: false },
      { lang: 'en', fmt: 'ttml', isSdh: true },
    ]);

    // Also handles deeply nested movieId-keyed MSL manifest envelopes
    const nested = extractNetflixTracksFromManifest({
      result: {
        '70273997': {
          timedtexttracks: [
            {
              id: 'es-1',
              language: 'es',
              languageDescription: 'Español',
              ttDownloadables: {
                'dfxp-ls-sdh': { downloadUrls: { '1': 'https://cdn.nflxvideo.net/es.xml' } },
              },
            },
          ],
        },
      },
    });
    expect(nested?.movieId).toBe('70273997');
    expect(nested?.tracks[0]?.language).toBe('es');
  });

  it('matches NetflixAdapter on .watch-video--player-view and renders two native Netflix tracks simultaneously', async () => {
    const { wrapper, video } = createNetflixVideo(2.0);
    const adapter = new NetflixAdapter();
    expect(adapter.matches(video)).toBe(true);
    expect(adapter.getOverlayContainer(video)).toBe(wrapper);
    expect(adapter.getLimitationReasons(video)).toEqual(['custom-caption-renderer']);

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/en.xml')) return SAMPLE_EN_TTML;
      if (url.includes('/pt.xml')) return SAMPLE_PT_TTML;
      throw new Error('Unexpected URL');
    });

    const loadedCues = new Map<string, number>();
    const bridge = new NetflixTrackBridge(
      video,
      'player-1',
      {
        onTracksDiscovered: () => {},
        onTrackCuesLoaded: (id, cues) => {
          loadedCues.set(id, cues.length);
        },
      },
      fetchMock,
    );
    bridge.setNativeVisualSuppression(true);
    bridge.handleDiscoveredPayload({
      movieId: '82013434',
      tracks: [
        {
          id: 'en-sub',
          language: 'en',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cdn.nflxvideo.net/en.xml',
          format: 'ttml',
        },
        {
          id: 'pt-sub',
          language: 'pt-BR',
          label: 'Português (Brasil)',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cdn.nflxvideo.net/pt.xml',
          format: 'ttml',
        },
      ],
    });

    expect(adapter.getLimitationReasons(video)).toEqual([]);
    expect(document.getElementById('subtitleme-netflix-native-suppress-style')).not.toBeNull();

    await bridge.ensureTrackLoaded('netflix:player-1:82013434:en-sub');
    await bridge.ensureTrackLoaded('netflix:player-1:82013434:pt-sub');
    expect(loadedCues.get('netflix:player-1:82013434:en-sub')).toBe(2);
    expect(loadedCues.get('netflix:player-1:82013434:pt-sub')).toBe(2);

    bridge.dispose();
    expect(document.getElementById('subtitleme-netflix-native-suppress-style')).toBeNull();
  });

  it('integrates NetflixTrackBridge into PlayerLifecycleManager and renders dual native cues in Shadow DOM', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = url.includes('/en.xml') ? SAMPLE_EN_TTML : SAMPLE_PT_TTML;
      return new Response(body, { status: 200 });
    });

    createNetflixVideo(2.0);
    const lifecycle = new PlayerLifecycleManager({
      root: document,
      initialSettings: DEFAULT_SETTINGS,
    });
    lifecycle.start();

    const session = lifecycle.getActiveSession();
    expect(session?.adapter.id).toBe('netflix');
    expect(session?.netflixBridge).toBeDefined();

    session?.netflixBridge?.handleDiscoveredPayload({
      movieId: '82013434',
      tracks: [
        {
          id: 'en-sub',
          language: 'en',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cdn.nflxvideo.net/en.xml',
          format: 'ttml',
        },
        {
          id: 'pt-sub',
          language: 'pt-BR',
          label: 'Português (Brasil)',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cdn.nflxvideo.net/pt.xml',
          format: 'ttml',
        },
      ],
    });

    // Wait for lazy fetch microtasks to resolve
    await vi.waitFor(() => {
      const host = session?.overlayManager.getHostElement();
      const primaryText = host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent ?? '';
      const secondaryText =
        host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent ?? '';
      expect(primaryText).toBe('Yes. Like Spock.\nLive long & prosper.');
      expect(secondaryText).toBe('Sim. Como o Spock.\nVida longa e próspera.');
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    lifecycle.dispose();
  });

  it('does not match NetflixAdapter on homepage preview videos outside .watch-video--player-view', () => {
    const browseCard = document.createElement('div');
    browseCard.className = 'billboard-row';
    const previewVideo = document.createElement('video');
    browseCard.appendChild(previewVideo);
    document.body.appendChild(browseCard);

    const adapter = new NetflixAdapter();
    expect(adapter.matches(previewVideo)).toBe(false);
  });
});
