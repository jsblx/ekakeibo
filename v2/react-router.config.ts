import type { Config } from '@react-router/dev/config'

export default {
  // Client rendered: the build is static files plus index.html, and all data comes from /api.
  ssr: false,
} satisfies Config
