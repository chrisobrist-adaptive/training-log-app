import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Adds a service worker that precaches the app shell (JS/CSS/fonts/icons)
    // so reopening the app — especially from the home-screen icon on iOS/
    // Android — loads instantly from the device instead of waiting on the
    // network, the same "feels instant" behavior other home-screen web apps
    // have. This only caches static assets, never Supabase data, so athletes
    // and the coach always see live data; `registerType: "autoUpdate"` means
    // a new deploy replaces the cached shell in the background on next visit,
    // no stale-version risk. Manifest already exists as a static file
    // (public/manifest.webmanifest, linked from index.html), so this only
    // adds the service worker on top of it rather than generating its own.
    VitePWA({
      manifest: false,
      registerType: 'autoUpdate',
      // Registered by hand in main.tsx instead (registerServiceWorker) — the
      // auto-injected registerSW.js only calls register(), so an installed
      // home-screen app never re-checked for updates or reloaded onto a new
      // deploy until it had been force-quit twice.
      injectRegister: false,
      workbox: {
        // Take over as soon as a new deploy installs (main.tsx then reloads
        // onto it) instead of waiting for every open copy of the app to close,
        // which an iPhone home-screen app may never do.
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
        // iOS launch images are fetched by iOS itself (one per device), not
        // by the page — no reason for every device to precache all of them.
        // exceljs is only loaded when a coach exports to Excel — don't make
        // every athlete's phone download it.
        globIgnores: ['splash/**', 'assets/exceljs*.js'],
        // Keep Google Fonts on the device so a cold launch doesn't wait on
        // the network for them.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-css' },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
})
