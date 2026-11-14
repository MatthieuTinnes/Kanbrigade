import {
  AgentProfile,
  CHAT_ROLE,
  columnTitle,
  DefaultAgents,
  emptyMcpServer,
  findProfile,
  isBuiltinProfile,
  McpServerConfig,
  templateWorkflow,
  Workflow,
  WORKFLOW_TEMPLATES,
  workflowRoles,
  type ChatSettingsAction,
  type ChatTicketMove,
  type McpActivations,
  type Project,
  type Settings,
  type SkillSnapshot,
  type WorkflowSnapshot,
  type WorkflowTemplateId,
} from '@kanbrigade/shared'
import type { z } from 'zod'
import { conflict, HttpError, notFound } from '../lib/http-error.js'
import type { ProjectService } from '../projects/project-service.js'
import { maskMcpServer, type SettingsService } from '../settings/settings-service.js'
import { SKILL_FILE } from '../skills/skill-files.js'
import type { SkillLibraries, SkillService } from '../skills/skill-service.js'

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never

/** A change of the chat agent before it is recorded in the thread. */
export type SettingsChange = DistributiveOmit<ChatSettingsAction, 'undone'>

/** What the settings tools of a conversation reach. */
export interface SettingsScope {
  /** Owner of the conversation's project: the settings changed are theirs. */
  owner: string
  /** Project of the owner a tool aims at: the one given, else the conversation's. */
  project(project?: string): Project
  /** Records a change in the thread, with what it takes to undo it. */
  record(change: SettingsChange, text: string): void
}

export type McpServerInput = Partial<McpServerConfig> & { name: string }
export type AgentProfileInput = Partial<AgentProfile> & { id: string }

export interface SetWorkflowInput {
  template?: WorkflowTemplateId
  workflow?: Workflow
  columnMoves?: Record<string, string>
  defaultAgents?: DefaultAgents
  project?: string
}

export interface RolesInput {
  name: string
  role: string
  enabled: boolean
  project?: string
}

export interface GitSkillsInput {
  url: string
  ref?: string
  path?: string
  paths?: string[]
}

const json = (value: unknown) => JSON.stringify(value, null, 2)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sameRoles = (a: string[], b: string[]) => same([...a].sort(), [...b].sort())

/**
 * The settings the chat agent changes, for the owner of the conversation's project: the MCP
 * catalog, the skill library, the agent profiles, and their projects' activations and workflows.
 * Never the instance's settings, the forge tokens nor the accounts. Each change goes through the
 * same services as the settings pages (validation, guards, events) and is recorded with the
 * previous state, so that `undo` puts it back.
 */
export class ChatSettings {
  constructor(
    private readonly settings: Pick<SettingsService, 'forUser' | 'update'>,
    private readonly projects: Pick<
      ProjectService,
      'get' | 'list' | 'update' | 'moveTickets' | 'tickets'
    >,
    private readonly skills: Pick<SkillLibraries, 'of'>,
  ) {}

  // ── MCP servers ──────────────────────────────────────────────────────────

  listMcpServers(scope: SettingsScope, project?: string): string {
    const target = scope.project(project)
    const servers = this.#catalog(scope.owner).map((server) => ({
      ...maskMcpServer(server),
      roles: target.mcpServers[server.name] ?? [],
    }))
    if (!servers.length) return 'Aucun serveur MCP dans le catalogue.'
    return (
      `Catalogue des serveurs MCP (valeurs des en-têtes et variables masquées ; roles : rôles ` +
      `qui le reçoivent dans le projet ${target.name}) :\n${json(servers)}`
    )
  }

  createMcpServer(scope: SettingsScope, input: McpServerInput): string {
    const catalog = this.#catalog(scope.owner)
    if (catalog.some((s) => s.name === input.name)) {
      throw conflict(`Le serveur MCP « ${input.name} » existe déjà : update_mcp_server le modifie`)
    }
    const server = parse(McpServerConfig, { ...emptyMcpServer(), ...defined(input) }, 'Serveur MCP')
    this.#saveCatalog(scope.owner, [...catalog, server])
    const after = this.#server(scope.owner, server.name)!
    scope.record(
      { target: 'mcpServer', type: 'created', name: server.name, after },
      `Serveur MCP « ${server.name} » ajouté`,
    )
    return (
      `Serveur MCP « ${server.name} » ajouté au catalogue :\n${json(maskMcpServer(after))}\n` +
      'set_project_mcp_servers le donne à un rôle d’un projet.'
    )
  }

  /** The values sent back masked keep their stored value. */
  updateMcpServer(scope: SettingsScope, input: McpServerInput): string {
    const before = this.#requireServer(scope.owner, input.name)
    const server = parse(McpServerConfig, { ...before, ...defined(input) }, 'Serveur MCP')
    if (!same(before, server) && this.#givenToChat(scope.owner, server.name)) {
      throw new HttpError(
        403,
        `Le serveur MCP « ${server.name} » est donné à l’agent de discussion : seul l’utilisateur le modifie, depuis les réglages`,
      )
    }
    this.#saveCatalog(
      scope.owner,
      this.#catalog(scope.owner).map((s) => (s.name === server.name ? server : s)),
    )
    const after = this.#server(scope.owner, server.name)!
    if (same(before, after)) return `Rien à modifier sur le serveur MCP « ${server.name} ».`
    scope.record(
      { target: 'mcpServer', type: 'updated', name: server.name, before, after },
      `Serveur MCP « ${server.name} » modifié`,
    )
    return `Serveur MCP « ${server.name} » modifié :\n${json(maskMcpServer(after))}`
  }

  /** The projects drop it too (`pruneMcpServers`); their roles are kept to undo. */
  deleteMcpServer(scope: SettingsScope, name: string): string {
    const before = this.#requireServer(scope.owner, name)
    const projects = this.#rolesOf(scope.owner, (p) => p.mcpServers, name)
    this.#saveCatalog(
      scope.owner,
      this.#catalog(scope.owner).filter((s) => s.name !== name),
    )
    scope.record(
      { target: 'mcpServer', type: 'deleted', name, before, projects },
      `Serveur MCP « ${name} » supprimé`,
    )
    return `Serveur MCP « ${name} » supprimé du catalogue et des projets.`
  }

  // ── Skills ───────────────────────────────────────────────────────────────

  async listSkills(scope: SettingsScope, project?: string): Promise<string> {
    const target = scope.project(project)
    const skills = (await this.#library(scope).list()).map((skill) => ({
      name: skill.name,
      description: skill.description,
      source: skill.source,
      roles: target.skills[skill.name] ?? [],
    }))
    if (!skills.length) return 'Aucun skill dans la bibliothèque.'
    return `Bibliothèque de skills (roles : rôles qui le reçoivent dans le projet ${target.name}) :\n${json(skills)}`
  }

  async getSkill(scope: SettingsScope, name: string): Promise<string> {
    const skill = await this.#library(scope).get(name)
    return (
      `Skill « ${skill.name} » (source : ${skill.source.type}) · fichiers : ${skill.files.join(', ')}\n\n` +
      `${SKILL_FILE} :\n${skill.content}`
    )
  }

  async createSkill(scope: SettingsScope, content: string): Promise<string> {
    const library = this.#library(scope)
    const skill = await library.create(content)
    scope.record(
      {
        target: 'skill',
        type: 'created',
        name: skill.name,
        after: await snapshotSkill(library, skill.name),
      },
      `Skill « ${skill.name} » créé`,
    )
    return `Skill « ${skill.name} » créé. set_project_skills le donne à un rôle d’un projet.`
  }

  async editSkill(scope: SettingsScope, name: string, content: string): Promise<string> {
    const library = this.#library(scope)
    const before = await snapshotSkill(library, name)
    if (before.content === content) return `Rien à modifier sur le skill « ${name} ».`
    await library.edit(name, content)
    scope.record(
      { target: 'skill', type: 'updated', name, before, after: await snapshotSkill(library, name) },
      `Skill « ${name} » modifié`,
    )
    return `Skill « ${name} » modifié.`
  }

  async deleteSkill(scope: SettingsScope, name: string): Promise<string> {
    const library = this.#library(scope)
    const before = await snapshotSkill(library, name)
    const projects = this.#rolesOf(scope.owner, (p) => p.skills, name)
    await library.delete(name)
    scope.record(
      { target: 'skill', type: 'deleted', name, before, projects },
      `Skill « ${name} » supprimé`,
    )
    return `Skill « ${name} » supprimé de la bibliothèque et des projets.`
  }

  /** Without `paths`, lists the skills of the repository; with them, imports those. */
  async importGitSkills(scope: SettingsScope, input: GitSkillsInput): Promise<string> {
    const library = this.#library(scope)
    const body = { url: input.url, ref: input.ref ?? '', path: input.path ?? '' }
    if (!input.paths?.length) {
      const scan = await library.scanGit(body)
      if (!scan.skills.length) return `Aucun SKILL.md dans ${input.url} (commit ${scan.commit}).`
      return (
        `Skills de ${input.url} (commit ${scan.commit}) ; rappelle import_git_skills avec les ` +
        `paths choisis pour les importer :\n${json(scan.skills)}`
      )
    }
    const skills = await library.importGit({ ...body, paths: input.paths })
    for (const skill of skills) {
      scope.record(
        {
          target: 'skill',
          type: 'created',
          name: skill.name,
          after: await snapshotSkill(library, skill.name),
        },
        `Skill « ${skill.name} » importé`,
      )
    }
    return `Skills importés : ${skills.map((s) => s.name).join(', ')}.`
  }

  // ── Agent profiles ───────────────────────────────────────────────────────

  listAgentProfiles(scope: SettingsScope): string {
    const projects = this.projects.list(scope.owner)
    const profiles = this.#profiles(scope.owner).map((profile) => ({
      ...profile,
      builtin: isBuiltinProfile(profile.id),
      usedBy: projects
        .filter((p) => workflowRoles(p.workflow).includes(profile.id))
        .map((p) => p.id),
    }))
    return (
      'Bibliothèque des profils d’agents (builtin : intégré, modifiable mais pas supprimable ; ' +
      `usedBy : projets dont une colonne le lance) :\n${json(profiles)}`
    )
  }

  createAgentProfile(scope: SettingsScope, input: AgentProfileInput): string {
    const profiles = this.#profiles(scope.owner)
    if (findProfile(profiles, input.id)) {
      throw conflict(`Le profil « ${input.id} » existe déjà : update_agent_profile le modifie`)
    }
    const profile = parse(
      AgentProfile,
      { tools: [], git: false, model: '', prompt: '', ...defined(input) },
      'Profil d’agent',
    )
    this.#saveProfiles(scope.owner, [...profiles, profile])
    const after = findProfile(this.#profiles(scope.owner), profile.id)!
    scope.record(
      { target: 'agentProfile', type: 'created', name: profile.id, after },
      `Profil d’agent « ${profile.name} » créé`,
    )
    return `Profil d’agent « ${profile.id} » créé : une colonne du workflow le lance (set_workflow).`
  }

  updateAgentProfile(scope: SettingsScope, input: AgentProfileInput): string {
    const before = this.#requireProfile(scope.owner, input.id)
    const profile = parse(AgentProfile, { ...before, ...defined(input) }, 'Profil d’agent')
    this.#saveProfiles(
      scope.owner,
      this.#profiles(scope.owner).map((p) => (p.id === profile.id ? profile : p)),
    )
    const after = findProfile(this.#profiles(scope.owner), profile.id)!
    if (same(before, after)) return `Rien à modifier sur le profil « ${profile.id} ».`
    scope.record(
      { target: 'agentProfile', type: 'updated', name: profile.id, before, after },
      `Profil d’agent « ${profile.name} » modifié`,
    )
    return `Profil d’agent « ${profile.id} » modifié.`
  }

  /** Refused for a built-in profile, and by the settings' guard for a profile still in use. */
  deleteAgentProfile(scope: SettingsScope, id: string): string {
    const before = this.#requireProfile(scope.owner, id)
    if (isBuiltinProfile(id)) {
      throw conflict(`Le profil « ${id} » est intégré : il se modifie mais ne se supprime pas`)
    }
    this.#saveProfiles(
      scope.owner,
      this.#profiles(scope.owner).filter((p) => p.id !== id),
    )
    scope.record(
      { target: 'agentProfile', type: 'deleted', name: id, before },
      `Profil d’agent « ${before.name} » supprimé`,
    )
    return `Profil d’agent « ${id} » supprimé.`
  }

  // ── Project activations ──────────────────────────────────────────────────

  /**
   * The chat agent never gives itself an MCP server: a stdio server's command runs when its
   * session starts, which would let an agent that only reads run anything.
   */
  async setProjectMcpServer(scope: SettingsScope, input: RolesInput): Promise<string> {
    const project = scope.project(input.project)
    this.#requireServer(scope.owner, input.name)
    this.#checkRole(scope.owner, input.role)
    if (input.role === CHAT_ROLE && input.enabled) {
      throw new HttpError(
        403,
        'Seul l’utilisateur donne un serveur MCP à l’agent de discussion, depuis les réglages du projet',
      )
    }
    const before = project.mcpServers[input.name] ?? []
    const after = toggle(before, input.role, input.enabled)
    if (sameRoles(before, after)) return `Rien à changer : ${activation(input, project)}.`
    await this.projects.update(project.id, {
      mcpServers: withRoles(project.mcpServers, input.name, after),
    })
    scope.record(
      {
        target: 'projectMcpServers',
        type: 'updated',
        projectId: project.id,
        name: input.name,
        before,
        after,
      },
      `Serveur MCP « ${input.name} » : ${after.join(', ') || 'aucun rôle'} (${project.name})`,
    )
    return `C’est fait : ${activation(input, project)}.`
  }

  async setProjectSkill(scope: SettingsScope, input: RolesInput): Promise<string> {
    const project = scope.project(input.project)
    await this.#library(scope).get(input.name)
    this.#checkRole(scope.owner, input.role)
    const before = project.skills[input.name] ?? []
    const after = toggle(before, input.role, input.enabled)
    if (sameRoles(before, after)) return `Rien à changer : ${activation(input, project)}.`
    await this.projects.update(project.id, {
      skills: withRoles(project.skills, input.name, after),
    })
    scope.record(
      {
        target: 'projectSkills',
        type: 'updated',
        projectId: project.id,
        name: input.name,
        before,
        after,
      },
      `Skill « ${input.name} » : ${after.join(', ') || 'aucun rôle'} (${project.name})`,
    )
    return `C’est fait : ${activation(input, project)}.`
  }

  // ── Workflow ─────────────────────────────────────────────────────────────

  async getWorkflow(scope: SettingsScope, project?: string): Promise<string> {
    const target = scope.project(project)
    const language = this.#language(scope.owner)
    const tickets = target.status === 'ready' ? await this.projects.tickets(target.id).list() : []
    const roles = workflowRoles(target.workflow)
    const workflow = {
      columns: target.workflow.columns.map((column) => ({
        ...column,
        label: columnTitle(column, language),
        tickets: tickets.filter((t) => t.status === column.id).length,
      })),
      entry: target.workflow.entry,
      done: target.workflow.done,
    }
    const harnesses = Object.fromEntries(roles.map((role) => [role, target.defaultAgents[role]]))
    return (
      `Workflow du projet ${target.name} (title vide : label traduit d’après l’id ; tickets : ` +
      `nombre de tickets de la colonne) :\n${json(workflow)}\n\n` +
      `Harnais de chaque profil (defaultAgents) :\n${json(harnesses)}`
    )
  }

  listWorkflowTemplates(): string {
    return (
      'Modèles de workflow (template de set_workflow) ; un profil qu’un modèle nomme et que la ' +
      `bibliothèque n’a pas y est ajouté :\n${json(WORKFLOW_TEMPLATES)}`
    )
  }

  /**
   * Replaces a project's workflow; the tickets of the removed columns go where `columnMoves`
   * says, without starting any agent, and are recorded to be put back.
   */
  async setWorkflow(scope: SettingsScope, input: SetWorkflowInput): Promise<string> {
    if (Boolean(input.template) === Boolean(input.workflow)) {
      throw new HttpError(400, 'Donne soit template, soit workflow')
    }
    const project = scope.project(input.project)
    const workflow = parse(
      Workflow,
      input.workflow ?? templateWorkflow(input.template!),
      'Workflow',
    )
    const columnMoves = input.columnMoves ?? {}
    const defaultAgents =
      input.defaultAgents &&
      parse(DefaultAgents, { ...project.defaultAgents, ...input.defaultAgents }, 'defaultAgents')
    const before = workflowSnapshot(project)
    const moves = await this.#moves(project, workflow, columnMoves)
    let updated: Project
    try {
      updated = await this.projects.update(project.id, {
        workflow,
        columnMoves,
        ...(defaultAgents && { defaultAgents }),
      })
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 409) {
        throw new HttpError(
          409,
          `${error.message} (columnMoves : { "colonne retirée": "colonne cible" }) ; demande ` +
            'à l’utilisateur où les déplacer',
        )
      }
      throw error
    }
    const after = workflowSnapshot(updated)
    if (same(before, after)) return `Le workflow du projet ${project.name} ne change pas.`
    scope.record(
      {
        target: 'workflow',
        type: 'updated',
        projectId: project.id,
        name: project.name,
        before,
        after,
        moves,
      },
      `Workflow du projet ${project.name} modifié`,
    )
    const moved = moves.length
      ? ` ${moves.length} ticket${moves.length > 1 ? 's' : ''} déplacé${moves.length > 1 ? 's' : ''}.`
      : ''
    return `Workflow du projet ${project.name} remplacé.${moved}`
  }

  // ── Undo ─────────────────────────────────────────────────────────────────

  /**
   * Puts back the state before a change; refused when the setting changed since. Returns what
   * was undone, to tell the agent.
   */
  async undo(owner: string, action: ChatSettingsAction): Promise<string> {
    switch (action.target) {
      case 'mcpServer':
        await this.#undoMcpServer(owner, action)
        break
      case 'agentProfile':
        this.#undoProfile(owner, action)
        break
      case 'skill':
        await this.#undoSkill(owner, action)
        break
      case 'projectMcpServers':
      case 'projectSkills':
        await this.#undoRoles(action)
        break
      case 'workflow':
        await this.#undoWorkflow(action)
        break
    }
    const what = describe(action)
    if (action.type === 'created') return `la création ${what} (supprimé)`
    if (action.type === 'deleted') return `la suppression ${what} (remis)`
    return `ta modification ${what} (remis comme avant)`
  }

  async #undoMcpServer(
    owner: string,
    action: Extract<ChatSettingsAction, { target: 'mcpServer' }>,
  ) {
    const current = this.#server(owner, action.name)
    if (!same(current, action.after)) throw changedSince(describe(action))
    const others = this.#catalog(owner).filter((s) => s.name !== action.name)
    if (action.type === 'created') return this.#saveCatalog(owner, others)
    this.#saveCatalog(
      owner,
      action.type === 'updated'
        ? this.#catalog(owner).map((s) => (s.name === action.name ? action.before! : s))
        : [...others, action.before!],
    )
    await this.#restoreRoles(owner, action.projects, 'mcpServers', action.name)
  }

  #undoProfile(owner: string, action: Extract<ChatSettingsAction, { target: 'agentProfile' }>) {
    const profiles = this.#profiles(owner)
    if (!same(findProfile(profiles, action.name), action.after)) {
      throw changedSince(describe(action))
    }
    if (action.type === 'created') {
      return this.#saveProfiles(
        owner,
        profiles.filter((p) => p.id !== action.name),
      )
    }
    this.#saveProfiles(
      owner,
      action.type === 'updated'
        ? profiles.map((p) => (p.id === action.name ? action.before! : p))
        : [...profiles, action.before!],
    )
  }

  async #undoSkill(owner: string, action: Extract<ChatSettingsAction, { target: 'skill' }>) {
    const library = this.skills.of(owner)
    const current = await snapshotSkill(library, action.name).catch((error: unknown) => {
      if (error instanceof HttpError && error.statusCode === 404) return undefined
      throw error
    })
    if (current?.content !== action.after?.content) throw changedSince(describe(action))
    if (action.type === 'created') return library.delete(action.name)
    const before = action.before!
    if (action.type === 'updated') {
      await library.edit(action.name, before.content)
      return
    }
    if (before.source.type === 'git') {
      await library.importGit({
        url: before.source.url,
        ref: before.source.ref,
        paths: [before.source.path],
      })
    } else if (before.files.some((file) => file !== SKILL_FILE)) {
      throw conflict(
        `Le skill « ${action.name} » avait d’autres fichiers que ${SKILL_FILE} : réimportez son archive`,
      )
    } else {
      await library.create(before.content)
    }
    await this.#restoreRoles(owner, action.projects, 'skills', action.name)
  }

  async #undoRoles(
    action: Extract<ChatSettingsAction, { target: 'projectMcpServers' | 'projectSkills' }>,
  ) {
    const key = action.target === 'projectMcpServers' ? 'mcpServers' : 'skills'
    const project = this.projects.get(action.projectId)
    if (!sameRoles(project[key][action.name] ?? [], action.after)) {
      throw changedSince(describe(action))
    }
    await this.projects.update(project.id, {
      [key]: withRoles(project[key], action.name, action.before),
    })
  }

  /**
   * Puts back the workflow and the harnesses, then the tickets the change moved, into their
   * column. A ticket that arrived since in a column the undo removes refuses it.
   */
  async #undoWorkflow(action: Extract<ChatSettingsAction, { target: 'workflow' }>) {
    const project = this.projects.get(action.projectId)
    if (!same(workflowSnapshot(project), action.after)) throw changedSince(describe(action))
    const kept = new Set(action.before.workflow.columns.map((c) => c.id))
    const removed = new Set(project.workflow.columns.map((c) => c.id).filter((id) => !kept.has(id)))
    const tickets = project.status === 'ready' ? await this.projects.tickets(project.id).list() : []
    // The tickets moved by the change that are still where it put them.
    const back = action.moves.filter((m) =>
      tickets.some((t) => t.id === m.ticketId && t.status === m.to),
    )
    const stranger = tickets.find(
      (t) => removed.has(t.status) && !back.some((m) => m.ticketId === t.id),
    )
    if (stranger) {
      throw conflict(
        `La colonne « ${stranger.status} » a reçu des tickets depuis : déplacez-les avant d’annuler`,
      )
    }
    await this.projects.update(project.id, {
      workflow: action.before.workflow,
      defaultAgents: action.before.defaultAgents,
      // Parked in the entry column on the way, then put back below.
      columnMoves: Object.fromEntries([...removed].map((id) => [id, action.before.workflow.entry])),
    })
    await this.projects.moveTickets(
      project.id,
      back.map((m) => ({ id: m.ticketId, to: m.from })),
    )
  }

  // ── Internal ─────────────────────────────────────────────────────────────

  #library(scope: SettingsScope): SkillService {
    return this.skills.of(scope.owner)
  }

  #language(owner: string): Settings['language'] {
    return this.settings.forUser(owner).language
  }

  #catalog(owner: string): McpServerConfig[] {
    return this.settings.forUser(owner).mcpServers
  }

  #server(owner: string, name: string): McpServerConfig | undefined {
    return this.#catalog(owner).find((s) => s.name === name)
  }

  #requireServer(owner: string, name: string): McpServerConfig {
    const server = this.#server(owner, name)
    if (!server) throw notFound(`Serveur MCP « ${name} » (list_mcp_servers donne les noms)`)
    return server
  }

  #saveCatalog(owner: string, mcpServers: McpServerConfig[]) {
    this.settings.update(owner, { mcpServers }, { admin: false })
  }

  #profiles(owner: string): AgentProfile[] {
    return this.settings.forUser(owner).agentProfiles
  }

  #requireProfile(owner: string, id: string): AgentProfile {
    const profile = findProfile(this.#profiles(owner), id)
    if (!profile) throw notFound(`Profil d’agent « ${id} » (list_agent_profiles donne les ids)`)
    return profile
  }

  #saveProfiles(owner: string, agentProfiles: AgentProfile[]) {
    this.settings.update(owner, { agentProfiles }, { admin: false })
  }

  /** Whether one of the owner's projects gives the server to the chat agent. */
  #givenToChat(owner: string, name: string): boolean {
    return Object.values(this.#rolesOf(owner, (p) => p.mcpServers, name)).some((roles) =>
      roles.includes(CHAT_ROLE),
    )
  }

  /** A role is the chat agent's or a profile of the library. */
  #checkRole(owner: string, role: string) {
    if (role === CHAT_ROLE || findProfile(this.#profiles(owner), role)) return
    throw new HttpError(
      400,
      `Rôle « ${role} » inconnu : "${CHAT_ROLE}" ou l’id d’un profil (list_agent_profiles)`,
    )
  }

  /** Roles of each project of the owner that gets the server or skill `name`. */
  #rolesOf(
    owner: string,
    activations: (project: Project) => McpActivations,
    name: string,
  ): Record<string, string[]> {
    return Object.fromEntries(
      this.projects
        .list(owner)
        .filter((p) => activations(p)[name]?.length)
        .map((p) => [p.id, activations(p)[name]!]),
    )
  }

  /** Gives back the roles a deleted server or skill had in the projects still there. */
  async #restoreRoles(
    owner: string,
    roles: Record<string, string[]> | undefined,
    key: 'mcpServers' | 'skills',
    name: string,
  ) {
    const projects = this.projects.list(owner)
    for (const [projectId, list] of Object.entries(roles ?? {})) {
      const project = projects.find((p) => p.id === projectId)
      if (!project) continue
      await this.projects.update(project.id, { [key]: withRoles(project[key], name, list) })
    }
  }

  /** Tickets of the columns the workflow removes, with the column `columnMoves` sends them to. */
  async #moves(
    project: Project,
    workflow: Workflow,
    columnMoves: Record<string, string>,
  ): Promise<ChatTicketMove[]> {
    if (project.status !== 'ready') return []
    const kept = new Set(workflow.columns.map((c) => c.id))
    const tickets = await this.projects.tickets(project.id).list()
    return tickets.flatMap((ticket) => {
      const to = columnMoves[ticket.status]
      if (kept.has(ticket.status) || !to || !kept.has(to)) return []
      return [{ ticketId: ticket.id, from: ticket.status, to }]
    })
  }
}

/** Events of the thread sent out: the MCP servers' secrets are masked. */
export function publicSettingsAction(action: ChatSettingsAction): ChatSettingsAction {
  if (action.target !== 'mcpServer') return action
  return {
    ...action,
    before: action.before && maskMcpServer(action.before),
    after: action.after && maskMcpServer(action.after),
  }
}

function describe(action: SettingsChange): string {
  switch (action.target) {
    case 'mcpServer':
      return `du serveur MCP « ${action.name} »`
    case 'skill':
      return `du skill « ${action.name} »`
    case 'agentProfile':
      return `du profil d’agent « ${action.name} »`
    case 'projectMcpServers':
      return `des rôles du serveur MCP « ${action.name} » dans le projet ${action.projectId}`
    case 'projectSkills':
      return `des rôles du skill « ${action.name} » dans le projet ${action.projectId}`
    case 'workflow':
      return `du workflow du projet ${action.name}`
  }
}

const changedSince = (what: string) =>
  conflict(
    `Modification ${what} : le réglage a changé depuis, annulez d’abord les modifications plus récentes`,
  )

function activation(input: RolesInput, project: Project): string {
  return `« ${input.name} » ${input.enabled ? 'donné' : 'retiré'} au rôle ${input.role} dans le projet ${project.name}`
}

function toggle(roles: string[], role: string, enabled: boolean): string[] {
  const others = roles.filter((r) => r !== role)
  return enabled ? [...others, role] : others
}

/** Activations with the roles of `name`; no roles: the entry goes. */
function withRoles(activations: McpActivations, name: string, roles: string[]): McpActivations {
  const rest = Object.fromEntries(Object.entries(activations).filter(([key]) => key !== name))
  return roles.length ? { ...rest, [name]: roles } : rest
}

function workflowSnapshot(project: Project): WorkflowSnapshot {
  return { workflow: project.workflow, defaultAgents: project.defaultAgents }
}

async function snapshotSkill(library: SkillService, name: string): Promise<SkillSnapshot> {
  const { content, source, files } = await library.get(name)
  return { content, source, files }
}

/** The fields given, without those left undefined (they would erase the current values). */
function defined<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** Validates with the shared schema; the issues become the message the agent reads. */
function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issues = result.error.issues.map((issue) =>
    issue.path.length ? `${issue.path.join('.')} : ${issue.message}` : issue.message,
  )
  throw new HttpError(400, `${what} invalide : ${issues.join(' ; ')}`)
}
