import { expect, test, uniqueName } from './fixtures.js'

test.describe('navigation', () => {
  test('every page of the sidebar opens without error', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('nav'))
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible()

    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    const pages: [RegExp, string, RegExp][] = [
      [/^Project settings$/, 'Project settings', /\/p\/.+\/settings$/],
      [/^Conversations$/, '', /\/chat/],
      [/^Questions(, \d+ pending)?$/, 'Questions', /\/questions$/],
      [/^Runs$/, 'Runs', /\/runs$/],
      [/^Token usage and cost$/, 'Usage', /\/usage$/],
      [/^Projects, \d+$/, 'Projects', /\/projects$/],
      [/^Application settings$/, 'Settings', /\/settings$/],
      [/^Platform status$/, 'System', /\/system$/],
    ]
    for (const [link, heading, url] of pages) {
      await nav.getByRole('link', { name: link }).click()
      await expect(page).toHaveURL(url)
      await expect(
        page.getByRole('heading', { level: 1, name: heading || undefined }).first(),
      ).toBeVisible()
    }
    await nav.getByRole('link', { name: /^Board, \d+ tickets?$/ }).click()
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}$`))
  })

  test('the home page opens the last opened project', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('home'))
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible()
    await page.goto('/')
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}$`))
  })

  test('an unknown address goes back home', async ({ page }) => {
    await page.goto('/this/page/does/not/exist')
    await expect(page).not.toHaveURL(/does\/not\/exist/)
  })

  test('the sidebar collapses and expands', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('sidebar'))
    await page.goto(`/p/${project.id}`)
    await page.getByRole('button', { name: 'Collapse the menu' }).click()
    await expect(page.getByRole('button', { name: 'Expand the menu' })).toBeVisible()
    await page.getByRole('button', { name: 'Expand the menu' }).click()
    await expect(page.getByRole('button', { name: 'Collapse the menu' })).toBeVisible()
  })

  test('the API documentation is served', async ({ page }) => {
    await page.goto('/api/docs')
    await expect(page.getByText('Kanbrigade API').first()).toBeVisible()
  })
})
