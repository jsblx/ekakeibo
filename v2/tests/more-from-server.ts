import { createServerSource } from '../app/data/server-source.ts'
import type { DataSource } from '../app/data/types.ts'

/** What the pages behind More ask for. */
export const MORE_METHODS = [
  'listCategoryDetails',
  'getReport',
  'listProjects',
  'listProjectEntries',
  'listAccountDetails',
  'listGroups',
  'listInvitations',
  'reviewImport',
  'listImports',
  'listCategoryRules',
  'listRuleSuggestions',
  'listTransferCandidates',
  'listTransferSuggestions',
  'getSplit',
  'getLooseEntry',
  'getSharedPayment',
  'change',
  'signOut',
  'exportFile',
  'exportWhole',
  'checkWholeImport',
  'importWhole',
] as const satisfies (keyof DataSource)[]

const made = new WeakMap<object, DataSource>()
const NONE = {}

/**
 * The source of a test, with what the pages behind More ask for sent to the server, where the `fetch`
 * of the test answers it. The same source gives the same object, so that nothing is drawn again for it.
 */
export function moreFromServer(source: Partial<DataSource> = NONE): DataSource {
  const server: Record<string, unknown> = { ...createServerSource() }
  const both = made.get(source) ?? ({
    ...source,
    ...Object.fromEntries(MORE_METHODS.map((name) => [name, server[name]])),
  } as DataSource)
  made.set(source, both)
  return both
}
