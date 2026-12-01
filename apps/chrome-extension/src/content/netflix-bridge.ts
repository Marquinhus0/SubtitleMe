import type { NativeTrackSummary, SubtitleCue, SubtitleTrack } from '@subtitleme/shared-types';
import { parseTtml, parseVtt } from '@subtitleme/subtitle-parser';
import type {
  NetflixDiscoveredTrack,
  NetflixManifestTracksPayload,
} from './netflix-main-observer';
import { NETFLIX_NATIVE_ACTIVE_ATTR } from './adapters/netflix-adapter';
import {
  BoundedLruCache,
  MAX_BRIDGE_CACHE_ENTRIES,
  createFetchSubtitleText,
  isRecord,
  isSafeHttpsUrl,
  setNativeCaptionSuppressionStyle,
  type FetchTextFn,
} from './ott-bridge-utils';

const MAIN_SOURCE = 'subtitleme-netflix-main';
const ISOLATED_SOURCE = 'subtitleme-netflix-isolated';
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024; // 2 MB safety limit
const HIDE_STYLE_ID = 'subtitleme-netflix-native-suppress-style';
const NETFLIX_HIDE_CSS = '.player-timedtext { opacity: 0 !important; }';

export interface NetflixBridgeCallbacks {
  onTracksDiscovered(update: {
    movieId: string;
    summaries: NativeTrackSummary[];
    tracks: SubtitleTrack[];
  }): void;
  onTrackCuesLoaded(trackId: string, cues: SubtitleCue[]): void;
}

export type { FetchTextFn };

function isValidDiscoveredTrack(item: unknown): item is NetflixDiscoveredTrack {
  if (!isRecord(item)) return false;
  const url = item['url'];
  const validUrl = url === '' || isSafeHttpsUrl(url);
  return (
    typeof item['id'] === 'string' &&
    item['id'].length > 0 &&
    typeof item['language'] === 'string' &&
    item['language'].length > 0 &&
    typeof item['label'] === 'string' &&
    validUrl &&
    (item['format'] === 'ttml' || item['format'] === 'vtt') &&
    typeof item['isForcedNarrative'] === 'boolean' &&
    typeof item['isSdh'] === 'boolean'
  );
}

const defaultFetchText = createFetchSubtitleText(MAX_SUBTITLE_BYTES);

/**
 * Isolated-world bridge for Netflix native dual subtitles (ADR-001).
 *
 * - Receives validated track metadata from `netflix-main-observer.ts` via `window.postMessage`.
 * - Registers discovered tracks as `source: 'player'` tracks in `TrackManager`.
 * - Lazily resolves (if needed) and downloads/parses (TTML/DFXP or WebVTT) ONLY the tracks
 *   currently selected for primary and secondary slots, caching parsed cues in memory.
 * - Reversibly hides Netflix's single-track `.player-timedtext` while SubtitleMe is rendering
 *   captured Netflix native cues so the user does not see triple subtitles.
 */
export class NetflixTrackBridge {
  private readonly video: HTMLVideoElement;
  private readonly playerId: string;
  private readonly callbacks: NetflixBridgeCallbacks;
  private readonly fetchText: FetchTextFn;

  private readonly trackMetaById = new Map<string, NetflixDiscoveredTrack>();
  private readonly runtimeIdByRawId = new Map<string, string>();
  private readonly cueCacheByUrl = new BoundedLruCache<string, SubtitleCue[]>(
    MAX_BRIDGE_CACHE_ENTRIES,
  );
  private readonly inflightTrackIds = new Set<string>();
  private readonly requestedRawIds = new Set<string>();

  private currentMovieId: string | null = null;
  private suppressNativeVisual = false;
  private started = false;
  private disposed = false;

  public constructor(
    video: HTMLVideoElement,
    playerId: string,
    callbacks: NetflixBridgeCallbacks,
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
      this.postToMain('NETFLIX_REQUEST_CACHED_TRACKS', null);
    }
  }

  public hasDiscoveredTracks(): boolean {
    return this.trackMetaById.size > 0;
  }

  public setNativeVisualSuppression(enabled: boolean): void {
    this.suppressNativeVisual = enabled;
    this.applyVisualSuppression();
  }

  public handleDiscoveredPayload(payload: NetflixManifestTracksPayload): void {
    if (this.disposed) return;

    if (this.currentMovieId !== payload.movieId) {
      this.requestedRawIds.clear();
    }
    this.currentMovieId = payload.movieId;
    this.trackMetaById.clear();
    this.runtimeIdByRawId.clear();

    const summaries: NativeTrackSummary[] = [];
    const tracks: SubtitleTrack[] = [];

    for (const item of payload.tracks) {
      const runtimeTrackId = `netflix:${this.playerId}:${payload.movieId}:${item.id}`;
      this.trackMetaById.set(runtimeTrackId, item);
      this.runtimeIdByRawId.set(item.id, runtimeTrackId);

      summaries.push({
        id: runtimeTrackId,
        language: item.language,
        label: item.label,
        kind: item.isSdh ? 'captions' : 'subtitles',
        mode: 'hidden',
      });

      const cachedCues = item.url ? (this.cueCacheByUrl.get(item.url) ?? []) : [];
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
      this.video.setAttribute(NETFLIX_NATIVE_ACTIVE_ATTR, 'true');
    }

    this.callbacks.onTracksDiscovered({
      movieId: payload.movieId,
      summaries,
      tracks,
    });
    this.applyVisualSuppression();
  }

  /**
   * Lazily resolves (via MAIN observer if URL not yet known) and fetches/parses
   * TTML/DFXP (or WebVTT) cues for a selected Netflix track ID.
   */
  public async ensureTrackLoaded(trackId: string | null | undefined): Promise<void> {
    if (this.disposed || !trackId) return;
    const meta = this.trackMetaById.get(trackId);
    if (!meta) return;

    if (!meta.url) {
      if (!this.requestedRawIds.has(meta.id)) {
        this.requestedRawIds.add(meta.id);
        this.postToMain('NETFLIX_RESOLVE_TRACK_URL', { trackId: meta.id });
      }
      return;
    }

    const cached = this.cueCacheByUrl.get(meta.url);
    if (cached) {
      this.callbacks.onTrackCuesLoaded(trackId, cached);
      this.applyVisualSuppression();
      return;
    }

    if (!isSafeHttpsUrl(meta.url)) return;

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
      // Fail gracefully without affecting video playback or local subtitles
    } finally {
      this.inflightTrackIds.delete(trackId);
    }
  }

  public getCurrentMovieId(): string | null {
    return this.currentMovieId;
  }

  private postToMain(type: string, payload: unknown): void {
    const win = this.video.ownerDocument?.defaultView;
    if (!win) return;
    try {
      win.postMessage({ source: ISOLATED_SOURCE, type, payload }, win.location.origin);
    } catch {
      // Ignore opaque origins in tests
    }
  }

  private readonly onWindowMessage = (event: MessageEvent): void => {
    const win = this.video.ownerDocument?.defaultView;
    if (!win || event.source !== win || event.origin !== win.location.origin) return;
    if (!isRecord(event.data) || event.data['source'] !== MAIN_SOURCE) return;

    const msgType = event.data['type'];

    if (msgType === 'NETFLIX_TRACKS_DISCOVERED') {
      const payload = event.data['payload'];
      if (!isRecord(payload)) return;
      if (typeof payload['movieId'] !== 'string' || !Array.isArray(payload['tracks'])) return;

      const validTracks = payload['tracks'].filter(isValidDiscoveredTrack);
      if (validTracks.length === 0) return;

      this.handleDiscoveredPayload({
        movieId: payload['movieId'],
        tracks: validTracks,
      });
      return;
    }

    if (msgType === 'NETFLIX_TRACK_URL_RESOLVED') {
      const payload = event.data['payload'];
      if (!isRecord(payload)) return;
      const rawTrackId = payload['trackId'];
      const url = payload['url'];
      if (typeof rawTrackId !== 'string' || !isSafeHttpsUrl(url)) {
        return;
      }

      const runtimeTrackId = this.runtimeIdByRawId.get(rawTrackId);
      if (!runtimeTrackId) return;
      const existing = this.trackMetaById.get(runtimeTrackId);
      if (!existing) return;

      this.trackMetaById.set(runtimeTrackId, { ...existing, url });
      void this.ensureTrackLoaded(runtimeTrackId);
    }
  };

  private applyVisualSuppression(): void {
    const shouldHide = this.suppressNativeVisual && this.trackMetaById.size > 0;
    setNativeCaptionSuppressionStyle(
      this.video.ownerDocument,
      HIDE_STYLE_ID,
      NETFLIX_HIDE_CSS,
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
    this.video.removeAttribute(NETFLIX_NATIVE_ACTIVE_ATTR);
    this.trackMetaById.clear();
    this.runtimeIdByRawId.clear();
    this.cueCacheByUrl.clear();
    this.requestedRawIds.clear();
    this.inflightTrackIds.clear();
  }
}
