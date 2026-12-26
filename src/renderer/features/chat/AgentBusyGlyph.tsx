import type { JSX } from 'react'
import { useAgentBusy } from '../../ui/message/MessageRow'
import { WorkingGlyph } from '../../ui/WorkingGlyph'

export const AgentBusyGlyph = (): JSX.Element => <WorkingGlyph glyph={useAgentBusy().glyph} />
