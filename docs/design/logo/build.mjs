// Writes the logo candidates and the page that compares them. Run: node docs/design/logo/build.mjs
// Every mark is drawn here by hand, as SVG shapes on a 512 grid. Nothing is traced and no SVG holds text.
// In an app icon the mark stays inside the middle circle of radius 205, which is what Android's crop keeps.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// The app's own colours (v2/app/styles/tokens.css).
const bg = '#f9fbf5'
const field = '#3b4a22'
const accent = '#4f6324'
const sage = '#8fa266'
const graph = '#cfe3a8'
const onField = '#f6faec'
const darkBg = '#12170d'
const darkAccent = '#b5cc8c'
const darkText = '#e8efdd'
const darkMuted = '#6d7f4c'

const line = (width) => `fill="none" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`

// Each shape takes its two colours: a = the main one, b = the second voice.
const candidates = [
  {
    id: 'a-ring',
    letter: 'A',
    name: 'Ring of two',
    idea: [
      'Two strokes close one circle: two people, one household. It is the brush ring of today’s icon, drawn with a ruler.',
      'The dot in the middle is what the two of you keep together. Nothing in it needs a name beside it.',
    ],
    icon: { ground: field, a: onField, b: graph },
    light: { a: field, b: sage },
    dark: { a: darkText, b: darkAccent },
    shape: (a, b) => `
  <path d="M374.6 191.5A135 135 0 0 1 191.5 374.6" stroke="${a}" ${line(46)}/>
  <path d="M137.4 320.5A135 135 0 0 1 320.5 137.4" stroke="${b}" ${line(46)}/>
  <circle cx="256" cy="256" r="34" fill="${a}"/>`,
  },
  {
    id: 'b-house',
    letter: 'B',
    name: 'House in balance',
    idea: [
      'A roof over an equals sign: the household, and books that come out even.',
      'Three strokes with the round ends of the app’s own icons, so it sits in the bar as if it had always been there.',
    ],
    icon: { ground: field, a: onField, b: graph },
    light: { a: field, b: accent },
    dark: { a: darkText, b: darkAccent },
    shape: (a, b) => `
  <path d="M122 242L256 128L390 242" stroke="${a}" ${line(44)}/>
  <path d="M172 310H340M172 384H340" stroke="${b}" ${line(44)}/>`,
  },
  {
    id: 'c-k',
    letter: 'C',
    name: 'The K',
    idea: [
      'A K in two parts: the upright is the margin rule of a ledger page, and the two arms lean on each other to hold it.',
      'It fits Kakei Ledger and Kakeisho alike; with a name that does not start with K it would have to go.',
    ],
    icon: { ground: bg, a: field, b: sage },
    light: { a: field, b: sage },
    dark: { a: darkText, b: darkAccent },
    shape: (a, b) => `
  <path d="M176 132V380" stroke="${a}" ${line(50)}/>
  <path d="M352 132L254 256L352 380" stroke="${b}" ${line(50)}/>`,
  },
  {
    id: 'd-leaves',
    letter: 'D',
    name: 'Two leaves',
    idea: [
      'Two leaves on one stem, which is also a book lying open: the ledger the two of you keep, and what grows from keeping it.',
      'The softest of the set, and the one that most carries the app’s green.',
    ],
    icon: { ground: field, a: onField, b: graph },
    light: { a: accent, b: sage },
    dark: { a: darkAccent, b: darkMuted },
    shape: (a, b) => `
  <path d="M244 352C244 262 196 180 104 148C92 252 148 336 244 352Z" fill="${a}"/>
  <path d="M268 352C268 262 316 180 408 148C420 252 364 336 268 352Z" fill="${b}"/>
  <path d="M256 366V404" stroke="${a}" ${line(24)}/>`,
  },
  {
    id: 'e-soroban',
    letter: 'E',
    name: 'Soroban',
    idea: [
      'The Japanese abacus, cut down to a beam and nine beads: counting done by hand, exactly, every day.',
      'It keeps the tie to kakeibo without a cat or a letter, and the beads stay apart even at 48 pixels.',
    ],
    icon: { ground: bg, a: field, b: sage },
    light: { a: field, b: sage },
    dark: { a: darkText, b: darkAccent },
    shape: (a, b) => {
      const bead = (x, y, colour) =>
        `<path d="M${x - 40} ${y}L${x - 16} ${y - 20}H${x + 16}L${x + 40} ${y}L${x + 16} ${y + 20}H${x - 16}Z" fill="${colour}" stroke="${colour}" stroke-width="12" stroke-linejoin="round"/>`
      // Beads pushed against the beam are the ones that count: they take the main colour.
      return `
  <path d="M110 204H402" stroke="${a}" ${line(22)}/>
  ${bead(156, 128, b)}${bead(256, 168, a)}${bead(356, 128, b)}
  ${bead(156, 248, a)}${bead(256, 248, a)}${bead(356, 324, b)}
  ${bead(156, 384, b)}${bead(256, 308, a)}${bead(356, 384, b)}`
    },
  },
]

const svg = (inner, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="${label}">${inner}\n</svg>\n`

const files = (c) => ({
  mark: svg(c.shape(c.light.a, c.light.b), `${c.name}, mark for light grounds`),
  'mark-dark': svg(c.shape(c.dark.a, c.dark.b), `${c.name}, mark for dark grounds`),
  mono: svg(c.shape('currentColor', 'currentColor'), `${c.name}, one colour`),
  icon: svg(
    `\n  <rect width="512" height="512" fill="${c.icon.ground}"/>${c.shape(c.icon.a, c.icon.b)}`,
    `${c.name}, app icon`,
  ),
})

for (const c of candidates) {
  mkdirSync(join(here, c.id), { recursive: true })
  for (const [name, text] of Object.entries(files(c))) writeFileSync(join(here, c.id, `${name}.svg`), text)
}

// The page. One file, no requests: the SVGs are written into it, and the wordmarks are set in Archivo,
// the app's own font (SIL Open Font License), taken from the cut-down copy in ../mobile-redesign.html.
const font = readFileSync(join(here, '..', 'mobile-redesign.html'), 'utf8').match(
  /@font-face\{font-family:ArchivoSub;[^}]*\}/,
)[0]
const names = ['Kakei Ledger', 'Kakeisho']

const section = (c) => {
  const f = files(c)
  const bare = (text) => text.replace(' role="img"', ' aria-hidden="true"').replace(/ aria-label="[^"]*"/, '')
  const tile = (shape, size, what) =>
    `<figure><span class="crop ${shape} s${size}">${bare(f.icon)}</span><figcaption>${what}</figcaption></figure>`
  const lockup = (ground, mark) =>
    names.map((n) => `<p class="lockup ${ground}">${bare(mark)}<span>${n}</span></p>`).join('\n')
  return `
<section id="${c.id}">
  <h2><span class="letter">${c.letter}</span> ${c.name}</h2>
  <p class="idea">${c.idea[0]}</p>
  <p class="idea">${c.idea[1]}</p>

  <h3>The mark alone, on light and on dark</h3>
  <div class="pair">
    <div class="ground light">${bare(f.mark)}</div>
    <div class="ground dark">${bare(f['mark-dark'])}</div>
  </div>

  <h3>As the app icon</h3>
  <div class="icons">
    ${tile('ios', 96, 'iOS')}
    ${tile('android', 96, 'Android')}
    ${tile('ios', 48, '48 px')}
    ${tile('android', 48, '48 px')}
  </div>
  <div class="icons wall">
    ${tile('ios', 96, 'on a dark screen')}
    ${tile('android', 48, '48 px')}
    ${tile('ios', 48, '48 px')}
  </div>

  <h3>One colour</h3>
  <div class="pair">
    <div class="ground light mono">${bare(f.mono)}</div>
    <div class="ground dark mono">${bare(f.mono)}</div>
  </div>

  <h3>Beside the name</h3>
  ${lockup('light', f.mark)}
  ${lockup('dark', f['mark-dark'])}

  <label class="pick"><input type="checkbox" name="pick" value="${c.letter}"> I would pick ${c.letter}, ${c.name}</label>
</section>`
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>A new logo: five candidates</title>
<!--
  Design proposal, not app code. Written by build.mjs in this folder; change that, not this file.
  One file, no requests to other hosts. Archivo: Copyright 2020 The Archivo Project Authors
  (https://github.com/Omnibus-Type/Archivo), SIL Open Font License 1.1.
-->
<style>
${font}
:root{color-scheme:light dark;--bg:${bg};--text:#1e2916;--muted:#566150;--border:#dbe4cf;--fill:#d3e4c2;--accent:${accent}}
@media (prefers-color-scheme:dark){:root{--bg:${darkBg};--text:${darkText};--muted:#a1ae90;--border:#29331f;--fill:#2c4220;--accent:${darkAccent}}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:520px;padding:20px 16px 48px;background:var(--bg);color:var(--text);font:16px/1.45 ArchivoSub,system-ui,sans-serif}
h1{font-size:26px;font-stretch:80%;font-weight:600;line-height:1.15;margin:0 0 8px}
h2{font-size:22px;font-stretch:80%;font-weight:600;margin:0 0 8px}
h3{font-size:14px;font-weight:500;color:var(--muted);margin:20px 0 8px}
p{margin:0 0 8px}
.lead{color:var(--muted)}
section{border-top:1px solid var(--border);margin-top:32px;padding-top:24px}
.letter{display:inline-block;min-width:30px;padding:0 8px;border-radius:6px;background:var(--fill);text-align:center}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ground{border-radius:6px;border:1px solid var(--border);padding:12px;display:grid;place-items:center}
.ground svg{width:100%;max-width:150px;height:auto;display:block}
.light{background:${bg};color:#1e2916}
.dark{background:${darkBg};color:${darkText}}
.mono.light{color:#000;background:#fff}
.mono.dark{color:#fff;background:#000}
.icons{display:flex;align-items:flex-end;gap:12px;padding:16px 12px 8px;border-radius:6px;border:1px solid var(--border);background:#e9eee2}
.icons.wall{background:#1b2130;margin-top:8px;color:#dfe5f0}
.icons:not(.wall){color:#1e2916}
figure{margin:0;text-align:center}
figcaption{font-size:12px;margin-top:4px}
.crop{display:block;overflow:hidden}
.crop svg{display:block;width:100%;height:100%}
.ios{border-radius:22.5%}
.android{border-radius:50%}
.s96{width:96px;height:96px}
.s48{width:48px;height:48px}
.lockup{display:flex;align-items:center;gap:10px;margin:0 0 8px;padding:10px 14px;border-radius:6px;border:1px solid var(--border);font-size:27px;font-stretch:85%;font-weight:600;letter-spacing:-.01em}
.lockup svg{width:46px;height:46px;flex:none}
.pick{display:flex;align-items:center;gap:12px;min-height:52px;margin-top:20px;padding:8px 14px;border-radius:6px;background:var(--fill);font-weight:600}
.pick input{width:24px;height:24px;accent-color:var(--accent);flex:none}
#chosen{font-weight:600}
</style>
</head>
<body>
<h1>A new logo: five candidates</h1>
<p class="lead">For the app that is called eKakeibo today. Each mark is shown alone, as the icon on a phone, in one colour, and beside the two leading names, Kakei Ledger and Kakeisho. Tick the one you would pick, or two if you are torn. Nothing in the app changes until you do.</p>
${candidates.map(section).join('\n')}

<section id="end">
  <h2>Your pick</h2>
  <p id="chosen">Nothing ticked yet.</p>
  <p class="lead">The ticks stay on this phone. Tell me the letter and that candidate becomes the app icon.</p>
  <h2>Recommendation</h2>
  <p>Take A, Ring of two: it is the only one that needs no name and no letter, keeps the ring of the icon you have now, says “two people, one household” in two strokes, and is still unmistakable at 48 pixels on a light or a dark screen. B, House in balance, is the runner-up and the plainest, but a roof over two bars can be read as an “eject” or “upload” arrow, which A cannot.</p>
</section>
<script>
const boxes = [...document.querySelectorAll('input[name=pick]')]
const chosen = document.getElementById('chosen')
const saved = (localStorage.getItem('logo-pick') || '').split(',')
const show = () => {
  const picked = boxes.filter((b) => b.checked)
  localStorage.setItem('logo-pick', picked.map((b) => b.value).join(','))
  chosen.textContent = picked.length
    ? 'You ticked ' + picked.map((b) => b.parentElement.textContent.trim().replace('I would pick ', '')).join(' and ') + '.'
    : 'Nothing ticked yet.'
}
for (const b of boxes) {
  b.checked = saved.includes(b.value)
  b.addEventListener('change', show)
}
show()
</script>
</body>
</html>
`
writeFileSync(join(here, 'index.html'), page)
