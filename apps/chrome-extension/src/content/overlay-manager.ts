import type { ActiveCueSnapshot } from '@subtitleme/shared-types';
import {
  createShadowSubtitleRenderer,
  type RenderOptions,
  type SubtitleOverlayRenderer,
} from '@subtitleme/subtitle-renderer';
import type { PlayerAdapter } from './player-adapter';
import { isComposedAncestor } from './player-detector';
import { isHtmlElement } from './dom-realm';

/**
 * Validates that a candidate overlay container can safely host a Shadow DOM
 * overlay aligned with `video` (connected, not the `<video>` element itself,
 * and either enclosing `video` or being the owning document's `body`).
 */
export function isValidOverlayContainer(
  container: HTMLElement | null | undefined,
  video: HTMLVideoElement,
): container is HTMLElement {
  if (!isHtmlElement(container)) return false;
  if (!container.isConnected) return false;
  if (container === video) return false;
  return isComposedAncestor(container, video) || container === video.ownerDocument?.body;
}

/**
 * Manages the Shadow DOM subtitle overlay attached to an HTMLVideoElement,
 * including fullscreen subtree re-parenting and clean restoration on exit.
 */
export class OverlayManager {
  private readonly renderer: SubtitleOverlayRenderer;
  private video: HTMLVideoElement | null = null;
  private adapter: PlayerAdapter | null = null;
  private currentContainer: HTMLElement | null = null;
  private modifiedContainerPosition: { el: HTMLElement; previousInlinePosition: string } | null =
    null;
  private lastSnapshot: ActiveCueSnapshot | null = null;
  private lastRenderOptions: RenderOptions | null = null;

  private readonly onFullscreenChange = (): void => {
    this.reconcileMountContainer();
  };

  public constructor(playerId = 'default') {
    this.renderer = createShadowSubtitleRenderer({ playerId });
  }

  /**
   * Attaches the overlay to a video player via its PlayerAdapter and observes
   * fullscreen transitions so the overlay stays visible inside fullscreen subtrees.
   */
  public attachToVideo(video: HTMLVideoElement, adapter: PlayerAdapter): void {
    if (this.video === video && this.adapter === adapter) {
      this.reconcileMountContainer();
      return;
    }
    if (this.video && this.video !== video) {
      this.video.ownerDocument.removeEventListener('fullscreenchange', this.onFullscreenChange);
    }
    this.video = video;
    this.adapter = adapter;
    const doc = video.ownerDocument;
    doc.addEventListener('fullscreenchange', this.onFullscreenChange);
    this.reconcileMountContainer();
  }

  /**
   * True when the bare `<video>` element itself is fullscreen (browsers do not
   * render child DOM overlays inside `<video>` in that state).
   */
  public isVideoElementFullscreen(): boolean {
    if (!this.video) return false;
    return this.video.ownerDocument?.fullscreenElement === this.video;
  }

  /**
   * Direct container mount helper preserved for standalone / test usage.
   */
  public mount(container: HTMLElement): void {
    this.mountIntoContainer(container);
  }

  public render(snapshot: ActiveCueSnapshot, options: RenderOptions): void {
    this.lastSnapshot = snapshot;
    this.lastRenderOptions = options;
    this.renderer.render(snapshot, options);
  }

  public clear(): void {
    this.lastSnapshot = null;
    this.renderer.clear();
  }

  public isMounted(): boolean {
    return this.renderer.isMounted();
  }

  public getMountedContainer(): HTMLElement | null {
    return this.currentContainer;
  }

  public getHostElement(): HTMLElement | null {
    return this.renderer.getHostElement();
  }

  /**
   * Resolves the correct mount container for normal and fullscreen states:
   * - If `fullscreenElement` is a container/wrapper enclosing `video`, mount
   *   directly inside `fullscreenElement` so the overlay is visible in fullscreen.
   * - If `fullscreenElement === video`, HTMLVideoElement cannot host child DOM
   *   overlays; keep mounted on the normal container without throwing.
   * - On fullscreen exit, restore the overlay to the normal player container.
   */
  public reconcileMountContainer(): void {
    if (!this.video || !this.adapter) return;
    const doc = this.video.ownerDocument;
    const fsEl = doc.fullscreenElement;

    const isWrapperFullscreen = Boolean(
      isHtmlElement(fsEl) && fsEl !== this.video && isComposedAncestor(fsEl, this.video),
    );

    let targetContainer: HTMLElement | null = null;
    if (isWrapperFullscreen && isHtmlElement(fsEl)) {
      targetContainer = fsEl;
    } else {
      const candidate = this.adapter.getOverlayContainer(this.video);
      if (isValidOverlayContainer(candidate, this.video)) {
        targetContainer = candidate;
      } else if (isValidOverlayContainer(doc.body, this.video)) {
        targetContainer = doc.body;
      }
    }

    if (!targetContainer) return;

    const needsMount =
      targetContainer !== this.currentContainer ||
      !this.currentContainer?.isConnected ||
      !this.renderer.isMounted();

    if (needsMount) {
      try {
        this.mountIntoContainer(targetContainer);
      } catch {
        // Fallback to document.body if host container rejects Shadow DOM attachment
        if (doc.body && targetContainer !== doc.body) {
          try {
            this.mountIntoContainer(doc.body);
          } catch {
            return;
          }
        } else {
          return;
        }
      }
    }

    const useFixedViewportHost = isWrapperFullscreen || this.adapter.id === 'max';
    this.applyFullscreenHostStyles(useFixedViewportHost);

    if (this.lastSnapshot && this.lastRenderOptions) {
      this.renderer.render(this.lastSnapshot, this.lastRenderOptions);
    }
  }

  private applyFullscreenHostStyles(isWrapperFullscreen: boolean): void {
    const host = this.renderer.getHostElement();
    if (!host) return;
    if (isWrapperFullscreen) {
      host.style.position = 'fixed';
      host.style.inset = '0';
      host.style.width = '100%';
      host.style.height = '100%';
      host.style.zIndex = '2147483647';
      host.style.transform = 'translateZ(0)';
      host.style.pointerEvents = 'none';
    } else {
      host.style.position = '';
      host.style.inset = '';
      host.style.width = '';
      host.style.height = '';
      host.style.zIndex = '';
      host.style.transform = '';
      host.style.pointerEvents = '';
    }
  }

  private mountIntoContainer(container: HTMLElement): void {
    this.restoreModifiedPosition();

    // Ensure positioning context so absolute overlay aligns with the player container.
    // Never write inline `position: relative` on `#dv-web-player`, whose `.dv-player-fullscreen`
    // class applies `position: fixed` dynamically after mount.
    const view = container.ownerDocument.defaultView;
    if (
      container.id !== 'dv-web-player' &&
      container.id !== 'layer-root-player-screen' &&
      view &&
      typeof view.getComputedStyle === 'function'
    ) {
      const computed = view.getComputedStyle(container);
      if (computed.position === 'static') {
        this.modifiedContainerPosition = {
          el: container,
          previousInlinePosition: container.style.position,
        };
        container.style.position = 'relative';
      }
    }

    this.renderer.mount(container);
    this.currentContainer = container;
  }

  private restoreModifiedPosition(): void {
    if (this.modifiedContainerPosition) {
      this.modifiedContainerPosition.el.style.position =
        this.modifiedContainerPosition.previousInlinePosition;
      this.modifiedContainerPosition = null;
    }
  }

  public dispose(): void {
    if (this.video) {
      this.video.ownerDocument.removeEventListener('fullscreenchange', this.onFullscreenChange);
    }
    this.renderer.unmount();
    this.restoreModifiedPosition();
    this.video = null;
    this.adapter = null;
    this.currentContainer = null;
    this.lastSnapshot = null;
    this.lastRenderOptions = null;
  }
}
