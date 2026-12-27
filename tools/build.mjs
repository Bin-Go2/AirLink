import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const common = {
  bundle: true,
  logLevel: 'warning',
  minify: true,
  target: 'es2022',
  legalComments: 'inline',
  charset: 'utf8',
}
await mkdir('dist', { recursive: true })
const reviewJs = (await build({ ...common, entryPoints: ['src/field/kit.ts'], write: false })).outputFiles[0]
  .text
const kit = (await readFile('src/field/shell.html', 'utf8'))
  .replace('/*STYLE*/', await readFile('src/field/kit.css', 'utf8'))
  .replace('/*SCRIPT*/', () => reviewJs.replaceAll('</script', '<\\/script'))
await writeFile('dist/O4-Field.html', kit)
// The stand-alone receiver kit ships with the same review and timing tool.
await mkdir('measure', { recursive: true })
await writeFile('measure/O4-Field.html', kit)
const worker = (await build({ ...common, entryPoints: ['src/worker.ts'], write: false })).outputFiles[0].text
const pilots = await Promise.all(
  ['pilot-A', 'pilot-S', 'pilot-A-auto', 'pilot-S-auto', 'observation-A', 'observation-S'].map((k) =>
    readFile('examples/o4/' + k + '/schedule.csv', 'utf8'),
  ),
)
const files = (
  await build({
    ...common,
    entryPoints: ['src/main.tsx'],
    define: {
      __PILOTS__: JSON.stringify(pilots),
      __FIELD_KIT__: JSON.stringify(kit),
      __WORKER__: JSON.stringify(worker),
      'process.env.NODE_ENV': '"production"',
    },
    outfile: 'bundle.js',
    write: false,
  })
).outputFiles
const js = files.find((f) => f.path.endsWith('.js')).text.replaceAll('</script', '<\\/script')
const css = files.find((f) => f.path.endsWith('.css')).text
const template = await readFile('src/index.html', 'utf8')
const licenses = (
  await Promise.all(
    ['react', 'react-dom', 'scheduler', 'lucide-react'].map(async (pkg) => {
      const license = await readFile('docs/licenses/' + pkg + '.txt', 'utf8')
      return pkg + '\n' + license
    }),
  )
).join('\n\n')
const credits = await readFile('docs/licenses/nist.txt', 'utf8')
const html = template
  .replace('/*STYLE*/', () => css)
  .replace(
    '</body>',
    () =>
      '<script type="text/plain" id="third-party-licenses">' +
      (licenses + '\n\n' + credits).replaceAll('</script', '<\\/script') +
      '</script></body>',
  )
  .replace('/*SCRIPT*/', () => js)
if ((html.match(/<\/script>/gi) ?? []).length !== 2) throw Error('Unsafe inline script boundary')
await writeFile('dist/index.html', html)
const o4default = html
  .replace('<head>', '<head><meta name="airlink-start" content="o4">')
  .replace(
    '<title>空链 AirLink · 无人机图传信道实验室</title>',
    '<title>空链 AirLink · Air 3 和 Air 3S 图传实证</title>',
  )
await writeFile('dist/AirLink-O4.html', o4default)
await build({
  entryPoints: ['tools/sim.ts'],
  platform: 'node',
  target: 'node20',
  format: 'esm',
  bundle: true,
  outfile: 'dist/airlink.mjs',
})
console.log('Single-file app', (Buffer.byteLength(html) / 1024).toFixed(1), 'KiB · CLI dist/airlink.mjs')
await build({
  entryPoints: ['tools/video.ts'],
  platform: 'node',
  target: 'node20',
  format: 'esm',
  bundle: true,
  outfile: 'dist/video.mjs',
})
console.log('Video CLI dist/video.mjs')

await build({
  entryPoints: ['tools/holdout.ts'],
  platform: 'node',
  target: 'node20',
  format: 'esm',
  bundle: true,
  outfile: 'dist/holdout.mjs',
})
console.log('Field validation CLI dist/holdout.mjs')
await build({
  entryPoints: ['tools/o4.ts'],
  platform: 'node',
  target: 'node20',
  format: 'esm',
  bundle: true,
  outfile: 'dist/o4.mjs',
})
console.log('O4 evidence CLI dist/o4.mjs')
