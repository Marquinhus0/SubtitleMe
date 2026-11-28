/**
 * EXPERIMENTAL (Sprint 26.3) — pure helpers for per-frame result handling.
 * Not imported by any product code.
 */

/** Classifies a chrome.scripting error message without treating it as a SubtitleMe failure. */
export function classifyInjectionError(message) {
  const m = String(message ?? '').toLowerCase();
  if (!m) return 'none';
  if (m.includes('extensions gallery') || m.includes('chrome://') || m.includes('chrome-extension://') || m.includes('view-source')) return 'restricted-url';
  if (m.includes('cannot access contents') || m.includes('must request permission') || m.includes('cannot access a chrome')) return 'permission';
  if (m.includes('no frame with id') || m.includes('frame with id') || m.includes('was removed') || m.includes('no tab with id')) return 'frame-gone';
  if (m.includes('unsupported') || m.includes('about:') || m.includes('invalid url')) return 'unsupported-url';
  return 'internal';
}

const RANK = { compatible: 3, 'partially-compatible': 2, unknown: 1, unsupported: 0 };

/**
 * Aggregates per-frame results ({ frameKey, ok, errorKind?, report? }) into a
 * tab-level summary. Reports contain no URLs/hostnames/cue text by design;
 * frames are identified by an opaque key (frameId in a real implementation).
 */
export function aggregateFrameReports(frames) {
  const reached = frames.filter((f) => f.ok && f.report);
  const failed = frames.filter((f) => !f.ok);
  const withVideo = reached.filter((f) => f.report.videoDetected);
  let best = null;
  for (const f of withVideo) {
    if (!best || RANK[f.report.status] > RANK[best.report.status]) best = f;
  }
  let status;
  if (best) status = best.report.status;
  else status = failed.length > 0 ? 'unknown' : reached.length > 0 ? 'unknown' : 'unknown';
  const failuresByKind = {};
  for (const f of failed) failuresByKind[f.errorKind ?? 'internal'] = (failuresByKind[f.errorKind ?? 'internal'] ?? 0) + 1;
  return {
    status,
    // Some frames unreachable while another is usable => partial coverage is explicit.
    partialCoverage: failed.length > 0 && reached.length > 0,
    framesTotal: frames.length,
    framesReached: reached.length,
    framesFailed: failed.length,
    failuresByKind,
    videoCount: withVideo.reduce((n, f) => n + f.report.videoCount, 0),
    bestFrameKey: best?.frameKey ?? null,
    perFrame: frames.map((f) => ({ frameKey: f.frameKey, ok: f.ok, errorKind: f.errorKind ?? null, status: f.report?.status ?? null })),
  };
}
