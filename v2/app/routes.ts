import { index, route, type RouteConfig } from '@react-router/dev/routes'

// Fixed while building ("--mode sample"): holdings are only in the sample data, so the normal build has no such page.
const isSample = import.meta.env.MODE === 'sample'

export default [
  index('routes/home.tsx'),
  route('budgets', 'routes/budgets.tsx'),
  route('cash-flow', 'routes/cash-flow.tsx'),
  route('transactions', 'routes/transactions.tsx'),
  route('transfers', 'routes/transfers.tsx'),
  // Both are part of Transactions now.
  route('notes', 'routes/moved.tsx', { id: 'notes' }),
  route('ledgers', 'routes/moved.tsx', { id: 'ledgers' }),
  route('reports/:report?', 'routes/reports.tsx'),
  route('projects', 'routes/projects.tsx'),
  route('projects/:project', 'routes/project.tsx'),
  route('categories', 'routes/categories.tsx'),
  route('import', 'routes/import.tsx'),
  route('import-export', 'routes/import-export.tsx'),
  // The spreadsheet of one currency is a part of that page now.
  route('export', 'routes/moved.tsx', { id: 'export' }),
  route('category-rules', 'routes/category-rules.tsx'),
  route('more', 'routes/more.tsx'),
  route('ask', 'routes/ask.tsx'),
  ...(isSample ? [route('net-worth', 'routes/net-worth.tsx')] : []),
  // The sign-in screen of the built server, to look at: the sample data has no sign-in. Not in the normal build.
  ...(isSample ? [route('sign-in-preview', 'routes/sign-in-preview.tsx')] : []),
  route('sharing', 'routes/sharing.tsx'),
] satisfies RouteConfig
