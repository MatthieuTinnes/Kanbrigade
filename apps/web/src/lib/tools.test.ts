import type { DevTool, ForgeCli, ForgeTokenStatus, Harness } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  devToolItem,
  forgeCliItem,
  harnessItem,
  type TerminalLogin,
} from './tools'

const login = {} as TerminalLogin

describe('devToolItem', () => {
  it('offers the update of a tool Kanbrigade installed', () => {
    const item = devToolItem({
      id: 'mise',
      status: 'ready',
      version: '2026.1.0',
      targetVersion: '2026.10.0',
      system: false,
    })
    expect(item).toMatchObject({ key: 'mise', avatar: 'mi', updatable: true, removable: true })
    expect(item.details).toMatch(/^mise v2026\.1\.0 · /)
  })

  it('says that a failed update left the previous version in place', () => {
    const tool: DevTool = {
      id: 'mise',
      status: 'ready',
      version: '2026.1.0',
      targetVersion: '2026.10.0',
      system: false,
      error: 'HTTP 404',
    }
    expect(devToolItem(tool)).toMatchObject({
      updatable: true,
      error: 'Échec de la mise à jour, la version précédente reste en place : HTTP 404',
    })
    // A failed first installation: the error alone.
    const absent = { ...tool, status: 'error' as const, version: undefined }
    expect(devToolItem(absent).error).toBe('HTTP 404')
  })

  it('shows what an installed tool takes on the disk', () => {
    const item = devToolItem({
      id: 'android-sdk',
      status: 'ready',
      version: '22.0 · JDK 17.0.20.1+1',
      targetVersion: '22.0 · JDK 17.0.20.1+1',
      system: false,
      sizeBytes: 2_430_000_000,
    })
    expect(item.details).toMatch(/^sdkmanager v22\.0 · JDK 17\.0\.20\.1\+1 · 2\.4 Go · /)
  })

  it('warns about a tool on the server older than the tested version', () => {
    const tool: DevTool = {
      id: 'mise',
      status: 'ready',
      version: '2025.1.0',
      targetVersion: '2026.10.0',
      system: true,
    }
    expect(devToolItem(tool).notice).toBe(
      'Plus ancien que la v2026.10.0, celle que Kanbrigade installe et avec laquelle il est testé',
    )
    expect(devToolItem({ ...tool, version: '2026.11.4' }).notice).toBeUndefined()
  })

  it('leaves a tool already on the server alone', () => {
    const item = devToolItem({
      id: 'chromium',
      status: 'ready',
      version: '140.0.0.1',
      targetVersion: '156.0.8078.80',
      system: true,
    })
    expect(item).toMatchObject({ updatable: false, removable: false })
    expect(item.details).toContain('(déjà présent sur le serveur)')
  })
})

describe('forgeCliItem', () => {
  const cli: ForgeCli = {
    forge: 'github',
    status: 'ready',
    version: '2.102.0',
    targetVersion: '2.102.0',
    system: false,
  }
  const token = (state: ForgeTokenStatus['cli']): ForgeTokenStatus => ({
    forge: 'github',
    ok: true,
    cli: state,
    cliHost: 'github.com',
  })

  it('shows the connection of an installed CLI', () => {
    expect(forgeCliItem(cli, token('connected'), login)).toMatchObject({
      details: 'gh v2.102.0 · github.com · les agents ouvrent les PR avec ce compte',
      chip: { label: 'Connecté', class: 'chip-ok' },
      login: { label: 'Reconnecter', primary: false },
    })
    expect(forgeCliItem(cli, token('disconnected'), login)).toMatchObject({
      chip: { label: 'Non connecté' },
      login: { label: 'Se connecter', primary: true },
    })
  })

  it('offers no login before the installation', () => {
    const item = forgeCliItem({ ...cli, status: 'absent', version: undefined }, undefined, login)
    expect(item).toMatchObject({ details: 'gh v2.102.0', chip: { label: 'Non installé' } })
    expect(item.login).toBeUndefined()
  })
})

describe('compareVersions', () => {
  it('compares the leading numbers', () => {
    expect(compareVersions('2.9.0', '2.10.0')).toBe(-1)
    expect(compareVersions('156.0.8078.80', '156.0.8078.80')).toBe(0)
    expect(compareVersions('22.0', '22.0 · JDK 17.0.20.1+1')).toBe(0)
    expect(compareVersions('23', '22.0.1')).toBe(1)
    expect(compareVersions('?', '22.0')).toBeUndefined()
  })
})

describe('harnessItem', () => {
  const harness: Harness = {
    id: 'claude',
    status: 'ready',
    version: '2.1.303',
    targetVersion: '2.1.318',
    sizeBytes: 230_000_000,
  }

  it('shows the size, the login and the update of an installed harness', () => {
    expect(harnessItem(harness, { authenticated: true, models: [] }, login)).toMatchObject({
      key: 'claude',
      avatar: 'C',
      name: 'Claude Code',
      details: 'v2.1.303 · 230 Mo · connecté',
      updatable: true,
      removable: true,
      login: { label: 'Se connecter', primary: false },
      confirmUninstall: { title: 'Désinstaller Claude Code ?' },
    })
  })

  it('offers the pinned version before the installation', () => {
    const item = harnessItem({ ...harness, status: 'absent', version: undefined }, undefined, login)
    expect(item).toMatchObject({ details: 'v2.1.318', updatable: false, removable: false })
    expect(item.login).toBeUndefined()
  })
})
