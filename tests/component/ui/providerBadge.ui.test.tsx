import { describe, it } from 'vitest'
import { PROVIDER_IDS, type SessionProvider } from '@shared/domain/ids'
import { agentText } from '@shared/providers'
import { ProviderBadge } from '../../../src/renderer/ui/ProviderBadge'
import { mountUi } from '../mountUi'
import { reviewUi } from './review'

const ALL: readonly SessionProvider[] = [...PROVIDER_IDS, 'unknown']

/** The badge where it will stand: before a title, in rows of the plain and the muted text colour. */
describe('UI provider badge', () => {
  it('the badges, before short and long titles', async () => {
    const title = 'Fix the CSV export so that quoted commas and newlines survive a round trip through the importer'
    await mountUi(
      <div style={{ padding: 16, display: 'grid', gap: 8, maxWidth: 320, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        {[false, true].flatMap((muted) => ALL.map((id) => (
          <div key={`${id}${String(muted)}`} style={{ display: 'flex', alignItems: 'center', gap: 6, color: muted ? 'var(--muted)' : 'var(--text)' }}>
            <ProviderBadge provider={id} />
            <span title={`${agentText(id).label}: ${title}`}style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {`${agentText(id).label}: ${title}`}
            </span>
          </div>
        )))}
      </div>,
    )
    await reviewUi('provider badges')
  })
})
