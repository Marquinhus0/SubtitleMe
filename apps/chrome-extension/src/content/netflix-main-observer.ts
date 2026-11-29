import { createManagedResourceObserver } from './main-observer-lifecycle';

/**
 * Read-only MAIN-world observer for Netflix native timed-text tracks (ADR-001).
 *
 * - Injected ONLY on `netflix.com` after explicit user opt-in (`optional_host_permissions`).
 * - Uses Netflix's in-page player session (`getTimedTextTrackList`) to list available
 *   languages and the standard browser `PerformanceObserver` (`resource` entries) to
 *   observe `nflxvideo.net/?o=...` TTML/WebVTT subtitle URLs on demand for the two
 *   selected languages.
 * - Zero DRM interaction, zero credential/cookie access, zero external uploads.
 */

export interface NetflixDiscoveredTrack {
  readonly id: string;
  readonly language: string;
  readonly label: string;
  readonly isForcedNarrative: boolean;
  readonly isSdh: boolean;
  readonly url: string;
  readonly format: 'ttml' | 'vtt';
}

export interface NetflixManifestTracksPayload {
  readonly movieId: string;
  readonly tracks: NetflixDiscoveredTrack[];
}

interface NetflixPlayerTrackItem {
  trackId?: string;
  bcp47?: string;
  displayName?: string;
  trackType?: string;
  rawTrackType?: string;
  isNoneTrack?: boolean;
  isForcedNarrative?: boolean;
  isImageBased?: boolean;
}

interface NetflixVideoPlayerInstance {
  getMovieId?(): string | number;
  getTimedTextTrackList?(): NetflixPlayerTrackItem[];
  getTimedTextTrack?(): NetflixPlayerTrackItem | null;
  setTimedTextTrack?(track: NetflixPlayerTrackItem): void;
}

interface NetflixVideoPlayerApi {
  getAllPlayerSessionIds?(): string[];
  getVideoPlayerBySessionId?(sessionId: string): NetflixVideoPlayerInstance | null;
}

interface NetflixGlobal {
  appContext?: {
    state?: {
      playerApp?: {
        getAPI?(): { videoPlayer?: NetflixVideoPlayerApi };
      };
    };
  };
}

const MAIN_SOURCE = 'subtitleme-netflix-main';
const ISOLATED_SOURCE = 'subtitleme-netflix-isolated';
const SENTINEL = Symbol.for('subtitleme.netflix.mainObserver');

const OFF_LABEL_RE = /^(off|desligad[ao]s?|nenhum[a]?|none|aus|desactivad[ao]s?|désactivé[es]?)$/i;
const PREFERRED_TEXT_PROFILES = [
  'dfxp-ls-sdh',
  'simplesdh',
  'nflx-cmisc',
  'webvtt-lssdh-ios8',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.startsWith('https://')) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSubtitleResourceUrl(url: string): boolean {
  return (
    url.startsWith('https://') &&
    url.includes('nflxvideo.net/?o=') &&
    !url.includes('/range/')
  );
}

function extractUrlFromDownloadable(downloadable: unknown): string | null {
  if (!isRecord(downloadable)) return null;
  if (downloadable['isImageBased'] === true) return null;

  const downloadUrls = downloadable['downloadUrls'];
  if (isRecord(downloadUrls)) {
    for (const candidate of Object.values(downloadUrls)) {
      if (isSafeHttpsUrl(candidate)) return candidate;
    }
  }

  const urls = downloadable['urls'];
  if (Array.isArray(urls)) {
    for (const entry of urls) {
      if (isSafeHttpsUrl(entry)) return entry;
      if (isRecord(entry) && isSafeHttpsUrl(entry['url'])) {
        return entry['url'];
      }
    }
  }

  return null;
}

function pickBestTextDownloadable(
  ttDownloadables: Record<string, unknown>,
): { url: string; format: 'ttml' | 'vtt' } | null {
  for (const profile of PREFERRED_TEXT_PROFILES) {
    if (profile in ttDownloadables) {
      const url = extractUrlFromDownloadable(ttDownloadables[profile]);
      if (url) {
        return { url, format: profile.includes('webvtt') ? 'vtt' : 'ttml' };
      }
    }
  }
  for (const [profile, downloadable] of Object.entries(ttDownloadables)) {
    const lower = profile.toLowerCase();
    if (lower.includes('isc') && !lower.includes('cmisc')) continue;
    const url = extractUrlFromDownloadable(downloadable);
    if (url) {
      return { url, format: lower.includes('vtt') ? 'vtt' : 'ttml' };
    }
  }
  return null;
}

interface FoundTrackContainer {
  movieId: string;
  rawTracks: unknown[];
}

function findTimedTextContainer(
  node: unknown,
  inheritedMovieId: string | null = null,
  depth = 0,
  visited = new Set<unknown>(),
): FoundTrackContainer | null {
  if (depth > 8 || node === null || typeof node !== 'object') return null;
  if (visited.has(node)) return null;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findTimedTextContainer(item, inheritedMovieId, depth + 1, visited);
      if (found) return found;
    }
    return null;
  }

  const rec = node as Record<string, unknown>;
  const rawId = rec['movieId'] ?? rec['videoId'];
  const currentMovieId =
    typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId) : inheritedMovieId;

  const rawTracks = rec['timedtexttracks'];
  if (Array.isArray(rawTracks) && rawTracks.length > 0) {
    return { movieId: currentMovieId ?? 'unknown', rawTracks };
  }

  for (const [key, value] of Object.entries(rec)) {
    if (value === null || typeof value !== 'object') continue;
    const keyHint = /^\d{5,}$/.test(key) ? key : currentMovieId;
    const found = findTimedTextContainer(value, keyHint, depth + 1, visited);
    if (found) return found;
  }

  return null;
}

/**
 * Pure extractor for Netflix manifest `timedtexttracks` payloads (exported for unit tests).
 */
export function extractNetflixTracksFromManifest(
  parsed: unknown,
): NetflixManifestTracksPayload | null {
  const container = findTimedTextContainer(parsed);
  if (!container) return null;

  const { movieId, rawTracks } = container;
  const discovered: NetflixDiscoveredTrack[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < rawTracks.length; i += 1) {
    const item = rawTracks[i];
    if (!isRecord(item)) continue;
    if (item['isNoneTrack'] === true) continue;

    const ttDownloadables = isRecord(item['ttDownloadables'])
      ? item['ttDownloadables']
      : isRecord(item['downloadables'])
        ? item['downloadables']
        : null;
    if (!ttDownloadables) continue;

    const picked = pickBestTextDownloadable(ttDownloadables);
    if (!picked) continue;

    const language =
      typeof item['language'] === 'string' && item['language'].trim().length > 0
        ? item['language'].trim()
        : 'und';
    const isForcedNarrative = item['isForcedNarrative'] === true;
    const rawTrackType = typeof item['trackType'] === 'string' ? item['trackType'] : '';
    const isSdh =
      rawTrackType.toUpperCase() === 'CLOSEDCAPTIONS' ||
      item['rawTrackType'] === 'closedcaptions';

    const baseLabel =
      typeof item['languageDescription'] === 'string' && item['languageDescription'].trim().length > 0
        ? item['languageDescription'].trim()
        : language;
    const label = isForcedNarrative
      ? `${baseLabel} (Forced)`
      : isSdh && !baseLabel.toLowerCase().includes('cc')
        ? `${baseLabel} [CC]`
        : baseLabel;

    const dedupeKey = `${language.toLowerCase()}|${isForcedNarrative ? 'f' : 'n'}|${isSdh ? 'cc' : 'sub'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawId =
      typeof item['new_track_id'] === 'string' && item['new_track_id'].trim().length > 0
        ? item['new_track_id'].trim()
        : typeof item['id'] === 'string' && item['id'].trim().length > 0
          ? item['id'].trim()
          : `${language}-${i}`;

    discovered.push({
      id: rawId,
      language,
      label,
      isForcedNarrative,
      isSdh,
      url: picked.url,
      format: picked.format,
    });
  }

  if (discovered.length === 0) return null;

  discovered.sort((a, b) => {
    const rank = (t: NetflixDiscoveredTrack): number =>
      (t.isForcedNarrative ? 4 : 0) + (t.isSdh ? 2 : 0);
    return rank(a) - rank(b);
  });

  return { movieId, tracks: discovered };
}

/**
 * Pure converter for Netflix in-page `player.getTimedTextTrackList()` items.
 */
export function convertPlayerTrackList(
  movieId: string,
  items: readonly NetflixPlayerTrackItem[],
): NetflixManifestTracksPayload | null {
  const discovered: NetflixDiscoveredTrack[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) continue;
    if (item.isNoneTrack === true || item.isImageBased === true) continue;

    const displayName = (item.displayName ?? '').trim();
    if (!displayName || OFF_LABEL_RE.test(displayName)) continue;

    const trackId = (item.trackId ?? '').trim();
    if (!trackId || trackId.toLowerCase().includes(':none')) continue;

    const language = (item.bcp47 ?? '').trim() || 'und';
    const isForcedNarrative = item.isForcedNarrative === true;
    const isSdh =
      item.rawTrackType === 'closedcaptions' ||
      (item.trackType ?? '').toUpperCase() === 'CLOSEDCAPTIONS' ||
      displayName.includes('[CC]');

    const dedupeKey = `${language.toLowerCase()}|${isForcedNarrative ? 'f' : 'n'}|${isSdh ? 'cc' : 'sub'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    discovered.push({
      id: trackId,
      language,
      label: displayName,
      isForcedNarrative,
      isSdh,
      url: '',
      format: 'ttml',
    });
  }

  if (discovered.length === 0) return null;

  discovered.sort((a, b) => {
    const rank = (t: NetflixDiscoveredTrack): number =>
      (t.isForcedNarrative ? 4 : 0) + (t.isSdh ? 2 : 0);
    return rank(a) - rank(b);
  });

  return { movieId, tracks: discovered };
}

interface MainObserverState {
  lastPayload: NetflixManifestTracksPayload | null;
  resolvedUrls: Record<string, string>;
  observedSubUrls: string[];
}

interface MainObserverWindow extends Window {
  netflix?: NetflixGlobal;
  [SENTINEL]?: MainObserverState;
}

function getActiveNetflixPlayer(win: MainObserverWindow): {
  player: NetflixVideoPlayerInstance;
  movieId: string;
} | null {
  try {
    const vp = win.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    const ids = vp?.getAllPlayerSessionIds?.() ?? [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const sid = ids[i];
      if (!sid) continue;
      const player = vp?.getVideoPlayerBySessionId?.(sid);
      if (player && typeof player.getTimedTextTrackList === 'function') {
        const movieId = String(player.getMovieId?.() ?? sid);
        return { player, movieId };
      }
    }
  } catch {
    // Ignore while player initializes
  }
  return null;
}

function isNetflixWatchPage(win: Window): boolean {
  try {
    return (win.location?.pathname ?? '').startsWith('/watch');
  } catch {
    return false;
  }
}

function bootstrapNetflixMainObserver(): void {
  if (typeof window === 'undefined') return;
  const host = window.location?.hostname ?? '';
  if (host !== 'netflix.com' && !host.endsWith('.netflix.com')) return;

  const win = window as MainObserverWindow;
  if (win[SENTINEL]) return;

  const state: MainObserverState = {
    lastPayload: null,
    resolvedUrls: {},
    observedSubUrls: [],
  };
  win[SENTINEL] = state;

  const seenSubUrls = new Set<string>();
  const urlWaiters: Array<(url: string) => void> = [];
  let activeMovieId: string | null = null;
  let lastSignature = '';

  const resetWatchState = (): void => {
    state.lastPayload = null;
    state.resolvedUrls = {};
    state.observedSubUrls = [];
    seenSubUrls.clear();
    activeMovieId = null;
    lastSignature = '';
  };

  const recordSubUrl = (url: string): void => {
    // Ignore preview trailers on /browse or non-watch pages
    if (!isNetflixWatchPage(win)) return;
    if (!isSubtitleResourceUrl(url) || seenSubUrls.has(url)) return;
    seenSubUrls.add(url);
    state.observedSubUrls.push(url);
    const waiters = urlWaiters.splice(0, urlWaiters.length);
    for (const resolve of waiters) {
      resolve(url);
    }
  };

  const postToIsolated = (type: string, payload: unknown): void => {
    try {
      window.postMessage({ source: MAIN_SOURCE, type, payload }, window.location.origin);
    } catch {
      // Never break page execution
    }
  };

  const pollPlayerTracks = (): void => {
    if (!isNetflixWatchPage(win)) {
      if (activeMovieId !== null || state.lastPayload !== null || state.observedSubUrls.length > 0) {
        resetWatchState();
      }
      return;
    }

    const active = getActiveNetflixPlayer(win);
    if (!active) return;

    // Reset stale URLs cleanly when navigating to a different movie/episode
    if (activeMovieId !== null && activeMovieId !== active.movieId) {
      state.resolvedUrls = {};
      state.observedSubUrls = [];
      seenSubUrls.clear();
      lastSignature = '';
    }
    activeMovieId = active.movieId;

    const rawList = active.player.getTimedTextTrackList?.() ?? [];
    if (rawList.length === 0) return;

    const payload = convertPlayerTrackList(active.movieId, rawList);
    if (!payload) return;

    // If the currently active track already loaded a TTML URL, cache it immediately
    const activeTrack = active.player.getTimedTextTrack?.();
    const activeId = activeTrack?.trackId?.trim();
    const latestUrl = state.observedSubUrls[state.observedSubUrls.length - 1];
    if (activeId && latestUrl && !state.resolvedUrls[activeId]) {
      state.resolvedUrls[activeId] = latestUrl;
    }

    const enriched: NetflixManifestTracksPayload = {
      movieId: payload.movieId,
      tracks: payload.tracks.map((t) => ({
        ...t,
        url: state.resolvedUrls[t.id] ?? t.url,
      })),
    };

    const sig = `${enriched.movieId}|${enriched.tracks.map((t) => t.id).join(',')}`;
    state.lastPayload = enriched;
    if (sig !== lastSignature) {
      lastSignature = sig;
      postToIsolated('NETFLIX_TRACKS_DISCOVERED', enriched);
    }
  };

  const waitForNextSubUrl = (timeoutMs: number): Promise<string | null> =>
    new Promise((resolve) => {
      let settled = false;
      const done = (url: string | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(url);
      };
      const timer = setTimeout(() => {
        const idx = urlWaiters.indexOf(onUrl);
        if (idx >= 0) urlWaiters.splice(idx, 1);
        done(null);
      }, timeoutMs);
      const onUrl = (url: string): void => done(url);
      urlWaiters.push(onUrl);
    });

  // Serialize track URL resolution so concurrent primary + secondary requests never race
  let resolveChain: Promise<void> = Promise.resolve();

  const resolveTrackUrl = (trackId: string): void => {
    resolveChain = resolveChain.then(async () => {
      if (!isNetflixWatchPage(win)) return;
      const cached = state.resolvedUrls[trackId];
      if (cached) {
        postToIsolated('NETFLIX_TRACK_URL_RESOLVED', { trackId, url: cached });
        return;
      }

      const active = getActiveNetflixPlayer(win);
      if (!active || typeof active.player.setTimedTextTrack !== 'function') return;

      const list = active.player.getTimedTextTrackList?.() ?? [];
      const target = list.find((t) => t.trackId === trackId);
      if (!target) return;

      const previous = active.player.getTimedTextTrack?.() ?? null;
      const latestBefore = state.observedSubUrls[state.observedSubUrls.length - 1];

      // If this track is already active and we already observed a subtitle URL, reuse it
      if (previous?.trackId === trackId && latestBefore) {
        state.resolvedUrls[trackId] = latestBefore;
        postToIsolated('NETFLIX_TRACK_URL_RESOLVED', { trackId, url: latestBefore });
        return;
      }

      const urlPromise = waitForNextSubUrl(4500);
      try {
        active.player.setTimedTextTrack(target);
      } catch {
        return;
      }

      const resolved = await urlPromise;
      if (resolved) {
        state.resolvedUrls[trackId] = resolved;
        postToIsolated('NETFLIX_TRACK_URL_RESOLVED', { trackId, url: resolved });
      }

      // Restore previous track cleanly if it was different
      if (previous && previous.trackId !== trackId) {
        try {
          active.player.setTimedTextTrack(previous);
        } catch {
          // Ignore
        }
      }
    });
  };

  const onWindowMessage = (event: MessageEvent): void => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (!isRecord(event.data) || event.data['source'] !== ISOLATED_SOURCE) return;

    const type = event.data['type'];
    if (type === 'NETFLIX_REQUEST_CACHED_TRACKS') {
      pollPlayerTracks();
      if (state.lastPayload) {
        postToIsolated('NETFLIX_TRACKS_DISCOVERED', state.lastPayload);
      }
      return;
    }

    if (type === 'NETFLIX_RESOLVE_TRACK_URL' && isRecord(event.data['payload'])) {
      const trackId = event.data['payload']['trackId'];
      if (typeof trackId === 'string' && trackId.length > 0) {
        resolveTrackUrl(trackId);
      }
    }
  };

  const managed = createManagedResourceObserver({
    win,
    onResourceUrl: recordSubUrl,
    onMessage: onWindowMessage,
    onInterval: pollPlayerTracks,
    intervalMs: 750,
    seedExisting: () => isNetflixWatchPage(win),
  });
  managed.activate();
}

bootstrapNetflixMainObserver();
