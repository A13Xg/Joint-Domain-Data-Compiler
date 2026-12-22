import type { Dataset } from '../model'
import type { TrackHealthCheckDefinition, TrackHealthCheckId, TrackHealthCheckResult, TrackHealthReport, TrackHealthSharedContext } from './trackHealthTypes'
import { DEFAULT_TRACK_HEALTH_CONFIG, type TrackHealthConfig } from './trackHealthConfig'
import { detectMovementWindow } from './movementWindow'
import { TRACK_HEALTH_CHECKS } from './trackHealthChecks'

function skipped(check: TrackHealthCheckDefinition, summary: string): TrackHealthCheckResult {
  // N/A rows carry no flags, so `preferredTab` is inert here; 'map' is just the neutral default.
  return { id: check.id, label: check.label, status: 'na', weight: check.weight, pointsAwarded: 0, summary, flags: [], preferredTab: 'map' }
}

/**
 * Runs every applicable health check and folds the results into a 0-100 score.
 *
 * Checks that cannot run on this dataset (no elevation, no timestamps) report `na` and are
 * dropped from the denominator, so the remaining checks are re-weighted to still total 100 —
 * a track without altitude data is not penalised for an altitude check it could never pass.
 *
 * A failing blocking check (the schema gate) suppresses the numeric score entirely rather than
 * reporting a low one, since a structurally unsound dataset makes every other measure unreliable.
 * The remaining checks still run so the panel can show what else was observed.
 *
 * `overrides` names failed checks the user has chosen to set aside. An overridden check keeps
 * its findings on screen but leaves the score the same way an N/A check does: out of both
 * numerator and denominator, so every other check keeps its configured weight. Overriding a
 * check that passes (or is N/A) changes nothing, and the blocking schema gate cannot be
 * overridden — no score is better than one computed over coordinates that are not there.
 */
export function computeTrackHealth(
  dataset: Dataset,
  config: TrackHealthConfig = DEFAULT_TRACK_HEALTH_CONFIG,
  onProgress?: (completed: number, total: number, message: string) => void,
  overrides: readonly TrackHealthCheckId[] = [],
): TrackHealthReport {
  const { points } = dataset
  const checks = TRACK_HEALTH_CHECKS.filter((check) => !check.omitWhenDisabled || (check.isEnabled?.(config) ?? true))
  const shared: TrackHealthSharedContext = { movementWindow: detectMovementWindow(points, config.movementWindow) }

  const results: TrackHealthCheckResult[] = []
  let blockingReason: string | undefined

  for (let step = 0; step < checks.length; step++) {
    const check = checks[step]
    if (!check) continue
    onProgress?.(step, checks.length, `Checking ${check.label}`)

    const applicable = check.appliesTo === undefined || check.appliesTo.includes(dataset.sourceFormat)
    const enabled = check.isEnabled?.(config) ?? true
    const result = !enabled
      ? skipped(check, check.disabledSummary ?? 'Not graded for this platform')
      : applicable && check.isApplicable(points, dataset, config, shared)
        ? check.run(points, dataset, config, shared)
        : skipped(check, applicable ? 'Required data is not present on this track' : `Not applicable to ${dataset.sourceFormat} sources`)
    if (result.status === 'fail' && !check.blocking && overrides.includes(check.id)) result.overridden = true

    results.push(result)
    if (check.blocking && result.status === 'fail') blockingReason = result.summary
  }
  onProgress?.(checks.length, checks.length, 'Scan complete')

  const scored = results.filter((result) => result.status !== 'na' && !result.overridden && result.weight > 0)
  const overriddenIds = results.filter((result) => result.overridden).map((result) => result.id)
  const totalWeight = scored.reduce((sum, result) => sum + result.weight, 0)
  const earned = scored.reduce((sum, result) => sum + result.pointsAwarded, 0)

  if (blockingReason !== undefined) {
    return { datasetId: dataset.id, computedAt: Date.now(), status: 'blocked', score: null, blockingReason, checks: results, overriddenIds }
  }

  return {
    datasetId: dataset.id,
    computedAt: Date.now(),
    status: 'scored',
    // No applicable weighted check means there is nothing to score, which is not the same as scoring zero.
    score: totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : null,
    checks: results,
    overriddenIds,
  }
}
