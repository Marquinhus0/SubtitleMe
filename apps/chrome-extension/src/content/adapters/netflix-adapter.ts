import type { CompatibilityReason } from '@subtitleme/shared-types';
import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const NETFLIX_PLAYER_VIEW_SELECTOR = '.watch-video--player-view';
const NETFLIX_NATIVE_ACTIVE_ATTR = 'data-subtitleme-netflix-native';

function isNetflixWatchHost(video: HTMLVideoElement): boolean {
  try {
    const loc = video.ownerDocument?.defaultView?.location;
    if (!loc) return false;
    const isNetflix = loc.hostname === 'netflix.com' || loc.hostname.endsWith('.netflix.com');
    return isNetflix && loc.pathname.startsWith('/watch');
  } catch {
    return false;
  }
}

/**
 * Adapter for Netflix web player (`div.watch-video--player-view`).
 *
 * - Strictly scoped to `/watch` playback (`.watch-video--player-view`), never attaching
 *   to `/browse` homepage preview trailers.
 * - Provides a stable overlay container (`div.watch-video--player-view`) independent of
 *   hashed CSS utility classes (`default-ltr-iqcdef-cache-*`).
 * - When the user enables opt-in Netflix native capture (ADR-001), `NetflixTrackBridge`
 *   populates native tracks into `TrackManager` and marks the video so diagnostics report
 *   full compatibility; otherwise it honestly reports `'custom-caption-renderer'`.
 */
export class NetflixAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'netflix';

  public override readonly playerName = 'Netflix';

  public override readonly priority = 29;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    return Boolean(this.findPlayerContainer(video)) || isNetflixWatchHost(video);
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const container = this.findPlayerContainer(video);
    if (container) return container;
    return super.getOverlayContainer(video);
  }

  public getLimitationReasons(video: HTMLVideoElement): CompatibilityReason[] {
    if (video.getAttribute(NETFLIX_NATIVE_ACTIVE_ATTR) === 'true') {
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
      const match = video.closest(NETFLIX_PLAYER_VIEW_SELECTOR);
      return isHtmlElement(match) ? match : null;
    } catch {
      return null;
    }
  }
}

export { NETFLIX_NATIVE_ACTIVE_ATTR };
