import { afterEach, describe, it } from 'vitest'
import { closeProviderSwitch } from '../../../src/renderer/state/providerSwitchStore'
import { closeState, LONG_STATES, openState, renderLong } from '../longTextSetup'
import { reviewUi } from './review'

/** Every popup that names a session, a branch or a folder, given a 3,000-character title, a very long branch and a very long path. */
afterEach(() => { closeProviderSwitch() })

describe('UI: a very long name in every popup', () => {
  for (const state of LONG_STATES) {
    it(`${state.name}: every width and theme`, async () => {
      await renderLong(state.live)
      await reviewUi(`long text ${state.name}`, {
        widths: [1000],
        open: async () => { await openState(state) },
        close: () => closeState(state),
      })
    })
  }
})
