import type { SubtitleSource } from './subtitle';

export type PlayerDetectionStatus = 'idle' | 'detected' | 'no-video' | 'tracks-unavailable';

export interface NativeTrackSummary {
  id: string;
  language: string;
  label: string;
  kind: string;
  mode: 'disabled' | 'hidden' | 'showing';
}

export interface AvailableTrackSummary {
  id: string;
  language: string;
  label: string;
  source: SubtitleSource;
  cueCount: number;
  enabled: boolean;
  offset: number;
}

export interface PlayerStatusSnapshot {
  status: PlayerDetectionStatus;
  videoCount: number;
  activeVideoIndex: number;
  activePlayerId?: string | null;
  extensionEnabled?: boolean;
  isFullscreen: boolean;
  playbackRate: number;
  currentTimeMs: number;
  durationMs: number;
  paused: boolean;
  nativeTracks: NativeTrackSummary[];
  localTrackCount?: number;
  selectedPrimaryTrackId?: string | null;
  selectedSecondaryTrackId?: string | null;
  hostname: string;
}

export type CompatibilityStatus = 'compatible' | 'partially-compatible' | 'unsupported' | 'unknown';

export type CompatibilityReason =
  | 'no-video-detected'
  | 'no-adapter-matched'
  | 'no-text-tracks'
  | 'no-cues-loaded'
  | 'overlay-container-unavailable'
  | 'text-tracks-inaccessible'
  | 'inaccessible-frames'
  | 'custom-caption-renderer';

export type CoverageStatus = 'complete' | 'partial';

/**
 * Per-frame summary using an opaque local key (e.g. 'frame-0').
 * Never contains URLs, hostnames, or subtitle cue text.
 */
export interface FrameCompatibilitySummary {
  readonly frameKey: string;
  readonly isTopFrame: boolean;
  readonly accessible: boolean;
  readonly status: CompatibilityStatus;
  readonly videoCount: number;
  readonly compatibleVideoCount: number;
  readonly textTrackCount: number;
  readonly languages: string[];
  readonly cueCount: number;
  readonly adapterId: string | null;
  readonly playerName?: string | null;
  readonly reasons: CompatibilityReason[];
}

/**
 * Local-only compatibility report. Never contains cue text, URLs or hostnames
 * and is never transmitted off-device.
 */
export interface CompatibilityReport {
  readonly status: CompatibilityStatus;
  readonly videoDetected: boolean;
  readonly videoCount: number;
  readonly isTopFrame: boolean;
  readonly adapterId: string | null;
  readonly playerName?: string | null;
  readonly usedFallback: boolean;
  readonly textTrackCount: number;
  readonly subtitleTrackKinds: string[];
  readonly languages: string[];
  readonly cueCount: number;
  readonly overlayContainerAvailable: boolean;
  readonly localOverlayAvailable?: boolean;
  readonly localOverlayActive?: boolean;
  readonly fullscreen: boolean;
  readonly videoElementFullscreen?: boolean;
  readonly reasons: CompatibilityReason[];
  readonly coverage?: CoverageStatus;
  readonly evaluatedFrameCount?: number;
  readonly inaccessibleFrameCount?: number;
  readonly compatibleFrameCount?: number;
  readonly frames?: FrameCompatibilitySummary[];
}
