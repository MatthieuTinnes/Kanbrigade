import { boardColumn, expect, openTicket, test, uniqueName } from './fixtures.js'

test.describe('tickets', () => {
  test('creates a ticket from the board', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('create'))
    await page.goto(`/p/${project.id}`)
    await page.getByRole('button', { name: 'New ticket' }).click()
    const dialog = page.getByRole('dialog', { name: 'New ticket' })
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Share a list by link')
    await dialog.getByRole('textbox', { name: 'Description (markdown)' }).fill('## Context\nShare.')
    await dialog.getByRole('button', { name: 'Create the ticket' }).click()
    await expect(dialog).toBeHidden()

    const backlog = boardColumn(page, 'Backlog')
    await expect(backlog.getByRole('link', { name: 'Share a list by link' })).toBeVisible()
    const [ticket] = await api.get<{ title: string; body: string }[]>(
      `/projects/${project.id}/tickets`,
    )
    expect(ticket).toMatchObject({ title: 'Share a list by link' })
    expect(ticket!.body).toContain('Share.')
  })

  test('creates a ticket from its full page', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('fullpage'))
    await page.goto(`/p/${project.id}/tickets/new`)
    await page.getByPlaceholder('Ticket title').fill('Export as CSV')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}/tickets/\\d+$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Export as CSV' })).toBeVisible()
  })

  test('a new ticket shows on an open board without reload', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('live'))
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('heading', { name: 'Backlog', level: 2 })).toBeVisible()
    await api.createTicket(project.id, 'Created through the API')
    await expect(
      boardColumn(page, 'Backlog').getByRole('link', { name: 'Created through the API' }),
    ).toBeVisible()
  })

  test('edits the description of a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('edit'))
    const ticket = await api.createTicket(project.id, 'Editable', 'First version')
    await openTicket(page, project.id, ticket.id)
    const description = page.getByRole('region', { name: 'Description' })
    await expect(description).toContainText('First version')
    await description.getByRole('button', { name: 'Edit' }).click()
    await description.getByRole('textbox', { name: 'Ticket body' }).fill('Second **version**')
    await description.getByRole('button', { name: 'Save' }).click()
    await expect(description.getByText('Markdown · saved')).toBeVisible()
    await expect
      .poll(async () => (await api.ticket(project.id, ticket.id)).body)
      .toContain('Second **version**')
    await page.reload()
    await expect(page.getByRole('region', { name: 'Description' })).toContainText('Second version')
  })

  test('renames a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('retitle'))
    const ticket = await api.createTicket(project.id, 'Old title')
    await openTicket(page, project.id, ticket.id)
    await page.getByRole('button', { name: 'Rename the ticket' }).click()
    const title = page.getByRole('textbox', { name: 'Ticket title' })
    await title.fill('New title')
    await title.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'New title' })).toBeVisible()
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).title).toBe('New title')
  })

  test('searches and filters the board', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('search'))
    await api.createTicket(project.id, 'Dark mode')
    await api.createTicket(project.id, 'Offline sync')
    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('link', { name: 'Dark mode' })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search a ticket' }).fill('offline')
    await expect(page.getByRole('link', { name: 'Offline sync' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Dark mode' })).toBeHidden()
    await page.getByRole('searchbox', { name: 'Search a ticket' }).fill('')
    await page.getByRole('combobox', { name: 'Filter' }).selectOption({ label: 'Agent running' })
    await expect(page.getByRole('link', { name: 'Dark mode' })).toBeHidden()
    await expect(page.getByRole('link', { name: 'Offline sync' })).toBeHidden()
  })

  test('shows the tickets as a list', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('list'))
    await api.createTicket(project.id, 'Listed ticket')
    await page.goto(`/p/${project.id}`)
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click()
    await expect(page.getByRole('link', { name: /Listed ticket/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Backlog', level: 2 })).toBeHidden()
  })

  test('moves a ticket to another column without starting its agent', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('move'))
    const ticket = await api.createTicket(project.id, 'To move')
    await openTicket(page, project.id, ticket.id)
    const lifecycle = page.getByRole('region', { name: 'Ticket lifecycle' })
    // A step without agent: the ticket moves at once.
    await lifecycle.getByRole('button', { name: /^Ready/ }).click()
    await expect(lifecycle.getByRole('button', { name: 'Ready current step' })).toBeDisabled()
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).status).toBe('ready')
    expect(await api.runs(project.id, ticket.id)).toEqual([])
  })

  test('drags a ticket to another column', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('drag'))
    await api.createTicket(project.id, 'Dragged ticket')
    await page.goto(`/p/${project.id}`)
    const card = boardColumn(page, 'Backlog')
      .getByRole('article')
      .filter({ hasText: 'Dragged ticket' })
    // A column in view, without agent: the board scrolls sideways past Dev.
    const target = boardColumn(page, 'Ready')
    // SortableJS starts its drag after a few pointer moves: move in steps over the column.
    const to = (await target.locator('.cards').boundingBox())!
    await card.hover()
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 20 })
    await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 5 })
    await page.mouse.up()
    await expect(target.getByRole('link', { name: 'Dragged ticket' })).toBeVisible()
    await expect
      .poll(
        async () =>
          (await api.get<{ status: string }[]>(`/projects/${project.id}/tickets`))[0]?.status,
      )
      .toBe('ready')
  })

  test('archives and unarchives a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('archive'))
    const ticket = await api.createTicket(project.id, 'To archive', '', 'done')
    await openTicket(page, project.id, ticket.id)
    // A done ticket offers the archive as its own action.
    await page.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(page.getByText(/archived/).first()).toBeVisible()

    await page.goto(`/p/${project.id}`)
    await expect(page.getByRole('link', { name: 'To archive' })).toBeHidden()
    await page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: 'Archives' })
      .click()
    await expect(page.getByRole('link', { name: /To archive/ })).toBeVisible()

    await openTicket(page, project.id, ticket.id)
    await page.getByRole('button', { name: 'Unarchive' }).click()
    await expect.poll(async () => (await api.ticket(project.id, ticket.id)).archivedAt).toBeFalsy()
  })

  test('deletes a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('delticket'))
    const ticket = await api.createTicket(project.id, 'To delete')
    await openTicket(page, project.id, ticket.id)
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: /Delete/ }).click()
    const dialog = page.getByRole('alertdialog', { name: `Delete ticket #${ticket.id}?` })
    await dialog.getByRole('button', { name: /Delete/ }).click()
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}$`))
    const response = await page.request.get(`/api/projects/${project.id}/tickets/${ticket.id}`)
    expect(response.status()).toBe(404)
  })

  test('attaches a file to a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('attach'))
    const ticket = await api.createTicket(project.id, 'With attachment')
    await openTicket(page, project.id, ticket.id)
    const attachments = page.getByRole('region', { name: 'Attachments' })
    await attachments.getByLabel('Files to attach').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Some notes for the agent.'),
    })
    await expect(attachments.getByText('notes.txt')).toBeVisible()
    await expect
      .poll(async () => (await api.ticket(project.id, ticket.id)).attachments.map((a) => a.name))
      .toEqual(['notes.txt'])
  })

  test('shows the metadata of a ticket', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('meta'))
    const ticket = await api.createTicket(project.id, 'With metadata')
    await openTicket(page, project.id, ticket.id)
    await page.getByRole('tab', { name: 'Metadata' }).click()
    const metadata = page.getByRole('region', { name: 'Ticket metadata' })
    await expect(metadata.getByRole('region', { name: 'Identity' })).toContainText('With metadata')
    await metadata.getByRole('button', { name: 'YAML' }).click()
    await expect(metadata).toContainText('title: With metadata')
  })
})
