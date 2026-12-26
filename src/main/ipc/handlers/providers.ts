import type { AppService } from '../../appService'
import type { Handlers } from '../registrar'

type HandledKeys = 'providersState' | 'providersProbe' | 'sessionHandover' | 'sessionHandoverNote' | 'sessionHandoverCancel' | 'sessionSwitchProvider'

export function providersHandlers({ service }: { service: AppService }): Pick<Handlers, HandledKeys> {
  const { providers, providerSwitch } = service
  return {
    providersState: () => providers.state(),
    providersProbe: async (_e, id) => {
      // A provider that cannot be switched on here has no program to look for.
      if (providers.state().providers.some((p) => p.id === id && p.readiness !== 'not-available')) {
        providers.report(id, await providers.get(id).probe())
      }
      return providers.state()
    },
    sessionHandover: (_e, id) => providerSwitch.handover(id),
    sessionHandoverNote: (_e, id) => providerSwitch.note(id),
    sessionHandoverCancel: (_e, id) => providerSwitch.cancel(id),
    sessionSwitchProvider: (_e, id, to) => providerSwitch.switchProvider(id, to),
  }
}
