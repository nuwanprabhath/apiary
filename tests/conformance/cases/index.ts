import type { ConformanceCase } from '../gate'
import { ACCOUNT_CASES } from './accounts'
import { CHAT_CASES } from './chat'
import { FAILURE_CASES } from './failure'
import { HANDOVER_CASES } from './handover'
import { LIFECYCLE_CASES } from './lifecycle'
import { PERMISSION_CASES } from './permission'
import { PROBE_CASES } from './probe'
import { PROCESS_CASES } from './processes'
import { READING_CASES } from './reading'
import { REFUSAL_CASES } from './refusals'
import { SETTINGS_CASES } from './settings'
import { SURFACE_CASES } from './surfaces'

export const CASES: readonly ConformanceCase[] = [
  ...PROBE_CASES, ...CHAT_CASES, ...SETTINGS_CASES, ...FAILURE_CASES, ...PERMISSION_CASES, ...SURFACE_CASES, ...PROCESS_CASES, ...HANDOVER_CASES, ...LIFECYCLE_CASES, ...READING_CASES, ...REFUSAL_CASES, ...ACCOUNT_CASES,
]
