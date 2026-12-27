import { study, studyCSV, noticeCSV } from '../src/o4/paired'
import { readdirSync, createReadStream, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { columns, emptyFile, rows } from '../src/o4/records'
import { collect } from '../src/o4/features'
import {
  evaluate,
  predictions,
  defaults,
  confirmHoldout,
  ledger,
  pooledTestRows,
  type Locked,
} from '../src/o4/evaluate'
import { demonstration } from '../src/o4/demo'
import { describe, metricsCSV, bandMetricsCSV, audits } from '../src/o4/artifacts'

const [cmd, input, arg, outPath] = process.argv.slice(2)
const usage = [
  'AirLink · Air 3 / Air 3S + RC 2，仅离线计算',
  '  node dist/o4.mjs init  采集目录',
  '  node dist/o4.mjs demo  合成数据目录',
  '  node dist/o4.mjs video  排程.csv  进度JSON目录  汇总目录',
  '  node dist/o4.mjs fit   采集目录  结果目录  [每小时误报预算，默认 6]',
  '  node dist/o4.mjs predict  未标注采集目录  结果目录/model.json  新结果目录',
  '  node dist/o4.mjs blind  测试目录  开发结果目录/report.json  封存目录',
  '  node dist/o4.mjs reveal  已复核测试目录  封存目录  揭晓结果目录',
  '输入文件 runs.csv、sync.csv、events.csv、rf.csv。predict 与 blind 不读取事件。',
  '模型训练和测试口径请见 docs/o4.md。',
].join('\n')
async function main() {
  if (!cmd || cmd === '--help' || cmd === 'help') {
    console.log(usage)
    return
  }
  if (!input) throw Error(usage)
  const root = resolve(input)
  if (cmd === 'video') {
    if (!arg || !outPath) throw Error(usage)
    const paths = readdirSync(arg)
      .filter((t) => t.endsWith('-review.json'))
      .sort()
    if (!paths.length) throw Error('目录中未找到 *-review.json。')
    const r = study(
      readFileSync(root, 'utf8'),
      paths.map((t) => readFileSync(join(arg, t), 'utf8')),
    )
    const dst = resolve(outPath)
    if (existsSync(dst) && readdirSync(dst).length) throw Error('请使用空输出目录。')
    mkdirSync(dst, { recursive: true })
    writeFileSync(join(dst, 'video-study.json'), JSON.stringify(r, null, 2) + '\n')
    writeFileSync(join(dst, 'video-audit.csv'), studyCSV(r))
    writeFileSync(join(dst, 'native-warnings.csv'), noticeCSV(r))
    console.log('已核对 ' + r.usable + ' / ' + r.scheduled + ' 场。画面描述不能用于干扰归因。')
    return
  }
  if (cmd === 'init' || cmd === 'demo') {
    const keys = Object.keys(columns) as (keyof typeof columns)[]
    mkdirSync(root, { recursive: true })
    if (keys.some((k) => existsSync(join(root, k + '.csv')))) throw Error('目录已含采集数据，请使用空目录。')
    const x = cmd === 'demo' ? demonstration() : null
    for (const key of keys) writeFileSync(join(root, key + '.csv'), x ? x[key] : emptyFile(key), 'utf8')
    console.log(x ? '已生成合成数据，仅供试运行。' : '已生成空白模板。', root)
    return
  }
  if (!arg || !['fit', 'predict', 'blind', 'reveal'].includes(cmd) || (cmd !== 'fit' && !outPath))
    throw Error(usage)
  const blind = cmd === 'predict' || cmd === 'blind',
    strict = cmd === 'blind' || cmd === 'reveal'
  const dst = resolve(cmd !== 'fit' ? outPath : arg)
  const r = (name: string) => readFileSync(join(root, name + '.csv'), 'utf8')
  const hash = (s: string) => createHash('sha256').update(s).digest('hex')
  const radioHash = createHash('sha256')
  const runs = r('runs'),
    sync = r('sync')
  async function* inputRf() {
    const reader = new TextDecoder('utf-8', { fatal: true })
    for await (const b of createReadStream(join(root, 'rf.csv'))) {
      radioHash.update(b)
      yield reader.decode(b, { stream: true })
    }
    yield reader.decode()
  }
  const labels = blind ? '' : r('events')
  const data = await collect({ runs, sync, events: labels }, inputRf(), undefined, blind, blind || strict)
  const jobs: Record<string, string> = { 'audit.csv': audits(data) }
  const json = (x: unknown) => JSON.stringify(x, null, 2) + '\n'
  let lock: Locked | undefined
  if (strict) {
    const dev = readFileSync(blind ? arg : join(arg, 'development.json'), 'utf8')
    lock = JSON.parse(dev) as Locked
    confirmHoldout(data, lock)
    const canonical = rows(runs, 'runs').map((z) =>
      columns.runs
        .split(',')
        .filter((k) => k !== 'reviewed')
        .map((k) => z[k]),
    )
    const scores = predictions(data, lock.model)
    const commitment = {
      version: 1,
      development_sha256: hash(dev),
      test_runs_except_reviewed_sha256: hash(json(canonical)),
      sync_sha256: hash(sync),
      rf_sha256: radioHash.digest('hex'),
      predictions_sha256: hash(scores),
    }
    if (blind) {
      jobs['development.json'] = dev
      jobs['commit.json'] = json(commitment)
      console.log('请在打开标注前由独立人员保存以下 commit.json 文件的 SHA-256。')
      console.log(hash(jobs['commit.json']))
    } else {
      const before = readFileSync(join(arg, 'commit.json'), 'utf8')
      if (
        before !== json(commitment) ||
        hash(readFileSync(join(arg, 'predictions.csv'), 'utf8')) !== commitment.predictions_sha256
      )
        throw Error('封存校验失败，开发报告、评分、测试元数据、时基或 RF 记录有变化。')
      jobs['verified-commit.json'] = before
      console.log('输入和盲评分一致，原 commit.json 的 SHA-256 为 ' + hash(before))
    }
  }
  if (blind) {
    const model = lock?.model ?? JSON.parse(readFileSync(arg, 'utf8'))
    jobs['predictions.csv'] = predictions(data, model)
    console.log('仅使用过去的 RF 记录与同步时间戳。未读取事件表。')
  } else {
    const b = evaluate(
      data,
      { maxFph: lock?.model.maxFph ?? (outPath ? Number(outPath) : defaults.maxFph) },
      lock,
    )
    jobs['events-test.csv'] = ledger(data, b.model)
    jobs['report.json'] = json(b)
    jobs['metrics.csv'] = metricsCSV(b)
    jobs['metrics-fixed.csv'] = bandMetricsCSV(b)
    jobs['model.json'] = json(b.model)
    if (Object.keys(b.model.targets).length) jobs['scores.csv'] = predictions(data, b.model)
    if (cmd === 'reveal' && lock) {
      jobs['pool-rows.json'] = json({
        version: 1,
        commit_sha256: hash(jobs['verified-commit.json']),
        events_sha256: hash(labels),
        report_sha256: hash(jobs['report.json']),
        ledger_sha256: hash(jobs['events-test.csv']),
        rows: pooledTestRows(data, lock),
      })
      jobs['pool-rows.sha256'] = hash(jobs['pool-rows.json']) + '  pool-rows.json\n'
    }
    console.log(describe(b))
  }
  if (Object.keys(jobs).some((k) => existsSync(join(dst, k))))
    throw Error('输出目录已有同名结果，请给本次实验使用新目录，避免混淆。')
  mkdirSync(dst, { recursive: true })
  for (const [key, value] of Object.entries(jobs)) writeFileSync(join(dst, key), value, 'utf8')
  console.log(dst)
}
main().catch((e) => {
  console.error((e as Error).message)
  process.exitCode = 1
})
