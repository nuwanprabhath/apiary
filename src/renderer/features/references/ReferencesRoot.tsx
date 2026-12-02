import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { ReferencesView } from './ReferencesView'

/** The feature's mount point. It wraps itself, so a crash inside shows in place and the window stays up. */
export function ReferencesRoot(): React.JSX.Element {
  return (
    <ErrorBoundary label="References">
      <ReferencesView />
    </ErrorBoundary>
  )
}
