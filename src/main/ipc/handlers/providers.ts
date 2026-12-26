import type { AppService } from '../../appService'
import type { Handlers } from '../registrar'

type HandledKeys = 'providersState' | 'providersProbe' | 'sessionHandover' | 'sessionHandoverNote' | 'sessionHandoverCancel' | 'sessionSwitchProvider'

export function providersHandlers({ service }: { service: AppService }): Pick<Handlers, HandledKeys> {
  const { providers, providerSwitch } = service
  return {
    providersState: () => providers.state(),
    providersProbe: async (_e, id) => {
      await providers.probe(id)
      return providers.state()
    },
    sessionHandover: (_e, id) => providerSwitch.handover(id),
    sessionHandoverNote: (_e, id) => providerSwitch.note(id),
    sessionHandoverCancel: (_e, id) => providerSwitch.cancel(id),
    sessionSwitchProvider: (_e, id, to) => providerSwitch.switchProvider(id, to),
  }
}
