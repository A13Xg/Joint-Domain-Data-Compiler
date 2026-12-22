import { haversineMeters, isValidLat, isValidLon, type TrackPoint } from '../model'
import type { TrackHealthCheckDefinition, TrackHealthCheckResult, TrackHealthFlag, TrackHealthRemedy } from './trackHealthTypes'
import type { TrackHealthConfig } from './trackHealthConfig'
import { detectOutliers, turnAwarePositionFloor } from './outliers'
import { derivePointSpeeds } from './movementWindow'
import { medianSampleIntervalMs } from './cadence'

/** Cap on individually-listed drill-down chips, so one bad track can't render thousands of buttons. */
const MAX_LISTED_FLAGS = 20

/**
 * Position floor for the outlier check, widened for legitimate turning at the
 * configured platform turn rate (θ). Same function the drop-outliers
 * operation calls, so the scan and the repair agree on what an outlier is.
 */
function widenedPositionFloor(points: readonly TrackPoint[], settings: TrackHealthConfig['outlier'], speedCeilingMps: number): number {
  return turnAwarePositionFloor(points, settings.minPositionScaleMeters, settings.turnRateDps, settings.windowSize, speedCeilingMps)
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 120_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
  if (ms < 7_200_000) return `${(ms / 60_000).toFixed(1)} min`
  return `${(ms / 3_600_000).toFixed(1)} h`
}

function formatSpeed(mps: number): string {
  return `${mps.toFixed(mps < 10 ? 1 : 0)} m/s (≈ ${(mps * 1.943844).toFixed(0)} kt)`
}

interface IndexedPoint {
  point: TrackPoint
  /** Index into the source `Dataset.points`, preserved across filtering so drill-down targets stay correct. */
  index: number
}

function withIndex(points: readonly TrackPoint[]): IndexedPoint[] {
  return points.map((point, index) => ({ point, index }))
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((left, right) => left - right)
  const mid = sorted.length / 2
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : sorted[Math.floor(mid)]
}

function notApplicable(id: TrackHealthCheckResult['id'], label: string, weight: number, summary: string, preferredTab: 'map' | 'charts'): TrackHealthCheckResult {
  return { id, label, status: 'na', weight, pointsAwarded: 0, summary, flags: [], preferredTab }
}

export const schemaParseCheck: TrackHealthCheckDefinition = {
  id: 'schema-parse',
  label: 'Schema / Parse',
  weight: 0,
  blocking: true,
  isApplicable: () => true,
  run: (points, dataset, config) => {
    if (points.length === 0) {
      return { id: 'schema-parse', label: 'Schema / Parse', status: 'fail', weight: 0, pointsAwarded: 0, summary: 'Dataset contains no points', flags: [], preferredTab: 'map', details: ['Empty dataset'] }
    }

    const invalid = withIndex(points).filter(({ point }) => !isValidLat(point.lat) || !isValidLon(point.lon))
    const validCount = points.length - invalid.length
    const validFraction = validCount / points.length
    const flags: TrackHealthFlag[] = invalid.slice(0, MAX_LISTED_FLAGS).map(({ index }) => ({ pointIndex: index, label: `Invalid coordinate at #${index}` }))
    // Live counts, computed from the points as they are now. The import warnings below are
    // frozen at import time and keep describing the original file after a repair has fixed it,
    // which made a successful Drop look like it had done nothing.
    const untimed = points.reduce((count, point) => count + (point.time === undefined ? 1 : 0), 0)
    const remedies: TrackHealthRemedy[] = []
    if (invalid.length > 0) remedies.push({ operationId: 'drop-invalid', label: `Drop ${invalid.length.toLocaleString()} invalid coordinate(s)`, reason: 'Latitude or longitude is out of range or missing; nothing downstream can use these points.' })
    if (untimed > 0) remedies.push({ operationId: 'drop-untimed', label: `Drop ${untimed.toLocaleString()} untimed point(s)`, reason: 'Points with no timestamp block Fill gaps, outlier reconstruction and resampling. Drop invalid coordinates does not remove them.' })
    const liveDetails = [
      invalid.length === 0 ? '✓ Every point has valid coordinates (live count)' : `✗ ${invalid.length.toLocaleString()} point(s) have invalid coordinates (live count)`,
      untimed === 0 ? '✓ Every point has a timestamp (live count)' : `✗ ${untimed.toLocaleString()} point(s) have no timestamp (live count)`,
    ]
    const importNotes = dataset.warnings.length > 0
      ? ['Import notes — describe the original file and may already be resolved by later repairs:', ...dataset.warnings.map((warning) => `  • ${warning}`)]
      : []

    if (validFraction < config.schemaParse.minValidCoordinateFraction) {
      return {
        id: 'schema-parse',
        label: 'Schema / Parse',
        status: 'fail',
        weight: 0,
        pointsAwarded: 0,
        summary: `Only ${(validFraction * 100).toFixed(1)}% of points have valid coordinates`,
        flags,
        preferredTab: 'map',
        details: [...liveDetails, ...importNotes],
        measurements: { validCount, invalidCount: invalid.length, validFraction, untimedCount: untimed },
        remedies,
      }
    }

    const details = [`✓ ${validCount.toLocaleString()}/${points.length.toLocaleString()} points have valid coordinates`, ...liveDetails.slice(1), ...importNotes]

    return {
      id: 'schema-parse',
      label: 'Schema / Parse',
      status: 'pass',
      weight: 0,
      pointsAwarded: 0,
      summary: 'Dataset structure is sound',
      flags,
      preferredTab: 'map',
      details,
      measurements: { validCount, invalidCount: invalid.length, validFraction, untimedCount: untimed },
      remedies,
    }
  },
}

export const altitudeProfileCheck: TrackHealthCheckDefinition = {
  id: 'altitude-profile',
  label: 'Altitude Profile',
  weight: 30,
  isEnabled: (config) => config.altitudeProfile.enabled,
  disabledSummary: 'Not graded for this platform: it has no takeoff, climb and landing profile to check',
  isApplicable: (points, _dataset, config) => {
    if (points.length === 0) return false
    const withElevation = points.filter((point) => point.ele !== undefined).length
    return withElevation / points.length >= config.altitudeProfile.minElevationCoverage
  },
  run: (points, _dataset, config) => {
    const settings = config.altitudeProfile
    const elevated = withIndex(points).filter(({ point }) => point.ele !== undefined)
    if (elevated.length === 0) {
      return notApplicable('altitude-profile', 'Altitude Profile', altitudeProfileCheck.weight, 'No altitude data available', 'charts')
    }

    const elevations = elevated.map(({ point }) => point.ele as number)
    const startEle = median(elevations.slice(0, settings.groundSampleCount)) ?? 0
    const endEle = median(elevations.slice(-settings.groundSampleCount)) ?? 0
    const maxEle = elevations.reduce((max, elevation) => Math.max(max, elevation), -Infinity)

    // Longest contiguous run at or above the floor, tracked in `elevated` positions.
    let bestStart = -1
    let bestEnd = -1
    let bestLength = 0
    let runStart = -1
    for (let position = 0; position <= elevated.length; position++) {
      const above = position < elevated.length && (elevations[position] ?? -Infinity) >= settings.floorMeters
      if (above) {
        if (runStart < 0) runStart = position
        continue
      }
      if (runStart >= 0) {
        const length = position - runStart
        if (length > bestLength) { bestLength = length; bestStart = runStart; bestEnd = position - 1 }
        runStart = -1
      }
    }

    const firstTime = elevated[0]?.point.time
    const lastTime = elevated[elevated.length - 1]?.point.time
    const timed = firstTime !== undefined && lastTime !== undefined
    const totalDuration = timed ? lastTime - firstTime : elevated.length
    let sustainedDuration = 0
    if (bestStart >= 0) {
      const runStartTime = elevated[bestStart]?.point.time
      const runEndTime = elevated[bestEnd]?.point.time
      sustainedDuration = timed && runStartTime !== undefined && runEndTime !== undefined ? runEndTime - runStartTime : bestLength
    }

    const flags: TrackHealthFlag[] = []
    const details: string[] = []

    const climbEstablished = bestStart > 0 && bestStart < elevated.length * settings.maxClimbStartFraction
    if (climbEstablished) {
      details.push('✓ Climb through the floor established')
    } else if (bestStart < 0) {
      details.push(`✗ Track never climbs above ${settings.floorMeters.toFixed(0)} m`)
    } else {
      details.push('✗ Climb not established early enough in the track')
      flags.push({ pointIndex: elevated[bestStart]?.index ?? 0, label: 'Climb established here' })
    }

    const descentComplete = bestEnd >= 0 && bestEnd < elevated.length - 1
    if (descentComplete) {
      details.push('✓ Descent back below the floor before the track ends')
    } else {
      details.push('✗ Track ends before descending back below the floor')
      if (bestEnd >= 0) flags.push({ pointIndex: elevated[bestEnd]?.index ?? 0, label: 'Last sample above floor' })
    }

    const tolerance = Math.max(settings.startEndToleranceMeters, settings.startEndToleranceFraction * Math.max(0, maxEle - settings.floorMeters))
    const startEndOk = Math.abs(endEle - startEle) <= tolerance
    details.push(startEndOk
      ? '✓ Start and end altitude within tolerance'
      : `✗ Start/end altitude differs by ${Math.abs(endEle - startEle).toFixed(0)} m (tolerance ${tolerance.toFixed(0)} m)`)

    const sustainedOk = bestStart >= 0 && sustainedDuration >= totalDuration * settings.minSustainedFraction
    details.push(sustainedOk
      ? '✓ Sustained above the floor for a meaningful portion of the track'
      : '✗ Time spent above the floor is too short to be a full flight')

    const pass = climbEstablished && descentComplete && startEndOk && sustainedOk
    return {
      id: 'altitude-profile',
      label: 'Altitude Profile',
      status: pass ? 'pass' : 'fail',
      weight: altitudeProfileCheck.weight,
      pointsAwarded: pass ? altitudeProfileCheck.weight : 0,
      summary: pass ? 'Track covers takeoff, flight, and landing' : 'Track does not match the expected flight profile',
      details,
      flags,
      preferredTab: 'charts',
      measurements: { startEle, endEle, maxEle, tolerance, sustainedDurationMs: sustainedDuration, totalDurationMs: totalDuration },
    }
  },
}

export const speedEnvelopeCheck: TrackHealthCheckDefinition = {
  id: 'speed-envelope',
  label: 'Speed Envelope',
  weight: 10,
  isEnabled: (config) => config.speedEnvelope.enabled,
  disabledSummary: 'Not graded for this platform: it has no speed envelope',
  isApplicable: (_points, _dataset, _config, shared) => shared.movementWindow !== null,
  run: (points, _dataset, config, shared) => {
    const window = shared.movementWindow
    if (!window) return notApplicable('speed-envelope', 'Speed Envelope', speedEnvelopeCheck.weight, 'Track has no timestamps, so speed cannot be derived', 'charts')

    const { minSpeedMps, maxSpeedMps, maxViolationFraction, leadInIgnoreFraction } = config.speedEnvelope
    const speeds = derivePointSpeeds(points)
    const violations: TrackHealthFlag[] = []
    let sampled = 0

    // An aircraft is routinely parked for the head of a recording, sitting under the
    // 10 kt floor without anything being wrong. The movement window already trims most
    // of that, but a taxi that dips below the floor can leave the window open across it,
    // so this check skips the leading share of the file outright. It is a scoring window
    // only — no sample is dropped from the dataset, and every other check still sees them.
    const leadInEnd = Math.floor(points.length * leadInIgnoreFraction)
    const startIndex = Math.max(window.startIndex, leadInEnd)

    for (let index = startIndex; index <= window.endIndex && index < points.length; index++) {
      const speed = speeds[index]
      if (speed === undefined) continue
      sampled++
      if (speed < minSpeedMps || speed > maxSpeedMps) {
        violations.push({ pointIndex: index, label: `${speed.toFixed(1)} m/s at #${index}` })
      }
    }

    if (sampled === 0) {
      const reason = startIndex > window.startIndex
        ? `No speed samples after the first ${(leadInIgnoreFraction * 100).toFixed(0)}% of the file, which this check ignores`
        : 'No speed samples inside the movement window'
      return notApplicable('speed-envelope', 'Speed Envelope', speedEnvelopeCheck.weight, reason, 'charts')
    }

    const violationFraction = violations.length / sampled
    const pass = violationFraction <= maxViolationFraction
    const envelope = `${formatSpeed(minSpeedMps)} – ${formatSpeed(maxSpeedMps)}`
    const flags = violations.slice(0, MAX_LISTED_FLAGS)
    if (violations.length > MAX_LISTED_FLAGS) {
      flags.push({ range: { start: violations[0]?.pointIndex ?? 0, end: violations[violations.length - 1]?.pointIndex ?? 0 }, label: `All ${violations.length} violations` })
    }

    return {
      id: 'speed-envelope',
      label: 'Speed Envelope',
      status: pass ? 'pass' : 'fail',
      weight: speedEnvelopeCheck.weight,
      pointsAwarded: pass ? speedEnvelopeCheck.weight : 0,
      summary: pass
        ? `Speed stays within ${envelope} while under way`
        : `${violations.length} of ${sampled} in-window samples (${(violationFraction * 100).toFixed(1)}%) fall outside ${envelope}`,
      details: startIndex > window.startIndex
        ? [`Ignores the first ${(leadInIgnoreFraction * 100).toFixed(0)}% of the file (#0–#${leadInEnd - 1}), where an aircraft is commonly parked`]
        : undefined,
      flags,
      preferredTab: 'charts',
      measurements: { sampled, violations: violations.length, violationFraction, leadInEndIndex: leadInEnd, scoredFromIndex: startIndex },
    }
  },
}

export const timeOrderSpanCheck: TrackHealthCheckDefinition = {
  id: 'time-order-span',
  label: 'Time Order & Span',
  weight: 20,
  isApplicable: (points) => points.filter((point) => point.time !== undefined).length >= 2,
  run: (points, _dataset, config) => {
    const timed = withIndex(points).filter(({ point }) => point.time !== undefined)
    if (timed.length < 2) return notApplicable('time-order-span', 'Time Order & Span', timeOrderSpanCheck.weight, 'Fewer than two timestamped points', 'charts')

    const outOfOrder: TrackHealthFlag[] = []
    let duplicates = 0
    for (let position = 1; position < timed.length; position++) {
      const current = timed[position]
      const previous = timed[position - 1]
      if (!current || !previous) continue
      if ((current.point.time as number) < (previous.point.time as number)) {
        outOfOrder.push({ pointIndex: current.index, label: `Out-of-order timestamp at #${current.index}` })
      } else if (current.point.time === previous.point.time) {
        duplicates++
      }
    }
    const untimed = points.length - timed.length

    const details: string[] = []
    details.push(outOfOrder.length === 0 ? '✓ Timestamps are non-decreasing' : `✗ ${outOfOrder.length} out-of-order timestamp(s)`)
    // Duplicates and untimed points do not fail this check, but Fill gaps, outlier
    // reconstruction and fixed-rate resampling all refuse them — so a passing score
    // must still say a repair will be blocked, and name the fix.
    if (duplicates > 0) details.push(`⚠ ${duplicates.toLocaleString()} duplicate timestamp(s) — Fill gaps, outlier reconstruction and resampling need strictly increasing times`)
    if (untimed > 0) details.push(`⚠ ${untimed.toLocaleString()} point(s) have no timestamp`)
    const remedies: TrackHealthRemedy[] = []
    if (untimed > 0) remedies.push({ operationId: 'drop-untimed', label: `Drop ${untimed.toLocaleString()} untimed point(s)`, reason: 'Untimed points cannot be placed in time; every time-based repair refuses them.' })
    if (outOfOrder.length > 0) remedies.push({ operationId: 'sort-by-time', label: 'Sort by time', reason: 'Puts points in chronological order before any time-based repair.' })
    if (outOfOrder.length > 0 || duplicates > 0) remedies.push({ operationId: 'dejitter-timestamps', label: 'De-jitter timestamps', presets: { duplicatePolicy: 'nudge' }, reason: 'Makes timestamps strictly increasing without discarding samples (nudge).' })

    const spanMs = (timed[timed.length - 1]?.point.time as number) - (timed[0]?.point.time as number)
    const { minSpanMs, maxSpanMs } = config.timeOrderSpan
    const spanOk = spanMs >= minSpanMs && spanMs <= maxSpanMs
    if (spanMs < minSpanMs) details.push(`✗ Track spans ${formatDuration(spanMs)}, under the ${formatDuration(minSpanMs)} minimum`)
    else if (spanMs > maxSpanMs) details.push(`✗ Track spans ${formatDuration(spanMs)}, over the ${formatDuration(maxSpanMs)} maximum`)
    else details.push(`✓ Track spans ${formatDuration(spanMs)}, within ${formatDuration(minSpanMs)} – ${formatDuration(maxSpanMs)}`)

    const pass = outOfOrder.length === 0 && spanOk
    return {
      id: 'time-order-span',
      label: 'Time Order & Span',
      status: pass ? 'pass' : 'fail',
      weight: timeOrderSpanCheck.weight,
      pointsAwarded: pass ? timeOrderSpanCheck.weight : 0,
      summary: pass ? 'Timestamps are ordered and the span is plausible' : 'Timestamp ordering or span is out of bounds',
      details,
      flags: outOfOrder.slice(0, MAX_LISTED_FLAGS),
      preferredTab: 'charts',
      measurements: { spanMs, outOfOrder: outOfOrder.length, duplicates, untimed },
      remedies,
    }
  },
}

export const outlierCheck: TrackHealthCheckDefinition = {
  id: 'outlier',
  label: 'Outliers',
  weight: 20,
  isApplicable: (points, _dataset, config) => points.length >= config.outlier.windowSize * 2 + 1,
  run: (points, _dataset, config) => {
    const settings = config.outlier
    const result = detectOutliers(points, {
      windowSize: settings.windowSize,
      scoreThreshold: settings.scoreThreshold,
      minPositionScaleMeters: widenedPositionFloor(points, settings, config.speedEnvelope.enabled ? config.speedEnvelope.maxSpeedMps : Number.POSITIVE_INFINITY),
      minElevationScaleMeters: settings.minElevationScaleMeters,
      minSpeedScaleMps: settings.minSpeedScaleMps,
    })

    const evaluated = result.scoreByIndex.size
    if (evaluated === 0) return notApplicable('outlier', 'Outliers', outlierCheck.weight, 'Track is too short to establish a local trend', 'map')

    const flaggedFraction = result.flaggedIndices.length / evaluated
    const pass = flaggedFraction <= settings.maxFlaggedFraction

    const flags: TrackHealthFlag[] = result.flaggedIndices.slice(0, MAX_LISTED_FLAGS).map((index) => ({
      pointIndex: index,
      label: `${result.channelByIndex.get(index) ?? 'position'} outlier at #${index} (${(result.scoreByIndex.get(index) ?? 0).toFixed(1)}σ)`,
    }))
    if (result.flaggedIndices.length > MAX_LISTED_FLAGS) {
      flags.push({
        range: { start: result.flaggedIndices[0] ?? 0, end: result.flaggedIndices[result.flaggedIndices.length - 1] ?? 0 },
        label: `All ${result.flaggedIndices.length} outliers`,
      })
    }

    return {
      id: 'outlier',
      label: 'Outliers',
      status: pass ? 'pass' : 'fail',
      weight: outlierCheck.weight,
      pointsAwarded: pass ? outlierCheck.weight : 0,
      summary: pass
        ? `No significant outliers (${result.flaggedIndices.length} of ${evaluated} points, ${(flaggedFraction * 100).toFixed(1)}%)`
        : `${result.flaggedIndices.length} of ${evaluated} points (${(flaggedFraction * 100).toFixed(1)}%) break the local trend`,
      flags,
      preferredTab: 'map',
      details: result.passes > 1 ? [`Converged in ${result.passes} detection passes${result.capped ? ' (pass cap reached — some flags may be collateral)' : ''}`] : undefined,
      measurements: { evaluated, flagged: result.flaggedIndices.length, flaggedFraction, passes: result.passes },
      remedies: result.flaggedIndices.length > 0
        ? [{ operationId: 'drop-outliers', label: 'Repair flagged points', presets: { windowSize: settings.windowSize, scoreThreshold: settings.scoreThreshold, reconstruct: true }, reason: 'Refits only the channels that tripped, from surviving neighbours, at the scan\'s own thresholds.' }]
        : undefined,
    }
  },
}

export const stagnantCheck: TrackHealthCheckDefinition = {
  id: 'stagnant',
  label: 'Stagnant',
  weight: 20,
  isEnabled: (config) => config.stagnant.enabled,
  disabledSummary: 'Not graded for this platform: holding position is normal for it',
  isApplicable: (_points, _dataset, _config, shared) => shared.movementWindow !== null,
  run: (points, _dataset, config, shared) => {
    const window = shared.movementWindow
    if (!window) return notApplicable('stagnant', 'Stagnant', stagnantCheck.weight, 'Track has no timestamps, so dwell time cannot be measured', 'map')

    const { radiusMeters, maxDurationMs } = config.stagnant
    const flags: TrackHealthFlag[] = []
    const limit = Math.min(window.endIndex, points.length - 1)

    let anchorIndex = window.startIndex
    while (anchorIndex <= limit) {
      const anchor = points[anchorIndex]
      if (!anchor || anchor.time === undefined) { anchorIndex++; continue }

      // Extend while the track stays inside the radius of this anchor.
      let cursor = anchorIndex + 1
      while (cursor <= limit) {
        const point = points[cursor]
        if (!point || haversineMeters(anchor.lat, anchor.lon, point.lat, point.lon) > radiusMeters) break
        cursor++
      }

      const lastIndex = cursor - 1
      const last = points[lastIndex]
      if (lastIndex > anchorIndex && last && last.time !== undefined) {
        const duration = last.time - anchor.time
        if (duration > maxDurationMs) {
          flags.push({ range: { start: anchorIndex, end: lastIndex }, label: `Stationary ${(duration / 60_000).toFixed(1)} min from #${anchorIndex}` })
        }
      }

      anchorIndex = Math.max(anchorIndex + 1, lastIndex + 1)
    }

    const pass = flags.length === 0
    return {
      id: 'stagnant',
      label: 'Stagnant',
      status: pass ? 'pass' : 'fail',
      weight: stagnantCheck.weight,
      pointsAwarded: pass ? stagnantCheck.weight : 0,
      summary: pass
        ? 'No prolonged stationary segments while under way'
        : `${flags.length} segment(s) stayed within ${radiusMeters.toFixed(0)} m for over ${formatDuration(maxDurationMs)}`,
      flags: flags.slice(0, MAX_LISTED_FLAGS),
      preferredTab: 'map',
      measurements: { segments: flags.length },
    }
  },
}

/**
 * Dropouts graded against the platform's allowed gap.
 *
 * A gap is an interval longer than both the platform allowance and
 * `cadenceMultiple` × the track's own median interval — so a recorder that
 * samples every 10 s is not "gapped" at every sample. The check fails when the
 * share of the timed span lost inside gaps exceeds `maxLostFraction`, and its
 * remedy pre-fills Fill gaps with *this same threshold*: the scan and the
 * repair agree on what a gap is, which is what stops a fill → re-scan →
 * different-gap loop. Off unless a platform config switches it on.
 */
export const gapsCheck: TrackHealthCheckDefinition = {
  id: 'gaps',
  label: 'Gaps / Continuity',
  weight: 10,
  omitWhenDisabled: true,
  isEnabled: (config) => config.gaps.enabled,
  disabledSummary: 'Not graded for this platform',
  isApplicable: (points) => points.filter((point) => point.time !== undefined).length >= 3,
  run: (points, _dataset, config) => {
    const { maxGapMs, cadenceMultiple, maxLostFraction } = config.gaps
    const cadence = medianSampleIntervalMs(points)
    if (cadence === null) return notApplicable('gaps', 'Gaps / Continuity', gapsCheck.weight, 'No increasing timestamps to measure gaps between', 'charts')
    const thresholdMs = Math.max(maxGapMs, cadence * cadenceMultiple)

    const gaps: { start: number; end: number; ms: number }[] = []
    let previousIndex: number | undefined
    let first: number | undefined
    let last: number | undefined
    for (let index = 0; index < points.length; index++) {
      const time = points[index]!.time
      if (time === undefined) continue
      first ??= time
      last = time
      if (previousIndex !== undefined) {
        const dt = time - points[previousIndex]!.time!
        if (dt > thresholdMs) gaps.push({ start: previousIndex, end: index, ms: dt })
      }
      previousIndex = index
    }
    const spanMs = first !== undefined && last !== undefined ? last - first : 0
    const lostMs = gaps.reduce((sum, gap) => sum + gap.ms, 0)
    const lostFraction = spanMs > 0 ? lostMs / spanMs : 0
    const pass = lostFraction <= maxLostFraction
    const longest = [...gaps].sort((a, b) => b.ms - a.ms)
    const flags: TrackHealthFlag[] = longest.slice(0, MAX_LISTED_FLAGS).map((gap) => ({ range: { start: gap.start, end: gap.end }, label: `${formatDuration(gap.ms)} gap after #${gap.start}` }))

    return {
      id: 'gaps',
      label: 'Gaps / Continuity',
      status: pass ? 'pass' : 'fail',
      weight: gapsCheck.weight,
      pointsAwarded: pass ? gapsCheck.weight : 0,
      summary: gaps.length === 0
        ? `No dropouts longer than ${formatDuration(thresholdMs)}`
        : `${gaps.length} dropout(s) over ${formatDuration(thresholdMs)}, ${(lostFraction * 100).toFixed(1)}% of the span (limit ${(maxLostFraction * 100).toFixed(0)}%)`,
      details: [
        `Median sample interval (Δt) ${formatDuration(cadence)}; a gap is longer than ${formatDuration(thresholdMs)} — the larger of this platform's allowance (${formatDuration(maxGapMs)}) and ${cadenceMultiple}× Δt`,
      ],
      flags,
      preferredTab: 'charts',
      measurements: { gaps: gaps.length, lostMs, lostFraction, thresholdMs, cadenceMs: cadence },
      remedies: gaps.length > 0
        ? [{
            operationId: 'fill-gaps',
            label: `Fill ${gaps.length} gap(s)`,
            presets: { gapThresholdMs: thresholdMs, sampleIntervalMs: cadence },
            reason: 'Bridges these exact gaps at the native cadence; filled points are flagged interpolated and never re-flagged as outliers.',
          }]
        : undefined,
    }
  },
}

/**
 * Informational only (weight 0: never scored, never blocks). GPX/NMEA
 * imports commonly carry `hdop`/`sat` as `ext` channels, but until this
 * check nothing ever read them — a track with long stretches of poor fix
 * quality reported the same confidence as one with an excellent fix
 * throughout, even though the data to tell them apart was already in the
 * point stream. There is no universally agreed pass/fail HDOP threshold the
 * way there is for e.g. a speed envelope, so this stays advisory rather than
 * score-affecting.
 */
export const gpsFixQualityCheck: TrackHealthCheckDefinition = {
  id: 'gps-fix-quality',
  label: 'GPS Fix Quality',
  weight: 0,
  isApplicable: (points) => points.some((point) => typeof point.ext?.hdop === 'number' || typeof point.ext?.sat === 'number'),
  run: (points, _dataset, config) => {
    const { hdopThreshold, minSatellites, maxPoorFraction } = config.gpsFixQuality
    const flags: TrackHealthFlag[] = []
    let evaluated = 0
    let poor = 0

    for (let index = 0; index < points.length; index++) {
      const point = points[index]
      const hdop = typeof point?.ext?.hdop === 'number' ? point.ext.hdop : undefined
      const sat = typeof point?.ext?.sat === 'number' ? point.ext.sat : undefined
      if (hdop === undefined && sat === undefined) continue
      evaluated++

      const badHdop = hdop !== undefined && hdop > hdopThreshold
      const badSat = sat !== undefined && sat < minSatellites
      if (!badHdop && !badSat) continue
      poor++
      const reason = badHdop && badSat ? `HDOP ${hdop.toFixed(1)}, ${sat} sat` : badHdop ? `HDOP ${hdop.toFixed(1)}` : `${sat} sat`
      flags.push({ pointIndex: index, label: `Degraded fix at #${index} (${reason})` })
    }

    if (evaluated === 0) return notApplicable('gps-fix-quality', 'GPS Fix Quality', gpsFixQualityCheck.weight, 'No hdop/sat data in this track', 'map')

    const poorFraction = poor / evaluated
    const pass = poorFraction <= maxPoorFraction
    return {
      id: 'gps-fix-quality',
      label: 'GPS Fix Quality',
      status: pass ? 'pass' : 'fail',
      weight: gpsFixQualityCheck.weight,
      pointsAwarded: pass ? gpsFixQualityCheck.weight : 0,
      summary: pass
        ? `Fix quality within normal range (${poor} of ${evaluated} point(s) degraded, ${(poorFraction * 100).toFixed(1)}%)`
        : `${poor} of ${evaluated} point(s) (${(poorFraction * 100).toFixed(1)}%) had a degraded fix (HDOP > ${hdopThreshold} or fewer than ${minSatellites} satellites)`,
      flags: flags.slice(0, MAX_LISTED_FLAGS),
      preferredTab: 'map',
      measurements: { evaluated, poor, poorFraction },
    }
  },
}

/** The schema gate runs first; computeTrackHealth relies on it being the blocking entry. */
export const TRACK_HEALTH_CHECKS: TrackHealthCheckDefinition[] = [
  schemaParseCheck,
  altitudeProfileCheck,
  speedEnvelopeCheck,
  timeOrderSpanCheck,
  outlierCheck,
  stagnantCheck,
  gapsCheck,
  gpsFixQualityCheck,
]
