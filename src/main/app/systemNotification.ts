import { Notification } from 'electron'

export type NotifySystem = (title: string, body: string) => void

/** An operating-system notification, where the system has them. A headless run shows none: it would come up on someone's screen. */
export function systemNotifier(headless: boolean): NotifySystem {
  return (title, body) => { if (!headless && Notification.isSupported()) new Notification({ title, body }).show() }
}
