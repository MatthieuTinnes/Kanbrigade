import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  clean: true,
  sourcemap: true,
  // Le paquet partagé est publié en source TypeScript : on l'embarque dans le bundle.
  noExternal: [/^@kanbrigade\//],
})
