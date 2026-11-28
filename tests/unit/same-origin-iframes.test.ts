// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import {
  isDocumentNode,
  isElementNode,
  isHtmlElement,
  isHtmlVideoElement,
  isIframeElement,
  isShadowRootNode,
  tryGetAccessibleIframeDocument,
} from '../../apps/chrome-extension/src/content/dom-realm';
import { NativeTextTrackAdapter } from '../../apps/chrome-extension/src/content/native-text-track-adapter';
import {
  PlayerDetector,
  discoverVideosAndFrames,
} from '../../apps/chrome-extension/src/content/player-detector';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import { PlatformRegistry } from '../../apps/chrome-extension/src/content/platform-registry';
import { collectAggregatedCompatibilityDiagnostics } from '../../apps/chrome-extension/src/content/compatibility-diagnostics';
import CompatibilityPanel from '../../apps/chrome-extension/src/components/CompatibilityPanel.vue';
import type { CompatibilityReport } from '@subtitleme/shared-types';

/**
 * Simulates an HTMLVideoElement originating from another JS realm (same-origin
 * iframe) where `video instanceof window.HTMLVideoElement` is strictly `false`.
 */
function createForeignRealmVideo(ownerDoc: Document): HTMLVideoElement {
  const realVideo = ownerDoc.createElement('video');
  // Create a distinct prototype chain so `instanceof HTMLVideoElement` is false
  const foreignProto = Object.create(null);
  const proxy = new Proxy(realVideo, {
    getPrototypeOf: () => foreignProto,
  });
  return proxy as HTMLVideoElement;
}

function attachMockIframe(
  parentDoc: Document,
  innerDoc: Document | null,
  throwOnAccess = false,
): HTMLIFrameElement {
  const iframe = parentDoc.createElement('iframe');
  Object.defineProperty(iframe, 'contentDocument', {
    configurable: true,
    get() {
      if (throwOnAccess) {
        throw new DOMException('Blocked a frame with origin', 'SecurityError');
      }
      return innerDoc;
    },
  });
  parentDoc.body.appendChild(iframe);
  return iframe;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('dom-realm cross-realm guards', () => {
  it('recognizes a genuine <video> from another document/realm even when instanceof fails', () => {
    const otherDoc = document.implementation.createHTMLDocument('iframe-doc');
    const foreignVideo = createForeignRealmVideo(otherDoc);

    expect(foreignVideo instanceof HTMLVideoElement).toBe(false);
    expect(isHtmlVideoElement(foreignVideo)).toBe(true);
    expect(isHtmlElement(foreignVideo)).toBe(true);
    expect(isElementNode(foreignVideo)).toBe(true);

    const adapter = new NativeTextTrackAdapter();
    expect(adapter.matches(foreignVideo)).toBe(true);
  });

  it('rejects arbitrary plain objects and non-HTML namespace <video> elements', () => {
    const adapter = new NativeTextTrackAdapter();
    const fakeObj = {
      nodeType: 1,
      nodeName: 'VIDEO',
      localName: 'video',
      namespaceURI: 'http://www.w3.org/1999/xhtml',
    };
    expect(isHtmlVideoElement(fakeObj)).toBe(false);
    expect(adapter.matches(fakeObj as unknown as HTMLVideoElement)).toBe(false);

    const svgVideo = document.createElementNS('http://www.w3.org/2000/svg', 'video');
    expect(isHtmlVideoElement(svgVideo)).toBe(false);
    expect(isHtmlElement(svgVideo)).toBe(false);
    expect(isDocumentNode(document)).toBe(true);
    expect(isIframeElement(document.createElement('iframe'))).toBe(true);
  });

  it('detects ShadowRoot cross-realm and handles inaccessible iframes safely', () => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    expect(isShadowRootNode(root)).toBe(true);
    expect(isShadowRootNode(host)).toBe(false);

    const crossIframe = attachMockIframe(document, null);
    expect(tryGetAccessibleIframeDocument(crossIframe)).toBeNull();

    const throwingIframe = attachMockIframe(document, null, true);
    expect(tryGetAccessibleIframeDocument(throwingIframe)).toBeNull();
  });
});

describe('PlayerDetector same-origin iframe discovery', () => {
  it('discovers videos in same-origin iframe, nested iframe, and shadow DOM inside iframe while counting inaccessible frames', () => {
    const innerDoc = document.implementation.createHTMLDocument('inner');
    Object.defineProperty(innerDoc, 'defaultView', { value: window, configurable: true });
    const shadowHost = innerDoc.createElement('div');
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const shadowVideo = innerDoc.createElement('video');
    shadow.appendChild(shadowVideo);
    innerDoc.body.appendChild(shadowHost);

    const nestedDoc = document.implementation.createHTMLDocument('nested');
    Object.defineProperty(nestedDoc, 'defaultView', { value: window, configurable: true });
    const nestedVideo = nestedDoc.createElement('video');
    nestedDoc.body.appendChild(nestedVideo);
    attachMockIframe(innerDoc, nestedDoc);

    attachMockIframe(document, innerDoc);
    attachMockIframe(document, null); // cross-origin

    const result = discoverVideosAndFrames(document);
    expect(result.videos).toHaveLength(2);
    expect(new Set(result.videos)).toEqual(new Set([shadowVideo, nestedVideo]));
    expect(result.documents).toHaveLength(3); // top + inner + nested
    expect(result.inaccessibleIframeCount).toBe(1);
  });

  it('tracks iframe removal and disposes cleanly without stale listeners', () => {
    const innerDoc = document.implementation.createHTMLDocument('inner');
    Object.defineProperty(innerDoc, 'defaultView', { value: window, configurable: true });
    const innerVideo = innerDoc.createElement('video');
    innerDoc.body.appendChild(innerVideo);
    const iframe = attachMockIframe(document, innerDoc);

    const added: HTMLVideoElement[] = [];
    const removed: HTMLVideoElement[] = [];
    const detector = new PlayerDetector(
      {
        onVideoAdded: (v) => added.push(v),
        onVideoRemoved: (v) => removed.push(v),
        onActiveCandidateChanged: () => {},
      },
      { root: document, debounceMs: 5 },
    );

    detector.start();
    expect(added).toEqual([innerVideo]);
    expect(detector.getVideos()).toEqual([innerVideo]);

    iframe.remove();
    detector.scanNow();
    expect(removed).toEqual([innerVideo]);
    expect(detector.getVideos()).toHaveLength(0);

    detector.dispose();
  });
});

describe('Aggregated diagnostics & error isolation', () => {
  it('never declares full compatible when inaccessible frames exist and exposes only opaque keys', () => {
    const v = document.createElement('video');
    const wrap = document.createElement('div');
    wrap.appendChild(v);
    document.body.appendChild(wrap);
    const fakeTrack = {
      kind: 'subtitles',
      language: 'en',
      label: 'English',
      id: '',
      mode: 'hidden',
      cues: { length: 4 },
    };
    Object.defineProperty(v, 'textTracks', { value: { length: 1, 0: fakeTrack } });

    const adapter = new NativeTextTrackAdapter();
    const registry = new PlatformRegistry(adapter);

    const report = collectAggregatedCompatibilityDiagnostics({
      sessions: [{ video: v, adapter }],
      primarySession: { video: v, adapter },
      accessibleDocuments: [document],
      inaccessibleIframeCount: 1,
      registry,
    });

    expect(report.coverage).toBe('partial');
    expect(report.status).toBe('partially-compatible');
    expect(report.reasons).toContain('inaccessible-frames');
    expect(report.evaluatedFrameCount).toBe(1);
    expect(report.inaccessibleFrameCount).toBe(1);
    expect(report.compatibleFrameCount).toBe(1);
    expect(report.frames?.map((f) => f.frameKey)).toEqual(['frame-0', 'frame-1']);
    expect(report.frames?.[1]?.accessible).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/http|localhost|hostname/i);
  });

  it('isolates errors during registration of one video so other videos still register', () => {
    const registry = new PlatformRegistry(new NativeTextTrackAdapter());
    const badVideo = document.createElement('video');
    const goodVideo = document.createElement('video');
    document.body.appendChild(badVideo);
    document.body.appendChild(goodVideo);

    const originalAdd = badVideo.addEventListener.bind(badVideo);
    badVideo.addEventListener = () => {
      throw new Error('simulated iframe error');
    };

    const manager = new PlayerLifecycleManager({ root: document, platformRegistry: registry });
    expect(manager.registerVideo(badVideo)).toBeNull();
    expect(manager.registerVideo(goodVideo)).not.toBeNull();
    expect(manager.listSessions()).toHaveLength(1);

    badVideo.addEventListener = originalAdd;
    manager.dispose();
  });
});

describe('CompatibilityPanel aggregated UI', () => {
  it('renders partial coverage, frame counts, and opaque frame keys without URLs', () => {
    setActivePinia(createPinia());
    const report: CompatibilityReport = {
      status: 'partially-compatible',
      videoDetected: true,
      videoCount: 1,
      isTopFrame: true,
      adapterId: 'html5-generic',
      usedFallback: true,
      textTrackCount: 3,
      subtitleTrackKinds: ['subtitles'],
      languages: ['en', 'pt-BR'],
      cueCount: 12,
      overlayContainerAvailable: true,
      fullscreen: false,
      reasons: ['inaccessible-frames'],
      coverage: 'partial',
      evaluatedFrameCount: 1,
      inaccessibleFrameCount: 1,
      compatibleFrameCount: 1,
      frames: [
        {
          frameKey: 'frame-0',
          isTopFrame: true,
          accessible: true,
          status: 'compatible',
          videoCount: 1,
          compatibleVideoCount: 1,
          textTrackCount: 3,
          languages: ['en', 'pt-BR'],
          cueCount: 12,
          adapterId: 'html5-generic',
          reasons: [],
        },
        {
          frameKey: 'frame-1',
          isTopFrame: false,
          accessible: false,
          status: 'unknown',
          videoCount: 0,
          compatibleVideoCount: 0,
          textTrackCount: 0,
          languages: [],
          cueCount: 0,
          adapterId: null,
          reasons: ['inaccessible-frames'],
        },
      ],
    };

    const w = mount(CompatibilityPanel, { props: { report } });
    expect(w.get('[data-testid=compat-status]').text()).toBe('Partially compatible');
    expect(w.get('[data-testid=compat-coverage]').text()).toContain('Partial');
    expect(w.get('[data-testid=compat-frames-evaluated]').text()).toBe('1');
    expect(w.get('[data-testid=compat-frames-compatible]').text()).toBe('1');
    expect(w.get('[data-testid=compat-frame-frame-0]').text()).toContain('frame-0');
    expect(w.get('[data-testid=compat-frame-frame-1]').text()).toContain('Inaccessible');
    expect(w.text()).not.toMatch(/http|localhost/i);
  });
});
