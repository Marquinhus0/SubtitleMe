import {
  isDocumentNode,
  isElementNode,
  isHtmlVideoElement,
  isIframeElement,
  isShadowRootNode,
  tryGetAccessibleIframeDocument,
} from './dom-realm';

export interface VideoRankingContext {
  fullscreenElement: Element | null;
  lastInteractionTimestamps: ReadonlyMap<HTMLVideoElement, number>;
  now: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface PlayerDetectorCallbacks {
  onVideoAdded(video: HTMLVideoElement): void;
  onVideoRemoved(video: HTMLVideoElement): void;
  onActiveCandidateChanged(video: HTMLVideoElement | null): void;
}

export interface PlayerDetectorOptions {
  root?: Document | HTMLElement;
  debounceMs?: number;
}

export interface FrameDiscoveryResult {
  readonly videos: HTMLVideoElement[];
  readonly documents: Document[];
  readonly shadowRoots: ShadowRoot[];
  readonly iframes: HTMLIFrameElement[];
  readonly inaccessibleIframeCount: number;
}

export interface FrameDiscoveryStats {
  readonly accessibleDocuments: Document[];
  readonly inaccessibleIframeCount: number;
}

const OVERLAY_ATTR = 'data-subtitleme-overlay';
const OBSERVE_OPTIONS: MutationObserverInit = { childList: true, subtree: true };

/**
 * Discovers <video> elements across the light DOM, OPEN shadow roots (including
 * nested ones), and accessible same-origin iframes (including nested ones and
 * shadow roots inside them). Closed shadow roots and cross-origin/sandboxed
 * iframes are never accessed or bypassed.
 */
export function discoverVideosAndFrames(root: ParentNode = document): FrameDiscoveryResult {
  const videos = new Set<HTMLVideoElement>();
  const documents = new Set<Document>();
  const shadowRoots = new Set<ShadowRoot>();
  const iframes = new Set<HTMLIFrameElement>();
  const visited = new Set<ParentNode>();
  let inaccessibleIframeCount = 0;

  const rootDoc = isDocumentNode(root) ? root : (root as Node).ownerDocument;
  if (rootDoc) {
    documents.add(rootDoc);
  }

  const walk = (node: ParentNode): void => {
    if (visited.has(node)) return;
    visited.add(node);

    if (isDocumentNode(node)) {
      documents.add(node);
    }

    let videoNodes: NodeListOf<Element>;
    try {
      videoNodes = node.querySelectorAll('video');
    } catch {
      return;
    }

    for (const candidate of videoNodes) {
      if (isHtmlVideoElement(candidate)) {
        videos.add(candidate);
      }
    }

    let elements: NodeListOf<Element>;
    try {
      elements = node.querySelectorAll('*');
    } catch {
      return;
    }

    for (const el of elements) {
      if (el.hasAttribute(OVERLAY_ATTR)) continue; // our own overlay

      const shadow = el.shadowRoot;
      if (shadow) {
        shadowRoots.add(shadow);
        walk(shadow);
      }

      if (isIframeElement(el)) {
        iframes.add(el);
        const innerDoc = tryGetAccessibleIframeDocument(el);
        if (innerDoc) {
          documents.add(innerDoc);
          walk(innerDoc);
        } else {
          inaccessibleIframeCount += 1;
        }
      }
    }
  };

  const rootShadow = (root as Element).shadowRoot;
  if (rootShadow) {
    shadowRoots.add(rootShadow);
    walk(rootShadow);
  }
  walk(root);

  return {
    videos: Array.from(videos),
    documents: Array.from(documents),
    shadowRoots: Array.from(shadowRoots),
    iframes: Array.from(iframes),
    inaccessibleIframeCount,
  };
}

/**
 * Collects <video> elements from the light DOM, OPEN shadow roots, and
 * accessible same-origin iframes. Closed shadow roots expose `shadowRoot === null`
 * and cross-origin iframes expose `contentDocument === null`; neither is accessed.
 * Each tree is visited once per call, and each video appears once in the result.
 */
export function detectVideoElements(
  root: ParentNode = document,
  foundRoots?: Set<ShadowRoot>,
): HTMLVideoElement[] {
  const discovery = discoverVideosAndFrames(root);
  if (foundRoots) {
    for (const shadow of discovery.shadowRoots) {
      foundRoots.add(shadow);
    }
  }
  return discovery.videos;
}

/**
 * Composed-tree ancestor check (crosses open shadow boundaries, cross-realm safe).
 * Needed because `Node.contains` does not see through shadow roots, and
 * `document.fullscreenElement` is retargeted to the shadow host when the
 * fullscreen element lives in a shadow tree.
 */
export function isComposedAncestor(ancestor: Node, node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === ancestor) return true;
    current = current.parentNode ?? (isShadowRootNode(current) ? current.host : null);
  }
  return false;
}

function isElementVisible(video: HTMLVideoElement): boolean {
  if (!video.isConnected) return false;
  if (video.hidden) return false;

  const view = video.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
  }
  return true;
}

/**
 * Pure ranking function scoring candidate HTMLVideoElement instances so hidden
 * ads or tiny decorative thumbnails are deprioritized in favor of the main player.
 */
export function scoreVideoCandidate(
  video: HTMLVideoElement,
  context: VideoRankingContext,
): number {
  if (!video.isConnected) {
    return -10_000;
  }

  let score = 0;

  // Fullscreen priority (crosses open shadow boundaries and handles iframe document fullscreen)
  const docFs = video.ownerDocument?.fullscreenElement ?? null;
  const fsElement = docFs ?? context.fullscreenElement;
  if (fsElement && isComposedAncestor(fsElement, video)) {
    score += 1000;
  }

  // Visibility check
  const visible = isElementVisible(video);
  if (!visible) {
    score -= 500;
  } else {
    score += 200;
  }

  // Rendered dimensions
  const rect = video.getBoundingClientRect();
  const width = rect.width || video.clientWidth || video.videoWidth;
  const height = rect.height || video.clientHeight || video.videoHeight;
  const area = width * height;

  if (width === 0 || height === 0) {
    score -= 300;
  } else if (width < 120 || height < 80) {
    // Likely tiny preview or ad widget
    score -= 200;
  } else {
    const areaRatio = Math.min(1, area / Math.max(1, context.viewportWidth * context.viewportHeight));
    score += Math.round(areaRatio * 200);
  }

  // Viewport intersection bonus
  if (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < context.viewportHeight &&
    rect.left < context.viewportWidth
  ) {
    score += 50;
  }

  // Active playback priority
  if (!video.paused && !video.ended) {
    score += 400;
  }

  // Media readiness priority: prefer loaded/playable media over idle placeholder <video> elements
  const hasLoadedMedia =
    video.readyState >= 1 || (Number.isFinite(video.duration) && video.duration > 0);
  if (hasLoadedMedia) {
    score += 250;
  } else {
    score -= 250;
  }

  // Recent user interaction boost (decays over 30 seconds)
  const interactedAt = context.lastInteractionTimestamps.get(video);
  if (interactedAt !== undefined) {
    const ageMs = Math.max(0, context.now - interactedAt);
    if (ageMs < 30_000) {
      score += Math.round(150 * (1 - ageMs / 30_000));
    }
  }

  return score;
}

/**
 * Dynamically detects HTMLVideoElement additions/removals across the root
 * document, open shadow roots, and accessible same-origin iframes using a
 * single debounced MutationObserver. Tracks interaction & playback events
 * and ranks candidates.
 */
export class PlayerDetector {
  private readonly root: Document | HTMLElement;
  private readonly debounceMs: number;
  private readonly callbacks: PlayerDetectorCallbacks;

  private readonly videos = new Set<HTMLVideoElement>();
  private readonly interactionTimestamps = new Map<HTMLVideoElement, number>();
  private readonly videoListeners = new Map<HTMLVideoElement, () => void>();

  private observer: MutationObserver | null = null;
  private observeTarget: Node | null = null;
  private readonly observedRoots = new Set<ShadowRoot>();
  private readonly observedSubDocuments = new Set<Document>();
  private readonly subDocumentCleanups = new Map<Document, () => void>();
  private readonly watchedIframes = new Map<HTMLIFrameElement, () => void>();
  private lastAccessibleDocuments: Document[] = [];
  private lastInaccessibleIframeCount = 0;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeCandidate: HTMLVideoElement | null = null;
  private disposed = false;

  private readonly onFullscreenChange = (): void => {
    this.evaluateRanking();
  };

  public constructor(callbacks: PlayerDetectorCallbacks, options: PlayerDetectorOptions = {}) {
    this.root = options.root ?? document;
    this.debounceMs = options.debounceMs ?? 80;
    this.callbacks = callbacks;
  }

  private getDocument(): Document {
    return isDocumentNode(this.root)
      ? this.root
      : this.root.ownerDocument;
  }

  public start(): void {
    if (this.disposed) return;

    const doc = this.getDocument();
    const targetNode = isDocumentNode(this.root)
      ? doc.documentElement ?? doc.body
      : this.root;

    if (!this.observer && targetNode && typeof MutationObserver !== 'undefined') {
      this.observer = new MutationObserver((mutations) => {
        if (this.mutationsMayAffectVideos(mutations)) {
          this.scheduleScan();
        }
      });
      this.observeTarget = targetNode;
      this.observer.observe(targetNode, OBSERVE_OPTIONS);
    }

    doc.addEventListener('fullscreenchange', this.onFullscreenChange);
    // `attachShadow` emits no mutation event. Pointer events are composed, so a
    // user interaction inside a not-yet-observed open shadow tree triggers a rescan.
    doc.addEventListener('pointerdown', this.onPointerDown, true);

    this.scanNow();
  }

  public getVideos(): HTMLVideoElement[] {
    return Array.from(this.videos);
  }

  public getActiveCandidate(): HTMLVideoElement | null {
    return this.activeCandidate;
  }

  public getFrameStats(): FrameDiscoveryStats {
    if (this.lastAccessibleDocuments.length === 0) {
      const discovery = discoverVideosAndFrames(this.root);
      return {
        accessibleDocuments: discovery.documents,
        inaccessibleIframeCount: discovery.inaccessibleIframeCount,
      };
    }
    return {
      accessibleDocuments: [...this.lastAccessibleDocuments],
      inaccessibleIframeCount: this.lastInaccessibleIframeCount,
    };
  }

  public scanNow(): void {
    if (this.disposed) return;

    const discovery = discoverVideosAndFrames(this.root);
    this.lastAccessibleDocuments = discovery.documents;
    this.lastInaccessibleIframeCount = discovery.inaccessibleIframeCount;

    const liveRoots = new Set(discovery.shadowRoots);
    const liveDocs = new Set(discovery.documents);
    const liveIframes = new Set(discovery.iframes);

    this.syncObservedTargets(liveRoots, liveDocs);
    this.syncWatchedIframes(liveIframes);

    const discovered = new Set(discovery.videos);

    // Remove videos that are no longer in any accessible DOM (or whose iframe navigated)
    for (const existing of Array.from(this.videos)) {
      const docAlive = existing.ownerDocument ? liveDocs.has(existing.ownerDocument) : false;
      if (!discovered.has(existing) || !existing.isConnected || !docAlive) {
        this.untrackVideo(existing);
        this.callbacks.onVideoRemoved(existing);
      }
    }

    // Register newly discovered videos
    for (const video of discovered) {
      if (!this.videos.has(video)) {
        this.trackVideo(video);
        this.callbacks.onVideoAdded(video);
      }
    }

    this.evaluateRanking();
  }

  public evaluateRanking(): HTMLVideoElement | null {
    if (this.disposed) return null;

    const doc = this.getDocument();
    const view = doc.defaultView;
    const context: VideoRankingContext = {
      fullscreenElement: doc.fullscreenElement ?? null,
      lastInteractionTimestamps: this.interactionTimestamps,
      now: Date.now(),
      viewportWidth: view?.innerWidth || 1280,
      viewportHeight: view?.innerHeight || 720,
    };

    let bestVideo: HTMLVideoElement | null = null;
    let bestScore = -Infinity;

    for (const video of this.videos) {
      const score = scoreVideoCandidate(video, context);
      if (score > bestScore) {
        bestScore = score;
        bestVideo = video;
      }
    }

    if (bestVideo !== this.activeCandidate) {
      this.activeCandidate = bestVideo;
      this.callbacks.onActiveCandidateChanged(bestVideo);
    }

    return bestVideo;
  }

  private mutationsMayAffectVideos(mutations: MutationRecord[]): boolean {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (this.nodeMayAffectVideos(node)) return true;
      }
      for (const node of mutation.removedNodes) {
        if (this.nodeMayAffectVideos(node)) return true;
      }
    }
    return false;
  }

  private nodeMayAffectVideos(node: Node): boolean {
    const upper = node.nodeName.toUpperCase();
    if (upper === 'VIDEO' || upper === 'IFRAME') return true;
    if (!isElementNode(node) || node.hasAttribute(OVERLAY_ATTR)) return false;
    if (
      node.shadowRoot ||
      node.querySelector('video') !== null ||
      node.querySelector('iframe') !== null
    ) {
      return true;
    }
    for (const el of node.querySelectorAll('*')) {
      if (el.shadowRoot && !el.hasAttribute(OVERLAY_ATTR)) return true;
    }
    return false;
  }

  private readonly onPointerDown = (event: Event): void => {
    for (const target of event.composedPath()) {
      const shadow = (target as Element).shadowRoot;
      if (shadow && !this.observedRoots.has(shadow)) {
        this.scheduleScan();
        return;
      }
    }
  };

  /**
   * Keeps a single MutationObserver covering the root document, every live
   * accessible same-origin iframe document, and every live open shadow root.
   * When any previously observed target disappears or navigates, the observer
   * is cleanly rebuilt so no stale references are retained.
   */
  private syncObservedTargets(liveRoots: Set<ShadowRoot>, liveDocs: Set<Document>): void {
    const observer = this.observer;
    if (!observer || !this.observeTarget) return;

    const rootDoc = this.getDocument();
    const liveSubDocs = new Set<Document>();
    for (const doc of liveDocs) {
      if (doc !== rootDoc) liveSubDocs.add(doc);
    }

    let stale = false;
    for (const known of this.observedRoots) {
      if (!liveRoots.has(known) || !known.host.isConnected) {
        stale = true;
        break;
      }
    }
    if (!stale) {
      for (const knownDoc of this.observedSubDocuments) {
        if (!liveSubDocs.has(knownDoc) || !knownDoc.defaultView) {
          stale = true;
          break;
        }
      }
    }

    if (stale) {
      observer.disconnect();
      this.observedRoots.clear();
      this.clearSubDocumentListeners();
      this.observedSubDocuments.clear();
      observer.observe(this.observeTarget, OBSERVE_OPTIONS);
    }

    for (const subDoc of liveSubDocs) {
      if (!this.observedSubDocuments.has(subDoc)) {
        const subTarget = subDoc.documentElement ?? subDoc.body;
        if (subTarget) {
          try {
            observer.observe(subTarget, OBSERVE_OPTIONS);
            subDoc.addEventListener('fullscreenchange', this.onFullscreenChange);
            subDoc.addEventListener('pointerdown', this.onPointerDown, true);
            this.observedSubDocuments.add(subDoc);
            this.subDocumentCleanups.set(subDoc, () => {
              try {
                subDoc.removeEventListener('fullscreenchange', this.onFullscreenChange);
                subDoc.removeEventListener('pointerdown', this.onPointerDown, true);
              } catch {
                // Ignore if document became inaccessible during navigation
              }
            });
          } catch {
            // Ignore if document became inaccessible
          }
        }
      }
    }

    for (const shadow of liveRoots) {
      if (!this.observedRoots.has(shadow)) {
        try {
          observer.observe(shadow, OBSERVE_OPTIONS);
          this.observedRoots.add(shadow);
        } catch {
          // Ignore if shadow root became detached
        }
      }
    }
  }

  private syncWatchedIframes(liveIframes: Set<HTMLIFrameElement>): void {
    for (const [iframe, cleanup] of Array.from(this.watchedIframes.entries())) {
      if (!liveIframes.has(iframe) || !iframe.isConnected) {
        cleanup();
        this.watchedIframes.delete(iframe);
      }
    }
    for (const iframe of liveIframes) {
      if (!this.watchedIframes.has(iframe)) {
        const onLoad = (): void => {
          this.scheduleScan();
        };
        iframe.addEventListener('load', onLoad);
        this.watchedIframes.set(iframe, () => {
          iframe.removeEventListener('load', onLoad);
        });
      }
    }
  }

  private clearSubDocumentListeners(): void {
    for (const cleanup of this.subDocumentCleanups.values()) {
      cleanup();
    }
    this.subDocumentCleanups.clear();
  }

  private scheduleScan(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.scanNow();
    }, this.debounceMs);
  }

  private trackVideo(video: HTMLVideoElement): void {
    this.videos.add(video);

    const onPlayOrInteract = (): void => {
      this.interactionTimestamps.set(video, Date.now());
      this.evaluateRanking();
    };
    const onMediaStateChange = (): void => {
      this.evaluateRanking();
    };

    video.addEventListener('play', onPlayOrInteract);
    video.addEventListener('pointerdown', onPlayOrInteract);
    video.addEventListener('click', onPlayOrInteract);
    video.addEventListener('pause', onMediaStateChange);
    video.addEventListener('loadedmetadata', onMediaStateChange);

    this.videoListeners.set(video, () => {
      video.removeEventListener('play', onPlayOrInteract);
      video.removeEventListener('pointerdown', onPlayOrInteract);
      video.removeEventListener('click', onPlayOrInteract);
      video.removeEventListener('pause', onMediaStateChange);
      video.removeEventListener('loadedmetadata', onMediaStateChange);
    });
  }

  private untrackVideo(video: HTMLVideoElement): void {
    this.videos.delete(video);
    this.interactionTimestamps.delete(video);
    const cleanup = this.videoListeners.get(video);
    if (cleanup) {
      cleanup();
      this.videoListeners.delete(video);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.observedRoots.clear();
    this.clearSubDocumentListeners();
    this.observedSubDocuments.clear();
    for (const cleanup of this.watchedIframes.values()) {
      cleanup();
    }
    this.watchedIframes.clear();
    this.lastAccessibleDocuments = [];
    this.lastInaccessibleIframeCount = 0;
    this.observeTarget = null;

    const doc = this.getDocument();
    doc.removeEventListener('fullscreenchange', this.onFullscreenChange);
    doc.removeEventListener('pointerdown', this.onPointerDown, true);

    for (const video of Array.from(this.videos)) {
      this.untrackVideo(video);
    }
    this.activeCandidate = null;
  }
}
