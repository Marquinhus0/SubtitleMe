/**
 * Read-only MAIN-world observer for Amazon Prime Video native timed-text tracks (ADR-001).
 *
 * - Injected ONLY on `primevideo.com` after explicit user opt-in (`optional_host_permissions`).
 * - Strictly scoped to `PlaybackResources` responses — leaves all catalog/home/UI requests
 *   100% untouched (no `JSON.parse` patching, zero overhead on homepage navigation).
 * - Never alters requests, responses, or DRM/video streams, and never reads credentials/cookies.
 */

export interface PrimeDiscoveredTrack {
  readonly id: string;
  readonly language: string;
  readonly label: string;
  readonly isForcedNarrative: boolean;
  readonly isSdh: boolean;
  readonly url: string;
  readonly format: 'ttml' | 'vtt';
}

export interface PrimeManifestTracksPayload {
  readonly titleId: string;
  readonly tracks: PrimeDiscoveredTrack[];
}

const MAIN_SOURCE = 'subtitleme-prime-main';
const ISOLATED_SOURCE = 'subtitleme-prime-isolated';
const SENTINEL = Symbol.for('subtitleme.prime.mainObserver');
const PLAYBACK_RESOURCES_URL_RE =
  /PlaybackResources|\/cdp\/playback\/pes\/(?:StartSession|UpdateSession)/i;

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

interface FoundPrimeContainer {
  titleId: string;
  rawTracks: unknown[];
}

function findPrimeSubtitleContainer(
  node: unknown,
  inheritedTitleId: string | null = null,
  depth = 0,
  visited = new Set<unknown>(),
): FoundPrimeContainer | null {
  if (depth > 8 || node === null || typeof node !== 'object') return null;
  if (visited.has(node)) return null;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findPrimeSubtitleContainer(item, inheritedTitleId, depth + 1, visited);
      if (found) return found;
    }
    return null;
  }

  const rec = node as Record<string, unknown>;
  const rawId = rec['catalogMetadata']
    ? (rec['catalogMetadata'] as Record<string, unknown>)['catalog']
    : null;
  const nestedCatalogId = isRecord(rawId) ? rawId['id'] : null;
  const directId =
    rec['titleId'] ?? rec['asin'] ?? rec['entityId'] ?? nestedCatalogId;
  const currentTitleId =
    typeof directId === 'string' && directId.trim().length > 0
      ? directId.trim()
      : inheritedTitleId;

  const rawSubs = rec['subtitleUrls'];
  if (Array.isArray(rawSubs) && rawSubs.length > 0) {
    return {
      titleId: currentTitleId ?? 'prime-title',
      rawTracks: rawSubs,
    };
  }

  for (const value of Object.values(rec)) {
    if (value === null || typeof value !== 'object') continue;
    const found = findPrimeSubtitleContainer(value, currentTitleId, depth + 1, visited);
    if (found) return found;
  }

  return null;
}

/**
 * Pure extractor for Prime Video `GetPlaybackResources` `subtitleUrls` payloads.
 * Exported for unit testing.
 */
export function extractPrimeVideoTracksFromPayload(
  parsed: unknown,
): PrimeManifestTracksPayload | null {
  const container = findPrimeSubtitleContainer(parsed);
  if (!container) return null;

  const { titleId, rawTracks } = container;
  const discovered: PrimeDiscoveredTrack[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < rawTracks.length; i += 1) {
    const item = rawTracks[i];
    if (!isRecord(item)) continue;

    const url = item['url'];
    if (!isSafeHttpsUrl(url)) continue;

    const formatRaw = typeof item['format'] === 'string' ? item['format'].toLowerCase() : '';
    const format: 'ttml' | 'vtt' =
      formatRaw.includes('vtt') || url.toLowerCase().includes('.vtt') ? 'vtt' : 'ttml';

    const language =
      typeof item['languageCode'] === 'string' && item['languageCode'].trim().length > 0
        ? item['languageCode'].trim()
        : typeof item['language'] === 'string' && item['language'].trim().length > 0
          ? item['language'].trim()
          : 'und';

    const rawType = typeof item['type'] === 'string' ? item['type'].toLowerCase() : '';
    const isSdh = rawType.includes('sdh') || rawType.includes('cc') || rawType.includes('closed');
    const isForcedNarrative = rawType.includes('forced');

    const baseLabel =
      typeof item['displayName'] === 'string' && item['displayName'].trim().length > 0
        ? item['displayName'].trim()
        : language;
    const label = isForcedNarrative
      ? `${baseLabel} (Forced)`
      : isSdh && !baseLabel.toLowerCase().includes('cc') && !baseLabel.toLowerCase().includes('sdh')
        ? `${baseLabel} [CC]`
        : baseLabel;

    const dedupeKey = `${language.toLowerCase()}|${isForcedNarrative ? 'f' : 'n'}|${isSdh ? 'cc' : 'sub'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawTrackId =
      typeof item['timedTextTrackId'] === 'string' && item['timedTextTrackId'].trim().length > 0
        ? item['timedTextTrackId'].trim()
        : `${language}-${isSdh ? 'sdh' : 'sub'}-${i}`;

    discovered.push({
      id: rawTrackId,
      language,
      label,
      isForcedNarrative,
      isSdh,
      url,
      format,
    });
  }

  if (discovered.length === 0) return null;

  // Prefer regular subtitles before SDH/CC and forced narratives
  discovered.sort((a, b) => {
    const rank = (t: PrimeDiscoveredTrack): number =>
      (t.isForcedNarrative ? 4 : 0) + (t.isSdh ? 2 : 0);
    return rank(a) - rank(b);
  });

  return { titleId, tracks: discovered };
}

export interface PrimeSessionLifecycleOptions {
  readonly doc: Document;
  readonly onReset: () => void;
}

export interface PrimeSessionLifecycleHandle {
  start(): void;
  stop(): void;
  getEpoch(): number;
  isPlayerPresent(): boolean;
  reconcileNow(): void;
}

/**
 * Tracks `#dv-web-player` presence in the DOM so `lastPayload` is cleared whenever
 * the Prime Video player closes or is removed, while never clearing an active session
 * and invalidating stale in-flight async responses via `sessionEpoch` (AUD-29.3-02).
 */
export function createPrimeSessionLifecycle(
  options: PrimeSessionLifecycleOptions,
): PrimeSessionLifecycleHandle {
  const { doc, onReset } = options;
  let observer: MutationObserver | null = null;
  let started = false;
  let hadPlayer = false;
  let epoch = 0;

  const isPlayerPresent = (): boolean => {
    try {
      const el = doc.getElementById('dv-web-player');
      return Boolean(el && el.isConnected);
    } catch {
      return false;
    }
  };

  const reconcileNow = (): void => {
    const present = isPlayerPresent();
    if (present) {
      hadPlayer = true;
      return;
    }
    if (hadPlayer) {
      hadPlayer = false;
      epoch += 1;
      onReset();
    }
  };

  const start = (): void => {
    if (started) return;
    started = true;
    hadPlayer = isPlayerPresent();

    const target = doc.documentElement ?? doc.body;
    const MutationObserverCtor =
      doc.defaultView?.MutationObserver ??
      (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined);
    if (target && typeof MutationObserverCtor === 'function') {
      observer = new MutationObserverCtor(() => {
        reconcileNow();
      });
      observer.observe(target, { childList: true, subtree: true });
    }
  };

  const stop = (): void => {
    if (!started) return;
    started = false;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };

  return {
    start,
    stop,
    getEpoch: () => epoch,
    isPlayerPresent,
    reconcileNow,
  };
}

interface PrimeMainObserverState {
  lastPayload: PrimeManifestTracksPayload | null;
  responseJsonHits: number;
  xhrHits: number;
}

interface PrimeMainObserverWindow extends Window {
  [SENTINEL]?: PrimeMainObserverState;
}

function bootstrapPrimeVideoMainObserver(): void {
  if (typeof window === 'undefined') return;
  const host = window.location?.hostname ?? '';
  if (host !== 'primevideo.com' && !host.endsWith('.primevideo.com')) return;

  const win = window as PrimeMainObserverWindow;
  if (win[SENTINEL]) return;

  const state: PrimeMainObserverState = {
    lastPayload: null,
    responseJsonHits: 0,
    xhrHits: 0,
  };
  win[SENTINEL] = state;

  const publish = (payload: PrimeManifestTracksPayload): void => {
    state.lastPayload = payload;
    try {
      window.postMessage(
        {
          source: MAIN_SOURCE,
          type: 'PRIME_TRACKS_DISCOVERED',
          payload,
        },
        window.location.origin,
      );
    } catch {
      // Never break page execution
    }
  };

  const sessionLifecycle = createPrimeSessionLifecycle({
    doc: document,
    onReset: () => {
      state.lastPayload = null;
      try {
        window.postMessage(
          {
            source: MAIN_SOURCE,
            type: 'PRIME_SESSION_RESET',
          },
          window.location.origin,
        );
      } catch {
        // Never break page execution
      }
    },
  });
  sessionLifecycle.start();

  const inspectData = (data: unknown, capturedEpoch: number): void => {
    sessionLifecycle.reconcileNow();
    // Discard stale async responses whose player session closed before completion
    if (capturedEpoch !== sessionLifecycle.getEpoch()) return;
    const extracted = extractPrimeVideoTracksFromPayload(data);
    if (extracted) {
      publish(extracted);
    }
  };

  // 1. Read-only Response.prototype.json & .text observer — strictly filtered to playback endpoints
  if (typeof Response !== 'undefined' && typeof Response.prototype.json === 'function') {
    const originalResponseJson = Response.prototype.json;
    Response.prototype.json = function patchedResponseJson(this: Response): Promise<unknown> {
      const promise = originalResponseJson.call(this);
      if (typeof this.url !== 'string' || !PLAYBACK_RESOURCES_URL_RE.test(this.url)) {
        return promise;
      }
      const capturedEpoch = sessionLifecycle.getEpoch();
      return promise.then((data: unknown) => {
        try {
          state.responseJsonHits += 1;
          inspectData(data, capturedEpoch);
        } catch {
          // Strictly read-only
        }
        return data;
      });
    };
  }

  if (typeof Response !== 'undefined' && typeof Response.prototype.text === 'function') {
    const originalResponseText = Response.prototype.text;
    Response.prototype.text = function patchedResponseText(this: Response): Promise<string> {
      const promise = originalResponseText.call(this);
      if (typeof this.url !== 'string' || !PLAYBACK_RESOURCES_URL_RE.test(this.url)) {
        return promise;
      }
      const capturedEpoch = sessionLifecycle.getEpoch();
      return promise.then((txt: string) => {
        try {
          if (typeof txt === 'string' && txt.includes('subtitleUrls')) {
            state.responseJsonHits += 1;
            inspectData(JSON.parse(txt), capturedEpoch);
          }
        } catch {
          // Strictly read-only
        }
        return txt;
      });
    };
  }

  // 2. Read-only XMLHttpRequest observer — strictly filtered to PlaybackResources URLs
  if (typeof XMLHttpRequest !== 'undefined') {
    const trackedUrls = new WeakMap<XMLHttpRequest, string>();
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function patchedXhrOpen(
      this: XMLHttpRequest,
      ...args: unknown[]
    ): void {
      const urlArg = args[1];
      const urlStr = typeof urlArg === 'string' ? urlArg : urlArg instanceof URL ? urlArg.href : '';
      if (urlStr && PLAYBACK_RESOURCES_URL_RE.test(urlStr)) {
        trackedUrls.set(this, urlStr);
      }
      Reflect.apply(originalOpen, this, args);
    } as XMLHttpRequest['open'];

    XMLHttpRequest.prototype.send = function patchedXhrSend(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ): void {
      if (trackedUrls.has(this)) {
        const capturedEpoch = sessionLifecycle.getEpoch();
        this.addEventListener('load', () => {
          try {
            if (
              (this.responseType === '' || this.responseType === 'text') &&
              typeof this.responseText === 'string' &&
              this.responseText.includes('subtitleUrls')
            ) {
              state.xhrHits += 1;
              inspectData(JSON.parse(this.responseText), capturedEpoch);
            } else if (this.responseType === 'json' && this.response) {
              state.xhrHits += 1;
              inspectData(this.response, capturedEpoch);
            }
          } catch {
            // Strictly read-only
          }
        });
      }
      return originalSend.call(this, body);
    };
  }

  const onWindowMessage = (event: MessageEvent): void => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (!isRecord(event.data)) return;
    if (
      event.data['source'] === ISOLATED_SOURCE &&
      event.data['type'] === 'PRIME_REQUEST_CACHED_TRACKS'
    ) {
      sessionLifecycle.reconcileNow();
      if (state.lastPayload && sessionLifecycle.isPlayerPresent()) {
        publish(state.lastPayload);
      }
    }
  };

  window.addEventListener('message', onWindowMessage);
  window.addEventListener('pagehide', () => {
    sessionLifecycle.stop();
    window.removeEventListener('message', onWindowMessage);
  });
  window.addEventListener('pageshow', (event: PageTransitionEvent) => {
    if (event.persisted) {
      sessionLifecycle.start();
      window.addEventListener('message', onWindowMessage);
    }
  });
}

bootstrapPrimeVideoMainObserver();
