export interface RoomSample {
  /** Percent of all cores. */
  cpu: number
  /** Percent. */
  freeMemory: number
  /** macOS: 1 normal, 2 warning, 4 critical. */
  pressure: number
  /** Since the reading before. */
  swapOutMb: number
  diskGb: number
}
export interface RoomVerdict {
  state: 'more' | 'hold' | 'fewer' | 'stop'
  /** How many agents to add or take away. */
  by: number
  why: string
}
export function verdict(samples: readonly RoomSample[], now: { agents: number; waitingChecks?: number }): RoomVerdict
export function takeTurn(dir: string, pid: number, most?: number): string | null
