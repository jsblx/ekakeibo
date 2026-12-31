import { reactRouter } from '@react-router/dev/vite'
import { defineConfig } from 'vite'
import { settings } from './scripts/local-settings.ts'

export default defineConfig({
  plugins: [reactRouter()],
  // One style sheet, there from the start. With one per page, a page was drawn before its styles had
  // loaded, and flickered on every move between pages.
  build: { cssCodeSplit: false },
  // Finds all packages at the start, so that the first page load needs no reload.
  optimizeDeps: { entries: ['app/**/*.{ts,tsx}'] },
  server: {
    port: settings.webPort,
    strictPort: true,
    // xfwd passes on the address of the visitor.
    proxy: { '/api': { target: `http://127.0.0.1:${settings.apiPort}`, xfwd: true } },
  },
})
