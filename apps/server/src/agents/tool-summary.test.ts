import { describe, expect, it } from 'vitest'
import { TmuxSessions } from './tmux.js'
import { platformToolName, summarizeToolInput } from './tool-summary.js'

describe('platformToolName', () => {
  it('ne reconnaît que les outils du serveur MCP de la plateforme', () => {
    expect(platformToolName('mcp__kanbrigade__update_ticket')).toBe('update_ticket')
    expect(platformToolName('kanbrigade_get_ticket')).toBe('get_ticket')
    expect(platformToolName('kanbrigade-ask_user')).toBe('ask_user')
    expect(platformToolName('mcp__github__create_pr')).toBeUndefined()
    expect(platformToolName('Read')).toBeUndefined()
  })
})

describe('summarizeToolInput', () => {
  it('résume les outils courants', () => {
    expect(summarizeToolInput('Read', { file_path: '/repo/src/App.kt' })).toBe('App.kt')
    expect(summarizeToolInput('Grep', { pattern: 'share' })).toBe('« share »')
    expect(summarizeToolInput('Bash', { command: 'ls\n  -la' })).toBe('ls -la')
  })
})

describe('TmuxSessions.sessionName', () => {
  it('produit un nom accepté par tmux', () => {
    expect(TmuxSessions.sessionName('carnet-android', 45)).toBe('kb-carnet-android-45')
  })
})
