import { join } from 'node:path'
import { DEFAULT_USER_ID } from '@kanbrigade/shared'
import type { Config } from '../config.js'

/**
 * Folder of a user's own files, `DATA_DIR/users/<id>`. The `default` user, the single-user mode's,
 * keeps the folders of `DATA_DIR` it had before the multi-user mode.
 */
export function userDir(config: Pick<Config, 'dataDir'>, userId: string): string {
  return join(config.dataDir, 'users', userId)
}

/** Skill library of a user. */
export function userSkillsDir(
  config: Pick<Config, 'dataDir' | 'skillsDir'>,
  userId: string,
): string {
  return userId === DEFAULT_USER_ID ? config.skillsDir : join(userDir(config, userId), 'skills')
}
