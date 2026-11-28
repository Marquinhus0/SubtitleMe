// @vitest-environment happy-dom
import { describe, expect, it, afterEach } from 'vitest';
import { PlatformRegistry } from '../../apps/chrome-extension/src/content/platform-registry';
import { NativeTextTrackAdapter } from '../../apps/chrome-extension/src/content/native-text-track-adapter';
import { Html5VideoAdapter } from '../../apps/chrome-extension/src/content/player-adapter';
import type { PlayerAdapter } from '../../apps/chrome-extension/src/content/player-adapter';
import { collectCompatibilityDiagnostics } from '../../apps/chrome-extension/src/content/compatibility-diagnostics';
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';

function fake(id: string, priority: number, match = true): PlayerAdapter {
  const base = new NativeTextTrackAdapter();
  return {
    id,
    priority,
    matches: () => match,
    getOverlayContainer: (v) => base.getOverlayContainer(v),
    getNativeTracks: (v) => base.getNativeTracks(v),
    extractSubtitleTrack: (t, i, p) => base.extractSubtitleTrack(t, i, p),
  };
}

const video = (): HTMLVideoElement => {
  const wrap = document.createElement('div');
  const v = document.createElement('video');
  wrap.appendChild(v);
  document.body.appendChild(wrap);
  return v;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('PlatformRegistry', () => {
  it('registers, lists and removes adapters', () => {
    const r = new PlatformRegistry(new NativeTextTrackAdapter());
    expect(r.register(fake('a', 1))).toBe(true);
    expect(r.has('a')).toBe(true);
    expect(r.unregister('a')).toBe(true);
    expect(r.unregister('a')).toBe(false);
    expect(r.list()).toHaveLength(0);
  });
  it('rejects duplicate ids and the fallback id', () => {
    const r = new PlatformRegistry(new NativeTextTrackAdapter());
    expect(r.register(fake('a', 1))).toBe(true);
    expect(r.register(fake('a', 5))).toBe(false);
    expect(r.register(fake('html5-generic', 5))).toBe(false);
    expect(r.list()).toHaveLength(1);
  });
  it('orders by priority then registration order', () => {
    const r = new PlatformRegistry();
    r.register(fake('low', 1));
    r.register(fake('high', 10));
    r.register(fake('low2', 1));
    expect(r.list().map((a) => a.id)).toEqual(['high', 'low', 'low2']);
  });
  it('selects highest-priority match deterministically with candidate count', () => {
    const r = new PlatformRegistry(new NativeTextTrackAdapter());
    r.register(fake('b', 1));
    r.register(fake('a', 9));
    const sel = r.select(video());
    expect(sel?.adapter.id).toBe('a');
    expect(sel?.candidateCount).toBe(2);
    expect(sel?.isFallback).toBe(false);
  });
  it('skips non-matching and throwing adapters, then falls back', () => {
    const r = new PlatformRegistry(new NativeTextTrackAdapter());
    r.register(fake('no', 5, false));
    r.register({ ...fake('boom', 4), matches: () => { throw new Error('x'); } });
    const sel = r.select(video());
    expect(sel?.adapter.id).toBe('html5-generic');
    expect(sel?.isFallback).toBe(true);
  });
  it('returns null without any compatible adapter', () => {
    const r = new PlatformRegistry();
    r.register(fake('no', 5, false));
    expect(r.select(video())).toBeNull();
  });
});

describe('NativeTextTrackAdapter', () => {
  it('keeps Html5VideoAdapter as a compatible alias', () => {
    expect(Html5VideoAdapter).toBe(NativeTextTrackAdapter);
  });
  it('matches videos and lists only subtitles/captions', () => {
    const v = video();
    v.appendChild(Object.assign(document.createElement('track'), { kind: 'subtitles', srclang: 'en' }));
    const a = new NativeTextTrackAdapter();
    expect(a.matches(v)).toBe(true);
    expect(a.matches(document.createElement('div') as unknown as HTMLVideoElement)).toBe(false);
    expect(a.getOverlayContainer(v)).toBe(v.parentElement);
  });
});

describe('CompatibilityDiagnostics', () => {
  const registry = () => new PlatformRegistry(new NativeTextTrackAdapter());
  it('is unknown without video', () => {
    const r = collectCompatibilityDiagnostics({ video: null, videoCount: 0, registry: registry() });
    expect(r.status).toBe('unknown');
    expect(r.reasons).toEqual(['no-video-detected']);
  });
  it('is unsupported when no adapter matches', () => {
    const r = collectCompatibilityDiagnostics({ video: video(), videoCount: 1, registry: new PlatformRegistry() });
    expect(r.status).toBe('unsupported');
    expect(r.reasons).toContain('no-adapter-matched');
  });
  it('is partially compatible without text tracks and reports no DRM claims or text', () => {
    const r = collectCompatibilityDiagnostics({ video: video(), videoCount: 1, registry: registry(), context: { isTopFrame: true } });
    expect(r.status).toBe('partially-compatible');
    expect(r.reasons).toEqual(['no-text-tracks']);
    expect(r.adapterId).toBe('html5-generic');
    expect(r.usedFallback).toBe(true);
    expect(r.overlayContainerAvailable).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/drm|mediaKeys|http/i);
  });
  it('is compatible when tracks with cues exist', () => {
    const v = video();
    const fakeTrack = { kind: 'subtitles', language: 'pt-BR', label: 'PT', id: '', mode: 'hidden', cues: { length: 3 } };
    Object.defineProperty(v, 'textTracks', { value: { length: 1, 0: fakeTrack } });
    const r = collectCompatibilityDiagnostics({ video: v, videoCount: 1, registry: registry() });
    expect(r.status).toBe('compatible');
    expect(r.cueCount).toBe(3);
    expect(r.languages).toEqual(['pt-BR']);
    expect(r.subtitleTrackKinds).toEqual(['subtitles']);
  });
  it('flags subtitle tracks without loaded cues', () => {
    const v = video();
    const fakeTrack = { kind: 'captions', language: 'en', label: 'EN', id: '', mode: 'disabled', cues: null };
    Object.defineProperty(v, 'textTracks', { value: { length: 1, 0: fakeTrack } });
    const r = collectCompatibilityDiagnostics({ video: v, videoCount: 1, registry: registry() });
    expect(r.status).toBe('partially-compatible');
    expect(r.reasons).toEqual(['no-cues-loaded']);
  });
});

describe('PlayerLifecycleManager integration', () => {
  it('uses registry selection, creates one session/overlay per video and disposes', () => {
    const registry = new PlatformRegistry(new NativeTextTrackAdapter());
    registry.register(fake('special', 5));
    const m = new PlayerLifecycleManager({ root: document, platformRegistry: registry });
    const v = video();
    const s1 = m.registerVideo(v);
    const s2 = m.registerVideo(v);
    expect(s1?.adapter.id).toBe('special');
    expect(s2).toBe(s1);
    expect(m.listSessions()).toHaveLength(1);
    expect(m.getCompatibilityReport().adapterId).toBe('special');
    m.dispose();
    expect(m.registerVideo(video())).toBeNull();
  });
  it('defaults to the native fallback', () => {
    const m = new PlayerLifecycleManager({ root: document });
    expect(m.registerVideo(video())?.adapter.id).toBe('html5-generic');
    m.dispose();
  });
});
