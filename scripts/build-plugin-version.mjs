import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(await readFile(join(root, '.claude-plugin/plugin.json'), 'utf8'))
if (typeof manifest.version !== 'string') throw new Error('plugin manifest version must be a string')
const target = join(root, 'hooks/plugin-version.ts')
const generated = `export const PLUGIN_VERSION = ${JSON.stringify(manifest.version)}\n`

if (process.argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => undefined)
  if (current !== generated) throw new Error('hooks/plugin-version.ts is stale; run bun run build')
  process.stdout.write('Plugin version module is current\n')
} else {
  await writeFile(target, generated)
  process.stdout.write('Generated plugin version module\n')
}
