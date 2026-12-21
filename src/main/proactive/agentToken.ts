import { isAgentTokenOrNull } from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { CodeCipher } from '../fs/codeCipher'
import type { ProactiveStore } from './proactiveStore'

/**
 * The read-only GitLab token Regent's and investigation sessions' shells get as `GITLAB_TOKEN`, so
 * a GitLab write fails at the server. Only the keychain-sealed form is kept (in `proactive.json`);
 * the plain token is unsealed per call and never held on the instance. The cipher is asynchronous,
 * so `set` and `env` are too.
 */
export class AgentToken {
  private warned = false

  constructor(private readonly store: ProactiveStore, private readonly cipher: CodeCipher) {}

  async set(token: string): Promise<void> {
    if (!isAgentTokenOrNull(token)) throw new Error('A GitLab token is one line with no spaces, 8 to 200 characters.')
    if (!(await this.cipher.available())) throw new Error('The system keychain is not available, so the token cannot be stored safely.')
    const sealed = await this.cipher.encrypt(token)
    this.warned = false
    this.store.update((d) => ({ ...d, agentToken: sealed }))
  }

  clear(): void { this.warned = false; this.store.update((d) => ({ ...d, agentToken: null })) }

  isSet(): boolean { return this.store.read().agentToken !== null }

  /**
   * `{ GITLAB_TOKEN }`, or `{}` when none is set or the keychain cannot open it (a token sealed by
   * another build's signature, say). A token that cannot be opened never stops Regent: it runs
   * without it, and the failure is logged once until the token is set again.
   */
  async env(): Promise<Record<string, string>> {
    const sealed = this.store.read().agentToken
    if (sealed === null) return {}
    try {
      if (!(await this.cipher.ready()) || !(await this.cipher.available())) return {}
      return { GITLAB_TOKEN: (await this.cipher.decrypt(sealed)).text }
    } catch (e) {
      if (!this.warned) {
        this.warned = true
        log.warn('proactive', `The stored GitLab token could not be opened, so Regent runs without it: ${errorMessage(e)}`)
      }
      return {}
    }
  }
}
