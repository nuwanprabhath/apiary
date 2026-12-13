import { errorMessage } from '@shared/errors'
import { fail, type ProactiveControl, type ToolDeps, type ToolResult } from './toolKit'

export const OFFER = 'proactive.offer' as const
const OFF = 'Proactive mode is off. Nothing was done.'

/** Runs `body` with the proactive control, or says the mode is off. A throw becomes an error result. */
export async function withProactive(deps: ToolDeps, body: (c: ProactiveControl) => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  const control = deps.proactive?.() ?? null
  if (control === null) return fail(OFF)
  try {
    return await body(control)
  } catch (e) {
    return fail(errorMessage(e).slice(0, 300))
  }
}
