import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'apps/*/src/**/*.test.{ts,tsx}',
      'apps/*/app/**/*.test.{ts,tsx}',
      'scripts/demo*.test.ts',
      'scripts/live*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.expo/**'],
  },
});
