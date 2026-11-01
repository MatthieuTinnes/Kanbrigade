import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  clean: true,
  sourcemap: true,
  // The shared package is published as TypeScript source: bundle it.
  noExternal: [/^@kanbrigade\//],
})
