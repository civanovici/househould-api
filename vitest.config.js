import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    exclude: [
      'references/**',
      '**/node_modules/**',
    ],
    env: {
      HOUSEHOLD_TOKEN_MIRA: process.env.HOUSEHOLD_TOKEN_MIRA ?? 'test-token-mira',
      HOUSEHOLD_TOKEN_ORI:  process.env.HOUSEHOLD_TOKEN_ORI  ?? 'test-token-ori',
    },
  },
})
