import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
)
// Bundle workspace packages (TypeScript source); keep npm dependencies external.
const external = Object.keys(pkg.dependencies).filter(
  (d) => !d.startsWith('@runbook/'),
)

await build({
  entryPoints: { index: 'src/index.ts', cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  external,
  logLevel: 'info',
})
