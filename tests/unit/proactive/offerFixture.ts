import type { Offer } from '@shared/domain/proactive'

export const anOffer = (over: Partial<Offer> = {}): Offer => ({
  id: 'o1', createdAt: 1000, expiresAt: 10_000, group: 'ciWrite', importance: 'important', signalIds: ['s1'],
  subject: { type: 'job', project: 'g/p', id: 7 }, summary: 'Retry job 7', why: 'timeout',
  choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false, ...over,
})
