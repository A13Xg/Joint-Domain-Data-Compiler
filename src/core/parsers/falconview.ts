// FalconView GPS recording (.gpb) — an unrelated format that happens to share
// JDDC's own .gpb extension. See docs/GPB.md. There is no public specification; this layout was
// established from real recordings, where every length below lands exactly on
// the next structure.
//
// Layout (all little-endian):
//   magic      : 6 bytes = "FVWGPS"
//   header     : 4 bytes   (version-like; not interpreted)
//   chunks[]   : repeated { 4-byte ASCII tag, uint32 byteLength, payload }
//
// The "TRL0" (trail) chunk holds the track itself:
//   pointCount : uint32
//   records[]  : 4 x { uint32 byteLength, ASCII text }
//                = [unused/other, GGA, RMC, VTG] NMEA 0183 sentences
//
// Positions are therefore ordinary checksummed NMEA, and are decoded by the same
// parser as a .gps log so the two can never disagree about the same flight. The
// other chunks are display settings (CTRK, OPT5, BEP3, RNGB, LNKS) and free-text
// receiver detail (META); neither carries position or time. They are still walked to
// the end of the file, so a second track or damage after the first cannot go unnoticed.
import type { ParseResult } from '../model'
import { parseNmea } from './nmea'

const MAGIC = 'FVWGPS'
const HEADER_BYTES = 10
const SENTENCES_PER_POINT = 4

export function looksLikeFalconView(bytes: Uint8Array): boolean {
  if (bytes.length < MAGIC.length) return false
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return false
  return true
}

export function parseFalconView(buffer: ArrayBuffer, maxPoints = Number.MAX_SAFE_INTEGER): ParseResult {
  const bytes = new Uint8Array(buffer)
  if (!looksLikeFalconView(bytes)) throw new Error('Not a FalconView GPS recording: missing "FVWGPS" header.')

  const view = new DataView(buffer)
  const decoder = new TextDecoder('latin1')
  const { trail, warnings } = readChunks(view, decoder)

  let offset = trail.start
  const readUint32 = (field: string): number => {
    if (offset + 4 > trail.end) throw new Error(`Truncated FalconView trail while reading ${field}.`)
    const value = view.getUint32(offset, true)
    offset += 4
    return value
  }

  const pointCount = readUint32('point count')
  if (pointCount > maxPoints) {
    throw new Error(`FalconView source declares ${pointCount.toLocaleString()} points, over the ${maxPoints.toLocaleString()} point import limit. Split the file or decimate before import.`)
  }
  // Checked before the loop so a corrupt count fails at once, not after billions of reads.
  if (pointCount * SENTENCES_PER_POINT * 4 > trail.end - offset) {
    throw new Error(`Truncated FalconView trail: ${pointCount.toLocaleString()} points declared, but the data is too short to hold them.`)
  }

  const sentences: string[] = []
  for (let point = 0; point < pointCount; point++) {
    for (let slot = 0; slot < SENTENCES_PER_POINT; slot++) {
      const length = readUint32(`point ${point + 1}`)
      if (offset + length > trail.end) throw new Error(`Truncated FalconView trail while reading point ${point + 1}.`)
      if (length > 0) sentences.push(decoder.decode(bytes.subarray(offset, offset + length)).trim())
      offset += length
    }
  }
  // Leftover bytes mean the layout above does not describe this file, so the
  // points just read cannot be trusted to be all of them.
  if (offset !== trail.end) {
    throw new Error(`Unsupported FalconView trail layout: ${trail.end - offset} unread byte(s) after ${pointCount.toLocaleString()} points.`)
  }

  const result = parseNmea(sentences.join('\n'))
  if (result.points.length !== pointCount) {
    result.warnings.push(`FalconView file declares ${pointCount.toLocaleString()} points; ${result.points.length.toLocaleString()} were decoded from its NMEA sentences.`)
  }
  // FalconView writes the same satellite count into every GGA while the real one, which
  // varies, is in the META chunk. Passing the placeholder on would report a measurement
  // nobody took to Track Health and to every export.
  const satellites = result.points[0]?.ext?.['sat']
  if (satellites !== undefined && result.points.every((point) => point.ext?.['sat'] === satellites)) {
    for (const point of result.points) delete point.ext!['sat']
    result.channels = result.channels.filter((channel) => channel !== 'sat')
    result.warnings.push(`Satellite count not imported: FalconView recorded the same placeholder (${satellites}) for every point.`)
  }
  result.warnings.push(...warnings)
  return { ...result, meta: { ...result.meta, container: 'FalconView GPS (FVWGPS)' } }
}

function readChunks(view: DataView, decoder: TextDecoder): { trail: { start: number; end: number }; warnings: string[] } {
  const warnings: string[] = []
  let trail: { start: number; end: number } | null = null
  let offset = HEADER_BYTES
  while (offset + 8 <= view.byteLength) {
    const tag = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + offset, 4))
    const start = offset + 8
    const end = start + view.getUint32(offset + 4, true)
    if (end > view.byteLength) {
      const problem = `section "${tag}" runs past the end of the file`
      if (!trail) throw new Error(`Truncated FalconView file: ${problem}.`)
      warnings.push(`FalconView file is damaged after its track: ${problem}. The track itself is complete.`)
      return { trail, warnings }
    }
    if (tag === 'TRL0') {
      if (trail) throw new Error('This FalconView file holds more than one track section, which is not supported. Export each trail to its own file.')
      trail = { start, end }
    }
    offset = end
  }
  if (!trail) throw new Error('FalconView file has no "TRL0" track section, so there is no trajectory to import.')
  if (offset < view.byteLength) warnings.push(`FalconView file has ${view.byteLength - offset} unrecognised byte(s) after its last section.`)
  return { trail, warnings }
}
