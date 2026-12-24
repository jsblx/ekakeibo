import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

// React Router writes index.html at the very end of its build, so this runs as a step after it.
const root = path.resolve(import.meta.dirname, '..')
const clientDir = path.resolve(root, process.env.V2_BUILD_DIR ?? 'build', 'client')
const template = await readFile(path.join(root, 'service-worker/sw.js'), 'utf8')

const entries = await readdir(clientDir, { recursive: true, withFileTypes: true })
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(clientDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  .filter((file) => file !== 'sw.js' && !file.startsWith('.'))
  .sort()
if (!files.includes('index.html')) throw new Error('index.html is missing in the built client.')

// Any changed byte gives a new version, and with it the update prompt.
const hash = createHash('sha256').update(template)
for (const file of files) hash.update(file).update(await readFile(path.join(clientDir, file)))
const version = hash.digest('hex').slice(0, 16)

const output = template
  .replace("'__VERSION__'", JSON.stringify(version))
  .replace("['__FILES__']", JSON.stringify(files.map((file) => `/${file}`)))
if (output.includes('__VERSION__') || output.includes('__FILES__')) {
  throw new Error('service-worker/sw.js no longer has the two placeholders.')
}
await writeFile(path.join(clientDir, 'sw.js'), output)
console.log(`Service worker ${version} with ${files.length} files`)
