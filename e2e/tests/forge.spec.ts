import type { CiCheck } from '@kanbrigade/shared'
import type { APIRequestContext } from '@playwright/test'
import { expect, openTicket, test, uniqueName } from './fixtures.js'

/** Declares a pull request of the fake forge (`server/fakes.ts`). */
async function setPull(
  request: APIRequestContext,
  pull: { branch: string; number: number; state: 'open' | 'merged' | 'closed'; checks: CiCheck[] },
) {
  const response = await request.put('/e2e/forge/pulls', { data: pull })
  expect(response.status()).toBe(204)
}

/**
 * A project on "GitHub": the fake forge answers for its pull requests and CI, and git clones
 * a fixture repository in place of github.com.
 */
test.describe('forge', () => {
  test('follows the PR and the CI of a ticket, and a merge moves it to Done', async ({
    page,
    api,
    request,
  }) => {
    const project = await api.createProject(uniqueName('forge'), {
      repoUrl: 'https://github.com/e2e/demo.git',
    })
    expect(project.forge).toBe('github')
    const ticket = await api.createTicket(project.id, 'Tracked on GitHub', '', 'ready')
    // The dev agent creates the branch the forge finds the PR by.
    await api.transition(project.id, ticket.id, 'dev')
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).status).toBe('review')
    const { branch } = await api.ticket(project.id, ticket.id)
    const number = Math.floor(Math.random() * 1000) + 1

    await setPull(request, {
      branch: branch!,
      number,
      state: 'open',
      checks: [{ name: 'build', state: 'failure' }],
    })
    await openTicket(page, project.id, ticket.id)
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByRole('link', { name: `Open PR #${number}` }).first()).toBeVisible()
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await expect(lifecycle).toContainText(`CI fails on PR #${number} (build).`)
    await expect(lifecycle.getByRole('button', { name: 'Send back to Dev' })).toBeVisible()

    await setPull(request, {
      branch: branch!,
      number,
      state: 'open',
      checks: [{ name: 'build', state: 'success' }],
    })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(lifecycle).not.toContainText('CI fails')

    await setPull(request, {
      branch: branch!,
      number,
      state: 'merged',
      checks: [{ name: 'build', state: 'success' }],
    })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).status).toBe('done')
    await expect(lifecycle).toContainText('Ticket done.')
  })
})
