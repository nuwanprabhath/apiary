import { useState } from 'react'
import { setPetsEnabled, usePets } from '../../../state/petsStore'
import { describeError } from '../../../ui/errors'

/** Runs a pets command and keeps what went wrong with the last one; a file dialog closed is not a failure. */
export function usePetCommands(): { error: string | null; run: (command: Promise<unknown>) => void } {
  const [error, setError] = useState<string | null>(null)
  const run = (command: Promise<unknown>): void => {
    setError(null)
    command.catch((e: unknown) => {
      const message = describeError(e).message
      if (message !== 'Cancelled.') setError(message)
    })
  }
  return { error, run }
}

interface PetsSwitchProps {
  testId: string
  checked: boolean
  disabled: boolean
  onChange: (on: boolean) => void
}

/** "Show pets", or null until the pets have loaded. */
export function usePetsSwitch(run: (command: Promise<unknown>) => void): PetsSwitchProps | null {
  const state = usePets()
  if (state === null) return null
  return {
    testId: 'setting-pets-enabled',
    checked: state.enabled,
    disabled: state.generating && !state.enabled,
    onChange: (on) => { run(setPetsEnabled(on)) },
  }
}
