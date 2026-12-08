const WORD_BOUNDARY = /[\s/\-_.]/

/**
 * Subsequence match with a bonus for contiguous runs and word-start hits.
 * Returns null when the query is not a subsequence of the target.
 */
export function fuzzyScore(query: string, target: string): number | null {
  if (query.length === 0) return 0
  const q = query.toLowerCase()
  const t = target.toLowerCase()

  let score = 0
  let qi = 0
  let previousIndex = -2

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] !== q[qi]) continue
    score += 1
    if (ti === previousIndex + 1) score += 4          // contiguous run
    if (ti === 0 || WORD_BOUNDARY.test(t.charAt(ti - 1))) score += 3  // word start
    previousIndex = ti
    qi++
  }

  return qi === q.length ? score : null
}

/**
 * The session search's match: `fuzzyScore`, except that a query of digits alone (an MR or issue
 * number) matches only where the number appears whole. As a subsequence, "1257" matched any long
 * path with a 1, 2, 5 and 7 in that order, such as a temp folder's random name.
 */
export function searchScore(query: string, target: string): number | null {
  const q = query.trim()
  if (/^\d+$/.test(q)) return target.includes(q) ? fuzzyScore(q, target) : null
  return fuzzyScore(query, target)
}

/**
 * Whether a folder path holds the query as one run of characters, in any case. Never a
 * subsequence: an absolute path is long and often random (a temp folder), so its letters held
 * "csv" or "empty" in order by chance and every session under it matched.
 */
export function pathMatches(query: string, path: string): boolean {
  const q = query.trim().toLowerCase()
  return q !== '' && path.toLowerCase().includes(q)
}
