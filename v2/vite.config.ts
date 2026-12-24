import { reactRouter } from '@react-router/dev/vite'
import { defineConfig } from 'vite'
import { settings } from './scripts/local-settings.ts'

export default defineConfig({
  plugins: [reactRouter()],
  // Finds all packages at the start, so that the first page load needs no reload.
  optimizeDeps: { entries: ['app/**/*.{ts,tsx}'] },
  server: {
    port: settings.webPort,
    strictPort: true,
    // xfwd passes on the address of the visitor.
    proxy: { '/api': { target: `http://127.0.0.1:${settings.apiPort}`, xfwd: true } },
  },
})
