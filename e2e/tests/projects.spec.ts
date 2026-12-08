import type { Project } from '@kanbrigade/shared'
import { createRepo, expect, test, uniqueName } from './fixtures.js'

test.describe('projects', () => {
  test('creates a project from a repository with the wizard', async ({ page, api }) => {
    // The project is named after the repository: a new one for each run.
    const repo = createRepo(uniqueName('wizard'))
    await page.goto('/projects/new')
    await expect(page.getByRole('button', { name: 'Clone and create the board' })).toBeDisabled()

    await page.getByRole('textbox', { name: 'Repository URL' }).fill(repo)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('Step 2 of 4')).toBeVisible()
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('Step 3 of 4')).toBeVisible()
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('Step 4 of 4')).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByText('Step 3 of 4')).toBeVisible()

    await page.getByRole('button', { name: 'Clone and create the board' }).click()
    // The board of the new project, named after the repository.
    await expect(page).toHaveURL(/\/p\/[^/]+$/)
    await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible()
    for (const column of ['Backlog', 'Spec', 'Ready', 'Dev', 'Review', 'Done']) {
      await expect(page.getByRole('heading', { name: column, level: 2, exact: true })).toBeVisible()
    }
    const id = page.url().split('/p/')[1]!
    const project = await api.get<Project>(`/projects/${id}`)
    expect(project).toMatchObject({ repoUrl: repo, status: 'ready', defaultBranch: 'main' })
  })

  test('shows the clone error of a repository that does not exist', async ({ page }) => {
    const missing = `/does/not/${uniqueName('missing')}`
    await page.goto('/projects/new')
    await page.getByRole('textbox', { name: 'Repository URL' }).fill(missing)
    await page.getByRole('button', { name: 'Clone and create the board' }).click()
    await expect(page).toHaveURL(/\/p\/missing-/)
    // Reloaded: the live update of the board is the next test's.
    await page.reload()
    await expect(page.getByText(/does not exist/).first()).toBeVisible()
  })

  // Known bug, about one run in two: the project list fetched after the creation overwrites
  // the clone error the WebSocket brought. Fixed on the branch fix/project-status-race.
  test.fixme('the board shows the clone error without reload', async ({ page }) => {
    const missing = `/does/not/${uniqueName('live-missing')}`
    await page.goto('/projects/new')
    await page.getByRole('textbox', { name: 'Repository URL' }).fill(missing)
    await page.getByRole('button', { name: 'Clone and create the board' }).click()
    await expect(page.getByText(/does not exist/).first()).toBeVisible()
  })

  test('refuses a second project with the same name', async ({ page, api }) => {
    const repo = createRepo(uniqueName('twice'))
    await api.post('/projects', { repoUrl: repo })
    await page.goto('/projects/new')
    await page.getByRole('textbox', { name: 'Repository URL' }).fill(repo)
    await page.getByRole('button', { name: 'Clone and create the board' }).click()
    await expect(page.getByText(/already exists/)).toBeVisible()
    await expect(page).toHaveURL(/\/projects\/new$/)
  })

  test('lists the projects and opens their board', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('listed'))
    await page.goto('/projects')
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
    await page.getByRole('link', { name: project.name }).first().click()
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}`))
  })

  test('switches between projects from the sidebar', async ({ page, api }) => {
    const first = await api.createProject(uniqueName('first'))
    const second = await api.createProject(uniqueName('second'))
    await page.goto(`/p/${first.id}`)
    await page.getByRole('button', { name: new RegExp(`^${first.name}`) }).click()
    await page
      .getByRole('option', { name: new RegExp(second.name) })
      .or(page.getByRole('menuitem', { name: new RegExp(second.name) }))
      .or(page.getByRole('link', { name: new RegExp(second.name) }))
      .first()
      .click()
    await expect(page).toHaveURL(new RegExp(`/p/${second.id}`))
  })

  test('renames a project in its settings', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('rename'))
    await page.goto(`/p/${project.id}/settings`)
    const name = page.getByRole('textbox', { name: 'Project name' })
    await expect(name).toHaveValue(project.name)
    await name.fill(`${project.name} renamed`)
    await page.getByRole('button', { name: 'Save' }).first().click()
    await expect
      .poll(async () => (await api.get<Project>(`/projects/${project.id}`)).name)
      .toBe(`${project.name} renamed`)
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue(
      `${project.name} renamed`,
    )
  })

  test('deletes a project', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('delete'))
    await page.goto(`/p/${project.id}/settings`)
    await page.getByRole('button', { name: 'Delete the project…' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Delete the project?' })
    await expect(dialog).toContainText(project.name)
    await dialog.getByRole('button', { name: 'Delete the project' }).click()
    await expect(page).not.toHaveURL(new RegExp(`/p/${project.id}`))
    const response = await page.request.get(`/api/projects/${project.id}`)
    expect(response.status()).toBe(404)
  })
})
