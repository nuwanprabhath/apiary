import type { JSX } from 'react'
import { SettingRow } from '../../../ui/SettingRows'

/**
 * The number-with-clamp pattern: a typed value
 * below `min` or not a number at all falls back to `min` rather than being left invalid, and a
 * typed value above `max` is capped rather than accepted.
 */
export function clampInt(raw: string, min: number, max: number): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= min ? Math.min(max, Math.round(n)) : min
}

export interface NumberPreset {
  value: number
  testId: string
  label: string
}

interface NumberProps {
  testId: string
  label: string
  unit: string
  min: number
  max: number
  value: number
  onChange: (value: number) => void
}

/** The field alone; `name` is for one outside its setting's `<label>`. */
export function NumberInput({ testId, min, max, value, onChange, name }: Pick<NumberProps, 'testId' | 'min' | 'max' | 'value' | 'onChange'> & { name?: string }): JSX.Element {
  return (
    <input
      className="search settings-number"
      type="number"
      min={min}
      max={max}
      data-testid={testId}
      aria-label={name}
      value={value}
      onChange={(e) => { onChange(clampInt(e.target.value, min, max)) }}
    />
  )
}

/** "Every N units" with optional presets, on one line: the dependent part of the switch it belongs to. */
export function NumberSetting({ label, unit, presets, ...input }: NumberProps & { presets?: NumberPreset[] }): JSX.Element {
  return (
    <div className="settings-inline">
      <label className="settings-inline">
        <span>{label}</span>
        <NumberInput {...input} />
        <span>{unit}</span>
      </label>
      {presets !== undefined && (
        <div className="settings-presets">
          {presets.map((p) => (
            <button
              key={p.value}
              className="btn small quiet settings-preset"
              data-testid={p.testId}
              data-active={input.value === p.value}
              onClick={() => { input.onChange(p.value) }}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** A number that is a setting of its own: label and help on the left, the field and its unit on the right. */
export function NumberRow({ label, unit, help, ...input }: NumberProps & { help: string }): JSX.Element {
  return (
    <SettingRow
      as="label" label={label} help={help}
      control={<><NumberInput {...input} /><span className="settings-unit">{unit}</span></>}
    />
  )
}
