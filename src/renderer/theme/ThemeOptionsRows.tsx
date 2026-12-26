import type { JSX } from 'react'
import { THEME_MODELS, type ThemeModel } from '@shared/theme/models'
import type { MotionSetting } from '@shared/settings/schema'
import { DAYLIGHT_MODES, type DaylightMode, type ThemeOptions, type ThemeState } from '@shared/theme/state'
import { THEME_MODEL_LABELS } from '../ui/modelLabels'
import { SettingGroup, SettingRow, SwitchBox } from '../ui/SettingRows'
import { setThemeOptions } from '../state/theme'
import { surface } from '../state/policy'
import { saveInstantSetting, useAppSettings } from '../state/settingsStore'

const DAYLIGHT_LABELS: Record<DaylightMode, string> = {
  follow: 'Follow the time of day', dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night',
}

const change = (patch: Partial<ThemeOptions>): void => { surface(setThemeOptions(patch), 'Could not change the setting') }

interface OptionProps { options: ThemeOptions; name?: string }

export function ThemeModelSelect({ options, name }: OptionProps): JSX.Element {
  return (
    <select className="theme-model" data-testid="theme-model" aria-label={name} value={options.model} onChange={(e) => { change({ model: e.target.value as ThemeModel }) }}>
      {THEME_MODELS.map((id) => <option key={id} value={id}>{THEME_MODEL_LABELS[id]}</option>)}
    </select>
  )
}

/** Only a theme with the light of the day behind it has something to choose. */
export const hasDaylight = (theme: ThemeState): boolean => theme.active?.effects.some((e) => e.kind === 'daylight') ?? false

export function DaylightSelect({ options, name }: OptionProps): JSX.Element {
  return (
    <select className="theme-model" data-testid="theme-daylight" aria-label={name} value={options.daylight} onChange={(e) => { change({ daylight: e.target.value as DaylightMode }) }}>
      {DAYLIGHT_MODES.map((mode) => <option key={mode} value={mode}>{DAYLIGHT_LABELS[mode]}</option>)}
    </select>
  )
}

export function AnimatedSwitch({ options, name }: OptionProps): JSX.Element {
  return <SwitchBox testId="theme-animated" name={name} checked={options.animated} onChange={(animated) => { change({ animated }) }} />
}

export function IntensityRange({ options, name }: OptionProps): JSX.Element {
  return (
    <input
      type="range" className="settings-range" min={0} max={100} step={5} data-testid="theme-intensity" aria-label={name}
      value={Math.round(options.intensity * 100)}
      onChange={(e) => { change({ intensity: Number(e.target.value) / 100 }) }}
    />
  )
}

export function MotionSelect({ name }: { name?: string }): JSX.Element {
  const { motion } = useAppSettings()
  return (
    <select
      className="theme-model"
      data-testid="setting-motion"
      aria-label={name}
      value={motion}
      onChange={(e) => { surface(saveInstantSetting({ motion: e.target.value as MotionSetting }), 'Could not change the setting') }}
    >
      <option value="auto">Automatic</option>
      <option value="full">Full</option>
      <option value="reduced">Reduced</option>
    </select>
  )
}

export function ThemeModelRow({ options }: { options: ThemeOptions }): JSX.Element {
  return (
    <SettingRow
      as="label" label="Designed by" help="The Claude model your own claude uses to design themes."
      control={<ThemeModelSelect options={options} />}
    />
  )
}

/** How a theme's effects are drawn. `daylight`: the theme in use has the light of the day behind it. */
export function ThemeOptionsRows({ options, daylight }: { options: ThemeOptions; daylight: boolean }): JSX.Element {
  return (
    <SettingGroup title="Effects">
      {daylight && (
        <SettingRow
          as="label" label="Light" help="The light behind this theme: the time it is now, or one moment of the day held still."
          control={<DaylightSelect options={options} />}
        />
      )}
      <SettingRow
        as="label" label="Animated effects"
        help="Off shows each effect as a still picture. Effects never move while Animations below is reduced, whatever this says."
        control={<AnimatedSwitch options={options} />}
      />
      <SettingRow
        as="label" label="Effect intensity" help="Tones every effect down without changing the theme."
        control={<IntensityRange options={options} />}
      />
      <SettingRow
        as="label" label="Animations"
        help="Automatic turns continuous animations off when your system asks for less motion, or when Apiary is drawing without the graphics card, where they slow typing."
        control={<MotionSelect />}
      />
    </SettingGroup>
  )
}
