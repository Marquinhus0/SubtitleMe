import type { AdapterMatchContext, PlayerAdapter } from './player-adapter';
import type { PlatformRegistry } from './platform-registry';
import type {
  CompatibilityReason,
  CompatibilityReport,
  CompatibilityStatus,
  CoverageStatus,
  FrameCompatibilitySummary,
} from '@subtitleme/shared-types';
import { isDocumentTopFrame } from './dom-realm';
import { isValidOverlayContainer } from './overlay-manager';

export type {
  CompatibilityReason,
  CompatibilityReport,
  CompatibilityStatus,
  CoverageStatus,
  FrameCompatibilitySummary,
};

export interface DiagnosticsInput {
  video: HTMLVideoElement | null;
  videoCount: number;
  registry: PlatformRegistry;
  context?: AdapterMatchContext;
  /** Adapter already bound to the video (preferred over re-selecting). */
  adapter?: PlayerAdapter | null;
  /** True when at least one local (.srt/.vtt) track is active on this video's overlay. */
  hasActiveLocalSubtitle?: boolean;
}

export interface SessionDiagnosticSource {
  readonly video: HTMLVideoElement;
  readonly adapter: PlayerAdapter;
  readonly hasActiveLocalSubtitle?: boolean;
}

export interface AggregatedDiagnosticsInput {
  readonly sessions: readonly SessionDiagnosticSource[];
  readonly primarySession?: SessionDiagnosticSource | null;
  readonly accessibleDocuments: readonly Document[];
  readonly inaccessibleIframeCount: number;
  readonly registry: PlatformRegistry;
}

const STATUS_RANK: Record<CompatibilityStatus, number> = {
  compatible: 3,
  'partially-compatible': 2,
  unknown: 1,
  unsupported: 0,
};

export function collectCompatibilityDiagnostics(input: DiagnosticsInput): CompatibilityReport {
  const { video, registry } = input;
  const isTopFrame =
    input.context?.isTopFrame ??
    (video ? isDocumentTopFrame(video.ownerDocument) : typeof window !== 'undefined' && window.top === window);
  const base = {
    videoCount: input.videoCount,
    isTopFrame,
    adapterId: null as string | null,
    playerName: null as string | null,
    usedFallback: false,
    textTrackCount: 0,
    subtitleTrackKinds: [] as string[],
    languages: [] as string[],
    cueCount: 0,
    overlayContainerAvailable: false,
    localOverlayAvailable: false,
    localOverlayActive: false,
    fullscreen: false,
    videoElementFullscreen: false,
  };

  if (!video) {
    return {
      ...base,
      status: 'unknown',
      videoDetected: false,
      reasons: ['no-video-detected'],
    };
  }

  const selection = input.adapter
    ? { adapter: input.adapter, isFallback: registry.getFallback()?.id === input.adapter.id }
    : registry.select(video, input.context);

  const fullscreenEl = video.ownerDocument?.fullscreenElement ?? null;
  const fullscreen = Boolean(fullscreenEl);
  const videoElementFullscreen = fullscreenEl === video;
  if (!selection) {
    return {
      ...base,
      fullscreen,
      status: 'unsupported',
      videoDetected: true,
      reasons: ['no-adapter-matched'],
    };
  }

  const { adapter } = selection;
  const reasons: CompatibilityReason[] = [];

  let overlayOk: boolean;
  try {
    overlayOk = isValidOverlayContainer(adapter.getOverlayContainer(video), video);
  } catch {
    overlayOk = false;
  }

  let textTrackCount = 0;
  let cueCount = 0;
  const kinds = new Set<string>();
  const languages = new Set<string>();
  let accessible = true;
  try {
    const list = video.textTracks;
    textTrackCount = list ? list.length : 0;
    const summaries = adapter.getNativeTracks(video);
    for (const s of summaries) {
      kinds.add(s.kind);
      languages.add(s.language);
    }
    for (let i = 0; list && i < list.length; i += 1) {
      const t = list[i];
      if (t && (t.kind === 'subtitles' || t.kind === 'captions')) cueCount += t.cues?.length ?? 0;
    }
  } catch {
    accessible = false;
  }

  let status: CompatibilityStatus;
  if (!overlayOk) {
    reasons.push('overlay-container-unavailable');
    status = 'unsupported';
  } else if (!accessible) {
    reasons.push('text-tracks-inaccessible');
    status = 'unknown';
  } else if (kinds.size === 0) {
    // Overlay + local SRT/VTT import still work; native tracks are simply absent.
    reasons.push('no-text-tracks');
    status = 'partially-compatible';
  } else if (cueCount === 0) {
    reasons.push('no-cues-loaded');
    status = 'partially-compatible';
  } else {
    status = 'compatible';
  }

  try {
    const adapterReasons = adapter.getLimitationReasons?.(video) ?? [];
    for (const reason of adapterReasons) {
      if (!reasons.includes(reason)) reasons.push(reason);
    }
  } catch {
    // Never break diagnostics if a custom limitation probe throws.
  }

  return {
    ...base,
    status,
    videoDetected: true,
    adapterId: adapter.id,
    playerName: adapter.playerName ?? adapter.id,
    usedFallback: selection.isFallback,
    textTrackCount,
    subtitleTrackKinds: [...kinds].sort(),
    languages: [...languages].sort(),
    cueCount,
    overlayContainerAvailable: overlayOk,
    localOverlayAvailable: overlayOk,
    localOverlayActive: overlayOk && Boolean(input.hasActiveLocalSubtitle),
    fullscreen,
    videoElementFullscreen,
    reasons,
  };
}

/**
 * Aggregates local-only diagnostics across the main document and all accessible
 * same-origin iframes, while surfacing inaccessible frames as partial coverage.
 * Never declares full `compatible` status when inaccessible frames exist.
 */
export function collectAggregatedCompatibilityDiagnostics(
  input: AggregatedDiagnosticsInput,
): CompatibilityReport {
  const { sessions, registry, inaccessibleIframeCount } = input;
  const docs =
    input.accessibleDocuments.length > 0
      ? input.accessibleDocuments
      : typeof document !== 'undefined'
        ? [document]
        : [];

  const sessionsByDoc = new Map<Document, SessionDiagnosticSource[]>();
  for (const session of sessions) {
    const ownerDoc = session.video.ownerDocument;
    if (!ownerDoc) continue;
    const bucket = sessionsByDoc.get(ownerDoc) ?? [];
    bucket.push(session);
    sessionsByDoc.set(ownerDoc, bucket);
  }

  const allDocs: Document[] = [...docs];
  for (const doc of sessionsByDoc.keys()) {
    if (!allDocs.includes(doc)) allDocs.push(doc);
  }

  const frameSummaries: FrameCompatibilitySummary[] = [];
  const allReports: CompatibilityReport[] = [];
  let frameSeq = 0;

  for (const doc of allDocs) {
    const frameKey = `frame-${frameSeq++}`;
    const isTop = isDocumentTopFrame(doc);
    const docSessions = sessionsByDoc.get(doc) ?? [];

    if (docSessions.length === 0) {
      frameSummaries.push({
        frameKey,
        isTopFrame: isTop,
        accessible: true,
        status: 'unknown',
        videoCount: 0,
        compatibleVideoCount: 0,
        textTrackCount: 0,
        languages: [],
        cueCount: 0,
        adapterId: null,
        playerName: null,
        reasons: ['no-video-detected'],
      });
      continue;
    }

    const docReports = docSessions.map((s) =>
      collectCompatibilityDiagnostics({
        video: s.video,
        videoCount: docSessions.length,
        registry,
        adapter: s.adapter,
        hasActiveLocalSubtitle: s.hasActiveLocalSubtitle ?? false,
        context: { isTopFrame: isTop },
      }),
    );
    allReports.push(...docReports);

    const bestReport = docReports.reduce((best, curr) =>
      STATUS_RANK[curr.status] > STATUS_RANK[best.status] ? curr : best,
    );
    const languages = new Set<string>();
    const reasons = new Set<CompatibilityReason>();
    let textTrackCount = 0;
    let cueCount = 0;
    let compatibleVideoCount = 0;

    for (const r of docReports) {
      textTrackCount += r.textTrackCount;
      cueCount += r.cueCount;
      if (r.status === 'compatible') compatibleVideoCount += 1;
      for (const lang of r.languages) languages.add(lang);
      for (const reason of r.reasons) reasons.add(reason);
    }

    frameSummaries.push({
      frameKey,
      isTopFrame: isTop,
      accessible: true,
      status: bestReport.status,
      videoCount: docSessions.length,
      compatibleVideoCount,
      textTrackCount,
      languages: [...languages].sort(),
      cueCount,
      adapterId: bestReport.adapterId,
      playerName: bestReport.playerName ?? null,
      reasons: [...reasons],
    });
  }

  // Opaque entries for inaccessible (cross-origin / sandboxed) iframes
  for (let i = 0; i < inaccessibleIframeCount; i += 1) {
    frameSummaries.push({
      frameKey: `frame-${frameSeq++}`,
      isTopFrame: false,
      accessible: false,
      status: 'unknown',
      videoCount: 0,
      compatibleVideoCount: 0,
      textTrackCount: 0,
      languages: [],
      cueCount: 0,
      adapterId: null,
      playerName: null,
      reasons: ['inaccessible-frames'],
    });
  }

  const coverage: CoverageStatus = inaccessibleIframeCount > 0 ? 'partial' : 'complete';
  const evaluatedFrameCount = allDocs.length;
  const compatibleFrameCount = frameSummaries.filter(
    (f) => f.accessible && f.status === 'compatible',
  ).length;

  const targetSession = input.primarySession ?? sessions[0] ?? null;
  const primaryReport = targetSession
    ? collectCompatibilityDiagnostics({
        video: targetSession.video,
        videoCount: sessions.length,
        registry,
        adapter: targetSession.adapter,
        hasActiveLocalSubtitle: targetSession.hasActiveLocalSubtitle ?? false,
        context: { isTopFrame: isDocumentTopFrame(targetSession.video.ownerDocument) },
      })
    : collectCompatibilityDiagnostics({
        video: null,
        videoCount: 0,
        registry,
        context: { isTopFrame: true },
      });

  const bestOverallReport =
    allReports.length > 0
      ? allReports.reduce((best, curr) =>
          STATUS_RANK[curr.status] > STATUS_RANK[best.status] ? curr : best,
        )
      : primaryReport;

  const aggregatedLanguages = new Set<string>();
  const aggregatedKinds = new Set<string>();
  const aggregatedReasons = new Set<CompatibilityReason>();
  let totalTracks = 0;
  let totalCues = 0;
  let anyFullscreen = false;
  let anyVideoElementFullscreen = false;
  let anyLocalOverlayAvailable = false;
  let anyLocalOverlayActive = false;

  if (allReports.length > 0) {
    for (const r of allReports) {
      totalTracks += r.textTrackCount;
      totalCues += r.cueCount;
      if (r.fullscreen) anyFullscreen = true;
      if (r.videoElementFullscreen) anyVideoElementFullscreen = true;
      if (r.localOverlayAvailable) anyLocalOverlayAvailable = true;
      if (r.localOverlayActive) anyLocalOverlayActive = true;
      for (const l of r.languages) aggregatedLanguages.add(l);
      for (const k of r.subtitleTrackKinds) aggregatedKinds.add(k);
    }
    for (const reason of bestOverallReport.reasons) {
      aggregatedReasons.add(reason);
    }
  } else {
    for (const reason of primaryReport.reasons) {
      aggregatedReasons.add(reason);
    }
  }

  let status: CompatibilityStatus = bestOverallReport.status;
  if (inaccessibleIframeCount > 0) {
    aggregatedReasons.add('inaccessible-frames');
    // Never declare full compatibility when one or more frames could not be accessed.
    if (status === 'compatible') {
      status = 'partially-compatible';
    }
  }

  return {
    status,
    videoDetected: sessions.length > 0,
    videoCount: sessions.length,
    isTopFrame: primaryReport.isTopFrame,
    adapterId: bestOverallReport.adapterId,
    playerName: bestOverallReport.playerName ?? null,
    usedFallback: bestOverallReport.usedFallback,
    textTrackCount: totalTracks,
    subtitleTrackKinds: [...aggregatedKinds].sort(),
    languages: [...aggregatedLanguages].sort(),
    cueCount: totalCues,
    overlayContainerAvailable: bestOverallReport.overlayContainerAvailable,
    localOverlayAvailable: anyLocalOverlayAvailable,
    localOverlayActive: anyLocalOverlayActive,
    fullscreen: anyFullscreen,
    videoElementFullscreen: anyVideoElementFullscreen,
    reasons: [...aggregatedReasons],
    coverage,
    evaluatedFrameCount,
    inaccessibleFrameCount: inaccessibleIframeCount,
    compatibleFrameCount,
    frames: frameSummaries,
  };
}
