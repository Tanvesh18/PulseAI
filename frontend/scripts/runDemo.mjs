import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const vite = resolve(root, 'node_modules/vite/bin/vite.js')
const child = spawn(process.execPath, [vite, '--port', '5174', '--mode', 'demo', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PULSEAI_API_TARGET: 'http://127.0.0.1:4100',
    VITE_API_URL: '',
    // Local demo accounts use passwords; the normal OAuth client may not allow localhost:5174.
    VITE_GOOGLE_CLIENT_ID: '',
  },
})
child.on('exit', (code) => { process.exitCode = code ?? 1 })
child.on('error', (error) => { console.error(error); process.exitCode = 1 })
