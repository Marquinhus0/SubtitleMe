<script setup lang="ts">
import { ref } from 'vue';
import {
  SETTINGS_CONSTRAINTS,
  type AppearancePresetId,
  type HorizontalPosition,
  type VerticalPosition,
} from '@subtitleme/shared-types';
import { useSettingsStore } from '../stores/settings.store';
import { useI18n, type TranslationKey } from '../i18n';
import SubtitlePreview from './SubtitlePreview.vue';
import TrackStyleEditor from './TrackStyleEditor.vue';
import RangeSlider from './RangeSlider.vue';

const settingsStore = useSettingsStore();
const { t } = useI18n();

const showFinePositioning = ref(false);
const resetAppearanceFeedback = ref(false);

const PRESET_OPTIONS: readonly { id: AppearancePresetId; labelKey: TranslationKey }[] = [
  { id: 'cinema', labelKey: 'settings.appearance.preset.cinema' },
  { id: 'minimal', labelKey: 'settings.appearance.preset.minimal' },
  { id: 'high-contrast', labelKey: 'settings.appearance.preset.high-contrast' },
  { id: 'classic', labelKey: 'settings.appearance.preset.classic' },
  { id: 'custom', labelKey: 'settings.appearance.preset.custom' },
];

const VERTICAL_OPTIONS: readonly { value: VerticalPosition; labelKey: TranslationKey }[] = [
  { value: 'top', labelKey: 'preview.positionTop' },
  { value: 'center', labelKey: 'preview.positionCenter' },
  { value: 'bottom', labelKey: 'preview.positionBottom' },
];

const HORIZONTAL_OPTIONS: readonly { value: HorizontalPosition; labelKey: TranslationKey }[] = [
  { value: 'left', labelKey: 'preview.alignLeft' },
  { value: 'center', labelKey: 'preview.alignCenter' },
  { value: 'right', labelKey: 'preview.alignRight' },
];

function onSelectPreset(presetId: AppearancePresetId): void {
  resetAppearanceFeedback.value = false;
  void settingsStore.applyAppearancePreset(presetId);
}

async function onResetAppearance(): Promise<void> {
  await settingsStore.resetAppearanceToDefaults();
  resetAppearanceFeedback.value = true;
}
</script>

<template>
  <div class="flex flex-col gap-5">
    <!-- 1. LIVE PREVIEW -->
    <div class="flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-semibold uppercase tracking-wide" style="color: var(--sm-text-secondary)">
          {{ t('preview.title') }}
        </span>
        <span class="text-[11px]" style="color: var(--sm-text-muted)">
          {{ t('preview.subtitle') }}
        </span>
      </div>
      <SubtitlePreview
        :appearance="settingsStore.settings.appearance"
        :order="settingsStore.settings.general.subtitleOrder"
        :primary-visible="settingsStore.settings.general.primaryEnabled"
        :secondary-visible="settingsStore.settings.general.secondaryEnabled"
      />
    </div>

    <!-- 2. PRESETS -->
    <div class="flex flex-col gap-2 border-t pt-4" style="border-color: var(--sm-border)">
      <div>
        <h3 id="appearance-presets-label" class="text-sm font-semibold" style="color: var(--sm-text-primary)">
          {{ t('settings.appearance.presetsTitle') }}
        </h3>
        <p class="mt-0.5 text-xs" style="color: var(--sm-text-secondary)">
          {{ t('settings.appearance.presetsDesc') }}
        </p>
      </div>
      <div
        role="group"
        aria-labelledby="appearance-presets-label"
        class="grid grid-cols-2 gap-2 sm:grid-cols-5"
      >
        <button
          v-for="preset in PRESET_OPTIONS"
          :key="preset.id"
          type="button"
          :data-testid="`appearance-preset-${preset.id}`"
          class="sm-btn py-2 text-xs"
          :class="
            settingsStore.settings.appearance.preset === preset.id
              ? 'sm-btn-primary'
              : 'sm-btn-secondary'
          "
          :aria-pressed="settingsStore.settings.appearance.preset === preset.id"
          @click="onSelectPreset(preset.id)"
        >
          {{ t(preset.labelKey) }}
        </button>
      </div>
    </div>

    <!-- 3. PRIMARY SUBTITLE -->
    <TrackStyleEditor
      slot-name="primary"
      :title="t('settings.appearance.primaryTrackTitle')"
      :description="t('settings.appearance.primaryTrackDesc')"
      :style-value="settingsStore.settings.appearance.primary"
      @update="
        resetAppearanceFeedback = false;
        settingsStore.updateTrackStyle('primary', $event);
      "
    />

    <!-- 4. SECONDARY SUBTITLE -->
    <TrackStyleEditor
      slot-name="secondary"
      :title="t('settings.appearance.secondaryTrackTitle')"
      :description="t('settings.appearance.secondaryTrackDesc')"
      :style-value="settingsStore.settings.appearance.secondary"
      @update="
        resetAppearanceFeedback = false;
        settingsStore.updateTrackStyle('secondary', $event);
      "
    />

    <!-- 5. GLOBAL POSITIONING & LAYOUT -->
    <section
      data-testid="appearance-positioning"
      class="sm-card-elevated flex flex-col gap-4 p-4"
    >
      <header class="border-b pb-3" style="border-color: var(--sm-border)">
        <h3 class="text-sm font-semibold" style="color: var(--sm-text-primary)">
          {{ t('settings.appearance.positioningTitle') }}
        </h3>
        <p class="mt-0.5 text-xs" style="color: var(--sm-text-secondary)">
          {{ t('settings.appearance.positioningDesc') }}
        </p>
      </header>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <span id="appearance-vertical-pos-label" class="text-xs font-medium" style="color: var(--sm-text-secondary)">
            {{ t('settings.appearance.position') }}
          </span>
          <div role="group" aria-labelledby="appearance-vertical-pos-label" class="grid grid-cols-3 gap-1.5">
            <button
              v-for="opt in VERTICAL_OPTIONS"
              :key="opt.value"
              type="button"
              :data-testid="`appearance-vpos-${opt.value}`"
              class="sm-btn py-1.5 text-xs"
              :class="
                settingsStore.settings.appearance.positioning.verticalPosition === opt.value
                  ? 'sm-btn-primary'
                  : 'sm-btn-secondary'
              "
              :aria-pressed="settingsStore.settings.appearance.positioning.verticalPosition === opt.value"
              @click="settingsStore.updatePositioning({ verticalPosition: opt.value })"
            >
              {{ t(opt.labelKey) }}
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <span id="appearance-horizontal-pos-label" class="text-xs font-medium" style="color: var(--sm-text-secondary)">
            {{ t('settings.appearance.horizontalPosition') }}
          </span>
          <div role="group" aria-labelledby="appearance-horizontal-pos-label" class="grid grid-cols-3 gap-1.5">
            <button
              v-for="opt in HORIZONTAL_OPTIONS"
              :key="opt.value"
              type="button"
              :data-testid="`appearance-hpos-${opt.value}`"
              class="sm-btn py-1.5 text-xs"
              :class="
                settingsStore.settings.appearance.positioning.horizontalPosition === opt.value
                  ? 'sm-btn-primary'
                  : 'sm-btn-secondary'
              "
              :aria-pressed="settingsStore.settings.appearance.positioning.horizontalPosition === opt.value"
              @click="settingsStore.updatePositioning({ horizontalPosition: opt.value })"
            >
              {{ t(opt.labelKey) }}
            </button>
          </div>
        </div>
      </div>

      <div class="grid gap-4 sm:grid-cols-3">
        <RangeSlider
          :model-value="settingsStore.settings.appearance.positioning.maxWidth"
          :label="t('settings.appearance.maxWidth')"
          :min="SETTINGS_CONSTRAINTS.maxWidth.min"
          :max="SETTINGS_CONSTRAINTS.maxWidth.max"
          :step="SETTINGS_CONSTRAINTS.maxWidth.step"
          :display-value="`${settingsStore.settings.appearance.positioning.maxWidth}%`"
          @update:model-value="settingsStore.updatePositioning({ maxWidth: $event })"
        />
        <RangeSlider
          :model-value="settingsStore.settings.appearance.positioning.lineSpacing"
          :label="t('settings.appearance.lineSpacing')"
          :min="SETTINGS_CONSTRAINTS.lineSpacing.min"
          :max="SETTINGS_CONSTRAINTS.lineSpacing.max"
          :step="SETTINGS_CONSTRAINTS.lineSpacing.step"
          :display-value="settingsStore.settings.appearance.positioning.lineSpacing.toFixed(2)"
          @update:model-value="settingsStore.updatePositioning({ lineSpacing: $event })"
        />
        <RangeSlider
          :model-value="settingsStore.settings.appearance.positioning.subtitleGap"
          :label="t('settings.appearance.subtitleGap')"
          :min="SETTINGS_CONSTRAINTS.subtitleGap.min"
          :max="SETTINGS_CONSTRAINTS.subtitleGap.max"
          :step="SETTINGS_CONSTRAINTS.subtitleGap.step"
          :display-value="`${settingsStore.settings.appearance.positioning.subtitleGap} px`"
          @update:model-value="settingsStore.updatePositioning({ subtitleGap: $event })"
        />
      </div>

      <!-- Fine positioning collapsible -->
      <div class="border-t pt-3" style="border-color: var(--sm-border)">
        <button
          type="button"
          data-testid="appearance-fine-pos-toggle"
          class="sm-btn sm-btn-ghost flex w-full items-center justify-between px-2 py-1.5 text-xs"
          :aria-expanded="showFinePositioning"
          @click="showFinePositioning = !showFinePositioning"
        >
          <span>{{ t('settings.appearance.finePositioningToggle') }}</span>
          <span aria-hidden="true">{{ showFinePositioning ? '▲' : '▼' }}</span>
        </button>

        <div
          v-if="showFinePositioning"
          data-testid="appearance-fine-pos-panel"
          class="mt-3 grid gap-4 sm:grid-cols-3"
        >
          <RangeSlider
            :model-value="settingsStore.settings.appearance.positioning.offsetX"
            :label="t('settings.appearance.offsetX')"
            :min="SETTINGS_CONSTRAINTS.offsetX.min"
            :max="SETTINGS_CONSTRAINTS.offsetX.max"
            :step="SETTINGS_CONSTRAINTS.offsetX.step"
            :display-value="`${settingsStore.settings.appearance.positioning.offsetX > 0 ? '+' : ''}${settingsStore.settings.appearance.positioning.offsetX}%`"
            @update:model-value="settingsStore.updatePositioning({ offsetX: $event })"
          />
          <RangeSlider
            :model-value="settingsStore.settings.appearance.positioning.offsetY"
            :label="t('settings.appearance.offsetY')"
            :min="SETTINGS_CONSTRAINTS.offsetY.min"
            :max="SETTINGS_CONSTRAINTS.offsetY.max"
            :step="SETTINGS_CONSTRAINTS.offsetY.step"
            :display-value="`${settingsStore.settings.appearance.positioning.offsetY > 0 ? '+' : ''}${settingsStore.settings.appearance.positioning.offsetY}%`"
            @update:model-value="settingsStore.updatePositioning({ offsetY: $event })"
          />
          <RangeSlider
            :model-value="settingsStore.settings.appearance.positioning.edgeMargin"
            :label="t('settings.appearance.edgeMargin')"
            :min="SETTINGS_CONSTRAINTS.edgeMargin.min"
            :max="SETTINGS_CONSTRAINTS.edgeMargin.max"
            :step="SETTINGS_CONSTRAINTS.edgeMargin.step"
            :display-value="`${settingsStore.settings.appearance.positioning.edgeMargin}%`"
            @update:model-value="settingsStore.updatePositioning({ edgeMargin: $event })"
          />
        </div>
      </div>
    </section>

    <!-- 6. RESET APPEARANCE TO DEFAULTS -->
    <div class="flex flex-col gap-2 border-t pt-4" style="border-color: var(--sm-border)">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-sm font-medium" style="color: var(--sm-text-primary)">
            {{ t('settings.appearance.resetTitle') }}
          </h3>
          <p class="mt-0.5 text-xs" style="color: var(--sm-text-secondary)">
            {{ t('settings.appearance.resetDesc') }}
          </p>
        </div>
        <button
          type="button"
          data-testid="reset-appearance-button"
          class="sm-btn sm-btn-secondary"
          @click="onResetAppearance"
        >
          {{ t('settings.appearance.resetButton') }}
        </button>
      </div>
      <p v-if="resetAppearanceFeedback" role="status" class="sm-alert sm-alert-success">
        {{ t('settings.appearance.resetDone') }}
      </p>
    </div>
  </div>
</template>
