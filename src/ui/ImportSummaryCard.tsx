import { useMemo, useState } from 'react'
import type { Dataset } from '../core/model'
import { epochMsToIso } from '../core/format'
import { detectPlatform, isPlatformId, PLATFORM_IDS, PLATFORMS, type PlatformId } from '../core/platform/platforms'
import { summarizeTrack } from '../core/quality/cadence'
import { WandIcon } from './PresetField'

interface Props {
  dataset: Dataset
  /** How many more imported tracks are waiting behind this one. */
  queued: number
  onConfirm: (platform: PlatformId) => void
  onDismiss: () => void
}

/**
 * The "what did I just load" card shown after each file import.
 *
 * Deliberately non-modal — no backdrop, no focus trap. The parent shows the
 * queued cards only on Overview, so other workbench tabs remain unobstructed. The platform is
 * pre-selected from detection and marked with the wand until the user picks
 * something else; Confirm records the choice as the user's, Later keeps the
 * auto-detected guess (still changeable from Track Health).
 */
export function ImportSummaryCard({ dataset, queued, onConfirm, onDismiss }: Props) {
  const summary = useMemo(() => summarizeTrack(dataset.points), [dataset.points])
  const guess = useMemo(() => detectPlatform(dataset.points), [dataset.points])
  const initial: PlatformId = isPlatformId(dataset.platform) ? dataset.platform : guess.platform
  const [choice, setChoice] = useState<PlatformId>(initial)
  const isAuto = choice === guess.platform

  return (
    <aside className="import-summary-card" role="dialog" aria-modal="false" aria-labelledby="import-summary-title">
      <header>
        <h3 id="import-summary-title">Imported {dataset.name}</h3>
        {queued > 0 && <span className="muted small">{queued} more waiting</span>}
      </header>
      <dl className="import-summary-grid">
        <dt>Start</dt><dd className="mono">{summary.startMs !== null ? epochMsToIso(summary.startMs) : 'no timestamps'}</dd>
        <dt>Stop</dt><dd className="mono">{summary.endMs !== null ? epochMsToIso(summary.endMs) : '—'}</dd>
        <dt>Elapsed</dt><dd className="mono">{summary.elapsedMs !== null ? formatElapsed(summary.elapsedMs) : '—'}</dd>
        <dt>Points</dt><dd className="mono">{summary.pointCount.toLocaleString()}</dd>
        <dt>Sample interval</dt><dd className="mono">{summary.medianIntervalMs !== null ? `${formatInterval(summary.medianIntervalMs)} (median Δt)` : '—'}</dd>
        {summary.untimedCount > 0 && <><dt>Untimed</dt><dd className="warn">{summary.untimedCount.toLocaleString()} point(s) — use Drop untimed points before time-based repairs</dd></>}
        {summary.invalidCount > 0 && <><dt>Invalid</dt><dd className="warn">{summary.invalidCount.toLocaleString()} point(s) with bad coordinates</dd></>}
      </dl>
      <label className={`num-field platform-field${isAuto ? ' is-auto' : ''}`}>
        <span className="preset-label">
          What is it?
          {isAuto && <WandIcon title={`Auto-detected (${Math.round(guess.confidence * 100)}% confident): ${guess.reasons.join('; ')}`} />}
        </span>
        <select value={choice} onChange={(event) => setChoice(event.target.value as PlatformId)}>
          {PLATFORM_IDS.map((id) => <option key={id} value={id}>{PLATFORMS[id].label}{id === guess.platform ? ' (detected)' : ''}</option>)}
        </select>
      </label>
      <p className="muted small">{PLATFORMS[choice].description}</p>
      {isAuto && guess.confidence < 0.5 && <p className="warn small">Low-confidence guess — please check.</p>}
      <p className="muted small">The platform sets Track Health thresholds (speed envelope, allowed dropouts, whether a takeoff/landing profile is graded) and the suggested transform presets.</p>
      <div className="import-summary-actions">
        <button type="button" className="primary" onClick={() => onConfirm(choice)}>Confirm</button>
        <button type="button" onClick={onDismiss}>Later</button>
      </div>
    </aside>
  )
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.round(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return `${hours > 0 ? `${hours} h ` : ''}${minutes} min ${seconds} s`
}

function formatInterval(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toPrecision(3)} s`
}
