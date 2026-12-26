import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, Notification, powerMonitor } from 'electron'
import { createExec } from '../exec/run'
import { loginShell } from '../exec/loginShell'
import { startDesk, type DeskParts } from '../desk/desk'
import { AntCli } from '../accounts/antCli'
import { ANT_LOGIN, CLAUDE_LOGIN, TerminalLogin } from '../accounts/terminalLogin'
import { startSignInWarnings } from '../accounts/signInWarnings'
import { mrDeskRepo } from '../desk/references'
import { fireAndForget } from '../log/fireAndForget'
import { QUIT_STEP_MS, quitStep } from '../log/quitStep'
import { antLoginCommand, claudeLoginCommand, startLoginPty } from '../pty/loginPty'
import type { Container } from './container'
import { previousRun, stalePid } from './previousRun'
import { startProviderProbes } from './providerProbes'
import { stopInOrder } from './stopOrder'

/**
 * Starts what runs on its own once a window can hear it: the look for each agent's program, the
 * residents, scheduled messages, the Slack desk and the retention sweeper. Returns how to stop them all, for quit.
 */
export function startBackgroundWork(container: Container): () => Promise<void> {
  // Read before the schedules rewrite `apiary.pid`: a pid left there is a run that never quit.
  const stale = stalePid(join(container.paths.userData, 'apiary.pid'))
  const { isolation, watch } = container.memory
  const stopWatch = watch.start()
  const stopProbes = startProviderProbes({
    registry: container.service.providers,
    onSettingsChanged: (listener) => container.settingsService.onChange(() => { listener() }),
    window: BrowserWindow.getAllWindows()[0]?.webContents,
  })
  // Stops every resident's claude and the MCP server.
  const disposeResidents = container.residents.start()
  const disposeSchedules = startSchedules(container)
  // Stops the Slack poller.
  const disposeSlack = startDesk({
    bridge: container.slack, driver: container.driving, residents: container.residents,
    repos: {
      ofSession: (id) => container.service.repoWebLocation({ kind: 'session', id }),
      mrDesk: () => mrDeskRepo(container.settingsService.get().residents),
    },
    record: container.regentRecord,
    reading: container.reading,
    escalated: (id) => container.escalations.takeRecent(id),
    proactive: container.proactiveRuntime.desk,
    login: {
      account: () => container.accounts.loginTarget(),
      start: () => new TerminalLogin(startLoginPty(claudeLoginCommand(container.service.claudeBin), container.accounts.loginTarget().env), CLAUDE_LOGIN),
    },
    antLogin: antLogin(),
    memory: {
      onKilled: (listener) => isolation.onKilled(listener),
      onPressure: (listener) => watch.onPressure(listener),
      previousRun: async () => (stale === null ? null : await previousRun(stale, process.platform, createExec({ scope: 'process', timeoutMs: 5000 }))),
    },
  })
  const disposeSweeper = container.privacy.startSweeper()
  const stopProactive = startProactive(container)
  const stopSignInWarnings = startSignInWarnings(container.accounts, notifySystem)
  // Everything is up (services, residents, windows, the remote server): carry on what the last run left mid-work.
  fireAndForget(container.continuity.resumeInterrupted({ crashed: stale !== null }), 'continuity')
  return () => stopInOrder({
    proactive: () => {
      stopProbes()
      stopProactive()
      container.proactiveRuntime.dispose()
      container.proactive.dispose()
    },
    residents: async () => {
      stopWatch()
      await disposeResidents()
    },
    // The playbooks server stops and every session's config file goes, as the residents' does.
    playbooks: () => container.playbooks.launch.dispose(),
    schedules: disposeSchedules,
    retention: disposeSweeper,
    signInWarnings: stopSignInWarnings,
    slack: disposeSlack,
  })
}

/** Anthropic's `ant`, as the user's login shell sees it. Its output is never logged. */
function antLogin(): DeskParts['antLogin'] {
  const cli = new AntCli({ exec: createExec({ scope: 'accounts', timeoutMs: 15_000, logAs: 'ant' }), shell: loginShell(), home: homedir() })
  return {
    find: () => cli.find(),
    start: (bin) => new TerminalLogin(startLoginPty(antLoginCommand(bin), {}), ANT_LOGIN),
    check: (bin) => cli.check(bin),
  }
}

/**
 * Scheduled messages: the script and the pid the OS jobs check, then the timer; what came due while
 * the machine slept goes at wake. Stopping removes `apiary.pid`, so the OS jobs send from then on.
 */
function startSchedules(container: Container): () => Promise<void> {
  const { service, jobs } = container.schedules
  jobs.install(process.pid)
  fireAndForget(service.start(), 'schedule')
  const onResume = (): void => { service.resume() }
  powerMonitor.on('resume', onResume)
  return async () => {
    powerMonitor.off('resume', onResume)
    service.dispose()
    // Shorter than the step this is part of, so the pid file below is removed even when a job hangs.
    await quitStep('scheduled jobs', () => service.registerForQuit(), QUIT_STEP_MS / 2)
    container.driving.dispose()
    jobs.uninstall()
  }
}

/** An operating-system notification, where the system has them. */
function notifySystem(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show()
}

/** The front window and an operating-system notification, for proactive mode's presence probes and offers. */
function startProactive(container: Container): () => void {
  const { proactiveRuntime } = container
  const focusChanged = new Set<() => void>()
  const ping = (): void => { for (const l of focusChanged) l() }
  app.on('browser-window-focus', ping)
  app.on('browser-window-blur', ping)
  const stop = proactiveRuntime.start({
    powerMonitor,
    focus: {
      focused: () => BrowserWindow.getFocusedWindow() !== null,
      frontSessionId: () => null,
      onChange: (l) => { focusChanged.add(l); return () => { focusChanged.delete(l) } },
    },
    notify: notifySystem,
  })
  const onResume = (): void => { fireAndForget(proactiveRuntime.resumed(), 'proactive') }
  powerMonitor.on('resume', onResume)
  return () => {
    powerMonitor.off('resume', onResume)
    app.off('browser-window-focus', ping)
    app.off('browser-window-blur', ping)
    stop()
  }
}
