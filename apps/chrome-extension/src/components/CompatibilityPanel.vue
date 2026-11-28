<script setup lang="ts">
import { computed } from 'vue';
import type { CompatibilityReport, FrameCompatibilitySummary } from '@subtitleme/shared-types';
import { useI18n } from '../i18n';

const props = defineProps<{ report: CompatibilityReport | null }>();

const { t } = useI18n();

const state = computed(() => {
  const status = props.report?.status ?? 'unknown';
  switch (status) {
    case 'compatible':
      return { label: t('compat.compatible'), className: 'sm-badge sm-badge-success' };
    case 'partially-compatible':
      return { label: t('compat.partial'), className: 'sm-badge sm-badge-warning' };
    case 'unsupported':
      return { label: t('compat.unsupported'), className: 'sm-badge' };
    default:
      return { label: t('compat.unknown'), className: 'sm-badge' };
  }
});

const message = computed(() => {
  const r = props.report;
  if (!r) return t('compat.msg.noVideo');
  if (r.videoElementFullscreen) {
    return t('compat.msg.videoElementFullscreen');
  }
  if (r.reasons.includes('custom-caption-renderer')) {
    if (!(r.localOverlayAvailable ?? r.overlayContainerAvailable)) {
      return t('compat.msg.customRendererUnavailable');
    }
    return r.localOverlayActive
      ? t('compat.msg.customRendererActive')
      : t('compat.msg.customRenderer');
  }
  const reason = r.reasons[0];
  switch (reason) {
    case 'no-video-detected':
      return t('compat.msg.noVideo');
    case 'no-adapter-matched':
      return t('compat.msg.noAdapter');
    case 'no-text-tracks':
      return t('compat.msg.noTracks');
    case 'no-cues-loaded':
      return t('compat.msg.noCues');
    case 'overlay-container-unavailable':
      return t('compat.msg.noOverlay');
    case 'text-tracks-inaccessible':
      return t('compat.msg.inaccessible');
    case 'inaccessible-frames':
      return t('compat.msg.inaccessibleFrames');
    default:
      return t('compat.msg.compatible');
  }
});

const localOverlayLabel = computed(() => {
  const r = props.report;
  if (!r) return t('compat.localOverlayUnavailable');
  if (r.localOverlayActive) return t('compat.localOverlayActive');
  if (r.localOverlayAvailable ?? r.overlayContainerAvailable) {
    return t('compat.localOverlayAvailable');
  }
  return t('compat.localOverlayUnavailable');
});

const adapterLabel = computed(() => {
  const r = props.report;
  if (!r?.adapterId) return t('compat.none');
  if (r.adapterId === 'html5-generic') return t('compat.adapterNative');
  return r.playerName || t('compat.adapterOther');
});

const coverageLabel = computed(() => {
  const r = props.report;
  if (!r?.coverage) return null;
  if (r.coverage === 'partial') {
    return t('compat.coveragePartial', { inaccessible: r.inaccessibleFrameCount ?? 1 });
  }
  return t('compat.coverageComplete');
});

const showFrameBreakdown = computed(() => {
  const frames = props.report?.frames;
  return Boolean(frames && frames.length > 1);
});

function frameStatusLabel(frame: FrameCompatibilitySummary): string {
  if (!frame.accessible) return t('compat.frameInaccessible');
  switch (frame.status) {
    case 'compatible':
      return t('compat.compatible');
    case 'partially-compatible':
      return t('compat.partial');
    case 'unsupported':
      return t('compat.unsupported');
    default:
      return t('compat.unknown');
  }
}
</script>

<template>
  <section class="sm-card p-3" aria-labelledby="sm-compat-title" data-testid="compat-panel">
    <div class="flex items-center justify-between gap-2">
      <h2 id="sm-compat-title" class="text-xs font-semibold" style="color: var(--sm-text-primary)">
        {{ t('compat.title') }}
      </h2>
      <span :class="state.className" role="status" data-testid="compat-status">{{ state.label }}</span>
    </div>
    <p class="mt-2 text-xs" style="color: var(--sm-text-secondary)" data-testid="compat-message">
      {{ message }}
    </p>
    <dl
      v-if="report && (report.videoDetected || report.coverage)"
      class="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-xs"
    >
      <template v-if="report.videoDetected">
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.player') }}</dt>
        <dd data-testid="compat-player">
          {{ t('compat.detected', { count: report.videoCount }) }}
        </dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.adapter') }}</dt>
        <dd data-testid="compat-adapter">{{ adapterLabel }}</dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.tracks') }}</dt>
        <dd data-testid="compat-tracks">{{ report.textTrackCount }}</dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.languages') }}</dt>
        <dd data-testid="compat-languages">
          {{ report.languages.length ? report.languages.join(', ') : t('compat.none') }}
        </dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.cues') }}</dt>
        <dd data-testid="compat-cues">{{ report.cueCount > 0 ? t('compat.yes') : t('compat.no') }}</dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.localOverlay') }}</dt>
        <dd data-testid="compat-local-overlay">{{ localOverlayLabel }}</dd>
      </template>
      <template v-if="coverageLabel">
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.coverage') }}</dt>
        <dd data-testid="compat-coverage">{{ coverageLabel }}</dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.framesEvaluated') }}</dt>
        <dd data-testid="compat-frames-evaluated">{{ report.evaluatedFrameCount ?? 0 }}</dd>
        <dt style="color: var(--sm-text-secondary)">{{ t('compat.framesCompatible') }}</dt>
        <dd data-testid="compat-frames-compatible">{{ report.compatibleFrameCount ?? 0 }}</dd>
      </template>
    </dl>
    <ul
      v-if="showFrameBreakdown && report?.frames"
      class="mt-2 space-y-1 border-t pt-2 text-xs"
      style="border-color: var(--sm-border); color: var(--sm-text-secondary)"
      data-testid="compat-frames-list"
    >
      <li
        v-for="frame in report.frames"
        :key="frame.frameKey"
        class="flex items-center justify-between gap-2"
        :data-testid="`compat-frame-${frame.frameKey}`"
      >
        <span>{{ frame.frameKey }}</span>
        <span>{{ frameStatusLabel(frame) }}</span>
      </li>
    </ul>
  </section>
</template>
