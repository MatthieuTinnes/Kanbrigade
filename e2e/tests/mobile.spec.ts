import { expect, test, uniqueName } from './fixtures.js'

/** The PWA on a phone: its own navigation and one column of the board at a time. */
test.describe('mobile', () => {
  test('shows one column at a time with tabs', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('mobile'))
    await api.createTicket(project.id, 'Phone ticket')
    await api.createTicket(project.id, 'Ready on the phone', '', 'ready')
    await page.goto(`/p/${project.id}`)
    const tabs = page.getByRole('tablist', { name: 'Columns' })
    // The board opens on the first step after the entry column.
    await expect(tabs.getByRole('tab', { name: 'Spec 0' })).toHaveAttribute('aria-selected', 'true')
    await tabs.getByRole('tab', { name: 'Backlog 1' }).click()
    await expect(page.getByRole('link', { name: 'Phone ticket' })).toBeVisible()
    await tabs.getByRole('tab', { name: /Ready/ }).click()
    await expect(page.getByRole('link', { name: 'Ready on the phone' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Phone ticket' })).toBeHidden()
  })

  test('navigates with the mobile navigation', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('mobilenav'))
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden()
    const nav = page.getByRole('navigation', { name: 'Navigation', exact: true })
    await nav.getByRole('link', { name: 'Runs' }).click()
    await expect(page).toHaveURL(/\/runs$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  })

  test('reaches the automations from the project', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('mobileauto'))
    await page.goto('/projects')
    await page.getByRole('link', { name: `Automations of ${project.name}` }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible()
  })

  test('reaches the automations of every project, one tab at a time', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('mobileall'))
    await api.post(`/projects/${project.id}/automations`, {
      name: 'Weekly look',
      trigger: { type: 'schedule' },
      actions: [{ type: 'agent' }],
    })
    await page.goto('/projects')
    await page.getByRole('link', { name: /^Automations of every project/ }).click()
    const group = page.getByRole('article', { name: project.name, exact: true })
    await expect(page.getByRole('heading', { name: 'Next dates' })).toBeVisible()
    await expect(group).toHaveCount(0)
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    await expect(group).toContainText('Weekly look')
  })

  test('opens a ticket and answers a question on the phone', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('mobileask'))
    const ticket = await api.createTicket(project.id, 'Phone question [ask]')
    await api.startRun(project.id, ticket.id, 'spec')
    await api.waitForRun(project.id, ticket.id, 'waiting_input')
    await page.goto('/questions')
    await page.getByRole('radio', { name: 'SQLite' }).check()
    await page.getByRole('button', { name: 'Send to the agent' }).click()
    await api.waitForRun(project.id, ticket.id, 'succeeded')
  })
})
