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

describe('ProjectPreview files', () => {
  const parse = (...paths: string[]) =>
    ProjectPreview.safeParse({
      ...DEFAULT_PROJECT_PREVIEW,
      files: paths.map((path) => ({ path, content: 'A=1' })),
    })

  it('defaults to no file', () => {
    const stored: Record<string, unknown> = { ...DEFAULT_PROJECT_PREVIEW }
    delete stored.files
    expect(ProjectPreview.parse(stored).files).toEqual([])
  })

  it('takes files anywhere under the repository root', () => {
    expect(parse('.env', ' apps/api/.env.local ').data?.files.map((f) => f.path)).toEqual([
      '.env',
      'apps/api/.env.local',
    ])
  })

  it('refuses paths outside the repository, folders, the .git folder and duplicates', () => {
    const error = (...paths: string[]) => parse(...paths).error?.issues[0]?.message
    expect(error('/etc/passwd')).toBe('previewPathInvalid')
    expect(error('../other/.env')).toBe('previewPathInvalid')
    expect(error('')).toBe('previewFilePathExpected')
    expect(error('apps/')).toBe('previewFilePathExpected')
    expect(error('.git/hooks/pre-commit')).toBe('previewFileInGit')
    expect(error('.env', '.env')).toBe('previewFilesDuplicate')
  })
})
