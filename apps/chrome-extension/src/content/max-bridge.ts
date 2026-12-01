import type { NativeTrackSummary, SubtitleCue, SubtitleTrack } from '@subtitleme/shared-types';
import { parseTtml, parseVtt } from '@subtitleme/subtitle-parser';
import type { MaxDiscoveredTrack, MaxManifestTracksPayload } from './max-main-observer';
import { MAX_NATIVE_ACTIVE_ATTR } from './adapters/max-adapter';
import {
  BoundedLruCache,
  MAX_BRIDGE_CACHE_ENTRIES,
  createFetchSubtitleText,
  isRecord,
  isSafeHttpsUrl,
  setNativeCaptionSuppressionStyle,
  type FetchTextFn,
} from './ott-bridge-utils';

const MAIN_SOURCE = 'subtitleme-max-main';
const ISOLATED_SOURCE = 'subtitleme-max-isolated';
const MAX_SUBTITLE_BYTES = 4 * 1024 * 1024;
const HIDE_STYLE_ID = 'subtitleme-max-native-suppress-style';
const MAX_HIDE_CSS = '[data-testid="caption_renderer_overlay"] { opacity: 0 !important; }';

export const MAX_SEGMENTS_PER_TRACK = 40;
export const MAX_SEGMENT_OFFSET_MS = 24 * 60 * 60 * 1000; // 24 hours sanity bound

export interface MaxBridgeCallbacks {
  onTracksDiscovered(update: {
    contentId: string;
    summaries: NativeTrackSummary[];
    tracks: SubtitleTrack[];
  }): void;
  onTrackCuesLoaded(trackId: string, cues: SubtitleCue[]): void;
}

export type { FetchTextFn };

/**
 * Validates incoming Max track descriptors from `window.postMessage` (AUD-29.3-01).
 *
 * Explicit `segments` policy:
 * - `segments` may be omitted (`undefined`), in which case `urls` is used with `offsetMs: 0`.
 * - When `segments` is present, it MUST be a non-empty array of at most `MAX_SEGMENTS_PER_TRACK`
 *   plain objects, each with a valid HTTPS `url` (<= 4096 chars) and a finite non-negative
 *   `offsetMs` (<= 24h). Empty arrays, wrong types, non-HTTPS URLs, or NaN/Infinity offsets
 *   cause the entire track descriptor to be rejected.
 */
export function isValidDiscoveredMaxTrack(item: unknown): item is MaxDiscoveredTrack {
  if (!isRecord(item)) return false;

  const urls = item['urls'];
  const validUrls =
    Array.isArray(urls) &&
    urls.length > 0 &&
    urls.length <= MAX_SEGMENTS_PER_TRACK &&
    urls.every((u) => isSafeHttpsUrl(u));
  if (!validUrls) return false;

  const rawSegments = item['segments'];
  if (rawSegments !== undefined) {
    if (
      !Array.isArray(rawSegments) ||
      rawSegments.length === 0 ||
      rawSegments.length > MAX_SEGMENTS_PER_TRACK
    ) {
      return false;
    }
    const allSegmentsValid = rawSegments.every((seg) => {
      if (!isRecord(seg)) return false;
      const offsetMs = seg['offsetMs'];
      return (
        isSafeHttpsUrl(seg['url']) &&
        typeof offsetMs === 'number' &&
        Number.isFinite(offsetMs) &&
        offsetMs >= 0 &&
        offsetMs <= MAX_SEGMENT_OFFSET_MS
      );
    });
    if (!allSegmentsValid) return false;
  }

  return (
    typeof item['id'] === 'string' &&
    item['id'].length > 0 &&
    typeof item['language'] === 'string' &&
    item['language'].length > 0 &&
    typeof item['label'] === 'string' &&
    (item['format'] === 'vtt' || item['format'] === 'ttml') &&
    typeof item['isForcedNarrative'] === 'boolean' &&
    typeof item['isSdh'] === 'boolean'
  );
}

const defaultFetchText = createFetchSubtitleText(MAX_SUBTITLE_BYTES);

/**
 * Isolated-world bridge for Max / HBO Max native dual subtitles (ADR-001).
 *
 * - Receives validated DASH `.mpd` timed-text track descriptors from `max-main-observer.ts`.
 * - Lazily downloads & parses (WebVTT or TTML, single or segmented) ONLY the 2 selected tracks.
 * - Reversibly hides Max's single-track `[data-testid="caption_renderer_overlay"]` while
 *   SubtitleMe is rendering captured Max native cues.
 */
export class MaxTrackBridge {
  private readonly video: HTMLVideoElement;
  private readonly playerId: string;
  private readonly callbacks: MaxBridgeCallbacks;
  private readonly fetchText: FetchTextFn;

  private readonly trackMetaById = new Map<string, MaxDiscoveredTrack>();
  private readonly cueCacheByKey = new BoundedLruCache<string, SubtitleCue[]>(
    MAX_BRIDGE_CACHE_ENTRIES,
  );
  private readonly inflightTrackIds = new Set<string>();

  private currentContentId: string | null = null;
  private suppressNativeVisual = false;
  private started = false;
  private disposed = false;

  public constructor(
    video: HTMLVideoElement,
    playerId: string,
    callbacks: MaxBridgeCallbacks,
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
            type: 'MAX_REQUEST_CACHED_TRACKS',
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

  public handleDiscoveredPayload(payload: MaxManifestTracksPayload): void {
    if (this.disposed) return;

    this.currentContentId = payload.contentId;
    this.trackMetaById.clear();

    const summaries: NativeTrackSummary[] = [];
    const tracks: SubtitleTrack[] = [];

    for (const item of payload.tracks) {
      const runtimeTrackId = `max:${this.playerId}:${payload.contentId}:${item.id}`;
      this.trackMetaById.set(runtimeTrackId, item);

      summaries.push({
        id: runtimeTrackId,
        language: item.language,
        label: item.label,
        kind: item.isSdh ? 'captions' : 'subtitles',
        mode: 'hidden',
      });

      const cacheKey = item.urls[0] ?? runtimeTrackId;
      const cachedCues = this.cueCacheByKey.get(cacheKey) ?? [];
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
      this.video.setAttribute(MAX_NATIVE_ACTIVE_ATTR, 'true');
    }

    this.callbacks.onTracksDiscovered({
      contentId: payload.contentId,
      summaries,
      tracks,
    });
    this.applyVisualSuppression();
  }

  public async ensureTrackLoaded(trackId: string | null | undefined): Promise<void> {
    if (this.disposed || !trackId) return;
    const meta = this.trackMetaById.get(trackId);
    if (!meta || meta.urls.length === 0) return;

    const cacheKey = meta.urls[0] ?? trackId;
    const cached = this.cueCacheByKey.get(cacheKey);
    if (cached) {
      this.callbacks.onTrackCuesLoaded(trackId, cached);
      this.applyVisualSuppression();
      return;
    }

    if (this.inflightTrackIds.has(trackId)) return;
    this.inflightTrackIds.add(trackId);

    try {
      const allCues: SubtitleCue[] = [];
      const seenCueKeys = new Set<string>();
      let seq = 0;

      let consecutiveErrors = 0;
      const segments =
        meta.segments && meta.segments.length > 0
          ? meta.segments
          : meta.urls.map((url) => ({ url, offsetMs: 0 }));

      for (const segment of segments) {
        if (this.disposed) return;
        let rawText: string;
        try {
          rawText = await this.fetchText(segment.url);
          consecutiveErrors = 0;
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('(403)')) break;
          consecutiveErrors += 1;
          if (consecutiveErrors >= 3) break;
          continue;
        }
        const trimmed = rawText.trimStart();
        const parsedCues =
          meta.format === 'ttml' || trimmed.startsWith('<?xml') || trimmed.startsWith('<tt')
            ? parseTtml(rawText)
            : parseVtt(rawText).cues;

        const shiftMs = Number.isFinite(segment.offsetMs) ? segment.offsetMs : 0;
        for (const cue of parsedCues) {
          const start = Math.max(0, cue.start + shiftMs);
          const end = Math.max(start + 1, cue.end + shiftMs);
          const dedupe = `${start}|${end}|${cue.text}`;
          if (seenCueKeys.has(dedupe)) continue;
          seenCueKeys.add(dedupe);
          seq += 1;
          allCues.push({ ...cue, id: `${trackId}-c-${seq}`, start, end });
        }
      }

      if (this.disposed || allCues.length === 0) return;
      allCues.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));

      this.cueCacheByKey.set(cacheKey, allCues);
      this.callbacks.onTrackCuesLoaded(trackId, allCues);
      this.applyVisualSuppression();
    } catch {
      // Fail gracefully without affecting playback
    } finally {
      this.inflightTrackIds.delete(trackId);
    }
  }

  public getCurrentContentId(): string | null {
    return this.currentContentId;
  }

  private readonly onWindowMessage = (event: MessageEvent): void => {
    const win = this.video.ownerDocument?.defaultView;
    if (!win || event.source !== win || event.origin !== win.location.origin) return;
    if (!isRecord(event.data)) return;
    if (event.data['source'] !== MAIN_SOURCE) return;

    if (event.data['type'] === 'MAX_SESSION_RESET') {
      this.currentContentId = null;
      this.trackMetaById.clear();
      this.cueCacheByKey.clear();
      this.inflightTrackIds.clear();
      this.callbacks.onTracksDiscovered({
        contentId: '',
        summaries: [],
        tracks: [],
      });
      this.applyVisualSuppression();
      return;
    }

    if (event.data['type'] !== 'MAX_TRACKS_DISCOVERED') {
      return;
    }

    const payload = event.data['payload'];
    if (!isRecord(payload)) return;
    if (typeof payload['contentId'] !== 'string' || !Array.isArray(payload['tracks'])) return;

    const validTracks = payload['tracks'].filter(isValidDiscoveredMaxTrack);
    if (validTracks.length === 0) return;

    this.handleDiscoveredPayload({
      contentId: payload['contentId'],
      tracks: validTracks,
    });
  };

  private applyVisualSuppression(): void {
    const shouldHide = this.suppressNativeVisual && this.trackMetaById.size > 0;
    setNativeCaptionSuppressionStyle(
      this.video.ownerDocument,
      HIDE_STYLE_ID,
      MAX_HIDE_CSS,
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
    this.video.removeAttribute(MAX_NATIVE_ACTIVE_ATTR);
    this.trackMetaById.clear();
    this.cueCacheByKey.clear();
    this.inflightTrackIds.clear();
  }
}
