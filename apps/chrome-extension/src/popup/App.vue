<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { SubtitleSlot } from '@subtitleme/shared-types';
import type { StorageErrorCode } from '@subtitleme/subtitle-storage';
import { useSettingsStore } from '../stores/settings.store';
import { useSubtitleStore } from '../stores/subtitle.store';
import { useI18n, type TranslationKey } from '../i18n';
import BrandLogo from '../components/BrandLogo.vue';
import ToggleSwitch from '../components/ToggleSwitch.vue';
import VideoStatus from '../components/VideoStatus.vue';
import CompatibilityPanel from '../components/CompatibilityPanel.vue';
import LanguageSelector from '../components/LanguageSelector.vue';
import FileImporter, { type ConfirmedSubtitleImport } from '../components/FileImporter.vue';
import SubtitlePreview from '../components/SubtitlePreview.vue';
import SubtitleControls from '../components/SubtitleControls.vue';

const settingsStore = useSettingsStore();
const subtitleStore = useSubtitleStore();
const { t } = useI18n();

const extensionEnabled = computed(() => settingsStore.settings.general.enabled);

const highlightLocalImport = computed(() => {
  const report = subtitleStore.compatibilityReport;
  return Boolean(
    report &&
      report.reasons.includes('custom-caption-renderer') &&
      !report.localOverlayActive,
  );
});

function storageErrorText(code: StorageErrorCode): string {
  return t(`storage.error.${code}` as TranslationKey);
}

function sourceLabel(slot: SubtitleSlot): string {
  const source = subtitleStore.getSlotSource(slot);
  if (source === 'local') return t('common.localFile');
  if (source === 'player') return t('common.nativeTrack');
  return t('common.none');
}

async function handleFileConfirm(
  slot: SubtitleSlot,
  payload: ConfirmedSubtitleImport,
): Promise<void> {
  const saved = await subtitleStore.confirmImport(payload.pending, payload.language, slot);
  if (saved) {
    await subtitleStore.pushLocalTracksToActiveTab();
    await subtitleStore.refreshPlayerStatus();
  }
}

async function onSelectLocalRecord(slot: SubtitleSlot, event: Event): Promise<void> {
  const value = (event.target as HTMLSelectElement).value;
  subtitleStore.selectRecordForSlot(slot, value || null);
  await subtitleStore.pushLocalTracksToActiveTab();
  await subtitleStore.refreshPlayerStatus();
}

const NETFLIX_ORIGIN_PATTERN = '*://*.netflix.com/*';
const PRIME_ORIGIN_PATTERN = '*://*.primevideo.com/*';
const MAX_ORIGIN_PATTERNS = ['*://*.max.com/*', '*://*.hbomax.com/*'];
const activeTabId = ref<number | null>(null);
const activeTabHost = ref<string>('');
const netflixPermissionGranted = ref(false);
const netflixNeedsReload = ref(false);
const primePermissionGranted = ref(false);
const primeNeedsReload = ref(false);
const maxPermissionGranted = ref(false);
const maxNeedsReload = ref(false);

const isNetflixTab = computed(() => {
  const host = activeTabHost.value || subtitleStore.playerStatus?.hostname || '';
  return host === 'netflix.com' || host.endsWith('.netflix.com');
});

const isPrimeVideoTab = computed(() => {
  const host = activeTabHost.value || subtitleStore.playerStatus?.hostname || '';
  return host === 'primevideo.com' || host.endsWith('.primevideo.com');
});

const isMaxTab = computed(() => {
  const host = activeTabHost.value || subtitleStore.playerStatus?.hostname || '';
  return (
    host === 'max.com' ||
    host.endsWith('.max.com') ||
    host === 'hbomax.com' ||
    host.endsWith('.hbomax.com')
  );
});

const hasCapturedOttTracks = computed(
  () => (subtitleStore.playerStatus?.nativeTracks.length ?? 0) > 0,
);

async function refreshOttPermissionStates(): Promise<void> {
  if (typeof chrome === 'undefined') return;
  try {
    if (chrome.tabs?.query) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      activeTabId.value = tab?.id ?? null;
      if (tab?.url) {
        activeTabHost.value = new URL(tab.url).hostname;
      }
    }
    if (chrome.permissions?.contains) {
      const [hasNetflix, hasPrime, hasMax] = await Promise.all([
        chrome.permissions.contains({ origins: [NETFLIX_ORIGIN_PATTERN] }),
        chrome.permissions.contains({ origins: [PRIME_ORIGIN_PATTERN] }),
        chrome.permissions.contains({ origins: MAX_ORIGIN_PATTERNS }),
      ]);
      netflixPermissionGranted.value = hasNetflix;
      primePermissionGranted.value = hasPrime;
      maxPermissionGranted.value = hasMax;
    }
  } catch {
    // Ignore in non-extension test environments
  }
}

async function enableOttNative(platform: 'netflix' | 'prime' | 'max'): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return;
  const origins =
    platform === 'netflix'
      ? [NETFLIX_ORIGIN_PATTERN]
      : platform === 'prime'
        ? [PRIME_ORIGIN_PATTERN]
        : MAX_ORIGIN_PATTERNS;
  try {
    const granted = await chrome.permissions.request({ origins });
    if (platform === 'netflix') {
      netflixPermissionGranted.value = granted;
      if (granted) netflixNeedsReload.value = true;
    } else if (platform === 'prime') {
      primePermissionGranted.value = granted;
      if (granted) primeNeedsReload.value = true;
    } else {
      maxPermissionGranted.value = granted;
      if (granted) maxNeedsReload.value = true;
    }
  } catch {
    // User dismissed or permission unavailable
  }
}

async function revokeOttNative(platform: 'netflix' | 'prime' | 'max'): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.remove) return;
  const origins =
    platform === 'netflix'
      ? [NETFLIX_ORIGIN_PATTERN]
      : platform === 'prime'
        ? [PRIME_ORIGIN_PATTERN]
        : MAX_ORIGIN_PATTERNS;
  try {
    const removed = await chrome.permissions.remove({ origins });
    if (removed) {
      if (platform === 'netflix') {
        netflixPermissionGranted.value = false;
        netflixNeedsReload.value = false;
      } else if (platform === 'prime') {
        primePermissionGranted.value = false;
        primeNeedsReload.value = false;
      } else {
        maxPermissionGranted.value = false;
        maxNeedsReload.value = false;
      }
    }
  } catch {
    // Ignore
  }
}

async function reloadActiveTab(platform: 'netflix' | 'prime' | 'max'): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.reload || activeTabId.value === null) return;
  try {
    await chrome.tabs.reload(activeTabId.value);
    if (platform === 'netflix') {
      netflixNeedsReload.value = false;
    } else if (platform === 'prime') {
      primeNeedsReload.value = false;
    } else {
      maxNeedsReload.value = false;
    }
  } catch {
    // Ignore
  }
}

function openOptions(): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  }
}

onMounted(async () => {
  await Promise.all([
    settingsStore.initialize(),
    subtitleStore.loadSubtitles(),
    subtitleStore.refreshPlayerStatus(),
    refreshOttPermissionStates(),
  ]);
});
</script>

<template>
  <main
    class="flex w-[380px] max-w-full min-w-[300px] flex-col gap-3 p-4"
    style="background-color: var(--sm-bg); color: var(--sm-text-primary)"
  >
    <!-- Header -->
    <header class="flex items-center justify-between gap-2 pb-1">
      <div class="flex items-center gap-2.5">
        <BrandLogo :size="30" />
        <div>
          <h1 class="text-sm font-semibold tracking-tight" style="color: var(--sm-text-primary)">
            {{ t('app.name') }}
          </h1>
          <p class="text-[11px]" style="color: var(--sm-text-secondary)">
            {{ t('app.tagline') }}
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <ToggleSwitch
          :model-value="extensionEnabled"
          :label="t('popup.extensionToggle')"
          compact
          @update:model-value="settingsStore.setEnabled"
        />
        <button
          type="button"
          class="sm-btn sm-btn-secondary px-2.5 py-1.5 text-xs"
          :aria-label="t('common.settings')"
          @click="openOptions"
        >
          {{ t('common.settings') }}
        </button>
      </div>
    </header>

    <!-- Storage errors if any -->
    <p v-if="settingsStore.storageError" role="alert" class="sm-alert sm-alert-error">
      {{ t('common.storageError') }}
    </p>
    <p v-if="subtitleStore.errorCode" role="alert" class="sm-alert sm-alert-error">
      {{ storageErrorText(subtitleStore.errorCode) }}
    </p>

    <!-- Player Status -->
    <VideoStatus
      :snapshot="subtitleStore.playerStatus"
      :connection-state="subtitleStore.connectionState"
      :extension-enabled="extensionEnabled"
      @refresh="subtitleStore.refreshPlayerStatus"
    />

    <CompatibilityPanel :report="subtitleStore.compatibilityReport" />

    <!-- Opt-in Netflix Native Dual Subtitles Card (ADR-001) -->
    <section
      v-if="isNetflixTab"
      data-testid="netflix-optin-card"
      class="sm-card flex flex-col gap-2 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-semibold" style="color: var(--sm-text-primary)">
          {{ t('popup.netflixOptInTitle') }}
        </h2>
        <span v-if="netflixPermissionGranted" class="sm-badge sm-badge-success">
          {{ t('popup.netflixActiveBadge') }}
        </span>
      </div>

      <template v-if="!netflixPermissionGranted">
        <p class="text-[11px]" style="color: var(--sm-text-secondary)">
          {{ t('popup.netflixOptInDesc') }}
        </p>
        <button
          type="button"
          class="sm-btn sm-btn-primary w-full py-1.5 text-xs"
          data-testid="netflix-enable-btn"
          @click="enableOttNative('netflix')"
        >
          {{ t('popup.netflixEnableBtn') }}
        </button>
      </template>

      <template v-else>
        <p
          v-if="netflixNeedsReload || !hasCapturedOttTracks"
          class="text-[11px]"
          style="color: var(--sm-text-secondary)"
        >
          {{ t('popup.netflixReloadHint') }}
        </p>
        <div class="flex items-center gap-2">
          <button
            v-if="netflixNeedsReload || !hasCapturedOttTracks"
            type="button"
            class="sm-btn sm-btn-primary flex-1 py-1.5 text-xs"
            data-testid="netflix-reload-btn"
            @click="reloadActiveTab('netflix')"
          >
            {{ t('popup.netflixReloadBtn') }}
          </button>
          <button
            type="button"
            class="sm-btn sm-btn-ghost px-2.5 py-1.5 text-xs"
            data-testid="netflix-revoke-btn"
            @click="revokeOttNative('netflix')"
          >
            {{ t('popup.netflixRevokeBtn') }}
          </button>
        </div>
      </template>
    </section>

    <!-- Opt-in Prime Video Native Dual Subtitles Card (ADR-001) -->
    <section
      v-if="isPrimeVideoTab"
      data-testid="prime-optin-card"
      class="sm-card flex flex-col gap-2 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-semibold" style="color: var(--sm-text-primary)">
          {{ t('popup.primeOptInTitle') }}
        </h2>
        <span v-if="primePermissionGranted" class="sm-badge sm-badge-success">
          {{ t('popup.primeActiveBadge') }}
        </span>
      </div>

      <template v-if="!primePermissionGranted">
        <p class="text-[11px]" style="color: var(--sm-text-secondary)">
          {{ t('popup.primeOptInDesc') }}
        </p>
        <button
          type="button"
          class="sm-btn sm-btn-primary w-full py-1.5 text-xs"
          data-testid="prime-enable-btn"
          @click="enableOttNative('prime')"
        >
          {{ t('popup.primeEnableBtn') }}
        </button>
      </template>

      <template v-else>
        <p
          v-if="primeNeedsReload || !hasCapturedOttTracks"
          class="text-[11px]"
          style="color: var(--sm-text-secondary)"
        >
          {{ t('popup.primeReloadHint') }}
        </p>
        <div class="flex items-center gap-2">
          <button
            v-if="primeNeedsReload || !hasCapturedOttTracks"
            type="button"
            class="sm-btn sm-btn-primary flex-1 py-1.5 text-xs"
            data-testid="prime-reload-btn"
            @click="reloadActiveTab('prime')"
          >
            {{ t('popup.primeReloadBtn') }}
          </button>
          <button
            type="button"
            class="sm-btn sm-btn-ghost px-2.5 py-1.5 text-xs"
            data-testid="prime-revoke-btn"
            @click="revokeOttNative('prime')"
          >
            {{ t('popup.netflixRevokeBtn') }}
          </button>
        </div>
      </template>
    </section>

    <!-- Opt-in Max / HBO Max Native Dual Subtitles Card (ADR-001) -->
    <section
      v-if="isMaxTab"
      data-testid="max-optin-card"
      class="sm-card flex flex-col gap-2 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-semibold" style="color: var(--sm-text-primary)">
          {{ t('popup.maxOptInTitle') }}
        </h2>
        <span v-if="maxPermissionGranted" class="sm-badge sm-badge-success">
          {{ t('popup.maxActiveBadge') }}
        </span>
      </div>

      <template v-if="!maxPermissionGranted">
        <p class="text-[11px]" style="color: var(--sm-text-secondary)">
          {{ t('popup.maxOptInDesc') }}
        </p>
        <button
          type="button"
          class="sm-btn sm-btn-primary w-full py-1.5 text-xs"
          data-testid="max-enable-btn"
          @click="enableOttNative('max')"
        >
          {{ t('popup.maxEnableBtn') }}
        </button>
      </template>

      <template v-else>
        <p
          v-if="maxNeedsReload || !hasCapturedOttTracks"
          class="text-[11px]"
          style="color: var(--sm-text-secondary)"
        >
          {{ t('popup.maxReloadHint') }}
        </p>
        <div class="flex items-center gap-2">
          <button
            v-if="maxNeedsReload || !hasCapturedOttTracks"
            type="button"
            class="sm-btn sm-btn-primary flex-1 py-1.5 text-xs"
            data-testid="max-reload-btn"
            @click="reloadActiveTab('max')"
          >
            {{ t('popup.maxReloadBtn') }}
          </button>
          <button
            type="button"
            class="sm-btn sm-btn-ghost px-2.5 py-1.5 text-xs"
            data-testid="max-revoke-btn"
            @click="revokeOttNative('max')"
          >
            {{ t('popup.netflixRevokeBtn') }}
          </button>
        </div>
      </template>
    </section>

    <!-- Primary Subtitle Card -->
    <section class="sm-card flex flex-col gap-2.5 p-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span aria-hidden="true" class="h-2 w-2 rounded-full" style="background-color: var(--sm-primary)" />
          <h2 class="text-xs font-semibold" style="color: var(--sm-text-primary)">
            {{ t('popup.primarySubtitle') }}
          </h2>
        </div>
        <ToggleSwitch
          :model-value="settingsStore.settings.general.primaryEnabled"
          :label="t('popup.primarySubtitle')"
          :disabled="!extensionEnabled"
          compact
          @update:model-value="settingsStore.setTrackEnabled('primary', $event)"
        />
      </div>

      <LanguageSelector
        :label="t('popup.primaryLanguage')"
        :model-value="settingsStore.settings.general.defaultPrimaryLanguage"
        :disabled="!extensionEnabled || !settingsStore.settings.general.primaryEnabled"
        @update:model-value="settingsStore.updateGeneral({ defaultPrimaryLanguage: $event })"
      />

      <div v-if="subtitleStore.records.length > 0" class="flex flex-col gap-1">
        <label class="text-[11px] font-medium" style="color: var(--sm-text-secondary)">
          {{ t('popup.selectLocalFile') }}
          <select
            data-testid="popup-primary-record-select"
            class="sm-select mt-1 text-xs"
            :disabled="!extensionEnabled"
            :value="subtitleStore.primaryRecordId ?? ''"
            @change="onSelectLocalRecord('primary', $event)"
          >
            <option value="">{{ t('popup.noLocalAssigned') }}</option>
            <option v-for="rec in subtitleStore.records" :key="rec.id" :value="rec.id">
              {{ rec.fileName }} ({{ rec.language }} • {{ rec.format.toUpperCase() }})
            </option>
          </select>
        </label>
      </div>

      <div class="flex items-center justify-between gap-2 text-xs">
        <span style="color: var(--sm-text-secondary)">
          {{ t('common.source') }}:
          <strong style="color: var(--sm-text-primary)">{{ sourceLabel('primary') }}</strong>
        </span>
      </div>

      <FileImporter
        compact
        :disabled="!extensionEnabled"
        :highlighted="highlightLocalImport"
        :saving="subtitleStore.saving"
        :default-language="settingsStore.settings.general.defaultPrimaryLanguage"
        :existing-hashes="subtitleStore.existingHashes"
        :button-label="t('common.importFile')"
        @confirm="handleFileConfirm('primary', $event)"
      />
    </section>

    <!-- Secondary Subtitle Card -->
    <section class="sm-card flex flex-col gap-2.5 p-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span aria-hidden="true" class="h-2 w-2 rounded-full" style="background-color: var(--sm-secondary)" />
          <h2 class="text-xs font-semibold" style="color: var(--sm-text-primary)">
            {{ t('popup.secondarySubtitle') }}
          </h2>
        </div>
        <ToggleSwitch
          :model-value="settingsStore.settings.general.secondaryEnabled"
          :label="t('popup.secondarySubtitle')"
          accent="secondary"
          :disabled="!extensionEnabled"
          compact
          @update:model-value="settingsStore.setTrackEnabled('secondary', $event)"
        />
      </div>

      <LanguageSelector
        :label="t('popup.secondaryLanguage')"
        :model-value="settingsStore.settings.general.defaultSecondaryLanguage"
        :disabled="!extensionEnabled || !settingsStore.settings.general.secondaryEnabled"
        @update:model-value="settingsStore.updateGeneral({ defaultSecondaryLanguage: $event })"
      />

      <div v-if="subtitleStore.records.length > 0" class="flex flex-col gap-1">
        <label class="text-[11px] font-medium" style="color: var(--sm-text-secondary)">
          {{ t('popup.selectLocalFile') }}
          <select
            data-testid="popup-secondary-record-select"
            class="sm-select mt-1 text-xs"
            :disabled="!extensionEnabled"
            :value="subtitleStore.secondaryRecordId ?? ''"
            @change="onSelectLocalRecord('secondary', $event)"
          >
            <option value="">{{ t('popup.noLocalAssigned') }}</option>
            <option v-for="rec in subtitleStore.records" :key="rec.id" :value="rec.id">
              {{ rec.fileName }} ({{ rec.language }} • {{ rec.format.toUpperCase() }})
            </option>
          </select>
        </label>
      </div>

      <div class="flex items-center justify-between gap-2 text-xs">
        <span style="color: var(--sm-text-secondary)">
          {{ t('common.source') }}:
          <strong style="color: var(--sm-text-primary)">{{ sourceLabel('secondary') }}</strong>
        </span>
      </div>

      <FileImporter
        compact
        :disabled="!extensionEnabled"
        :highlighted="highlightLocalImport"
        :saving="subtitleStore.saving"
        :default-language="settingsStore.settings.general.defaultSecondaryLanguage"
        :existing-hashes="subtitleStore.existingHashes"
        :button-label="t('common.importFile')"
        @confirm="handleFileConfirm('secondary', $event)"
      />
    </section>

    <p
      v-if="!subtitleStore.loading && subtitleStore.records.length === 0"
      class="sm-alert sm-alert-info text-[11px]"
    >
      {{ t('popup.noLocalLibrary') }}
    </p>

    <!-- Live Compact Preview -->
    <SubtitlePreview
      compact
      :appearance="settingsStore.settings.appearance"
      :order="settingsStore.settings.general.subtitleOrder"
      :primary-visible="extensionEnabled && settingsStore.settings.general.primaryEnabled"
      :secondary-visible="extensionEnabled && settingsStore.settings.general.secondaryEnabled"
    />

    <!-- Quick Controls -->
    <SubtitleControls
      :font-size="settingsStore.settings.appearance.fontSize"
      :primary-visible="settingsStore.settings.general.primaryEnabled"
      :secondary-visible="settingsStore.settings.general.secondaryEnabled"
      :primary-offset-ms="settingsStore.settings.sync.primaryOffsetMs"
      :secondary-offset-ms="settingsStore.settings.sync.secondaryOffsetMs"
      :disabled="!extensionEnabled"
      @update:font-size="settingsStore.updateAppearance({ fontSize: $event })"
      @toggle:visibility="settingsStore.setTrackEnabled"
      @adjust:offset="settingsStore.adjustOffset"
      @reset:offset="settingsStore.resetOffset"
    />

    <!-- Footer -->
    <footer class="flex flex-col gap-2 pt-1">
      <button type="button" class="sm-btn sm-btn-primary w-full py-2" @click="openOptions">
        {{ t('common.openSettings') }}
      </button>
      <p class="text-center text-[11px]" style="color: var(--sm-text-muted)">
        {{ t('popup.sprintNotice') }}
      </p>
    </footer>
  </main>
</template>
