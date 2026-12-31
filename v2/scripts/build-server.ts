import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { build } from 'vite'

// Bundles server/main.ts and what it imports, so that a deployed server holds nothing else. Runs
// after React Router's build, which clears this folder. Packages stay in node_modules.
const root = path.resolve(import.meta.dirname, '..')
const outDir = path.resolve(root, process.env.V2_BUILD_DIR ?? 'build', 'server')

/** The commit that /api/health names: given by whoever builds, else asked of git. */
function appCommit() {
  if (process.env.APP_COMMIT) return process.env.APP_COMMIT
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return 'unknown'
  }
}

await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  define: { __APP_COMMIT__: JSON.stringify(appCommit()) },
  build: {
    ssr: 'server/main.ts',
    outDir,
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: { output: { entryFileNames: 'main.js' } },
  },
})
console.log(`Server built into ${path.relative(root, outDir)}`)
