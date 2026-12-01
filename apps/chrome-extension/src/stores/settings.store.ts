import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import {
  cloneDefaultSettings,
  createAppearanceFromPreset,
  fontFamilySupportsExtraBold,
  validateSettings,
  type AppearancePresetId,
  type GeneralSettings,
  type InterfaceLanguage,
  type SubtitleAppearanceSettings,
  type SubtitleMeSettings,
  type SubtitlePositioningSettings,
  type SubtitleSlot,
  type SubtitleSyncSettings,
  type SubtitleTrackStyle,
} from '@subtitleme/shared-types';
import type { SettingsRepository } from '@subtitleme/subtitle-storage';
import {
  createExtensionSettingsRepository,
  subscribeSettingsChanges,
} from '../services/settings-storage';

let repository: SettingsRepository = createExtensionSettingsRepository();
let unsubscribeExternalChanges: (() => void) | null = null;

/**
 * Allows tests or alternate host environments to inject a custom SettingsRepository.
 */
export function setSettingsRepository(customRepository: SettingsRepository): void {
  repository = customRepository;
}

export function resetSettingsRepository(): void {
  repository = createExtensionSettingsRepository();
}

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<SubtitleMeSettings>(cloneDefaultSettings());
  const loaded = ref(false);
  const saving = ref(false);
  const storageError = ref<string | null>(null);
  const lastValidationErrors = ref<string[]>([]);

  watch(
    () => settings.value.general.uiLanguage,
    (lang) => {
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.lang = lang;
      }
    },
    { immediate: true },
  );

  async function persistCurrent(): Promise<boolean> {
    const validation = validateSettings(settings.value);
    settings.value = validation.settings;
    lastValidationErrors.value = validation.errors;

    saving.value = true;
    try {
      const saved = await repository.save(validation.settings);
      settings.value = saved;
      storageError.value = null;
      return true;
    } catch (error) {
      storageError.value = error instanceof Error ? error.message : 'Storage persistence failed';
      return false;
    } finally {
      saving.value = false;
    }
  }

  async function initialize(): Promise<void> {
    try {
      const loadedSettings = await repository.load();
      settings.value = loadedSettings;
      storageError.value = null;
    } catch (error) {
      settings.value = cloneDefaultSettings();
      storageError.value = error instanceof Error ? error.message : 'Failed to load settings';
    } finally {
      loaded.value = true;
    }

    if (!unsubscribeExternalChanges) {
      unsubscribeExternalChanges = subscribeSettingsChanges((updated) => {
        settings.value = updated;
      });
    }
  }

  function applySettings(candidate: unknown): boolean {
    const result = validateSettings(candidate);
    settings.value = result.settings;
    lastValidationErrors.value = result.errors;
    void persistCurrent();
    return result.valid;
  }

  async function updateGeneral(patch: Partial<GeneralSettings>): Promise<void> {
    settings.value = {
      ...settings.value,
      general: {
        ...settings.value.general,
        ...patch,
      },
    };
    await persistCurrent();
  }

  async function updateAppearance(patch: Partial<SubtitleAppearanceSettings>): Promise<void> {
    const current = settings.value.appearance;
    const nextPrimary: SubtitleTrackStyle = patch.primary
      ? { ...current.primary, ...patch.primary }
      : {
          ...current.primary,
          ...(patch.fontFamily !== undefined ? { fontFamily: patch.fontFamily } : {}),
          ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
          ...(patch.primaryColor !== undefined ? { textColor: patch.primaryColor } : {}),
          ...(patch.backgroundOpacity !== undefined
            ? {
                backgroundOpacity: patch.backgroundOpacity,
                backgroundEnabled: patch.backgroundOpacity > 0,
              }
            : {}),
          ...(patch.textOutline !== undefined ? { outlineEnabled: patch.textOutline } : {}),
          ...(patch.textShadow !== undefined ? { shadowEnabled: patch.textShadow } : {}),
        };
    const nextSecondary: SubtitleTrackStyle = patch.secondary
      ? { ...current.secondary, ...patch.secondary }
      : {
          ...current.secondary,
          ...(patch.secondaryColor !== undefined ? { textColor: patch.secondaryColor } : {}),
        };
    const nextPositioning: SubtitlePositioningSettings = patch.positioning
      ? { ...current.positioning, ...patch.positioning }
      : {
          ...current.positioning,
          ...(patch.position !== undefined ? { verticalPosition: patch.position } : {}),
          ...(patch.lineSpacing !== undefined ? { lineSpacing: patch.lineSpacing } : {}),
        };

    settings.value = {
      ...settings.value,
      appearance: {
        ...current,
        ...patch,
        fontFamily: nextPrimary.fontFamily,
        fontSize: nextPrimary.fontSize,
        primaryColor: nextPrimary.textColor,
        secondaryColor: nextSecondary.textColor,
        backgroundOpacity: nextPrimary.backgroundEnabled ? nextPrimary.backgroundOpacity : 0,
        textOutline: nextPrimary.outlineEnabled,
        textShadow: nextPrimary.shadowEnabled,
        position: nextPositioning.verticalPosition === 'top' ? 'top' : 'bottom',
        lineSpacing: nextPositioning.lineSpacing,
        preset: patch.preset ?? 'custom',
        primary: nextPrimary,
        secondary: nextSecondary,
        positioning: nextPositioning,
      },
    };
    await persistCurrent();
  }

  async function updateTrackStyle(
    slot: SubtitleSlot,
    patch: Partial<SubtitleTrackStyle>,
  ): Promise<void> {
    const currentTrack = settings.value.appearance[slot];
    const merged: SubtitleTrackStyle = {
      ...currentTrack,
      ...patch,
    };
    if (merged.fontWeight === 800 && !fontFamilySupportsExtraBold(merged.fontFamily)) {
      merged.fontWeight = 700;
    }
    await updateAppearance({
      [slot]: merged,
      preset: 'custom',
    });
  }

  async function updatePositioning(patch: Partial<SubtitlePositioningSettings>): Promise<void> {
    await updateAppearance({
      positioning: {
        ...settings.value.appearance.positioning,
        ...patch,
      },
      preset: 'custom',
    });
  }

  async function applyAppearancePreset(presetId: AppearancePresetId): Promise<void> {
    if (presetId === 'custom') {
      await updateAppearance({ preset: 'custom' });
      return;
    }
    const presetAppearance = createAppearanceFromPreset(presetId);
    settings.value = {
      ...settings.value,
      appearance: presetAppearance,
    };
    await persistCurrent();
  }

  async function resetAppearanceToDefaults(): Promise<void> {
    const defaults = cloneDefaultSettings();
    settings.value = {
      ...settings.value,
      appearance: defaults.appearance,
    };
    await persistCurrent();
  }

  async function updateSync(patch: Partial<SubtitleSyncSettings>): Promise<void> {
    settings.value = {
      ...settings.value,
      sync: {
        ...settings.value.sync,
        ...patch,
      },
    };
    await persistCurrent();
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    await updateGeneral({ enabled });
  }

  async function setUiLanguage(uiLanguage: InterfaceLanguage): Promise<void> {
    await updateGeneral({ uiLanguage });
  }

  async function setTrackEnabled(slot: SubtitleSlot, enabled: boolean): Promise<void> {
    if (slot === 'primary') {
      await updateGeneral({ primaryEnabled: enabled });
    } else {
      await updateGeneral({ secondaryEnabled: enabled });
    }
  }

  async function swapLanguages(): Promise<void> {
    const { defaultPrimaryLanguage, defaultSecondaryLanguage } = settings.value.general;
    await updateGeneral({
      defaultPrimaryLanguage: defaultSecondaryLanguage,
      defaultSecondaryLanguage: defaultPrimaryLanguage,
    });
  }

  async function adjustOffset(slot: SubtitleSlot, deltaMs: number): Promise<void> {
    if (slot === 'primary') {
      await updateSync({ primaryOffsetMs: settings.value.sync.primaryOffsetMs + deltaMs });
    } else {
      await updateSync({ secondaryOffsetMs: settings.value.sync.secondaryOffsetMs + deltaMs });
    }
  }

  async function resetOffset(slot: SubtitleSlot): Promise<void> {
    if (slot === 'primary') {
      await updateSync({ primaryOffsetMs: 0 });
    } else {
      await updateSync({ secondaryOffsetMs: 0 });
    }
  }

  async function resetAllOffsets(): Promise<void> {
    await updateSync({ primaryOffsetMs: 0, secondaryOffsetMs: 0 });
  }

  async function resetToDefaults(): Promise<void> {
    saving.value = true;
    try {
      settings.value = await repository.reset();
      storageError.value = null;
      lastValidationErrors.value = [];
    } catch (error) {
      settings.value = cloneDefaultSettings();
      storageError.value = error instanceof Error ? error.message : 'Failed to reset settings';
    } finally {
      saving.value = false;
    }
  }

  async function clearAllData(): Promise<void> {
    saving.value = true;
    try {
      await repository.clear();
      settings.value = cloneDefaultSettings();
      storageError.value = null;
      lastValidationErrors.value = [];
    } catch (error) {
      settings.value = cloneDefaultSettings();
      storageError.value = error instanceof Error ? error.message : 'Failed to clear settings';
    } finally {
      saving.value = false;
    }
  }

  return {
    settings,
    loaded,
    saving,
    storageError,
    lastValidationErrors,
    initialize,
    applySettings,
    updateGeneral,
    updateAppearance,
    updateTrackStyle,
    updatePositioning,
    applyAppearancePreset,
    resetAppearanceToDefaults,
    updateSync,
    setEnabled,
    setUiLanguage,
    setTrackEnabled,
    swapLanguages,
    adjustOffset,
    resetOffset,
    resetAllOffsets,
    resetToDefaults,
    clearAllData,
  };
});
