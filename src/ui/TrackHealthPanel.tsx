import { useMemo, useState } from 'react'
import type { Dataset } from '../core/model'
import { detectPlatform, isPlatformId, PLATFORM_IDS, PLATFORMS, type PlatformId } from '../core/platform/platforms'
import { MOTION_PROFILES } from '../core/operations/motionProfiles'
import type { TrackHealthCheckId, TrackHealthCheckResult, TrackHealthFlag, TrackHealthRemedy } from '../core/quality/trackHealthTypes'
import { HelpTip, WandIcon } from './PresetField'
import { usePointSelection } from '../state/pointSelection'
import { useTrackHealthScan } from './useTrackHealthScan'
import { ProgressBar, Spinner } from './Spinner'
import { Skeleton } from './Skeleton'

export interface TrackHealthDrillDownTarget {
  preferredTab: 'map' | 'charts'
}

interface Props {
  dataset: Dataset
  onDrillDown: (target: TrackHealthDrillDownTarget) => void
  /** Runs the drop-outliers operation with the config this scan graded against. */
  onDropOutliers: () => void
  /** Records the user's platform choice for this dataset (re-scans with its thresholds). */
  onPlatformChange: (platform: PlatformId) => void
  /** Replaces the set of failed checks excluded from the score. */
  onOverridesChange: (ids: TrackHealthCheckId[]) => void
  /** Opens the Transform tab at the remedy's operation with its presets applied. */
  onFix: (remedy: TrackHealthRemedy) => void
}

const STATUS_LABEL: Record<TrackHealthCheckResult['status'], string> = { pass: 'Pass', fail: 'Fail', na: 'N/A' }

function scoreColor(score: number): string {
  if (score >= 90) return '#10b981'
  if (score >= 75) return '#3b82f6'
  if (score >= 60) return '#f59e0b'
  return '#ef4444'
}

function scoreLabel(score: number): string {
  if (score >= 90) return 'Excellent'
  if (score >= 75) return 'Good'
  if (score >= 60) return 'Fair'
  return 'Poor'
}

export function TrackHealthPanel({ dataset, onDrillDown, onDropOutliers, onPlatformChange, onOverridesChange, onFix }: Props) {
  const scan = useTrackHealthScan(dataset)
  const guess = useMemo(() => detectPlatform(dataset.points), [dataset.points])
  const platform: PlatformId | null = isPlatformId(dataset.platform) ? dataset.platform : null
  const platformIsAuto = platform !== null && dataset.platformSource !== 'user'
  const overrides = (dataset.healthOverrides ?? []) as TrackHealthCheckId[]
  const [confirmingOverride, setConfirmingOverride] = useState<TrackHealthCheckId | null>(null)
  const [overrideAcknowledged, setOverrideAcknowledged] = useState(false)
  const profileLabel = MOTION_PROFILES[PLATFORMS[platform ?? 'fast-air'].motionProfile].label
  const { selectPoint, selectRange } = usePointSelection(dataset.points)
  const scanning = scan.status === 'scanning'

  // Selecting updates the shared store that MapView/TimeSeriesChart/DataTable all read, so the
  // target highlights immediately; onDrillDown then switches tab and asks that view to recentre.
  const drillDown = (flag: TrackHealthFlag, preferredTab: 'map' | 'charts') => {
    if (flag.range) selectRange(flag.range)
    else if (flag.pointIndex !== undefined) selectPoint(flag.pointIndex)
    else return
    onDrillDown({ preferredTab })
  }

  return (
    <div className="track-health-panel">
      <div className="health-header">
        <h3>Track Health</h3>
        <label className={`num-field platform-field${platformIsAuto ? ' is-auto' : ''}`}>
          <span className="preset-label">
            Platform
            <HelpTip label="platform" text="What produced this track. It sets the Track Health thresholds — speed envelope, allowed dropout length, whether a takeoff/climb/landing profile is graded, how long holding position is normal — and the suggested transform presets. A boat is not failed for never climbing; a helicopter is allowed longer dropouts than a fighter." />
            {platformIsAuto && <WandIcon title={`Auto-detected (${Math.round(guess.confidence * 100)}% confident): ${guess.reasons.join('; ')}`} />}
          </span>
          <select value={platform ?? ''} onChange={(event) => { if (isPlatformId(event.target.value)) onPlatformChange(event.target.value) }}>
            {platform === null && <option value="">Not set — aircraft defaults (suggested: {PLATFORMS[guess.platform].label})</option>}
            {PLATFORM_IDS.map((id) => <option key={id} value={id}>{PLATFORMS[id].label}{id === guess.platform ? ' (detected)' : ''}</option>)}
          </select>
        </label>
        <div className="health-header-right">
          {scan.status === 'ready' && scan.report?.status === 'scored' && scan.report.score !== null && (
            <div className="health-score-badge" style={{ borderColor: scoreColor(scan.report.score) }}>
              <div className="health-number" style={{ color: scoreColor(scan.report.score) }}>{scan.report.score}</div>
              <div className="health-label">{scoreLabel(scan.report.score)}</div>
            </div>
          )}
          <button type="button" className="health-rescan" onClick={scan.rescan} disabled={scanning}>
            {scanning ? 'Scanning…' : 'Re-scan'}
          </button>
        </div>
      </div>

      {scanning && (
        <div className="health-status health-status-scanning">
          <Spinner size={14} label={scan.progress?.message ?? 'Starting scan'} />
          <ProgressBar
            value={scan.progress?.total ? (scan.progress.completed / scan.progress.total) * 100 : undefined}
            indeterminate={!scan.progress?.total}
          />
        </div>
      )}

      {scanning && !scan.report && (
        <div className="health-checks health-checks-skeleton" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="health-check" key={index}>
              <div className="check-header">
                <Skeleton width={54} height={18} radius={4} />
                <Skeleton width="45%" height={13} />
                <Skeleton width={38} height={13} />
              </div>
              <Skeleton width="80%" height={11} />
            </div>
          ))}
        </div>
      )}

      {scan.status === 'error' && (
        <div className="health-status health-status-error">
          <span>Scan failed: {scan.error}</span>
          <button type="button" onClick={scan.rescan}>Retry</button>
        </div>
      )}

      {scan.report?.status === 'blocked' && (
        <div className="health-status health-status-blocked">
          <strong>Unreliable — cannot score</strong>
          <span>{scan.report.blockingReason}</span>
        </div>
      )}

      {scan.report?.status === 'scored' && scan.report.score === null && (
        <div className="health-status health-status-blocked">
          {(scan.report.overriddenIds?.length ?? 0) > 0
            ? <><strong>No scored checks remain</strong><span>Every check that could run was overridden or is not applicable. Restore an override to see a score.</span></>
            : <><strong>Not enough data to score</strong><span>No weighted check could run against this track.</span></>}
        </div>
      )}
      {scan.report && (scan.report.overriddenIds?.length ?? 0) > 0 && scan.report.score !== null && (
        <p className="muted small">{scan.report.overriddenIds!.length} failed check(s) overridden and excluded from the score; the other checks keep their weights.</p>
      )}

      {scan.report && (
        <div className={`health-checks${scanning ? ' is-stale' : ''}`}>
          {scan.report.checks.map((check) => (
            <div key={check.id} className={`health-check health-check-${check.overridden ? 'overridden' : check.status}`}>
              <div className="check-header">
                <span className={`check-badge badge-${check.overridden ? 'overridden' : check.status}`}>{check.overridden ? 'Overridden' : STATUS_LABEL[check.status]}</span>
                <span className="check-label">{check.label}</span>
                <span className="check-points">
                  {check.status === 'na' || check.overridden ? '—' : check.weight > 0 ? `${check.pointsAwarded}/${check.weight}` : 'gate'}
                </span>
              </div>
              <div className="check-summary">{check.summary}</div>

              {check.details && check.details.length > 0 && (
                <ul className="check-details">
                  {check.details.map((detail, position) => <li key={position}>{detail}</li>)}
                </ul>
              )}

              {/* The scan could only ever point at bad samples. The outlier check
                  offers the repair too, running drop-outliers with the same
                  detector settings it graded against, so what is reported and
                  what is repaired cannot disagree. */}
              {check.id === 'outlier' && check.flags.length > 0 && (
                <div className="check-remediation">
                  <button type="button" onClick={onDropOutliers}>Repair flagged points</button>
                  <span className="muted small">
                    Refits only the channels that tripped, from surviving neighbours, at the {profileLabel} profile and this scan's thresholds. Shows a preview first; undoable.
                  </span>
                </div>
              )}

              {(check.remedies ?? []).filter((remedy) => remedy.operationId !== 'drop-outliers').map((remedy) => (
                <div className="check-remediation" key={remedy.operationId}>
                  <button type="button" onClick={() => onFix(remedy)} title="Opens the Transform tab at this operation with suggested values pre-filled">{remedy.label} — fix in Transform →</button>
                  <span className="muted small">{remedy.reason}</span>
                </div>
              ))}

              {check.status === 'fail' && !check.overridden && check.weight > 0 && (
                confirmingOverride === check.id ? (
                  <div className="check-override-confirm">
                    <label className="chk">
                      <input type="checkbox" checked={overrideAcknowledged} onChange={(event) => setOverrideAcknowledged(event.target.checked)} />
                      I have reviewed this failure and want it excluded from the score. The other checks keep their weights; the report records the override.
                    </label>
                    <button type="button" disabled={!overrideAcknowledged} onClick={() => { onOverridesChange([...overrides.filter((id) => id !== check.id), check.id]); setConfirmingOverride(null) }}>Confirm override</button>
                    <button type="button" onClick={() => setConfirmingOverride(null)}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="check-override" onClick={() => { setConfirmingOverride(check.id); setOverrideAcknowledged(false) }} title="Exclude this failed check from the score (asks for confirmation)">Override…</button>
                )
              )}
              {check.overridden && (
                <button type="button" className="check-override" onClick={() => onOverridesChange(overrides.filter((id) => id !== check.id))}>Restore to score</button>
              )}

              {check.flags.length > 0 && (
                <div className="check-flags">
                  {check.flags.map((flag, position) => (
                    <button
                      key={position}
                      type="button"
                      className="flag-chip"
                      onClick={() => drillDown(flag, check.preferredTab)}
                      title={`Show on ${check.preferredTab === 'map' ? 'map' : 'chart'}`}
                    >
                      {flag.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="health-meta">
        <span className="meta-item"><strong>{dataset.points.length.toLocaleString()}</strong> points</span>
        {dataset.warnings.length > 0 && (
          <span className="meta-item warn">
            <strong>{dataset.warnings.length}</strong> warning{dataset.warnings.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>
    </div>
  )
}
