import { defineConfig } from 'vitest/config';

/**
 * Library build for the embeddable chat widget (spec §13). One self-contained
 * IIFE file served from the CDN as /widget/v1/orc-chat.js; it reads data-*
 * attributes, fetches /config and injects the UI into a Shadow DOM. Target is
 * < 40 KB gzipped, no external runtime dependencies.
 */
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'OrcChat',
      formats: ['iife'],
      fileName: () => 'orc-chat.js',
    },
    minify: 'esbuild',
    sourcemap: true,
    target: 'es2019',
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
  },
});
