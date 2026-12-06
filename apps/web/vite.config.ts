import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin in development too, so the session cookie and the API's
    // Origin check behave exactly as in production behind Caddy.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
});
