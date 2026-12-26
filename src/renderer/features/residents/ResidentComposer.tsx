import type { ResidentMessage } from '@shared/domain/residents'
import { type JSX, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { writeResidentDraft } from '../../state/uiState'
import { focusAskedFor } from '../../ui/focusUnlessTyping'
import { useSentHistory } from '../../ui/useSentHistory'
import { AttachmentStrip, imagesFrom, useImageAttachments } from '../transcript'

/** What the person sent to the resident (popup or Slack), newest first, a repeat in a row once. */
function residentSentTexts(messages: readonly ResidentMessage[]): string[] {
  const out: string[] = []
  for (const m of messages) {
    if (m.role === 'user' && m.action !== true && m.note !== true && m.text !== '' && m.text !== out[0]) out.unshift(m.text)
  }
  return out
}

/**
 * The popup's message box: Enter sends, Shift+Enter is a newline, 1 to 6 lines tall. The draft is
 * the parent's (examples fill it) and saved per resident as it changes. Images pasted or dropped
 * are saved to disk and go as their paths on the lines after the text, like the main composer's.
 * The box takes focus when it first appears and when `focusTick` changes, never on a re-render.
 * Up and Down recall what was sent, as in the main message box (`useSentHistory`).
 */
export function ResidentComposer({ residentId, name, messages, draft, focusTick, onDraft, onSend, onOpenImage }: {
  residentId: string
  name: string
  messages: readonly ResidentMessage[]
  draft: string
  focusTick: number
  onDraft: (text: string) => void
  onSend: (text: string) => void
  onOpenImage: (src: string) => void
}): JSX.Element {
  const box = useRef<HTMLTextAreaElement | null>(null)
  const { attachments, addImages, removeImage, clear } = useImageAttachments()
  const latest = useRef(messages)
  latest.current = messages
  const setText = useCallback((text: string) => { onDraft(text); writeResidentDraft(residentId, text) }, [onDraft, residentId])
  const history = useSentHistory(useCallback(() => Promise.resolve(residentSentTexts(latest.current)), []), setText)
  useEffect(() => { focusAskedFor(box.current) }, [focusTick])
  useLayoutEffect(() => {
    const el = box.current
    if (el === null) return
    // Grows with its text; the stylesheet's max-height stops it at six lines, and it scrolls after.
    el.style.height = 'auto'
    el.style.height = `${String(el.scrollHeight + el.offsetHeight - el.clientHeight)}px`
  }, [draft])
  const send = (): void => {
    const body = draft.trim()
    if (body === '' && attachments.length === 0) return
    onSend([body, ...attachments.map((a) => a.path)].filter((l) => l !== '').join('\n'))
    history.sent(body)
    clear()
    setText('')
  }
  const take = (list: DataTransfer | null, e: { preventDefault: () => void }): void => {
    const images = imagesFrom(list)
    if (images.length === 0) return
    e.preventDefault()
    void addImages(images)
  }
  return (
    <div className="resident-popup-composer">
      {attachments.length > 0 && (
        <div className="resident-popup-attachments">
          <AttachmentStrip attachments={attachments} onOpenImage={onOpenImage} onRemove={removeImage} />
        </div>
      )}
      <div className="resident-popup-entry">
        <textarea
          ref={box}
          className="resident-popup-input"
          rows={1}
          placeholder={`Ask ${name}, or paste an image…`}
          aria-label={`Ask ${name}`}
          value={draft}
          onChange={(e) => { history.edited(); setText(e.target.value) }}
          onPaste={(e) => { take(e.clipboardData, e) }}
          onDragOver={(e) => { if (imagesFrom(e.dataTransfer).length > 0) e.preventDefault() }}
          onDrop={(e) => { take(e.dataTransfer, e) }}
          onKeyDown={(e) => {
            if (history.onKey(e)) { e.preventDefault(); return }
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            send()
          }}
        />
        <button type="button" className="btn primary small" disabled={draft.trim() === '' && attachments.length === 0} onClick={send}>Send</button>
      </div>
    </div>
  )
}
