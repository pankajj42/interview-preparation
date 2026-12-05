import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: { environment: 'node', setupFiles: ['fake-indexeddb/auto'], include: ['tests/**/*.test.ts'], testTimeout: 15000 },
});
