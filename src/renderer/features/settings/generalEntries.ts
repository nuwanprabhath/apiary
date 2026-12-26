import type { SettingEntry } from './settingEntry'

/** Settings → General's entries in the settings search (`SEARCH_ENTRIES`, in `settingsIndex.ts`). */
export const GENERAL_ENTRIES: readonly SettingEntry[] = [
  {
    id: 'proofing-language', section: 'general', label: 'Proofing language',
    description: 'Spelling suggestions and underlines use this dictionary. The change takes effect when you save. On macOS spelling uses the languages in System Settings.',
    keywords: ['spell', 'spelling', 'dictionary', 'language', 'spellcheck'], testIds: ['proofing-language-select'],
    keys: ['proofingLanguage'],
    control: { own: 'proofingLanguage' },
  },
  {
    id: 'system-title-bar', section: 'general', label: 'Use the system title bar',
    description: 'Apiary draws its own title bar and menus in the theme colours. Turn this on to use the operating system ones, for a window manager that does not get on with a custom title bar.',
    keywords: ['window', 'frame', 'menu bar', 'native'], testIds: ['setting-system-title-bar'], keys: ['systemTitleBar'],
    control: { switch: 'systemTitleBar' },
  },
  {
    id: 'confirm-close-window', section: 'general', label: 'Ask before closing a window with more than one tab',
    description: 'Like a browser: closing such a window by its X asks first. File → Reopen Closed Window brings a closed window back either way.',
    keywords: ['close', 'warn', 'confirm', 'tabs', 'reopen'], testIds: ['setting-confirm-close-window'], keys: ['confirmCloseWindowWithTabs'],
    control: { switch: 'confirmCloseWindowWithTabs' },
  },
  {
    id: 'open-at-login', section: 'general', label: 'Start Apiary when I log in',
    description: 'Apiary opens by itself when you sign in to this computer. Only in an installed Apiary.',
    keywords: ['startup', 'autostart', 'login', 'boot'], testIds: ['setting-open-at-login'], keys: ['openAtLogin'],
    control: { own: 'openAtLogin' },
  },
  {
    id: 'linux-xwayland', section: 'general', label: 'Bring windows back on their own monitors (XWayland)',
    description: 'On a Wayland desktop, apps cannot choose where their windows go. Through XWayland, each window comes back where it was, at its size. Applies the next time Apiary starts.',
    keywords: ['wayland', 'linux', 'monitor', 'screen', 'position'], testIds: ['setting-linux-xwayland'],
    keys: ['linuxXWayland'], linuxOnly: true,
    control: { switch: 'linuxXWayland' },
  },
  {
    id: 'remote-access', section: 'general', label: 'Allow remote access over SSH',
    description: 'Your other Mac or PC connects with File, Open Remote Session, over SSH. Apiary opens no network port. Shows connected machines and lets you disconnect them.',
    keywords: ['server', 'network', 'client', 'connect'],
    testIds: ['setting-remote-access', 'remote-access-readonly', 'remote-clients', 'remote-server-failure'], keys: ['remoteAccess'],
    control: { switch: 'remoteAccess' },
  },
  {
    id: 'remote-pairing', section: 'general', label: 'Also require a pairing code',
    description: 'SSH stays the sign-in. The code is an extra the other machine has to know. Make a new code.',
    keywords: ['password', 'secret', 'security'], testIds: ['setting-remote-pairing', 'remote-pairing*'], keys: ['remoteAccessPairing'],
    control: { switch: 'remoteAccessPairing' },
  },
]
