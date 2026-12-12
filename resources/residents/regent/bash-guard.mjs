// Finds a GitLab write or a push in a shell command: split into commands, drop what can precede one
// (env, NAME=value, git's global options), then match. It catches the common spellings and is not a
// sandbox, only a guard against Regent's own mistakes: only a read-only token stops a determined write.

const SEPARATORS = new Set([';', '&', '|', '\n', '(', ')', '`', '{', '}'])
const WRAPPERS = new Set(['env', 'command', 'exec', 'nohup', 'time', 'builtin', 'sudo', 'xargs'])
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash'])
const GIT_ARG_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--exec-path'])
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', '!', 'time'])
// glab's aliases count: accept is merge, new and for are create.
const MR_WRITES = new Set(['accept', 'new', 'for', 'create', 'update', 'merge', 'approve', 'revoke', 'note', 'close', 'reopen', 'delete', 'rebase'])
const CI_WRITES = new Set(['run', 'retry', 'cancel', 'delete', 'trigger', 'run-trig'])

/** Words of every command in `text`, split on ; & | newline, parentheses and backticks outside quotes. */
export function commandsOf(text) {
  const commands = []
  let words = []
  let word = null
  let quote = null
  const endWord = () => { if (word !== null) { words.push(word); word = null } }
  const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = [] }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue }
    if (quote === '"') {
      if (c === '"') quote = null
      else if (c === '\\' && i + 1 < text.length) word += text[++i]
      else word += c
      continue
    }
    if (c === "'" || c === '"') { quote = c; word ??= ''; continue }
    if (c === '\\' && text[i + 1] === '\n') { endWord(); i++; continue }
    if (c === '\\' && i + 1 < text.length) { word = (word ?? '') + text[++i]; continue }
    if (SEPARATORS.has(c)) { endCommand(); continue }
    if (c === ' ' || c === '\t') { endWord(); continue }
    word = (word ?? '') + c
  }
  endCommand()
  return commands
}

const base = (w) => w.slice(w.lastIndexOf('/') + 1)

function stripPrefix(words) {
  let i = 0
  while (i < words.length) {
    const w = words[i]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { i++; continue }
    if (KEYWORDS.has(w)) { i++; continue }
    if (WRAPPERS.has(base(w))) {
      i++
      while (i < words.length && words[i].startsWith('-')) i += words[i] === '-u' || words[i] === '-n' ? 2 : 1
      continue
    }
    break
  }
  return words.slice(i)
}

function gitSubcommand(args) {
  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    if (!w.startsWith('-')) return w
    if (GIT_ARG_FLAGS.has(w)) i++
  }
  return null
}

function apiIsWrite(args) {
  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    if (w === 'graphql') return true
    if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(w) || /^-[fF]./.test(w)) return true
    let method = null
    if (w === '-X' || w === '--method') method = args[i + 1] ?? ''
    else if (w.startsWith('--method=')) method = w.slice(9)
    else if (w.startsWith('-X')) method = w.slice(2)
    if (method !== null && method.toUpperCase() !== 'GET') return true
  }
  return false
}

function glabIsWrite(args) {
  const positional = []
  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    if (w === '-R' || w === '--repo') { i++; continue }
    if (w.startsWith('-')) continue
    positional.push(w)
    if (positional.length === 1 && w === 'api') return apiIsWrite(args.slice(i + 1))
  }
  const [group, sub] = positional
  if (group === 'mr') return MR_WRITES.has(sub)
  if (group === 'ci' || group === 'pipeline' || group === 'pipe') return CI_WRITES.has(sub)
  return false
}

/** A sentence naming what was found, or null when the command writes nothing this guard knows. */
export function bashWrite(command, depth = 0) {
  for (const raw of commandsOf(command)) {
    const words = stripPrefix(raw)
    if (words.length === 0) continue
    const program = base(words[0])
    const args = words.slice(1)
    if (program === 'git' && gitSubcommand(args) === 'push') return 'git push'
    if (program === 'glab' && glabIsWrite(args)) return 'a GitLab write through glab'
    if (SHELLS.has(program) && depth < 3) {
      const c = args.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a))
      const inner = c >= 0 ? args[c + 1] : undefined
      const found = inner === undefined ? null : bashWrite(inner, depth + 1)
      if (found !== null) return found
    }
  }
  return null
}
