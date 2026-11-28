// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import CompatibilityPanel from '../../apps/chrome-extension/src/components/CompatibilityPanel.vue';
import type { CompatibilityReport } from '@subtitleme/shared-types';

const base: CompatibilityReport = {
  status: 'compatible', videoDetected: true, videoCount: 1, isTopFrame: true,
  adapterId: 'html5-generic', usedFallback: true, textTrackCount: 3,
  subtitleTrackKinds: ['subtitles'], languages: ['en', 'pt-BR'], cueCount: 9,
  overlayContainerAvailable: true, fullscreen: false, reasons: [],
};
const render = (report: CompatibilityReport | null) => {
  setActivePinia(createPinia());
  return mount(CompatibilityPanel, { props: { report }, global: { plugins: [] } });
};

describe('CompatibilityPanel', () => {
  it('shows compatible details without cue text or hostname', () => {
    const w = render(base);
    expect(w.get('[data-testid=compat-status]').text()).toBe('Compatible');
    expect(w.get('[data-testid=compat-tracks]').text()).toBe('3');
    expect(w.get('[data-testid=compat-languages]').text()).toBe('en, pt-BR');
    expect(w.get('section').attributes('aria-labelledby')).toBe('sm-compat-title');
  });
  it.each([
    [null, 'Could not determine', 'No video detected'],
    [{ ...base, status: 'unknown', videoDetected: false, reasons: ['no-video-detected'] }, 'Could not determine', 'No video detected'],
    [{ ...base, status: 'partially-compatible', textTrackCount: 0, languages: [], cueCount: 0, reasons: ['no-text-tracks'] }, 'Partially compatible', 'without native subtitle tracks'],
    [{ ...base, status: 'partially-compatible', cueCount: 0, reasons: ['no-cues-loaded'] }, 'Partially compatible', 'no cues are available'],
    [{ ...base, status: 'unsupported', reasons: ['no-adapter-matched'] }, 'Not compatible', 'No compatible player integration'],
  ] as const)('state %#', (report, label, msg) => {
    const w = render(report as CompatibilityReport | null);
    expect(w.get('[data-testid=compat-status]').text()).toBe(label);
    expect(w.get('[data-testid=compat-message]').text()).toContain(msg);
  });
});
