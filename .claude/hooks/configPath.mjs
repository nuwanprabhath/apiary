// The tool configs sit under config/. A tree from before that (a branch's base, an older worktree)
// still has them at the root, so the hooks ask which one the tree they run in has.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export function configPath(root, path, rootPath) {
  return existsSync(join(root, path)) ? path : rootPath
}

/** `flag file` when the tree has the file under config/; nothing for an older tree, which finds its own at the root. */
export function configArgs(root, flag, path) {
  return existsSync(join(root, path)) ? [flag, path] : []
}
