/** The sessions OpenCode keeps, as it lists and refuses them. Pure. */
/** What it calls a session without a title. */
export const UNTITLED = /^New session - \d{4}-\d{2}-\d{2}T[\d:.]+Z$/

const INVALID_PARAMS = -32602
/** OpenCode has one code for every wrong parameter, so its words tell a session that is gone from one of another folder. */
export const isSessionGone = (error: { code: number; message: string }): boolean => error.code === INVALID_PARAMS && /\bsession not found\b/i.test(error.message)
