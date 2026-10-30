import { MAX_ATTACHMENT_SIZE } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { attachmentError, attachmentMarkdown, pastedImageName } from './attachments'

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
