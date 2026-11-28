import type {
  CompatibilityReason,
  NativeTrackSummary,
  SubtitleTrack,
} from '@subtitleme/shared-types';

/** Local, privacy-safe context available when matching an adapter (no URL/hostname). */
export interface AdapterMatchContext {
  readonly isTopFrame: boolean;
}

/**
 * Adapter boundary isolating site-specific or player-specific video/track access
 * from the shared SubtitleMe engine.
 */
export interface PlayerAdapter {
  readonly id: string;
  /** Human-readable player identification for local diagnostics (never a URL/hostname). */
  readonly playerName?: string;
  /** Higher values are consulted first by the PlatformRegistry. Defaults to 0. */
  readonly priority?: number;
  matches(video: HTMLVideoElement, context?: AdapterMatchContext): boolean;
  getOverlayContainer(video: HTMLVideoElement): HTMLElement;
  getNativeTracks(video: HTMLVideoElement): NativeTrackSummary[];
  extractSubtitleTrack(
    textTrack: TextTrack,
    index: number,
    playerId: string,
  ): SubtitleTrack;
  /** Optional player-specific limitation hints observed solely from public DOM state. */
  getLimitationReasons?(video: HTMLVideoElement): CompatibilityReason[];
}

export {
  NativeTextTrackAdapter,
  NativeTextTrackAdapter as Html5VideoAdapter,
  convertNativeTrackToSubtitleTrack,
} from './native-text-track-adapter';
