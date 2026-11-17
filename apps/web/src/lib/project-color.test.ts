import { describe, expect, it } from 'vitest'
import { projectHues, projectStyle } from './project-color'

describe('projectHues', () => {
  it('gives the projects the series colors by order of creation', () => {
    const hues = projectHues([
      { id: 'b', createdAt: '2026-02-01' },
      { id: 'a', createdAt: '2026-01-01' },
      { id: 'c', createdAt: '2026-01-01' },
    ])
    expect([...hues]).toEqual([
      ['a', 1],
      ['c', 2],
      ['b', 3],
    ])
  })

  it('starts the series again after the seventh project', () => {
    const projects = Array.from({ length: 9 }, (_, i) => ({
      id: `p${i}`,
      createdAt: `2026-01-0${i + 1}`,
    }))
    expect(projectHues(projects).get('p7')).toBe(1)
  })
})

describe('projectStyle', () => {
  it('falls back to a neutral color for an unknown project', () => {
    expect(projectStyle(3)).toEqual({ '--project': 'var(--series-3)' })
    expect(projectStyle(undefined)).toEqual({ '--project': 'var(--subtle)' })
  })
})
