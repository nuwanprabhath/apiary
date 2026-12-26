import { expect } from 'vitest'
import type { ChatDecision } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { chatOf, newChat, readsOf, received, say, sayUntilAsked, settled } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import type { Step } from '../kit'

const MAKE = { does: 'run', subject: 'touch nest.txt' } as const
const asks = (offersAlways: boolean): Step[] => [
  { say: 'I need a file.' },
  { askPermission: MAKE, offersAlways, onAllow: [{ tool: MAKE, result: 'made it' }, { say: 'The file is there.' }], onDeny: [{ say: 'I left it alone.' }] },
]
const CHOICES = ['A wren', 'An owl']
const QUESTION = 'Which bird?'

/** A chat with a permission card open, checked to say what is asked and to have run nothing. */
async function asked({ kit, world, fake }: Stage, offersAlways = false) {
  fake.script([asks(offersAlways)])
  const id = await newChat(world, kit)
  const card = await sayUntilAsked(world, id, 'Build a nest')
  expect(JSON.stringify(card.input)).toContain(MAKE.subject)
  expect(card.canAlwaysAllow).toBe(offersAlways)
  expect(chatOf(world, id).status).toBe('busy')
  expect(JSON.stringify(chatOf(world, id).live)).not.toContain('made it')
  return { id, card }
}

async function answered({ world }: Stage, id: SessionId, requestId: string, decision: ChatDecision): Promise<string> {
  world.c.chat.respond(id, requestId, decision)
  await settled(world, id)
  expect(chatOf(world, id).permissions).toEqual([])
  return readsOf(world, id)
}

const answersOf = ({ fake }: Stage): string[] => received(fake, 'permission').map((r) => r.answer)

async function questioned(stage: Stage, answer: string): Promise<void> {
  const { kit, world, fake } = stage
  fake.script([[{ askQuestion: { text: QUESTION, choices: CHOICES } }, { say: 'Noted.' }]])
  const id = await newChat(world, kit)
  const card = await sayUntilAsked(world, id, 'Pick a bird')
  for (const shown of [QUESTION, ...CHOICES]) expect(JSON.stringify(card.input)).toContain(shown)
  const { questions } = card.input as { questions: { question: string }[] }
  expect(await answered(stage, id, card.requestId, { behavior: 'allow', answers: { [questions[0]?.question ?? '']: answer } })).toContain('Noted.')
  expect(received(fake, 'answer')).toEqual([{ kind: 'answer', text: answer }])
}

export const PERMISSION_CASES: readonly ConformanceCase[] = [
  {
    id: 'permission/allow', says: 'Allow reaches the program as that and no more, and the tool runs',
    run: async (stage) => {
      const { id, card } = await asked(stage, true)
      const read = await answered(stage, id, card.requestId, { behavior: 'allow' })
      expect(answersOf(stage)).toEqual(['allow'])
      expect(read).toContain('made it')
      expect(read).toContain('The file is there.')
    },
  },
  {
    id: 'permission/deny', says: 'Deny reaches the program, the tool does not run, and the chat goes on',
    run: async (stage) => {
      const { id, card } = await asked(stage)
      const read = await answered(stage, id, card.requestId, { behavior: 'deny' })
      expect(answersOf(stage)).toEqual(['deny'])
      expect(read).not.toContain('made it')
      if (stage.kit.refusalEndsTurn) expect(chatOf(stage.world, id).ended?.reason).toBe('denied')
      else expect(read).toContain('I left it alone.')
      await say(stage.world, id, 'Then rest')
      expect(await readsOf(stage.world, id)).toContain('Heard: Then rest')
    },
  },
  {
    id: 'permission/always', says: 'Always allow is passed on where the program offered it',
    run: async (stage) => {
      const { id, card } = await asked(stage, true)
      await answered(stage, id, card.requestId, { behavior: 'allow', always: true })
      expect(answersOf(stage)).toEqual(['always'])
    },
  },
  {
    id: 'permission/never-wider', says: 'Always allow is never sent where the program did not offer it',
    run: async (stage) => {
      const { id, card } = await asked(stage)
      await answered(stage, id, card.requestId, { behavior: 'allow', always: true })
      expect(answersOf(stage)).toEqual(['allow'])
    },
  },
  {
    id: 'permission/stop-while-asked', says: 'Stop with a question open closes it, allows nothing, and the chat goes on',
    run: async (stage) => {
      const { id } = await asked(stage)
      stage.world.c.chat.interrupt(id)
      await settled(stage.world, id)
      expect(chatOf(stage.world, id).permissions).toEqual([])
      expect(answersOf(stage)).toEqual([])
      await say(stage.world, id, 'Never mind')
      const read = await readsOf(stage.world, id)
      expect(read).toContain('Heard: Never mind')
      expect(read).not.toContain('made it')
    },
  },
  { id: 'question/choice', says: 'a question is shown with its choices, and the choice reaches the program', run: (stage) => questioned(stage, 'An owl') },
  { id: 'question/own-words', says: 'a question can be answered in one\'s own words', run: (stage) => questioned(stage, 'A kingfisher, please') },
]
