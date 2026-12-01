<script setup lang="ts">
import { computed } from 'vue';
import type { SubtitleAppearanceSettings, SubtitleOrder } from '@subtitleme/shared-types';
import { computeOverlayStyles } from '@subtitleme/subtitle-renderer';
import { useI18n } from '../i18n';

const props = withDefaults(
  defineProps<{
    appearance: SubtitleAppearanceSettings;
    order?: SubtitleOrder;
    primaryVisible?: boolean;
    secondaryVisible?: boolean;
    primaryText?: string;
    secondaryText?: string;
    compact?: boolean;
  }>(),
  {
    order: 'primary-top',
    primaryVisible: true,
    secondaryVisible: true,
    compact: false,
  },
);

const { t } = useI18n();

const resolvedPrimaryText = computed(() => props.primaryText ?? t('preview.samplePrimary'));
const resolvedSecondaryText = computed(() => props.secondaryText ?? t('preview.sampleSecondary'));

const computedStyles = computed(() =>
  computeOverlayStyles(props.appearance, props.order, {
    scaleFactor: 1,
    isFullscreen: false,
    compact: props.compact,
  }),
);

const stageJustifyClass = computed(() => {
  const v = computedStyles.value.resolved.positioning.verticalPosition;
  if (v === 'top') return 'justify-start';
  if (v === 'center') return 'justify-center';
  return 'justify-end';
});

const positionBadgeLabel = computed(() => {
  const v = computedStyles.value.resolved.positioning.verticalPosition;
  if (v === 'top') return t('preview.positionTop');
  if (v === 'center') return t('preview.positionCenter');
  return t('preview.positionBottom');
});

const lines = computed(() => {
  const primaryLine = {
    id: 'primary' as const,
    visible: props.primaryVisible,
    text: resolvedPrimaryText.value,
    style: computedStyles.value.primary,
  };
  const secondaryLine = {
    id: 'secondary' as const,
    visible: props.secondaryVisible,
    text: resolvedSecondaryText.value,
    style: computedStyles.value.secondary,
  };

  const ordered =
    props.order === 'secondary-top' ? [secondaryLine, primaryLine] : [primaryLine, secondaryLine];
  return ordered.filter((line) => line.visible);
});
</script>

<template>
  <div
    data-testid="subtitle-preview-stage"
    class="relative flex w-full flex-col overflow-hidden rounded-lg border"
    :class="[compact ? 'min-h-[124px]' : 'min-h-[220px]', stageJustifyClass]"
    :style="{
      background: 'radial-gradient(circle at 50% 30%, #1c2230 0%, #0e1118 65%, #080a0e 100%)',
      borderColor: 'var(--sm-border)',
      justifyContent: computedStyles.stage.justifyContent,
      alignItems: computedStyles.stage.alignItems,
      padding: computedStyles.stage.padding,
    }"
  >
    <div
      class="pointer-events-none absolute top-2.5 right-3 flex items-center gap-1.5 text-[10px] font-medium tracking-wider uppercase"
      style="color: var(--sm-text-muted)"
    >
      <span>{{ positionBadgeLabel }}</span>
      <span>•</span>
      <span>{{ computedStyles.resolved.primary.fontSize }}px / {{ computedStyles.resolved.secondary.fontSize }}px</span>
    </div>

    <div
      v-if="lines.length > 0"
      data-testid="subtitle-preview-box"
      class="flex flex-col transition-all"
      :style="{
        alignItems: computedStyles.box.alignItems,
        gap: computedStyles.box.gap,
        maxWidth: computedStyles.box.maxWidth,
        transform: computedStyles.box.transform,
      }"
    >
      <p
        v-for="line in lines"
        :key="line.id"
        :data-testid="`subtitle-preview-${line.id}`"
        class="m-0 max-w-full break-words whitespace-pre-line"
        :style="{
          fontFamily: line.style.fontFamily,
          fontSize: line.style.fontSize,
          fontWeight: line.style.fontWeight,
          fontStyle: line.style.fontStyle,
          textAlign: line.style.textAlign,
          lineHeight: line.style.lineHeight,
          color: line.style.color,
          backgroundColor: line.style.backgroundColor,
          padding: line.style.padding,
          borderRadius: line.style.borderRadius,
          textShadow: line.style.textShadow,
        }"
      >
        {{ line.text }}
      </p>
    </div>

    <p
      v-else
      data-testid="subtitle-preview-empty"
      class="mx-auto my-auto text-xs"
      style="color: var(--sm-text-muted)"
    >
      {{ t('preview.hiddenNotice') }}
    </p>
  </div>
</template>
