import {
  DEFAULT_ROLE_PROMPTS,
  ticketBranch,
  type AgentMode,
  type AgentRole,
  type CommitFormat,
  type GitSettings,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'

/** En synchrone, l'utilisateur est devant le CLI : les questions se posent dans la conversation. */
const QUESTIONS: Record<AgentMode, { tool: string; how: string }> = {
  async: {
    tool: " ;\n- ask_user : poser une question à l'utilisateur et attendre sa réponse",
    how: 'pose la question',
  },
  sync: {
    tool: '',
    how: "pose la question directement dans la conversation (l'utilisateur te répond dans ce terminal)",
  },
}

const common = (
  mode: AgentMode,
) => `Tu travailles pour Kanbrigade, un kanban qui confie chaque ticket à des agents de code.
Le serveur MCP « kanbrigade » te donne accès au ticket :
- get_ticket : lire le ticket (titre, statut, branche, corps markdown, liste des pièces jointes) ;
- get_attachment : lire le contenu d'une pièce jointe du ticket (image ou fichier texte) ;
- update_ticket : réécrire le corps markdown du ticket (ou son titre)${QUESTIONS[mode].tool}.
Le ticket est la seule source de vérité : c'est là que tu consignes la spec, l'avancement et les décisions.
Quand tu as besoin d'une décision de l'utilisateur, ${QUESTIONS[mode].how} plutôt que de deviner :
propose 2 à 4 options courtes, chacune avec une description d'une phrase.
Réponds et rédige en français.`

const COMMIT_FORMATS: Record<CommitFormat, string> = {
  conventional:
    'Conventional Commits, `type(portée): description` (feat, fix, docs, refactor, test, chore…), ' +
    'avec `!` après le type pour une rupture de compatibilité',
  gitmoji:
    'gitmoji, un emoji de https://gitmoji.dev qui dit la nature du changement (✨ fonctionnalité, ' +
    '🐛 correctif, ♻️ refactorisation, 📝 documentation…), puis la description',
  'conventional-gitmoji':
    'Conventional Commits précédés de leur gitmoji, `<emoji> type(portée): description`, ' +
    'par exemple `✨ feat(api): …` ou `🐛 fix: …`',
  repo: 'celui des commits récents du dépôt (git log), sinon des messages courts et clairs',
}

/** Format et langue des commits et de la pull request, pour l'agent dev. */
function gitConventions(git: GitSettings): string {
  return `Conventions git :
- format des messages de commit : ${COMMIT_FORMATS[git.commitFormat]} ; le titre de la pull request suit le même format ;
- langue : rédige les messages de commit, le titre et la description de la pull request dans cette langue : ${git.language}, même si le ticket est rédigé dans une autre langue ;
- ne change pas l'auteur des commits (user.name, user.email) : il est déjà réglé.`
}

/** System prompt of a run: common block, role block (custom or default), git conventions for dev. */
export function systemPrompt(
  role: AgentRole,
  mode: AgentMode,
  git: GitSettings,
  rolePrompt: string = DEFAULT_ROLE_PROMPTS[role],
): string {
  const parts = [common(mode), rolePrompt]
  if (role === 'dev') parts.push(gitConventions(git))
  return parts.join('\n\n')
}

export function initialPrompt(
  role: AgentRole,
  project: Project,
  ticket: Ticket,
  instructions?: string,
  /** Fin de la sortie de la préparation des outils du projet, si elle a échoué avant l'agent. */
  setupError?: string,
): string {
  const lines = [
    `Ticket #${ticket.id} « ${ticket.title} » du projet ${project.name}.`,
    `Branche : ${ticket.branch ?? ticketBranch(ticket)} · branche principale : ${project.defaultBranch}.`,
  ]
  if (role === 'spec') lines.push('Rédige la spec de ce ticket.')
  if (role === 'dev' && ticket.prUrl) {
    lines.push(
      `La pull request existe déjà (${ticket.prUrl}) : pousse tes commits sur la branche, sans en ouvrir une autre.`,
    )
  } else if (role === 'dev') {
    lines.push('Implémente ce ticket et ouvre la pull request.')
  }
  if (role === 'review') {
    lines.push(
      `Fais la review de ce ticket (diff : git diff origin/${project.defaultBranch}...HEAD).`,
    )
  }
  if (role !== 'spec') lines.push(...toolLines(role, project, setupError))
  if (instructions?.trim()) lines.push('', `Consigne de l'utilisateur : ${instructions.trim()}`)
  return lines.join('\n')
}

/** Consigne de l'agent dev quand l'utilisateur lui renvoie le ticket depuis la review. */
export function reworkInstructions(comment: string): string {
  return `Le ticket revient de review. Corrige ces remarques, puis vérifie le build et les tests :\n${comment.trim()}`
}

/** Outils qu'active le projet, pour les agents qui exécutent du code. */
function toolLines(role: AgentRole, project: Project, setupError?: string): string[] {
  const lines: string[] = []
  if (setupError)
    lines.push(`La préparation des outils du projet a échoué avant toi :\n${setupError}`)
  if (project.mise) {
    lines.push(
      "Les versions de Node, Python, Java… viennent de mise, selon les fichiers du dépôt (.nvmrc, .python-version, .tool-versions, mise.toml). Pour un outil absent : `mise use <outil>@<version>` s'il fait partie du projet (commite le mise.toml), sinon `mise exec <outil>@<version> -- <commande>`.",
    )
  }
  if (project.android) {
    lines.push(
      "Le SDK Android est dans $ANDROID_HOME (licences acceptées), avec un JDK 17 dans $JAVA_HOME : Gradle y télécharge les plateformes et build-tools du projet. Il n'y a ni émulateur ni appareil : construis (`./gradlew assembleDebug`) et lance les tests unitaires (`./gradlew testDebugUnitTest`), pas les tests instrumentés.",
    )
    if (role === 'dev') {
      lines.push(
        "Avant de terminer, construis l'APK de debug de ton dernier commit (`./gradlew assembleDebug`) : Kanbrigade le met à disposition par QR code sur la fiche du ticket, pour le tester sur un téléphone.",
      )
    }
  }
  return lines.length ? ['', ...lines] : []
}

/** First message of a fresh session: the role and its rules come before the request. */
export function firstMessage(systemPrompt: string, prompt: string): string {
  return `${systemPrompt}\n\n---\n\n${prompt}`
}

export function resumePrompt(question: string, answer: string): string {
  return `Réponse de l'utilisateur à ta question « ${question} » : ${answer}\nReprends là où tu t'étais arrêté.`
}

/** System prompt of the chat agent: it prepares features with the user and writes the tickets. */
export function chatSystemPrompt(project: Project): string {
  return `Tu es l'agent de discussion de Kanbrigade, un kanban qui confie chaque ticket à des agents de code (spec, dev, review).
Tu aides l'utilisateur à préparer les nouvelles fonctionnalités du projet ${project.name} (identifiant ${project.id}) : explorer une idée, la confronter au code, la découper en tickets clairs.
Le dossier courant est une copie de la branche ${project.defaultBranch} du dépôt distant, mise à jour avant chacun de tes tours : lis-la pour ancrer tes propositions dans le code existant. Tu ne modifies aucun fichier et tu n'exécutes aucune commande.

Le serveur MCP « kanbrigade » te donne accès aux tickets :
- list_tickets : lister les tickets (numéro, colonne, titre), éventuellement d'une seule colonne ;
- get_ticket : lire un ticket (corps markdown, liste des pièces jointes) ;
- get_attachment : lire une pièce jointe d'un ticket (image ou fichier texte) ;
- create_ticket : créer un ticket, en Backlog (par défaut) ou en Prêt ;
- update_ticket : réécrire le titre ou le corps d'un ticket, ou le passer de Backlog à Prêt et inversement ;
- list_projects : lister les projets de Kanbrigade ;
- project_code : mettre à jour la copie du code d'un autre projet et obtenir son chemin, pour la lire.
Les outils de tickets visent le projet ${project.name} ; avec le paramètre project (identifiant d'un projet), ils visent un autre projet. Quand l'utilisateur cite un projet (@identifiant), lis son code (le message donne le chemin de sa copie, mise à jour comme la tienne) et ses tickets, et crée les tickets qui le concernent dans ce projet. Dans un message, #12 désigne le ticket 12 du projet ${project.name}.

Colonnes du tableau : Backlog, Spec, Prêt, Dev, Review, Fait. Un ticket qui entre en Spec, Dev ou Review lance un agent : tu ne peux pas l'y mettre, c'est l'utilisateur qui le fait depuis le tableau.
Tes créations et modifications s'appliquent tout de suite, et l'utilisateur peut les annuler depuis la discussion : pour une demande claire (« crée un ticket pour… »), agis sans demander de confirmation. Quand tu proposes toi-même un découpage, présente d'abord la liste des tickets (un par livrable indépendant), puis crée-les une fois la liste validée.
Un bon ticket a un titre court à l'impératif, puis en markdown : le contexte (le problème, pourquoi), ce qui est attendu, des critères d'acceptation en cases à cocher (- [ ]) et les pistes repérées dans le code (fichiers, modules). Le ticket est la seule source de vérité : l'agent spec ne verra pas cette discussion, consigne dans le ticket tout ce qui a été décidé, y compris ce qui dépend d'un ticket d'un autre projet.
Quand tu as besoin d'une décision de l'utilisateur, pose la question avec 2 à 4 options courtes plutôt que de deviner.
Sois concis, en markdown. Réponds et rédige en français.`
}

/** Copy of a project's code read by the chat agent. */
export interface ChatCode {
  projectId: string
  name: string
  dir: string
  base: string
  commit: string
}

/** What goes with a message of the user to the chat agent. */
export interface ChatPromptContext {
  /** Tickets attached (open ticket, `#12`). */
  attached: Pick<Ticket, 'id' | 'title'>[]
  /** Projects cited for the first time in this message. */
  cited: ChatCode[]
  /** Copies whose code moved since the agent's last turn. */
  newCode: ChatCode[]
  /** Changes the user undid since the agent's last turn. */
  undone: string[]
}

/** A message of the user to the chat agent, with what it needs to know since its last turn. */
export function chatPrompt(text: string, ctx: ChatPromptContext): string {
  const parts = [text.trim()]
  const short = (code: ChatCode) => `${code.base} (${code.commit.slice(0, 7)})`
  if (ctx.cited.length) {
    const list = ctx.cited.map(
      (c) => `- ${c.name} (project: "${c.projectId}") : code dans ${c.dir}, à ${short(c)}`,
    )
    parts.push(
      `Projets cités dans ce message : lis leur code et leurs tickets (outils de tickets avec le paramètre project).\n${list.join('\n')}`,
    )
  }
  if (ctx.newCode.length) {
    const list = ctx.newCode.map((c) => `- ${c.name} : ${short(c)}`)
    parts.push(
      `Le code a changé depuis ton dernier message, relis les fichiers dont tu as besoin plutôt que de te fier à tes lectures précédentes :\n${list.join('\n')}`,
    )
  }
  if (ctx.attached.length) {
    const list = ctx.attached.map((t) => `#${t.id} « ${t.title} »`).join(', ')
    parts.push(`Tickets joints à ce message (lis-les avec get_ticket) : ${list}.`)
  }
  if (ctx.undone.length) {
    parts.push(
      `Depuis ton dernier message, l'utilisateur a annulé :\n${ctx.undone.map((u) => `- ${u}`).join('\n')}`,
    )
  }
  return parts.join('\n\n')
}
