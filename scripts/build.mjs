import { build } from 'esbuild'
import { cp, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
await mkdir('dist', { recursive: true })
await cp('static', 'dist', { recursive: true })
await build({
  entryPoints: ['src/background.ts', 'src/content.ts', 'src/popup.ts', 'src/options.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  loader: { '.css': 'text' },
  legalComments: 'none',
  charset: 'utf8',
})
const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'))
for (const file of Object.values(manifest.icons)) await readFile(join('dist', file))
console.log('青跳 ' + manifest.version + ' · dist/')
