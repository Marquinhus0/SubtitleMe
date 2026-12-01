import { createManagedResourceObserver } from './main-observer-lifecycle';
import {
  BoundedFifoSet,
  MAX_BRIDGE_CACHE_ENTRIES,
  createFetchSubtitleText,
  isSafeHttpsUrl,
  type FetchLike,
} from './ott-bridge-utils';

export const MAX_MPD_BYTES = 2 * 1024 * 1024; // 2 MB safety ceiling for DASH .mpd manifests (SEC-29.7-02)

export async function fetchBoundedMpdText(
  url: string,
  fetchImpl?: FetchLike,
  maxBytes = MAX_MPD_BYTES,
): Promise<string> {
  const fetcher = createFetchSubtitleText(maxBytes, fetchImpl);
  return fetcher(url);
}

/**
 * Read-only MAIN-world observer for Max / HBO Max native timed-text tracks (ADR-001).
 *
 * - Injected ONLY on `max.com` / `hbomax.com` after explicit user opt-in (`optional_host_permissions`).
 * - Strictly scoped to `/video/watch` pages and DASH `.mpd` manifest responses — leaves
 *   100% of catalog, homepage, auth, and UI requests completely untouched.
 * - Extracts only public subtitle track descriptors (language, label, HTTPS `.vtt`/`.ttml` URLs)
 *   and forwards them to the ISOLATED content script via `window.postMessage`.
 */

export interface MaxSubtitleSegment {
  readonly url: string;
  /** Timing offset in ms aligning this Period's VTT/TTML cues to the SSAI `<video>.currentTime`. */
  readonly offsetMs: number;
}

export interface MaxDiscoveredTrack {
  readonly id: string;
  readonly language: string;
  readonly label: string;
  readonly isForcedNarrative: boolean;
  readonly isSdh: boolean;
  readonly urls: readonly string[];
  readonly segments?: readonly MaxSubtitleSegment[];
  readonly format: 'vtt' | 'ttml';
}

export interface MaxManifestTracksPayload {
  readonly contentId: string;
  readonly tracks: MaxDiscoveredTrack[];
}

const MAIN_SOURCE = 'subtitleme-max-main';
const ISOLATED_SOURCE = 'subtitleme-max-isolated';
const SENTINEL = Symbol.for('subtitleme.max.mainObserver');
const MPD_URL_RE = /\.mpd(?:\?|$)|\/manifest/i;
const PERIOD_RE = /<Period\b([^>]*)>([\s\S]*?)<\/Period>/gi;
const ADAPTATION_SET_RE = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
const REPRESENTATION_RE = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
const ATTR_RE = /\b([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const BASE_URL_RE = /<BaseURL\b[^>]*>([\s\S]*?)<\/BaseURL>/gi;
const ROLE_VALUE_RE = /<Role\b[^>]*\bvalue\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;
const LABEL_RE = /<Label\b[^>]*>([\s\S]*?)<\/Label>/i;
const SEGMENT_TEMPLATE_RE = /<SegmentTemplate\b([^>]*)>([\s\S]*?)<\/SegmentTemplate>|<SegmentTemplate\b([^>]*)\/>/i;
const SEGMENT_TIMELINE_S_RE = /<S\b([^>]*)\/?>/gi;
const SEGMENT_URL_RE = /<SegmentURL\b[^>]*\bmedia\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;

function parseIsoDurationSec(raw: string | undefined): number {
  if (!raw) return 0;
  const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(
    raw.trim(),
  );
  if (!match) return 0;
  const h = Number(match[1] ?? 0);
  const m = Number(match[2] ?? 0);
  const s = Number(match[3] ?? 0);
  return h * 3600 + m * 60 + s;
}

function resolveFirstDirectBaseUrl(xmlChunk: string, stopTag: string, parentBase: string): string {
  const stopIdx = xmlChunk.indexOf(stopTag);
  const header = stopIdx >= 0 ? xmlChunk.slice(0, stopIdx) : xmlChunk;
  BASE_URL_RE.lastIndex = 0;
  const match = BASE_URL_RE.exec(header);
  if (match && match[1]) {
    const resolved = resolveHttpsUrl(match[1], parentBase);
    if (resolved) return resolved;
  }
  return parentBase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(raw)) !== null) {
    const key = match[1];
    const val = match[2] ?? match[3] ?? '';
    if (key) attrs[key.toLowerCase()] = val;
  }
  return attrs;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function resolveHttpsUrl(relativeOrAbs: string, baseUrl: string): string | null {
  try {
    const cleaned = decodeXmlEntities(relativeOrAbs.trim());
    if (!cleaned) return null;
    const resolved = new URL(cleaned, baseUrl);
    return resolved.protocol === 'https:' ? resolved.href : null;
  } catch {
    return null;
  }
}

function extractSegmentUrls(
  repBody: string,
  setBody: string,
  repId: string,
  baseUrl: string,
  periodDurationSec: number,
): string[] {
  const urls: string[] = [];

  // 1. Direct <BaseURL> inside <Representation>
  BASE_URL_RE.lastIndex = 0;
  let baseMatch: RegExpExecArray | null;
  while ((baseMatch = BASE_URL_RE.exec(repBody)) !== null) {
    const resolved = resolveHttpsUrl(baseMatch[1] ?? '', baseUrl);
    if (resolved) urls.push(resolved);
  }
  if (urls.length > 0) return urls;

  // 2. Explicit <SegmentURL media="..."/>
  SEGMENT_URL_RE.lastIndex = 0;
  let segUrlMatch: RegExpExecArray | null;
  while ((segUrlMatch = SEGMENT_URL_RE.exec(repBody)) !== null) {
    const resolved = resolveHttpsUrl(segUrlMatch[1] ?? '', baseUrl);
    if (resolved) urls.push(resolved);
  }
  if (urls.length > 0) return urls;

  // 3. <SegmentTemplate media="..."> with <SegmentTimeline> or duration/timescale
  const tplMatch = SEGMENT_TEMPLATE_RE.exec(repBody) ?? SEGMENT_TEMPLATE_RE.exec(setBody);
  if (tplMatch) {
    const tplAttrs = parseAttributes(tplMatch[1] ?? tplMatch[3] ?? '');
    const tplBody = tplMatch[2] ?? '';
    const mediaTpl = tplAttrs['media'];
    if (mediaTpl) {
      const startNumber = Number.parseInt(tplAttrs['startnumber'] ?? '1', 10) || 1;
      const expandTemplate = (num: number, time?: number): string | null => {
        let filled = mediaTpl.replace(/\$RepresentationID\$/g, repId);
        filled = filled.replace(/\$Number(?::%0(\d+)d)?\$/g, (_m, pad: string | undefined) =>
          pad ? String(num).padStart(Number(pad), '0') : String(num),
        );
        if (time !== undefined) {
          filled = filled.replace(/\$Time\$/g, String(time));
        }
        if (filled.includes('$')) return null;
        return resolveHttpsUrl(filled, baseUrl);
      };

      // Count segments from SegmentTimeline if present (cap at 40 segments for CDN politeness)
      SEGMENT_TIMELINE_S_RE.lastIndex = 0;
      let sMatch: RegExpExecArray | null;
      let segIndex = 0;
      let currentTime = 0;
      while ((sMatch = SEGMENT_TIMELINE_S_RE.exec(tplBody)) !== null && urls.length < 40) {
        const sAttrs = parseAttributes(sMatch[1] ?? '');
        if (sAttrs['t'] !== undefined) {
          currentTime = Number(sAttrs['t']) || 0;
        }
        const dur = Number(sAttrs['d']) || 0;
        const repeat = Number.parseInt(sAttrs['r'] ?? '0', 10);
        const count = Number.isFinite(repeat) && repeat >= 0 ? Math.min(repeat + 1, 40) : 1;
        for (let r = 0; r < count && urls.length < 40; r += 1) {
          const resolved = expandTemplate(startNumber + segIndex, currentTime);
          if (resolved) urls.push(resolved);
          segIndex += 1;
          currentTime += dur;
        }
      }

      // If duration + timescale present without SegmentTimeline, derive segment count
      if (urls.length === 0 && tplAttrs['duration'] && periodDurationSec > 0) {
        const segDur = Number(tplAttrs['duration']);
        const timescale = Number(tplAttrs['timescale'] ?? '1') || 1;
        if (Number.isFinite(segDur) && segDur > 0) {
          const segSec = segDur / timescale;
          const totalSegs = Math.min(Math.max(1, Math.ceil(periodDurationSec / segSec)), 40);
          for (let i = 0; i < totalSegs; i += 1) {
            const resolved = expandTemplate(startNumber + i, Math.round(i * segDur));
            if (resolved) urls.push(resolved);
          }
        }
      }

      // Fallback: resolve startNumber (single-file `1.vtt`)
      if (urls.length === 0) {
        const first = expandTemplate(startNumber, 0);
        if (first) urls.push(first);
      }
    }
  }

  return urls;
}

function extractTracksFromPeriod(
  periodBody: string,
  periodBase: string,
  periodDurationSec: number,
): MaxDiscoveredTrack[] {
  const discovered: MaxDiscoveredTrack[] = [];
  const seenKeys = new Set<string>();
  ADAPTATION_SET_RE.lastIndex = 0;
  let setMatch: RegExpExecArray | null;
  let idx = 0;

  while ((setMatch = ADAPTATION_SET_RE.exec(periodBody)) !== null) {
    const setAttrs = parseAttributes(setMatch[1] ?? '');
    const setBody = setMatch[2] ?? '';

    const contentType = (setAttrs['contenttype'] ?? '').toLowerCase();
    const mimeType = (setAttrs['mimetype'] ?? '').toLowerCase();
    const isTextTrack =
      contentType === 'text' ||
      mimeType.includes('vtt') ||
      mimeType.includes('ttml') ||
      mimeType.includes('text/') ||
      setBody.includes('mimeType="text/vtt"') ||
      setBody.includes("mimeType='text/vtt'");
    if (!isTextTrack) continue;

    const setBase = resolveFirstDirectBaseUrl(setBody, '<Representation', periodBase);
    const language = (setAttrs['lang'] ?? '').trim() || 'und';
    const roles: string[] = [];
    ROLE_VALUE_RE.lastIndex = 0;
    let roleMatch: RegExpExecArray | null;
    while ((roleMatch = ROLE_VALUE_RE.exec(setBody)) !== null) {
      if (roleMatch[1]) roles.push(roleMatch[1].toLowerCase());
    }

    const isForcedNarrative = roles.some((r) => r.includes('forced'));
    const isSdh = roles.some(
      (r) => r.includes('caption') || r.includes('sdh') || r.includes('description'),
    );

    const labelMatch = LABEL_RE.exec(setBody);
    const baseLabel =
      labelMatch && labelMatch[1]?.trim() ? decodeXmlEntities(labelMatch[1].trim()) : language;
    const label = isForcedNarrative
      ? `${baseLabel} (Forced)`
      : isSdh && !baseLabel.toLowerCase().includes('cc')
        ? `${baseLabel} [CC]`
        : baseLabel;

    REPRESENTATION_RE.lastIndex = 0;
    let repMatch: RegExpExecArray | null;
    let urls: string[] = [];
    let repId = setAttrs['id'] ?? `${language}-${idx}`;
    let repMime = mimeType;

    while ((repMatch = REPRESENTATION_RE.exec(setBody)) !== null) {
      const repAttrs = parseAttributes(repMatch[1] ?? '');
      const repBody = repMatch[2] ?? '';
      const candidateRepId = repAttrs['id'] ?? repId;
      const candidateMime = (repAttrs['mimetype'] ?? mimeType).toLowerCase();
      const candidateUrls = extractSegmentUrls(
        repBody,
        setBody,
        candidateRepId,
        setBase,
        periodDurationSec,
      );
      if (candidateUrls.length > 0) {
        urls = candidateUrls;
        repId = candidateRepId;
        repMime = candidateMime;
        break;
      }
    }

    if (urls.length === 0) continue;

    const dedupeKey = `${language.toLowerCase()}|${isForcedNarrative ? 'f' : 'n'}|${isSdh ? 'cc' : 'sub'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const firstUrl = urls[0] ?? '';
    const format: 'vtt' | 'ttml' =
      repMime.includes('ttml') ||
      repMime.includes('xml') ||
      /\.(ttml2?|dfxp|xml)(\?|$)/i.test(firstUrl)
        ? 'ttml'
        : 'vtt';

    idx += 1;
    discovered.push({
      id: repId,
      language,
      label,
      isForcedNarrative,
      isSdh,
      urls,
      format,
    });
  }

  discovered.sort((a, b) => {
    const rank = (t: MaxDiscoveredTrack): number =>
      (t.isForcedNarrative ? 4 : 0) + (t.isSdh ? 2 : 0);
    return rank(a) - rank(b);
  });

  return discovered;
}

/**
 * Pure DASH `.mpd` timed-text track extractor for Max / HBO Max (exported for unit testing).
 * Handles multi-Period MPDs by selecting the longest Period with text tracks (skipping
 * short pre-roll bumpers/ads on `latam-free`) and honoring per-Period `<BaseURL>` hierarchy.
 */
export function extractMaxTracksFromMpd(
  mpdXml: string,
  manifestUrl: string,
  contentIdOverride?: string,
): MaxManifestTracksPayload | null {
  if (!mpdXml || !mpdXml.includes('<AdaptationSet')) return null;

  const mpdRootBase = resolveFirstDirectBaseUrl(mpdXml, '<Period', manifestUrl);
  const mpdTagMatch = /<MPD\b([^>]*)>/i.exec(mpdXml);
  const mpdTotalSec = mpdTagMatch
    ? parseIsoDurationSec(parseAttributes(mpdTagMatch[1] ?? '')['mediapresentationduration'])
    : 0;

  interface RawPeriod {
    startSec: number | null;
    durationSec: number;
    body: string;
    baseUrl: string;
  }

  const rawPeriods: RawPeriod[] = [];
  PERIOD_RE.lastIndex = 0;
  let periodMatch: RegExpExecArray | null;

  while ((periodMatch = PERIOD_RE.exec(mpdXml)) !== null) {
    const pAttrs = parseAttributes(periodMatch[1] ?? '');
    const pBody = periodMatch[2] ?? '';
    const pBase = resolveFirstDirectBaseUrl(pBody, '<AdaptationSet', mpdRootBase);
    rawPeriods.push({
      startSec: pAttrs['start'] !== undefined ? parseIsoDurationSec(pAttrs['start']) : null,
      durationSec: parseIsoDurationSec(pAttrs['duration']),
      body: pBody,
      baseUrl: pBase,
    });
  }

  interface PeriodCandidate {
    startSec: number;
    durationSec: number;
    isFreeBumper: boolean;
    tracks: MaxDiscoveredTrack[];
    baseUrl: string;
  }

  const candidates: PeriodCandidate[] = [];
  let runningStartSec = 0;

  for (let i = 0; i < rawPeriods.length; i += 1) {
    const p = rawPeriods[i];
    if (!p) continue;
    const startSec = p.startSec !== null ? p.startSec : runningStartSec;
    let durationSec = p.durationSec;
    if (durationSec <= 0) {
      const next = rawPeriods[i + 1];
      if (next && next.startSec !== null && next.startSec > startSec) {
        durationSec = next.startSec - startSec;
      } else if (mpdTotalSec > startSec) {
        durationSec = mpdTotalSec - startSec;
      }
    }
    runningStartSec = startSec + Math.max(0, durationSec);

    const tracks = extractTracksFromPeriod(p.body, p.baseUrl, durationSec);
    if (tracks.length > 0) {
      const sampleUrl = tracks[0]?.urls[0] ?? p.baseUrl;
      candidates.push({
        startSec,
        durationSec,
        isFreeBumper: /-free\./i.test(sampleUrl),
        tracks,
        baseUrl: p.baseUrl,
      });
    }
  }

  // Fallback if MPD has no <Period> wrapper
  if (candidates.length === 0) {
    const fallbackBase = resolveFirstDirectBaseUrl(mpdXml, '<AdaptationSet', manifestUrl);
    const tracks = extractTracksFromPeriod(mpdXml, fallbackBase, 0);
    if (tracks.length > 0) {
      candidates.push({
        startSec: 0,
        durationSec: 0,
        isFreeBumper: false,
        tracks,
        baseUrl: fallbackBase,
      });
    }
  }

  if (candidates.length === 0) return null;

  // Filter out short `-free.` pre-roll bumpers when real feature Periods exist
  const featurePeriods = candidates.some((c) => !c.isFreeBumper)
    ? candidates.filter((c) => !c.isFreeBumper)
    : candidates;

  // Merge all feature Periods in chronological order per (language, forced, sdh) and compute
  // each Period's SSAI ad offset: `offsetMs = (period.startSec - cumulativeFeatureSec) * 1000`.
  const mergedByKey = new Map<
    string,
    {
      id: string;
      language: string;
      label: string;
      isForcedNarrative: boolean;
      isSdh: boolean;
      format: 'vtt' | 'ttml';
      urls: string[];
      segments: MaxSubtitleSegment[];
      urlSet: Set<string>;
    }
  >();

  let cumulativeFeatureSec = 0;

  for (const period of featurePeriods) {
    const rawOffsetSec = period.startSec - cumulativeFeatureSec;
    // Ignore tiny sub-50ms rounding drift; shift only genuine pre-roll / mid-roll ad offsets
    const offsetMs = rawOffsetSec > 0.05 ? Math.round(rawOffsetSec * 1000) : 0;

    for (const track of period.tracks) {
      const key = `${track.language.toLowerCase()}|${track.isForcedNarrative ? 'f' : 'n'}|${track.isSdh ? 'cc' : 'sub'}`;
      let entry = mergedByKey.get(key);
      if (!entry) {
        entry = {
          id: track.id,
          language: track.language,
          label: track.label,
          isForcedNarrative: track.isForcedNarrative,
          isSdh: track.isSdh,
          format: track.format,
          urls: [],
          segments: [],
          urlSet: new Set<string>(),
        };
        mergedByKey.set(key, entry);
      }
      for (const u of track.urls) {
        if (!entry.urlSet.has(u) && entry.urls.length < 40) {
          entry.urlSet.add(u);
          entry.urls.push(u);
          entry.segments.push({ url: u, offsetMs });
        }
      }
    }

    if (period.durationSec > 0) {
      cumulativeFeatureSec += period.durationSec;
    }
  }

  const mergedTracks: MaxDiscoveredTrack[] = Array.from(mergedByKey.values()).map((e) => ({
    id: e.id,
    language: e.language,
    label: e.label,
    isForcedNarrative: e.isForcedNarrative,
    isSdh: e.isSdh,
    urls: e.urls,
    segments: e.segments,
    format: e.format,
  }));

  mergedTracks.sort((a, b) => {
    const rank = (t: MaxDiscoveredTrack): number =>
      (t.isForcedNarrative ? 4 : 0) + (t.isSdh ? 2 : 0);
    return rank(a) - rank(b);
  });

  if (mergedTracks.length === 0) return null;

  let contentId = contentIdOverride ?? 'max-video';
  if (!contentIdOverride) {
    const gcsMatch = /\/gcs\/([a-f0-9-]+)/i.exec(mergedTracks[0]?.urls[0] ?? manifestUrl);
    if (gcsMatch && gcsMatch[1]) {
      contentId = gcsMatch[1];
    }
  }

  return { contentId, tracks: mergedTracks };
}

interface MaxMainObserverState {
  lastPayload: MaxManifestTracksPayload | null;
  mpdHits: number;
}

interface MaxMainObserverWindow extends Window {
  [SENTINEL]?: MaxMainObserverState;
}

function isMaxWatchPage(win: Window): boolean {
  try {
    return (win.location?.pathname ?? '').startsWith('/video/watch');
  } catch {
    return false;
  }
}

function bootstrapMaxMainObserver(): void {
  if (typeof window === 'undefined') return;
  const host = window.location?.hostname ?? '';
  const isMaxHost =
    host === 'max.com' ||
    host.endsWith('.max.com') ||
    host === 'hbomax.com' ||
    host.endsWith('.hbomax.com');
  if (!isMaxHost) return;

  const win = window as MaxMainObserverWindow;
  if (win[SENTINEL]) return;

  const state: MaxMainObserverState = {
    lastPayload: null,
    mpdHits: 0,
  };
  win[SENTINEL] = state;

  const publish = (payload: MaxManifestTracksPayload): void => {
    state.lastPayload = payload;
    try {
      window.postMessage(
        {
          source: MAIN_SOURCE,
          type: 'MAX_TRACKS_DISCOVERED',
          payload,
        },
        window.location.origin,
      );
    } catch {
      // Never break page execution
    }
  };

  const inspectMpd = (text: string, url: string): void => {
    if (!isMaxWatchPage(win)) return;
    if (!text.includes('<AdaptationSet')) return;
    const extracted = extractMaxTracksFromMpd(text, url);
    if (extracted) {
      state.mpdHits += 1;
      publish(extracted);
    }
  };

  const seenMpdUrls = new BoundedFifoSet<string>(MAX_BRIDGE_CACHE_ENTRIES);
  let lastPath = win.location?.pathname ?? '';

  const checkRouteChange = (): void => {
    const currentPath = win.location?.pathname ?? '';
    if (currentPath !== lastPath) {
      lastPath = currentPath;
      state.lastPayload = null;
      seenMpdUrls.clear();
      try {
        window.postMessage(
          { source: MAIN_SOURCE, type: 'MAX_SESSION_RESET' },
          window.location.origin,
        );
      } catch {
        // Ignore
      }
    }
  };

  const handleMpdResourceUrl = (url: string): void => {
    checkRouteChange();
    if (!isMaxWatchPage(win)) return;
    if (!isSafeHttpsUrl(url) || !MPD_URL_RE.test(url)) return;
    if (seenMpdUrls.has(url)) return;
    seenMpdUrls.add(url);

    const capturedPath = win.location?.pathname ?? '';
    void fetchBoundedMpdText(url)
      .then((txt) => {
        if (txt && (win.location?.pathname ?? '') === capturedPath) {
          inspectMpd(txt, url);
        }
      })
      .catch(() => {
        // Fail gracefully without blocking playback
      });
  };

  const onWindowMessage = (event: MessageEvent): void => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (!isRecord(event.data)) return;
    if (
      event.data['source'] === ISOLATED_SOURCE &&
      event.data['type'] === 'MAX_REQUEST_CACHED_TRACKS' &&
      isMaxWatchPage(win) &&
      state.lastPayload
    ) {
      publish(state.lastPayload);
    }
  };

  const managed = createManagedResourceObserver({
    win,
    onResourceUrl: handleMpdResourceUrl,
    onMessage: onWindowMessage,
    onInterval: checkRouteChange,
    intervalMs: 500,
    seedExisting: () => isMaxWatchPage(win),
  });
  managed.activate();
}

bootstrapMaxMainObserver();
