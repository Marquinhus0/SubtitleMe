import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * Self-contained IIFE build for the opt-in Prime Video MAIN-world read-only observer
 * (ADR-001). Dynamically registered only after the user grants `*://*.primevideo.com/*`.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(currentDir, 'dist'),
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: resolve(currentDir, 'src/content/prime-video-main-observer.ts'),
      name: 'SubtitleMePrimeVideoMain',
      formats: ['iife'],
      fileName: () => 'content/prime-video-main.js',
    },
  },
});
