import type { SubtitleCue } from '@subtitleme/shared-types';
import { computeCueSyncPercent } from '../delivery/auto-sync';

export type BilingualPairQualityStatus = 'good' | 'suspect' | 'invalid';

export interface BilingualPairQualityReport {
  readonly status: BilingualPairQualityStatus;
  readonly syncPercent: number;
  readonly primaryCueCount: number;
  readonly secondaryCueCount: number;
  readonly primarySpanMs: number;
  readonly secondarySpanMs: number;
  readonly cueCountRatio: number;
  readonly spanRatio: number;
  readonly reasons: readonly string[];
}

/**
 * Conservative thresholds for flagging (NOT auto-rejecting) suspect bilingual pairs.
 * - Tracks with fewer than `SHORT_TRACK_CUE_THRESHOLD` cues (e.g. trailers, short clips, fixtures)
 *   are only flagged suspect when temporal overlap is literally 0%.
 * - Longer tracks are flagged suspect when `syncPercent < LOW_SYNC_PERCENT_THRESHOLD` (35%),
 *   or when both cue-count ratio and timeline-span ratio indicate severe truncation.
 */
export const SHORT_TRACK_CUE_THRESHOLD = 10;
export const LOW_SYNC_PERCENT_THRESHOLD = 35;
export const EXTREME_TRUNCATION_CUE_RATIO = 0.15;
export const EXTREME_TRUNCATION_SPAN_RATIO = 0.25;

function computeTimelineSpanMs(cues: readonly SubtitleCue[]): number {
  if (cues.length === 0) return 0;
  let minStart = Infinity;
  let maxEnd = 0;
  for (const cue of cues) {
    if (cue.start < minStart) minStart = cue.start;
    if (cue.end > maxEnd) maxEnd = cue.end;
  }
  return maxEnd > minStart ? maxEnd - minStart : 0;
}

/**
 * Evaluates post-parse bilingual pair quality conservatively using existing cue timelines
 * and `computeCueSyncPercent`. Designed to demote suspect pairs below healthy pairs in
 * ranking rather than silently discarding legitimate tracks with different pacing.
 */
export function evaluateBilingualPairQuality(
  primaryCues: readonly SubtitleCue[],
  secondaryCues: readonly SubtitleCue[],
  precomputedSyncPercent?: number,
): BilingualPairQualityReport {
  const primaryCueCount = primaryCues.length;
  const secondaryCueCount = secondaryCues.length;
  const primarySpanMs = computeTimelineSpanMs(primaryCues);
  const secondarySpanMs = computeTimelineSpanMs(secondaryCues);

  if (primaryCueCount === 0 || secondaryCueCount === 0) {
    return {
      status: 'invalid',
      syncPercent: 0,
      primaryCueCount,
      secondaryCueCount,
      primarySpanMs,
      secondarySpanMs,
      cueCountRatio: 0,
      spanRatio: 0,
      reasons: ['One or both subtitle tracks contain zero valid cues.'],
    };
  }

  const syncPercent =
    precomputedSyncPercent !== undefined
      ? precomputedSyncPercent
      : computeCueSyncPercent(primaryCues, secondaryCues);

  const maxCues = Math.max(primaryCueCount, secondaryCueCount);
  const minCues = Math.min(primaryCueCount, secondaryCueCount);
  const cueCountRatio = maxCues > 0 ? Number((minCues / maxCues).toFixed(4)) : 0;

  const maxSpan = Math.max(primarySpanMs, secondarySpanMs);
  const minSpan = Math.min(primarySpanMs, secondarySpanMs);
  const spanRatio = maxSpan > 0 ? Number((minSpan / maxSpan).toFixed(4)) : 1;

  const reasons: string[] = [];

  if (minCues < SHORT_TRACK_CUE_THRESHOLD) {
    if (syncPercent === 0) {
      reasons.push('Short tracks have zero temporal overlap (0%).');
    }
  } else {
    if (syncPercent < LOW_SYNC_PERCENT_THRESHOLD) {
      reasons.push(
        `Low temporal overlap (${syncPercent}% < ${LOW_SYNC_PERCENT_THRESHOLD}%) between tracks.`,
      );
    }
    if (
      cueCountRatio < EXTREME_TRUNCATION_CUE_RATIO &&
      spanRatio < EXTREME_TRUNCATION_SPAN_RATIO
    ) {
      reasons.push(
        `Possible truncated track (cue ratio ${cueCountRatio}, span ratio ${spanRatio}).`,
      );
    }
  }

  return {
    status: reasons.length > 0 ? 'suspect' : 'good',
    syncPercent,
    primaryCueCount,
    secondaryCueCount,
    primarySpanMs,
    secondarySpanMs,
    cueCountRatio,
    spanRatio,
    reasons,
  };
}
