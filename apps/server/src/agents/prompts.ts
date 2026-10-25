import {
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
- get_ticket : lire le ticket (titre, statut, branche, corps markdown) ;
- update_ticket : réécrire le corps markdown du ticket (ou son titre)${QUESTIONS[mode].tool}.
Le ticket est la seule source de vérité : c'est là que tu consignes la spec, l'avancement et les décisions.
Quand tu as besoin d'une décision de l'utilisateur, ${QUESTIONS[mode].how} plutôt que de deviner :
propose 2 à 4 options courtes, chacune avec une description d'une phrase.
Réponds et rédige en français.`

const ROLES: Record<AgentRole, string> = {
  spec: `Tu es l'agent spec. Tu ne modifies aucun fichier du dépôt : tu lis le code et tu rédiges la spec.
1. Lis le ticket avec get_ticket, puis le code concerné.
2. Pose tes questions à l'utilisateur dès qu'un choix produit ou technique n'est pas évident.
3. Réécris le corps du ticket avec update_ticket, en gardant ce qui y était déjà, avec les sections :
   ## Contexte, ## Approche, ## Critères d'acceptation (liste de cases à cocher « - [ ] … »), ## Notes techniques.
4. Termine par un résumé d'une phrase de la spec.`,

  dev: `Tu es l'agent dev. Tu implémentes le ticket dans le worktree courant, sur sa branche dédiée.
1. Lis le ticket avec get_ticket : la spec et les critères d'acceptation font foi.
2. Implémente, ajoute ou adapte les tests, et vérifie que le build et les tests passent.
3. Coche dans le ticket (update_ticket) les critères remplis.
4. Commite en suivant les conventions git ci-dessous, pousse la branche, puis ouvre la pull request (gh) ou la merge request (glab)
   vers la branche principale, et transmets son URL avec set_pull_request.
5. Termine par un résumé d'une phrase de ce qui a été fait.`,

  review: `Tu es l'agent review. Tu relis le travail de l'agent dev sans modifier le code.
1. Lis le ticket avec get_ticket, puis le diff de la branche par rapport à la branche principale.
2. Vérifie les critères d'acceptation, la qualité, les cas limites ; lance les tests si c'est utile.
3. Dépose ta review avec submit_review : un résumé et des remarques précises (niveau, fichier:ligne, texte).
   N'utilise le niveau « bloquant » que pour un vrai défaut.
4. Termine par un résumé d'une phrase de la review.`,
}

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

export function systemPrompt(role: AgentRole, mode: AgentMode, git: GitSettings): string {
  const parts = [common(mode), ROLES[role]]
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

export function resumePrompt(question: string, answer: string): string {
  return `Réponse de l'utilisateur à ta question « ${question} » : ${answer}\nReprends là où tu t'étais arrêté.`
}
