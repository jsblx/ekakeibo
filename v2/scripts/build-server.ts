import path from 'node:path'
import { build } from 'vite'

// Bundles server/main.ts and what it imports, so that a deployed server holds nothing else. Runs
// after React Router's build, which clears this folder. Packages stay in node_modules.
const root = path.resolve(import.meta.dirname, '..')
const outDir = path.resolve(root, process.env.V2_BUILD_DIR ?? 'build', 'server')

await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    ssr: 'server/main.ts',
    outDir,
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: { output: { entryFileNames: 'main.js' } },
  },
})
console.log(`Server built into ${path.relative(root, outDir)}`)
