import type { Page } from '@playwright/test'
import { boardColumn, expect, test, uniqueName } from './fixtures.js'

/** Sends a message to the chat agent (the scripted one of `server/fakes.ts`). */
async function say(page: Page, text: string) {
  const input = page.getByRole('combobox', { name: 'Message to the agent' })
  await input.fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

test.describe('chat', () => {
  test('talks with the chat agent of a project', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chat'))
    await page.goto(`/chat?project=${project.id}`)
    const chat = page.getByRole('region', { name: 'Chat with the agent' })
    await expect(chat.getByRole('heading', { name: 'New conversation' })).toBeVisible()
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()

    await say(page, 'Hello there')
    await expect(chat).toContainText('Hello from the fake chat agent.')
    // The conversation is named after its first message and listed in the history.
    await expect(chat.getByRole('heading', { level: 1, name: 'Hello there' })).toBeVisible()
    const history = page.getByRole('region', { name: 'Conversation history' })
    await expect(history.getByText('Hello there').first()).toBeVisible()

    // A second message goes to the same conversation.
    await say(page, 'Second message')
    await expect(chat.getByText('Hello from the fake chat agent.')).toHaveCount(2)
    await page.reload()
    await expect(chat).toContainText('Second message')
    await expect(chat.getByText('Hello from the fake chat agent.')).toHaveCount(2)
  })

  test('the chat agent creates a ticket, which can be undone', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chatticket'))
    await page.goto(`/chat?project=${project.id}`)
    await say(page, '[create: Planned from the chat]')

    const changes = page.getByRole('region', { name: '1 change on the board' })
    await expect(changes.getByRole('link', { name: 'Planned from the chat' })).toBeVisible()
    await expect
      .poll(async () =>
        (await api.get<{ title: string }[]>(`/projects/${project.id}/tickets`)).map((t) => t.title),
      )
      .toEqual(['Planned from the chat'])

    await changes.getByRole('button', { name: /Undo the change to ticket #\d+/ }).click()
    await expect
      .poll(async () => (await api.get<unknown[]>(`/projects/${project.id}/tickets`)).length)
      .toBe(0)
  })

  test('the chat agent creates an automation switched off, which can be undone', async ({
    page,
    api,
  }) => {
    const project = await api.createProject(uniqueName('chatauto'))
    const automations = () =>
      api.get<{ name: string; enabled: boolean }[]>(`/projects/${project.id}/automations`)
    await page.goto(`/chat?project=${project.id}`)
    await say(page, 'Audit it every week [automate]')

    const changes = page.getByRole('region', { name: '1 change' })
    await expect(changes).toContainText('saved switched off')
    expect(await automations()).toMatchObject([{ name: 'Weekly audit', enabled: false }])
    await changes.getByRole('link', { name: 'Weekly audit' }).click()
    await expect(page).toHaveURL(new RegExp(`/p/${project.id}/automations/rules/`))
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Weekly audit')

    await page.goBack()
    await changes.getByRole('button', { name: 'Undo the change of Weekly audit' }).click()
    await expect.poll(async () => (await automations()).length).toBe(0)
    await expect(changes).toContainText('Undone')
  })

  test('a ticket made in the chat shows on the board', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chatboard'))
    await page.goto(`/chat?project=${project.id}`)
    await say(page, '[create: Seen on the board]')
    await expect(page.getByRole('link', { name: 'Seen on the board' })).toBeVisible()
    await page.getByRole('link', { name: 'View the board' }).click()
    await expect(
      boardColumn(page, 'Backlog').getByRole('link', { name: 'Seen on the board' }),
    ).toBeVisible()
  })

  test('answers a question of the chat agent', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chatask'))
    await page.goto(`/chat?project=${project.id}`)
    await say(page, 'Split it? [ask]')
    const question = page.getByRole('group', { name: 'Should the ticket be split?' })
    await expect(question).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Message to the agent' })).toBeDisabled()
    await question.getByRole('radio', { name: 'No' }).check()
    await page.getByRole('button', { name: 'Send to the agent' }).click()
    await expect(page.getByText('You answered: No')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Message to the agent' })).toBeEnabled()
  })

  test('opens the chat of a ticket from its page', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('ticketchat'))
    const ticket = await api.createTicket(project.id, 'Discussed ticket')
    await page.goto(`/p/${project.id}/tickets/${ticket.id}`)
    await page.getByRole('button', { name: 'Chat', exact: true }).click()
    await say(page, 'About this ticket')
    await expect(page.getByText('Hello from the fake chat agent.').first()).toBeVisible()
  })

  test('a new conversation is titled in the language of the interface', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chattitle'))
    const conversation = await api.post<{ id: string }>(`/projects/${project.id}/conversations`)
    await page.goto(`/chat?project=${project.id}&conversation=${conversation.id}`)
    const chat = page.getByRole('region', { name: 'Chat with the agent' })
    await expect(chat.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(chat).not.toContainText('Nouvelle discussion')
  })

  test('renames and deletes a conversation', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chatrename'))
    await page.goto(`/chat?project=${project.id}`)
    await say(page, 'To be renamed')
    const chat = page.getByRole('region', { name: 'Chat with the agent' })
    await expect(chat.getByRole('heading', { level: 1, name: 'To be renamed' })).toBeVisible()

    await chat.getByRole('button', { name: 'Rename' }).click()
    const title = chat.getByRole('textbox').first()
    await title.fill('Renamed conversation')
    await title.press('Enter')
    await expect(
      chat.getByRole('heading', { level: 1, name: 'Renamed conversation' }),
    ).toBeVisible()

    await chat.getByRole('button', { name: 'Conversation actions' }).click()
    await page.getByRole('menuitem', { name: /Delete/ }).click()
    await page
      .getByRole('alertdialog', { name: 'Delete the conversation?' })
      .getByRole('button', { name: /Delete/ })
      .click()
    // The title is also in the row's closed delete dialog: toBeHidden() would fail on the two
    // matches while the row is still there, toHaveCount() waits for both to go.
    await expect(
      page.getByRole('region', { name: 'Conversation history' }).getByText('Renamed conversation'),
    ).toHaveCount(0)
  })

  test('searches the conversations', async ({ page, api }) => {
    const project = await api.createProject(uniqueName('chatsearch'))
    await page.goto(`/chat?project=${project.id}`)
    await say(page, 'Findable zebra topic')
    await expect(page.getByText('Hello from the fake chat agent.')).toBeVisible()
    const history = page.getByRole('region', { name: 'Conversation history' })
    await history.getByRole('searchbox', { name: 'Search the conversations' }).fill('zebra')
    await expect(history.getByText(/Findable zebra topic/).first()).toBeVisible()
    await history
      .getByRole('searchbox', { name: 'Search the conversations' })
      .fill('nothing-matches-this')
    await expect(history.getByText(/Findable zebra topic/)).toHaveCount(0)
  })
})
