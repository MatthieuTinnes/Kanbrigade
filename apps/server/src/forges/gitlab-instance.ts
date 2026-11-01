import type { Settings } from '@kanbrigade/shared'

/** GitLab instance of the settings, otherwise gitlab.com. */
export function gitlabInstance(settings: Pick<Settings, 'gitlabUrl'>): string {
  return URL.canParse(settings.gitlabUrl) ? settings.gitlabUrl : 'https://gitlab.com'
}
