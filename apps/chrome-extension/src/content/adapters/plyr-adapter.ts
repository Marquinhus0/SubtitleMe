import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const PLYR_ROOT_SELECTOR = '.plyr';
const PLYR_WRAPPER_SELECTOR = '.plyr__video-wrapper';

/**
 * Adapter for Plyr video players using strictly public DOM conventions
 * (`.plyr`, `.plyr__video-wrapper`) and standard HTML5 TextTracks.
 * Mounts the overlay on the `.plyr` root (falling back to `.plyr__video-wrapper`)
 * so positioning and fullscreen transitions remain aligned with Plyr's container.
 */
export class PlyrAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'plyr';

  public override readonly playerName = 'Plyr';

  public override readonly priority = 25;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    return Boolean(this.findPlayerContainer(video));
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const container = this.findPlayerContainer(video);
    if (container) return container;
    return super.getOverlayContainer(video);
  }

  private findPlayerContainer(video: HTMLVideoElement): HTMLElement | null {
    try {
      const root = video.closest(PLYR_ROOT_SELECTOR);
      if (isHtmlElement(root)) return root;
      const wrapper = video.closest(PLYR_WRAPPER_SELECTOR);
      return isHtmlElement(wrapper) ? wrapper : null;
    } catch {
      return null;
    }
  }
}
