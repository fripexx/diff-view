import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (name: string) =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  // Tests run against the sources, so they never see a stale dist.
  resolve: {
    alias: {
      '@archview/core': source('core'),
      '@archview/analyzer': source('analyzer'),
      '@': fileURLToPath(new URL('./packages/web/src', import.meta.url)),
    },
  },
  test: { include: ['packages/*/test/**/*.test.ts'] },
});
