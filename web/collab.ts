/**
 * Shared session for the web port (Mojo for Larry, 2026-12-10: "both of us can view it at the same time ... make this collaborative").
 * Every open page shares one project document through the server: a local edit is posted to /collab/doc and the
 * server sends it to every other page, which swaps it in. Last writer wins. Camera time, selection and the
 * current shot stay per-viewer. The page opened with ?host=1 (the always-on headless browser on the server)
 * also saves the shared project to disk every 30 s while it has unsaved changes.
 */
import { useStore } from '@renderer/store'
import { serializeProject, parseProject } from '@engine/schema'

type Shared = { rev: number; client?: string; folder: string | null; json: string }

const me = Math.random().toString(36).slice(2, 10)
const IS_HOST = new URLSearchParams(location.search).get('host') === '1'
let applying = false
let lastJson = ''
let rev = 0
let server: Shared | null = null

function apply(st: Shared): void {
  const { doc } = parseProject(st.json)
  if (!doc) return
  const s = useStore.getState()
  const scene = doc.scenes.find((x) => x.id === s.sceneId) ?? doc.scenes[0] ?? null
  const shot = scene?.shots.find((x) => x.id === s.shotId) ?? scene?.shots[0] ?? null
  applying = true
  try {
    useStore.setState({
      doc,
      projectFolder: st.folder ?? s.projectFolder,
      sceneId: scene?.id ?? null,
      shotId: shot?.id ?? null,
      ...(s.doc ? {} : { mode: 'stage' as const, time: 0, selection: null })
    })
  } finally {
    applying = false
  }
  lastJson = st.json
  rev = st.rev
}

async function push(): Promise<void> {
  const s = useStore.getState()
  if (!s.doc) return
  const json = serializeProject(s.doc)
  if (json === lastJson) return
  lastJson = json
  const r = await fetch('/collab/doc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client: me, folder: s.projectFolder, json })
  })
  const j = (await r.json()) as { rev?: number }
  if (j.rev) {
    rev = j.rev
    server = { rev: j.rev, client: me, folder: s.projectFolder, json }
  }
}

let timer: number | undefined
useStore.subscribe((st, prev) => {
  if (applying || st.doc === prev.doc || !st.doc) return
  // A page that has just opened its own copy of the shared project takes the shared state instead of overwriting it.
  if (!prev.doc && server && server.json && st.projectFolder === server.folder) {
    apply(server)
    return
  }
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void push(), 150)
})

// --- status badge: how many pages share this session
const badge = document.createElement('div')
badge.style.cssText =
  'position:fixed;left:8px;bottom:8px;z-index:99999;font:11px system-ui,sans-serif;color:#cfd3da;background:rgba(20,22,26,.8);' +
  'border:1px solid #2c3038;border-radius:6px;padding:3px 8px;pointer-events:none'
badge.textContent = 'Shared session: connecting…'
document.addEventListener('DOMContentLoaded', () => document.body.appendChild(badge))
if (document.body) document.body.appendChild(badge)

function connect(): void {
  const es = new EventSource('/collab/events' + (IS_HOST ? '?role=host' : ''))
  es.addEventListener('doc', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as Shared
    server = d
    if (d.client === me || d.rev <= rev) return
    apply(d)
  })
  es.addEventListener('peers', (e) => {
    const p = JSON.parse((e as MessageEvent).data) as { viewers: number; host: boolean }
    badge.textContent = `Shared session · ${p.viewers} viewer${p.viewers === 1 ? '' : 's'}${p.host ? ' · Mojo’s host on' : ''}${IS_HOST ? ' · HOST' : ''}`
  })
  es.onerror = () => {
    badge.textContent = 'Shared session: reconnecting…'
  }
}

async function start(): Promise<void> {
  try {
    const st = (await (await fetch('/collab/doc')).json()) as Shared
    if (st.json) {
      server = st
      apply(st)
    } else if (useStore.getState().doc) {
      await push()
    }
  } catch {
    /* server without collab: stay single-user */
  }
  connect()
}
void start()

if (IS_HOST) {
  window.setInterval(() => {
    const s = useStore.getState()
    if (!s.doc || !s.projectFolder || !s.dirty) return
    void window.blockout.saveProject(s.projectFolder, serializeProject(s.doc)).then(() => s.markSaved())
  }, 30_000)
}
