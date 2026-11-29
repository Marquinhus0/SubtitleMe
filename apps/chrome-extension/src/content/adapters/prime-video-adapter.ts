import type { CompatibilityReason } from '@subtitleme/shared-types';
import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const PRIME_PLAYER_ROOT_SELECTOR = '#dv-web-player';
const PRIME_VIDEO_SURFACE_SELECTOR = '.atvwebplayersdk-video-surface';
const PRIME_CONTAINER_SELECTOR = `${PRIME_PLAYER_ROOT_SELECTOR}, ${PRIME_VIDEO_SURFACE_SELECTOR}`;
export const PRIME_NATIVE_ACTIVE_ATTR = 'data-subtitleme-prime-native';

/**
 * Adapter for Amazon Prime Video web player using strictly stable, public DOM
 * structure observed in Chrome Stable (`#dv-web-player`, `.atvwebplayersdk-video-surface`).
 *
 * - Never relies on build-hashed CSS classes.
 * - Never accesses private player JS instances, network traffic, or DRM/EME APIs.
 * - Prime Video renders subtitles via its own custom renderer (`video.textTracks` empty);
 *   this adapter provides a stable overlay container for independent local `.srt`/`.vtt`
 *   dual subtitles and reports `'custom-caption-renderer'` when no native cues are exposed.
 */
export class PrimeVideoAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'prime-video';

  public override readonly playerName = 'Prime Video';

  public override readonly priority = 28;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    return Boolean(this.findPlayerContainer(video));
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const root = this.findPreferredRoot(video);
    if (root) return root;
    return super.getOverlayContainer(video);
  }

  public getLimitationReasons(video: HTMLVideoElement): CompatibilityReason[] {
    if (video.getAttribute(PRIME_NATIVE_ACTIVE_ATTR) === 'true') {
      return [];
    }

    let hasNativeCues = false;
    try {
      const list = video.textTracks;
      for (let i = 0; list && i < list.length; i += 1) {
        const track = list[i];
        if (
          track &&
          (track.kind === 'subtitles' || track.kind === 'captions') &&
          (track.cues?.length ?? 0) > 0
        ) {
          hasNativeCues = true;
          break;
        }
      }
    } catch {
      return [];
    }

    return hasNativeCues ? [] : ['custom-caption-renderer'];
  }

  private findPlayerContainer(video: HTMLVideoElement): HTMLElement | null {
    try {
      const match = video.closest(PRIME_CONTAINER_SELECTOR);
      return isHtmlElement(match) ? match : null;
    } catch {
      return null;
    }
  }

  private findPreferredRoot(video: HTMLVideoElement): HTMLElement | null {
    try {
      const root = video.closest(PRIME_PLAYER_ROOT_SELECTOR);
      if (isHtmlElement(root)) return root;
      const surface = video.closest(PRIME_VIDEO_SURFACE_SELECTOR);
      return isHtmlElement(surface) ? surface : null;
    } catch {
      return null;
    }
  }
}
