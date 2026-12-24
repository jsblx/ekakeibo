import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.{ts,tsx}'] } },
      // Needs a running PostgreSQL. Kept apart so that a missing database fails, never skips.
      { test: { name: 'db', include: ['tests/db/**/*.test.ts'] } },
    ],
  },
})
