// How the repairs depend on one another.
//
// Several operations refuse input another operation exists to fix (Fill gaps
// needs every point timed and strictly increasing; de-jitter assumes sorted
// input), and several leave behind exactly what another check then reports
// (removing points opens gaps). This module states that graph once, so the
// Transform tab can say *before* Apply what has to run first — with a button
// that goes there with the right presets — and say *after* Apply what the
// change set up next, instead of the user discovering it on the next scan.
//
// Recommended order, which is the order of `REPAIR_PIPELINE` below:
//   drop invalid → drop untimed → sort → de-jitter → outliers → fill gaps → (resample) → derive kinematics
// Outliers before fill gaps, so a spike is never used as a spline knot;
// fill gaps before resampling, so the resampler does not straight-line a gap;
// kinematics last, because no repair recomputes derived channels.

import { isValidLat, isValidLon, type TrackPoint } from '../model'
import { medianSampleIntervalMs } from '../quality/cadence'
import { PLATFORMS, type PlatformId } from '../platform/platforms'

export interface OperationFix {
  operationId: string
  label: string
  /** Operation parameters (in operation units) to pre-fill, marked auto-suggested. */
  presets?: Record<string, unknown>
  reason: string
}

export interface TimeStructure {
  invalid: number
  untimed: number
  outOfOrder: number
  duplicates: number
}

export function timeStructure(points: readonly TrackPoint[]): TimeStructure {
  let invalid = 0
  let untimed = 0
  let outOfOrder = 0
  let duplicates = 0
  let previous: number | undefined
  for (const point of points) {
    if (!isValidLat(point.lat) || !isValidLon(point.lon)) invalid++
    if (point.time === undefined || !Number.isFinite(point.time)) { untimed++; continue }
    if (previous !== undefined) {
      if (point.time < previous) outOfOrder++
      else if (point.time === previous) duplicates++
    }
    previous = point.time
  }
  return { invalid, untimed, outOfOrder, duplicates }
}

const FIX_INVALID = (count: number): OperationFix => ({ operationId: 'drop-invalid', label: `Drop ${count.toLocaleString()} invalid coordinate(s)`, reason: 'Points with missing or out-of-range coordinates poison every neighbour comparison.' })
const FIX_UNTIMED = (count: number): OperationFix => ({ operationId: 'drop-untimed', label: `Drop ${count.toLocaleString()} untimed point(s)`, reason: 'A time-parameterised fit cannot place a point that has no time.' })
const FIX_ORDER: OperationFix = { operationId: 'sort-by-time', label: 'Sort by time', reason: 'Timestamps run backwards in places; sort first so de-jitter and fitting see chronological order.' }
const FIX_DUPLICATES: OperationFix = { operationId: 'dejitter-timestamps', label: 'De-jitter timestamps (nudge)', presets: { duplicatePolicy: 'nudge' }, reason: 'Equal timestamps make the interpolation undefined; nudge separates them without discarding samples.' }

/**
 * What must be fixed before `operationId` will run (or run well) on these points,
 * in the order to fix it. Empty when nothing blocks.
 */
export function operationPrerequisites(operationId: string, points: readonly TrackPoint[], options: { reconstruct?: boolean } = {}): OperationFix[] {
  const structure = timeStructure(points)
  const fixes: OperationFix[] = []
  const needsStrictTime = operationId === 'fill-gaps'
    || operationId === 'resample-fixed-rate'
    || (operationId === 'drop-outliers' && options.reconstruct !== false)
  const sensitiveToInvalid = needsStrictTime || operationId === 'drop-outliers' || operationId === 'reduce-points' || operationId === 'smooth' || operationId === 'resample-distance-monotone-cubic'

  if (sensitiveToInvalid && structure.invalid > 0) fixes.push(FIX_INVALID(structure.invalid))
  if (needsStrictTime && structure.untimed > 0) fixes.push(FIX_UNTIMED(structure.untimed))
  if ((needsStrictTime || operationId === 'dejitter-timestamps') && structure.outOfOrder > 0) fixes.push(FIX_ORDER)
  if (needsStrictTime && structure.duplicates > 0) fixes.push(FIX_DUPLICATES)
  return fixes
}

/** Gaps longer than `thresholdMs` between consecutive timed points. */
export function countGaps(points: readonly TrackPoint[], thresholdMs: number): number {
  let count = 0
  let previous: number | undefined
  for (const point of points) {
    if (point.time === undefined || !Number.isFinite(point.time)) continue
    if (previous !== undefined && point.time - previous > thresholdMs) count++
    previous = point.time
  }
  return count
}

/** The gap threshold Track Health grades a platform against: allowance vs 3 × median Δt, whichever is larger. */
export function scanGapThresholdMs(points: readonly TrackPoint[], platformId: PlatformId): number | null {
  const allowed = PLATFORMS[platformId].allowedGapMs
  if (!Number.isFinite(allowed)) return null
  const cadence = medianSampleIntervalMs(points)
  return Math.max(allowed, (cadence ?? 0) * 3)
}

/**
 * What an applied operation set up next. Compared before/after so a
 * suggestion is only made for something the operation actually caused.
 */
export function suggestFollowUps(operationId: string, before: readonly TrackPoint[], after: readonly TrackPoint[], platformId: PlatformId): OperationFix[] {
  const fixes: OperationFix[] = []
  const threshold = scanGapThresholdMs(before, platformId)
  if (threshold !== null && operationId !== 'fill-gaps') {
    const opened = countGaps(after, threshold) - countGaps(before, threshold)
    if (opened > 0) {
      const cadence = medianSampleIntervalMs(before)
      fixes.push({
        operationId: 'fill-gaps',
        label: `Fill ${opened} new gap(s)`,
        presets: { gapThresholdMs: threshold, ...(cadence ? { sampleIntervalMs: cadence } : {}) },
        reason: `Removing points opened ${opened} gap(s) longer than the ${PLATFORMS[platformId].label.toLowerCase()} allowance. Filling at this threshold clears exactly those; filled points are never re-flagged as outliers, so this does not loop.`,
      })
    }
  }
  const hadDerived = before.some((point) => point.ext && ('ground_speed_mps' in point.ext || 'heading_deg' in point.ext || 'vertical_speed_mps' in point.ext))
  const geometryChanged = before.length !== after.length || after.some((point) => point.provenance?.qualityFlags?.includes('interpolated') || point.provenance?.qualityFlags?.includes('smoothed'))
  if (hadDerived && geometryChanged && operationId !== 'standard-kinematics') {
    fixes.push({ operationId: 'standard-kinematics', label: 'Re-derive kinematics', reason: 'Derived speed/heading channels were computed from the old geometry and are now stale.' })
  }
  return fixes
}

export type PipelineStepStatus = 'done' | 'needed' | 'check' | 'optional'

export interface PipelineStep {
  operationId: string
  label: string
  status: PipelineStepStatus
  detail: string
  presets?: Record<string, unknown>
}

/** The recommended repair order with a live status per step, for the Transform tab checklist. */
export function repairPipeline(points: readonly TrackPoint[], platformId: PlatformId): PipelineStep[] {
  const structure = timeStructure(points)
  const threshold = scanGapThresholdMs(points, platformId)
  const gaps = threshold === null ? 0 : countGaps(points, threshold)
  const cadence = medianSampleIntervalMs(points)
  return [
    { operationId: 'drop-invalid', label: 'Drop invalid coordinates', status: structure.invalid > 0 ? 'needed' : 'done', detail: structure.invalid > 0 ? `${structure.invalid.toLocaleString()} invalid` : 'none' },
    { operationId: 'drop-untimed', label: 'Drop untimed points', status: structure.untimed > 0 ? 'needed' : 'done', detail: structure.untimed > 0 ? `${structure.untimed.toLocaleString()} untimed` : 'none' },
    { operationId: 'sort-by-time', label: 'Sort by time', status: structure.outOfOrder > 0 ? 'needed' : 'done', detail: structure.outOfOrder > 0 ? `${structure.outOfOrder.toLocaleString()} out of order` : 'in order' },
    { operationId: 'dejitter-timestamps', label: 'De-jitter timestamps', status: structure.duplicates > 0 ? 'needed' : 'done', detail: structure.duplicates > 0 ? `${structure.duplicates.toLocaleString()} duplicate time(s)` : 'strictly increasing', presets: { duplicatePolicy: 'nudge' } },
    { operationId: 'drop-outliers', label: 'Repair outliers', status: 'check', detail: 'see Track Health → Outliers', presets: { reconstruct: true } },
    {
      operationId: 'fill-gaps', label: 'Fill gaps',
      status: threshold === null ? 'optional' : gaps > 0 ? 'needed' : 'done',
      detail: threshold === null ? 'no gap limit for this platform' : gaps > 0 ? `${gaps} gap(s) over ${(threshold / 1000).toPrecision(3)} s` : 'no gaps over the allowance',
      presets: threshold === null ? undefined : { gapThresholdMs: threshold, ...(cadence ? { sampleIntervalMs: cadence } : {}) },
    },
    { operationId: 'standard-kinematics', label: 'Derive kinematics', status: 'optional', detail: 'last, after every geometry change' },
  ]
}
