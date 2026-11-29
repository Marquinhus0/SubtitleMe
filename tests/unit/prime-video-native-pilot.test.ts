// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@subtitleme/shared-types';
import { extractPrimeVideoTracksFromPayload } from '../../apps/chrome-extension/src/content/prime-video-main-observer';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';

const PRIME_EN_TTML2 = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:version="2" xml:lang="en-US">
  <body>
    <div>
      <p begin="00:00:01.000" end="00:00:04.500">Prime English line 1<br/>Line 2</p>
    </div>
  </body>
</tt>`;

const PRIME_PT_TTML2 = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:version="2" xml:lang="pt-BR">
  <body>
    <div>
      <p begin="00:00:01.000" end="00:00:04.500">Prime Português linha 1<br/>Linha 2</p>
    </div>
  </body>
</tt>`;

function createPrimeVideoElement(currentTime = 2.0): { wrapper: HTMLDivElement; video: HTMLVideoElement } {
  const wrapper = document.createElement('div');
  wrapper.id = 'dv-web-player';
  const surface = document.createElement('div');
  surface.className = 'atvwebplayersdk-video-surface';
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, writable: true, value: 4 });
  Object.defineProperty(video, 'duration', { configurable: true, writable: true, value: 6204 });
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
  surface.appendChild(video);
  wrapper.appendChild(surface);
  document.body.appendChild(wrapper);
  return { wrapper, video };
}

describe('Sprint 29.1 — Prime Video Native Dual Subtitles Pilot', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('extracts HTTPS subtitleUrls from Prime Video GetPlaybackResources JSON and prioritizes standard subs', () => {
    const payload = {
      catalogMetadata: { catalog: { id: 'amzn1.dv.gti.test-123' } },
      subtitleUrls: [
        {
          timedTextTrackId: 'en-sdh',
          languageCode: 'en-US',
          displayName: 'English [CC]',
          format: 'TTMLv2',
          type: 'Sdh',
          url: 'https://cf-timedtext.aux.pv-cdn.net/en-sdh.ttml2',
        },
        {
          timedTextTrackId: 'en-sub',
          languageCode: 'en-US',
          displayName: 'English',
          format: 'TTMLv2',
          type: 'Subtitle',
          url: 'https://cf-timedtext.aux.pv-cdn.net/en.ttml2',
        },
        {
          timedTextTrackId: 'pt-sub',
          languageCode: 'pt-BR',
          displayName: 'Português (Brasil)',
          format: 'TTMLv2',
          type: 'Subtitle',
          url: 'https://cf-timedtext.aux.pv-cdn.net/pt.ttml2',
        },
        {
          timedTextTrackId: 'bad-proto',
          languageCode: 'fr',
          displayName: 'Français',
          format: 'TTMLv2',
          type: 'Subtitle',
          url: 'javascript:alert(1)',
        },
      ],
    };

    const extracted = extractPrimeVideoTracksFromPayload(payload);
    expect(extracted).not.toBeNull();
    expect(extracted?.titleId).toBe('amzn1.dv.gti.test-123');
    expect(extracted?.tracks.map((t) => ({ lang: t.language, isSdh: t.isSdh }))).toEqual([
      { lang: 'en-US', isSdh: false },
      { lang: 'pt-BR', isSdh: false },
      { lang: 'en-US', isSdh: true },
    ]);
  });

  it('integrates PrimeVideoTrackBridge into PlayerLifecycleManager and renders dual TTML2 native cues', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = url.includes('/en.ttml2') ? PRIME_EN_TTML2 : PRIME_PT_TTML2;
      return new Response(body, { status: 200 });
    });

    createPrimeVideoElement(2.0);
    const lifecycle = new PlayerLifecycleManager({
      root: document,
      initialSettings: DEFAULT_SETTINGS,
    });
    lifecycle.start();

    const session = lifecycle.getActiveSession();
    expect(session?.adapter.id).toBe('prime-video');
    expect(session?.primeBridge).toBeDefined();

    session?.primeBridge?.handleDiscoveredPayload({
      titleId: 'amzn1.dv.gti.test-123',
      tracks: [
        {
          id: 'en-sub',
          language: 'en-US',
          label: 'English',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cf-timedtext.aux.pv-cdn.net/en.ttml2',
          format: 'ttml',
        },
        {
          id: 'pt-sub',
          language: 'pt-BR',
          label: 'Português (Brasil)',
          isForcedNarrative: false,
          isSdh: false,
          url: 'https://cf-timedtext.aux.pv-cdn.net/pt.ttml2',
          format: 'ttml',
        },
      ],
    });

    await vi.waitFor(() => {
      const host = session?.overlayManager.getHostElement();
      const primaryText = host?.shadowRoot?.querySelector('[data-slot="primary"]')?.textContent ?? '';
      const secondaryText =
        host?.shadowRoot?.querySelector('[data-slot="secondary"]')?.textContent ?? '';
      expect(primaryText).toBe('Prime English line 1\nLine 2');
      expect(secondaryText).toBe('Prime Português linha 1\nLinha 2');
    });

    expect(document.getElementById('subtitleme-prime-native-suppress-style')).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    lifecycle.dispose();
    expect(document.getElementById('subtitleme-prime-native-suppress-style')).toBeNull();
  });
});
