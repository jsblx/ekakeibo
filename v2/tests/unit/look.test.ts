import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

const app = path.resolve(import.meta.dirname, '../../app')
const read = (file: string) => readFileSync(path.join(app, file), 'utf8')
const tokens = read('styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')
const styleSheets = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'))

/** The custom properties of one block of tokens.css. */
const properties = (block: string) =>
  new Map([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]))
const [lightBlock, darkBlock] = tokens.split('@media (prefers-color-scheme: dark)')
const light = properties(lightBlock!)
const dark = properties(darkBlock!.split('@media')[0]!)
const versions = [
  ['light', light],
  ['dark', new Map([...light, ...dark])],
] as const

function colour(values: Map<string, string>, name: string): number[] {
  const value = values.get(`--color-${name}`) ?? ''
  const hex = /^#([0-9a-f]{6})$/.exec(value)?.[1]
  if (hex) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const mix = /^color-mix\(in srgb, var\(--color-([\w-]+)\) (\d+)%, var\(--color-([\w-]+)\)\)$/.exec(value)
  if (!mix) throw new Error(`Cannot read the colour ${name}: "${value}"`)
  const share = Number(mix[2]) / 100
  const other = colour(values, mix[3]!)
  return colour(values, mix[1]!).map((part, i) => part * share + other[i]! * (1 - share))
}

function contrast(one: number[], other: number[]) {
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((part) => {
      const s = part / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a)
  return (high! + 0.05) / (low! + 0.05)
}

/** Each text colour with the grounds it may stand on. */
const TEXT_PAIRS: [text: string, grounds: string[]][] = [
  ['text', ['bg', 'band', 'tint', 'fill', 'over-fill']],
  ['text-muted', ['bg', 'band', 'tint', 'fill']],
  ['accent', ['bg', 'band', 'tint', 'fill']],
  ['over', ['bg', 'band', 'over-fill']],
  ['low', ['bg']],
  ['gold', ['bg']],
  ['on-accent', ['accent']],
  ['bg', ['over']], // the button that deletes
  ['on-field', ['field']],
  ['on-field-muted', ['field']],
]

test.each(versions)('text has a contrast of at least 4.5:1 in the %s version', (_, values) => {
  const faint = TEXT_PAIRS.flatMap(([text, grounds]) =>
    grounds
      .map((ground) => ({ text, ground, ratio: contrast(colour(values, text), colour(values, ground)) }))
      .filter(({ ratio }) => ratio < 4.5),
  )
  expect(faint).toEqual([])
})

test('the dark version has its own value for every plain colour', () => {
  const plain = [...light].filter(([name, value]) => name.startsWith('--color-') && value.startsWith('#'))
  expect(plain.map(([name]) => name).filter((name) => !dark.has(name))).toEqual([])
})

test('colours come only from tokens.css, and every name that is used exists', () => {
  const own = new Set(['--columns', '--count', '--cell', '--name', '--hero-room']) // set by their components
  const problems: string[] = []
  for (const file of styleSheets) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) {
      if (!light.has(name!) && !own.has(name!)) problems.push(`${file}: ${name} is not a token`)
    }
    if (file.endsWith('tokens.css')) continue
    for (const [found] of css.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|light-dark)\(/g)) {
      problems.push(`${file}: ${found}`)
    }
  }
  expect(problems).toEqual([])
})

test('the colour of the browser around the app is that of the page', () => {
  const root = read('root.tsx')
  for (const [name, values] of versions) {
    const background = values.get('--color-bg')!
    expect(root).toContain(`media="(prefers-color-scheme: ${name})" content="${background}"`)
  }
  const manifest = JSON.parse(read('../public/manifest.webmanifest')) as Record<string, string>
  expect([manifest.theme_color, manifest.background_color]).toEqual([light.get('--color-bg'), light.get('--color-bg')])
})

const fontPackage = '@fontsource-variable/archivo'
const inPackage = (file: string) => path.join(app, '../node_modules', fontPackage, file)

/** Each @font-face of a style sheet, with its file and the characters it is for. */
const fontFaces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
    body: body!,
    url: /url\(['"]?([^'")]+)/.exec(body!)?.[1] ?? '',
    range: /unicode-range:\s*([^;]+);/.exec(body!)?.[1],
  }))

test('the font comes from the pinned package, with its licence', () => {
  const faces = fontFaces(read('styles/global.css'))
  const files = faces.map((face) => face.url.replace(`${fontPackage}/`, ''))
  // A path into the package, so neither another host nor a file kept here.
  expect(faces.map((face) => face.url)).toEqual(
    ['latin-ext', 'latin', 'extra'].map((part) => `${fontPackage}/files/archivo-${part}-wdth-normal.woff2`),
  )
  const published = fontFaces(readFileSync(inPackage('wdth.css'), 'utf8'))
  faces.forEach((face, i) => {
    expect(readFileSync(inPackage(files[i]!)).subarray(0, 4).toString()).toBe('wOF2')
    // As the package says, or some characters would fall back to the font of the device.
    expect(face.range).toBe(published.find(({ url }) => url === `./${files[i]}`)!.range)
    // Semi-bold is the heaviest of the look; the package goes to 900.
    expect(face.body).toContain('font-weight: 400 600;')
    expect(face.body).toContain('font-stretch: 75% 100%;')
  })

  const { dependencies } = JSON.parse(read('../package.json')) as { dependencies: Record<string, string> }
  const version = dependencies[fontPackage]!
  expect(version).toMatch(/^\d+\.\d+\.\d+$/) // exactly this one, no range
  expect(read('../pnpm-lock.yaml')).toContain(`'${fontPackage}@${version}':\n    resolution: {integrity: sha512-`)
  expect(readFileSync(inPackage('LICENSE'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1')
})

test('no font file is kept in the repository', () => {
  const kept = ['.', '../public']
    .flatMap((folder) => readdirSync(path.join(app, folder), { recursive: true, encoding: 'utf8' }))
    .filter((file) => /\.(woff2?|ttf|otf|eot)$/i.test(file))
  expect(kept).toEqual([])
})
