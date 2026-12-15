// Web port entry (Mojo for Larry, 2026-12-09): Blockout's own preload builds window.blockout over the web shim, then the app starts.
import '../src/preload/index'
import '../src/renderer/styles.css'
import '../src/renderer/main'
import './collab'
