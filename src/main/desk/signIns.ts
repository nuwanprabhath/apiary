import { REGENT_KIND } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import { agentPlace } from '@shared/providers'
import { log } from '../log/logger'
import type { DeskAntLogin, DeskLogin, DeskLoginRun, DeskParts } from './deskPiece'

const ANT_INSTALL_PAGE = 'https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart'
const ANT_MINUTES = 5

/** What signing in may cost: said wherever the owner decides to do it. */
const ANT_BILLING = 'Note: if Claude Code\'s own login ends, it can switch to this sign-in and bill the Console organisation.'

/** What Apiary posts in a task's thread when Regent says a session needs `ant` signed in (`offer_ant_login`). Slack's own text. */
export const ANT_OFFER = [
  'Anthropic\'s `ant` command line on this machine needs signing in. Reply `login ant` in this thread and I will start the sign-in here.',
  `You then have ${String(ANT_MINUTES)} minutes to open a link and reply with the code it shows.`,
  ANT_BILLING,
].join('\n')

/** One program the owner can sign in to from Slack. `loginDesk.ts` runs it: the page, the code, the limit. */
export interface SignIn {
  /** What the owner types to start it. */
  command: 'login' | 'login ant'
  minutes: number
  /** Its page as the owner reads it, and who to sign in as there. */
  page: string
  as: string
  /** What the owner should know before signing in, posted under the steps. */
  caution?: string
  /** Starts the program, or says why it cannot (Slack's own text). */
  begin(): Promise<DeskLoginRun | string>
  /** Follows a sign-in that worked; `say` posts in its thread. */
  signedIn(thread: string, say: (text: string) => Promise<unknown>): Promise<void>
}

/** Text from outside as Slack's own: nothing in it can become a link or a mention. */
export const slackEscaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const tokenText = (label: string): string =>
  `Claude refused the sign-in token of the ${label} account. Run \`claude setup-token\` in a terminal and paste the new token in Apiary's ${agentPlace('claude')} → Accounts.`

export const claudeOffer = (label: string): string =>
  `Claude's sign-in on this machine (the ${label} account) has stopped working, so the residents cannot answer. Reply \`login\` in this thread and I will start a new sign-in here.`

/** Claude Code's login, for the account the residents run under; they are restarted to use it. */
export function claudeSignIn(login: DeskLogin, residents: DeskParts['residents']): SignIn {
  const restartResidents = async (): Promise<string[]> => {
    const restarted: string[] = []
    for (const r of residents.names()) {
      try { await residents.restart(r.id); restarted.push(r.name) } catch (e) {
        log.warn('desk', 'a resident did not restart after the sign-in', { resident: r.id, reason: errorMessage(e).slice(0, 100) })
      }
    }
    return restarted
  }
  return {
    command: 'login', minutes: 10, page: 'the Claude sign-in page',
    get as() { return `as the ${login.account().label} account` },
    begin: () => {
      const { label, token } = login.account()
      return Promise.resolve(token ? tokenText(label) : login.start())
    },
    signedIn: async (_thread, say) => {
      await say('Signed in. Restarting the residents so they use it…')
      const names = await restartResidents()
      await say(names.length === 0 ? 'Done.' : `Done: restarted ${names.join(', ')}.`)
    },
  }
}

/** Anthropic's `ant`. No resident's login changes, so none is restarted; Regent is told, for the session that waited. */
export function antSignIn(ant: DeskAntLogin, { bridge, residents }: Pick<DeskParts, 'bridge' | 'residents'>): SignIn {
  let bin: string | null = null

  const tellRegent = (thread: string, overridden: string): void => {
    const regent = residents.names().find((r) => r.kindId === REGENT_KIND)
    if (regent === undefined) return
    const task = bridge.tasks.get(thread)
    const forTask = task?.state === 'open' && task.residents.includes(regent.id)
    try {
      residents.note(regent.id, {
        label: 'Signed in to ant',
        // The owner's answer in their own task's thread carries that task on.
        origin: forTask ? 'slack' : 'note',
        text: `[Apiary sign-in${forTask ? `, task ${thread}` : ''}] The owner signed in to Anthropic's \`ant\` CLI on this machine, and \`ant models list\` works.${overridden} `
          + 'If a session stopped because its ant login ran out, tell it to go on with send_to_session.',
      })
    } catch (e) {
      log.info('desk', 'Regent was not told about the ant sign-in', { reason: errorMessage(e).slice(0, 100) })
    }
  }

  return {
    command: 'login ant', minutes: ANT_MINUTES, page: 'the Claude Console sign-in page', as: 'to the Console', caution: ANT_BILLING,
    begin: async () => {
      bin = await ant.find()
      return bin === null
        ? `I found no Anthropic \`ant\` command line on this machine (Apache Ant has the same name and is not it). To install it, see <${ANT_INSTALL_PAGE}>, then reply \`login ant\`.`
        : ant.start(bin)
    },
    signedIn: async (thread, say) => {
      if (bin === null) return
      const { ok, detail, overriddenBy } = await ant.check(bin)
      const names = overriddenBy.map((n) => `\`${n}\``).join(' and ')
      const overridden = names === '' ? '' : ` But this machine's login shell sets ${names}, which \`ant\` uses instead of the sign-in until it is unset.`
      if (!ok) {
        await say(`\`ant\` finished signing in, but \`ant models list\` then failed${detail === '' ? '.' : `: ${slackEscaped(detail)}`}${overridden} Reply \`login ant\` to try again.`)
        return
      }
      await say(`Signed in to \`ant\`, and \`ant models list\` works.${overridden}`)
      tellRegent(thread, overridden)
    },
  }
}
