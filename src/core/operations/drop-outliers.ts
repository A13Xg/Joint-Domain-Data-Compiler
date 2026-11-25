// Multi-channel outlier detection and repair.
//
// This shares `detectOutliers` with the Track Health scan, so what the scan
// reports and what this acts on cannot drift apart. By default a flagged
// point is not simply deleted: it is refit from its surviving neighbours at
// its own original timestamp through the same plausibility-gated engine
// `fill-gaps` uses (see `trackReconstruction.ts`), so point count and
// cadence are unchanged and a repaired track never needs a second pass to
// bridge the holes the first one left. Set `reconstruct: false` to fall back
// to plain removal.
//
// Detection itself gets one enrichment over a flat, static floor: a legitimate
// sustained turn at the selected profile's max turn rate produces a large but
// nearly-constant position residual across the whole turn, which a MAD-based
// scale cannot distinguish from noise (its local scatter reads as near zero
// either way) — every point in a real turn would otherwise score as an
// outlier. `turnAwarePositionFloor` widens the floor to cover that — the same
// function the Track Health scan calls, so scan and repair agree.
//
// v3: a repair refits only the channels that tripped (an elevation spike gets
// a new elevation, not a new position) and is gated only on the dimensions it
// changed. v2 refit lat/lon/ele for every flagged point, so on high-rate data
// an elevation spike's untouched horizontal noise failed the acceleration gate
// and the point was "left unchanged" on every Apply, forever.

import { ensureBuiltinDerivationsRegistered } from '../analytics/bootstrap'
import { listDerivations } from '../analytics/registry'
import { clonePoint, type Dataset, type TrackPoint } from '../model'
import { ALL_OUTLIER_CHANNELS, detectOutliers, turnAwarePositionFloor, type OutlierChannel, type OutlierConfig } from '../quality/outliers'
import type { OperationDefinition, OperationExecutionResult } from '../recipes/model'
import { withPoints } from '../transforms'
import { MOTION_PROFILES, MOTION_PROFILE_IDS, type MotionProfile, type MotionProfileId } from './motionProfiles'
import { requireBoolean, requireGreaterThan, requireInteger, requireOneOf, requireRecord, rejectUnknownKeys } from './params'
import { angularChannelsOf, collectRealNeighbors, firstProfileViolation, fitChannelsAtTimes, reconstructionKnots, type TimedPoint } from './trackReconstruction'

export interface DropOutliersParams extends OutlierConfig {
  channels: OutlierChannel[]
  /** Widens the position floor for legitimate turns, and — when reconstructing — gates the replacement fit. */
  profile: MotionProfileId
  /**
   * When true, a flagged point is refit from its surviving neighbours at its
   * own timestamp instead of being deleted. A run whose fit would fall
   * outside the profile, or that has no surviving neighbour on one side, is
   * left exactly as it was and reported rather than silently dropped or
   * left as a gap.
   */
  reconstruct: boolean
  /** Real, surviving points on each side of a flagged run used as fit knots. Unused when reconstruct is false. */
  contextPoints: number
}

export const dropOutliersOperation: OperationDefinition<DropOutliersParams> = {
  id: 'drop-outliers',
  version: 3,
  label: 'Drop outliers',
  description: 'Find points that break their local trend in position, elevation, or ground speed, scored by a robust (MAD-based) z-score against their neighbours. By default the flagged points are reconstructed in place from their surviving neighbours — same engine as Fill gaps, gated on the selected profile — so point count and cadence are unchanged; turn reconstruction off to just remove them.',
  validateParams: validateDropOutliersParams,
  execute: ({ dataset, params, scope }) => {
    if (scope?.timeRange) throw new Error('Drop outliers does not support time-range scope')
    if (scope?.indexSet) throw new Error('Drop outliers does not support set-based scope')
    const points = dataset.points
    const profile = MOTION_PROFILES[params.profile]
    // The channel selection is pushed into the detector rather than applied to
    // its output: `channelByIndex` names only the highest-scoring channel, so
    // filtering on it afterwards would spare a point that broke a selected
    // channel's threshold merely because an unselected one scored higher.
    const detection = detectOutliers(points, {
      ...params,
      minPositionScaleMeters: turnAwarePositionFloor(points, params.minPositionScaleMeters, profile.maxTurnRateDps, params.windowSize, profile.maxGroundSpeedMps),
    })
    const convergence = detection.capped
      ? ` (detection hit its ${detection.passes}-pass cap; some flags may be collateral)`
      : detection.passes > 1 ? ` (converged in ${detection.passes} passes)` : ''

    // Detection always runs over the whole track: a point's score is defined
    // by its neighbours, and a window truncated at a selection boundary would
    // score the same point differently depending on where the user dragged.
    // The scope narrows only which flagged points are acted on.
    const range = scope?.indexRange
    const lower = range ? Math.min(range.start, range.end) : 0
    const upper = range ? Math.max(range.start, range.end) : points.length - 1

    const doomed = new Set<number>()
    const byChannel = new Map<OutlierChannel, number>()
    for (const index of detection.flaggedIndices) {
      if (index < lower || index > upper) continue
      doomed.add(index)
      const channel = detection.channelByIndex.get(index)
      if (channel) byChannel.set(channel, (byChannel.get(channel) ?? 0) + 1)
    }

    const where = range ? ` within range ${lower}–${upper}` : ''
    if (doomed.size === 0) {
      const evaluated = detection.scoreByIndex.size
      return { dataset, summary: evaluated === 0
        ? `Track too short to score outliers (needs ${params.windowSize * 2 + 1} points)`
        : `No outliers exceeded ${params.scoreThreshold}σ${where} (${evaluated.toLocaleString()} point(s) scored)` }
    }

    const breakdown = ALL_OUTLIER_CHANNELS
      .filter((channel) => byChannel.has(channel))
      .map((channel) => `${channel} ${byChannel.get(channel)}`)
      .join(', ')

    if (!params.reconstruct) {
      const kept: TrackPoint[] = []
      for (let index = 0; index < points.length; index++) {
        if (!doomed.has(index)) kept.push(clonePoint(points[index]!))
      }
      return {
        dataset: withPoints(dataset, kept),
        summary: `Dropped ${doomed.size} outlier point(s)${where} at >${params.scoreThreshold}σ (${breakdown})${convergence}`,
      }
    }

    return reconstructInPlace(dataset, points, doomed, detection.channelsByIndex, profile, params, breakdown, where + convergence)
  },
}

/**
 * Replaces each flagged point's *tripped channels* in place — never its
 * timestamp or identity fields — with a fit through the surviving points
 * around it, gated by `firstProfileViolation` on the dimensions that changed,
 * exactly as `fill-gaps` gates an inserted point. Consecutive flagged indices
 * are repaired as one run so a single fit spans them, and knots are drawn only
 * from points that are neither synthesized nor themselves flagged, so one
 * run's repair is never anchored on another run's spike.
 */
function reconstructInPlace(
  dataset: Dataset,
  points: readonly TrackPoint[],
  doomed: ReadonlySet<number>,
  channelsByIndex: ReadonlyMap<number, readonly OutlierChannel[]>,
  profile: MotionProfile,
  params: DropOutliersParams,
  breakdown: string,
  where: string,
): OperationExecutionResult {
  const timed = requireStrictlyTimedForReconstruction(points)
  const angularChannels = angularChannelsOf(points, dataset.metadata?.channels)
  const output: TimedPoint[] = timed.map((point) => clonePoint(point) as TimedPoint)
  const usable = (index: number) => !doomed.has(index)
  const staleByField = derivedChannelsByField()

  const runs = contiguousRuns([...doomed].sort((a, b) => a - b))
  const warnings: string[] = []
  let reconstructed = 0
  let unresolved = 0

  for (const [runStart, runEnd] of runs) {
    const backward = collectRealNeighbors(timed, runStart - 1, -1, params.contextPoints, usable)
    const forward = collectRealNeighbors(timed, runEnd + 1, 1, params.contextPoints, usable)
    if (backward.length === 0 || forward.length === 0) {
      unresolved += runEnd - runStart + 1
      warnings.push(`Flagged run at index ${runStart}–${runEnd} sits at the edge of the track with no surviving neighbour on one side; left unchanged. Clip the track end or delete the point instead.`)
      continue
    }

    const left = backward[backward.length - 1]!
    const right = forward[0]!
    const knots = reconstructionKnots([...backward, ...forward], left, right, profile)
    const queryTimes = timed.slice(runStart, runEnd + 1).map((point) => point.time)
    const candidates = fitChannelsAtTimes(knots, queryTimes, angularChannels)
    const merged = candidates.map((candidate, offset) => {
      const index = runStart + offset
      return mergeReconstructed(output[index]!, candidate, channelsByIndex.get(index) ?? ['position'], staleByField)
    })
    const horizontal = merged.some((point) => point.changed.horizontal)
    const vertical = merged.some((point) => point.changed.vertical)
    const violation = firstProfileViolation([left, ...merged.map((point) => point.point), right], profile, { horizontal, vertical })
    if (violation) {
      unresolved += runEnd - runStart + 1
      warnings.push(`Flagged run at index ${runStart}–${runEnd} could not be reconstructed within the ${profile.label} profile: ${violation}; left unchanged. A wider profile (or removing the point) may be needed.`)
      continue
    }

    for (let offset = 0; offset < merged.length; offset++) output[runStart + offset] = merged[offset]!.point
    reconstructed += merged.length
  }

  const parts: string[] = []
  if (reconstructed > 0) parts.push(`reconstructed ${reconstructed}`)
  if (unresolved > 0) parts.push(`left ${unresolved} unchanged (no plausible repair)`)
  const summary = `Flagged ${doomed.size} outlier point(s)${where} at >${params.scoreThreshold}σ (${breakdown}); ${parts.join(', ')}, at the ${profile.label} profile`

  return { dataset: withPoints(dataset, output), summary, warnings }
}

const RECORDED_SPEED_CHANNELS = ['ground_speed_mps', 'speed_mps'] as const

/**
 * Applies the fit to only the channels that tripped, keeping the original
 * point's identity (name, timestamp, source lineage) and every quality flag it
 * already had.
 *
 * A speed trip refits the recorded speed channel when the point carries one;
 * otherwise the speed was derived from position, so it is position that is
 * wrong and position that is refit. Elevation is never erased: a knot set
 * without elevation leaves the original value in place.
 */
function mergeReconstructed(
  original: TimedPoint,
  candidate: TrackPoint,
  tripped: readonly OutlierChannel[],
  staleByField: ReadonlyMap<'position' | 'elevation', readonly string[]>,
): { point: TimedPoint; changed: { horizontal: boolean; vertical: boolean } } {
  const next = clonePoint(original) as TimedPoint
  const recordedSpeedKeys = RECORDED_SPEED_CHANNELS.filter((key) => typeof original.ext?.[key] === 'number')
  const refitPosition = tripped.includes('position') || (tripped.includes('speed') && recordedSpeedKeys.length === 0)
  const refitElevation = tripped.includes('elevation') && candidate.ele !== undefined
  const refitSpeedChannel = tripped.includes('speed') && recordedSpeedKeys.length > 0

  if (refitPosition) { next.lat = candidate.lat; next.lon = candidate.lon }
  if (refitElevation) next.ele = candidate.ele
  if (refitSpeedChannel) {
    for (const key of recordedSpeedKeys) {
      const value = candidate.ext?.[key]
      if (typeof value === 'number') next.ext = { ...next.ext, [key]: value }
    }
  }

  const flags = new Set(original.provenance?.qualityFlags ?? [])
  flags.add('interpolated')
  flags.add('outlier_reconstructed')
  const stale = new Set(original.provenance?.staleChannels ?? [])
  if (refitPosition) for (const id of staleByField.get('position') ?? []) stale.add(id)
  if (refitElevation) for (const id of staleByField.get('elevation') ?? []) stale.add(id)
  next.provenance = { ...original.provenance, qualityFlags: [...flags], ...(stale.size > 0 ? { staleChannels: [...stale] } : {}) }
  return { point: next, changed: { horizontal: refitPosition, vertical: refitElevation } }
}

/** Derived channels a position or elevation change invalidates — same source of truth `edit-point` uses. */
function derivedChannelsByField(): Map<'position' | 'elevation', string[]> {
  ensureBuiltinDerivationsRegistered()
  const byField = new Map<'position' | 'elevation', string[]>([['position', []], ['elevation', []]])
  for (const derivation of listDerivations()) {
    const ids = derivation.outputChannels.map((channel) => channel.id)
    if (derivation.requiredInputs.some((input) => input === 'latitude' || input === 'longitude')) byField.get('position')!.push(...ids)
    if (derivation.requiredInputs.includes('elevation')) byField.get('elevation')!.push(...ids)
  }
  return byField
}

function contiguousRuns(sortedIndices: number[]): [number, number][] {
  const runs: [number, number][] = []
  let start: number | null = null
  let previous: number | null = null
  for (const index of sortedIndices) {
    if (start === null) { start = index; previous = index; continue }
    if (index === previous! + 1) { previous = index; continue }
    runs.push([start, previous!])
    start = index
    previous = index
  }
  if (start !== null) runs.push([start, previous!])
  return runs
}

function requireStrictlyTimedForReconstruction(points: readonly TrackPoint[]): TimedPoint[] {
  const timed: TimedPoint[] = []
  for (const point of points) {
    if (point.time === undefined) {
      throw new Error('Reconstructing dropped outliers requires every point to carry a timestamp. Drop the untimed points first, or turn reconstruction off.')
    }
    timed.push(point as TimedPoint)
  }
  for (let index = 1; index < timed.length; index++) {
    if (timed[index]!.time <= timed[index - 1]!.time) {
      throw new Error(`Reconstructing dropped outliers requires strictly increasing timestamps; index ${index} is not after index ${index - 1}. Sort by time and de-jitter first.`)
    }
  }
  return timed
}

function validateDropOutliersParams(value: unknown): DropOutliersParams {
  const record = requireRecord(value, 'Drop outliers')
  rejectUnknownKeys(record, 'Drop outliers', [
    'channels', 'windowSize', 'scoreThreshold',
    'minPositionScaleMeters', 'minElevationScaleMeters', 'minSpeedScaleMps',
    'profile', 'reconstruct', 'contextPoints',
  ])
  if (!Array.isArray(record.channels)) throw new Error('channels must be an array')
  const channels = record.channels.map((channel) => requireOneOf(channel, 'channels[]', ALL_OUTLIER_CHANNELS))
  if (channels.length === 0) throw new Error('At least one outlier channel must be selected')
  if (new Set(channels).size !== channels.length) throw new Error('channels must not repeat')
  return {
    channels,
    windowSize: requireInteger(record.windowSize, 'windowSize', 1),
    scoreThreshold: requireGreaterThan(record.scoreThreshold, 'scoreThreshold', 0),
    minPositionScaleMeters: requireGreaterThan(record.minPositionScaleMeters, 'minPositionScaleMeters', 0),
    minElevationScaleMeters: requireGreaterThan(record.minElevationScaleMeters, 'minElevationScaleMeters', 0),
    minSpeedScaleMps: requireGreaterThan(record.minSpeedScaleMps, 'minSpeedScaleMps', 0),
    profile: requireOneOf(record.profile, 'profile', MOTION_PROFILE_IDS),
    reconstruct: requireBoolean(record.reconstruct, 'reconstruct'),
    // Two knots reduce the fit to a straight secant, matching Fill gaps' own minimum.
    contextPoints: requireInteger(record.contextPoints, 'contextPoints', 2),
  }
}
