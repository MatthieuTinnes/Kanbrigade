import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The dev DATA_DIR holds clones and worktrees of other repositories, with their own tests.
    exclude: [...configDefaults.exclude, 'data/**'],
  },
})
