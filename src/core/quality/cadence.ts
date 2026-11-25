// Robust descriptive statistics of a track's sampling, shared by the outlier
// detector, the Track Health scan, platform detection and the transform
// presets — so "this track's cadence" means the same number everywhere it is
// used to suggest or judge a value.

import { haversineMeters, type TrackPoint } from '../model'

/** Linear-interpolated quantile of an unsorted finite series; undefined when empty. */
export function quantileOf(values: readonly number[], q: number): number | undefined {
  const finite = values.filter((value) => Number.isFinite(value))
  if (finite.length === 0) return undefined
  finite.sort((a, b) => a - b)
  const position = (finite.length - 1) * Math.min(1, Math.max(0, q))
  const base = Math.floor(position)
  const lower = finite[base]!
  const upper = finite[base + 1]
  return upper === undefined ? lower : lower + (position - base) * (upper - lower)
}

/**
 * Median interval between consecutive timed samples, in milliseconds.
 *
 * Non-positive intervals (duplicates, backward jitter) are excluded: they are
 * defects the de-jitter operation reports, not the recorder's cadence.
 */
export function medianSampleIntervalMs(points: readonly TrackPoint[]): number | null {
  const deltas: number[] = []
  let previous: number | undefined
  for (const point of points) {
    if (point.time === undefined) continue
    if (previous !== undefined && point.time > previous) deltas.push(point.time - previous)
    previous = point.time
  }
  return quantileOf(deltas, 0.5) ?? null
}

/** Median great-circle step between consecutive samples, in meters (0 steps excluded). */
export function medianStepMeters(points: readonly TrackPoint[]): number | null {
  const steps: number[] = []
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!
    const b = points[index]!
    const step = haversineMeters(a.lat, a.lon, b.lat, b.lon)
    if (Number.isFinite(step) && step > 0) steps.push(step)
  }
  return quantileOf(steps, 0.5) ?? null
}

/**
 * Ground speeds between consecutive timed samples (m/s), skipping untimed and
 * non-increasing pairs. Iterates rather than spreading into Math.max, which
 * overflows the call stack on tracks of a few hundred thousand points.
 */
export function segmentSpeeds(points: readonly TrackPoint[]): number[] {
  const speeds: number[] = []
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!
    const b = points[index]!
    if (a.time === undefined || b.time === undefined || b.time <= a.time) continue
    const speed = haversineMeters(a.lat, a.lon, b.lat, b.lon) * 1000 / (b.time - a.time)
    if (Number.isFinite(speed)) speeds.push(speed)
  }
  return speeds
}

/**
 * A track's characteristic "fast" speed: the 95th percentile of its in-motion
 * segment speeds, capped at `ceilingMps`.
 *
 * Deliberately not the maximum. A single teleport spike *is* the maximum, so a
 * max-based statistic lets the very outlier being hunted inflate every
 * threshold derived from it — which hid smaller spikes until the big one was
 * repaired and then flagged them "at the same spot" on the next scan.
 */
export function characteristicSpeedMps(points: readonly TrackPoint[], ceilingMps = Number.POSITIVE_INFINITY): number | null {
  const moving = segmentSpeeds(points).filter((speed) => speed > 0.1)
  const p95 = quantileOf(moving, 0.95)
  if (p95 === undefined) return null
  return Math.min(p95, ceilingMps)
}

export interface TrackSummary {
  pointCount: number
  timedCount: number
  untimedCount: number
  invalidCount: number
  startMs: number | null
  endMs: number | null
  elapsedMs: number | null
  medianIntervalMs: number | null
}

/** The numbers the import summary card shows. Untimed/invalid are live counts, not import-time warnings. */
export function summarizeTrack(points: readonly TrackPoint[]): TrackSummary {
  let start: number | undefined
  let end: number | undefined
  let timed = 0
  let invalid = 0
  for (const point of points) {
    if (!(Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lon) && Math.abs(point.lon) <= 180)) invalid++
    if (point.time === undefined) continue
    timed++
    if (start === undefined || point.time < start) start = point.time
    if (end === undefined || point.time > end) end = point.time
  }
  return {
    pointCount: points.length,
    timedCount: timed,
    untimedCount: points.length - timed,
    invalidCount: invalid,
    startMs: start ?? null,
    endMs: end ?? null,
    elapsedMs: start !== undefined && end !== undefined ? end - start : null,
    medianIntervalMs: medianSampleIntervalMs(points),
  }
}
