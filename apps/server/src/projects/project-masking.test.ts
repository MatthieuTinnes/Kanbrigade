import { DEFAULT_PROJECT_PREVIEW, SECRET_MASK, type Project } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { maskProject, unmaskPreview } from './project-service.js'

const preview = {
  ...DEFAULT_PROJECT_PREVIEW,
  files: [
    { path: '.env', content: 'DATABASE_URL=postgres://secret\n' },
    { path: 'apps/web/.env.local', content: '' },
  ],
}

describe('preview files masking', () => {
  it('masks the content of the preview files on the way out', () => {
    const project = { id: 'p', preview } as Project
    expect(maskProject(project).preview.files).toEqual([
      { path: '.env', content: SECRET_MASK },
      { path: 'apps/web/.env.local', content: '' },
    ])
    // The stored project is left untouched.
    expect(project.preview.files[0]!.content).toBe('DATABASE_URL=postgres://secret\n')
  })

  it('keeps the stored content of a file sent back masked', () => {
    const saved = unmaskPreview(
      {
        ...preview,
        files: [
          { path: '.env', content: SECRET_MASK },
          { path: 'apps/web/.env.local', content: 'VITE_API=/api\n' },
          { path: 'new/.env', content: SECRET_MASK },
        ],
      },
      preview,
    )
    expect(saved.files).toEqual([
      { path: '.env', content: 'DATABASE_URL=postgres://secret\n' },
      { path: 'apps/web/.env.local', content: 'VITE_API=/api\n' },
      { path: 'new/.env', content: '' },
    ])
  })
})
