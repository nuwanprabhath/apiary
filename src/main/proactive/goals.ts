import { randomUUID } from 'node:crypto'
import { subjectKey, type Goal, type SubjectRef } from '@shared/domain/proactive'
import type { GoalBoard } from './ports'
import type { ProactiveStore } from './proactiveStore'

export interface TrackInput {
  title: string
  deadline?: number
  sources: SubjectRef[]
  watching: SubjectRef[]
  inferred: boolean
  /** A standing goal belongs to a routine and is always the user's own. */
  standing?: { routineId: string }
}

const isOpen = (g: Goal): boolean => g.status === 'inferred' || g.status === 'confirmed'
const sameTitle = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function union(a: SubjectRef[], b: SubjectRef[]): SubjectRef[] {
  const seen = new Map(a.map((s) => [subjectKey(s), s]))
  for (const s of b) if (!seen.has(subjectKey(s))) seen.set(subjectKey(s), s)
  return [...seen.values()]
}

export class GoalBoardImpl implements GoalBoard {
  constructor(private readonly store: ProactiveStore, private readonly now: () => number, private readonly onChange: () => void) {}

  all(): Goal[] { return this.store.read().goals }

  track(i: TrackInput): Goal {
    const keys = new Set(i.watching.map(subjectKey))
    const existing = this.all().find((g) => isOpen(g) && sameTitle(g.title, i.title) && (keys.size === 0 || g.watching.some((w) => keys.has(subjectKey(w)))))
    if (existing !== undefined) return this.write(existing.id, (g) => ({ ...g, watching: union(g.watching, i.watching), sources: union(g.sources, i.sources) })) ?? existing
    const goal: Goal = {
      id: randomUUID(), title: i.title, status: i.inferred && i.standing === undefined ? 'inferred' : 'confirmed', createdAt: this.now(),
      sources: i.sources, watching: i.watching,
      ...(i.deadline === undefined ? {} : { deadline: i.deadline }), ...(i.standing === undefined ? {} : { standing: i.standing }),
    }
    this.store.update((d) => ({ ...d, goals: [...d.goals, goal] }))
    this.onChange()
    return goal
  }

  update(id: string, patch: { title?: string; deadline?: number | null; status?: Goal['status'] }): Goal | string {
    const updated = this.write(id, (g) => {
      const { deadline: _drop, ...rest } = g
      const deadline = patch.deadline === undefined ? g.deadline : patch.deadline
      const status = patch.status ?? g.status
      const closed = status === 'done' || status === 'dismissed'
      const { closedAt: _closed, ...open } = rest
      return {
        ...(closed ? { ...rest, closedAt: g.closedAt ?? this.now() } : open),
        title: patch.title ?? g.title, status, ...(deadline === undefined || deadline === null ? {} : { deadline }),
      }
    })
    return updated ?? `There is no goal ${id}.`
  }

  watch(id: string, subject: SubjectRef): Goal | string {
    return this.write(id, (g) => ({ ...g, watching: union(g.watching, [subject]) })) ?? `There is no goal ${id}.`
  }

  watched(): SubjectRef[] {
    return union([], this.all().filter(isOpen).flatMap((g) => g.watching))
  }

  dueToday(subject: SubjectRef, now: Date): boolean {
    const key = subjectKey(subject)
    return this.all().some((g) => isOpen(g) && g.deadline !== undefined && new Date(g.deadline).toDateString() === now.toDateString() && g.watching.some((w) => subjectKey(w) === key))
  }

  private write(id: string, fn: (g: Goal) => Goal): Goal | null {
    if (!this.all().some((g) => g.id === id)) return null
    let result: Goal | null = null
    this.store.update((d) => ({ ...d, goals: d.goals.map((g) => (g.id === id ? (result = fn(g)) : g)) }))
    this.onChange()
    return result
  }
}
