import { isAgentTokenOrNull } from '@shared/domain/proactive'
import type { CodeCipher } from '../fs/codeCipher'
import type { ProactiveStore } from './proactiveStore'

/**
 * The read-only GitLab token Regent's and investigation sessions' shells get as `GITLAB_TOKEN`, so
 * a GitLab write fails at the server. Only the keychain-sealed form is kept (in `proactive.json`);
 * the plain token is unsealed per call and never held on the instance. The cipher is asynchronous,
 * so `set` and `env` are too.
 */
export class AgentToken {
  constructor(private readonly store: ProactiveStore, private readonly cipher: CodeCipher) {}

  async set(token: string): Promise<void> {
    if (!isAgentTokenOrNull(token)) throw new Error('A GitLab token is one line with no spaces, 8 to 200 characters.')
    if (!(await this.cipher.available())) throw new Error('The system keychain is not available, so the token cannot be stored safely.')
    const sealed = await this.cipher.encrypt(token)
    this.store.update((d) => ({ ...d, agentToken: sealed }))
  }

  clear(): void { this.store.update((d) => ({ ...d, agentToken: null })) }

  isSet(): boolean { return this.store.read().agentToken !== null }

  /** `{ GITLAB_TOKEN }`, or `{}` when none is set or the keychain cannot open it. */
  async env(): Promise<Record<string, string>> {
    const sealed = this.store.read().agentToken
    if (sealed === null || !(await this.cipher.available())) return {}
    return { GITLAB_TOKEN: (await this.cipher.decrypt(sealed)).text }
  }
}
