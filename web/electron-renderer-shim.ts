/**
 * Web port (Mojo for Larry, 2026-12-09): browser stand-in for the 'electron' module, so Blockout's
 * own preload (src/preload/index.ts, unchanged) builds window.blockout on top of HTTP + SSE
 * instead of Electron IPC. Also draws the in-page file picker that replaces the native dialogs.
 */
type Listener = (event: unknown, ...args: unknown[]) => void
const subs = new Map<string, Set<Listener>>()

function encode(v: unknown): unknown {
  if (v instanceof ArrayBuffer) return { __b64: b64(new Uint8Array(v)) }
  if (ArrayBuffer.isView(v)) return { __b64: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) }
  if (Array.isArray(v)) return v.map(encode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]))
  return v
}
function decode(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v) && '__b64' in (v as object)) {
    const s = atob((v as { __b64: string }).__b64); const u = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i)
    return u.buffer
  }
  if (Array.isArray(v)) return v.map(decode)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]))
  return v
}
function b64(u: Uint8Array): string {
  let s = ''; const CH = 0x8000
  for (let i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH) as unknown as number[])
  return btoa(s)
}

let es: EventSource | null = null
function stream(): void {
  if (es) return
  es = new EventSource('/events' + (new URLSearchParams(location.search).get('host') === '1' ? '?role=host' : ''))
  es.addEventListener('push', (e) => {
    const { channel, args } = decode(JSON.parse((e as MessageEvent).data)) as { channel: string; args: unknown[] }
    if (channel === 'web:openExternal') { window.open(String(args[0]), '_blank', 'noopener'); return }
    if (channel === 'web:error') { alert(args[0] + '\n\n' + args[1]); return }
    for (const fn of subs.get(channel) || []) fn({}, ...args)
  })
  es.addEventListener('dialog', (e) => showDialog(JSON.parse((e as MessageEvent).data)))
}

export const ipcRenderer = {
  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    stream()
    const r = await fetch('/ipc/' + encodeURIComponent(channel), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(encode(args)) })
    const j = decode(await r.json()) as { result?: unknown; error?: string }
    if (!r.ok) throw new Error(j.error || 'request failed: ' + channel)
    return j.result
  },
  send(channel: string, ...args: unknown[]): void {
    stream()
    void fetch('/ipc-send/' + encodeURIComponent(channel), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(encode(args)) })
  },
  on(channel: string, fn: Listener) { stream(); if (!subs.has(channel)) subs.set(channel, new Set()); subs.get(channel)!.add(fn); return ipcRenderer },
  removeListener(channel: string, fn: Listener) { subs.get(channel)?.delete(fn); return ipcRenderer }
}
export const contextBridge = {
  exposeInMainWorld(key: string, api: unknown) { (window as unknown as Record<string, unknown>)[key] = api; stream() }
}
export default { ipcRenderer, contextBridge }

/* ------------------------- in-page file picker ------------------------- */
interface DialogReq { id: string; kind: 'save' | 'open' | 'message'; title?: string; defaultPath?: string; buttonLabel?: string
  properties?: string[]; filters?: { name: string; extensions: string[] }[]; message?: string; buttons?: string[] }
async function list(path?: string) {
  const r = await fetch('/fs/list' + (path ? '?path=' + encodeURIComponent(path) : ''))
  return r.json() as Promise<{ path: string; parent: string | null; items: { name: string; dir: boolean }[]; error?: string }>
}
async function answer(id: string, a: unknown) {
  await fetch('/dialog/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) })
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e
}
async function showDialog(req: DialogReq): Promise<void> {
  if (req.kind === 'message') {
    const btns = req.buttons && req.buttons.length ? req.buttons : ['OK']
    const pick = btns.length > 1 ? (confirm((req.title || '') + '\n\n' + (req.message || '')) ? 0 : 1) : (alert(req.message || ''), 0)
    return answer(req.id, { response: pick })
  }
  const wantDir = (req.properties || []).includes('openDirectory')
  const exts = (req.filters || []).flatMap((f) => f.extensions).filter((x) => x !== '*').map((x) => x.toLowerCase())
  const roots = (await (await fetch('/fs/roots')).json()) as { roots: string[]; projects: string }
  const ov = el('div', 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center;font:14px system-ui;color:#eee')
  const box = el('div', 'background:#1c1c20;border:1px solid #444;border-radius:10px;width:640px;max-height:80vh;display:flex;flex-direction:column;padding:14px;gap:8px')
  const title = el('div', 'font-weight:600;font-size:16px', req.title || (req.kind === 'save' ? 'Save' : wantDir ? 'Choose a folder' : 'Choose a file'))
  const rootRow = el('div', 'display:flex;gap:6px;flex-wrap:wrap')
  const where = el('div', 'color:#aaa;font-size:12px;word-break:break-all')
  const lst = el('div', 'overflow:auto;flex:1;border:1px solid #333;border-radius:6px;min-height:240px')
  const name = el('input', 'background:#111;color:#eee;border:1px solid #444;border-radius:6px;padding:6px') as HTMLInputElement
  const row = el('div', 'display:flex;gap:8px;justify-content:flex-end')
  const cancel = el('button', 'padding:6px 14px', 'Cancel'); const ok = el('button', 'padding:6px 14px;font-weight:600', req.buttonLabel || (req.kind === 'save' ? 'Save' : wantDir ? 'Choose this folder' : 'Open'))
  let cur = ''; let picked: string | null = null
  if (req.kind === 'save') { const d = req.defaultPath || ''; name.value = d.slice(d.lastIndexOf('/') + 1) } else name.style.display = 'none'
  for (const r of roots.roots) { const b = el('button', 'padding:3px 8px;font-size:12px', r.replace(/^\/home\/[^/]+\//, '~/')); b.onclick = () => go(r); rootRow.append(b) }
  async function go(path?: string) {
    const d = await list(path); if (d.error) { where.textContent = d.error; return }
    cur = d.path; picked = null; where.textContent = cur; lst.innerHTML = ''
    if (d.parent) { const up = el('div', 'padding:5px 10px;cursor:pointer;color:#8cf', '⬑ up'); up.onclick = () => go(d.parent!); lst.append(up) }
    for (const it of d.items) {
      if (!it.dir && (req.kind === 'save' || wantDir)) continue
      if (!it.dir && exts.length && !exts.includes(it.name.split('.').pop()!.toLowerCase())) continue
      const r = el('div', 'padding:5px 10px;cursor:pointer;border-top:1px solid #2a2a2e', (it.dir ? '📁 ' : '📄 ') + it.name)
      r.onclick = () => { if (it.dir && !(wantDir && it.name.endsWith('.blockout'))) go(cur + '/' + it.name); else { picked = cur + '/' + it.name; lst.querySelectorAll('div').forEach((x) => ((x as HTMLElement).style.background = '')); r.style.background = '#2f4f6f' } }
      r.ondblclick = () => { if (it.dir) go(cur + '/' + it.name) }
      lst.append(r)
    }
  }
  const close = () => ov.remove()
  cancel.onclick = async () => { close(); await answer(req.id, { canceled: true, filePath: undefined, filePaths: [] }) }
  ok.onclick = async () => {
    if (req.kind === 'save') { const n = name.value.trim(); if (!n) return; close(); return answer(req.id, { canceled: false, filePath: cur + '/' + n }) }
    const choice = picked || (wantDir ? cur : null); if (!choice) return
    close(); return answer(req.id, { canceled: false, filePaths: [choice] })
  }
  row.append(cancel, ok); box.append(title, rootRow, where, lst, name, row); ov.append(box); document.body.append(ov)
  const start = req.defaultPath ? req.defaultPath.slice(0, req.defaultPath.lastIndexOf('/')) : roots.projects
  await go(start || roots.projects)
}
