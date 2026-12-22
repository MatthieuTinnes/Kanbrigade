import type { AutomationTrigger, ErrorInfo, Project } from '@kanbrigade/shared'
import type { PullRequestInfo } from '../../forges/forge-client.js'
import type { AutomationEvent } from '../event.js'
import type { ForgeSnapshot } from '../forge-snapshot.js'

/** What a reader knows of the automation it reads for. */
export interface ReadContext {
  project: Pick<Project, 'defaultBranch'>
  /** Name of the automation. */
  name: string
  /** The project's repository; fails when it has none, or no account for it. */
  forge(): Promise<ForgeSnapshot>
  /** The pull request belongs to a ticket of the board. */
  hasTicket(pr: Pick<PullRequestInfo, 'number' | 'headBranch'>): boolean
  /** An event whose key starts so was already seen. */
  seen(prefix: string): boolean
  /** Only what is newer is needed; absent (preview, manual launch): what is there now. */
  since?: string
  /** Records what exists: nothing is matched, every key counts. */
  baseline?: boolean
  now: Date
  /** Kanbrigade watches since then: what a date asked for before is not caught up. */
  upSince: Date
}

/** Something the source shows, which the automation may not have handled yet. */
export interface Occurrence {
  /** Key of the event. */
  key: string
  /**
   * When what it is about appeared: newer than the activation, it is an event even though the
   * automation finds it there at its first read.
   */
  bornAt?: string
  /** When the event itself happened, if the source says it: older than the activation, no event. */
  at?: string
  /** Too late to handle: said in the journal, not caught up. */
  missed?: boolean
  /** Only recorded: what comes next is compared to it. */
  silent?: boolean
  matches(): Promise<boolean>
  event(): Promise<AutomationEvent>
  /** The event matches, but Kanbrigade cannot handle it: said in the journal. */
  refused?(): Promise<ErrorInfo | undefined>
}

/**
 * Reads the source of one type of trigger. A new trigger (an RSS feed, say) is its schema and its
 * fields in the shared catalogue, and one of these: filters, limits, security, tickets, journal
 * and executions only know the events.
 */
export interface TriggerReader<T extends AutomationTrigger> {
  /** Time between two reads. */
  intervalMs(settings: { ciPollMinutes: number }): number
  /** What does not match is seen once and for all, instead of maybe matching later. */
  once?: boolean
  read(trigger: T, ctx: ReadContext): Promise<Occurrence[]>
  /** Event of a launch by hand without an item to choose. */
  launch?(ctx: Pick<ReadContext, 'name' | 'now'>): AutomationEvent
  /** Shows on the source that the event is taken into account. */
  acknowledge?(event: AutomationEvent, forge: ForgeSnapshot): Promise<void>
}
