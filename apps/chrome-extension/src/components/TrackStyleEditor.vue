<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import {
  SETTINGS_CONSTRAINTS,
  SUBTITLE_FONT_FAMILIES,
  SUBTITLE_FONT_WEIGHTS,
  fontFamilySupportsExtraBold,
  type SubtitleFontWeight,
  type SubtitleSlot,
  type SubtitleTextAlign,
  type SubtitleTrackStyle,
} from '@subtitleme/shared-types';
import { useI18n, type TranslationKey } from '../i18n';
import RangeSlider from './RangeSlider.vue';
import ToggleSwitch from './ToggleSwitch.vue';

const props = defineProps<{
  slotName: SubtitleSlot;
  title: string;
  description: string;
  styleValue: SubtitleTrackStyle;
}>();

const emit = defineEmits<{
  update: [patch: Partial<SubtitleTrackStyle>];
}>();

const { t } = useI18n();
const idPrefix = useId();
const showAdvanced = ref(false);

const availableWeights = computed<readonly SubtitleFontWeight[]>(() => {
  const allow800 = fontFamilySupportsExtraBold(props.styleValue.fontFamily);
  return SUBTITLE_FONT_WEIGHTS.filter((w) => w !== 800 || allow800);
});

const weightLabel = (w: SubtitleFontWeight): string =>
  t(`settings.appearance.weight.${w}` as TranslationKey);

const ALIGN_OPTIONS: readonly { value: SubtitleTextAlign; labelKey: TranslationKey }[] = [
  { value: 'left', labelKey: 'preview.alignLeft' },
  { value: 'center', labelKey: 'preview.alignCenter' },
  { value: 'right', labelKey: 'preview.alignRight' },
];

function onFontFamilyChange(event: Event): void {
  const fontFamily = (event.target as HTMLSelectElement).value;
  emit('update', { fontFamily });
}

function onFontWeightChange(event: Event): void {
  const parsed = Number((event.target as HTMLSelectElement).value) as SubtitleFontWeight;
  emit('update', { fontWeight: parsed });
}

function onColorChange(
  field: 'textColor' | 'backgroundColor' | 'outlineColor',
  event: Event,
): void {
  const value = (event.target as HTMLInputElement).value;
  emit('update', { [field]: value });
}
</script>

<template>
  <section
    :data-testid="`appearance-track-${slotName}`"
    class="sm-card-elevated flex flex-col gap-4 p-4"
  >
    <header class="flex items-start justify-between gap-2 border-b pb-3" style="border-color: var(--sm-border)">
      <div>
        <h3 class="text-sm font-semibold" style="color: var(--sm-text-primary)">
          {{ title }}
        </h3>
        <p class="mt-0.5 text-xs" style="color: var(--sm-text-secondary)">
          {{ description }}
        </p>
      </div>
      <span
        class="sm-badge"
        :class="slotName === 'primary' ? 'sm-badge-primary' : 'sm-badge-secondary'"
      >
        {{ slotName === 'primary' ? t('common.primary') : t('common.secondary') }}
      </span>
    </header>

    <!-- Core Typography -->
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="flex flex-col gap-1.5">
        <label
          :for="`${idPrefix}-font-family`"
          class="text-xs font-medium"
          style="color: var(--sm-text-secondary)"
        >
          {{ t('settings.appearance.fontFamily') }}
        </label>
        <select
          :id="`${idPrefix}-font-family`"
          :data-testid="`${slotName}-font-family`"
          class="sm-select"
          :value="styleValue.fontFamily"
          @change="onFontFamilyChange"
        >
          <option
            v-for="font in SUBTITLE_FONT_FAMILIES"
            :key="font.id"
            :value="font.stack"
          >
            {{ font.label }}
          </option>
        </select>
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          :for="`${idPrefix}-font-weight`"
          class="text-xs font-medium"
          style="color: var(--sm-text-secondary)"
        >
          {{ t('settings.appearance.fontWeight') }}
        </label>
        <select
          :id="`${idPrefix}-font-weight`"
          :data-testid="`${slotName}-font-weight`"
          class="sm-select"
          :value="styleValue.fontWeight"
          @change="onFontWeightChange"
        >
          <option v-for="w in availableWeights" :key="w" :value="w">
            {{ weightLabel(w) }}
          </option>
        </select>
      </div>
    </div>

    <!-- Font Size + Style + Align -->
    <div class="grid gap-3 sm:grid-cols-3">
      <RangeSlider
        :model-value="styleValue.fontSize"
        :label="t('settings.appearance.fontSize')"
        :min="SETTINGS_CONSTRAINTS.fontSize.min"
        :max="SETTINGS_CONSTRAINTS.fontSize.max"
        :step="SETTINGS_CONSTRAINTS.fontSize.step"
        :display-value="`${styleValue.fontSize} px`"
        @update:model-value="emit('update', { fontSize: $event })"
      />

      <div class="flex flex-col gap-1.5">
        <span :id="`${idPrefix}-style-label`" class="text-xs font-medium" style="color: var(--sm-text-secondary)">
          {{ t('settings.appearance.fontStyle') }}
        </span>
        <div role="group" :aria-labelledby="`${idPrefix}-style-label`" class="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            class="sm-btn py-1.5 text-xs"
            :class="!styleValue.italic ? 'sm-btn-primary' : 'sm-btn-secondary'"
            :aria-pressed="!styleValue.italic"
            :data-testid="`${slotName}-style-normal`"
            @click="emit('update', { italic: false })"
          >
            {{ t('settings.appearance.styleNormal') }}
          </button>
          <button
            type="button"
            class="sm-btn py-1.5 text-xs italic"
            :class="styleValue.italic ? 'sm-btn-primary' : 'sm-btn-secondary'"
            :aria-pressed="styleValue.italic"
            :data-testid="`${slotName}-style-italic`"
            @click="emit('update', { italic: true })"
          >
            {{ t('settings.appearance.styleItalic') }}
          </button>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <span :id="`${idPrefix}-align-label`" class="text-xs font-medium" style="color: var(--sm-text-secondary)">
          {{ t('settings.appearance.textAlign') }}
        </span>
        <div role="group" :aria-labelledby="`${idPrefix}-align-label`" class="grid grid-cols-3 gap-1">
          <button
            v-for="opt in ALIGN_OPTIONS"
            :key="opt.value"
            type="button"
            class="sm-btn px-1.5 py-1.5 text-[11px]"
            :class="styleValue.textAlign === opt.value ? 'sm-btn-primary' : 'sm-btn-secondary'"
            :aria-pressed="styleValue.textAlign === opt.value"
            :data-testid="`${slotName}-align-${opt.value}`"
            @click="emit('update', { textAlign: opt.value })"
          >
            {{ t(opt.labelKey) }}
          </button>
        </div>
      </div>
    </div>

    <!-- Colors & Background Opacity -->
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="flex items-center justify-between gap-2 rounded-md border px-3 py-2" style="border-color: var(--sm-border)">
        <span class="text-xs font-medium" style="color: var(--sm-text-primary)">
          {{ t('settings.appearance.textColor') }}
        </span>
        <div class="flex items-center gap-2">
          <span class="font-mono text-xs" style="color: var(--sm-text-secondary)">
            {{ styleValue.textColor }}
          </span>
          <input
            type="color"
            :data-testid="`${slotName}-text-color`"
            class="h-7 w-9 cursor-pointer rounded border bg-transparent"
            :value="styleValue.textColor"
            :aria-label="`${title} - ${t('settings.appearance.textColor')}`"
            @input="onColorChange('textColor', $event)"
          >
        </div>
      </label>

      <label class="flex items-center justify-between gap-2 rounded-md border px-3 py-2" style="border-color: var(--sm-border)">
        <span class="text-xs font-medium" style="color: var(--sm-text-primary)">
          {{ t('settings.appearance.backgroundColor') }}
        </span>
        <div class="flex items-center gap-2">
          <span class="font-mono text-xs" style="color: var(--sm-text-secondary)">
            {{ styleValue.backgroundColor }}
          </span>
          <input
            type="color"
            :data-testid="`${slotName}-bg-color`"
            class="h-7 w-9 cursor-pointer rounded border bg-transparent"
            :value="styleValue.backgroundColor"
            :disabled="!styleValue.backgroundEnabled"
            :aria-label="`${title} - ${t('settings.appearance.backgroundColor')}`"
            @input="onColorChange('backgroundColor', $event)"
          >
        </div>
      </label>
    </div>

    <!-- Background toggle + opacity + Outline/Shadow quick toggles -->
    <div class="grid gap-3 sm:grid-cols-2">
      <ToggleSwitch
        :model-value="styleValue.backgroundEnabled"
        :label="t('settings.appearance.backgroundEnabled')"
        @update:model-value="emit('update', { backgroundEnabled: $event })"
      />
      <RangeSlider
        :model-value="styleValue.backgroundOpacity"
        :label="t('settings.appearance.backgroundOpacity')"
        :min="SETTINGS_CONSTRAINTS.backgroundOpacity.min"
        :max="SETTINGS_CONSTRAINTS.backgroundOpacity.max"
        :step="SETTINGS_CONSTRAINTS.backgroundOpacity.step"
        :disabled="!styleValue.backgroundEnabled"
        :display-value="`${Math.round(styleValue.backgroundOpacity * 100)}%`"
        @update:model-value="emit('update', { backgroundOpacity: $event })"
      />
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <ToggleSwitch
        :model-value="styleValue.outlineEnabled"
        :label="t('settings.appearance.textOutline')"
        @update:model-value="emit('update', { outlineEnabled: $event })"
      />
      <ToggleSwitch
        :model-value="styleValue.shadowEnabled"
        :label="t('settings.appearance.textShadow')"
        @update:model-value="emit('update', { shadowEnabled: $event })"
      />
    </div>

    <!-- Collapsible Advanced Styling -->
    <div class="border-t pt-3" style="border-color: var(--sm-border)">
      <button
        type="button"
        :data-testid="`${slotName}-advanced-toggle`"
        class="sm-btn sm-btn-ghost flex w-full items-center justify-between px-2 py-1.5 text-xs"
        :aria-expanded="showAdvanced"
        @click="showAdvanced = !showAdvanced"
      >
        <span>{{ t('settings.appearance.advancedToggle') }}</span>
        <span aria-hidden="true">{{ showAdvanced ? '▲' : '▼' }}</span>
      </button>

      <div
        v-if="showAdvanced"
        :data-testid="`${slotName}-advanced-panel`"
        class="mt-3 flex flex-col gap-3"
      >
        <div class="grid gap-3 sm:grid-cols-3">
          <RangeSlider
            :model-value="styleValue.paddingX"
            :label="t('settings.appearance.paddingX')"
            :min="SETTINGS_CONSTRAINTS.paddingX.min"
            :max="SETTINGS_CONSTRAINTS.paddingX.max"
            :step="SETTINGS_CONSTRAINTS.paddingX.step"
            :disabled="!styleValue.backgroundEnabled"
            :display-value="`${styleValue.paddingX} px`"
            @update:model-value="emit('update', { paddingX: $event })"
          />
          <RangeSlider
            :model-value="styleValue.paddingY"
            :label="t('settings.appearance.paddingY')"
            :min="SETTINGS_CONSTRAINTS.paddingY.min"
            :max="SETTINGS_CONSTRAINTS.paddingY.max"
            :step="SETTINGS_CONSTRAINTS.paddingY.step"
            :disabled="!styleValue.backgroundEnabled"
            :display-value="`${styleValue.paddingY} px`"
            @update:model-value="emit('update', { paddingY: $event })"
          />
          <RangeSlider
            :model-value="styleValue.borderRadius"
            :label="t('settings.appearance.borderRadius')"
            :min="SETTINGS_CONSTRAINTS.borderRadius.min"
            :max="SETTINGS_CONSTRAINTS.borderRadius.max"
            :step="SETTINGS_CONSTRAINTS.borderRadius.step"
            :disabled="!styleValue.backgroundEnabled"
            :display-value="`${styleValue.borderRadius} px`"
            @update:model-value="emit('update', { borderRadius: $event })"
          />
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <label class="flex items-center justify-between gap-2 rounded-md border px-3 py-2" style="border-color: var(--sm-border)">
            <span class="text-xs font-medium" style="color: var(--sm-text-primary)">
              {{ t('settings.appearance.outlineColor') }}
            </span>
            <div class="flex items-center gap-2">
              <span class="font-mono text-xs" style="color: var(--sm-text-secondary)">
                {{ styleValue.outlineColor }}
              </span>
              <input
                type="color"
                :data-testid="`${slotName}-outline-color`"
                class="h-7 w-9 cursor-pointer rounded border bg-transparent"
                :value="styleValue.outlineColor"
                :disabled="!styleValue.outlineEnabled"
                :aria-label="`${title} - ${t('settings.appearance.outlineColor')}`"
                @input="onColorChange('outlineColor', $event)"
              >
            </div>
          </label>

          <RangeSlider
            :model-value="styleValue.outlineWidth"
            :label="t('settings.appearance.outlineWidth')"
            :min="SETTINGS_CONSTRAINTS.outlineWidth.min"
            :max="SETTINGS_CONSTRAINTS.outlineWidth.max"
            :step="SETTINGS_CONSTRAINTS.outlineWidth.step"
            :disabled="!styleValue.outlineEnabled"
            :display-value="`${styleValue.outlineWidth.toFixed(1)} px`"
            @update:model-value="emit('update', { outlineWidth: $event })"
          />
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <RangeSlider
            :model-value="styleValue.shadowIntensity"
            :label="t('settings.appearance.shadowIntensity')"
            :min="SETTINGS_CONSTRAINTS.shadowIntensity.min"
            :max="SETTINGS_CONSTRAINTS.shadowIntensity.max"
            :step="SETTINGS_CONSTRAINTS.shadowIntensity.step"
            :disabled="!styleValue.shadowEnabled"
            :display-value="`${Math.round(styleValue.shadowIntensity * 100)}%`"
            @update:model-value="emit('update', { shadowIntensity: $event })"
          />
          <RangeSlider
            :model-value="styleValue.shadowBlur"
            :label="t('settings.appearance.shadowBlur')"
            :min="SETTINGS_CONSTRAINTS.shadowBlur.min"
            :max="SETTINGS_CONSTRAINTS.shadowBlur.max"
            :step="SETTINGS_CONSTRAINTS.shadowBlur.step"
            :disabled="!styleValue.shadowEnabled"
            :display-value="`${styleValue.shadowBlur} px`"
            @update:model-value="emit('update', { shadowBlur: $event })"
          />
        </div>
      </div>
    </div>
  </section>
</template>
