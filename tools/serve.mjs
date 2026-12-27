import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
const root = new URL('../', import.meta.url)
const port = Number(process.env.PORT ?? 3000)
const routes = {
  '/': [process.argv.includes('--lab') ? 'Start.html' : 'dist/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['dist/index.html', 'text/html; charset=utf-8'],
  '/AirLink.html': ['dist/index.html', 'text/html; charset=utf-8'],
  '/AirLink-O4.html': ['dist/AirLink-O4.html', 'text/html; charset=utf-8'],
  '/O4-Field.html': ['dist/O4-Field.html', 'text/html; charset=utf-8'],
  '/O4-Guide.pdf': ['docs/O4-Guide.pdf', 'application/pdf'],
  '/manual.pdf': ['docs/manual.pdf', 'application/pdf'],
  '/dist/manual.pdf': ['docs/manual.pdf', 'application/pdf'],
}
// Only public offline materials are served. Never use the working tree as a file server.
for (const file of [
  'Start.html',
  'dist/index.html',
  'dist/AirLink-O4.html',
  'dist/O4-Field.html',
  'measure/Design.html',
  'measure/Example.html',
  'measure/Practice/Replay.html',
  'docs/manual.pdf',
  'docs/O4-Guide.pdf',
  'measure/docs/Guide.pdf',
  'measure/Practice/Sync-test.mp4',
  'measure/BOM.xlsx',
  'measure/docs/Sources.csv',
]) {
  const type = file.endsWith('.html')
    ? 'text/html; charset=utf-8'
    : file.endsWith('.pdf')
      ? 'application/pdf'
      : file.endsWith('.xlsx')
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : file.endsWith('.csv')
          ? 'text/csv; charset=utf-8'
          : 'video/mp4'
  routes['/' + file] = [file, type]
}
createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0]
  if (path === '/favicon.ico') {
    res.writeHead(204)
    res.end()
    return
  }
  try {
    if (!Object.hasOwn(routes, path) || !['GET', 'HEAD'].includes(req.method)) throw Error()
    const [file, type] = routes[path]
    let data = await readFile(new URL(file, root))
    if (file === 'dist/index.html' && existsSync(new URL('docs/manual.pdf', root))) {
      data = Buffer.from(
        data.toString('utf8').replace('<head>', '<head><meta name="airlink-guide" content="available">'),
      )
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': file.endsWith('.pdf')
        ? "base-uri 'none'"
        : "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; media-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
  }
}).listen(port, process.env.HOST ?? (process.argv.includes('--preview') ? '0.0.0.0' : '127.0.0.1'), () =>
  console.log('AirLink ready on ' + port),
)
