import { attachmentKind, MAX_ATTACHMENT_SIZE } from '@kanbrigade/shared'

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** Reason a file cannot be attached (same rules as the server), `undefined` when it can. */
export function attachmentError(file: Pick<File, 'name' | 'size'>): string | undefined {
  if (!attachmentKind(file.name)) {
    return `Type de fichier non pris en charge : ${file.name} (images png, jpg, gif, webp ou fichiers texte)`
  }
  if (file.size > MAX_ATTACHMENT_SIZE) {
    return `Fichier trop volumineux : ${file.name} (10 Mo maximum)`
  }
  return undefined
}

/**
 * A pasted image has no meaningful name (`image.png`, or none at all):
 * it becomes `collage-<timestamp>.<ext>`.
 */
export function pastedImageName(file: Pick<File, 'name' | 'type'>, now = new Date()): string {
  if (file.name && !/^image\.[a-z]+$/i.test(file.name)) return file.name
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const ext = IMAGE_EXTENSIONS[file.type] ?? file.name.split('.').pop() ?? 'png'
  return `collage-${stamp}.${ext}`
}

/** Markdown for an attachment: an image for images, a link for text files. */
export function attachmentMarkdown(name: string, url: string): string {
  return attachmentKind(name) === 'image' ? `![${name}](${url})` : `[${name}](${url})`
}

/** A file attached before its ticket exists: its local preview URL, then its final name and URL. */
export interface AttachmentLink {
  name: string
  previewUrl: string
  finalName: string
  url: string
}

/**
 * Points the provisional links (local `blob:` previews) of the body to the uploaded attachments,
 * renaming their text when the server changed the name (`capture-1.png` for a duplicate).
 */
export function replaceAttachmentLinks(body: string, links: AttachmentLink[]): string {
  return links.reduce(
    (text, link) =>
      text
        .replaceAll(
          attachmentMarkdown(link.name, link.previewUrl),
          attachmentMarkdown(link.finalName, link.url),
        )
        .replaceAll(link.previewUrl, link.url),
    body,
  )
}
