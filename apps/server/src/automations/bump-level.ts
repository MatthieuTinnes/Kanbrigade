import type { BumpLevel } from '@kanbrigade/shared'

const LEVELS: readonly BumpLevel[] = ['patch', 'minor', 'major']

/** `from 1.2.3 to 1.3.0`: Dependabot's title, and each `Updates \`x\` from A to B` of a group. */
const FROM_TO = /\bfrom\s+`?v?(\d[\w.+-]*)`?\s+to\s+`?v?(\d[\w.+-]*)/gi
/** `` `1.2.3` -> `1.3.0` ``: the table of Renovate's body. */
const ARROW = /`v?(\d[\w.+-]*)`\s*(?:->|→)\s*`v?(\d[\w.+-]*)`/g

function numbers(version: string): number[] {
  return version
    .replace(/\.+$/, '')
    .split(/[-+]/)[0]!
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((n) => (Number.isFinite(n) ? n : 0))
}

/** Level of one bump; in `0.x`, a minor bump breaks like a major. */
function levelOf(from: string, to: string): BumpLevel {
  const [a0 = 0, a1 = 0] = numbers(from)
  const [b0 = 0, b1 = 0] = numbers(to)
  if (a0 !== b0) return 'major'
  if (a1 !== b1) return a0 === 0 ? 'major' : 'minor'
  return 'patch'
}

/**
 * Level of a dependency pull request (Dependabot, Renovate): the strongest of the bumps its title
 * and body list. Nothing readable: `major`, the careful choice.
 */
export function bumpLevel(title: string, body: string): BumpLevel {
  const text = `${title}\n${body}`
  const pairs = [...text.matchAll(FROM_TO), ...text.matchAll(ARROW)].map((m) => [m[1]!, m[2]!])
  if (!pairs.length) return 'major'
  return pairs
    .map(([from, to]) => levelOf(from!, to!))
    .reduce((a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a), 'patch' as BumpLevel)
}
