/**
 * What a shell ends with when it could not run a program. A program that is there ends with these too (a version
 * manager's stand-in with no version set for the folder), so they alone never mean "not found": that is `programMissing`
 * of a `spawnLoginShell` exit. A spawn `error` is neither: it is the shell or the folder that could not be used.
 */
export const isNoSuchProgram = (code: number | null): boolean => code === 126 || code === 127
