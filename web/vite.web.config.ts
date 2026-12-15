// Web port build of the renderer (Mojo for Larry, 2026-12-09). Same aliases as electron.vite.config.ts, plus 'electron' -> the browser shim.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
const def = {
  __BLOCKOUT_APP_ID__: JSON.stringify(process.env.BLOCKOUT_APP_ID || 'com.wassermanproductions.blockout'),
  __BLOCKOUT_WINDOWS_CONFIG_NAMESPACE__: JSON.stringify('blockout'),
  __BLOCKOUT_MAINTAINER_CREDIT__: JSON.stringify(''),
  'process.platform': JSON.stringify('linux')
}
export default defineConfig({
  root: resolve(__dirname),
  base: './',
  define: def,
  plugins: [react()],
  resolve: { alias: { '@engine': resolve(__dirname, '../src/engine'), '@renderer': resolve(__dirname, '../src/renderer'), electron: resolve(__dirname, 'electron-renderer-shim.ts') } },
  build: { outDir: resolve(__dirname, '../out-web/renderer'), emptyOutDir: true, rollupOptions: { input: resolve(__dirname, 'index.html') } }
})
