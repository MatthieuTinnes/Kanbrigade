import { z } from 'zod'

/**
 * Errors the platform reports: the API answers a code and its parameters, never a sentence
 * meant for the user, and the client translates `errors.<code>` (vue-i18n). The English text is
 * the reference of each code: the server uses it for the agents, the logs and the `error` field
 * of the API, and the interface's English messages are these. `{name}`: a parameter.
 *
 * vue-i18n syntax: no `@` nor `|` in these texts.
 */
export const ERROR_MESSAGES = {
  // Generic
  internal: 'Internal error',
  unexpected: '{detail}',
  invalidRequest: 'Invalid request: {detail}',
  routeNotFound: 'Not found',
  authRequired: 'Authentication required',
  adminOnly: 'Reserved for administrators',
  instanceSettingAdminOnly: 'Instance setting: reserved for administrators',
  crossSiteRefused: 'Cross-site request refused',
  unknownHost: 'Unknown host {host}: add it to ALLOWED_HOSTS or set it as the public address',
  mcpTokenUnknown: 'Unknown MCP token',
  mcpTokenExpired: 'Run finished: expired MCP token',
  noFileReceived: 'No file received',

  // Validation of the shared schemas (zod issues whose message is a code)
  columnIdInvalid: 'Invalid column id',
  profileIdInvalid: 'Invalid profile id',
  columnEndHasAgent: 'The end column has no agent',
  mcpServerNameInvalid: 'Invalid MCP server name (letters, digits, - _)',
  mcpCommandRequired: 'Command required',
  mcpUrlInvalid: 'Invalid URL',
  previewFilePathExpected: 'File path expected',
  previewFileInGit: 'Path outside the .git folder expected',
  httpUrlExpected: 'http(s) address expected',
  ntfyTopicExpected: 'Address of an ntfy topic expected (https://ntfy.sh/my-topic)',
  discordWebhookExpected:
    'Address of a Discord webhook expected (https://discord.com/api/webhooks/…)',
  slackWebhookExpected: 'Address of a Slack webhook expected (https://hooks.slack.com/services/…)',
  teamsConnectorRetired:
    'Microsoft retired this kind of address in May 2026: create the webhook in the Workflows app of Teams',
  telegramTokenExpected: 'Token of a Telegram bot expected (123456:ABC…)',
  telegramChatExpected: 'Id of a Telegram chat expected: a number, or the name of a channel',
  gotifyTokenRequired: 'Token of the Gotify application required',
  webhookHeaderInvalid: 'Invalid header name or value',
  webhookBodyInvalid: 'The body must be a valid JSON object',
  gitArgumentDash: 'Cannot start with a dash',
  invalidEmail: 'Invalid email address',
  modelNameInvalid: 'Invalid model name',
  repoNameInvalid: 'Invalid repository name (letters, digits, . _ -)',
  mcpServerNameReserved: 'Name reserved for Kanbrigade',
  mcpServerDuplicate: 'Duplicate MCP server “{name}”',
  previewPathInvalid: 'Path relative to the repository expected, without “..”',
  previewFilesDuplicate: 'Two files have the same path',
  columnIdReserved: 'Id reserved for the chat agent',
  columnDuplicate: 'Duplicate column “{id}”',
  columnUnknown: 'Unknown column “{id}”',
  workflowEndIsEntry: 'The end column must differ from the entry column',
  chatColumnAutoStart: 'The chat agent does not drop tickets where an agent starts on its own',
  profilePushNeedsWrite: 'Pushing a branch needs write access',
  profilePullRequestNeedsWrite: 'set_pull_request needs write access',
  profileDuplicate: 'Duplicate profile “{id}”',

  // Users and devices
  userNotFound: 'User not found',
  cannotDisableSelf: 'You cannot disable your own account',
  cannotDeleteSelf: 'You cannot delete your own account',
  cannotDeleteLegacyUser: 'The account taken over from the single-user mode cannot be deleted',
  userAgentsRunning: 'Agents of this user are still running: try again in a moment',
  deviceNotFound: 'Device not found',
  webhookNotFound: 'Webhook not found',
  webhookUrlMasked: 'Type the whole address again: its hidden part is not kept once changed',
  webhookRefused: 'The service refused the notification (HTTP {status})',
  webhookUnreachable: 'The service cannot be reached: {detail}',

  // Projects
  projectNotFound: 'Project not found',
  projectNameInvalid: 'Invalid project name',
  projectExists: 'The project “{id}” already exists',
  projectNotReady: 'The repository of the project is not cloned',
  projectCloning: 'The repository is being cloned',
  projectNotCloned: 'The project’s repository is not cloned yet',
  projectAgentsRunning: 'Agents are running on this project: stop them before deleting it',
  repoUrlNotRemote: 'The repository must be a remote URL (https:// or SSH)',
  profileStillUsed:
    'The profile “{profile}” is still used in the project {project}: remove it from its columns first',
  columnHasTickets: 'The column “{column}” still holds tickets: choose where to move them',
  agentProfileUnknown: 'Unknown agent profile “{role}”',

  // Tickets
  ticketNotFound: 'Ticket not found',
  ticketNotArchivable: 'Only a done ticket can be archived',
  columnNotInWorkflow: 'Column “{column}” is not on the project’s board',
  attachmentNotFound: 'Attachment “{name}” not found',
  attachmentTypeUnsupported:
    'Unsupported file type: {name} (png, jpg, gif or webp images, or text files)',
  attachmentTooLarge: 'File too large: {name} ({max} MB maximum)',
  ticketBranchNotFound: 'Ticket branch not found',

  // Runs and questions
  runNotFound: 'Run not found',
  runAlreadyActive: 'A run is already active on ticket #{ticket}',
  runAlreadyFinished: 'This run is already finished',
  noHarnessInstalled: 'No harness installed (Settings › Harnesses)',
  harnessNotInstalled: 'The harness {harness} is not installed (Settings › Harnesses)',
  noInteractiveSession: 'No interactive session for this run',
  noAsyncAgent: 'No asynchronous agent running for this run',
  questionNotFound: 'Question not found',
  questionAlreadyAnswered: 'This question already has an answer',

  // Chat
  conversationNotFound: 'Conversation not found',
  conversationEntryNotFound: 'Conversation entry not found',
  ticketChangeNotFound: 'Ticket change not found',
  changeAlreadyUndone: 'This change is already undone',
  ticketChangedSince: 'Ticket #{ticket} changed since: undo the more recent changes first',
  settingChangedSince: 'The setting changed since: undo the more recent changes first',
  chatModelChangeBusy: 'Change the model once the agent has finished answering',
  chatEffortChangeBusy: 'Change the effort once the agent has finished answering',
  chatAwaitingAnswer: 'The agent is waiting for the answer to its question',
  chatBusy: 'The agent is still answering',
  chatNotAnswering: 'The agent is not answering right now',
  chatQuestionStale: 'The agent no longer waits for this answer: write it in the conversation',
  chatNoOpenColumn: 'No column of the board is open to the chat agent',
  chatColumnClosed: 'Column “{column}” is closed to the chat agent (open: {open})',
  chatTicketLocked: 'Ticket #{ticket} is in {column}: only the user can move it',
  chatProjectNotFound: 'Project “{project}” not found: list_projects gives the ids',
  mcpServerExists: 'The MCP server “{name}” already exists: update_mcp_server changes it',
  mcpServerNotFound: 'MCP server “{name}” not found (list_mcp_servers gives the names)',
  mcpServerGivenToChat:
    'The MCP server “{name}” is given to the chat agent: only the user changes it, from the settings',
  mcpServerChatOnlyUser:
    'Only the user gives an MCP server to the chat agent, from the project settings',
  agentProfileExists: 'The profile “{id}” already exists: update_agent_profile changes it',
  agentProfileNotFound: 'Agent profile “{id}” not found (list_agent_profiles gives the ids)',
  agentProfileBuiltin: 'The profile “{id}” is built in: it can be changed but not deleted',
  roleUnknown: 'Unknown role “{role}”: “{chat}” or the id of a profile (list_agent_profiles)',
  workflowTemplateOrWorkflow: 'Give either template or workflow',
  workflowColumnMoves:
    '{detail} (columnMoves: a removed column → its target column); ask the user where to move them',
  settingsValueInvalid: 'Invalid {what}: {detail}',
  skillHasOtherFiles: 'The skill “{name}” had other files than SKILL.md: import its archive again',
  columnReceivedTickets: 'The column “{column}” received tickets since: move them before undoing',

  // Skills
  skillNotFound: 'Skill “{name}” not found',
  skillExists: 'A skill “{name}” already exists',
  skillNameTwice: 'Several skills are named “{name}”',
  skillRenameForbidden:
    'The name of the frontmatter must stay “{name}”: delete the skill and create another one to rename it',
  skillNotFromGit: 'Only skills imported from a git repository can be updated',
  skillRenamedInRepo: 'The skill of this folder of the repository is now named “{name}”',
  skillFrontmatterMissing:
    '{file} must start with a YAML frontmatter (between two --- lines) with name and description',
  skillFrontmatterUnreadable: 'Unreadable frontmatter in {file}: {detail}',
  skillNameMissing: 'The frontmatter of {file} has no name field',
  skillNameInvalid:
    'Invalid skill name “{name}” in {file}: lowercase letters, digits and hyphens, 64 characters maximum',
  skillDescriptionMissing: 'The frontmatter of {file} has no description field',
  skillDescriptionTooLong: 'The description of {file} exceeds {max} characters ({length})',
  skillFileMissing: 'No {file} file in the skill’s folder',
  skillTooLarge: 'Skill too large: {files} files and {max} MB maximum',
  skillFetchFailed: 'Cannot fetch {url}: {detail}',
  skillRepoUrlInvalid: 'Invalid repository URL',
  skillRefInvalid: 'Invalid git ref',
  skillFolderInvalid: 'Invalid folder: {path}',
  skillFolderNotFound: 'Folder “{path}” not found in the repository',
  archiveEmpty: 'The archive holds no SKILL.md file',
  archiveTooLarge: 'Archive too large ({max} MB maximum)',
  archiveExtractedTooLarge: 'Archive too large once extracted ({max} MB and {files} files maximum)',
  archiveInvalid: 'Invalid zip archive',
  archiveCorrupt: 'Invalid zip archive: {detail}',
  archiveAbsolutePath: 'Absolute path forbidden in the archive: {name}',
  archiveForbiddenPath: 'Forbidden path in the archive: {name}',
  archiveSymlink: 'Symbolic link forbidden in the archive: {name}',

  // Tools
  installInProgress: 'Installation in progress',
  harnessNotReady: 'Harness not installed',
  harnessUsedByRun: 'A running run uses this harness',
  harnessUsedByConversation: 'A running conversation uses this harness',
  harnessUsedByProject: 'A project still uses this harness for a step',
  toolNotInstalledByKanbrigade: 'This tool was not installed by Kanbrigade',
  forgeCliNotInstalled: '{command} is not installed',
  miseNotInstalled: 'mise is not installed',
  miseUsedByRun: 'A running run may use these versions',
  miseUsedByPreview: 'A running preview may use these versions',

  // Forges
  forgeNoGithubToken: 'No GitHub token: Settings › Forges and CI, or `gh auth login`',
  forgeNoGitlabToken: 'No GitLab token: Settings › Forges and CI, or `glab auth login`',
  forgeNoToken: 'No token',
  forgeTokenRejected: 'Token refused by the forge (401)',
  forgeAccessDenied: 'Access denied: check the token’s rights (403)',
  forgeNotFound: 'PR or repository not found with this token (404)',
  forgeOwnerNotFound: 'Organization or group not found with this token (404)',
  forgeFailed: '{detail}',
  forgeRepoRefused: 'The forge refused to create the repository: {detail}',
  githubInternalVisibility: 'The “internal” visibility only exists in a GitHub organization',
  githubRepoInvalid: 'Invalid GitHub repository: {path}',
  trackedPrNotFound: 'Tracked PR not found',
  ticketPrNotFound: 'Ticket PR not found',
  apkNotFound: 'APK not found',

  // Automations: what cannot be combined
  automationNameRequired: 'Name the automation',
  automationNeedsForge:
    'The project has no GitHub or GitLab repository: only a schedule or a feed works, with a report or a ticket',
  automationNeedsPr: 'Only possible for an event that always gives a pull request',
  automationAlreadyPr: 'The event may already be a pull request: push to it instead',
  automationNeedsRequest: 'Only possible for a comment, which asks from an issue or a pull request',
  automationMergeNeedsCi: 'Only possible when the CI passed',
  automationTicketMode: 'Not available with this action',
  automationTimezoneInvalid: 'Unknown time zone “{timezone}”',
  automationCronInvalid:
    'Invalid cron expression: five fields expected (minute hour day month weekday)',
  automationLabelRequired: 'Choose the label to watch',
  automationWordRequired: 'Fill in the call word',
  automationAccountRequired: 'Allow at least one account to comment',
  automationFeedUrlInvalid: 'Fill in the address of the feed (http:// or https://)',
  automationColumnRequired: 'Choose the column of the ticket',
  automationColumnStartsAgent:
    'The tickets an agent creates must arrive in a column that starts no agent on its own',
  automationUntrustedColumn:
    'Anyone can trigger this automation: its tickets must arrive in a column that starts no agent on its own. To choose this one, fill in the authors or trust the outside events',
  automationUntrustedWrite:
    'Anyone can trigger this automation: its agent cannot change the code. To allow it, fill in the authors or trust the outside events',
  automationUntrustedMerge:
    'Anyone can trigger this automation: every merge needs an approval. To change it, fill in the authors or trust the outside events',
  automationProfileMissing: 'Choose an agent profile',
  automationProfileCannotPush: 'The profile {profile} cannot push code',
  automationProfileCannotReview: 'The profile {profile} submits no review',
  automationProfileWrites: 'The profile {profile} changes the code: choose one that only reads',
  automationProfileExecutes:
    'Anyone can trigger this automation: the profile {profile}, which runs commands, needs the authors to be filled in',

  automationFeedExternal:
    'The articles of a feed come from outside the project: the agent only reads, with a profile that runs no command, and the tickets arrive in a column that starts no agent on its own. To lift this, trust the outside events',

  // Automations: feeds
  feedUnreachable: 'The feed does not answer: {detail}',
  feedRefused: 'The site of the feed answered with an error (HTTP {status})',
  feedTooLarge: 'The feed is larger than {max} MB',
  feedInvalid: 'This address does not give an RSS or Atom feed',

  // Automations: executions
  automationNotFound: 'Automation not found',
  executionNotFound: 'Execution not found',
  executionStateChanged: 'The execution changed in the meantime: this is no longer possible',
  journalEntryNotFound: 'Journal line not found, or already launched',
  automationsOff: 'The automations of the project are off',
  automationItemGone: 'This item no longer matches the automation',
  automationAgentBusy: 'An agent is already working on it',
  automationAwaitsReview: 'Waits for a review of the latest commit',
  automationReviewRunning: 'Waits for the review in progress',
  automationConflictsUnknown: 'Waits for the forge to look for conflicts',
  automationInterrupted: 'Kanbrigade stopped in the meantime',
  automationRunFailed: 'The agent failed: {detail}',
  automationNoReview: 'The agent submitted no review',
  automationNotPushed: 'The agent committed changes without pushing them',
  automationNoPullRequest: 'The agent committed changes without opening a pull request',
  automationStopped: 'Stopped by the user',
  automationRejected: 'Merge refused by the user',
  automationPrClosed: 'The pull request is no longer open',
  automationPrDraft: 'The pull request is a draft',
  automationPrFork: 'The pull request comes from a fork',
  automationPrConflict: 'The pull request has conflicts',
  automationNewCommit: 'A new commit arrived',
  automationCiNotPassed: 'The CI has not passed on the latest commit',
  automationReviewBlocks: 'The latest review by Kanbrigade has blocking remarks',
  automationMergeRefused: 'The forge refused the merge: {detail}',
  automationTicketLimit: 'This execution already created its {max} ticket(s)',
  runHasNoTicket: 'This run has no ticket',
  runHasNoPullRequest: 'This run is not about a pull request',

  // Previews
  previewNotFound: 'Preview not found',
  previewNotCloned: 'The repository is not cloned yet',
  previewCommandMissing: 'Start command to fill in in the project settings',
  previewNoNodeScript: 'No dev, start or serve script in package.json: fill in the command',
  previewNoPythonApp: 'No manage.py nor any Flask or FastAPI app found: fill in the command',
  previewRootOutside: 'The app’s folder must be inside the repository',
  previewRootMissing: 'Folder {root} missing from the worktree',
  previewTypeUnknown:
    'Unrecognized app type (no package.json, Python or PHP project, nor index.html): choose it in the project settings',
  previewCommandFailed: '“{command}” failed (code {code})',
  previewStopped: 'Preview stopped',
  previewServerStopped: 'The app’s server stopped',
  previewServerExitedNoPort: 'The server stopped ({reason}) without opening a port',
  previewNoServer: 'No server on port {port} after {minutes} min',
  previewMiseFailed: 'Cannot install mise: {detail}',
  previewBrowserUnavailable: 'Server browser unavailable: {detail}',
  browserAddressInvalid: 'Invalid address: {address}',
  browserAddressForbidden: 'Address forbidden from the server’s browser: {url}',
} as const

export type ErrorCode = keyof typeof ERROR_MESSAGES

type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never

/** Parameters of a code, read from its English text. */
export type ErrorParams<C extends ErrorCode> = {
  [K in Placeholders<(typeof ERROR_MESSAGES)[C]>]: string | number
}

export const isErrorCode = (value: unknown): value is ErrorCode =>
  typeof value === 'string' && Object.hasOwn(ERROR_MESSAGES, value)

export const ErrorParamValues = z.record(z.string(), z.union([z.string(), z.number()]))

/** An error to translate: a code of `ERROR_MESSAGES` and its parameters. */
export const ErrorInfo = z.object({
  code: z.string(),
  params: ErrorParamValues.optional(),
})
export type ErrorInfo = z.infer<typeof ErrorInfo>

/** English text of a code, its parameters filled in. */
export function errorMessage(code: ErrorCode, params: Record<string, string | number> = {}) {
  return ERROR_MESSAGES[code].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}
