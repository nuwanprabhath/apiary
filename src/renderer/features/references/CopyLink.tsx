import { type JSX, useEffect, useState } from 'react'
import { COPIED_MS, copyText } from '../../state/clipboard'
import { CheckIcon, CopyIcon } from '../../ui/icons'

/** The card's one action: the reference's full address on the clipboard, without opening it. */
export function CopyLink({ url }: { url: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => { setCopied(false) }, COPIED_MS)
    return () => { window.clearTimeout(timer) }
  }, [copied])
  return (
    <div className="reference-card-actions">
      <button
        type="button"
        className="btn small quiet"
        data-testid="reference-card-copy-link"
        title={url}
        onClick={() => { void copyText(url).then((ok) => { if (ok) setCopied(true) }) }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  )
}
