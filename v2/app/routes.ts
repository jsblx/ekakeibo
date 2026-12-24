import { index, route, type RouteConfig } from '@react-router/dev/routes'

export default [
  index('routes/home.tsx'),
  route('budgets', 'routes/budgets.tsx'),
  route('cash-flow', 'routes/cash-flow.tsx'),
  route('transactions', 'routes/transactions.tsx'),
  route('notes', 'routes/notes.tsx'),
  route('sharing', 'routes/sharing.tsx'),
] satisfies RouteConfig
