/**
 * Blockout web server (Mojo for Larry, 2026-12-09). Runs Blockout's own main-process code
 * (src/main/index.ts, unchanged) under Node with web/electron-main-shim.ts standing in for Electron,
 * serves the built renderer, and carries the IPC bridge over HTTP:
 *   POST /ipc/<channel>       ipcRenderer.invoke   (JSON array of args, binary tagged as {"__b64": ...})
 *   POST /ipc-send/<channel>  ipcRenderer.send
 *   GET  /events              Server-Sent Events: webContents.send pushes + native-dialog requests
 *   POST /dialog/<id>         the browser's answer to a dialog request
 *   GET  /fs/list?path=       directory listing for the in-page file picker
 * Every filesystem path that crosses the wire must sit under one of the allowed roots.
 */
import http from 'http'
import { readFile, readdir, stat, mkdir, writeFile } from 'fs/promises'
import { join, extname, resolve, sep } from 'path'
import { homedir } from 'os'
import { realpathSync, existsSync, readFileSync } from 'fs'
import { handlers, listeners, bus, pendingDialogs, PROJECTS_ROOT } from './electron-main-shim'
import '../src/main/index'

const PORT = Number(process.env.BLOCKOUT_WEB_PORT || 8770)
const HOST = process.env.BLOCKOUT_WEB_HOST || '0.0.0.0'
const STATIC = resolve(__dirname, 'renderer')
const H = homedir()
const ROOTS = (process.env.BLOCKOUT_WEB_ROOTS ||
  [PROJECTS_ROOT, join(H, 'ember_kits'), join(H, 'create/ComfyUI/input'), join(H, 'create/ComfyUI/output'), join(H, 'blockout-exports')].join(':'))
  .split(':').filter(Boolean).map((r) => resolve(r))

function real(p: string): string {
  // resolve symlinks of the longest existing prefix, so a not-yet-created file is still checked
  let cur = resolve(p); const tail: string[] = []
  while (!existsSync(cur) && cur !== sep) { tail.unshift(cur.slice(cur.lastIndexOf(sep) + 1)); cur = resolve(cur, '..') }
  return join(realpathSync(cur), ...tail)
}
function allowed(p: string): boolean {
  const r = real(p)
  return ROOTS.some((root) => r === real(root) || r.startsWith(real(root) + sep))
}
function checkPaths(v: unknown): void {
  if (typeof v === 'string' && v.startsWith('/') && v.length > 1) {
    if (!allowed(v)) throw new Error('path outside the allowed folders: ' + v)
  } else if (Array.isArray(v)) v.forEach(checkPaths)
}

function encode(v: unknown): unknown {
  if (v instanceof ArrayBuffer) return { __b64: Buffer.from(v).toString('base64') }
  if (ArrayBuffer.isView(v)) return { __b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') }
  if (Array.isArray(v)) return v.map(encode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]))
  return v
}
function decode(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v) && '__b64' in (v as object)) {
    const b = Buffer.from((v as { __b64: string }).__b64, 'base64')
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  }
  if (Array.isArray(v)) return v.map(decode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]))
  return v
}

const clients = new Set<http.ServerResponse>()
const hostClients = new Set<http.ServerResponse>()   // pages opened with ?host=1 (the always-on headless browser)
function sse(event: string, data: unknown, to: Iterable<http.ServerResponse> = clients): void {
  const msg = `event: ${event}\ndata: ${JSON.stringify(encode(data))}\n\n`
  for (const c of to) c.write(msg)
}
// Remote-control requests go to the host page alone when one is connected, so a second open page never answers twice.
bus.on('push', (channel: string, args: unknown[]) =>
  sse('push', { channel, args }, channel === 'control:invoke' && hostClients.size ? hostClients : clients))
// Native-dialog stand-ins go to people, not to the headless host.
bus.on('dialog', (req: unknown) => sse('dialog', req, [...clients].filter((c) => !hostClients.has(c))))

// --- shared session (2026-12-10): one project document shared by every open page, last writer wins
type Shared = { rev: number; client?: string; folder: string | null; json: string }
const COLLAB_FILE = join(PROJECTS_ROOT, '.collab-state.json')
let shared: Shared = { rev: 0, folder: null, json: '' }
try { shared = JSON.parse(readFileSync(COLLAB_FILE, 'utf-8')) } catch { /* fresh */ }
const collabClients = new Map<http.ServerResponse, { host: boolean }>()
function collabSend(event: string, data: unknown): void {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const c of collabClients.keys()) c.write(msg)
}
function peers(): void {
  const all = [...collabClients.values()]
  collabSend('peers', { viewers: all.filter((v) => !v.host).length, host: all.some((v) => v.host) })
}
let saveTimer: NodeJS.Timeout | undefined
function persist(): void {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void writeFile(COLLAB_FILE, JSON.stringify(shared)).catch(() => undefined), 1000)
}

async function body(req: http.IncomingMessage, limit = 512 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = []; let n = 0
  for await (const c of req) { n += (c as Buffer).length; if (n > limit) throw new Error('body too large'); chunks.push(c as Buffer) }
  return Buffer.concat(chunks).toString('utf-8')
}
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.hdr': 'application/octet-stream' }
function send(res: http.ServerResponse, code: number, obj: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(encode(obj)))
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://x')
    const p = url.pathname
    if (req.method === 'GET' && p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(': hello\n\n'); clients.add(res)
      if (url.searchParams.get('role') === 'host') hostClients.add(res)
      const ping = setInterval(() => res.write(': ping\n\n'), 20000)
      req.on('close', () => { clearInterval(ping); clients.delete(res); hostClients.delete(res) })
      return
    }
    if (req.method === 'GET' && p === '/collab/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(': hello\n\n'); collabClients.set(res, { host: url.searchParams.get('role') === 'host' }); peers()
      const ping = setInterval(() => res.write(': ping\n\n'), 20000)
      req.on('close', () => { clearInterval(ping); collabClients.delete(res); peers() })
      return
    }
    if (req.method === 'GET' && p === '/collab/doc') return send(res, 200, shared)
    if (req.method === 'POST' && p === '/collab/doc') {
      const d = JSON.parse(await body(req, 64 * 1024 * 1024)) as { client?: string; folder?: string | null; json?: string }
      if (typeof d.json !== 'string' || !d.json) return send(res, 400, { error: 'json required' })
      if (d.folder) checkPaths([d.folder])
      shared = { rev: shared.rev + 1, client: d.client, folder: d.folder ?? null, json: d.json }
      collabSend('doc', shared); persist()
      return send(res, 200, { rev: shared.rev })
    }
    if (req.method === 'POST' && p.startsWith('/ipc/')) {
      const ch = decodeURIComponent(p.slice(5)); const fn = handlers.get(ch)
      if (!fn) return send(res, 404, { error: 'no handler for ' + ch })
      const args = decode(JSON.parse((await body(req)) || '[]')) as unknown[]
      checkPaths(args)
      return send(res, 200, { result: await fn({ sender: null }, ...args) })
    }
    if (req.method === 'POST' && p.startsWith('/ipc-send/')) {
      const ch = decodeURIComponent(p.slice(10))
      const args = decode(JSON.parse((await body(req)) || '[]')) as unknown[]
      for (const fn of listeners.get(ch) || []) fn({ sender: null }, ...args)
      return send(res, 200, { ok: true })
    }
    if (req.method === 'POST' && p.startsWith('/dialog/')) {
      const id = p.slice(8); const done = pendingDialogs.get(id)
      if (!done) return send(res, 404, { error: 'unknown dialog' })
      const ans = JSON.parse((await body(req)) || '{}')
      const paths = [ans.filePath, ...(ans.filePaths || [])].filter(Boolean)
      checkPaths(paths)
      pendingDialogs.delete(id); done(ans)
      return send(res, 200, { ok: true })
    }
    if (req.method === 'GET' && p === '/fs/roots') return send(res, 200, { roots: ROOTS.filter((r) => existsSync(r)), projects: PROJECTS_ROOT })
    if (req.method === 'GET' && p === '/fs/list') {
      const dir = url.searchParams.get('path') || PROJECTS_ROOT
      if (!allowed(dir)) return send(res, 403, { error: 'not allowed' })
      const items = []
      for (const name of await readdir(dir)) {
        if (name.startsWith('.')) continue
        try { const s = await stat(join(dir, name)); items.push({ name, dir: s.isDirectory(), size: s.size }) } catch { /* vanished */ }
      }
      items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1))
      return send(res, 200, { path: dir, parent: allowed(resolve(dir, '..')) ? resolve(dir, '..') : null, items })
    }
    if (req.method === 'GET') {
      let f = resolve(STATIC, '.' + (p === '/' ? '/index.html' : decodeURIComponent(p)))
      if (!f.startsWith(STATIC)) return send(res, 403, { error: 'no' })
      if (!existsSync(f) || (await stat(f)).isDirectory()) f = join(STATIC, 'index.html')
      res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
      res.end(await readFile(f)); return
    }
    send(res, 405, { error: 'method' })
  } catch (e) {
    send(res, 500, { error: String((e as Error)?.message || e) })
  }
})

mkdir(PROJECTS_ROOT, { recursive: true }).then(() =>
  server.listen(PORT, HOST, () => console.log(`[blockout-web] http://${HOST}:${PORT}  roots: ${ROOTS.join(', ')}`)))
