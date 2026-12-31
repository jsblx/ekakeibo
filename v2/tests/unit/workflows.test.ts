import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'

// SECURITY TEST. It must pass before a merge; never skip or loosen it.
//
// The security tests block a merge only as required checks, and those have to report on every pull
// request: a workflow left out by a path filter never does, a job skipped by its own `if` does.

const read = (name: string) =>
  readFileSync(path.resolve(import.meta.dirname, '../../../.github/workflows', name), 'utf8')

/** The lines under `key`, up to the next line that is indented no deeper. Enough for these files. */
function section(text: string, key: string, indent: number): string {
  const lines = text.split('\n')
  const start = lines.indexOf(`${' '.repeat(indent)}${key}:`)
  if (start < 0) throw new Error(`No "${key}" at indent ${indent}.`)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.trim() !== '' && line.search(/\S/) <= indent)
  return rest.slice(0, end < 0 ? undefined : end).join('\n')
}

let dir: string | undefined
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

test('the checks with the security tests report on every pull request', () => {
  const workflow = read('v2-checks.yml')
  expect(section(section(workflow, 'on', 0), 'pull_request', 2)).not.toMatch(/paths/)
  for (const [job, name, command] of [
    ['checks', 'V2 Lint, Types & Unit Tests', 'pnpm test'],
    ['database', 'V2 Database Tests', 'pnpm test:db'],
  ] as const) {
    const lines = section(section(workflow, 'jobs', 0), job, 2).split('\n').map((line) => line.trim())
    // The branch settings know a check by this name.
    expect(lines).toContain(`name: ${name}`)
    expect(lines).toContain('needs: changes')
    // Skipped only on a clear "false", never because the detection failed.
    expect(lines).toContain("if: ${{ !cancelled() && needs.changes.outputs.v2 != 'false' }}")
    expect(lines).toContain(`run: ${command}`)
  }
})

test.each([
  ['v2/server/api.ts', 'true'],
  ['.github/workflows/v2-checks.yml', 'true'],
  ['.github/workflows/v2-e2e.yml', 'true'],
  ['v1/src/main.tsx', 'false'],
  ['README.md', 'false'],
])('a pull request that changes %s: v2=%s', (file, expected) => {
  const workflow = read('v2-checks.yml')
  // In "defaults" it would also apply to the detection, which would then look for v2/v2.
  expect(workflow).not.toMatch(/^defaults:/m)
  const changes = section(section(workflow, 'jobs', 0), 'changes', 2)
  const script = changes.split('run: |\n')[1]!.replace(/^ {10}/gm, '')

  const repository = mkdtempSync(path.join(tmpdir(), 'v2-changes-'))
  dir = repository
  const output = path.join(repository, '.git/output')
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, {
      cwd: repository,
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    })
  run('git', 'init', '--quiet')
  run('git', 'commit', '--quiet', '--allow-empty', '--message', 'base')
  mkdirSync(path.dirname(path.join(repository, file)), { recursive: true })
  writeFileSync(path.join(repository, file), 'changed\n')
  run('git', 'add', '.')
  run('git', 'commit', '--quiet', '--message', 'change')
  // As GitHub runs a step.
  run('bash', '-e', '-c', script)
  expect(readFileSync(output, 'utf8')).toBe(`v2=${expected}\n`)
})

test('v2-e2e.yml gives the tests a PostgreSQL', () => {
  const content = section(section(read('v2-e2e.yml'), 'jobs', 0), 'e2e', 2)
  expect(section(content, 'services', 4)).toContain('image: postgres:18-alpine')
  expect(section(content, 'env', 4)).toContain(
    'TEST_DATABASE_URL: postgres://postgres:throwaway@127.0.0.1:5432/postgres',
  )
})

test('v2-checks.yml runs the database tests on PostgreSQL 18 and 17, in the one job with the required name', () => {
  const content = section(section(read('v2-checks.yml'), 'jobs', 0), 'database', 2)
  expect(content).toContain('    name: V2 Database Tests\n')
  expect(content).not.toContain('strategy:')
  const services = section(content, 'services', 4)
  expect(section(services, 'postgres18', 6)).toContain("ports: ['5432:5432']")
  expect(section(services, 'postgres18', 6)).toContain('image: postgres:18-alpine')
  expect(section(services, 'postgres17', 6)).toContain("ports: ['5417:5432']")
  expect(section(services, 'postgres17', 6)).toContain('image: postgres:17-alpine')
  const steps = section(content, 'steps', 4)
  for (const [version, port] of [[18, 5432], [17, 5417]]) {
    expect(steps).toContain(
      `      - name: Database tests on PostgreSQL ${version}\n        run: pnpm test:db\n        env:\n` +
        `          TEST_DATABASE_URL: postgres://postgres:throwaway@127.0.0.1:${port}/postgres\n`,
    )
  }
})
