# Antigravity: experiments and test checklist

Part of [the multi-provider plan](../multi-provider-architecture.md).

## 1. What is still unknown

The experiments with `agy` 1.6.3 are done and are built into section 6.2 of the plan. These stay open. None blocks Wave 1 or 2.

| Open | Until it is known | What the answer changes |
| --- | --- | --- |
| `agy usage --json` when signed out or on an API key | The meter says "unavailable" | `providers/antigravity/usage.ts` and the fake |
| The ACP answer when signed out (`-32000` in the documents) | Any failed `session/new` shows its own text | The `signed-out` state |
| Sign-in over SSH with a locked keychain. Needs a remote machine | A remote window shows agy's own error | The text in remote windows |
| Two accounts. Needs a second sign-in; `--gemini-dir` separates data, not the sign-in | One account | Accounts for Antigravity |
| `plan` updates and thinking on a replay; never seen | Handled from the ACP documents | One row of a mapping table |
| Whether agy ever gives up at 503 | Stop is always there | Nothing |
| Codex: handshake and types; two `CODEX_HOME` folders; MCP by flag and two writers; whether wrapping a signed-in `codex` is acceptable | Codex is not available | Whether and how its adapter is built. Needs the install and the owner's yes |

When agy changes, correct the row in the evidence table of section 6.2, the one mapping or file it names, and the recorded fixture. Nothing else holds the fact.

## 2. Checklist with the real `agy`

Run by the lead with the owner after Wave 3 and before Antigravity is released, on a development build with
`APIARY_PREVIEW_PROVIDERS=1`, its own data folder and a scratch Git repository. Steps marked (q) use quota: about 25 short prompts took 20% of a free
weekly allowance, so use the cheapest model. Write down the `agy` version first.

### Set up

1. Start with Antigravity off. **Expect:** no badge, chip, extra menu or second meter anywhere.
2. Settings → Antigravity → switch it on. **Expect:** "Ready" with the same version as `agy --version`.
3. Type a wrong program path, press Check. **Expect:** "Not found", and "+" shows Antigravity disabled with that reason. Clear it.

### Session creation

1. "+" → New Antigravity chat (q): "Reply with ok". **Expect:** text streams in; the row appears in the sidebar with the AG badge and gets a title.
2. "+" → New Antigravity terminal. **Expect:** agy's own screen; the tab carries the AG badge and gets its title after the first message (q).
3. Quit Apiary and start it. **Expect:** both tabs return on the same conversations; the chat shows its text and keeps its model and mode.
4. Import: start a conversation with `agy` outside Apiary, then open Import. **Expect:** it is listed with its folder and its own date, not today's; importing shows its text.
5. Open the terminal session as a chat. **Expect:** the terminal ends first; the chat shows the whole conversation. Go back: the terminal shows it too.
6. Run `agy --conversation <id>` for that conversation outside Apiary, then open it here. **Expect:** the row is marked as running and a dialog says it already runs; Open anyway opens it.

### Side-by-side panes

1. Put a Claude session and an Antigravity chat side by side and send to both (q). **Expect:** each streams in its own pane; neither changes the other's state.
2. Look at the tabs in grey scale. **Expect:** the agent is still clear: CC in a square, AG in a circle.
3. Make the window 620 px wide. **Expect:** titles shorten; badges stay whole.

### Switching in a chat

1. In a Claude chat with real work, open the agent chip and pick Antigravity. **Expect:** the popup opens at once with a quick draft, then shows "Written by Claude".
2. Edit one line, press Continue (q). **Expect:** a new AG chat in the same place; the edited note is folded at the top; agy says where things stand and changes no file.
3. Send a message (q). **Expect:** agy knows what the note said.
4. Go back to the old chat from "Continues …". **Expect:** unchanged, with no extra message in it.
5. Switch from Antigravity to Claude (q). **Expect:** the same, with "Quick draft made by Apiary".
6. Turn the network off and open the popup from a Claude chat. **Expect:** the draft stays, one line says why. Cancel leaves everything as it was.
7. Open the popup while Claude is working. **Expect:** the button reads "Stop Claude and continue".

### Tool calls

1. Ask agy to read a file, search for a word, edit a file and run `ls` (q). **Expect:** four tool rows with names, input and result, the edit as a diff.
2. Ask for a command that fails (q). **Expect:** the row is marked failed with its output.
3. Reload the session. **Expect:** the same rows, none twice.

### Permission prompts

1. Mode Manual, ask it to run `echo hi` (q). **Expect:** a card with the command; the sidebar shows "waiting".
2. Deny. **Expect:** the command did not run; the chat says it stopped because you denied it. There is no "Always allow".
3. Ask again and Allow (q). **Expect:** the output appears.
4. Ask again and press Stop while the card is open (q). **Expect:** the card closes and the chat is idle.
5. In a terminal pane, switch to a mode that asks and reach a prompt (q). **Expect:** "waiting" in the sidebar; it is answered in the terminal.
6. Ask "ask me whether I prefer red or blue" (q). **Expect:** the question card with both choices; type "green" instead and send; agy says green.
7. Send a second message while the first turn works (q). **Expect:** one turn, still shown as working until the last answer is complete.

### Usage meters

1. With both providers on, look at the status bar. **Expect:** Claude's meter, then Antigravity's, each with its badge.
2. Compare Antigravity's hover with `agy usage`. **Expect:** the same limits and reset times.
3. Focus a Claude tab, then an Antigravity tab. **Expect:** the meters do not move.
4. Switch Antigravity off. **Expect:** its meter goes; the bar looks as it did before.

### Regent across providers

1. Ask Regent for a word used only in the Antigravity chat (q). **Expect:** it finds the session and names the provider.
2. Before that, without the consent: **Expect:** Regent does not find it, says how many sessions are withheld, and where to allow it. Agree there once.
3. Ask Regent to send that chat a message (q). **Expect:** it arrives marked as from Regent.
4. Ask Regent to start an Antigravity session in the scratch repository (q). **Expect:** it opens with the AG badge.

### Last

1. Settings → Privacy → erase the Antigravity copies. **Expect:** the sessions stay listed; each journal has one line; opening one brings its text back. Claude's sessions are untouched.
2. Quit. **Expect:** no `agy` process that Apiary started is left.
3. `npm run test:agy-compat` records the version checked.
