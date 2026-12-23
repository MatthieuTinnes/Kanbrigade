import type { APIRequestContext } from '@playwright/test'
import { expect, test, uniqueName } from './fixtures.js'

const REPO = 'demo'
const GITHUB = { repoUrl: `https://github.com/e2e/${REPO}.git` }
/** The tests share the repository of the fake forge: each one has its own numbers. */
const uniqueNumber = () => Math.floor(Math.random() * 1_000_000) + 1000

async function onForge(request: APIRequestContext, data: object) {
  expect((await request.put(`/e2e/forge/${REPO}`, { data })).status()).toBe(204)
}

test.describe('automations', () => {
  test('fills the form from a template, and turns a labelled issue into a ticket', async ({
    page,
    api,
    request,
  }) => {
    const project = await api.createProject(uniqueName('issue'), GITHUB)
    await page.goto(`/p/${project.id}`)
    await page.getByRole('link', { name: 'Automations', exact: true }).click()
    await page.getByRole('link', { name: /^Answer an issue/ }).click()
    await expect(page.getByLabel('Name')).toHaveValue('Answer an issue')
    await expect(page.getByRole('status').first()).toContainText(
      'When the label “kanbrigade” is set on an issue',
    )
    // The board does the work: neither the profile nor the result is asked.
    await expect(page.getByLabel('Agent profile')).toHaveCount(0)
    await page.getByLabel('Column', { exact: true }).selectOption({ label: 'Backlog' })
    await expect(page.getByText('The ticket will wait in this column.')).toBeVisible()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()

    const number = uniqueNumber()
    const title = `Crash on empty list ${number}`
    await onForge(request, { issue: { number, title, labels: ['kanbrigade'] } })
    await page.getByRole('link', { name: 'Automations' }).last().click()
    await page.getByRole('button', { name: 'Check now' }).click()
    const journal = page.getByRole('region', { name: 'Journal' })
    await expect(journal.getByRole('listitem').filter({ hasText: title })).toContainText('Done')
    await journal.getByRole('link', { name: title }).click()
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
    await page.getByRole('link', { name: /^Ticket #/ }).click()
    await expect(page.getByRole('region', { name: 'Description' })).toContainText(
      'Handle this issue',
    )
  })

  test('only offers what can be combined, and refuses what is not safe', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('form'), GITHUB)
    await page.goto(`/p/${project.id}/automations/new`)
    const save = page.getByRole('button', { name: 'Save' })
    await expect(save).toBeDisabled()
    await page.getByLabel('Name').fill('Repair')
    await expect(save).toBeEnabled()

    await expect(page.getByRole('radio', { name: /^Merge the pull request/ })).toBeDisabled()
    await page.getByRole('radio', { name: /^CI finished/ }).check()
    await expect(page.getByRole('radio', { name: /^Merge the pull request/ })).toBeDisabled()
    await page.getByLabel('Result of the CI').selectOption('success')
    const merge = page.getByRole('radio', { name: /^Merge the pull request/ })
    await merge.check()
    // What a trigger rules out comes back with the one it was chosen for.
    await page.getByRole('radio', { name: /^Schedule/ }).check()
    await expect(merge).not.toBeChecked()
    await page.getByRole('radio', { name: /^CI finished/ }).check()
    await expect(merge).toBeChecked()
    await page.getByLabel('Result of the CI').selectOption('failure')
    await expect(merge).not.toBeChecked()
    await page.getByLabel('Result of the CI').selectOption('success')
    await expect(merge).toBeChecked()
    await expect(page.getByRole('radio', { name: /^Create it right away/ })).toBeDisabled()

    // Without authors, anyone may trigger it: the merge always needs an approval.
    const never = page.getByRole('radio', { name: /^Never/ })
    await expect(never).toBeDisabled()
    const authors = page.getByRole('textbox', { name: 'Authors', exact: true })
    await authors.fill('alice')
    await authors.press('Enter')
    await never.check()
    await expect(save).toBeEnabled()
    await page.getByRole('button', { name: 'Remove alice' }).click()
    await expect(page.getByRole('alert')).toContainText('every merge needs an approval')
    await expect(save).toBeDisabled()
    await page.getByRole('button', { name: 'Fill in the authors' }).click()
    await expect(authors).toBeFocused()
  })

  test('previews the pull requests, reviews one by hand, and merges once approved', async ({
    page,
    api,
    request,
  }) => {
    const project = await api.createProject(uniqueName('merge'), GITHUB)
    const number = uniqueNumber()
    const title = `Add search ${number}`
    const sourceBranches = [`feature-${number}`]
    await page.goto(`/p/${project.id}/automations/new`)
    await page.getByLabel('Name').fill('Merge what passes')
    await page.getByRole('radio', { name: /^CI finished/ }).check()
    await page.getByLabel('Result of the CI').selectOption('success')
    await page.getByRole('radio', { name: /^Merge the pull request/ }).check()
    await page
      .getByRole('textbox', { name: 'Source branches', exact: true })
      .fill(sourceBranches[0]!)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()
    await onForge(request, { pull: { number, title } })
    await page.getByRole('button', { name: 'Show the preview' }).click()
    const preview = page.getByRole('region', { name: 'Preview' })
    await expect(preview.getByRole('link', { name: title })).toBeVisible()

    await page.getByRole('link', { name: 'Automations' }).last().click()
    await page.getByRole('button', { name: 'Check now' }).click()
    const waiting = page.getByRole('region', { name: 'Your turn' })
    await expect(waiting).toContainText(title)
    await expect(page.getByRole('link', { name: 'Automations, 1 waiting for you' })).toBeVisible()
    await waiting.getByRole('button', { name: 'Approve the merge' }).click()
    await expect(waiting).toHaveCount(0)
    const { merges } = await (await request.get(`/e2e/forge/${REPO}`)).json()
    expect(merges).toContainEqual(expect.objectContaining({ pr: number, method: 'squash' }))
  })

  test('launches the weekly audit by hand, and reads what it did', async ({
    page,
    api,
    request,
  }) => {
    const project = await api.createProject(uniqueName('audit'))
    await page.goto(`/p/${project.id}/automations`)
    // Without a forge, only the schedule is possible.
    await expect(page.getByRole('link', { name: /^Merge the bumps/ })).toHaveCount(0)
    await page.getByRole('link', { name: /^Weekly audit/ }).click()
    await page.getByRole('textbox', { name: 'Instructions' }).fill('Look around. [find]')
    await page.getByRole('button', { name: 'Show the preview' }).click()
    await expect(page.getByRole('region', { name: 'Preview' }).getByRole('listitem')).toHaveCount(3)
    await page.getByRole('button', { name: 'Save' }).click()
    const launch = page.getByRole('button', { name: 'Launch now' })
    await expect(launch).toBeEnabled()
    const settings = `/api/projects/${project.id}/automations/settings`
    await request.patch(settings, { data: { enabled: false } })
    await expect(launch).toBeDisabled()
    await expect(page.getByText('The automations of the project are off')).toBeVisible()
    await request.patch(settings, { data: { enabled: true } })
    await launch.click()

    await expect(page.getByRole('region', { name: 'Report' })).toContainText(
      'Everything was examined.',
    )
    await expect(page.getByRole('region', { name: 'Agent thread' })).toContainText('Look around.')
    await page.getByRole('link', { name: /^Ticket #/ }).click()
    await expect(page.getByRole('heading', { name: 'Outdated dependency' })).toBeVisible()
  })

  test('lifts the limits of the outside events when the user trusts them', async ({
    page,
    api,
  }) => {
    const project = await api.createProject(uniqueName('trust'), GITHUB)
    await page.goto(`/p/${project.id}/automations/new?template=breakingReleases`)
    const trust = page.getByRole('checkbox', { name: 'Trust the events from outside' })
    const newPr = page.getByRole('radio', { name: /^New pull request/ })
    await expect(trust).toBeChecked()
    await expect(newPr).toBeChecked()
    await trust.uncheck()
    await expect(newPr).toBeDisabled()
    await expect(page.getByRole('radio', { name: /^Report/ })).toBeChecked()

    await trust.check()
    await expect(page.getByText('The security limits are off')).toBeVisible()
    await newPr.check()
    // Never started: the feed is a real one.
    await page.getByRole('checkbox', { name: 'Enabled' }).uncheck()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()
    await page.reload()
    await expect(trust).toBeChecked()

    // A schedule comes from the project: nothing to trust.
    await page.getByRole('radio', { name: /^Schedule/ }).check()
    await expect(trust).toHaveCount(0)
  })

  test('chooses the notifications of an automation', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('notify'), GITHUB)
    await page.goto(`/p/${project.id}/automations/new?template=weeklyAudit`)
    const notify = page.getByRole('region', { name: 'Notifications' })
    // The audit tells its end: its report is what the user waits for.
    await expect(notify.getByRole('radio', { name: /^Choose/ })).toBeChecked()
    const result = notify.getByRole('checkbox', { name: /^An execution gave its result/ })
    await expect(result).toBeChecked()
    await expect(notify.getByRole('checkbox', { name: /approval/ })).toHaveCount(0)
    await notify.getByRole('checkbox', { name: 'The daily limit is reached' }).check()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()

    await page.reload()
    await expect(notify.getByRole('checkbox', { name: 'The daily limit is reached' })).toBeChecked()
    await notify.getByRole('radio', { name: /^None/ }).check()
    await expect(notify.getByRole('checkbox')).toHaveCount(0)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()
    const rules = await api.get<{ notify: object }[]>(`/projects/${project.id}/automations`)
    expect(rules).toMatchObject([
      { notify: { mode: 'none', on: ['question', 'done', 'failed', 'limit'] } },
    ])
  })

  test('turns the new articles of a feed into tickets, without a forge', async ({
    page,
    api,
    request,
    baseURL,
  }) => {
    const project = await api.createProject(uniqueName('feed'))
    const feed = `/e2e/feeds/${project.id}`
    const publish = async (...articles: string[]) =>
      expect((await request.put(feed, { data: { articles } })).status()).toBe(204)
    await publish('Old release')

    await page.goto(`/p/${project.id}/automations/new`)
    await page.getByLabel('Name').fill('Watch the releases')
    await page.getByRole('radio', { name: /^RSS feed/ }).check()
    const save = page.getByRole('button', { name: 'Save' })
    await expect(save).toBeDisabled()
    await page.getByLabel('Address of the feed').fill(`${baseURL}${feed}`)
    const keywords = page.getByRole('textbox', { name: 'Keywords', exact: true })
    await keywords.fill('release')
    await keywords.press('Enter')
    await expect(page.getByRole('status').first()).toContainText(
      'When an article that mentions release comes out on 127.0.0.1',
    )
    // What the article says comes from outside: nothing it could reach writes.
    await expect(page.getByRole('radio', { name: /^New pull request/ })).toBeDisabled()
    await page.getByRole('radio', { name: /^Create it right away/ }).check()
    await page.getByLabel('Column', { exact: true }).selectOption({ label: 'Backlog' })
    await page.getByRole('button', { name: 'Show the preview' }).click()
    await expect(page.getByRole('complementary', { name: 'Preview' })).toContainText('Old release')
    await save.click()
    await expect(page.getByText('Automation saved')).toBeVisible()

    await publish('New release', 'Company party', 'Old release')
    await page.getByRole('link', { name: 'Automations' }).last().click()
    await page.getByRole('button', { name: 'Check now' }).click()
    const lines = page.getByRole('region', { name: 'Journal' }).getByRole('listitem')
    await expect(lines).toHaveCount(1)
    await expect(lines).toContainText('New release')
    await page.goto(`/p/${project.id}`)
    await expect(page.getByText('New release')).toBeVisible()
  })

  test('shows among the uses of its agent profile in the settings', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('uses'))
    const name = uniqueName('Weekly look')
    await api.post(`/projects/${project.id}/automations`, {
      name,
      trigger: { type: 'schedule' },
      actions: [{ type: 'agent', profile: 'analyst' }],
    })
    await page.goto('/settings#agents')
    const analyst = page.getByRole('button', { name: /Analyst/ })
    await expect(analyst).toContainText(/\d+ automations?/)
    await analyst.click()
    await expect(page.getByText(`${project.name} › automation “${name}”`)).toBeVisible()
  })

  test('shows the automations of every project, and approves a merge from there', async ({
    page,
    api,
    request,
  }) => {
    const merging = await api.createProject(uniqueName('all-merge'), GITHUB)
    const auditing = await api.createProject(uniqueName('all-audit'))
    const number = uniqueNumber()
    const title = `Add filters ${number}`
    await api.post(`/projects/${merging.id}/automations`, {
      name: 'Merge what passes',
      trigger: { type: 'ci', result: 'success', sourceBranches: [`feature-${number}`] },
      actions: [{ type: 'merge' }],
    })
    await api.post(`/projects/${auditing.id}/automations`, {
      name: 'Weekly look',
      trigger: { type: 'schedule' },
      actions: [{ type: 'agent' }],
    })
    await onForge(request, { pull: { number, title } })

    await page.goto('/')
    // The home page leads to a board: a click before that would be lost.
    await expect(page).toHaveURL(/\/p\//)
    await page.getByRole('link', { name: /^Automations of every project/ }).click()
    const group = (name: string) => page.getByRole('article', { name, exact: true })
    await expect(group(merging.name)).toContainText('Merge what passes')
    await expect(group(auditing.name)).toContainText('Weekly look')
    await expect(page.getByRole('region', { name: 'Next dates' })).toContainText(auditing.name)

    // One project, then every one again: the merge to approve names its project.
    await page.getByLabel('Project', { exact: true }).selectOption({ label: merging.name })
    await expect(group(auditing.name)).toHaveCount(0)
    await page.getByRole('button', { name: 'Check now' }).click()
    const waiting = page.getByRole('region', { name: /^Your turn/ })
    await expect(waiting).toContainText(title)
    await expect(waiting).toContainText(merging.name)
    await waiting.getByRole('button', { name: 'Approve the merge' }).click()
    await expect(waiting).toHaveCount(0)
    await expect(group(merging.name)).toContainText('1 of 10 today')

    await page.getByRole('button', { name: 'Journal', exact: true }).click()
    await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText('Done')
    await page.getByRole('button', { name: 'Automations', exact: true }).click()

    await page.getByLabel('Project', { exact: true }).selectOption({ label: auditing.name })
    await group(auditing.name)
      .getByRole('switch', { name: `Automations of ${auditing.name}` })
      .uncheck()
    await expect(group(auditing.name)).toContainText('nothing triggers and nothing merges')
    await page.getByRole('button', { name: /^On · 0/ }).click()
    await expect(page.getByText('No automation matches these filters.')).toBeVisible()
    await page.getByRole('button', { name: /^Off · 1/ }).click()
    await page.getByRole('button', { name: 'Trigger', exact: true }).click()
    await expect(group('Schedule')).toContainText(auditing.name)
  })

  test('switches everything off, and deletes an automation', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('switch'), GITHUB)
    await page.goto(`/p/${project.id}/automations/new?template=reviewPrs`)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()
    // A change is confirmed too.
    await page.getByLabel('Executions per day').fill('5')
    await page.getByLabel('Executions per day').press('Tab')
    await expect(page.getByText('Automation saved')).toHaveCount(0)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Automation saved')).toBeVisible()
    await page.getByRole('link', { name: 'Automations' }).last().click()

    await page.getByRole('switch', { name: 'Automations of the project' }).uncheck()
    await expect(page.getByText('nothing triggers anymore')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('switch', { name: 'Automations of the project' })).not.toBeChecked()

    const card = page.getByRole('article', { name: 'Review the pull requests' })
    await card.getByRole('switch').uncheck()
    await expect(card).toContainText('Off')
    await card.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('heading', { name: /^No automation yet/ })).toBeVisible()
  })
})
