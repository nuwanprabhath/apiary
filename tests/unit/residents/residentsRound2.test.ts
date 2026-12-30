import { describe, expect, it } from 'vitest'
import { lookbackStart, lookbackText } from '@shared/digestLookback'
import { permissionSummary } from '../../../src/main/residents/activity'
import { cycleSkip, expandArgv } from '../../../src/main/residents/quickActions'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * 365 * DAY

describe('the digest lookback window', () => {
  it('null reaches the whole history', () => {
    expect(lookbackStart(null, NOW)).toBeNull()
    expect(lookbackText(null)).toBe('all history')
  })

  it('days, weeks and months of 30 days', () => {
    expect(lookbackStart({ amount: 3, unit: 'days' }, NOW)).toBe(NOW - 3 * DAY)
    expect(lookbackStart({ amount: 2, unit: 'weeks' }, NOW)).toBe(NOW - 14 * DAY)
    expect(lookbackStart({ amount: 2, unit: 'months' }, NOW)).toBe(NOW - 60 * DAY)
    expect(lookbackText({ amount: 1, unit: 'months' })).toBe('1 month')
    expect(lookbackText({ amount: 6, unit: 'weeks' })).toBe('6 weeks')
  })
})

describe('a permission request summary', () => {
  it('a Bash call reads "Run: <command>", cut at 120 characters', () => {
    expect(permissionSummary('Bash', { command: 'glab  mr\nlist' })).toBe('Run: glab mr list')
    const long = permissionSummary('Bash', { command: 'x'.repeat(300) })
    expect(long).toHaveLength(120)
    expect(long.endsWith('…')).toBe(true)
  })

  it('an edit names the file, anything else the tool', () => {
    expect(permissionSummary('Edit', { file_path: '/a/b/notes.md' })).toBe('Edit notes.md')
    expect(permissionSummary('Write', { file_path: 'C:\\x\\y.ts' })).toBe('Edit y.ts')
    expect(permissionSummary('WebFetch', { url: 'https://x' })).toBe('WebFetch')
    expect(permissionSummary('Bash', {})).toBe('Bash')
  })
})

describe('the card for a Slack message in the person\'s name', () => {
  const SCHEDULE = 'mcp__plugin_slack_slack__slack_schedule_message'
  const nine = new Date(2027, 0, 4, 9, 0).getTime()
  it('says who, when in local time, and the words', () => {
    const said = permissionSummary(SCHEDULE, { channel_id: 'U012TOM', post_at: nine / 1000, message: 'Hi Tom,\n\nthe build is ready.' })
    expect(said).toMatch(/^Send in Slack as you to U012TOM, at 2027-01-04 09:00 .* Mon: Hi Tom, the build is ready\.$/)
    expect(permissionSummary(SCHEDULE, { channel_id: 'U012TOM', post_at: String(nine / 1000), message: 'x' })).toContain('at 2027-01-04 09:00')
    expect(permissionSummary('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C1', message: 'x' })).toBe('Send in Slack as you to C1, now: x')
  })
  it('never guesses a time it cannot read, and names the tool when the call says too little', () => {
    for (const post_at of [undefined, 'soon', 1e20]) expect(permissionSummary(SCHEDULE, { channel_id: 'U1', post_at, message: 'x' })).toContain('at a time Apiary cannot read')
    expect(permissionSummary(SCHEDULE, { text: 'x' })).toBe(SCHEDULE)
  })
  it('shows a long message for longer than a command, and says that it was cut', () => {
    const said = permissionSummary(SCHEDULE, { channel_id: 'U1', post_at: nine / 1000, message: 'y'.repeat(2000) })
    expect(said).toHaveLength(600)
    expect(said.endsWith('…')).toBe(true)
  })
})

describe('quick-action argv placeholders', () => {
  const ctx = { options: { project: 'grp/app', blank: '  ' }, bins: { mra: () => ['python3', '/res/mra'] } }

  it('a bin becomes its argv prefix and an option is filled inside an argument', () => {
    expect(expandArgv(['{bin:mra}', 'desk', '--project={option:project}'], ctx)).toEqual(['python3', '/res/mra', 'desk', '--project=grp/app'])
  })

  it('an option value stays one argument', () => {
    expect(expandArgv(['echo', '{option:project}'], { ...ctx, options: { project: 'a b; rm' } })).toEqual(['echo', 'a b; rm'])
  })

  it('an unknown bin or an empty option is an error naming it', () => {
    expect(() => expandArgv(['{bin:nope}'], ctx)).toThrow('Unknown program: nope')
    expect(() => expandArgv(['x', '{option:blank}'], ctx)).toThrow('"blank"')
    expect(() => expandArgv(['x', '{option:missing}'], ctx)).toThrow('"missing"')
  })
})

describe('the cycle gate', () => {
  const ready = { enabled: true, onDuty: true, busy: false, permissionsWaiting: 0, setupNeeded: null, consent: true }

  it('skips with reason consent when Settings → Privacy has not allowed cycles', () => {
    expect(cycleSkip({ ...ready, consent: false })).toBe('consent')
  })

  it('goes when on duty, idle, with nothing waiting and set up', () => {
    expect(cycleSkip(ready)).toBeNull()
  })

  it('skips off duty, disabled, busy, with a permission waiting, or with setup needed', () => {
    expect(cycleSkip({ ...ready, onDuty: false })).toBe('off duty')
    expect(cycleSkip({ ...ready, enabled: false })).toBe('off duty')
    expect(cycleSkip({ ...ready, busy: true })).toBe('busy')
    expect(cycleSkip({ ...ready, permissionsWaiting: 1 })).toBe('permission waiting')
    expect(cycleSkip({ ...ready, setupNeeded: 'Set the project' })).toBe('setup needed')
  })
})
