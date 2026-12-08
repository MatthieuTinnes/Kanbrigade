import type { Settings } from '@kanbrigade/shared'
import { expect, test, uniqueName } from './fixtures.js'

test.describe('application settings', () => {
  test('switches the interface to French and back', async ({ page, api }) => {
    await page.goto('/settings')
    try {
      // The language applies and saves at once.
      await page.getByRole('combobox', { name: 'Langue / Language' }).selectOption('fr')
      await expect(page.getByRole('heading', { level: 1, name: 'Réglages' })).toBeVisible()
      await expect(
        page
          .getByRole('navigation', { name: 'Navigation principale' })
          .getByRole('link', { name: 'Exécutions' }),
      ).toBeVisible()
    } finally {
      // The language is the whole server's: the other tests read the English UI.
      await api.patch('/settings', { language: 'en' })
    }
    await expect.poll(async () => (await api.get<Settings>('/settings')).language).toBe('en')
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  })

  test('the theme applies to the page and is kept', async ({ page }) => {
    await page.goto('/settings')
    const theme = page.getByRole('group', { name: 'Theme' })
    await theme.getByRole('button', { name: 'Dark' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  })

  test('saves the number of agents in parallel', async ({ page, api }) => {
    const before = (await api.get<Settings>('/settings')).parallelism
    await page.goto('/settings')
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeDisabled()
    try {
      await page.getByRole('spinbutton', { name: 'Agents in parallel' }).fill('3')
      await expect(save).toBeEnabled()
      await save.click()
      await expect(save).toBeDisabled()
      await expect.poll(async () => (await api.get<Settings>('/settings')).parallelism).toBe(3)
    } finally {
      await api.patch('/settings', { parallelism: before })
    }
  })

  test('adds and removes an MCP server', async ({ page, api }) => {
    const name = uniqueName('mcp')
    await page.goto('/settings#mcp')
    const section = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { level: 2, name: 'MCP servers' }) })
    await section.getByRole('button', { name: 'Add a server' }).click()
    await section.getByRole('textbox', { name: 'Name' }).last().fill(name)
    await section.getByRole('textbox', { name: 'URL' }).last().fill('https://mcp.example.com/mcp')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => (await api.get<Settings>('/settings')).mcpServers.map((s) => s.name))
      .toContain(name)

    await page.reload()
    await expect(section.getByRole('textbox', { name: 'Name' }).last()).toHaveValue(name)
    await section.getByRole('button', { name: 'Remove this server' }).last().click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => (await api.get<Settings>('/settings')).mcpServers.map((s) => s.name))
      .not.toContain(name)
  })

  test('creates and deletes a skill', async ({ page, api }) => {
    const name = uniqueName('skill').toLowerCase()
    await page.goto('/settings#skills')
    await page.getByRole('button', { name: 'Create a skill' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New skill' })
    await dialog
      .getByRole('textbox', { name: 'SKILL.md' })
      .fill(`---\nname: ${name}\ndescription: Writes changelogs.\n---\n# Changelog\nWrite one.\n`)
    await dialog.getByRole('button', { name: 'Create a skill' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(name).first()).toBeVisible()
    await expect
      .poll(async () => (await api.get<{ name: string }[]>('/skills')).map((s) => s.name))
      .toContain(name)

    const skill = page
      .getByText(name, { exact: true })
      .locator('xpath=ancestor::*[.//button[normalize-space()="Delete"]][1]')
    await skill.getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('alertdialog', { name: `Delete ${name}?` })
    await confirm.getByRole('button', { name: /Delete/ }).click()
    await expect
      .poll(async () => (await api.get<{ name: string }[]>('/skills')).map((s) => s.name))
      .not.toContain(name)
  })

  test('creates an agent profile from the library', async ({ page, api }) => {
    await page.goto('/settings#agents')
    await page.getByRole('button', { name: 'New profile' }).click()
    const name = page.getByRole('textbox', { name: 'Name', exact: true }).first()
    await name.fill('Docs writer')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => (await api.get<Settings>('/settings')).agentProfiles.map((p) => p.name))
      .toContain('Docs writer')
  })

  test('the platform status page measures the storage', async ({ page, api }) => {
    // Known bug: one project that failed to clone makes the scan answer 409, and the page
    // hides the error. Fixed on the branch fix/system-scan-uncloned.
    test.fail()
    const broken = await api.post<{ id: string }>('/projects', {
      repoUrl: `/does/not/${uniqueName('unscanned')}`,
    })
    await expect
      .poll(async () => (await api.get<{ status: string }>(`/projects/${broken.id}`)).status)
      .toBe('error')
    await page.goto('/system')
    await expect(page.getByRole('heading', { level: 1, name: 'System' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Storage' })).toBeVisible()
    // An earlier scan may still show: check the one this click asks for.
    const scan = page.waitForResponse((r) => r.url().endsWith('/api/system/scan'))
    await page.getByRole('button', { name: 'Measure again' }).click()
    expect((await scan).status()).toBe(200)
    await expect(page.getByRole('status')).toContainText(/Sizes measured just now/)
  })
})

test.describe('project settings', () => {
  test('adds a column to the workflow', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('workflow'))
    await page.goto(`/p/${project.id}/settings#workflow`)
    await page.getByRole('button', { name: 'Add a column' }).click()
    const editor = page.getByRole('region', { name: /New column|Column/ }).last()
    await editor.getByRole('textbox', { name: 'Name' }).fill('QA')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () =>
        (
          await api.get<{ workflow: { columns: { title: string }[] } }>(`/projects/${project.id}`)
        ).workflow.columns.map((c) => c.title),
      )
      .toContain('QA')
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('heading', { level: 2, name: 'QA', exact: true })).toBeVisible()
  })

  test('turns the automatic start on', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('autorun'))
    await page.goto(`/p/${project.id}/settings`)
    const toggle = page
      .getByRole('checkbox', {
        name: /Start the column’s agent when a ticket enters it|automatic start/i,
      })
      .first()
    await toggle.check()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => (await api.get<{ autoRun: boolean }>(`/projects/${project.id}`)).autoRun)
      .toBe(true)
  })
})
