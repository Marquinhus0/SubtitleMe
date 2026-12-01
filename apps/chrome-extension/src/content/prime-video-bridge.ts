import type { NativeTrackSummary, SubtitleCue, SubtitleTrack } from '@subtitleme/shared-types';
import { parseTtml, parseVtt } from '@subtitleme/subtitle-parser';
import type {
  PrimeDiscoveredTrack,
  PrimeManifestTracksPayload,
} from './prime-video-main-observer';
import { PRIME_NATIVE_ACTIVE_ATTR } from './adapters/prime-video-adapter';
import {
  BoundedLruCache,
  MAX_BRIDGE_CACHE_ENTRIES,
  createFetchSubtitleText,
  isRecord,
  isSafeHttpsUrl,
  setNativeCaptionSuppressionStyle,
  type FetchTextFn,
} from './ott-bridge-utils';

const MAIN_SOURCE = 'subtitleme-prime-main';
const ISOLATED_SOURCE = 'subtitleme-prime-isolated';
const MAX_SUBTITLE_BYTES = 4 * 1024 * 1024; // 4 MB safety limit (full-movie TTML2 is ~0.5-1.5 MB)
const HIDE_STYLE_ID = 'subtitleme-prime-native-suppress-style';
const PRIME_HIDE_CSS =
  '.atvwebplayersdk-captions-overlay, .atvwebplayersdk-captions-text { opacity: 0 !important; }';

export interface PrimeBridgeCallbacks {
  onTracksDiscovered(update: {
    titleId: string;
    summaries: NativeTrackSummary[];
    tracks: SubtitleTrack[];
  }): void;
  onTrackCuesLoaded(trackId: string, cues: SubtitleCue[]): void;
}

export type { FetchTextFn };

function isValidDiscoveredTrack(item: unknown): item is PrimeDiscoveredTrack {
  if (!isRecord(item)) return false;
  return (
    typeof item['id'] === 'string' &&
    item['id'].length > 0 &&
    typeof item['language'] === 'string' &&
    item['language'].length > 0 &&
    typeof item['label'] === 'string' &&
    isSafeHttpsUrl(item['url']) &&
    (item['format'] === 'ttml' || item['format'] === 'vtt') &&
    typeof item['isForcedNarrative'] === 'boolean' &&
    typeof item['isSdh'] === 'boolean'
  );
}

const defaultFetchText = createFetchSubtitleText(MAX_SUBTITLE_BYTES);

/**
 * Isolated-world bridge for Amazon Prime Video native dual subtitles (ADR-001).
 *
 * - Receives validated `subtitleUrls` metadata from `prime-video-main-observer.ts`.
 * - Registers discovered languages as `source: 'player'` tracks in `TrackManager`.
 * - Lazily downloads & parses (TTML2 or WebVTT) ONLY the 2 selected tracks, caching
 *   parsed cues in memory.
 * - Reversibly hides Prime Video's single-track `.atvwebplayersdk-captions-overlay` while
 *   SubtitleMe is actively rendering captured Prime Video native tracks.
 */
export class PrimeVideoTrackBridge {
  private readonly video: HTMLVideoElement;
  private readonly playerId: string;
  private readonly callbacks: PrimeBridgeCallbacks;
  private readonly fetchText: FetchTextFn;

  private readonly trackMetaById = new Map<string, PrimeDiscoveredTrack>();
  private readonly cueCacheByUrl = new BoundedLruCache<string, SubtitleCue[]>(
    MAX_BRIDGE_CACHE_ENTRIES,
  );
  private readonly inflightTrackIds = new Set<string>();

  private currentTitleId: string | null = null;
  private suppressNativeVisual = false;
  private started = false;
  private disposed = false;

  public constructor(
    video: HTMLVideoElement,
    playerId: string,
    callbacks: PrimeBridgeCallbacks,
    fetchText: FetchTextFn = defaultFetchText,
  ) {
    this.video = video;
    this.playerId = playerId;
    this.callbacks = callbacks;
    this.fetchText = fetchText;
  }

  public start(): void {
    if (this.disposed || this.started) return;
    this.started = true;

    const win = this.video.ownerDocument?.defaultView;
    if (win) {
      win.addEventListener('message', this.onWindowMessage);
      try {
        win.postMessage(
          {
            source: ISOLATED_SOURCE,
            type: 'PRIME_REQUEST_CACHED_TRACKS',
          },
          win.location.origin,
        );
      } catch {
        // Ignore opaque origins in tests
      }
    }
  }

  public hasDiscoveredTracks(): boolean {
    return this.trackMetaById.size > 0;
  }

  public setNativeVisualSuppression(enabled: boolean): void {
    this.suppressNativeVisual = enabled;
    this.applyVisualSuppression();
  }

  public handleDiscoveredPayload(payload: PrimeManifestTracksPayload): void {
    if (this.disposed) return;

    // Only attach captured tracks to the real playback container (#dv-web-player), not idle placeholders
    if (this.video.readyState === 0 && !this.video.closest('#dv-web-player')) {
      return;
    }

    this.currentTitleId = payload.titleId;
    this.trackMetaById.clear();

    const summaries: NativeTrackSummary[] = [];
    const tracks: SubtitleTrack[] = [];

    for (const item of payload.tracks) {
      const runtimeTrackId = `prime:${this.playerId}:${payload.titleId}:${item.id}`;
      this.trackMetaById.set(runtimeTrackId, item);

      summaries.push({
        id: runtimeTrackId,
        language: item.language,
        label: item.label,
        kind: item.isSdh ? 'captions' : 'subtitles',
        mode: 'hidden',
      });

      const cachedCues = this.cueCacheByUrl.get(item.url) ?? [];
      tracks.push({
        id: runtimeTrackId,
        language: item.language,
        label: item.label,
        source: 'player',
        cues: cachedCues,
        offset: 0,
        enabled: true,
      });
    }

    if (tracks.length > 0) {
      this.video.setAttribute(PRIME_NATIVE_ACTIVE_ATTR, 'true');
    }

    this.callbacks.onTracksDiscovered({
      titleId: payload.titleId,
      summaries,
      tracks,
    });
    this.applyVisualSuppression();
  }

  public async ensureTrackLoaded(trackId: string | null | undefined): Promise<void> {
    if (this.disposed || !trackId) return;
    const meta = this.trackMetaById.get(trackId);
    if (!meta) return;

    const cached = this.cueCacheByUrl.get(meta.url);
    if (cached) {
      this.callbacks.onTrackCuesLoaded(trackId, cached);
      this.applyVisualSuppression();
      return;
    }

    if (this.inflightTrackIds.has(trackId)) return;
    this.inflightTrackIds.add(trackId);

    try {
      const rawText = await this.fetchText(meta.url);
      if (this.disposed) return;

      const trimmed = rawText.trimStart();
      const cues =
        meta.format === 'vtt' || trimmed.startsWith('WEBVTT')
          ? parseVtt(rawText).cues
          : parseTtml(rawText);

      this.cueCacheByUrl.set(meta.url, cues);
      this.callbacks.onTrackCuesLoaded(trackId, cues);
      this.applyVisualSuppression();
    } catch {
      // Fail gracefully without affecting playback
    } finally {
      this.inflightTrackIds.delete(trackId);
    }
  }

  public getCurrentTitleId(): string | null {
    return this.currentTitleId;
  }

  private readonly onWindowMessage = (event: MessageEvent): void => {
    const win = this.video.ownerDocument?.defaultView;
    if (!win || event.source !== win || event.origin !== win.location.origin) return;
    if (!isRecord(event.data)) return;
    if (event.data['source'] !== MAIN_SOURCE) return;

    if (event.data['type'] === 'PRIME_SESSION_RESET') {
      this.currentTitleId = null;
      this.trackMetaById.clear();
      this.inflightTrackIds.clear();
      this.callbacks.onTracksDiscovered({
        titleId: '',
        summaries: [],
        tracks: [],
      });
      this.applyVisualSuppression();
      return;
    }

    if (event.data['type'] !== 'PRIME_TRACKS_DISCOVERED') {
      return;
    }

    const payload = event.data['payload'];
    if (!isRecord(payload)) return;
    if (typeof payload['titleId'] !== 'string' || !Array.isArray(payload['tracks'])) return;

    const validTracks = payload['tracks'].filter(isValidDiscoveredTrack);
    if (validTracks.length === 0) return;

    this.handleDiscoveredPayload({
      titleId: payload['titleId'],
      tracks: validTracks,
    });
  };

  private applyVisualSuppression(): void {
    const shouldHide = this.suppressNativeVisual && this.trackMetaById.size > 0;
    setNativeCaptionSuppressionStyle(
      this.video.ownerDocument,
      HIDE_STYLE_ID,
      PRIME_HIDE_CSS,
      shouldHide,
    );
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const win = this.video.ownerDocument?.defaultView;
    if (win) {
      win.removeEventListener('message', this.onWindowMessage);
    }

    this.suppressNativeVisual = false;
    this.applyVisualSuppression();
    this.video.removeAttribute(PRIME_NATIVE_ACTIVE_ATTR);
    this.trackMetaById.clear();
    this.cueCacheByUrl.clear();
    this.inflightTrackIds.clear();
  }
}
