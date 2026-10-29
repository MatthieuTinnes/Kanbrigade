import { z } from 'zod'
import type { AgentRole } from './column.js'

/** A custom role prompt; empty (or blank): fall back to the next level. */
const RolePrompt = z.string().max(20_000)

/**
 * Role block of each agent's system prompt. The common block (MCP tools, questions, language)
 * and the git conventions are always added by Kanbrigade.
 */
export const AgentPrompts = z.object({
  spec: RolePrompt,
  dev: RolePrompt,
  review: RolePrompt,
})
export type AgentPrompts = z.infer<typeof AgentPrompts>

export const DEFAULT_AGENT_PROMPTS: AgentPrompts = { spec: '', dev: '', review: '' }

/** Role blocks used when neither the project nor the application overrides them. */
export const DEFAULT_ROLE_PROMPTS: Record<AgentRole, string> = {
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

/** Role block for a run: the project's prompt, else the application's, else the default. */
export function resolveRolePrompt(
  role: AgentRole,
  app: AgentPrompts,
  project: AgentPrompts,
): string {
  return project[role].trim() || app[role].trim() || DEFAULT_ROLE_PROMPTS[role]
}
