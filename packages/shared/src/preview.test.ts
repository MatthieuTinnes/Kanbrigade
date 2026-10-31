import { describe, expect, it } from 'vitest'
import { DEFAULT_PROJECT_PREVIEW, ProjectPreview } from './preview.js'

describe('ProjectPreview', () => {
  const parse = (root: string) => ProjectPreview.safeParse({ ...DEFAULT_PROJECT_PREVIEW, root })

  it('takes a folder of the repository', () => {
    expect(parse('').success).toBe(true)
    expect(parse(' apps/web ').data?.root).toBe('apps/web')
  })

  it('refuses a folder outside the repository', () => {
    expect(parse('/etc').success).toBe(false)
    expect(parse('../autre-projet').success).toBe(false)
    expect(parse('apps/../../x').success).toBe(false)
  })
})
