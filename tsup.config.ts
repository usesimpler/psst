import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      react: 'src/react/index.tsx',
      devtools: 'src/devtools/index.tsx',
      protocol: 'src/protocol/index.ts',
      testing: 'src/testing/index.ts',
    },
    format: ['esm'],
    dts: true,
    splitting: true,
    treeshake: true,
    clean: true,
    target: 'es2020',
    external: ['react', 'react-dom', 'react/jsx-runtime'],
  },
  {
    entry: { cli: 'src/cli/index.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node18',
    banner: { js: '#!/usr/bin/env node' },
    external: ['typescript', '@babel/parser'],
  },
])
