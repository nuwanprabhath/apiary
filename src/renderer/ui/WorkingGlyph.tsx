import type { JSX } from 'react'
import type { ProviderBusy } from '@shared/domain/busyAnimation'
import { useAppSettings } from '../state/settingsStore'
import { BrailleGlyph, BusyGlyph } from './BusyGlyph'

/** An agent at work: its own glyph, or the animation the person chose. */
export function WorkingGlyph({ glyph }: Pick<ProviderBusy, 'glyph'>): JSX.Element {
  const { busyAnimation, busyAnimationColor } = useAppSettings()
  return glyph === 'braille' ? <BrailleGlyph /> : <BusyGlyph animation={busyAnimation} color={busyAnimationColor} />
}
