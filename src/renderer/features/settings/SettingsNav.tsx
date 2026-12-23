import { type JSX, type RefObject, useRef, useState } from 'react'
import type { SettingEntry } from './settingsIndex'
import type { SectionHits } from './searchSettings'
import { type Section, sectionGroups } from './registry'
import { useRovingList } from '../../ui/useRovingList'
import { Highlighted, SettingsSearchField } from './SettingsSearch'

/**
 * The search field and the sections under their group headings; while searching, the list is the
 * sections with matches, counted. Arrow keys, Home and End move between the sections.
 *
 * The dialog opens with focus on the section shown, whose fill already marks it, so its focus ring
 * waits for a navigation key (`data-keyed`).
 */
export function SettingsNav(
  { sections, activeId, searching, groups, words, query, onQuery, onOpen, onSection, inputRef }: {
    sections: readonly Section[]
    activeId: string | undefined
    searching: boolean
    groups: SectionHits[]
    words: readonly string[]
    query: string
    onQuery: (query: string) => void
    onOpen: (entry: SettingEntry) => void
    onSection: (id: string) => void
    inputRef: RefObject<HTMLInputElement | null>
  },
): JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const [keyed, setKeyed] = useState(false)
  const { onKeyDown } = useRovingList(list, { itemSelector: '.settings-nav-item' })
  return (
    <nav
      className="settings-nav" aria-label="Settings sections" data-keyed={keyed}
      onKeyUp={(e) => { if (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') setKeyed(true) }}
    >
      <SettingsSearchField
        query={query}
        onChange={onQuery}
        onEnter={() => { const first = groups[0]?.hits[0]; if (first !== undefined) onOpen(first) }}
        inputRef={inputRef}
      />
      <div className="settings-nav-list" ref={list} onKeyDown={onKeyDown}>
        {searching
          ? groups.map(({ section: s, hits }) => (
            <button
              key={s.id}
              className="settings-nav-item"
              data-testid={`settings-nav-${s.id}`}
              data-active={false}
              onClick={() => { const first = hits[0]; if (first !== undefined) onOpen(first) }}
            >
              <span><Highlighted text={s.label} words={words} /></span>
              <span className="settings-nav-count" data-testid={`settings-nav-count-${s.id}`}>{hits.length}</span>
            </button>
          ))
          : sectionGroups(sections).map((g) => (
            <div key={g.id} className="settings-nav-group" role="group" aria-labelledby={`settings-nav-group-${g.id}`}>
              <span className="settings-nav-heading" id={`settings-nav-group-${g.id}`}>{g.label}</span>
              {g.sections.map((s) => (
                <button
                  key={s.id}
                  className="settings-nav-item"
                  data-testid={`settings-nav-${s.id}`}
                  data-active={activeId === s.id}
                  aria-current={activeId === s.id ? 'page' : undefined}
                  onClick={() => { onSection(s.id) }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          ))}
      </div>
    </nav>
  )
}
