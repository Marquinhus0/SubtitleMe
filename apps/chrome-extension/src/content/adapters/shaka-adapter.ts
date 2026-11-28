import type { CompatibilityReason } from '@subtitleme/shared-types';
import type { AdapterMatchContext } from '../player-adapter';
import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { isHtmlElement, isHtmlVideoElement } from '../dom-realm';

const SHAKA_CONTAINER_SELECTOR = '.shaka-video-container, [data-shaka-player-container]';
const SHAKA_TEXT_CONTAINER_SELECTOR = '.shaka-text-container';

/**
 * Conservative adapter for Shaka Player using strictly public DOM conventions
 * (`.shaka-video-container`, `[data-shaka-player-container]`, `[data-shaka-player]`).
 *
 * Shaka UI frequently renders captions into `.shaka-text-container` via its own
 * UITextDisplayer instead of exposing cues on `video.textTracks`. In that mode
 * this adapter still provides a valid overlay container (for local SRT/VTT) and
 * reports `'custom-caption-renderer'` so diagnostics stay truthful.
 * Never accesses private Shaka instances or DRM/EME APIs.
 */
export class ShakaPlayerAdapter extends NativeTextTrackAdapter {
  public override readonly id = 'shaka-player';

  public override readonly playerName = 'Shaka Player';

  public override readonly priority = 20;

  public override matches(video: HTMLVideoElement, _context?: AdapterMatchContext): boolean {
    if (!isHtmlVideoElement(video)) return false;
    if (video.hasAttribute('data-shaka-player')) return true;
    return Boolean(this.findPlayerContainer(video));
  }

  public override getOverlayContainer(video: HTMLVideoElement): HTMLElement {
    const container = this.findPlayerContainer(video);
    if (container) return container;
    return super.getOverlayContainer(video);
  }

  public getLimitationReasons(video: HTMLVideoElement): CompatibilityReason[] {
    const container = this.findPlayerContainer(video);
    if (!container) return [];
    const hasCustomTextRenderer = Boolean(container.querySelector(SHAKA_TEXT_CONTAINER_SELECTOR));
    if (!hasCustomTextRenderer) return [];

    // Check if native subtitle/caption cues are present; if not, Shaka is using its custom DOM renderer.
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
      const match = video.closest(SHAKA_CONTAINER_SELECTOR);
      return isHtmlElement(match) ? match : null;
    } catch {
      return null;
    }
  }
}
