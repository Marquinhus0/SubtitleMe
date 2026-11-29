import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * Self-contained IIFE build for the opt-in Max / HBO Max MAIN-world read-only observer
 * (ADR-001). Dynamically registered only after the user grants `*://*.max.com/*` or `*://*.hbomax.com/*`.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(currentDir, 'dist'),
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: resolve(currentDir, 'src/content/max-main-observer.ts'),
      name: 'SubtitleMeMaxMain',
      formats: ['iife'],
      fileName: () => 'content/max-main.js',
    },
  },
});
