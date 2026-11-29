import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * Self-contained IIFE build for the opt-in Netflix MAIN-world read-only observer
 * (ADR-001). Dynamically registered only after the user grants `*://*.netflix.com/*`.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(currentDir, 'dist'),
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: resolve(currentDir, 'src/content/netflix-main-observer.ts'),
      name: 'SubtitleMeNetflixMain',
      formats: ['iife'],
      fileName: () => 'content/netflix-main.js',
    },
  },
});
