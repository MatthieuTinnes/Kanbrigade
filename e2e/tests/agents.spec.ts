import { boardColumn, expect, openTicket, test, uniqueName } from './fixtures.js'

/**
 * The agents are the scripted ones of `server/fakes.ts`: the markers of the ticket's title
 * (`[ask]`, `[fail]`, `[slow]`, `[block]`) pick what they do.
 */
test.describe('agents', () => {
  test('the spec agent writes the spec, then the step is approved', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('spec'))
    const ticket = await api.createTicket(project.id, 'Dark mode', 'Users want a dark theme.')
    await openTicket(page, project.id, ticket.id)
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await lifecycle.getByRole('button', { name: 'Start the spec agent' }).click()
    await page.getByRole('button', { name: 'Start the spec agent' }).last().click()

    await expect(lifecycle).toContainText(
      'The spec agent is done. Check its work, then approve it.',
    )
    // The ticket's body, rewritten by the agent through the platform MCP server, shows live.
    await expect(page.getByRole('region', { name: 'Description' })).toContainText(
      'Written by the fake spec agent.',
    )
    await expect(page.getByText('Run history').locator('..')).toContainText('Spec · Claude')

    await lifecycle.getByRole('button', { name: 'Approve: move to Ready' }).click()
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).status).toBe('ready')
  })

  test('answers a question of the agent from the questions page', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('question'))
    const ticket = await api.createTicket(project.id, 'Storage choice [ask]')
    await api.startRun(project.id, ticket.id, 'spec')
    await api.waitForRun(project.id, ticket.id, 'waiting_input')

    await page.goto('/questions')
    const question = page.getByRole('article').filter({ hasText: 'Storage choice [ask]' })
    await expect(
      question.getByRole('group', { name: 'Which storage should the feature use?' }),
    ).toBeVisible()
    await expect(question.getByRole('button', { name: 'Send the answer' })).toBeDisabled()
    await question.getByRole('radio', { name: /^Files/ }).check()
    await question
      .getByRole('textbox', { name: 'Details for the agent (optional)' })
      .fill('One per list')
    await question.getByRole('button', { name: 'Send the answer' }).click()
    await expect(question).toBeHidden()

    const run = await api.waitForRun(project.id, ticket.id, 'succeeded')
    expect(run.result).toContain('Files')
    expect((await api.ticket(project.id, ticket.id)).body).toContain('Storage: Files')
  })

  test('answers a question from the ticket with a free answer', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('free'))
    const ticket = await api.createTicket(project.id, 'Free answer [ask]')
    await openTicket(page, project.id, ticket.id)
    await api.startRun(project.id, ticket.id, 'spec')

    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await expect(lifecycle).toContainText('The spec agent is waiting for your answer.')
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: /^Questions, \d+ pending$/ })
      .waitFor()
    await lifecycle.getByRole('button', { name: 'Answer' }).click()
    await expect(page).toHaveURL(/\/runs\//)
    const form = page.getByRole('group', { name: 'Which storage should the feature use?' })
    await form.getByRole('radio', { name: 'Other answer…' }).check()
    await page.getByRole('textbox', { name: 'Your answer' }).fill('IndexedDB')
    await page.getByRole('button', { name: 'Send the answer' }).click()
    await expect(page.getByText('Succeeded').first()).toBeVisible()
    expect((await api.waitForRun(project.id, ticket.id, 'succeeded')).result).toContain('IndexedDB')
  })

  test('the dev agent commits on the ticket branch, shown in the diff', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('dev'))
    const ticket = await api.createTicket(project.id, 'Add a footer', '', 'ready')
    await openTicket(page, project.id, ticket.id)
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await lifecycle.getByRole('button', { name: /^Dev/ }).click()
    await expect(
      page.getByRole('heading', { name: 'Move to Dev and start the dev agent' }),
    ).toBeVisible()
    // The dialog's submit button, not the lifecycle's shortcut of the same name.
    await page.locator('button[type=submit]', { hasText: 'Start the dev agent' }).click()

    // Success of the dev agent: the ticket moves on to Review (the project starts no agent
    // on its own).
    await expect
      .poll(async () => (await api.ticket(project.id, ticket.id)).status, { timeout: 15_000 })
      .toBe('review')
    const branch = (await api.ticket(project.id, ticket.id)).branch
    expect(branch).toBe(`ticket/${ticket.id}-add-a-footer`)
    await expect(page.getByRole('definition').filter({ hasText: branch! })).toBeVisible()

    await page.getByRole('tab', { name: 'Diff' }).click()
    await expect(page.getByText(`feature-${ticket.id}.md`).first()).toBeVisible()
    await expect(page.getByText('Implemented by the fake agent.').first()).toBeVisible()
  })

  test('the review agent approves, its remarks show in the review tab', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('review'))
    const ticket = await api.createTicket(project.id, 'Reviewed ticket', '', 'review')
    await api.startRun(project.id, ticket.id, 'review')
    await api.waitForRun(project.id, ticket.id, 'succeeded')

    await openTicket(page, project.id, ticket.id)
    await page.getByRole('tab', { name: 'Agent review' }).click()
    await expect(page.getByText('Looks good to me.')).toBeVisible()
    await expect(page.getByText('Consider adding a changelog entry.')).toBeVisible()
    await expect(page.getByText('none blocking').first()).toBeVisible()
  })

  test('a blocking review sends the ticket back to dev', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('blocking'))
    const ticket = await api.createTicket(project.id, 'Needs tests [block]', '', 'review')
    await api.startRun(project.id, ticket.id, 'review')
    await api.waitForRun(project.id, ticket.id, 'succeeded')

    await openTicket(page, project.id, ticket.id)
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await expect(lifecycle).toContainText('The review found 1 blocking remark.')
    await page.getByRole('tab', { name: 'Agent review' }).click()
    await expect(page.getByText('Missing tests.')).toBeVisible()

    await lifecycle.getByRole('button', { name: 'Send back to Dev' }).click()
    // The dev agent starts with the remarks as instructions.
    const instructions = page.getByRole('textbox', {
      name: 'Instructions for the agent (optional)',
    })
    await expect(instructions).toHaveValue(/Missing tests/)
    await page.locator('button[type=submit]', { hasText: 'Send back to Dev' }).click()
    await expect
      .poll(async () => (await api.runs(project.id, ticket.id)).map((r) => r.role))
      .toContain('dev')
    const dev = (await api.runs(project.id, ticket.id)).find((r) => r.role === 'dev')!
    await expect
      .poll(async () =>
        (await api.get<{ text: string }[]>(`/runs/${dev.id}/events`)).map((e) => e.text).join('\n'),
      )
      .toContain('Missing tests')
  })

  test('a failed agent can be restarted', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('fail'))
    const ticket = await api.createTicket(project.id, 'Broken [fail]')
    await api.transition(project.id, ticket.id, 'spec')
    const run = await api.waitForRun(project.id, ticket.id, 'failed')
    expect(run.result).toContain('Fake agent failure')

    await openTicket(page, project.id, ticket.id)
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    await expect(lifecycle).toContainText('The spec agent stopped before finishing.')
    await lifecycle.getByRole('button', { name: 'Restart the spec agent' }).first().click()
    const submit = page.locator('button[type=submit]', { hasText: /Restart the spec agent/ })
    if (await submit.isVisible()) await submit.click()
    await expect.poll(async () => (await api.runs(project.id, ticket.id)).length).toBe(2)
  })

  test('stops a running agent from its run page', async ({ page, api }) => {
    // Known bug: the stale `running` answer of the cancel request overwrites the `cancelled`
    // event; fixed on the branch fix/run-stop-status. Remove this line once merged.
    test.fail()
    const project = await api.createProject(uniqueName('stop'))
    const ticket = await api.createTicket(project.id, 'Long work [slow]')
    const run = await api.startRun(project.id, ticket.id, 'spec')
    await api.waitForRun(project.id, ticket.id, 'running')

    await page.goto(`/runs/${run.id}`)
    await expect(page.getByRole('region', { name: 'Thread of the run' })).toContainText(
      'Reading ticket',
    )
    await page.getByRole('button', { name: 'Stop the run' }).click()
    const confirm = page.getByRole('alertdialog')
    if (await confirm.isVisible()) await confirm.getByRole('button').last().click()
    await api.waitForRun(project.id, ticket.id, 'cancelled')
    await expect(page.getByText('Stopped').first()).toBeVisible()
  })

  test('with the automatic start, a ticket goes from Dev to the end of the review', async ({
    page,
    api,
  }) => {
    const project = await api.createProject(uniqueName('auto'), { autoRun: true })
    await page.goto(`/p/${project.id}`)
    await expect(page.getByText('Starts the dev agent').first()).toBeVisible()
    const ticket = await api.createTicket(project.id, 'Automatic chain', '', 'dev')

    await expect
      .poll(
        async () => (await api.runs(project.id, ticket.id)).map((r) => `${r.role}:${r.status}`),
        {
          timeout: 20_000,
        },
      )
      .toEqual(['review:succeeded', 'dev:succeeded'])
    await expect(
      boardColumn(page, 'Review').getByRole('link', { name: 'Automatic chain' }),
    ).toBeVisible()
  })

  test('the run page shows the thread, its cost and its tokens', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('thread'))
    const ticket = await api.createTicket(project.id, 'Thread of a run')
    await api.startRun(project.id, ticket.id, 'spec')
    const run = await api.waitForRun(project.id, ticket.id, 'succeeded')

    await page.goto(`/runs/${run.id}`)
    const thread = page.getByRole('region', { name: 'Thread of the run' })
    await expect(thread).toContainText(`Reading ticket #${ticket.id}: Thread of a run`)
    await expect(thread).toContainText('Done.')
    await expect(page.getByText('$0.05').first()).toBeVisible()
    await page.getByRole('link', { name: 'Open the ticket' }).click()
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}/tickets/${ticket.id}$`))
  })

  test('the runs page lists and filters the runs', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('runs'))
    const ok = await api.createTicket(project.id, 'Run that succeeds')
    const ko = await api.createTicket(project.id, 'Run that fails [fail]')
    await api.startRun(project.id, ok.id, 'spec')
    await api.startRun(project.id, ko.id, 'spec')
    await api.waitForRun(project.id, ok.id, 'succeeded')
    await api.waitForRun(project.id, ko.id, 'failed')

    await page.goto('/runs')
    await page.getByRole('combobox', { name: 'Project' }).selectOption({ label: project.name })
    const rows = page.getByRole('table').getByRole('rowgroup').last().getByRole('row')
    await expect(rows).toHaveCount(2)
    await page
      .getByRole('group', { name: 'Filter by status' })
      .getByRole('button', { name: /^Interrupted/ })
      .click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Run that fails [fail]')
    await rows.first().getByRole('link').click()
    await expect(page).toHaveURL(/\/runs\/[^/]+$/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Run that fails [fail]' }),
    ).toBeVisible()
    await expect(page.getByText('Fake agent failure').first()).toBeVisible()
  })

  test('the usage page counts the cost of the runs', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('usage'))
    const ticket = await api.createTicket(project.id, 'Costly ticket')
    await api.startRun(project.id, ticket.id, 'spec')
    await api.waitForRun(project.id, ticket.id, 'succeeded')
    await page.goto('/usage')
    await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Project' }).selectOption({ label: project.name })
    await expect(page.getByText('$0.05').first()).toBeVisible()
  })
})
