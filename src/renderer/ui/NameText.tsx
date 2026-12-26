import type { JSX } from 'react'
import { tooltip } from '@shared/text'

/** A name this short fits the two lines whatever holds it, so a tooltip would only repeat it. */
const FITS = 40

/**
 * A name someone or some program chose (a session title, a branch, a folder, a path, an account)
 * where a popup puts it in its heading, a sentence or a row: at most two lines (`--name-lines` for
 * another count), a word with no break in it wrapped, the whole of it in its tooltip.
 */
export function NameText({ text, className, testId }: { text: string; className?: string; testId?: string }): JSX.Element {
  return (
    <span
      className={className === undefined ? 'name-text' : `name-text ${className}`}
      data-testid={testId}
      title={text.length > FITS ? tooltip(text) : undefined}
    >
      {text}
    </span>
  )
}
