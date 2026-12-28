// FalconView recordings share JDDC's .gpb extension but nothing else. The bytes here
// are assembled to the layout documented in src/core/parsers/falconview.ts, which was
// established from real recordings; those are not redistributable as fixtures.
import './helpers/linkedomShim.ts'
import { analyzeRawRows } from '../src/core/csvAnalysis.ts'
import { parseCoordinate, parseTimeToEpochMs } from '../src/core/format.ts'
import { sniffBinarySignature } from '../src/core/parsers/contentSignature.ts'
import { parseFalconView } from '../src/core/parsers/falconview.ts'
import { buildGpb } from '../src/core/parsers/gpb.ts'
import { parseGpx } from '../src/core/parsers/gpx.ts'
import { detectFormat, parseFileToDataset } from '../src/core/parsers/index.ts'
import { parseNmea } from '../src/core/parsers/nmea.ts'

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures++
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}
function rejects(name: string, pattern: RegExp, run: () => unknown): void {
  let message = 'did not throw'
  try { run() } catch (error) { message = (error as Error).message }
  check(name, pattern.test(message), message)
}

function sentence(body: string): string {
  let sum = 0
  for (const char of body) sum ^= char.charCodeAt(0)
  return `$${body}*${sum.toString(16).toUpperCase().padStart(2, '0')}\r\n`
}
const gga = (time: string, lat = '3000.000', alt = '100.5') => sentence(`GPGGA,${time},${lat},N,04000.000,W,1,04,,${alt},M,,,,`)
const rmc = (time: string, date: string, speed: string, course: string, lat = '3000.000') =>
  sentence(`GPRMC,${time},A,${lat},N,04000.000,W,${speed},${course},${date},,`)
const vtg = (speed: string, course: string) => sentence(`GPVTG,${course},T,,,${speed},N,,K`)

const u32 = (value: number): number[] => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255]
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))
const chunk = (tag: string, payload: number[]): number[] => [...ascii(tag), ...u32(payload.length), ...payload]
const HEADER = [...ascii('FVWGPS'), 3, 0x20, 5, 0]
const trail = (records: string[][], count = records.length): number[] =>
  [...u32(count), ...records.flatMap((record) => record.flatMap((text) => [...u32(text.length), ...ascii(text)]))]
const buffer = (bytes: number[]): ArrayBuffer => new Uint8Array(bytes).buffer

// Three fixes 5 s apart, straddling midnight UTC.
const records = [
  ['', gga('235955.00'), rmc('235955.00', '140625', '10.00', '90.00'), vtg('10.00', '90.00')],
  ['', gga('000000.00', '3000.005', '110.0'), rmc('000000.00', '150625', '20.00', '95.00', '3000.005'), vtg('20.00', '95.00')],
  ['', gga('000005.00', '3000.015', '120.0'), rmc('000005.00', '150625', '', '', '3000.015'), sentence('GPVTG,,,,,,,-1.85,K')],
]
const file = [...HEADER, ...chunk('CTRK', [0, 0, 0, 0]), ...chunk('TRL0', trail(records)), ...chunk('META', [1, 2, 3])]

{
  const { points, warnings, meta, channels } = parseFalconView(buffer(file))
  check('one point per recorded fix', points.length === 3, `${points.length}`)
  check('a clean file warns only about the placeholder satellite count', warnings.length === 1 && /Satellite count not imported/.test(warnings[0]!), warnings.join('; '))
  check('the container is named in metadata', /FalconView/.test(String(meta?.container)))
  check('every fix keeps its altitude', points.map((p) => p.ele).join() === '100.5,110,120')
  check('time is right on the first fix and across midnight',
    points.map((p) => p.time).join() === [Date.UTC(2025, 5, 14, 23, 59, 55), Date.UTC(2025, 5, 15), Date.UTC(2025, 5, 15, 0, 0, 5)].join())
  check('each fix carries its own course, not the previous one\'s', points[0]!.ext?.heading_deg === 90 && points[1]!.ext?.heading_deg === 95)
  check('a blank speed stays blank', points[2]!.ext?.speed_mps === undefined && points[2]!.ext?.heading_deg === undefined)
  const asLog = parseNmea(records.flat().join('')).points
  check('matches the same sentences read as a .gps log, apart from the placeholder satellite count',
    JSON.stringify(points) === JSON.stringify(asLog.map((p) => { const ext = { ...p.ext }; delete ext.sat; return { ...p, ext } })))
  check('the placeholder satellite count is not imported', points.every((p) => p.ext?.sat === undefined) && !channels.includes('sat'))
}

{
  const gpb = detectFormat('TRACK.GPB')!
  const falcon = await parseFileToDataset(new File([buffer(file)], 'TRACK.GPB'), gpb)
  check('.gpb import routes FalconView by header', falcon.points.length === 3 && falcon.sourceFormat === 'gpb')
  const own = await parseFileToDataset(new File([buildGpb('own', [{ lat: 1, lon: 2 }], [])], 'own.gpb'), gpb)
  check('.gpb import still reads JDDC\'s own container', own.points.length === 1)
  check('FalconView content sniffs as gpb', sniffBinarySignature(new Uint8Array(file)) === 'gpb')
}

rejects('a truncated file is rejected', /Truncated FalconView/, () => parseFalconView(buffer(file.slice(0, 200))))
rejects('a count larger than the data is rejected', /too short/, () => parseFalconView(buffer([...HEADER, ...chunk('TRL0', trail(records, 0xffffffff))])))
rejects('a count that leaves data unread is rejected', /Unsupported FalconView/, () => parseFalconView(buffer([...HEADER, ...chunk('TRL0', trail(records, 2))])))
rejects('the point budget applies before decoding', /import limit/, () => parseFalconView(buffer(file), 2))
rejects('a file with no trail is rejected', /no "TRL0"/, () => parseFalconView(buffer([...HEADER, ...chunk('CTRK', [])])))

rejects('a second track is rejected, not ignored', /more than one track/, () => parseFalconView(buffer([...file, ...chunk('TRL0', trail(records))])))
{
  const damaged = parseFalconView(buffer([...file, ...ascii('LNKS'), ...u32(9999), 1]))
  check('damage after the track keeps it and warns', damaged.points.length === 3 && /damaged after its track/.test(damaged.warnings.join()))
  const extra = parseFalconView(buffer([...file, 1, 2, 3]))
  check('leftover bytes warn', extra.points.length === 3 && /3 unrecognised byte/.test(extra.warnings.join()))
}

// --- NMEA pairing is exact: anything else stays two points ---
{
  const moved = parseNmea(gga('120000.00') + rmc('120000.00', '140625', '1.0', '2.0', '3000.999'))
  check('same time at a different position is not merged', moved.points.length === 2)
  const reversed = parseNmea(rmc('120000.00', '140625', '1.0', '2.0') + gga('120000.00'))
  check('RMC-then-GGA merges too', reversed.points.length === 1 && reversed.points[0]!.ele === 100.5 && reversed.points[0]!.ext?.heading_deg === 2)
  const repeated = parseNmea(gga('120000.00') + gga('120000.00'))
  check('a repeated GGA is preserved, not collapsed', repeated.points.length === 2)

  const gll = (time: string) => sentence(`GPGLL,3000.000,N,04000.000,W,${time},A`)
  const day = (time: string, date: string, order: string) =>
    [...order].map((c) => (c === 'G' ? gga(time) : c === 'L' ? gll(time) : rmc(time, date, '1.0', '2.0'))).join('')
  for (const order of ['GLR', 'GRL', 'LGR', 'RGL', 'RLG', 'LRG']) {
    const { points } = parseNmea(day('235959.90', '140625', order) + day('000000.10', '150625', order))
    check(`GGA, GLL and RMC in the order ${order} are one correctly dated point across midnight`,
      points.length === 2 && points[0]!.time === Date.UTC(2025, 5, 14, 23, 59, 59, 900) && points[1]!.time === Date.UTC(2025, 5, 15, 0, 0, 0, 100)
      && points.every((p) => p.ele === 100.5 && p.ext?.heading_deg === 2))
  }
  check('the same time written with different precision still pairs', parseNmea(gga('120000') + rmc('120000.00', '140625', '1.0', '2.0')).points.length === 1)
  const coarse = (time: string) => sentence(`GPGLL,3000.0,N,03959.9,W,${time},A`)
  for (const [label, time] of [['less precise', '235959.00'], ['untimed', '']] as const) {
    const { points } = parseNmea(gga('235959.00') + coarse(time) + rmc('235959.00', '140625', '1.0', '2.0'))
    check(`a ${label} GLL does not come between GGA and RMC`, points.length === 2 && points[0]!.time === Date.UTC(2025, 5, 14, 23, 59, 59) && points[0]!.ext?.heading_deg === 2)
  }
  const stale = parseNmea(vtg('12.0', '45.0') + gga('120000.00') + rmc('120000.00', '140625', '', ''))
  check('channels name only values some point carries', !stale.channels.includes('speed_mps') && stale.points[0]!.ext?.speed_mps === undefined, stale.channels.join())
}

// --- Zone-less timestamps are UTC whatever zone the importing computer is in ---
{
  const zone = process.env.TZ
  process.env.TZ = 'America/Los_Angeles'
  const expected = Date.UTC(2025, 6, 1, 18, 30, 0)
  check('the zone override is in effect', new Date(expected).getHours() === 11)
  const gpx = parseGpx('<gpx version="1.1"><trk><trkseg><trkpt lat="1" lon="2"><time>2025-07-01T18:30:00</time></trkpt></trkseg></trk></gpx>')
  check('GPX', gpx.points[0]?.time === expected)
  check('CSV', parseTimeToEpochMs('2025-07-01 18:30:00', 'auto') === expected)
  check('an explicit offset is still honoured', parseTimeToEpochMs('2025-07-01T11:30:00-07:00', 'iso') === expected)
  for (const text of ['2025/07/01 18:30:00', '07/01/2025 18:30:00', '1 Jul 2025 18:30:00', 'Jul 1, 2025 6:30:00 PM', '2025-7-1 18:30:00', '2025-07-01t18:30:00',
    '2025-07-01 11:30:00 -0700', '1 Jul 2025 11:30:00 PDT', 'Tue, 01 Jul 2025 18:30:00 GMT', '2025-07-01T18:30:00z']) {
    check(`same instant from "${text}"`, parseTimeToEpochMs(text, 'iso') === expected, String(parseTimeToEpochMs(text, 'iso')))
  }
  for (const text of ['7/1/2025, 9:30:00 PM GMT+3', 'Jul 1, 2025, 9:30:00 PM UTC+03:00', '7/1/2025 21:30:00:000 +03:00', '11:30 07-01-2025 -0700',
    '2025-07-01 18:30:00 UTC', '2025-07-01 18:30:00+00', '2025-07-01 11:30:00-07', '7/1/2025 18:30 (local)']) {
    check(`written zone respected in "${text}"`, parseTimeToEpochMs(text, 'iso') === expected, String(parseTimeToEpochMs(text, 'iso')))
  }
  check('dates alone are UTC midnight', ['2025-07-01', '07/01/2025', '1 Jul 2025', '07-01-2025'].every((text) => parseTimeToEpochMs(text, 'iso') === Date.UTC(2025, 6, 1)))
  // With the machine itself on UTC the engine's reading is the right one for every string,
  // zoned or not, so any difference is a zone that was missed or invented.
  process.env.TZ = 'UTC'
  const dates = ['2025-07-01', '2025/07/01', '07/01/2025', '7/1/2025,', '1 Jul 2025', 'Jul 1, 2025,', 'Tue, 01 Jul 2025', '07-01-2025']
  const times = ['18:30', '18:30:00', '18:30:00.5', '6:30 PM', '6:30:00 PM', '06:30:00 am']
  const zones = ['', 'Z', 'UTC', 'GMT', 'PST', 'EDT', '+03', '-0700', '+05:30', 'GMT+3', 'GMT-0700', 'UTC+03:00', 'GMT+0200 (CEST)', '(local)']
  const wrong: string[] = []
  let compared = 0
  for (const date of dates) for (const time of times) for (const suffix of zones) for (const gap of ['', ' ']) {
    for (const text of [`${date} ${time}${gap}${suffix}`, `${time} ${date}${gap}${suffix}`, `${time}${gap}${suffix} ${date}`, `Tue Jul 01 ${time}${gap}${suffix} 2025`, `${date} ${time}${gap}${suffix},`]) {
      const engine = Date.parse(text)
      if (Number.isNaN(engine)) continue
      compared++
      if (parseTimeToEpochMs(text, 'iso') !== engine) wrong.push(text)
    }
  }
  check(`${compared} date strings agree with the engine on a UTC machine`, compared > 500 && wrong.length === 0, wrong.slice(0, 5).join(' | '))
  const started = performance.now()
  const long = ['('.repeat(50_000), `18:30${' '.repeat(50_000)}x`].flatMap((cell) => [parseTimeToEpochMs(cell, 'iso'), parseCoordinate(cell)])
  check('an absurdly long cell is refused quickly', long.every((value) => value === null) && performance.now() - started < 500)
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
}

// --- A units row below the CSV names is a header, which is what reveals feet ---
{
  const data = Array.from({ length: 20 }, (_, i) => [`100:01:02:${String(i).padStart(2, '0')}.500`, '30.1', '-40.2', '10000'])
  const names = ['TIME', 'LAT', 'LON', 'ALT']
  const units = analyzeRawRows([names, ['IRIG_TIME', 'DEG', 'DEG', 'FEET'], ...data], ',', 'auto')
  check('units row counted as a header', units.dataStartRow === 2)
  check('units reach the column labels', units.columns[3]!.headerCandidates.join(' ') === 'ALT FEET')
  const gappy = analyzeRawRows([names, ['100:01:01:59.500', 'NaN', 'NaN', '10000'], ...data], ',', 'auto')
  check('a gappy first data row is not swallowed as a header', gappy.dataStartRow === 1, `${gappy.dataStartRow}`)

  const start = (rows: string[][]) => analyzeRawRows(rows, ',', 'auto').dataStartRow
  const rows = (count: number, make: (i: number) => string[]) => Array.from({ length: count }, (_, i) => make(i))
  const dms = (i: number) => [`10 00 0${i % 10} N`, '020 00 00 E']
  check('DMS rows are data', start([['name', 'latitude', 'longitude'], ...rows(4, (i) => [`WP${i}`, ...dms(i)])]) === 1)
  check('ISO time and DMS rows are data', start([['time', 'latitude', 'longitude'], ...rows(6, (i) => [`2025-07-01T00:00:0${i}Z`, ...dms(i)])]) === 1)
  check('leading rows without a fix are data', start([names, ['2025-07-01T00:00:00Z', '', '', ''], ['2025-07-01T00:00:01Z', '', '', ''], ...data]) === 1)
  check('numeric column names do not hide a header', start([['time', 'latitude', 'longitude', '1', '2', '3', '4'], ...rows(20, (i) => [`2025-07-01T00:00:${10 + i}Z`, '1', '2', '3', '4', '5', '6'])]) === 1)
  for (const header of ['Time(s),Lat(deg),Lon(deg),1,2,3,4', 'gps_time,gps_lat,gps_lon,1,2,3,4', 'Flight 12,7,7,7,7,7,7']) {
    check(`"${header}" is a header`, start([header.split(','), ...rows(20, () => ['5', '1', '2', '3', '4', '5', '6'])]) === 1)
  }
  check('text rows are data', start([['name', 'remark'], ['Atlanta', 'start'], ['Denver', 'turn'], ['Miami', 'end']]) === 1)
  check('a headerless file keeps its first row', start(rows(20, (i) => [String(1750000000 + i), '30.1', '-40.2'])) === 0)
}

console.log(`\n${failures === 0 ? 'ALL FALCONVIEW / IMPORT CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
