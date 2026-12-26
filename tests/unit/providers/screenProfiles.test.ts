import { describe, expect, it } from 'vitest'
import { explainActivity, RUNNING_WINDOW_MS } from '@shared/activity'
import { readTerminalNotice } from '@shared/terminalNotice'
import { readTerminalPrompt } from '@shared/terminalPrompt'
import { PROVIDERS, screenProfile } from '@shared/providers'

const PROMPT = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEnter to confirm · Esc to cancel'

describe('the screen profiles', () => {
  it('reads a Claude screen as before', () => {
    expect(PROVIDERS.claude.screen).toEqual({ explain: explainActivity, question: readTerminalPrompt, notice: readTerminalNotice })
  })

  it('knows only printing or quiet for an agent this build does not know', () => {
    const profile = screenProfile('unknown')
    const now = 100_000
    expect(profile.explain(PROMPT, now, now, true).status).toBe('running')
    expect(profile.explain(PROMPT, now - RUNNING_WINDOW_MS * 2, now, true).status).toBe('idle')
    expect(profile.explain(PROMPT, now, now, false).status).toBe('stopped')
    expect(profile.question(PROMPT)).toBeNull()
    expect(profile.notice(PROMPT)).toBeNull()
  })
})
