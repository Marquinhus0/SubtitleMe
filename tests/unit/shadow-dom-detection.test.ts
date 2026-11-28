// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PlayerDetector,
  detectVideoElements,
  isComposedAncestor,
} from '../../apps/chrome-extension/src/content/player-detector';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import { isValidExtensionMessage } from '@subtitleme/shared-types';

function host(mode: 'open' | 'closed' = 'open'): { host: HTMLElement; root: ShadowRoot } {
  const h = document.createElement('div');
  const root = h.attachShadow({ mode });
  return { host: h, root };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('detectVideoElements', () => {
  it('finds light DOM, open and nested open shadow videos once each', () => {
    const light = document.createElement('video');
    document.body.appendChild(light);
    const a = host();
    const av = document.createElement('video');
    a.root.appendChild(av);
    const inner = host();
    const iv = document.createElement('video');
    inner.root.appendChild(iv);
    a.root.appendChild(inner.host);
    document.body.appendChild(a.host);

    const roots = new Set<ShadowRoot>();
    const found = detectVideoElements(document, roots);
    expect(found).toHaveLength(3);
    expect(new Set(found)).toEqual(new Set([light, av, iv]));
    expect(roots.size).toBe(2);
  });

  it('never enters closed shadow roots', () => {
    const c = host('closed');
    c.root.appendChild(document.createElement('video'));
    document.body.appendChild(c.host);
    expect(c.host.shadowRoot).toBeNull();
    expect(detectVideoElements(document)).toHaveLength(0);
  });

  it('ignores SubtitleMe own overlay hosts', () => {
    const o = host();
    o.host.setAttribute('data-subtitleme-overlay', 'p1');
    o.root.appendChild(document.createElement('video'));
    document.body.appendChild(o.host);
    expect(detectVideoElements(document)).toHaveLength(0);
  });
});

describe('isComposedAncestor', () => {
  it('crosses shadow boundaries', () => {
    const h = host();
    const v = document.createElement('video');
    h.root.appendChild(v);
    document.body.appendChild(h.host);
    expect(h.host.contains(v)).toBe(false);
    expect(isComposedAncestor(h.host, v)).toBe(true);
    expect(isComposedAncestor(document.createElement('div'), v)).toBe(false);
  });
});

describe('PlayerDetector with shadow roots', () => {
  it('detects dynamic insertion and removal without duplicates, then disposes', async () => {
    const added: HTMLVideoElement[] = [];
    const removed: HTMLVideoElement[] = [];
    const d = new PlayerDetector(
      {
        onVideoAdded: (v) => added.push(v),
        onVideoRemoved: (v) => removed.push(v),
        onActiveCandidateChanged: () => {},
      },
      { debounceMs: 5 },
    );
    d.start();
    const h = host();
    const v = document.createElement('video');
    h.root.appendChild(v);
    document.body.appendChild(h.host);
    await new Promise((r) => setTimeout(r, 40));
    d.scanNow();
    d.scanNow();
    expect(added).toEqual([v]);

    h.host.remove();
    await new Promise((r) => setTimeout(r, 40));
    expect(removed).toEqual([v]);
    expect(d.getVideos()).toHaveLength(0);

    d.dispose();
    const h2 = host();
    h2.root.appendChild(document.createElement('video'));
    document.body.appendChild(h2.host);
    await new Promise((r) => setTimeout(r, 40));
    expect(added).toHaveLength(1);
  });
});

describe('Lifecycle with shadow video', () => {
  it('creates one session and routes to the registry fallback', () => {
    const h = host();
    const v = document.createElement('video');
    h.root.appendChild(v);
    document.body.appendChild(h.host);
    const m = new PlayerLifecycleManager({ root: document });
    m.start();
    expect(m.listSessions()).toHaveLength(1);
    expect(m.getCompatibilityReport().adapterId).toBe('html5-generic');
    // Container resolves to the shadow host when video is a direct shadow child.
    expect(m.listSessions()[0]?.adapter.getOverlayContainer(v)).toBe(h.host);
    m.dispose();
    expect(m.listSessions()).toHaveLength(0);
  });
  it('answers GET_COMPATIBILITY_REPORT messages', () => {
    expect(isValidExtensionMessage({ type: 'GET_COMPATIBILITY_REPORT' })).toBe(true);
    const m = new PlayerLifecycleManager({ root: document });
    const res = m.handleMessage({ type: 'GET_COMPATIBILITY_REPORT', requestId: 'r1' });
    expect(res).toMatchObject({ ok: true, type: 'COMPATIBILITY_REPORT' });
    m.dispose();
  });
});
