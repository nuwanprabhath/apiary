/** The shared cases that take a conversation from one place to another, with ids that are no UUIDs and no file names. */
import { echoInTerminal } from '../providers/echo/terminalKit'
import { defineConformance } from './define'

const IN_A_TERMINAL = ['surface/new-terminal-to-chat', 'surface/change', 'fork/terminal', 'remove/in-terminal', 'process/one-of-two']

defineConformance(echoInTerminal(false), {}, [...IN_A_TERMINAL, 'discovery/import', 'text/not-beside-its-own', 'text/second-import', 'erase/opened-again'])
defineConformance(echoInTerminal(true), {}, IN_A_TERMINAL)
