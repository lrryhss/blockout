# Blockout web port

Runs Blockout in a web browser, with Blockout's own main-process code running under Node. Built by Mojo for Larry Hess, December 2026, for Riffkin. See also MODIFICATIONS.md.

## Build
```bash
npm ci
node node_modules/.bin/vite build -c web/vite.web.config.ts          # renderer -> out-web/renderer
node node_modules/esbuild/bin/esbuild web/server.ts --bundle --platform=node --format=cjs --target=node22 \
  --alias:electron=./web/electron-main-shim.ts \
  --define:__BLOCKOUT_APP_ID__='"com.wassermanproductions.blockout"' \
  --define:__BLOCKOUT_WINDOWS_CONFIG_NAMESPACE__='"blockout"' --define:__BLOCKOUT_MAINTAINER_CREDIT__='""' \
  --outfile=out-web/server.cjs
```

## Run
```bash
node out-web/server.cjs        # BLOCKOUT_WEB_PORT (8770), BLOCKOUT_WEB_HOST (0.0.0.0), BLOCKOUT_WEB_ROOTS (colon-separated allowed folders)
```
- Open `http://HOST:8770/`.
- The server keeps Blockout's control server (MCP-style `POST /rpc`, token in the discovery file) and the IPC bridge (HTTP + Server-Sent Events).
- Every filesystem path that crosses the wire must sit under an allowed root.
- There is no login on the web UI. Keep it on a trusted network.

## Shared session
`web/collab.ts`:
- Every open page shares one project document through `/collab/doc` and `/collab/events`.
- Last writer wins. Camera time, selection and current shot stay per viewer.
- A badge shows the viewer count.
- State persists in `PROJECTS_ROOT/.collab-state.json`.

## Always-on host
`web/host/bo_host.py` (Python + Playwright Chromium) keeps a headless page open at `/?host=1`.
- Control-API requests go only to the host page when one is connected, so they never get answered twice.
- The host autosaves the shared project every 30 s while it is dirty.
- It renders on the GPU via Vulkan (`--use-angle=vulkan`); software rendering is ~30x slower.

## Control actions added for agents
- `render_still {pass: clean|depth, width, height, t, labels, hideGround, noShadows}`: returns a base64 PNG through the shot camera.
- `import_model {sourcePath, x, z, rotationDeg, scale, label}`: the Library's Import 3D Model (GLB/glTF). Models are auto-grounded.
- `select_shot {name|shotId}`

Also: SceneManager rebuilds an entity's visual when its `sourceFile` changes, so an imported GLB replaces its placeholder.
