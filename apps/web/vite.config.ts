import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // When this copy of the app was built: sent with error reports (src/errors.ts).
  define: { __APP_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
  plugins: [
    react(),
    // The service worker caches the app itself, so it opens with no connection.
    // API requests are never cached: data lives in the local database instead.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Scroll & Quill',
        short_name: 'Scroll & Quill',
        description: 'Read, research and write: your library and writing workspace.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f3efe6',
        theme_color: '#f3efe6',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Fonts are bundled, so the app looks the same with no connection.
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff2}'],
        // pdf.js draws original pages, which need a connection anyway (3.1).
        globIgnores: ['**/pdf-*.js', '**/pdf.worker*'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  // SQLite's WebAssembly build locates its .wasm file itself; pre-bundling breaks that.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  server: {
    port: 5173,
    // Same-origin in development too, so the session cookie and the API's
    // Origin check behave exactly as in production behind Caddy.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
});
