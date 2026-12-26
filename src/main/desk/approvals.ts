import { ASK_USER_QUESTION, askQuestionsOf, isAskInput, type AskQuestion } from '@shared/askQuestion'
import type { ChatDecision } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import type { ResidentPermissionRequest } from '@shared/domain/residents'
import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import type { SlackBridge, SlackInbound } from '../slack/slackBridge'
import type { DeskParts, DeskPiece } from './deskPiece'
import { outsideForSlack, sessionCard } from './requestText'

/** A permission request posted to a thread and not yet answered. */
interface Card {
  thread: string
  who: { kind: 'session' | 'resident'; id: string }
  requestId: string
  questions: AskQuestion[] | null
}

const DENY_SESSION: ChatDecision = { behavior: 'deny', message: 'The user said no from Slack.' }
const ALLOW_WORDS = new Set(['allow', 'yes', 'ok', 'y'])
const NO = new Set(['deny', 'no', 'n'])
const ALLOW_ALL = 'allow all'
const GONE = 'That request was answered at the desk.'
/** A card or a notice is Apiary asking, not the answer to what the owner wrote. */
const NOT_AN_ANSWER = { answers: false }

/** The cards waiting, by bridge, so the status command can count them. In memory only. */
const waitingByBridge = new WeakMap<SlackBridge, Card[]>()

/** How many requests wait for the owner's answer. */
export function cardsWaiting(bridge: SlackBridge): number {
  return waitingByBridge.get(bridge)?.length ?? 0
}

const normaliseReply = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, '').replace(/\s+/g, ' ').trim()

function answersOf(questions: AskQuestion[], text: string): Record<string, string> {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l !== '')
  const answers: Record<string, string> = {}
  questions.forEach((q, i) => {
    const line = lines[i] ?? lines.at(-1) ?? ''
    const option = /^\d+$/.test(line) ? q.options[Number(line) - 1] : undefined
    answers[q.question] = option?.label ?? line
  })
  return answers
}

/**
 * Relays sessions' permission prompts and questions, and residents' approval requests, to the
 * thread of the task they belong to, and takes the owner's typed reply. Cards are worded here,
 * never by an agent.
 */
export const approvals: DeskPiece = ({ bridge, driver, residents }: DeskParts) => {
  const waiting: Card[] = []
  waitingByBridge.set(bridge, waiting)

  const tell = (thread: string, text: string): void => {
    void ignoreErrorsAsync(() => bridge.post(thread, text, NOT_AN_ANSWER), 'a notice is a courtesy; the card still stands')
  }
  const remove = (card: Card): void => { const i = waiting.indexOf(card); if (i >= 0) waiting.splice(i, 1) }
  /** The card whose answer is being given: its going away now is that answer, not one from the desk. */
  let answering: Card | null = null
  const goneFromDesk = (card: Card): void => {
    remove(card)
    if (card !== answering) tell(card.thread, GONE)
  }
  /** Whether the answer was taken. The card goes only then, or when the request had gone already; otherwise the thread hears why it still stands. */
  const answer = (card: Card, give: () => 'taken' | 'gone'): boolean => {
    answering = card
    let how: 'taken' | 'gone'
    try {
      how = give()
    } catch (e) {
      const why = outsideForSlack(errorMessage(e)).replace(/[.\s]*$/, '.')
      tell(card.thread, waiting.includes(card) ? `That answer was not taken: ${why} The request is still open: reply again, or answer it in Apiary.` : `That answer was not taken: ${why}`)
      return false
    } finally {
      answering = null
    }
    remove(card)
    if (how === 'gone') tell(card.thread, GONE)
    return how === 'taken'
  }
  const answerSession = (card: Card, decision: ChatDecision): boolean =>
    answer(card, () => driver.answer(asSessionId(card.who.id), card.requestId, decision))
  const answerResident = (card: Card, allow: boolean): boolean =>
    answer(card, () => (residents.answerPermission(card.who.id, card.requestId, allow) ? 'taken' : 'gone'))
  const post = (card: Card, text: string): void => {
    waiting.push(card)
    bridge.post(card.thread, text, NOT_AN_ANSWER).catch(() => { remove(card) })
  }

  const stopDriver = driver.onEvent((event) => {
    if (event.kind === 'permission-gone') {
      const card = waiting.find((c) => c.who.id === event.sessionId && c.requestId === event.requestId)
      if (card !== undefined) goneFromDesk(card)
      return
    }
    if (event.kind !== 'permission') return
    const task = bridge.tasks.taskOfSession(event.sessionId)
    if (task === null) return
    const { request } = event
    const isQuestion = request.toolName === ASK_USER_QUESTION
    let notCovered = ''
    if (!isQuestion && task.autoAllow.includes(event.sessionId)) {
      try {
        driver.answer(event.sessionId, request.requestId, { behavior: 'allow' })
        return
      } catch (e) {
        notCovered = `"Allow all" did not answer this one: ${outsideForSlack(errorMessage(e))}\n`
      }
    }
    const questions = isQuestion && isAskInput(request.input) ? askQuestionsOf(request.input) : null
    post(
      { thread: task.thread, who: { kind: 'session', id: event.sessionId }, requestId: request.requestId, questions },
      `${notCovered}${sessionCard(event.title, request, questions)}`,
    )
  })

  const seenResident = new Map<string, Set<string>>()
  const stopResidents = residents.onPermissions((residentId: string, requests: ResidentPermissionRequest[]) => {
    const before = seenResident.get(residentId) ?? new Set<string>()
    const now = new Set(requests.map((r) => r.requestId))
    seenResident.set(residentId, now)
    for (const card of waiting.filter((c) => c.who.kind === 'resident' && c.who.id === residentId && !now.has(c.requestId))) goneFromDesk(card)
    const task = bridge.tasks.taskOfResident(residentId)
    if (task === null) return
    const name = residents.names().find((n) => n.id === residentId)?.name ?? 'A resident'
    for (const r of requests) {
      if (before.has(r.requestId)) continue
      post(
        { thread: task.thread, who: { kind: 'resident', id: residentId }, requestId: r.requestId, questions: null },
        `*${name}* asks: ${outsideForSlack(r.summary)}\nReply allow or deny.`,
      )
    }
  })

  const allowTheRest = (first: Card): void => {
    bridge.tasks.setAutoAllow(first.thread, first.who.id)
    const same = waiting.filter((c) => c.thread === first.thread && c.who.kind === 'session' && c.who.id === first.who.id && c.questions === null)
    for (const other of same) answerSession(other, { behavior: 'allow' })
  }

  const reply = (m: SlackInbound): boolean => {
    if (m.kind !== 'reply') return false
    const card = waiting.find((c) => c.thread === m.thread)
    if (card === undefined) return false
    const said = normaliseReply(m.text)
    const wantsNo = NO.has(said)
    const wantsYes = ALLOW_WORDS.has(said) || said === ALLOW_ALL
    if (card.questions === null ? !wantsNo && !wantsYes : said === '') return false

    let taken: boolean
    if (card.who.kind === 'resident') taken = answerResident(card, wantsYes)
    else if (wantsNo) taken = answerSession(card, DENY_SESSION)
    else taken = answerSession(card, { behavior: 'allow', ...(card.questions !== null && { answers: answersOf(card.questions, m.text) }) })
    // Not from an answer that failed: the owner has not allowed anything yet.
    if (taken && said === ALLOW_ALL && card.who.kind === 'session' && card.questions === null) allowTheRest(card)
    if (taken) void bridge.actioned(m.thread, m.ts)
    return true
  }
  const stopHandler = bridge.handle(20, reply)

  return () => {
    stopHandler()
    stopResidents()
    stopDriver()
    waiting.length = 0
    waitingByBridge.delete(bridge)
  }
}
