const VERBS = /\b(look|dig|investigate|fix|retry|re-run|rerun|continue|proceed|check|debug|go ahead)\b/i
const ASK = /\b(should i|shall i|want me to|do you want me to|would you like me to|let me know if you want me to)\b/i
const URL_RE = /https?:\/\/[^\s/]+\/((?:[\w.-]+\/)+[\w.-]+)\/-\/pipelines\/(\d+)/g
const CREATED_RE = /\bpipeline\b[^\n]{0,40}?\b(?:id[:\s]+|#)(\d{6,})/gi

const lastParagraph = (t: string): string => t.trim().split(/\n\s*\n/).pop() ?? ''

/** True when the turn's last paragraph offers to carry on and waits for a go-ahead. */
export function asksToContinue(text: string): boolean {
  const p = lastParagraph(text)
  return ASK.test(p) && VERBS.test(p) && /\?|let me know/i.test(p)
}

/** Pipelines a turn names: by URL (project known) or by `glab ci run` output (project null). */
export function pipelineRefs(text: string, toolInputs: string[]): { project: string | null; id: number }[] {
  const out = new Map<string, { project: string | null; id: number }>()
  for (const src of [text, ...toolInputs]) {
    for (const [, project, id] of src.matchAll(URL_RE)) {
      if (project !== undefined && id !== undefined) out.set(id, { project, id: Number(id) })
    }
    for (const [, id] of src.matchAll(CREATED_RE)) {
      if (id !== undefined && !out.has(id)) out.set(id, { project: null, id: Number(id) })
    }
  }
  return [...out.values()]
}

export const lastParagraphOf = (t: string, max = 1200): string => lastParagraph(t).slice(0, max)
