import { ensurePrivateDir, writeExecutableText, writeJsonAtomic, writePrivateJson, writePrivateText } from '../../fs/atomicWrite'
import { readTextFile } from '../../fs/textFile'
import type { KindFiles } from './kindDeps'

/** The kinds' file access on this machine, through `main/fs`. */
export const nodeKindFiles: KindFiles = {
  ensureDir: ensurePrivateDir,
  writeExecutable: writeExecutableText,
  writeJson: writeJsonAtomic,
  writePrivateJson,
  writePrivateText,
  readText: readTextFile,
}

