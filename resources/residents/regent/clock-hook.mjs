// Claude Code UserPromptSubmit hook: tells Claude what time it is where the user is, on every turn,
// without the chat showing it. Mirrors agentClock in src/shared/time.ts (a test runs both).
const pad = (n) => String(n).padStart(2, '0')
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function offsetText(at) {
  const east = -at.getTimezoneOffset()
  const abs = Math.abs(east)
  return `${east < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const at = new Date(process.env.APIARY_CLOCK_NOW ? Number(process.env.APIARY_CLOCK_NOW) : Date.now())
const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
const time = `${day} ${pad(at.getHours())}:${pad(at.getMinutes())} ${offsetText(at)} ${WEEKDAY[at.getDay()]}`
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const additionalContext = `now: ${time} (${zone}; speak to the user in this local time)`
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }))
