import type { JSX } from 'react'
import {
  BUSY_ANIMATION_IDS, BUSY_ANIMATIONS, BUSY_COLORS, busyColorFor, PROVIDER_BUSY, type BusyAnimationId, type BusyColorId,
} from '@shared/domain/busyAnimation'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { useProviders } from '../state/providersStore'
import { SettingGroup, SettingRow } from '../ui/SettingRows'
import { BusyGlyph } from '../ui/BusyGlyph'
import { saveInstantSetting, useAppSettings } from '../state/settingsStore'
import { surface } from '../state/policy'

const saveBusySetting = (patch: { busyAnimation?: BusyAnimationId; busyAnimationColor?: BusyColorId }): void => {
  surface(saveInstantSetting(patch), 'Could not change the setting')
}

/**
 * Settings → Themes: the animation beside "Claude is working", each card showing it live, and its
 * colour. Saved at once, like Animations above it. The colours are those the chosen animation offers.
 */
export function BusyAnimationRows(): JSX.Element {
  const { busyAnimation, busyAnimationColor } = useAppSettings()
  const color = busyColorFor(busyAnimation, busyAnimationColor)
  const ownGlyph = useProviders().providers
    .filter((p) => p.enabled && PROVIDER_BUSY[p.id].glyph !== 'chosen')
    .map((p) => ` ${PROVIDER_TEXT[p.id].label} uses its own.`)
    .join('')
  return (
    <SettingGroup title="Working animation" help={`Shown beside the line that says Claude is working.${ownGlyph}`}>
      <div className="settings-row busy-choices" role="radiogroup" aria-label="Working animation">
        {BUSY_ANIMATION_IDS.map((id) => (
          <label key={id} className="busy-choice" data-testid={`busy-animation-${id}`} data-active={id === busyAnimation}>
            <input
              type="radio"
              className="visually-hidden"
              name="busy-animation"
              value={id}
              checked={id === busyAnimation}
              onChange={() => { saveBusySetting({ busyAnimation: id }) }}
            />
            <span className="busy-choice-preview"><BusyGlyph animation={id} color={busyAnimationColor} /></span>
            <span className="busy-choice-name">{BUSY_ANIMATIONS[id].label}</span>
            <span className="busy-choice-help">{BUSY_ANIMATIONS[id].description}</span>
          </label>
        ))}
      </div>
      <SettingRow
        label="Colour"
        control={(
          <div className="busy-colors" role="radiogroup" aria-label="Colour">
            {BUSY_ANIMATIONS[busyAnimation].colors.map((id) => (
              <label key={id} className="busy-color" data-testid={`busy-color-${id}`} data-active={id === color}>
                <input
                  type="radio"
                  className="visually-hidden"
                  name="busy-color"
                  value={id}
                  checked={id === color}
                  onChange={() => { saveBusySetting({ busyAnimationColor: id }) }}
                />
                <span className="busy-swatch" data-busy-color={id} aria-hidden="true">
                  <span className="busy-swatch-dot" data-planet={1} />
                  <span className="busy-swatch-dot" data-planet={2} />
                  <span className="busy-swatch-dot" data-planet={3} />
                </span>
                {BUSY_COLORS[id].label}
              </label>
            ))}
          </div>
        )}
      />
    </SettingGroup>
  )
}
