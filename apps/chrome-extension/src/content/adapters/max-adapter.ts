import type { CompatibilityReason } from '@subtitleme/shared-types';
import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const MAX_PLAYER_ROOT_SELECTOR = '#layer-root-player-screen';
export const MAX_NATIVE_ACTIVE_ATTR = 'data-subtitleme-max-native';

function isMaxWatchHost(video: HTMLVideoElement): boolean {
  try {
    const loc = video.ownerDocument?.defaultView?.location;
    if (!loc) return false;
    const isMax =
      loc.hostname === 'max.com' ||
      loc.hostname.endsWith('.max.com') ||
      loc.hostname === 'hbomax.com' ||
      loc.hostname.endsWith('.hbomax.com');
    return isMax && loc.pathname.startsWith('/video/watch');
  } catch {
    return false;
  }
}

/**
 * Adapter for Max / HBO Max web player (`#layer-root-player-screen`).
 *
 * - Strictly scoped to `/video/watch` playback (`#layer-root-player-screen`), never attaching
 *   to homepage preview tiles.
 * - Reports full compatibility when opt-in native tracks (ADR-001) are active, otherwise
 *   honestly reports `'custom-caption-renderer'`.
 */
export class MaxAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'max';

  public override readonly playerName = 'Max';

  public override readonly priority = 27;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    return Boolean(this.findPlayerContainer(video)) || isMaxWatchHost(video);
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const root = this.findPlayerContainer(video);
    if (root) return root;
    return super.getOverlayContainer(video);
  }

  public getLimitationReasons(video: HTMLVideoElement): CompatibilityReason[] {
    if (video.getAttribute(MAX_NATIVE_ACTIVE_ATTR) === 'true') {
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
      const match = video.closest(MAX_PLAYER_ROOT_SELECTOR);
      return isHtmlElement(match) ? match : null;
    } catch {
      return null;
    }
  }
}
