import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { PlatformRegistry } from '../platform-registry';
import { PlyrAdapter } from './plyr-adapter';
import { ShakaPlayerAdapter } from './shaka-adapter';
import { VideoJsAdapter } from './videojs-adapter';

export { VideoJsAdapter } from './videojs-adapter';
export { PlyrAdapter } from './plyr-adapter';
export { ShakaPlayerAdapter } from './shaka-adapter';

/**
 * Creates the default PlatformRegistry with built-in multi-player adapters
 * (Video.js, Plyr, Shaka Player) ordered by priority above the generic
 * NativeTextTrackAdapter fallback (which also handles bare HTML5 and HLS.js).
 */
export function createDefaultPlatformRegistry(): PlatformRegistry {
  const registry = new PlatformRegistry(new NativeTextTrackAdapter());
  registry.register(new VideoJsAdapter());
  registry.register(new PlyrAdapter());
  registry.register(new ShakaPlayerAdapter());
  return registry;
}
