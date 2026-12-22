import { z } from 'zod'
import { ColumnId } from './column.js'
import { HarnessStatus } from './harness.js'

/** Filesystem holding Kanbrigade's data (or its tools, when they have their own volume). */
export const DiskVolume = z.object({
  /** What the volume holds: everything, or only the tools. */
  role: z.enum(['data', 'tools']),
  path: z.string(),
  totalBytes: z.number(),
  usedBytes: z.number(),
  /** Space available to Kanbrigade (blocks reserved for root left out). */
  freeBytes: z.number(),
})
export type DiskVolume = z.infer<typeof DiskVolume>

/** Groups of `DATA_DIR`'s top-level folders, in their display order (and color order). */
export const StorageCategoryId = z.enum([
  'worktrees',
  'tools',
  'repos',
  'harnesses',
  'previews',
  'home',
  'other',
])
export type StorageCategoryId = z.infer<typeof StorageCategoryId>

export const StorageEntry = z.object({
  /** Path relative to `DATA_DIR`. */
  name: z.string(),
  bytes: z.number(),
})
export type StorageEntry = z.infer<typeof StorageEntry>

export const StorageCategory = z.object({
  id: StorageCategoryId,
  bytes: z.number(),
  /** The folders and files it holds, largest first. */
  entries: z.array(StorageEntry),
})
export type StorageCategory = z.infer<typeof StorageCategory>

/**
 * Why a worktree is on disk: a ticket being worked on, an agent or a preview running, a done
 * ticket the cleanup has not removed (yet, or because of uncommitted changes), the chat agent's
 * checkout, or a folder whose ticket no longer exists.
 */
export const WorktreeState = z.enum(['open', 'running', 'preview', 'done', 'chat', 'orphan'])
export type WorktreeState = z.infer<typeof WorktreeState>

export const WorktreeUsage = z.object({
  /** Folder name, under `worktrees/<project>/`. */
  name: z.string(),
  bytes: z.number(),
  state: WorktreeState,
  ticketId: z.number().optional(),
  title: z.string().optional(),
  column: ColumnId.optional(),
  /** Uncommitted changes (only checked for done tickets): the cleanup keeps the worktree. */
  dirty: z.boolean().optional(),
  /** When the cleanup may remove it: done tickets only. */
  removableAt: z.iso.datetime().optional(),
})
export type WorktreeUsage = z.infer<typeof WorktreeUsage>

export const ProjectUsage = z.object({
  projectId: z.string(),
  name: z.string(),
  /** Id of the user who owns the project. */
  userId: z.string(),
  repoBytes: z.number(),
  worktreeBytes: z.number(),
  previewBytes: z.number(),
  apkBytes: z.number(),
  totalBytes: z.number(),
  /** Worktrees of done tickets and orphans, that "Clean up" removes now. */
  reclaimableBytes: z.number(),
  worktrees: z.array(WorktreeUsage),
})
export type ProjectUsage = z.infer<typeof ProjectUsage>

/** A user's projects summed up (the sums of their `ProjectUsage`s). */
export const UserUsage = z.object({
  userId: z.string(),
  /** Name or login of the user; the id when the user no longer exists. */
  name: z.string(),
  projectCount: z.number(),
  repoBytes: z.number(),
  worktreeBytes: z.number(),
  previewBytes: z.number(),
  apkBytes: z.number(),
  totalBytes: z.number(),
  reclaimableBytes: z.number(),
})
export type UserUsage = z.infer<typeof UserUsage>

/** Sizes measured on disk: walking `DATA_DIR` takes seconds, so the result is kept. */
export const StorageScan = z.object({
  scannedAt: z.iso.datetime(),
  durationMs: z.number(),
  totalBytes: z.number(),
  categories: z.array(StorageCategory),
  projects: z.array(ProjectUsage),
  /** By owner, largest first. */
  users: z.array(UserUsage),
})
export type StorageScan = z.infer<typeof StorageScan>

/** A tool installed on demand: harness, forge CLI or dev tool. */
export const SystemTool = z.object({
  /** `harness:claude`, `forgeCli:github`, `devTool:mise`… */
  key: z.string(),
  kind: z.enum(['harness', 'forgeCli', 'devTool']),
  id: z.string(),
  status: HarnessStatus,
  version: z.string().optional(),
  targetVersion: z.string(),
  /** Found on the server, outside Kanbrigade. */
  system: z.boolean(),
  /** Disk space used, in bytes, as the tool's service measures it. */
  sizeBytes: z.number().optional(),
})
export type SystemTool = z.infer<typeof SystemTool>

/** Last pass of a periodic job. */
export const JobStatus = z.object({
  lastAt: z.iso.datetime().optional(),
  nextAt: z.iso.datetime().optional(),
  error: z.string().optional(),
})
export type JobStatus = z.infer<typeof JobStatus>

/** What a user's projects are doing right now. */
export const UserActivity = z.object({
  userId: z.string(),
  /** Name or login of the user; the id when the user no longer exists. */
  name: z.string(),
  running: z.number(),
  queued: z.number(),
  waitingInput: z.number(),
  /** Previews not stopped. */
  previews: z.number(),
  /** Chat agents whose process is open. */
  chatSessions: z.number(),
  /** Every run of the user's projects since the start, whatever its status (as the usage page). */
  totalRuns: z.number().int(),
})
export type UserActivity = z.infer<typeof UserActivity>

export const SystemActivity = z.object({
  runs: z.object({
    running: z.number(),
    queued: z.number(),
    waitingInput: z.number(),
    parallelism: z.number(),
  }),
  /** Chat agents whose process is open. */
  chatSessions: z.number(),
  previews: z.number(),
  browser: z.object({ running: z.boolean(), tabs: z.number() }),
  forgePolling: JobStatus.extend({ tracked: z.number() }),
  automations: JobStatus,
  cleanup: JobStatus.extend({ removed: z.number() }),
  /** Users with projects or activity, by name. */
  users: z.array(UserActivity),
})
export type SystemActivity = z.infer<typeof SystemActivity>

export const ServerInfo = z.object({
  version: z.string(),
  commit: z.string().optional(),
  node: z.string(),
  platform: z.string(),
  arch: z.string(),
  docker: z.boolean(),
  startedAt: z.iso.datetime(),
  rssBytes: z.number(),
  heapUsedBytes: z.number(),
  memTotalBytes: z.number(),
  memFreeBytes: z.number(),
  cpus: z.number(),
  /** Load average over 1, 5 and 15 min. */
  loadAvg: z.array(z.number()),
  dataDir: z.string(),
  toolsDir: z.string(),
  dbBytes: z.number(),
  /** Last migration applied to the database. */
  migration: z.string().optional(),
  internalUrl: z.string(),
})
export type ServerInfo = z.infer<typeof ServerInfo>

export const SystemReport = z.object({
  server: ServerInfo,
  volumes: z.array(DiskVolume),
  activity: SystemActivity,
  tools: z.array(SystemTool),
  /** Last storage scan; `null` before the first one. */
  storage: StorageScan.nullable(),
  scanning: z.boolean(),
})
export type SystemReport = z.infer<typeof SystemReport>

export const CleanupResult = z.object({ removed: z.number() })
export type CleanupResult = z.infer<typeof CleanupResult>
