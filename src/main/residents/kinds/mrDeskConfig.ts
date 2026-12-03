import { parseGitlabProject } from '@shared/mentions/gitlabProject'

/** A trimmed option of the resident, '' when unset. */
export const optionOf = (options: Readonly<Record<string, string>>, key: string): string =>
  (Object.hasOwn(options, key) ? options[key]?.trim() : undefined) ?? ''

/**
 * The `config.json` mra reads, from the resident's options. `active_hours` is null because
 * Apiary's schedule decides when a cycle runs; everything else is mra's own default
 * (`mra/config.py` merges them in). `username` is left out when empty so mra asks `glab`. A
 * project given as a URL becomes its path plus `gitlab_host`; the setting itself is left as typed.
 */
export function mraConfigFor(options: Readonly<Record<string, string>>): Record<string, unknown> {
  const username = optionOf(options, 'username')
  const parsed = parseGitlabProject(optionOf(options, 'project'))
  return {
    project: parsed?.project ?? optionOf(options, 'project'),
    ...(parsed === null || parsed.host === null ? {} : { gitlab_host: parsed.host }),
    repo_path: optionOf(options, 'repoPath'),
    ...(username === '' ? {} : { username }),
    active_hours: null,
  }
}

/** Whether the options name a project and a clone, which `mra` refuses to start without. */
export function mraConfigured(options: Readonly<Record<string, string>>): boolean {
  return optionOf(options, 'project') !== '' && optionOf(options, 'repoPath') !== ''
}
