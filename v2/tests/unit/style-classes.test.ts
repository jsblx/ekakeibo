import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { preprocessCSS, resolveConfig } from 'vite'
import { expect, test } from 'vitest'

// A class that its style sheet does not define is `undefined` in the page: nothing fails, the element
// only loses its look. Neither TypeScript nor the lint sees that, so it is checked here.

const app = path.resolve(import.meta.dirname, '../../app')

/**
 * Where a class name is computed, with every value it can have. A new computed name belongs here; so
 * does a new value of one of these.
 */
const COMPUTED: Record<string, string[]> = {
  'components/DataList.tsx: styles[column.phone]': ['title', 'detail', 'wide', 'value', 'action', 'hidden'],
  // Not for 'line', which looks as every row does.
  'components/MatrixTable.tsx: styles[row.type]': ['heading', 'total'],
  'components/Money.tsx: styles[tone]': ['over', 'low', 'done', 'in'],
  // Not for 'plain', which gets no class.
  'components/PaymentDrawer.tsx: styles[parts.tone]': ['low', 'over'],
  'components/budgetRows.tsx: styles[tone]': ['good', 'warning', 'bad', 'done'],
}

interface Use {
  /** The source file, under app/. */
  file: string
  /** The style sheet, under app/. */
  sheet: string
  /** The class that is taken, or else how the styles are used so that the name cannot be read off. */
  name: string
  computed: boolean
}

/** Every class that the sources under `root` take from a style sheet, under whatever name they give it. */
function classUses(root: string, files: string[]): Use[] {
  const program = ts.createProgram(
    files.map((file) => path.join(root, file)),
    // Only the names within each file are looked up, so nothing else has to be read.
    { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve, allowImportingTsExtensions: true },
  )
  const checker = program.getTypeChecker()
  return files.flatMap((file) => {
    const source = program.getSourceFile(path.join(root, file))!
    const uses: Use[] = []
    const imported = new Map<ts.Symbol, string>()
    const add = (sheet: string, name: string, computed = false) => uses.push({ file, sheet, name, computed })

    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const from = (statement.moduleSpecifier as ts.StringLiteral).text
      if (!from.endsWith('.module.css') || !statement.importClause) continue
      const sheet = path.join(path.dirname(file), from)
      const { name, namedBindings } = statement.importClause
      const whole = [name, namedBindings && ts.isNamespaceImport(namedBindings) ? namedBindings.name : undefined]
      for (const binding of whole) if (binding) imported.set(checker.getSymbolAtLocation(binding)!, sheet)
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const element of namedBindings.elements) add(sheet, (element.propertyName ?? element.name).text)
      }
    }

    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) return
      if (ts.isIdentifier(node)) {
        const { parent } = node
        const symbol =
          ts.isShorthandPropertyAssignment(parent) && parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(parent)
            : checker.getSymbolAtLocation(node)
        const sheet = symbol && imported.get(symbol)
        if (sheet) {
          if (ts.isPropertyAccessExpression(parent) && parent.expression === node) add(sheet, parent.name.text)
          else if (
            ts.isElementAccessExpression(parent) &&
            parent.expression === node &&
            ts.isStringLiteralLike(parent.argumentExpression)
          ) {
            add(sheet, parent.argumentExpression.text)
          } else if (ts.isElementAccessExpression(parent) && parent.expression === node) {
            add(sheet, parent.getText(source), true)
          } else {
            // Handed on or taken apart, where the classes can no longer be followed.
            add(sheet, parent.getText(source), true)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    return uses
  })
}

test('every class that the app takes from a style sheet is defined there', async () => {
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .sort()
  const uses = classUses(app, files)

  // As Vite, which builds the app, reads them.
  const config = await resolveConfig({ configFile: false, logLevel: 'silent' }, 'build')
  const sheets = new Map<string, Set<string>>()
  for (const sheet of new Set(uses.map((use) => use.sheet))) {
    const file = path.join(app, sheet)
    const { modules } = await preprocessCSS(readFileSync(file, 'utf8'), file, config)
    sheets.set(sheet, new Set(Object.keys(modules ?? {})))
  }

  const problems: string[] = []
  const listed = new Set<string>()
  for (const { file, sheet, name, computed } of uses) {
    const key = `${file}: ${name}`
    const names = computed ? COMPUTED[key] : [name]
    if (!names) {
      problems.push(`${key} is computed: list its values in COMPUTED`)
      continue
    }
    if (computed) listed.add(key)
    for (const wanted of names) {
      if (!sheets.get(sheet)!.has(wanted)) problems.push(`${file}: .${wanted} is not defined in ${sheet}`)
    }
  }
  for (const key of Object.keys(COMPUTED)) if (!listed.has(key)) problems.push(`${key} is listed but no longer used`)

  expect(uses.length).toBeGreaterThan(0)
  expect([...new Set(problems)]).toEqual([])
}, 30_000)
