import type { Dataset, SourceFormat, TrackPoint } from '../model'
import type { MovementWindow } from './movementWindow'
import type { TrackHealthConfig } from './trackHealthConfig'

export type TrackHealthCheckId = 'altitude-profile' | 'speed-envelope' | 'time-order-span' | 'schema-parse' | 'outlier' | 'stagnant' | 'gaps' | 'gps-fix-quality'

export const TRACK_HEALTH_CHECK_IDS: readonly TrackHealthCheckId[] = ['schema-parse', 'altitude-profile', 'speed-envelope', 'time-order-span', 'outlier', 'stagnant', 'gaps', 'gps-fix-quality']

/**
 * A one-click route from a failed check to the transform that repairs it.
 * `presets` are operation parameters the Transform tab pre-fills (and marks
 * with the auto-suggested wand); they are suggestions, never applied unseen.
 */
export interface TrackHealthRemedy {
  operationId: string
  label: string
  presets?: Record<string, unknown>
  /** Why this remedy, in one sentence the panel shows beside the button. */
  reason: string
}

export type TrackHealthCheckStatus = 'pass' | 'fail' | 'na'

/** A drill-down target: either a single source point or a contiguous span of them. Indices are always into `Dataset.points`. */
export interface TrackHealthFlag {
  pointIndex?: number
  range?: { start: number; end: number }
  label: string
}

export interface TrackHealthCheckResult {
  id: TrackHealthCheckId
  label: string
  status: TrackHealthCheckStatus
  weight: number
  /** `weight` when the check passes, 0 otherwise. N/A checks are dropped from the score denominator upstream. */
  pointsAwarded: number
  summary: string
  details?: string[]
  flags: TrackHealthFlag[]
  preferredTab: 'map' | 'charts'
  measurements?: Record<string, number>
  /** Transforms that repair what this check found, in the order to run them. */
  remedies?: TrackHealthRemedy[]
  /**
   * The user overrode this failed check. It stays visible with its findings
   * but is excluded from the score exactly like an N/A check.
   */
  overridden?: boolean
}

/** Work shared across checks so it is derived once per scan rather than per check. */
export interface TrackHealthSharedContext {
  movementWindow: MovementWindow | null
}

export interface TrackHealthCheckDefinition {
  id: TrackHealthCheckId
  label: string
  weight: number
  /** The schema/parse gate: unweighted, and a failure blocks scoring entirely. */
  blocking?: boolean
  /** Future per-format override point; undefined means the check applies to every source format. */
  appliesTo?: SourceFormat[]
  /**
   * False when the active platform config switches this check off (e.g. the
   * takeoff/landing profile for a boat). Reported as N/A with
   * `disabledSummary`, never as a failure.
   */
  isEnabled?(config: TrackHealthConfig): boolean
  disabledSummary?: string
  /** A disabled check is left out of the report entirely instead of listed as N/A (checks newer than the default config). */
  omitWhenDisabled?: boolean
  isApplicable(points: readonly TrackPoint[], dataset: Dataset, config: TrackHealthConfig, shared: TrackHealthSharedContext): boolean
  run(points: readonly TrackPoint[], dataset: Dataset, config: TrackHealthConfig, shared: TrackHealthSharedContext): TrackHealthCheckResult
}

export interface TrackHealthReport {
  datasetId: string
  computedAt: number
  /** 'scored': the numeric score is meaningful. 'blocked': the schema gate failed, so no score is produced. */
  status: 'scored' | 'blocked'
  score: number | null
  blockingReason?: string
  /** Ids of failed checks excluded from the score by user override. */
  overriddenIds?: TrackHealthCheckId[]
  checks: TrackHealthCheckResult[]
}
