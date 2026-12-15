/**
 * Web port (Mojo for Larry, 2026-12-09): a stand-in for the 'electron' module so Blockout's own
 * main-process code (src/main/*) runs unchanged under plain Node behind an HTTP server.
 * ipcMain handlers are collected and dispatched by web/server.ts; webContents.send and the native
 * dialogs are relayed to the browser over Server-Sent Events.
 */
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { EventEmitter } from 'events'

type Handler = (event: unknown, ...args: unknown[]) => unknown
export const handlers = new Map<string, Handler>()
export const listeners = new Map<string, Set<Handler>>()
export const bus = new EventEmitter()              // 'push' (channel, args) | 'dialog' (request)

export const PROJECTS_ROOT = process.env.BLOCKOUT_WEB_PROJECTS || join(homedir(), 'blockout-projects')

export const ipcMain = {
  handle(channel: string, fn: Handler) { handlers.set(channel, fn) },
  removeHandler(channel: string) { handlers.delete(channel) },
  on(channel: string, fn: Handler) {
    if (!listeners.has(channel)) listeners.set(channel, new Set())
    listeners.get(channel)!.add(fn)
  },
  removeListener(channel: string, fn: Handler) { listeners.get(channel)?.delete(fn) }
}

const appEvents = new EventEmitter()
export const app = {
  whenReady: () => Promise.resolve(),
  on: (ev: string, fn: (...a: unknown[]) => void) => { appEvents.on(ev, fn); return app },
  emit: (ev: string, ...a: unknown[]) => appEvents.emit(ev, ...a),
  quit: () => { appEvents.emit('will-quit'); process.exit(0) },
  getName: () => 'Blockout (web)',
  getVersion: () => '0.0.0-web',
  setAppUserModelId: () => {},
  getPath: (name: string) => {
    if (name === 'documents' || name === 'home') return PROJECTS_ROOT
    if (name === 'temp') return tmpdir()
    if (name === 'userData' || name === 'appData') return join(homedir(), '.config', 'blockout-web')
    return join(homedir(), '.config', 'blockout-web', name)
  }
}

export class BrowserWindow {
  static all: BrowserWindow[] = []
  static getAllWindows() { return BrowserWindow.all }
  webContents = { send: (channel: string, ...args: unknown[]) => bus.emit('push', channel, args) }
  constructor(_opts?: unknown) { BrowserWindow.all.push(this) }
  loadURL(_u: string) { return Promise.resolve() }
  loadFile(_f: string) { return Promise.resolve() }
  on(_ev: string, _fn: () => void) { return this }
}

export const Menu = { setApplicationMenu: (_m: unknown) => {} }
export const shell = {
  showItemInFolder: (_p: string) => {},
  openPath: (_p: string) => Promise.resolve(''),
  openExternal: (url: string) => { bus.emit('push', 'web:openExternal', [url]); return Promise.resolve() }
}

let nextDialog = 1
export const pendingDialogs = new Map<string, (answer: unknown) => void>()
function askBrowser(kind: string, opts: Record<string, unknown>): Promise<any> {
  const id = 'd' + nextDialog++
  return new Promise((resolve) => {
    pendingDialogs.set(id, resolve)
    bus.emit('dialog', { id, kind, ...opts })
  })
}
export const dialog = {
  showSaveDialog: (_w: unknown, opts: Record<string, unknown>) => askBrowser('save', opts),
  showOpenDialog: (_w: unknown, opts: Record<string, unknown>) => askBrowser('open', opts),
  showMessageBox: (_w: unknown, opts: Record<string, unknown>) => askBrowser('message', opts),
  showErrorBox: (title: string, content: string) => { bus.emit('push', 'web:error', [title, content]) }
}
export default { app, ipcMain, BrowserWindow, Menu, shell, dialog }
