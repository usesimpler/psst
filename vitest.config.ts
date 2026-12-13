import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      { find: '@usesimpler/psst/protocol', replacement: src('protocol/index.ts') },
      { find: '@usesimpler/psst/testing', replacement: src('testing/index.ts') },
      { find: '@usesimpler/psst/react', replacement: src('react/index.tsx') },
      { find: /^@usesimpler\/psst$/, replacement: src('index.ts') },
    ],
  },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'] },
})
