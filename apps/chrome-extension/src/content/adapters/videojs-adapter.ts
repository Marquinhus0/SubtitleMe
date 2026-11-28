import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const VIDEOJS_CONTAINER_SELECTOR = '.video-js, [data-vjs-player]';

/**
 * Adapter for Video.js players using strictly public DOM conventions
 * (`.vjs-tech`, `.video-js`, `[data-vjs-player]`) and standard HTML5 TextTracks.
 * Never accesses `window.videojs` or private player internals.
 */
export class VideoJsAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'videojs';

  public override readonly playerName = 'Video.js';

  public override readonly priority = 30;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    if (video.classList.contains('vjs-tech')) return true;
    return Boolean(this.findPlayerContainer(video));
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const container = this.findPlayerContainer(video);
    if (container) return container;
    return super.getOverlayContainer(video);
  }

  private findPlayerContainer(video: HTMLVideoElement): HTMLElement | null {
    try {
      const match = video.closest(VIDEOJS_CONTAINER_SELECTOR);
      return isHtmlElement(match) ? match : null;
    } catch {
      return null;
    }
  }
}
