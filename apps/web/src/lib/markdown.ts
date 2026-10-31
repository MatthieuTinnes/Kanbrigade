import DOMPurify from 'dompurify'
import { marked } from 'marked'

marked.setOptions({ gfm: true, breaks: false })

/**
 * DOMPurify's default URI rule, plus `blob:`: files attached before their ticket exists are
 * previewed through local object URLs.
 */
const ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

/** Rend du markdown en HTML nettoyé (le contenu vient des agents et des utilisateurs). */
export function renderMarkdown(source: string): string {
  return DOMPurify.sanitize(marked.parse(source, { async: false }), { ALLOWED_URI_REGEXP })
}
