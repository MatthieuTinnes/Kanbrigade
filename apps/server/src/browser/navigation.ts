import { isIP } from 'node:net'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1?\]|0\.0\.0\.0)$/i

/**
 * Whether the preview's browser may send this request. It runs inside Kanbrigade's container,
 * where Kanbrigade's own port (its API) and the other containers are reachable without the
 * reverse proxy's authentication. So it reaches the local ports of the apps (a dev server and
 * its API) and public sites (an OAuth login, a CDN), but neither `serverPort` nor private
 * addresses: private and link-local IPs, and names without a dot (Docker service names).
 */
export function isAllowedRequest(url: string, serverPort: number): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'about:' || parsed.protocol === 'data:' || parsed.protocol === 'blob:') {
    return true
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  const host = parsed.hostname.toLowerCase()
  if (LOOPBACK.test(host)) {
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80))
    return port !== serverPort
  }
  const ip = host.replace(/^\[|\]$/g, '')
  if (isIP(ip)) return !isPrivateIp(ip)
  return host.includes('.') && !host.endsWith('.local') && !host.endsWith('.internal')
}

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number]
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && b === 168)
    )
  }
  const lower = ip.toLowerCase()
  // IPv4-mapped address, that URL writes in hexadecimal: `[::ffff:a00:1]` is 10.0.0.1.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (mapped) {
    const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)]
    return isPrivateIp(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }
  return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower)
}
