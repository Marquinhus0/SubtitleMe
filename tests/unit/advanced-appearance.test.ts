// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import {
  DEFAULT_SETTINGS,
  SETTINGS_CONSTRAINTS,
  SUBTITLE_FONT_FAMILIES,
  cloneDefaultSettings,
  validateSettings,
} from '@subtitleme/shared-types';
import {
  computeOverlayStyles,
  createShadowSubtitleRenderer,
} from '@subtitleme/subtitle-renderer';
import {
  createMemoryStorageAdapter,
  createSettingsRepository,
} from '@subtitleme/subtitle-storage';
import {
  setSettingsRepository,
  useSettingsStore,
} from '../../apps/chrome-extension/src/stores/settings.store';
import AppearanceEditor from '../../apps/chrome-extension/src/components/AppearanceEditor.vue';
import { OverlayManager } from '../../apps/chrome-extension/src/content/overlay-manager';
import { MaxAdapter } from '../../apps/chrome-extension/src/content/adapters/max-adapter';

describe('Sprint 29.6 — Advanced Appearance Customization', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    setSettingsRepository(createSettingsRepository(createMemoryStorageAdapter()));
    document.body.innerHTML = '';
  });

  it('keeps Primary and Secondary track styles strictly independent', async () => {
    const store = useSettingsStore();
    await store.initialize();

    const initialSecondary = { ...store.settings.appearance.secondary };

    await store.updateTrackStyle('primary', {
      fontSize: 34,
      fontWeight: 700,
      italic: true,
      textAlign: 'left',
      textColor: '#FFEE00',
      backgroundEnabled: false,
      outlineColor: '#112233',
      outlineWidth: 2.5,
      shadowBlur: 14,
    });

    expect(store.settings.appearance.primary.fontSize).toBe(34);
    expect(store.settings.appearance.primary.fontWeight).toBe(700);
    expect(store.settings.appearance.primary.italic).toBe(true);
    expect(store.settings.appearance.primary.textAlign).toBe('left');
    expect(store.settings.appearance.primary.textColor).toBe('#FFEE00');
    expect(store.settings.appearance.primary.backgroundEnabled).toBe(false);
    // Secondary must remain completely unchanged
    expect(store.settings.appearance.secondary).toEqual(initialSecondary);

    const primarySnapshot = { ...store.settings.appearance.primary };
    await store.updateTrackStyle('secondary', {
      fontSize: 18,
      fontWeight: 400,
      textColor: '#94E2D5',
      paddingX: 20,
      borderRadius: 12,
    });

    expect(store.settings.appearance.secondary.fontSize).toBe(18);
    expect(store.settings.appearance.secondary.paddingX).toBe(20);
    expect(store.settings.appearance.secondary.borderRadius).toBe(12);
    // Primary must remain completely unchanged
    expect(store.settings.appearance.primary).toEqual(primarySnapshot);
  });

  it('persists independent styles and positioning across store re-initialization', async () => {
    const adapter = createMemoryStorageAdapter();
    setSettingsRepository(createSettingsRepository(adapter));

    const store = useSettingsStore();
    await store.initialize();
    await store.updateTrackStyle('primary', { fontSize: 30, italic: true, textColor: '#FFFFFF' });
    await store.updateTrackStyle('secondary', {
      fontSize: 20,
      backgroundColor: '#111827',
      backgroundOpacity: 0.85,
      borderRadius: 10,
    });
    await store.updatePositioning({
      verticalPosition: 'center',
      horizontalPosition: 'right',
      offsetX: -10,
      offsetY: 8,
      edgeMargin: 8,
      maxWidth: 76,
      subtitleGap: 12,
    });

    // Simulate closing and reopening popup/browser
    setActivePinia(createPinia());
    const reloaded = useSettingsStore();
    await reloaded.initialize();

    expect(reloaded.settings.appearance.primary.fontSize).toBe(30);
    expect(reloaded.settings.appearance.primary.italic).toBe(true);
    expect(reloaded.settings.appearance.secondary.backgroundColor).toBe('#111827');
    expect(reloaded.settings.appearance.secondary.borderRadius).toBe(10);
    expect(reloaded.settings.appearance.positioning.verticalPosition).toBe('center');
    expect(reloaded.settings.appearance.positioning.horizontalPosition).toBe('right');
    expect(reloaded.settings.appearance.positioning.offsetX).toBe(-10);
    expect(reloaded.settings.appearance.positioning.maxWidth).toBe(76);
    expect(reloaded.settings.appearance.positioning.subtitleGap).toBe(12);
  });

  it('applies presets without altering languages or sync offsets and switches to custom on manual edits', async () => {
    const store = useSettingsStore();
    await store.initialize();
    await store.setUiLanguage('pt-BR');
    await store.updateGeneral({ defaultPrimaryLanguage: 'ja', defaultSecondaryLanguage: 'en' });
    await store.updateSync({ primaryOffsetMs: 300, secondaryOffsetMs: -200 });

    await store.applyAppearancePreset('cinema');
    expect(store.settings.appearance.preset).toBe('cinema');
    expect(store.settings.appearance.primary.fontWeight).toBe(400);
    expect(store.settings.appearance.primary.textColor).toBe('#FFFFFF');

    await store.applyAppearancePreset('minimal');
    expect(store.settings.appearance.preset).toBe('minimal');
    expect(store.settings.appearance.primary.backgroundEnabled).toBe(false);

    await store.applyAppearancePreset('high-contrast');
    expect(store.settings.appearance.preset).toBe('high-contrast');
    expect(store.settings.appearance.primary.textColor).toBe('#FFEE00');
    expect(store.settings.appearance.primary.outlineWidth).toBe(2.5);

    await store.applyAppearancePreset('classic');
    expect(store.settings.appearance.preset).toBe('classic');
    expect(store.settings.appearance.primary.outlineEnabled).toBe(false);
    expect(store.settings.appearance.primary.shadowEnabled).toBe(false);

    // Language and sync MUST remain untouched
    expect(store.settings.general.uiLanguage).toBe('pt-BR');
    expect(store.settings.general.defaultPrimaryLanguage).toBe('ja');
    expect(store.settings.general.defaultSecondaryLanguage).toBe('en');
    expect(store.settings.sync.primaryOffsetMs).toBe(300);
    expect(store.settings.sync.secondaryOffsetMs).toBe(-200);

    // Any manual edit switches preset to custom
    await store.updateTrackStyle('primary', { fontSize: 28 });
    expect(store.settings.appearance.preset).toBe('custom');

    // Reset appearance preserves language and sync
    await store.resetAppearanceToDefaults();
    expect(store.settings.appearance).toEqual(DEFAULT_SETTINGS.appearance);
    expect(store.settings.general.uiLanguage).toBe('pt-BR');
    expect(store.settings.sync.primaryOffsetMs).toBe(300);
  });

  it('migrates legacy v1 appearance settings cleanly without data loss or validation errors', () => {
    const legacyV1Payload = {
      version: 1,
      general: {
        enabled: true,
        primaryEnabled: true,
        secondaryEnabled: true,
        uiLanguage: 'pt-BR',
        defaultPrimaryLanguage: 'en',
        defaultSecondaryLanguage: 'pt-BR',
        subtitleOrder: 'primary-top',
        rememberPreferences: true,
      },
      appearance: {
        fontFamily: 'Georgia, "Times New Roman", serif',
        fontSize: 30,
        primaryColor: '#FFE58F',
        secondaryColor: '#00FFAA',
        backgroundOpacity: 0.55,
        textOutline: false,
        textShadow: true,
        position: 'top',
        lineSpacing: 1.5,
      },
      sync: { primaryOffsetMs: 100, secondaryOffsetMs: -50, syncMode: 'raf' },
      shortcuts: DEFAULT_SETTINGS.shortcuts,
    };

    const result = validateSettings(legacyV1Payload);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.settings.appearance.primary.fontFamily).toBe('Georgia, "Times New Roman", serif');
    expect(result.settings.appearance.primary.fontSize).toBe(30);
    expect(result.settings.appearance.primary.textColor).toBe('#FFE58F');
    expect(result.settings.appearance.primary.backgroundOpacity).toBe(0.55);
    expect(result.settings.appearance.primary.outlineEnabled).toBe(false);
    expect(result.settings.appearance.secondary.textColor).toBe('#00FFAA');
    expect(result.settings.appearance.secondary.fontSize).toBe(27);
    expect(result.settings.appearance.positioning.verticalPosition).toBe('top');
    expect(result.settings.appearance.positioning.lineSpacing).toBe(1.5);
  });

  it('validates bounds and clamps Extra Bold (800) to 700 when font family does not support 800', () => {
    const georgia = SUBTITLE_FONT_FAMILIES.find((f) => f.id === 'georgia');
    const candidate = cloneDefaultSettings();
    candidate.appearance.primary.fontFamily = georgia?.stack ?? 'Georgia, "Times New Roman", serif';
    candidate.appearance.primary.fontWeight = 800;
    candidate.appearance.primary.paddingX = 999;
    candidate.appearance.primary.outlineWidth = 20;
    candidate.appearance.positioning.maxWidth = 10;
    candidate.appearance.positioning.offsetX = 100;

    const result = validateSettings(candidate);
    expect(result.valid).toBe(false);
    expect(result.settings.appearance.primary.fontWeight).toBe(700);
    expect(result.settings.appearance.primary.paddingX).toBe(SETTINGS_CONSTRAINTS.paddingX.max);
    expect(result.settings.appearance.primary.outlineWidth).toBe(
      SETTINGS_CONSTRAINTS.outlineWidth.max,
    );
    expect(result.settings.appearance.positioning.maxWidth).toBe(SETTINGS_CONSTRAINTS.maxWidth.min);
    expect(result.settings.appearance.positioning.offsetX).toBe(SETTINGS_CONSTRAINTS.offsetX.max);
  });

  it('renders independent styles and advanced positioning identically in Shadow DOM renderer and OTT OverlayManager', () => {
    const wrapper = document.createElement('div');
    const video = document.createElement('video');
    wrapper.appendChild(video);
    document.body.appendChild(wrapper);

    const appearance = cloneDefaultSettings().appearance;
    appearance.primary.fontSize = 32;
    appearance.primary.fontWeight = 700;
    appearance.primary.italic = true;
    appearance.primary.textAlign = 'left';
    appearance.primary.backgroundEnabled = false;
    appearance.secondary.fontSize = 18;
    appearance.secondary.backgroundColor = '#112233';
    appearance.secondary.backgroundOpacity = 0.8;
    appearance.secondary.borderRadius = 12;
    appearance.positioning.verticalPosition = 'center';
    appearance.positioning.horizontalPosition = 'left';
    appearance.positioning.offsetX = 5;
    appearance.positioning.offsetY = -4;
    appearance.positioning.maxWidth = 72;
    appearance.positioning.subtitleGap = 14;

    const expected = computeOverlayStyles(appearance, 'primary-top');

    // 1. Standalone Shadow DOM renderer
    const renderer = createShadowSubtitleRenderer({ playerId: 'adv-test' });
    renderer.mount(wrapper);
    renderer.render(
      {
        primary: { id: 'p1', start: 0, end: 2000, text: 'Primary line' },
        secondary: { id: 's1', start: 0, end: 2000, text: 'Secondary line' },
      },
      { appearance, order: 'primary-top', visible: true },
    );

    const root = renderer.getHostElement()?.shadowRoot;
    const stageEl = root?.querySelector('.sm-stage') as HTMLElement;
    const boxEl = root?.querySelector('.sm-box') as HTMLElement;
    const primaryEl = root?.querySelector('[data-slot="primary"]') as HTMLElement;
    const secondaryEl = root?.querySelector('[data-slot="secondary"]') as HTMLElement;

    expect(stageEl.style.justifyContent).toBe(expected.stage.justifyContent);
    expect(stageEl.style.alignItems).toBe(expected.stage.alignItems);
    expect(boxEl.style.maxWidth).toBe('72%');
    expect(boxEl.style.gap).toBe('14px');
    expect(boxEl.style.transform).toBe('translate(5%, -4%)');
    expect(primaryEl.style.fontSize).toBe('32px');
    expect(primaryEl.style.fontStyle).toBe('italic');
    expect(primaryEl.style.backgroundColor).toBe('transparent');
    expect(secondaryEl.style.fontSize).toBe('18px');
    expect(secondaryEl.style.borderRadius).toBe('12px');

    renderer.unmount();

    // 2. OTT OverlayManager compatibility (Max fixed viewport host)
    const overlayManager = new OverlayManager('max-test');
    overlayManager.attachToVideo(video, new MaxAdapter());
    overlayManager.render(
      {
        primary: { id: 'p1', start: 0, end: 2000, text: 'Max Primary' },
        secondary: { id: 's1', start: 0, end: 2000, text: 'Max Secondary' },
      },
      { appearance, order: 'primary-top', visible: true },
    );
    expect(overlayManager.getHostElement()?.style.position).toBe('fixed');
    expect(
      overlayManager.getHostElement()?.shadowRoot?.querySelector('[data-slot="primary"]')
        ?.textContent,
    ).toBe('Max Primary');
    overlayManager.dispose();
  });

  it('updates AppearanceEditor Live Preview in real time and supports en and pt-BR', async () => {
    const store = useSettingsStore();
    await store.initialize();

    const wrapper = mount(AppearanceEditor);

    // Click High Contrast preset -> Live Preview immediately reflects yellow bold text
    await wrapper.get('[data-testid="appearance-preset-high-contrast"]').trigger('click');
    const previewPrimaryStyle = wrapper
      .get('[data-testid="subtitle-preview-primary"]')
      .attributes('style');
    expect(previewPrimaryStyle).toContain('font-weight: 700');

    // Toggle italic on Primary only -> Secondary stays normal
    await wrapper.get('[data-testid="primary-style-italic"]').trigger('click');
    expect(
      wrapper.get('[data-testid="subtitle-preview-primary"]').attributes('style'),
    ).toContain('font-style: italic');
    expect(
      wrapper.get('[data-testid="subtitle-preview-secondary"]').attributes('style'),
    ).toContain('font-style: normal');

    // Expand advanced styling & fine positioning panels
    await wrapper.get('[data-testid="primary-advanced-toggle"]').trigger('click');
    expect(wrapper.find('[data-testid="primary-advanced-panel"]').exists()).toBe(true);
    await wrapper.get('[data-testid="appearance-fine-pos-toggle"]').trigger('click');
    expect(wrapper.find('[data-testid="appearance-fine-pos-panel"]').exists()).toBe(true);

    // Switch language to pt-BR
    await store.setUiLanguage('pt-BR');
    expect(wrapper.text()).toContain('Presets Visuais');
    expect(wrapper.text()).toContain('Posicionamento Global e Layout');
  });
});
