import type { JSX } from 'react'

/** An archive box: an arrow into it, or (`out`) an arrow up out of it. */
export function ArchiveIcon({ className, out = false }: { className?: string; out?: boolean }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M2.5 3.5h11v2.5h-11zM3.5 6v6.5h9V6" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d={out ? 'M8 11.5V8M6.5 9.5 8 8l1.5 1.5' : 'M8 7.5V11M6.5 9.5 8 11l1.5-1.5'} stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
