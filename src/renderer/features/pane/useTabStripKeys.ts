import { useEffect, useRef } from 'react'

/**
 * The strip's keyboard model and scroll-into-view: ArrowLeft/Right/Home/End rove between tabs,
 * Delete closes the focused one, and the active tab is kept whole inside a scrolling strip.
 */
export function useTabStripKeys(
  tabs: { key: string }[],
  activeKey: string | null,
  onActivate: (key: string) => void,
  onClose: (key: string) => void,
) {
  // The active tab is scrolled into view so it is never a sliver at the end of a scrolling strip.
  const activeRef = useRef<HTMLDivElement | null>(null)
  const tabButtonRefs = useRef(new Map<string, HTMLButtonElement>())
  // Set by a keyboard move, so a mouse click (which also changes `activeKey`) never steals focus.
  const pendingKeyboardFocus = useRef(false)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (pendingKeyboardFocus.current) {
      pendingKeyboardFocus.current = false
      const button = activeKey === null ? undefined : tabButtonRefs.current.get(activeKey)
      button?.focus()
    }
  }, [activeKey, tabs.length])

  const hasTab = activeKey !== null
  // A split or a dragged divider narrows the strip under the active tab without changing it.
  useEffect(() => {
    const strip = activeRef.current?.parentElement
    if (strip === null || strip === undefined) return
    const resized = new ResizeObserver(() => { activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) })
    resized.observe(strip)
    return () => { resized.disconnect() }
  }, [hasTab])

  const registerButton = (key: string, el: HTMLButtonElement | null): void => {
    if (el !== null) tabButtonRefs.current.set(key, el)
    else tabButtonRefs.current.delete(key)
  }

  // Automatic activation (WAI-ARIA tabs): DOM focus and `activeKey` move together, so Delete
  // always closes the focused tab.
  const focusTab = (key: string): void => {
    pendingKeyboardFocus.current = true
    onActivate(key)
  }

  // Scoped to this strip's own keydown so it never reaches a focused xterm.
  const onTabListKeyDown = (e: React.KeyboardEvent): void => {
    const [firstTab] = tabs
    const lastTab = tabs.at(-1)
    if (firstTab === undefined || lastTab === undefined) return
    const current = activeKey === null ? -1 : tabs.findIndex((t) => t.key === activeKey)
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault()
        focusTab((tabs[(current + 1 + tabs.length) % tabs.length] ?? firstTab).key)
        return
      case 'ArrowLeft':
        e.preventDefault()
        focusTab((tabs[(current - 1 + tabs.length) % tabs.length] ?? firstTab).key)
        return
      case 'Home':
        e.preventDefault()
        focusTab(firstTab.key)
        return
      case 'End':
        e.preventDefault()
        focusTab(lastTab.key)
        return
      case 'Delete':
        if (activeKey !== null) { e.preventDefault(); onClose(activeKey) }
        return
      default:
        return
    }
  }

  return { activeRef, registerButton, onTabListKeyDown }
}
