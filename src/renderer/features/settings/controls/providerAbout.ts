import type { ProviderId } from '@shared/domain/ids'
import { PROVIDER_TEXT } from '@shared/domain/provider'

/** Who receives the text, and what else switching it on means. */
export const PROVIDER_ABOUT: Record<ProviderId, string> = {
  claude: `What you type to it goes to ${PROVIDER_TEXT.claude.recipient}. Always on: Apiary’s own helpers run on it.`,
  antigravity: `What you type to it goes to ${PROVIDER_TEXT.antigravity.recipient}. Apiary asks it for your usage every few minutes. `
    + 'New terminals start in the mode set in agy, which may run commands without asking. Chats here ask first.',
  codex: `What you type to it goes to ${PROVIDER_TEXT.codex.recipient}.`,
}
