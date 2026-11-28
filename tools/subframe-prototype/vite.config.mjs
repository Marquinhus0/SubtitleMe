// EXPERIMENTAL (Sprint 26.3): builds a test-only probe bundle. Not part of any product build.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = (n) => resolve(here, `../../packages/${n}/src/index.ts`);

export default ({
  publicDir: false,
  resolve: {
    alias: {
      '@subtitleme/shared-types': pkg('shared-types'),
      '@subtitleme/subtitle-core': pkg('subtitle-core'),
      '@subtitleme/subtitle-parser': pkg('subtitle-parser'),
      '@subtitleme/subtitle-renderer': pkg('subtitle-renderer'),
      '@subtitleme/subtitle-storage': pkg('subtitle-storage'),
      '@subtitleme/subtitle-sync': pkg('subtitle-sync'),
    },
  },
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: resolve(here, 'probe-entry.ts'), name: 'SubframeProbe', formats: ['iife'], fileName: () => 'probe.js' },
  },
});
