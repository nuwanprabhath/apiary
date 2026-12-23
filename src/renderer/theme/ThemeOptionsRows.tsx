import type { JSX } from 'react'
import { THEME_MODELS, type ThemeModel } from '@shared/theme/models'
import type { MotionSetting } from '@shared/settings/schema'
import { DAYLIGHT_MODES, type DaylightMode, type ThemeOptions } from '@shared/theme/state'
import { THEME_MODEL_LABELS } from '../ui/modelLabels'
import { SettingGroup, SettingRow, SwitchBox } from '../ui/SettingRows'
import { setThemeOptions } from '../state/theme'
import { surface } from '../state/policy'
import { saveInstantSetting, useAppSettings } from '../state/settingsStore'

const DAYLIGHT_LABELS: Record<DaylightMode, string> = {
  follow: 'Follow the time of day', dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night',
}

const change = (patch: Partial<ThemeOptions>): void => { surface(setThemeOptions(patch), 'Could not change the setting') }

/** The model that designs themes. */
export function ThemeModelRow({ model }: { model: ThemeModel }): JSX.Element {
  return (
    <SettingRow
      as="label" label="Designed by" help="The Claude model your own claude uses to design themes."
      control={(
        <select className="theme-model" data-testid="theme-model" value={model} onChange={(e) => { change({ model: e.target.value as ThemeModel }) }}>
          {THEME_MODELS.map((id) => <option key={id} value={id}>{THEME_MODEL_LABELS[id]}</option>)}
        </select>
      )}
    />
  )
}

/** How a theme's effects are drawn. `daylight`: the theme in use has the light of the day behind it. */
export function ThemeOptionsRows({ options, daylight }: { options: ThemeOptions; daylight: boolean }): JSX.Element {
  const { motion } = useAppSettings()
  return (
    <SettingGroup title="Effects">
      {daylight && (
        <SettingRow
          as="label" label="Light" help="The light behind this theme: the time it is now, or one moment of the day held still."
          control={(
            <select className="theme-model" data-testid="theme-daylight" value={options.daylight} onChange={(e) => { change({ daylight: e.target.value as DaylightMode }) }}>
              {DAYLIGHT_MODES.map((mode) => <option key={mode} value={mode}>{DAYLIGHT_LABELS[mode]}</option>)}
            </select>
          )}
        />
      )}
      <SettingRow
        as="label" label="Animated effects"
        help="Off shows each effect as a still picture. Effects never move while Animations below is reduced, whatever this says."
        control={<SwitchBox testId="theme-animated" checked={options.animated} onChange={(animated) => { change({ animated }) }} />}
      />
      <SettingRow
        as="label" label="Effect intensity" help="Tones every effect down without changing the theme."
        control={(
          <input
            type="range" className="settings-range" min={0} max={100} step={5} data-testid="theme-intensity"
            value={Math.round(options.intensity * 100)}
            onChange={(e) => { change({ intensity: Number(e.target.value) / 100 }) }}
          />
        )}
      />
      <SettingRow
        as="label" label="Animations"
        help="Automatic turns continuous animations off when your system asks for less motion, or when Apiary is drawing without the graphics card, where they slow typing."
        control={(
          <select
            className="theme-model"
            data-testid="setting-motion"
            value={motion}
            onChange={(e) => { surface(saveInstantSetting({ motion: e.target.value as MotionSetting }), 'Could not change the setting') }}
          >
            <option value="auto">Automatic</option>
            <option value="full">Full</option>
            <option value="reduced">Reduced</option>
          </select>
        )}
      />
    </SettingGroup>
  )
}
