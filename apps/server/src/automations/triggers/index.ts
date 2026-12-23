import type { AutomationTrigger, TriggerType } from '@kanbrigade/shared'
import { comment } from './comment.js'
import { feed } from './feed.js'
import { issue } from './issue.js'
import { ci, pullRequest } from './pull-request.js'
import { schedule } from './schedule.js'
import type { TriggerReader } from './types.js'

const READERS: { [T in TriggerType]: TriggerReader<Extract<AutomationTrigger, { type: T }>> } = {
  schedule,
  issue,
  pullRequest,
  ci,
  comment,
  feed,
}

/** The reader of a trigger, typed for any of them. */
export const triggerReader = (type: TriggerType) =>
  READERS[type] as unknown as TriggerReader<AutomationTrigger>
