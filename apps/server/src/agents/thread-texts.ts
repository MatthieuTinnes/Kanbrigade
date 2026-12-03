import type { Locale } from '@kanbrigade/shared'

/**
 * What the platform itself writes in the threads of runs and conversations (statuses, setup
 * failures, run summaries), in one language: the `language` setting of the project's owner.
 */
export interface ThreadTexts {
  // Runs
  unknownAgent(agent: string): string
  starting(role: string, workdir: string): string
  /** Failed setup step, in the thread. */
  stepFailed(label: string, output: string): string
  /** Failed setup step, in the agent's first message. */
  stepFailure(label: string, output: string): string
  miseInstall: string
  installing(tool: string): string
  installFailed(tool: string, error: string): string
  harnessNotInstalled(harness: string): string
  tmuxOpened(session: string, workdir: string): string
  apkReady(fileName: string): string
  noApk: string
  apkFailed(error: string): string
  prRecorded(pr: string): string
  cancelled: string
  interrupted: string
  tmuxLost: string
  sessionEnded: string
  done: string
  /** The answer to a question, with the user's details: `splitDetails` reads it back. */
  answerDetails(choice: string, details: string): string

  // Runs and conversations
  skillShadowed(name: string, path: string): string
  skillsInstalled(skills: string): string
  skillsFailed(error: string): string
  /** `harness`: absent when the harness is the one of the session. */
  mcpServerSkipped(server: string, transport: string, harness?: string): string
  modelUnsupported(model: string): string
  modelRejected(model: string, error: string): string
  effortUnsupported(effort: string): string
  effortRejected(effort: string, error: string): string
  /** `agent`: the run's role, or `chatAgent`. */
  toolRefused(agent: string, tool: string): string
  chatAgent: string
  turnCancelled: string
  modelRefused: string

  // Conversations
  model(model: string | undefined): string
  effort(effort: string | undefined): string
  projectCited(names: string): string
  readsProject(name: string): string
  chatInterrupted: string
  chatStopped: string
  codeNotUpdated(project: string, error: string): string
  /** `project`: absent for the conversation's own project. `at`: branch and short commit. */
  remoteUnreachable(project: string | undefined, at: string, error: string): string
  codeRead(project: string | undefined, at: string): string
  sessionNotResumed(error: string): string
}

const fr: ThreadTexts = {
  unknownAgent: (agent) => `Agent inconnu : ${agent}`,
  starting: (role, workdir) => `Démarrage de l’agent ${role} dans ${workdir}`,
  stepFailed: (label, output) => `${label} : échec\n${output}`,
  stepFailure: (label, output) => `${label} :\n${output}`,
  miseInstall: 'Versions d’outils du projet (mise install)',
  installing: (tool) => `Installation de ${tool}`,
  installFailed: (tool, error) => `Installation de ${tool} impossible : ${error}`,
  harnessNotInstalled: (harness) => `Le harnais ${harness} n’est pas installé`,
  tmuxOpened: (session, workdir) => `Session tmux ${session} ouverte dans ${workdir}`,
  apkReady: (fileName) => `APK disponible par QR code sur la fiche du ticket : ${fileName}`,
  noApk: 'Aucun APK construit pendant l’exécution',
  apkFailed: (error) => `APK non publié : ${error}`,
  prRecorded: (pr) => `Pull request ${pr} enregistrée`,
  cancelled: 'Arrêtée par l’utilisateur',
  interrupted: 'Interrompue par le redémarrage du serveur',
  tmuxLost: 'Session tmux introuvable après le redémarrage',
  sessionEnded: 'Session terminée',
  done: 'Terminé',
  answerDetails: (choice, details) => `${choice}\n\nPrécisions : ${details}`,

  skillShadowed: (name, path) => `Skill ${name} non installé : le dépôt a déjà le sien (${path})`,
  skillsInstalled: (skills) => `Skills installés : ${skills}`,
  skillsFailed: (error) => `Skills non installés : ${error}`,
  mcpServerSkipped: (server, transport, harness) =>
    `Serveur MCP ${server} ignoré : ${harness ?? 'ce harnais'} ne gère pas le transport ${transport}`,
  modelUnsupported: (model) => `Ce harnais ne propose pas de choisir le modèle : ${model} ignoré`,
  modelRejected: (model, error) => `Modèle ${model} refusé (${error}) : modèle par défaut`,
  effortUnsupported: (effort) =>
    `Ce modèle ne propose pas l’effort ${effort} : effort par défaut du modèle`,
  effortRejected: (effort, error) => `Effort ${effort} refusé (${error}) : effort par défaut`,
  toolRefused: (agent, tool) => `Refusé à l’agent ${agent} : ${tool}`,
  chatAgent: 'de discussion',
  turnCancelled: 'Tour annulé par le harnais',
  modelRefused: 'Le modèle a refusé de poursuivre',

  model: (model) => `Modèle : ${model || 'défaut du harnais'}`,
  effort: (effort) => `Effort : ${effort || 'défaut du modèle'}`,
  projectCited: (names) => `Projet cité : ${names}. L’agent lit aussi son code et ses tickets.`,
  readsProject: (name) => `L’agent lit aussi le code et les tickets de ${name}`,
  chatInterrupted: 'Réponse interrompue par le redémarrage du serveur',
  chatStopped: 'Réponse arrêtée',
  codeNotUpdated: (project, error) => `Code de ${project} non mis à jour : ${error}`,
  remoteUnreachable: (project, at, error) =>
    `Dépôt distant injoignable${project ? ` (${project})` : ''} : l’agent lit ${at}\n${error}`,
  codeRead: (project, at) => `Code lu${project ? ` (${project})` : ''} : ${at}`,
  sessionNotResumed: (error) =>
    `Session précédente non reprise (${error}) : l’agent repart sans l’historique`,
}

const en: ThreadTexts = {
  unknownAgent: (agent) => `Unknown agent: ${agent}`,
  starting: (role, workdir) => `Starting the ${role} agent in ${workdir}`,
  stepFailed: (label, output) => `${label}: failed\n${output}`,
  stepFailure: (label, output) => `${label}:\n${output}`,
  miseInstall: 'Project tool versions (mise install)',
  installing: (tool) => `Installing ${tool}`,
  installFailed: (tool, error) => `Could not install ${tool}: ${error}`,
  harnessNotInstalled: (harness) => `The ${harness} harness is not installed`,
  tmuxOpened: (session, workdir) => `tmux session ${session} opened in ${workdir}`,
  apkReady: (fileName) => `APK available by QR code on the ticket's page: ${fileName}`,
  noApk: 'No APK built during the run',
  apkFailed: (error) => `APK not published: ${error}`,
  prRecorded: (pr) => `Pull request ${pr} recorded`,
  cancelled: 'Stopped by the user',
  interrupted: 'Interrupted by the server restart',
  tmuxLost: 'tmux session not found after the restart',
  sessionEnded: 'Session ended',
  done: 'Done',
  answerDetails: (choice, details) => `${choice}\n\nDetails: ${details}`,

  skillShadowed: (name, path) =>
    `Skill ${name} not installed: the repository already has its own (${path})`,
  skillsInstalled: (skills) => `Skills installed: ${skills}`,
  skillsFailed: (error) => `Skills not installed: ${error}`,
  mcpServerSkipped: (server, transport, harness) =>
    `MCP server ${server} skipped: ${harness ?? 'this harness'} does not support the ${transport} transport`,
  modelUnsupported: (model) => `This harness does not offer a choice of model: ${model} ignored`,
  modelRejected: (model, error) => `Model ${model} rejected (${error}): default model`,
  effortUnsupported: (effort) =>
    `This model does not offer the ${effort} effort: the model's default effort`,
  effortRejected: (effort, error) => `Effort ${effort} rejected (${error}): default effort`,
  toolRefused: (agent, tool) => `Refused to the ${agent} agent: ${tool}`,
  chatAgent: 'chat',
  turnCancelled: 'Turn cancelled by the harness',
  modelRefused: 'The model refused to continue',

  model: (model) => `Model: ${model || 'harness default'}`,
  effort: (effort) => `Effort: ${effort || 'model default'}`,
  projectCited: (names) => `Project cited: ${names}. The agent also reads its code and tickets.`,
  readsProject: (name) => `The agent also reads the code and tickets of ${name}`,
  chatInterrupted: 'Answer interrupted by the server restart',
  chatStopped: 'Answer stopped',
  codeNotUpdated: (project, error) => `Code of ${project} not updated: ${error}`,
  remoteUnreachable: (project, at, error) =>
    `Remote repository unreachable${project ? ` (${project})` : ''}: the agent reads ${at}\n${error}`,
  codeRead: (project, at) => `Code read${project ? ` (${project})` : ''}: ${at}`,
  sessionNotResumed: (error) =>
    `Previous session not resumed (${error}): the agent starts over without the history`,
}

const TEXTS: Record<Locale, ThreadTexts> = { fr, en }

export function threadTexts(locale: Locale): ThreadTexts {
  return TEXTS[locale]
}

/**
 * Splits an answer into the options picked and the user's details, whatever the language it
 * was written in (it may predate a change of the setting).
 */
export function splitDetails(answer: string): [picked: string, details: string | undefined] {
  const match = /\n\n(?:Précisions : |Details: )/.exec(answer)
  if (!match) return [answer, undefined]
  return [answer.slice(0, match.index), answer.slice(match.index + match[0].length)]
}
