import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5000,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
      '/hosted': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
      '/preview': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
});
