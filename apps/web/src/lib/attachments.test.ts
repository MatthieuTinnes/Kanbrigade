import { MAX_ATTACHMENT_SIZE } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import {
  attachmentError,
  attachmentMarkdown,
  pastedImageName,
  replaceAttachmentLinks,
} from './attachments'

describe('attachmentError', () => {
  it('refuses other types and files over 10 MB', () => {
    expect(attachmentError({ name: 'capture.png', size: 10 })).toBeUndefined()
    expect(attachmentError({ name: 'logo.svg', size: 10 })).toContain('non pris en charge')
    expect(attachmentError({ name: 'big.log', size: MAX_ATTACHMENT_SIZE + 1 })).toContain(
      '10 Mo maximum',
    )
  })
})

describe('pastedImageName', () => {
  const now = new Date(2026, 9, 30, 9, 5, 7)

  it('renames pasted images without a meaningful name', () => {
    expect(pastedImageName({ name: 'image.png', type: 'image/png' }, now)).toBe(
      'collage-20261030-090507.png',
    )
    expect(pastedImageName({ name: '', type: 'image/jpeg' }, now)).toBe(
      'collage-20261030-090507.jpg',
    )
    expect(pastedImageName({ name: 'maquette.png', type: 'image/png' }, now)).toBe('maquette.png')
  })
})

describe('attachmentMarkdown', () => {
  it('inserts an image for images and a link for text files', () => {
    expect(attachmentMarkdown('a.png', '/api/x/a.png')).toBe('![a.png](/api/x/a.png)')
    expect(attachmentMarkdown('a.log', '/api/x/a.log')).toBe('[a.log](/api/x/a.log)')
  })
})

describe('replaceAttachmentLinks', () => {
  const blob = (n: number) => `blob:http://localhost/${n}`

  it('points provisional links to the uploaded attachments, under their final names', () => {
    const body = `Avant\n\n![a.png](${blob(1)})\n![a.png](${blob(2)})\n[notes.md](${blob(3)})`
    expect(
      replaceAttachmentLinks(body, [
        { name: 'a.png', previewUrl: blob(1), finalName: 'a.png', url: '/api/t/a.png' },
        { name: 'a.png', previewUrl: blob(2), finalName: 'a-1.png', url: '/api/t/a-1.png' },
        { name: 'notes.md', previewUrl: blob(3), finalName: 'notes.md', url: '/api/t/notes.md' },
      ]),
    ).toBe(
      'Avant\n\n![a.png](/api/t/a.png)\n![a-1.png](/api/t/a-1.png)\n[notes.md](/api/t/notes.md)',
    )
  })

  it('also replaces a preview URL whose link text was edited', () => {
    expect(
      replaceAttachmentLinks(`![maquette](${blob(1)})`, [
        { name: 'a.png', previewUrl: blob(1), finalName: 'a-1.png', url: '/api/t/a-1.png' },
      ]),
    ).toBe('![maquette](/api/t/a-1.png)')
  })

  it('leaves a body without provisional links unchanged', () => {
    expect(replaceAttachmentLinks('Rien à remplacer', [])).toBe('Rien à remplacer')
  })
})
