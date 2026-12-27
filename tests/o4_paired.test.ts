import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCsv, csv } from '../src/engine/data'
import { preparePilot, plannedFields, checkEvidence } from '../src/o4/roster'
import { study, studyCSV } from '../src/o4/paired'

function pilot(name = 'pilot-A') {
  const rows = parseCsv(readFileSync('examples/o4/' + name + '/schedule.csv', 'utf8'))
  const files = rows.map((r, i) => {
    r.site_id = 'LAB'
    r.date = i < 6 ? '2025-10-01' : '2025-10-02'
    r.qc_status = 'ok'
    r.actual_duration_ms = '60000'
    r.actual_ghz = r.mode === 'fixed' ? r.planned_ghz : ''
    r.verified_by = r.mode === 'fixed' ? 'manual' : ''
    return {
      format: 'AirLink-Review-1',
      media_identity: '90000-' + i.toString().padStart(64, '0'),
      info: {
        ...r,
        air_fw: 'sim',
        rc_fw: 'sim',
        fly_version: 'sim',
        region: 'test',
        profile_id: 'synthetic',
        enhanced_4g: 'off',
        fps: '30',
        duration_ms: '60000',
      },
      events: r.planned_ghz === '5.8' ? [{ a: 5000, b: 5600, k: 'freeze', review: 'confirmed' }] : [],
      reviewed: true,
    }
  })
  const text = () => csv([Object.keys(rows[0]), ...rows.map((z) => Object.values(z))])
  const analyze = () =>
    study(
      text(),
      files.map((a) => JSON.stringify(a)),
    )
  return { files, rows, text, analyze }
}
test('Counterbalanced video-only pilot: onsets and differences use observed time and actual bands', () => {
  const q = pilot(),
    z = q.analyze()
  assert.equal(z.usable, 12)
  const s = z.strata[0]
  assert.deepEqual(
    s.counts.map((c) => c.n),
    [6, 6],
  )
  assert.equal(s.comparisons[0].blocks, 2)
  assert.equal(s.comparisons[0].pairs, 6)
  assert.equal(s.comparisons[0].perMinute.difference, 1)
  assert.equal(s.comparisons[0].affectedPp.difference, 1)
  assert.equal(s.comparisons[0].affectedPp.ci, null)
  assert.equal(s.counts[0].results[0].zeroUpperPerHour! > 20, true)
  assert.equal(s.counts[1].results[0].zeroUpperPerHour, null)
  assert.equal(parseCsv(studyCSV(z)).length, 60)
  q.files[0].reviewed = false
  q.rows[2].verified_by = ''
  q.rows[4].qc_status = 'partial'
  q.files[6].events.push({ a: 8000, b: 15000, k: 'unknown', review: 'uncertain' })
  q.files.pop()
  const p = q.analyze()
  assert.equal(p.usable, 10)
  assert.equal(p.audit[0].issue, 'incomplete_review')
  assert.equal(p.audit[2].issue, 'no_verified_band')
  assert.equal(p.audit[6].issue, 'short_or_partial')
  assert.equal(p.audit[11].issue, 'no_review_file')
  assert.equal(p.strata[0].comparisons[0].pairs, 1)
  assert.equal(p.strata[0].counts.find((r) => r.band === 'unknown')?.n, 1)
})
test('A changed cohort, duplicated video or contradictory frequency never enters a paired result', () => {
  const a = pilot()
  a.files[1].media_identity = a.files[0].media_identity
  assert.throws(a.analyze, /指纹/)
  const b = pilot()
  b.files[3].info.rc_fw = 'other'
  assert.throws(b.analyze, /固件/)
  const c = pilot()
  c.rows[0].actual_center_mhz = '5787.5'
  assert.throws(c.analyze, /频率/)
  const d = pilot('pilot-S-auto').analyze().strata[0]
  assert.equal(d.counts[0].band, 'auto')
  assert.equal(d.comparisons[0].pairs, 0)
})

test('Field progress can prepare a 12-run schedule without reasserting planned frequencies', () => {
  const template = readFileSync('examples/o4/pilot-A/schedule.csv', 'utf8')
  const q = pilot()
  const items = q.files.map((r, i) => ({
    ...r,
    field_log: {
      actual_ghz: i === 0 ? '' : q.rows[i].actual_ghz,
      verified_by: i === 0 ? '' : 'R1',
      qc_status: 'ok',
      notes: '=invalid_note()',
    },
  }))
  const pack = () => items.map((v) => JSON.stringify(v))
  const out = preparePilot(template, pack()),
    p = parseCsv(out)
  assert.equal(p.length, 12)
  assert.equal(p[0].actual_ghz, '')
  assert.equal(p[0].verified_by, '')
  assert.ok(p[0].notes.startsWith("'="))
  assert.ok(p[1].actual_ghz)
  assert.ok(out.includes('actual_center_MHz'))
  const report = study(out, pack())
  assert.equal(report.usable, 12)
  assert.equal(report.strata[0].matched.length, 5)
  assert.equal(report.audit[0].issue, 'no_verified_band')
  assert.deepEqual(plannedFields(template, p[0].run_id), {
    aircraft: 'Air3',
    mode: 'fixed',
    block_id: p[0].block_id,
    split: 'pilot',
  })
  assert.throws(() => plannedFields(template, 'missing'))
  assert.throws(() => preparePilot(template, [...pack(), ...pack()]), /重复/)
  items[1].field_log.verified_by = ''
  assert.throws(() => preparePilot(template, pack()), /核对依据/)
  items[1].field_log.actual_ghz = ''
  items[1].field_log.qc_status = ''
  assert.throws(() => preparePilot(template, pack()), /质检状态/)
  assert.throws(() => checkEvidence({ notes: 543 }))
  assert.throws(() => checkEvidence({ actual_ghz: '6' }))
})
