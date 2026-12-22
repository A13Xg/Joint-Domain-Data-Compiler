import { geodeticToEnu, type GeodeticCoordinate } from '../../core/geodesy'
import { isValidLat, isValidLon, type TrackPoint } from '../../core/model'

export interface Trajectory3dOptions {
  origin?: GeodeticCoordinate
  altitudeExaggeration?: number
  maxPoints?: number
  colorChannelId?: string
}

export interface Trajectory3dVertex {
  sourceIndex: number
  eastM: number
  northM: number
  upM: number
  colorValue?: number
  time?: number
}

export interface Trajectory3dBounds {
  minEastM: number
  maxEastM: number
  minNorthM: number
  maxNorthM: number
  minUpM: number
  maxUpM: number
}

export interface Trajectory3dGeometry {
  origin: GeodeticCoordinate
  vertices: Trajectory3dVertex[]
  bounds: Trajectory3dBounds
  sourcePointCount: number
  validPointCount: number
  renderedPointCount: number
  colorRange?: { min: number; max: number }
}

export interface SharedTrajectory3dGeometry {
  origin: GeodeticCoordinate
  tracks: Array<{ id: string; geometry: Trajectory3dGeometry }>
}

/** Builds all tracks in one explicitly shared ENU frame; callers must compatibility-gate metadata first. */
export function buildSharedTrajectory3dGeometry(
  tracks: ReadonlyArray<{ id: string; points: readonly TrackPoint[] }>,
  options: Omit<Trajectory3dOptions, 'origin'> = {},
): SharedTrajectory3dGeometry {
  const firstPoint = tracks.flatMap((track) => track.points).find((point) => isValidLat(point.lat) && isValidLon(point.lon))
  if (!firstPoint) throw new Error('Shared 3D trajectory requires at least one valid coordinate')
  const origin = { latDeg: firstPoint.lat, lonDeg: firstPoint.lon, heightM: firstPoint.ele ?? 0 }
  return { origin, tracks: tracks.map((track) => ({ id: track.id, geometry: buildTrajectory3dGeometry(track.points, { ...options, origin }) })) }
}

export function buildTrajectory3dGeometry(
  points: readonly TrackPoint[],
  options: Trajectory3dOptions = {},
): Trajectory3dGeometry {
  const altitudeExaggeration = options.altitudeExaggeration ?? 1
  const maxPoints = options.maxPoints ?? 20_000
  if (!Number.isFinite(altitudeExaggeration) || altitudeExaggeration <= 0) {
    throw new Error('altitudeExaggeration must be a positive finite number')
  }
  if (!Number.isInteger(maxPoints) || maxPoints < 2) {
    throw new Error('maxPoints must be an integer of at least 2')
  }

  const valid = points
    .map((point, sourceIndex) => ({ point, sourceIndex }))
    .filter(({ point }) => isValidLat(point.lat) && isValidLon(point.lon))
  if (valid.length === 0) throw new Error('3D trajectory requires at least one valid coordinate')

  const first = valid[0]!.point
  const origin = options.origin ?? { latDeg: first.lat, lonDeg: first.lon, heightM: first.ele ?? 0 }
  const sampled = uniformSamplePreservingEndpoints(valid, maxPoints)
  const vertices: Trajectory3dVertex[] = sampled.map(({ point, sourceIndex }) => {
    const enu = geodeticToEnu(
      { latDeg: point.lat, lonDeg: point.lon, heightM: point.ele ?? origin.heightM },
      origin,
    )
    const colorValue = numericChannel(point, options.colorChannelId)
    return {
      sourceIndex,
      eastM: enu.eastM,
      northM: enu.northM,
      upM: enu.upM * altitudeExaggeration,
      colorValue: colorValue ?? undefined,
      time: point.time,
    }
  })

  return {
    origin,
    vertices,
    bounds: computeBounds(vertices),
    sourcePointCount: points.length,
    validPointCount: valid.length,
    renderedPointCount: vertices.length,
    colorRange: computeColorRange(vertices),
  }
}

function uniformSamplePreservingEndpoints<T>(values: readonly T[], maxPoints: number): T[] {
  if (values.length <= maxPoints) return [...values]
  const sampled: T[] = [values[0]!]
  const interiorCount = maxPoints - 2
  const span = values.length - 1
  for (let index = 1; index <= interiorCount; index++) {
    const sourceIndex = Math.round((index * span) / (interiorCount + 1))
    sampled.push(values[sourceIndex]!)
  }
  sampled.push(values[values.length - 1]!)
  return sampled
}

function computeBounds(vertices: readonly Trajectory3dVertex[]): Trajectory3dBounds {
  let minEastM = Infinity
  let maxEastM = -Infinity
  let minNorthM = Infinity
  let maxNorthM = -Infinity
  let minUpM = Infinity
  let maxUpM = -Infinity
  for (const vertex of vertices) {
    minEastM = Math.min(minEastM, vertex.eastM)
    maxEastM = Math.max(maxEastM, vertex.eastM)
    minNorthM = Math.min(minNorthM, vertex.northM)
    maxNorthM = Math.max(maxNorthM, vertex.northM)
    minUpM = Math.min(minUpM, vertex.upM)
    maxUpM = Math.max(maxUpM, vertex.upM)
  }
  return { minEastM, maxEastM, minNorthM, maxNorthM, minUpM, maxUpM }
}

function computeColorRange(vertices: readonly Trajectory3dVertex[]): { min: number; max: number } | undefined {
  let min = Infinity
  let max = -Infinity
  for (const vertex of vertices) {
    const value = vertex.colorValue
    if (value === undefined) continue
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return min === Infinity ? undefined : { min, max }
}

function numericChannel(point: TrackPoint, channelId: string | undefined): number | null {
  if (!channelId) return null
  const value = channelId === 'elevation' ? point.ele : point.ext?.[channelId]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * The vertex a playback position lands on. Proportional to TIME when every
 * vertex carries a non-decreasing timestamp, so the marker moves at the
 * recording's real relative pace — through a gap it jumps, at a slow segment it
 * crawls. Falls back to vertex order otherwise. Index-proportional playback
 * (what this used to be, unconditionally) runs a 1 Hz stretch and a 10 Hz
 * stretch of the same track at a tenfold difference in apparent speed.
 */
export function playbackVertexIndex(vertices: readonly Trajectory3dVertex[], fraction: number): number {
  if (vertices.length === 0) return -1
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0))
  const range = playbackTimeRange(vertices)
  if (!range) return Math.min(vertices.length - 1, Math.round(f * (vertices.length - 1)))
  const target = range.startMs + f * (range.endMs - range.startMs)
  let lo = 0, hi = vertices.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (vertices[mid]!.time! < target) lo = mid + 1
    else hi = mid
  }
  // `lo` is the first vertex at or after the target; take whichever neighbour is nearer.
  if (lo > 0 && target - vertices[lo - 1]!.time! <= vertices[lo]!.time! - target) return lo - 1
  return lo
}

/** Playback position (0–1) of a vertex, the inverse of playbackVertexIndex. */
export function playbackFractionOf(vertices: readonly Trajectory3dVertex[], index: number): number {
  if (vertices.length < 2 || index <= 0) return 0
  if (index >= vertices.length - 1) return 1
  const range = playbackTimeRange(vertices)
  if (!range) return index / (vertices.length - 1)
  return (vertices[index]!.time! - range.startMs) / (range.endMs - range.startMs)
}

/** Start and end time when playback can be time-proportional, else null. */
export function playbackTimeRange(vertices: readonly Trajectory3dVertex[]): { startMs: number; endMs: number } | null {
  if (vertices.length < 2) return null
  let previous = -Infinity
  for (const vertex of vertices) {
    if (vertex.time === undefined || !Number.isFinite(vertex.time) || vertex.time < previous) return null
    previous = vertex.time
  }
  const startMs = vertices[0]!.time!, endMs = vertices[vertices.length - 1]!.time!
  return endMs > startMs ? { startMs, endMs } : null
}
