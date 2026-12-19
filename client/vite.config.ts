import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@cherri/pricing': path.resolve(rootDir, '../server/src/utils/pricingCatalog.ts'),
    },
  },
  server: {
    port: 5000,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // node:test files under src/__tests__ are run by the tsx half of `npm test`.
    exclude: ['**/node_modules/**', '**/dist/**', 'src/__tests__/**', 'src/lib/**/*.test.ts'],
  },
});
