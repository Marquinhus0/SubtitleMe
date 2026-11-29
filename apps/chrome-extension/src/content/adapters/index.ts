import { NativeTextTrackAdapter } from '../native-text-track-adapter';
import { PlatformRegistry } from '../platform-registry';
import { MaxAdapter } from './max-adapter';
import { NetflixAdapter } from './netflix-adapter';
import { PlyrAdapter } from './plyr-adapter';
import { PrimeVideoAdapter } from './prime-video-adapter';
import { ShakaPlayerAdapter } from './shaka-adapter';
import { VideoJsAdapter } from './videojs-adapter';

export { VideoJsAdapter } from './videojs-adapter';
export { NetflixAdapter } from './netflix-adapter';
export { PrimeVideoAdapter } from './prime-video-adapter';
export { MaxAdapter } from './max-adapter';
export { PlyrAdapter } from './plyr-adapter';
export { ShakaPlayerAdapter } from './shaka-adapter';

/**
 * Creates the default PlatformRegistry with built-in multi-player adapters
 * (Video.js, Netflix, Prime Video, Max, Plyr, Shaka Player) ordered by priority above the generic
 * NativeTextTrackAdapter fallback (which also handles bare HTML5 and HLS.js).
 */
export function createDefaultPlatformRegistry(): PlatformRegistry {
  const registry = new PlatformRegistry(new NativeTextTrackAdapter());
  registry.register(new VideoJsAdapter());
  registry.register(new NetflixAdapter());
  registry.register(new PrimeVideoAdapter());
  registry.register(new MaxAdapter());
  registry.register(new PlyrAdapter());
  registry.register(new ShakaPlayerAdapter());
  return registry;
}
