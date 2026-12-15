# Modifications

This distribution is derived from Blockout by Sam Wasserman and retains the
original `LICENSE`, `NOTICE`, credits, and citation metadata.

Frozen upstream base: `6a85105101a0504e38c330b0caae010c957b2321`.

Portable desktop work added in 2026, contributed by
**Gumbii Digital** ([github.com/GumbiiDigital](https://github.com/GumbiiDigital)):

- Windows 11 x64 packaging with a per-user NSIS installer and native window chrome.
- Portable project-relative paths, Windows-safe filenames, and cross-platform UI labels.
- Shared platform configuration and FFmpeg discovery with deterministic asset checks.
- Versioned local-control discovery compatible with existing unversioned descriptors.
- Process-tree-aware export cancellation and cross-platform FFmpeg concat files.
- Windows/macOS/Linux CI, packaging provenance, third-party notices, and SBOM generation.

Downstream distributors should append their own branding and behavioral changes
to this file rather than replacing the original attribution.

Every upstream file changed by this port and capable of carrying comments has
a prominent first-lines notice pointing back to this manifest. The following
changed structured/generated files cannot accept comments without invalidating
their format, so this manifest is their file-level change notice:

- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.node.json`

New binary and structured release artifacts are likewise identified here:
`build/icon.ico` and `ASSET_MANIFEST.json`. Patch inputs retain their exact
patch syntax and are documented by path under `third_party/ffmpeg/`.

A stable or commercial distribution remains gated on upstream/trademark
permission, platform code signing/notarization, a final FFmpeg/H.264
distribution review, and the ordinary complete third-party compliance review.

## Web port (Mojo for Larry Hess, 2026-12-09, branch `web-port`)
- `web/`: runs Blockout in a web browser. `electron-main-shim.ts` stands in for Electron so `src/main/*` runs unchanged under Node; `server.ts` carries the IPC bridge over HTTP + Server-Sent Events (paths restricted to configured roots); `electron-renderer-shim.ts` lets `src/preload/index.ts` build `window.blockout` in the browser and draws an in-page file picker in place of native dialogs; `vite.web.config.ts` builds the renderer to `out-web/renderer`.
- `src/renderer/export/exporter.ts`: added `renderStillPng()` (clean or depth still, labels optional).
- `src/renderer/control/handler.ts`: added the `render_still` control action (pass, width, height, labels, t).
- `src/renderer/control/handler.ts`: added the `import_model` control action (sourcePath, x, z, rotationDeg, scale, label): the Library's Import 3D Model for remote callers.
- `src/renderer/viewport/SceneManager.ts`: rebuild an entity's visual when its `sourceFile` changes, so an imported GLB replaces its placeholder box (the file is attached just after the entity is added).
- `render_still` takes `hideGround: true` to leave out the built-in flat ground plane, for worlds that import their own terrain mesh.
- `src/renderer/control/handler.ts`: added the `select_shot` control action (name or shotId).
- `render_still` takes `noShadows: true` (outline guides: shadow edges otherwise trace as objects).
