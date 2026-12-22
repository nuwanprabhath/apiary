import { type JSX, type ReactNode, useState } from 'react'
import type { Importance } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { useAppSettings } from '../../../state/settingsStore'
import { useProactive } from '../../../state/proactiveStore'
import { saveProactive } from '../../../state/proactiveCommands'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Switch } from '../../../ui/Switch'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { clampInt, NumberSetting } from '../fields/NumberSetting'
import { DayToggles, TimeSelect } from '../fields/ScheduleControls'
import { AgentTokenField } from './proactive/AgentTokenField'
import { GroupsTable } from './proactive/GroupsTable'
import { ProactiveConsentDialog } from './proactive/ProactiveConsentDialog'
import { RoutinesEditor } from './proactive/RoutinesEditor'
import { HolidayRange } from './proactive/HolidayRange'
import { HistoryScan } from './proactive/HistoryScan'
import { RulesList } from './proactive/RulesList'
import { StatusCommands } from './proactive/StatusCommands'

const CONSENT_FEATURES: readonly string[] = ['proactiveRegent', 'proactiveSlack', 'gitlabWatching', 'presenceDetection', 'learningFromActions']

const REACH: [Exclude<Importance, 'minor'>, string][] = [['important', 'Important and urgent'], ['urgent', 'Urgent only']]

type Away = ProactiveSettings['awayDetection']
const setAway = (patch: Partial<Away>): void => { saveProactive((s) => ({ awayDetection: { ...s.awayDetection, ...patch } })) }
const setWork = (patch: Partial<ProactiveSettings['workHours']>): void => { saveProactive((s) => ({ workHours: { ...s.workHours, ...patch } })) }
const setQuiet = (patch: Partial<ProactiveSettings['quietHours']>): void => { saveProactive((s) => ({ quietHours: { ...s.quietHours, ...patch } })) }

function Card({ title, help, children, testId }: { title: string; help?: string; children: ReactNode; testId: string }): JSX.Element {
  return (
    <section className="resident-card" data-testid={testId}>
      <div className="resident-field">
        <strong>{title}</strong>
        {help !== undefined && <span className="settings-help">{help}</span>}
      </div>
      {children}
    </section>
  )
}

function ReachSelect(
  { label, testId, value, onChange }: { label: string; testId: string; value: string; onChange: (v: Exclude<Importance, 'minor'>) => void },
): JSX.Element {
  return (
    <label className="resident-hour">
      <span className="muted">{label}</span>
      <select
        className="theme-model" data-testid={testId} value={value}
        onChange={(e) => { const hit = REACH.find(([v]) => v === e.target.value); if (hit !== undefined) onChange(hit[0]) }}
      >
        {REACH.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  )
}

/** Minutes without input before "away": typed freely, clamped and saved when the field is left or Enter is pressed. */
function AwayMinutes({ value, disabled }: { value: number; disabled: boolean }): JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const commit = (): void => {
    if (text === null) return
    setText(null)
    const minutes = clampInt(text, 5, 240)
    if (minutes !== value) setAway({ awayAfterMinutes: minutes })
  }
  return (
    <label className="settings-inline">
      <span>Away after</span>
      <input
        className="search settings-number" type="number" min={5} max={240} disabled={disabled}
        data-testid="proactive-away-minutes" value={text ?? value}
        onChange={(e) => { setText(e.target.value) }}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
      />
      <span>minutes without input</span>
    </label>
  )
}

function HoursCard({ p }: { p: ProactiveSettings }): JSX.Element {
  const away = p.awayDetection
  return (
    <Card title="Hours and being away" help="Outside work hours Regent holds what is not urgent. Quiet hours hold everything but urgent." testId="proactive-hours">
      <div className="resident-field">
        <strong>Work days</strong>
        <DayToggles days={p.workHours.days} testId={(d) => `proactive-day-${String(d)}`} onChange={(days) => { setWork({ days }) }} />
      </div>
      <div className="resident-hours">
        <TimeSelect label="Work from" value={p.workHours.start} testId="proactive-work-start" onChange={(start) => { setWork({ start }) }} />
        <TimeSelect label="to" value={p.workHours.end} testId="proactive-work-end" onChange={(end) => { setWork({ end }) }} />
      </div>
      <div className="resident-hours">
        <TimeSelect label="Quiet from" value={p.quietHours.start} testId="proactive-quiet-start" onChange={(start) => { setQuiet({ start }) }} />
        <TimeSelect label="to" value={p.quietHours.end} testId="proactive-quiet-end" onChange={(end) => { setQuiet({ end }) }} />
      </div>
      <HolidayRange away={p.away} />
      <div className="resident-field resident-enabled">
        <strong>Detect when I am away</strong>
        <Switch checked={away.enabled} label="Detect when I am away" testId="proactive-away-enabled" onChange={(enabled) => { setAway({ enabled }) }} />
      </div>
      <span className="settings-help">Apiary notices when you have stepped away from the computer, so Regent can reach you on Slack instead of waiting on screen.</span>
      <div className="settings-row-indent" data-testid="proactive-away-controls" data-disabled={!away.enabled}>
        <AwayMinutes value={away.awayAfterMinutes} disabled={!away.enabled} />
        <CheckboxSetting
          testId="proactive-away-lock" label="Locking the screen counts as away" help="Otherwise only no keyboard or mouse for that long does."
          checked={away.lockCountsAsAway} disabled={!away.enabled} onChange={(lockCountsAsAway) => { setAway({ lockCountsAsAway }) }}
        />
      </div>
      <div className="resident-hours">
        <ReachSelect label="On Slack when away" testId="proactive-slack-away" value={p.slackWhenAway} onChange={(slackWhenAway) => { saveProactive({ slackWhenAway }) }} />
        <ReachSelect label="On Slack outside hours" testId="proactive-slack-outside" value={p.slackOutsideHours} onChange={(slackOutsideHours) => { saveProactive({ slackOutsideHours }) }} />
      </div>
      <span className="settings-help">The least urgent offer that is sent to Slack while you are away, or outside work hours.</span>
      <NumberSetting testId="proactive-unseen-wait" label="Wait for me to see an offer for" unit="minutes before Slack" help="An offer you have not seen on screen after this long is sent to Slack." min={1} max={240} value={p.unseenWaitMinutes} onChange={(unseenWaitMinutes) => { saveProactive({ unseenWaitMinutes }) }} />
    </Card>
  )
}

function LimitsCard({ p }: { p: ProactiveSettings }): JSX.Element {
  return (
    <Card title="Limits and notices" help="Caps on how often and how much Regent does on its own, and what it tells you." testId="proactive-limits">
      <NumberSetting testId="proactive-review-every" label="Review the big picture every" unit="minutes" help="How often Regent looks over everything for something that needs you." min={15} max={480} value={p.reviewEveryMinutes} onChange={(reviewEveryMinutes) => { saveProactive({ reviewEveryMinutes }) }} />
      <NumberSetting testId="proactive-max-auto" label="At most" unit="things on its own per day" help="After this many in a day, Regent stops acting without asking until tomorrow. 0 means it never acts without asking." min={0} max={200} value={p.maxAutonomousPerDay} onChange={(maxAutonomousPerDay) => { saveProactive({ maxAutonomousPerDay }) }} />
      <NumberSetting testId="proactive-max-investigations" label="At most" unit="investigations at once" help="How many sessions Regent may open at the same time to look into a failure." min={0} max={10} value={p.maxInvestigations} onChange={(maxInvestigations) => { saveProactive({ maxInvestigations }) }} />
      <CheckboxSetting testId="proactive-name-users" label="Name people in Slack" help="Off: merge request authors and reviewers are not named in what Regent posts." checked={p.nameUsersInSlack} onChange={(nameUsersInSlack) => { saveProactive({ nameUsersInSlack }) }} />
      <CheckboxSetting testId="proactive-desktop-notifications" label="Desktop notifications" help="For an offer that waits for you while Apiary is in the background." checked={p.desktopNotifications} onChange={(desktopNotifications) => { saveProactive({ desktopNotifications }) }} />
    </Card>
  )
}

/** Every control saves at once; turning the mode on asks for consent first. */
export function ProactiveSection(): JSX.Element {
  const p = useAppSettings().proactive
  const state = useProactive()
  const [asking, setAsking] = useState(false)
  return (
    <ErrorBoundary label="Proactive settings" compact>
      <div className="proactive-section" data-testid="proactive-section">
        <Card title="Proactive Regent" help="Regent notices what needs you and offers the next step." testId="proactive-mode">
          <div className="resident-field resident-enabled">
            <strong>Proactive mode</strong>
            <Switch
              checked={p.enabled} label="Proactive mode" testId="proactive-enabled"
              onChange={(on) => { if (on) setAsking(true); else saveProactive({ enabled: false }) }}
            />
          </div>
          <span className="settings-help">On: Regent watches your sessions, pipelines and routines, and offers the next step. Turning it on asks which data it may read.</span>
          <div className="resident-field resident-enabled">
            <strong>Shadow mode</strong>
            <Switch checked={p.shadow} label="Shadow mode" testId="proactive-shadow" onChange={(shadow) => { saveProactive({ shadow }) }} />
          </div>
          <span className="settings-help" data-testid="proactive-shadow-help">
            Regent only logs what it would have offered or done, and does not message you or act on its own. Turn it off once its log looks right. {p.shadow ? 'Shadow mode is on.' : 'Shadow mode is off: Regent acts as the settings below allow.'}
          </span>
        </Card>
        <HoursCard p={p} />
        <Card title="How much Regent may do alone" help="Ask: it offers and waits for a yes. Act: it does it and tells you, with an undo where one exists." testId="proactive-autonomy">
          <GroupsTable groups={p.groups} />
        </Card>
        <Card title="Learned rules" help="Exceptions to the table above, learned from how you answered." testId="proactive-rules-card">
          <RulesList rules={p.rules} />
          <HistoryScan />
        </Card>
        <Card title="Routines" help="Jobs Regent does on a schedule, such as a morning triage. Each can be turned on, edited or removed." testId="proactive-routines-card"><RoutinesEditor routines={p.routines} /></Card>
        <Card title="Status commands" help="Regent has no shell in the turns it starts itself. There it can run exactly these, with nothing added. Use commands that only read." testId="proactive-status-card">
          <StatusCommands commands={p.statusCommands} />
        </Card>
        <Card title="GitLab token for investigations" help="A read_api token lets investigation sessions read pipelines and jobs without write access." testId="proactive-token-card">
          <AgentTokenField isSet={state?.agentTokenSet ?? false} />
        </Card>
        <LimitsCard p={p} />
        {asking && <ProactiveConsentDialog features={CONSENT_FEATURES} onDone={() => { setAsking(false) }} />}
      </div>
    </ErrorBoundary>
  )
}
