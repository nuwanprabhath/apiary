import { vi } from 'vitest'
import { KITS } from './kits'
import { REMOTE_CASES } from './cases/remote'
import { defineBeside } from './ring'

vi.mock('electron', async () => (await import('../integration/support/electronLoopback')).electronMock())

defineBeside(REMOTE_CASES, KITS)
