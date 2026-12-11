/**
 * Headless smoke for Armilla v2 ("Living Orrery", @shared/armilla-model).
 *
 * Pins:
 *  - Continuous logarithmic cron cadence (brisk inner track for 5m jobs, stately outer for daily/weekly)
 *  - Deterministic bot orbital DNA + Solar-System LOD (zero hard cutoffs, moonlets bloom when active/pinned)
 *  - Dynamic camera framing scaling as fleet size grows
 *  - Zero-PII Observatory Plate colophon (strictly aggregate counts; planted names/paths/hosts NEVER appear)
 *  - Owner-only security boundary in Armilla.tsx (scoped devices never call owner routes)
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  botOrbitalDNA,
  buildComplications,
  buildHourlyActivity,
  buildZeroPiiColophon,
  cameraScaleForFleet,
  cronIntervalSeconds,
  cronOrbitSpec,
  emptyArmillaSnapshot,
  longitudeOf,
  parseInstrumentFrame,
  type ArmillaBotSatellite
} from '@shared/armilla-model'

let failures = 0
function assert(cond: boolean, what: string, detail = ''): void {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}${detail && !cond ? `\n        ${detail}` : ''}`)
  if (!cond) failures++
}

console.log('[smoke] === continuous cron cadence ===')
{
  const m5 = cronOrbitSpec(cronIntervalSeconds('*/5 * * * *'))
  const hr = cronOrbitSpec(cronIntervalSeconds('0 * * * *'))
  const day = cronOrbitSpec(cronIntervalSeconds('0 9 * * *'))
  const wk = cronOrbitSpec(cronIntervalSeconds('0 9 * * 1'))
  assert(m5.radius < hr.radius && hr.radius < day.radius && day.radius < wk.radius, 'longer cadence sits further out')
  assert(m5.angularSpeed > hr.angularSpeed && hr.angularSpeed > day.angularSpeed && day.angularSpeed > wk.angularSpeed, 'shorter cadence orbits faster')
  assert(m5.cadenceLabel === 'every 5m' && hr.cadenceLabel === 'hourly' && day.cadenceLabel === 'daily' && wk.cadenceLabel === 'weekly', 'human cadence labels match')
}

console.log('\n[smoke] === deterministic bot orbital DNA & Solar-System LOD ===')
{
  const makeBot = (id: string, extra: Partial<ArmillaBotSatellite> = {}): ArmillaBotSatellite => ({
    id,
    name: `Bot ${id}`,
    group: 'ops',
    exposure: 'internal',
    enabled: true,
    paused: false,
    spendUsed: 0.5,
    spendCap: 2.0,
    tenureDays: 45,
    ...extra
  })
  const b1 = makeBot('triage')
  const dnaA = botOrbitalDNA(b1, 0, 8)
  const dnaB = botOrbitalDNA(b1, 0, 8)
  assert(dnaA.ascendingNode === dnaB.ascendingNode && dnaA.inclination === dnaB.inclination, 'orbital DNA is deterministic for identical bot id')
  assert(dnaA.lod === 'full', 'priority inner bot renders as full 3D mini-Armilla')
  assert(dnaA.engravingRings >= 3, 'tenured bot earns extra concentric engraving rings')
  assert(Math.abs(dnaA.spendRatio - 0.25) < 1e-6, 'spend ratio matches spendUsed / spendCap')

  const outerIdle = makeBot('archive', { enabled: true, running: false, pinned: false })
  const outerDna = botOrbitalDNA(outerIdle, 8, 12)
  assert(outerDna.lod === 'moonlet', 'quieter outer-belt bot uses moonlet LOD without dropping from the sky')
  const outerPinned = botOrbitalDNA({ ...outerIdle, pinned: true }, 8, 12)
  assert(outerPinned.lod === 'full', 'pinned outer bot blooms to full 3D mini-Armilla')
  const outerRunning = botOrbitalDNA({ ...outerIdle, running: true }, 8, 12)
  assert(outerRunning.lod === 'full' && outerRunning.angularSpeed > outerDna.angularSpeed, 'running bot blooms and accelerates')
}

console.log('\n[smoke] === dynamic camera framing & circadian curve ===')
{
  assert(cameraScaleForFleet(0, 0) === 1.0, 'bare Day-1 sphere stays at 1.0 scale')
  assert(cameraScaleForFleet(6, 4) < cameraScaleForFleet(1, 0), 'camera breathes outward as fleet grows')
  assert(cameraScaleForFleet(20, 12) >= 0.68, 'camera scale stays legible even for large fleets')
  const hours = buildHourlyActivity([9, 9, 9, 14])
  assert(hours.length === 24 && hours[9] === 1 && hours[14] > 0 && hours[3] === 0, '24h circadian activity curve normalizes cleanly')
  assert(parseInstrumentFrame('keplerian') === 'keplerian' && parseInstrumentFrame('bogus') === 'santucci', 'instrument frame parser falls back cleanly')
  assert(longitudeOf('bot:triage:main') >= 0 && longitudeOf('bot:triage:main') < Math.PI * 2, 'longitude stays within [0, 2π)')
}

console.log('\n[smoke] === zero-PII export colophon & complications ===')
{
  const snap = emptyArmillaSnapshot()
  snap.link = 'connected'
  snap.bots = [
    {
      id: 'secret-bot-id-42',
      name: 'SecretClientName',
      group: 'PrivateGroup',
      exposure: 'internal',
      enabled: true,
      paused: false,
      spendUsed: 1,
      spendCap: 5,
      tenureDays: 60
    }
  ]
  snap.crons = [{ id: 'c1', name: 'PrivateCronPath /Users/example/repo', schedule: '*/15 * * * *', intervalSec: 900, nextRunMs: 0 }]
  snap.pillars = [{ id: 'p1', name: 'secret-host.internal', healthy: true, running: true }]
  snap.growth.dreamCount = 42
  const colophon = buildZeroPiiColophon(snap)
  assert(colophon.includes('1 BOT') && colophon.includes('1 LOOP') && colophon.includes('1 PILLAR') && colophon.includes('42 DREAMS'), 'colophon contains aggregate counts', colophon)
  for (const leak of ['SecretClientName', 'secret-bot-id-42', 'PrivateGroup', 'PrivateCronPath', '/Users/', 'secret-host']) {
    assert(!colophon.includes(leak), `colophon leaks no PII (${leak})`, colophon)
  }
  const comps = buildComplications(snap)
  assert(comps.some((c) => c.id === 'bot-epicycles' && c.earned), 'bot epicycles complication earned when bot exists')
  assert(comps.some((c) => c.id === 'gym-tourbillon' && !c.earned), 'untrained gym complication stays quiet blueprint')
}

console.log('\n[smoke] === Armilla.tsx owner-only boundary ===')
{
  const src = readFileSync(join(process.cwd(), 'src/renderer/src/components/Armilla.tsx'), 'utf8')
  const loadBlock = src.slice(src.indexOf('const loadOwnerTelemetry'), src.indexOf('const draw ='))
  assert(/if\s*\(\s*!bb\s*\|\|\s*limited\s*\)/.test(loadBlock), 'loadOwnerTelemetry short-circuits for limited/scoped devices before any owner GET')
  assert(src.includes('buildZeroPiiColophon'), 'export uses zero-PII colophon builder')
}

console.log(`\n[smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`}`)
process.exit(failures === 0 ? 0 : 1)
