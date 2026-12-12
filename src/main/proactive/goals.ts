import { randomUUID } from 'node:crypto'
import { subjectKey, type Goal, type SubjectRef } from '@shared/domain/proactive'
import type { GoalBoard } from './ports'

export interface TrackInput {
  title: string
  deadline?: number
  sources: SubjectRef[]
  watching: SubjectRef[]
  inferred: boolean
  /** A standing goal belongs to a routine and is always the user's own. */
  standing?: { routineId: string }
}

/** What the board needs of the store; `ProactiveStore` satisfies it. */
export interface GoalStore {
  read(): { goals: Goal[] }
  update(fn: <D extends { goals: Goal[] }>(d: D) => D): void
}

const MAX_WATCHING = 20

const isOpen = (g: Goal): boolean => g.status === 'inferred' || g.status === 'confirmed'
const sameTitle = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function union(a: SubjectRef[], b: SubjectRef[], cap = MAX_WATCHING): SubjectRef[] {
  const seen = new Map(a.map((s) => [subjectKey(s), s]))
  for (const s of b) if (!seen.has(subjectKey(s))) seen.set(subjectKey(s), s)
  return [...seen.values()].slice(0, cap)
}

const byKey = ([x]: [string, unknown], [y]: [string, unknown]): number => x.localeCompare(y)
const sameGoal = (a: Goal, b: Goal): boolean => JSON.stringify(Object.entries(a).sort(byKey)) === JSON.stringify(Object.entries(b).sort(byKey))

/** The same goal again: same title, and both watch nothing or they share a subject. */
function matches(g: Goal, title: string, watching: SubjectRef[]): boolean {
  if (!sameTitle(g.title, title)) return false
  if (g.watching.length === 0 || watching.length === 0) return g.watching.length === watching.length
  const keys = new Set(watching.map(subjectKey))
  return g.watching.some((w) => keys.has(subjectKey(w)))
}

export class GoalBoardImpl implements GoalBoard {
  constructor(private readonly store: GoalStore, private readonly now: () => number, private readonly onChange: () => void) {}

  all(): Goal[] { return this.store.read().goals }

  track(i: TrackInput): Goal {
    const existing = this.all().find((g) => g.status !== 'done' && matches(g, i.title, i.watching))
    if (existing?.status === 'dismissed') return existing
    if (existing !== undefined) return this.write(existing.id, (g) => ({ ...g, watching: union(g.watching, i.watching), sources: union(g.sources, i.sources) })) ?? existing
    const goal: Goal = {
      id: randomUUID(), title: i.title, status: i.inferred && i.standing === undefined ? 'inferred' : 'confirmed', createdAt: this.now(),
      sources: i.sources, watching: i.watching.slice(0, MAX_WATCHING),
      ...(i.deadline === undefined ? {} : { deadline: i.deadline }), ...(i.standing === undefined ? {} : { standing: i.standing }),
    }
    this.store.update((d) => ({ ...d, goals: [...d.goals, goal] }))
    this.onChange()
    return goal
  }

  update(id: string, patch: { title?: string; deadline?: number | null; status?: Goal['status'] }): Goal | string {
    const current = this.all().find((g) => g.id === id)
    if (current === undefined) return `There is no goal ${id}.`
    if (current.status === 'dismissed' && patch.status === 'done') return `Goal ${id} was dismissed by the user; it stays dismissed.`
    return this.write(id, (g) => {
      const { deadline: oldDeadline, closedAt: oldClosed, ...rest } = g
      const deadline = patch.deadline === undefined ? oldDeadline : patch.deadline
      const status = patch.status ?? g.status
      const closedAt = status === 'done' || status === 'dismissed' ? oldClosed ?? this.now() : undefined
      return {
        ...rest, title: patch.title ?? g.title, status,
        ...(deadline === undefined || deadline === null ? {} : { deadline }), ...(closedAt === undefined ? {} : { closedAt }),
      }
    }) ?? `There is no goal ${id}.`
  }

  watch(id: string, subject: SubjectRef): Goal | string {
    return this.write(id, (g) => ({ ...g, watching: union(g.watching, [subject]) })) ?? `There is no goal ${id}.`
  }

  watched(): SubjectRef[] {
    return union([], this.all().filter(isOpen).flatMap((g) => g.watching), Infinity)
  }

  dueToday(subject: SubjectRef, now: Date): boolean {
    const key = subjectKey(subject)
    return this.all().some((g) => isOpen(g) && g.deadline !== undefined && new Date(g.deadline).toDateString() === now.toDateString() && g.watching.some((w) => subjectKey(w) === key))
  }

  /** Applies `fn` to the goal; stores and announces only a result that differs. Null when there is no such goal. */
  private write(id: string, fn: (g: Goal) => Goal): Goal | null {
    const before = this.all().find((g) => g.id === id)
    if (before === undefined) return null
    const after = fn(before)
    if (sameGoal(after, before)) return before
    this.store.update((d) => ({ ...d, goals: d.goals.map((g) => (g.id === id ? after : g)) }))
    this.onChange()
    return after
  }
}
