import { useEffect, useMemo, useRef, useState } from 'react'
import type { AltitudeReference, Dataset, TimeReference, TrackPoint } from '../core/model'
import { ALTITUDE_REFERENCES, TIME_REFERENCES } from '../core/operations/references'
import type { DuplicateTimestampPolicy, UntimedPointPolicy } from '../core/transforms'
import type { ElevationFilterMode } from '../core/operations/filters'
import type { ReducePointsMode } from '../core/operations/reduce'
import type { OutlierChannel } from '../core/quality/outliers'
import { MOTION_PROFILES, MOTION_PROFILE_IDS, type MotionProfileId } from '../core/operations/motionProfiles'
import { useAppSettings } from '../state/settings'
import { detectPlatform, isPlatformId, PLATFORMS, type PlatformId } from '../core/platform/platforms'
import { describeTier, presetContext, tierById, transformPresets, type PresetKey } from '../core/platform/presets'
import { operationPrerequisites, repairPipeline, suggestFollowUps, type OperationFix } from '../core/operations/prerequisites'
import { HelpTip, PresetField, WandIcon } from './PresetField'
import type { TransformFocusRequest } from './transformFocus'

import { fixedRateResampleOperation, type InterpolationMode, type ResampleParams } from '../core/operations/resample'
import { computeOperationPreview, describeOperationPreview } from '../core/recipes/preview'
import { computeTrackDiff, hasVisualizableChange } from '../core/repair/diff'
import { RepairPreviewDialog, type RepairPreviewRequest } from './RepairPreviewDialog'
import type { OperationRecord, OperationScope, Recipe } from '../core/recipes/model'
import { buildRecipe, executeOperation, recordExternalExecution, replayRecipe } from '../core/recipes/executor'
import { getOperation } from '../core/recipes/registry'
import { parseTimeToEpochMs, epochMsToIso } from '../core/format'
import { usePointSelection } from '../state/pointSelection'
import { useConfirm } from './confirmContext'
import { ComputeClient, type ComputeRunHandle } from '../compute/client'
import { logger } from '../core/logger'
import { errorMessage, isAbortError } from '../core/errors'

export interface DeclaredReferences { altitudeReference: AltitudeReference; timeReference: TimeReference }

interface Props {
  dataset: Dataset
  /** `references` is set only when an operation changed the declared altitude/time reference. */
  onApply: (points: TrackPoint[], summary: string, preserveSelection: boolean, record?: OperationRecord, references?: DeclaredReferences) => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  operationHistory: OperationRecord[]
  replaySource?: Dataset
  namedRecipes: Recipe[]
  onSaveRecipe: (recipe: Recipe) => void
  onDeleteRecipe: (recipeId: string) => void
  onReplay: (dataset: Dataset, summary: string) => void
  onRestoreOriginal: () => void
  /** Surfaces an operation's outcome as a toast, since the log dock is collapsed by default. */
  onNotify: (message: string, tone: 'info' | 'success' | 'warn' | 'error', detail?: string) => void
  /**
   * Whether a repair is held at the graphical Accept/Revert gate. Owned by App
   * so it survives a tab switch — this panel unmounts whenever the user leaves
   * the tab, and a toggle that reset every time would be no use for the batch
   * work it exists for. Deliberately session state and not workspace state: a
   * saved project must not reopen with the safety gate quietly switched off.
   */
  previewRepairs: boolean
  onPreviewRepairsChange: (previewRepairs: boolean) => void
  /** Open at this operation with these (operation-unit) presets applied; cleared via onFocusHandled. */
  focusRequest?: TransformFocusRequest | null
  onFocusHandled?: () => void
}

interface ResampleWorkerResult { dataset: Dataset; summary: string; warnings?: string[] }

/**
 * A repair that has been computed but not applied. Held here — never handed to
 * `onApply` — so every way of leaving the preview without pressing Accept ends
 * in the track being untouched.
 */
interface PendingRepair {
  /** The dataset the repair was computed against; accepting it onto any other would corrupt that track. */
  datasetId: string
  request: RepairPreviewRequest
  points: TrackPoint[]
  summary: string
  warnings: string[]
  preserveSelection: boolean
  record?: OperationRecord
}

/**
 * Options for a single Apply. `scoped` opts an operation into the selected range;
 * `tiers` maps parameter names to their preset description for the report.
 */
interface RunOptions { scoped?: boolean; preserveSelection?: boolean; tiers?: Record<string, string> }

/** Post-apply suggestions (or a blocked Apply's prerequisites) shown as a banner with fix buttons. */
interface NextSteps { title: string; fixes: OperationFix[]; tone: 'info' | 'warn' }

export function TransformPanel({ dataset, onApply, onUndo, onRedo, canUndo, canRedo, operationHistory, replaySource, namedRecipes, onSaveRecipe, onDeleteRecipe, onReplay, onRestoreOriginal, onNotify, previewRepairs, onPreviewRepairsChange, focusRequest, onFocusHandled }: Props) {
  // The motion-profile pickers start on the dataset's platform profile (the
  // auto-suggested value); Settings' default only applies to a track with no platform.
  const { defaultMotionProfile } = useAppSettings()
  const detectedPlatform = useMemo(() => isPlatformId(dataset.platform) ? null : detectPlatform(dataset.points).platform, [dataset.platform, dataset.points])
  const platformId: PlatformId = isPlatformId(dataset.platform) ? dataset.platform : detectedPlatform ?? 'fast-air'
  const suggestedProfile: MotionProfileId = isPlatformId(dataset.platform) ? PLATFORMS[platformId].motionProfile : defaultMotionProfile
  const presets = useMemo(() => transformPresets(presetContext(platformId, dataset.points)), [platformId, dataset.points])
  const suggested = (key: PresetKey) => tierById(presets[key], presets[key].suggested).value
  const [reduceMode, setReduceMode] = useState<ReducePointsMode>('dedupe')
  const [dedupeTol, setDedupeTol] = useState(() => suggested('dedupe.tolerance'))
  const [decimateFactor, setDecimateFactor] = useState(() => suggested('decimate.factor'))
  const [simplifyEps, setSimplifyEps] = useState(() => suggested('simplify.epsilon'))
  const [coordinateDecimals, setCoordinateDecimals] = useState(() => suggested('round.coordinate'))
  const [roundElevation, setRoundElevation] = useState(true)
  const [elevationDecimals, setElevationDecimals] = useState(() => suggested('round.elevation'))
  const [roundChannels, setRoundChannels] = useState(false)
  const [channelDecimals, setChannelDecimals] = useState(() => suggested('round.channel'))
  const [smoothWindow, setSmoothWindow] = useState(() => suggested('smooth.window'))
  const [smoothCoords, setSmoothCoords] = useState(false)
  const [smoothEle, setSmoothEle] = useState(true)
  const [timeShift, setTimeShift] = useState(0)
  const [declaredAltitude, setDeclaredAltitude] = useState<AltitudeReference>(dataset.metadata?.altitudeReference ?? 'UNKNOWN')
  const [declaredTime, setDeclaredTime] = useState<TimeReference>(dataset.metadata?.timeReference ?? 'UNKNOWN')
  // Re-seed the pickers when the active dataset or its declared references
  // change (switching tracks, undo), adjusting state during render rather than
  // in an effect -- the same pattern TimeSeriesChart uses.
  const referencesKey = `${dataset.id}|${dataset.metadata?.altitudeReference}|${dataset.metadata?.timeReference}`
  const [seededReferencesKey, setSeededReferencesKey] = useState(referencesKey)
  if (seededReferencesKey !== referencesKey) {
    setSeededReferencesKey(referencesKey)
    setDeclaredAltitude(dataset.metadata?.altitudeReference ?? 'UNKNOWN')
    setDeclaredTime(dataset.metadata?.timeReference ?? 'UNKNOWN')
  }
  const [eleOffset, setEleOffset] = useState(0)
  const [elevationFilterMode, setElevationFilterMode] = useState<ElevationFilterMode>('median')
  const [medianWindow, setMedianWindow] = useState(() => suggested('median.window'))
  const [emaAlpha, setEmaAlpha] = useState(() => suggested('ema.alpha'))
  const [hampelWindow, setHampelWindow] = useState(() => suggested('hampel.window'))
  const [hampelSigma, setHampelSigma] = useState(() => suggested('hampel.sigma'))
  const [outlierChannels, setOutlierChannels] = useState<OutlierChannel[]>(['position', 'elevation', 'speed'])
  const [outlierWindow, setOutlierWindow] = useState(() => suggested('outlier.window'))
  const [outlierSigma, setOutlierSigma] = useState(() => suggested('outlier.sigma'))
  const [outlierReconstruct, setOutlierReconstruct] = useState(true)
  const [outlierProfile, setOutlierProfile] = useState<MotionProfileId>(suggestedProfile)
  const [outlierContextPoints, setOutlierContextPoints] = useState(() => suggested('outlier.context'))
  const [replayError, setReplayError] = useState<string | null>(null)
  const [recipeName, setRecipeName] = useState('')
  const [loadedRecipeId, setLoadedRecipeId] = useState<string | null>(null)
  const [resampleRateHz, setResampleRateHz] = useState(() => suggested('resample.rate'))
  const [resampleMode, setResampleMode] = useState<InterpolationMode>('linear')
  const [resampleMaxGapSeconds, setResampleMaxGapSeconds] = useState(() => suggested('resample.maxGap'))
  const [limitResampleGaps, setLimitResampleGaps] = useState(true)
  const [resampleProgress, setResampleProgress] = useState<string | null>(null)
  const [dejitterPolicy, setDejitterPolicy] = useState<DuplicateTimestampPolicy>('nudge')
  const [dejitterEpsilonMs, setDejitterEpsilonMs] = useState(() => suggested('dejitter.epsilonMs'))
  const [distanceIntervalMeters, setDistanceIntervalMeters] = useState(() => suggested('distance.interval'))
  const [gapThresholdSeconds, setGapThresholdSeconds] = useState(() => suggested('fill.threshold'))
  const [gapSampleSeconds, setGapSampleSeconds] = useState(() => suggested('fill.interval'))
  const [gapContextPoints, setGapContextPoints] = useState(() => suggested('fill.context'))
  const [motionProfile, setMotionProfile] = useState<MotionProfileId>(suggestedProfile)
  const [clipStart, setClipStart] = useState('')
  const [clipEnd, setClipEnd] = useState('')
  const [untimedPolicy, setUntimedPolicy] = useState<UntimedPointPolicy>('keep')
  const [scopeToSelection, setScopeToSelection] = useState(false)
  // Values a remedy / fix button pre-filled, so they keep the wand while in use.
  const [autoValues, setAutoValues] = useState<Partial<Record<PresetKey, number>>>({})
  const [focusedOp, setFocusedOp] = useState<{ id: string; reason?: string } | null>(null)
  const [nextSteps, setNextSteps] = useState<NextSteps | null>(null)
  // Re-seed every preset (and both motion profiles) to the new suggestions when
  // the track or its platform changes — values tuned for one track are not
  // suggestions for another. Adjusted during render, as with the references below.
  const presetKey = `${dataset.id}|${platformId}`
  const [seededPresetKey, setSeededPresetKey] = useState(presetKey)
  if (seededPresetKey !== presetKey) {
    setSeededPresetKey(presetKey)
    setDedupeTol(suggested('dedupe.tolerance')); setDecimateFactor(suggested('decimate.factor')); setSimplifyEps(suggested('simplify.epsilon'))
    setCoordinateDecimals(suggested('round.coordinate')); setElevationDecimals(suggested('round.elevation')); setChannelDecimals(suggested('round.channel'))
    setSmoothWindow(suggested('smooth.window')); setMedianWindow(suggested('median.window')); setEmaAlpha(suggested('ema.alpha'))
    setHampelWindow(suggested('hampel.window')); setHampelSigma(suggested('hampel.sigma'))
    setOutlierWindow(suggested('outlier.window')); setOutlierSigma(suggested('outlier.sigma')); setOutlierContextPoints(suggested('outlier.context'))
    setResampleRateHz(suggested('resample.rate')); setResampleMaxGapSeconds(suggested('resample.maxGap'))
    setDejitterEpsilonMs(suggested('dejitter.epsilonMs')); setDistanceIntervalMeters(suggested('distance.interval'))
    setGapThresholdSeconds(suggested('fill.threshold')); setGapSampleSeconds(suggested('fill.interval')); setGapContextPoints(suggested('fill.context'))
    setOutlierProfile(suggestedProfile); setMotionProfile(suggestedProfile)
    setAutoValues({})
    setNextSteps(null)
  }

  /**
   * Opens an operation's card with presets (operation units) applied and
   * marked auto-suggested. Shared by Track Health remedies (via App's focus
   * request), "Fix first →" prerequisite buttons and post-apply follow-ups.
   */
  const applyFocus = (operationId: string, presetsIn: Record<string, unknown> | undefined, reason?: string) => {
    const p = presetsIn ?? {}
    const auto: Partial<Record<PresetKey, number>> = {}
    const num = (key: string) => (typeof p[key] === 'number' && Number.isFinite(p[key]) ? p[key] : undefined)
    if (operationId === 'fill-gaps') {
      const threshold = num('gapThresholdMs'); const interval = num('sampleIntervalMs'); const context = num('contextPoints')
      if (threshold !== undefined) { setGapThresholdSeconds(threshold / 1000); auto['fill.threshold'] = threshold / 1000 }
      if (interval !== undefined) { setGapSampleSeconds(interval / 1000); auto['fill.interval'] = interval / 1000 }
      if (context !== undefined) { setGapContextPoints(context); auto['fill.context'] = context }
      setMotionProfile(suggestedProfile)
    } else if (operationId === 'drop-outliers') {
      const window = num('windowSize'); const sigma = num('scoreThreshold')
      if (window !== undefined) { setOutlierWindow(window); auto['outlier.window'] = window }
      if (sigma !== undefined) { setOutlierSigma(sigma); auto['outlier.sigma'] = sigma }
      if (p.reconstruct === true) setOutlierReconstruct(true)
      setOutlierProfile(suggestedProfile)
    } else if (operationId === 'dejitter-timestamps') {
      if (p.duplicatePolicy === 'nudge' || p.duplicatePolicy === 'drop' || p.duplicatePolicy === 'average') setDejitterPolicy(p.duplicatePolicy)
      const epsilon = num('epsilonMs')
      if (epsilon !== undefined) { setDejitterEpsilonMs(epsilon); auto['dejitter.epsilonMs'] = epsilon }
    } else if (operationId === 'resample-fixed-rate') {
      const rate = num('rateHz'); const gap = num('maxGapMs')
      if (rate !== undefined) { setResampleRateHz(rate); auto['resample.rate'] = rate }
      if (gap !== undefined) { setResampleMaxGapSeconds(gap / 1000); setLimitResampleGaps(true); auto['resample.maxGap'] = gap / 1000 }
    }
    setAutoValues((current) => ({ ...current, ...auto }))
    setFocusedOp({ id: operationId, reason })
    // After the state above has rendered, bring the card into view.
    setTimeout(() => {
      const card = document.querySelector(`[data-op="${operationId}"]`)
      if (card && 'scrollIntoView' in card) (card as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 0)
  }
  const [handledFocusNonce, setHandledFocusNonce] = useState<number | null>(null)
  if (focusRequest && focusRequest.nonce !== handledFocusNonce) {
    setHandledFocusNonce(focusRequest.nonce)
    applyFocus(focusRequest.operationId, focusRequest.presets, focusRequest.reason)
    onFocusHandled?.()
  }
  const fixButton = (fix: OperationFix) => (
    <button key={`${fix.operationId}-${fix.label}`} type="button" className="fix-button" title={fix.reason} onClick={() => applyFocus(fix.operationId, fix.presets, fix.reason)}>
      {fix.label} →
    </button>
  )
  /** Unmet prerequisites for an operation, shown inside its card with buttons to the fixes. */
  const prerequisiteNotice = (operationId: string, options: { reconstruct?: boolean } = {}) => {
    const fixes = operationPrerequisites(operationId, dataset.points, options)
    if (fixes.length === 0) return null
    return (
      <div className="op-prereq" role="note">
        <span className="warn small">Needs first: {fixes.map((fix) => fix.label.toLowerCase()).join(', then ')}.</span>
        <div className="op-prereq-actions">{fixes.map(fixButton)}</div>
      </div>
    )
  }
  const tier = (key: PresetKey, value: number) => describeTier(presets[key], value)
  const field = (key: PresetKey, value: number, onChange: (value: number) => void, disabled?: boolean) => (
    <PresetField preset={presets[key]} value={value} onChange={(next) => { onChange(next); setAutoValues((current) => { const { [key]: _omit, ...rest } = current; void _omit; return rest }) }} autoValue={autoValues[key]} disabled={disabled} />
  )
  const pipeline = useMemo(() => repairPipeline(dataset.points, platformId), [dataset.points, platformId])
  const [pendingRepair, setPendingRepair] = useState<PendingRepair | null>(null)
  // A pending repair holds points computed from one dataset; accepting it onto
  // another would write that track's points over this one. Dropped during
  // render rather than in an effect — the same "adjust state during render"
  // pattern App uses for display sync — so the stale gate never gets a frame.
  if (pendingRepair && pendingRepair.datasetId !== dataset.id) setPendingRepair(null)
  const { indexRange, timeRange } = usePointSelection(dataset.points)
  const confirm = useConfirm()
  const computeClientRef = useRef<ComputeClient | null>(null)
  const activeResampleRef = useRef<ComputeRunHandle<ResampleWorkerResult> | null>(null)

  useEffect(() => () => computeClientRef.current?.dispose(), [])

  const timeBounds = useMemo(() => {
    let min: number | undefined
    let max: number | undefined
    for (const point of dataset.points) {
      if (point.time === undefined) continue
      if (min === undefined || point.time < min) min = point.time
      if (max === undefined || point.time > max) max = point.time
    }
    return min !== undefined && max !== undefined ? { min, max } : null
  }, [dataset.points])

  const originalPointCount = replaySource?.points.length ?? null
  const confirmRestoreOriginal = async () => {
    if (!replaySource) return
    const proceed = await confirm({
      title: 'Restore the original import',
      message: 'The track returns to exactly what was imported, and its operation history is cleared.',
      details: [
        `${operationHistory.length} operation(s) discarded`,
        `${dataset.points.length.toLocaleString()} points now → ${replaySource.points.length.toLocaleString()} points restored`,
        'Undoable: the current state goes onto the undo stack first',
      ],
      confirmLabel: 'Restore original',
    })
    if (proceed) onRestoreOriginal()
  }

  const replayHistory = () => {
    if (!replaySource || operationHistory.length === 0) return
    try {
      const recipe: Recipe = { schemaVersion: 1, id: 'current-history', name: 'Current operation history', createdAt: operationHistory[0]!.createdAt, sourceDatasetHash: operationHistory[0]!.inputDatasetHash, operations: operationHistory }
      const replayed = replayRecipe(replaySource, recipe)
      onReplay(replayed, `Replayed ${operationHistory.length} verified operation(s)`)
      setReplayError(null)
    } catch (error) { setReplayError(errorMessage(error)) }
  }
  const replayableHistory = operationHistory.length > 0 && operationHistory.every((record) => getOperation(record.operationId)?.version === record.operationVersion)
  const saveRecipe = () => {
    if (!replaySource || !replayableHistory) return
    const recipe = buildRecipe(recipeName, replaySource, operationHistory)
    onSaveRecipe(recipe)
    setLoadedRecipeId(recipe.id)
    setRecipeName('')
    setReplayError(null)
  }
  const replayNamedRecipe = (recipe: Recipe) => {
    if (!replaySource) { setReplayError('No retained source snapshot is available for this recipe.'); return }
    try {
      onReplay(replayRecipe(replaySource, recipe), `Replayed recipe “${recipe.name}”`)
      setReplayError(null)
    } catch (error) { setReplayError(errorMessage(error)) }
  }

  /**
   * The single Apply path for every card.
   *
   * Range scoping is passed to the operation as an `OperationScope` rather
   * than applied here, so the scope lands in the history record and replays
   * with the rest of the recipe. Applying it in the panel — as this component
   * used to — produced points nothing could reproduce.
   */
  const runReplayable = async (operationId: string, params: unknown, options: RunOptions = {}) => {
    try {
      const scope: OperationScope | undefined = options.scoped && indexRange ? { indexRange } : undefined
      const execution = executeOperation(dataset, operationId, params, scope)
      if (options.tiers && Object.keys(options.tiers).length > 0) execution.record.paramTiers = options.tiers
      const label = getOperation(operationId)?.label ?? operationId
      const preserveSelection = options.preserveSelection ?? true

      if (gateRepair(label, execution.dataset.points, execution.record.summary, execution.record.warnings, preserveSelection, execution.record, scope !== undefined)) return

      const preview = computeOperationPreview(dataset, execution.dataset, { indexRange })
      if (preview.isDestructive) {
        const proceed = await confirm({
          title: label,
          message: `This changes ${describeOperationPreview(preview)}.`,
          details: [
            `${dataset.points.length.toLocaleString()} points → ${execution.dataset.points.length.toLocaleString()} points`,
            execution.record.summary,
            ...execution.record.warnings,
          ],
          confirmLabel: 'Apply',
        })
        if (!proceed) {
          logger.info('transform', `Declined: ${execution.record.summary}`)
          return
        }
      }
      // Points are all most operations change; a reference declaration changes
      // metadata only, which the points-based apply path would otherwise drop.
      const nextMeta = execution.dataset.metadata
      const references = nextMeta && (nextMeta.altitudeReference !== dataset.metadata?.altitudeReference || nextMeta.timeReference !== dataset.metadata?.timeReference)
        ? { altitudeReference: nextMeta.altitudeReference, timeReference: nextMeta.timeReference }
        : undefined
      commitRepair(execution.dataset.points, execution.record.summary, execution.record.warnings, preserveSelection, execution.record, references)
    } catch (error) {
      logger.error('transform', `Transform failed: ${errorMessage(error)}`)
      const label = getOperation(operationId)?.label ?? operationId
      onNotify(`${label} failed: ${errorMessage(error)}`, 'error')
      // When the failure is a missing prerequisite, say which operation fixes it — with a button.
      const fixes = operationPrerequisites(operationId, dataset.points, operationId === 'drop-outliers' ? { reconstruct: (params as { reconstruct?: boolean }).reconstruct } : {})
      if (fixes.length > 0) setNextSteps({ title: `${label} is blocked until these are fixed:`, fixes, tone: 'warn' })
    }
  }

  /**
   * Holds a computed repair at the graphical Accept/Revert gate, and reports
   * whether it did. Whether a repair *has* a graphical view is read off the
   * before/after diff rather than a list of operation ids: a derivation that
   * only writes computed channels has two identical paths to draw, so it goes
   * straight through instead of raising a preview that shows nothing.
   */
  const gateRepair = (
    label: string,
    points: TrackPoint[],
    summary: string,
    warnings: string[],
    preserveSelection: boolean,
    record: OperationRecord | undefined,
    scopedRun: boolean,
  ): boolean => {
    if (!previewRepairs) return false
    const diff = computeTrackDiff(dataset.points, points)
    if (!hasVisualizableChange(diff)) return false
    setPendingRepair({
      datasetId: dataset.id,
      points,
      summary,
      warnings,
      preserveSelection,
      record,
      request: {
        title: label,
        summary,
        warnings,
        before: dataset.points,
        after: points,
        diff,
        note: scopedRun && indexRange ? `Scoped to the selected range ${indexRange.start}–${indexRange.end}` : undefined,
      },
    })
    return true
  }

  // Logging lives here rather than at compute time: a repair that is previewed
  // and reverted never ran, and the log must not claim otherwise.
  const commitRepair = (points: TrackPoint[], summary: string, warnings: string[], preserveSelection: boolean, record?: OperationRecord, references?: DeclaredReferences) => {
    // Say what this change set up next (gaps it opened, channels it made stale)
    // while the before/after are both in hand.
    const followUps = record ? suggestFollowUps(record.operationId, dataset.points, points, platformId) : []
    setNextSteps(followUps.length > 0 ? { title: 'This change set up a follow-up:', fixes: followUps, tone: 'info' } : null)
    if (record && focusedOp?.id === record.operationId) setFocusedOp(null)
    logger.info('transform', summary)
    for (const warning of warnings) logger.warn('transform', warning)
    // The applied-summary toast is raised by App.applyTransform, which is the
    // single place every apply path funnels through — including undo/redo and
    // replay. Raising one here as well produced two identical toasts.
    onApply(points, summary, preserveSelection, record, references)
  }

  const acceptPendingRepair = () => {
    const pending = pendingRepair
    setPendingRepair(null)
    if (!pending || pending.datasetId !== dataset.id) return
    commitRepair(pending.points, pending.summary, pending.warnings, pending.preserveSelection, pending.record)
  }

  const revertPendingRepair = () => {
    const pending = pendingRepair
    setPendingRepair(null)
    if (!pending) return
    logger.info('transform', `Reverted: ${pending.summary}`)
    onNotify(`Reverted ${pending.request.title} — the track is unchanged`, 'info')
  }

  const runResample = async () => {
    const tiers: Record<string, string> = { rateHz: tier('resample.rate', resampleRateHz), ...(limitResampleGaps ? { maxGapMs: tier('resample.maxGap', resampleMaxGapSeconds) } : {}) }
    const rawParams = {
      rateHz: resampleRateHz,
      interpolation: resampleMode,
      maxGapMs: limitResampleGaps ? resampleMaxGapSeconds * 1000 : undefined,
    }
    try {
      const params: ResampleParams = fixedRateResampleOperation.validateParams(rawParams)
      if (!computeClientRef.current || computeClientRef.current.isDisposed) {
        const worker = new Worker(new URL('../compute/worker.ts', import.meta.url), { type: 'module' })
        computeClientRef.current = new ComputeClient(worker)
      }
      setResampleProgress('Starting resampling worker')
      const handle = computeClientRef.current.run<{ points: TrackPoint[]; params: ResampleParams }, ResampleWorkerResult>(
        'fixed-rate-resample', 1, { points: dataset.points, params },
        { onProgress: (progress) => setResampleProgress(progress.message ?? `${progress.completed}/${progress.total ?? '?'}`) },
      )
      activeResampleRef.current = handle
      const result = await handle.promise
      // The worker ran the registered operation, so this run is replayable even
      // though executeOperation was not the caller.
      const record = { ...recordExternalExecution(dataset, 'resample-fixed-rate', params, result.dataset.points, result.summary, result.warnings ?? []), paramTiers: tiers }
      // Resampling reaches this point by a different route than every other
      // card, and must not be the one repair that skips the gate.
      if (gateRepair(fixedRateResampleOperation.label, result.dataset.points, result.summary, result.warnings ?? [], false, record, false)) return
      commitRepair(result.dataset.points, result.summary, result.warnings ?? [], false, record)
    } catch (error) {
      if (isAbortError(error)) logger.warn('transform', 'Resampling cancelled')
      else logger.error('transform', `Resampling failed: ${errorMessage(error)}`)
    } finally {
      activeResampleRef.current = null
      setResampleProgress(null)
    }
  }

  const applyClip = () => {
    const startMs = resolveClipBound(clipStart, timeRange?.startMs ?? timeBounds?.min)
    const endMs = resolveClipBound(clipEnd, timeRange?.endMs ?? timeBounds?.max)
    if (startMs === null || endMs === null) {
      logger.error('transform', 'Clip to time window needs a start and end time; enter an ISO timestamp or epoch milliseconds.')
      return
    }
    void runReplayable('clip-time-range', { startMs, endMs, untimedPolicy }, { preserveSelection: false })
  }

  const toggleOutlierChannel = (channel: OutlierChannel, enabled: boolean) => {
    setOutlierChannels((current) => enabled ? [...current, channel].filter(unique) : current.filter((item) => item !== channel))
  }

  const points = dataset.points
  const scoped = scopeToSelection && indexRange !== null
  const suffix = scoped ? ' to range' : ''
  // 'drop'/'average' change point count, which a scoped run rejects outright —
  // block Apply (with a visible reason, not a silent log line) whenever
  // scoping to a selection makes the current policy unusable.
  const dejitterPolicyLocked = scoped && dejitterPolicy !== 'nudge'
  // Reconstruction fits a spline parameterised by time, so every point needs
  // one — same requirement Fill gaps already has. Force it off rather than
  // let a stale checked box from a previously-timed dataset throw on Apply.
  const canReconstruct = points.every((point) => point.time !== undefined)
  const outlierWillReconstruct = outlierReconstruct && canReconstruct
  const clipWindowLabel = timeRange
    ? `selected window ${epochMsToIso(timeRange.startMs)} → ${epochMsToIso(timeRange.endMs)}`
    : timeBounds
      ? `full span ${epochMsToIso(timeBounds.min)} → ${epochMsToIso(timeBounds.max)}`
      : 'no timed points in this track'

  return (
    <div className="transform-panel">
      <div className="transform-history">
        <button type="button" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl/⌘+Z)">↶ Undo</button>
        <button type="button" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl/⌘+Shift+Z or Ctrl+Y)">↷ Redo</button>
        <span className="muted small">{points.length.toLocaleString()} points</span>
        <label className="chk"><input type="checkbox" checked={scopeToSelection} disabled={!indexRange} onChange={(event) => setScopeToSelection(event.target.checked)} />selected range only{indexRange ? ` (${indexRange.start}–${indexRange.end})` : ''}</label>
        <label className="chk" title="Draw the original and the proposed repair on one frame, and apply nothing until you press Accept"><input type="checkbox" checked={previewRepairs} onChange={(event) => onPreviewRepairsChange(event.target.checked)} />preview repairs</label>
        <button type="button" className="danger" disabled={!originalPointCount} title={originalPointCount ? `Discard every operation and return to the ${originalPointCount.toLocaleString()}-point import` : 'No operations have been applied yet'} onClick={() => void confirmRestoreOriginal()}>Restore original</button>
      </div>
      {operationHistory.length > 0 && <details className="operation-history"><summary>Operation history ({operationHistory.length})</summary><p className="muted small">Only registered operations with matching versions can be replayed. Legacy history remains visible but is not represented as a reproducible recipe.</p><ul>{[...operationHistory].reverse().slice(0, 20).map((record) => {
        const registered = getOperation(record.operationId)
        const replayable = registered?.version === record.operationVersion
        return <li key={record.id} className="mono small"><span className="muted">{new Date(record.createdAt).toLocaleTimeString()}</span> {record.summary}{!replayable && <span className="warn"> — not replayable: {registered ? `requires v${registered.version}` : 'operation unavailable'}</span>}</li>
      })}</ul></details>}
      {operationHistory.length > 0 && <div className="analysis-toolbar"><button type="button" disabled={!replaySource} onClick={replayHistory}>Replay verified history</button>{!replaySource && <span className="muted small">No retained source snapshot is available for replay.</span>}{replayError && <span className="error-line">Replay blocked: {replayError}</span>}</div>}
      {operationHistory.length > 0 && <div className="recipe-capture analysis-toolbar"><label className="field"><span>Recipe name</span><input aria-label="Recipe name" value={recipeName} placeholder="e.g. clean and derive" onChange={(event) => setRecipeName(event.target.value)} /></label><button type="button" disabled={!replayableHistory || !replaySource || !recipeName.trim()} onClick={saveRecipe}>Save named recipe</button>{!replayableHistory && <span className="warn small">Cannot save: one or more history records are not replayable at the current operation version.</span>}{replayableHistory && !replaySource && <span className="warn small">Cannot save: no retained source snapshot is available.</span>}</div>}
      {namedRecipes.length > 0 && <details className="named-recipes" open><summary>Named recipes ({namedRecipes.length})</summary><ul>{namedRecipes.map((recipe) => <li key={recipe.id} className="analysis-toolbar"><span><strong>{recipe.name}</strong> <span className="muted small">{recipe.operations.length} operation(s)</span>{recipe.id === loadedRecipeId && <span className="muted small"> — loaded</span>}</span><span><button type="button" onClick={() => setLoadedRecipeId(recipe.id)}>Load</button><button type="button" disabled={!replaySource} onClick={() => replayNamedRecipe(recipe)}>Replay</button><button type="button" onClick={() => { void (async () => { if (await confirm({ title: 'Delete recipe', message: `“${recipe.name}” is removed from this project.`, details: [`${recipe.operations.length} operation(s)`, 'The track itself is unchanged'], confirmLabel: 'Delete' })) onDeleteRecipe(recipe.id) })() }}>Delete</button></span></li>)}</ul>{loadedRecipeId && <p className="muted small">Loaded recipe is ready to replay from the retained source snapshot.</p>}</details>}

      {nextSteps && (
        <div className={`next-steps next-steps-${nextSteps.tone}`} role="status">
          <span>{nextSteps.title}</span>
          {nextSteps.fixes.map((fix) => <span key={fix.label} className="next-step"><span className="muted small">{fix.reason}</span>{fixButton(fix)}</span>)}
          <button type="button" className="link-button" onClick={() => setNextSteps(null)}>Dismiss</button>
        </div>
      )}

      <details className="repair-pipeline" open>
        <summary>
          Recommended repair order for this {PLATFORMS[platformId].label.toLowerCase()} track
          <HelpTip label="recommended repair order" text="Repairs depend on each other. Drop invalid and untimed points first (they poison every neighbour comparison and block time-based fits); sort and de-jitter so time strictly increases; repair outliers before filling gaps (so a spike is never used as a spline knot); fill gaps before resampling (so the resampler does not draw straight lines across them); derive kinematics last (no repair recomputes derived channels). Following this order means no step re-creates a problem an earlier one fixed." />
        </summary>
        <ol>
          {pipeline.map((step) => (
            <li key={step.operationId} className={`pipeline-step pipeline-${step.status}`}>
              <span className={`pipeline-badge badge-${step.status}`}>{step.status === 'done' ? '✓' : step.status === 'needed' ? '!' : step.status === 'check' ? '?' : '·'}</span>
              <span>{step.label}</span>
              <span className="muted small">{step.detail}</span>
              {step.status !== 'done' && <button type="button" className="link-button" onClick={() => applyFocus(step.operationId, step.presets, step.detail)}>Go →</button>}
            </li>
          ))}
        </ol>
      </details>

      <OpGroup title="Validity & structure" desc="Put the track into a shape the rest of the toolset can rely on.">
        <Op opId="sort-by-time" focused={focusedOp} title="Sort by time" desc="Order points chronologically. Untimed points sort to the end. Full dataset only."><button type="button" onClick={() => void runReplayable('sort-by-time', {}, { preserveSelection: false })}>Apply</button></Op>
        <Op opId="swap-lat-lon" focused={focusedOp} title="Swap lat / lon" desc="Fix transposed coordinate columns. Supports selected-range scope."><button type="button" onClick={() => void runReplayable('swap-lat-lon', {}, { scoped })}>Apply{suffix}</button></Op>
        <Op opId="drop-invalid" focused={focusedOp} title="Drop invalid coordinates" desc="Remove points whose latitude or longitude is missing or out of range. Does not remove untimed points — that is Drop untimed points. Full dataset only."><button type="button" onClick={() => void runReplayable('drop-invalid', {}, { preserveSelection: false })}>Apply</button></Op>
        <Op opId="drop-untimed" focused={focusedOp} title="Drop untimed points" desc={`Remove points with no timestamp — typically CSV rows whose time would not parse. Fill gaps, outlier reconstruction and fixed-rate resampling all need every point timed. ${points.filter((point) => point.time === undefined).length.toLocaleString()} untimed point(s) now. Full dataset only.`}>
          <button type="button" disabled={points.every((point) => point.time !== undefined)} onClick={() => void runReplayable('drop-untimed', {}, { preserveSelection: false })}>Apply</button>
        </Op>
        <Op opId="dejitter-timestamps" focused={focusedOp} title="De-jitter timestamps" desc="Enforce strictly-increasing timestamps; resolves duplicate/backward-drift timestamps by nudge, drop, or average. Supports selected-range scope (nudge only — drop/average change point count).">
          {prerequisiteNotice('dejitter-timestamps')}
          <label className="num-field"><span className="preset-label">duplicate policy<HelpTip label="duplicate policy" text="What to do with a timestamp that is equal to, or earlier than, the one before it. Nudge moves it to previous + ε and keeps every sample (safest). Drop discards it. Average merges it into the previous sample (position averaged along the short arc, so the antimeridian and 359°/1° headings are safe)." /></span><select value={dejitterPolicy} onChange={(event) => setDejitterPolicy(event.target.value as DuplicateTimestampPolicy)}><option value="nudge">nudge (+ε)</option><option value="drop" disabled={scoped}>drop{scoped ? ' (full dataset only)' : ''}</option><option value="average" disabled={scoped}>average / merge{scoped ? ' (full dataset only)' : ''}</option></select></label>
          {scoped && <p className="muted small">drop/average change point count and cannot be scoped to a selection — full dataset only.</p>}
          {field('dejitter.epsilonMs', dejitterEpsilonMs, setDejitterEpsilonMs)}
          <button type="button" disabled={dejitterPolicyLocked} onClick={() => void runReplayable('dejitter-timestamps', { duplicatePolicy: dejitterPolicy, epsilonMs: dejitterEpsilonMs }, { scoped, preserveSelection: dejitterPolicy === 'nudge', tiers: { epsilonMs: tier('dejitter.epsilonMs', dejitterEpsilonMs) } })}>Apply{suffix}</button>
        </Op>
        <Op opId="clip-time-range" focused={focusedOp} title="Clip to time window" desc="Keep only points inside an inclusive timestamp window. Defaults to the selected time range, or the full span when nothing is selected.">
          <p className="muted small">Using {clipWindowLabel}.</p>
          <TextField label="start (ISO or epoch ms)" value={clipStart} placeholder={timeBounds ? epochMsToIso(timeRange?.startMs ?? timeBounds.min) : ''} onChange={setClipStart} />
          <TextField label="end (ISO or epoch ms)" value={clipEnd} placeholder={timeBounds ? epochMsToIso(timeRange?.endMs ?? timeBounds.max) : ''} onChange={setClipEnd} />
          <label className="num-field"><span>untimed points</span><select value={untimedPolicy} onChange={(event) => setUntimedPolicy(event.target.value as UntimedPointPolicy)}><option value="keep">keep</option><option value="drop">drop</option></select></label>
          <button type="button" disabled={!timeBounds} onClick={applyClip}>Apply</button>
        </Op>
      </OpGroup>

      <OpGroup title="Outliers & smoothing" desc="Reject or attenuate samples that disagree with their neighbours.">
        <Op opId="drop-outliers" focused={focusedOp} title="Drop outliers" desc="Find points that break their local trend in position, elevation, or ground speed, scored by robust MAD z-score — the same detector and thresholds as the Track Health scan, iterated until a re-scan would find nothing new. By default only the channels that tripped are reconstructed in place from surviving neighbours (an elevation spike gets a new elevation, not a new position), gated on the motion profile. Turn reconstruction off to remove points instead — removal cannot repair a level shift and opens gaps. Supports selected-range scope.">
          {prerequisiteNotice('drop-outliers', { reconstruct: outlierWillReconstruct })}
          <div className="op-inline">
            {(['position', 'elevation', 'speed'] as OutlierChannel[]).map((channel) => (
              <label className="chk" key={channel}><input type="checkbox" checked={outlierChannels.includes(channel)} onChange={(event) => toggleOutlierChannel(channel, event.target.checked)} /> {channel}</label>
            ))}
          </div>
          {field('outlier.window', outlierWindow, setOutlierWindow)}
          {field('outlier.sigma', outlierSigma, setOutlierSigma)}
          <MotionProfileSelect value={outlierProfile} suggested={suggestedProfile} onChange={setOutlierProfile} />
          <label className="chk" title={canReconstruct ? 'Refit flagged points from their surviving neighbours instead of deleting them' : 'Needs every point timed to fit a time-parameterised spline — drop the untimed points first'}>
            <input type="checkbox" checked={outlierReconstruct} disabled={!canReconstruct} onChange={(event) => setOutlierReconstruct(event.target.checked)} /> reconstruct instead of removing
          </label>
          {!outlierWillReconstruct && <p className="warn small">Removing points opens gaps that Fill gaps may then be asked to refill. Reconstruction avoids that loop.</p>}
          {outlierWillReconstruct && field('outlier.context', outlierContextPoints, setOutlierContextPoints)}
          <button type="button" disabled={outlierChannels.length === 0} onClick={() => void runReplayable('drop-outliers', {
            channels: outlierChannels, windowSize: outlierWindow, scoreThreshold: outlierSigma,
            minPositionScaleMeters: 1, minElevationScaleMeters: 1, minSpeedScaleMps: 0.5,
            profile: outlierProfile, reconstruct: outlierWillReconstruct, contextPoints: outlierContextPoints,
          }, { scoped, preserveSelection: false, tiers: { windowSize: tier('outlier.window', outlierWindow), scoreThreshold: tier('outlier.sigma', outlierSigma), ...(outlierWillReconstruct ? { contextPoints: tier('outlier.context', outlierContextPoints) } : {}) } })}>Apply{suffix}</button>
        </Op>
        <Op opId="elevation-filter" focused={focusedOp} title="Elevation filter" desc="Filter the elevation channel without changing the point count. Median is phase-neutral and spike-proof; EMA is causal and lags; Hampel only rewrites points it judges anomalous. Supports selected-range scope.">
          <label className="num-field"><span>mode</span><select value={elevationFilterMode} onChange={(event) => setElevationFilterMode(event.target.value as ElevationFilterMode)}><option value="median">rolling median</option><option value="ema">EMA (causal)</option><option value="hampel">Hampel (replace outliers)</option></select></label>
          {elevationFilterMode === 'median' && field('median.window', medianWindow, setMedianWindow)}
          {elevationFilterMode === 'ema' && field('ema.alpha', emaAlpha, setEmaAlpha)}
          {elevationFilterMode === 'hampel' && <>{field('hampel.window', hampelWindow, setHampelWindow)}{field('hampel.sigma', hampelSigma, setHampelSigma)}</>}
          <button type="button" onClick={() => void runReplayable('elevation-filter', elevationFilterParams(elevationFilterMode, { medianWindow, emaAlpha, hampelWindow, hampelSigma }), {
            scoped,
            tiers: elevationFilterMode === 'median' ? { window: tier('median.window', medianWindow) }
              : elevationFilterMode === 'ema' ? { alpha: tier('ema.alpha', emaAlpha) }
                : { window: tier('hampel.window', hampelWindow), sigmaThreshold: tier('hampel.sigma', hampelSigma) },
          })}>Apply{suffix}</button>
        </Op>
        <Op opId="smooth" focused={focusedOp} title="Smooth" desc="Moving-average filter to reduce sample-to-sample jitter. Position smoothing runs on ECEF vectors, so it is antimeridian- and pole-safe. Changed points are flagged 'smoothed'. Supports selected-range scope.">
          {field('smooth.window', smoothWindow, setSmoothWindow)}
          <label className="chk"><input type="checkbox" checked={smoothCoords} onChange={(event) => setSmoothCoords(event.target.checked)} /> position</label>
          <label className="chk"><input type="checkbox" checked={smoothEle} onChange={(event) => setSmoothEle(event.target.checked)} /> elevation</label>
          <button type="button" disabled={!smoothCoords && !smoothEle} onClick={() => void runReplayable('smooth', { window: smoothWindow, coords: smoothCoords, elevation: smoothEle }, { scoped, tiers: { window: tier('smooth.window', smoothWindow) } })}>Apply{suffix}</button>
        </Op>
      </OpGroup>

      <OpGroup title="Density & precision" desc="Thin an over-sampled track, or stop storing more digits than the source can justify.">
        <Op opId="reduce-points" focused={focusedOp} title="Reduce points" desc="Thin a dense track. Dedupe collapses coincident points, decimate keeps every Nth (always keeping the last), simplify is Douglas–Peucker shape-preserving. None of them look at time, so thinning can create gaps — reduce after filling gaps, not before. Full dataset only.">
          <label className="num-field"><span>mode</span><select value={reduceMode} onChange={(event) => setReduceMode(event.target.value as ReducePointsMode)}><option value="dedupe">dedupe (coincident)</option><option value="decimate">decimate (every Nth)</option><option value="simplify">simplify (Douglas–Peucker)</option></select></label>
          {reduceMode === 'dedupe' && field('dedupe.tolerance', dedupeTol, setDedupeTol)}
          {reduceMode === 'decimate' && field('decimate.factor', decimateFactor, setDecimateFactor)}
          {reduceMode === 'simplify' && field('simplify.epsilon', simplifyEps, setSimplifyEps)}
          <button type="button" onClick={() => void runReplayable('reduce-points', reducePointsParams(reduceMode, { dedupeTol, decimateFactor, simplifyEps }), {
            preserveSelection: false,
            tiers: reduceMode === 'dedupe' ? { toleranceMeters: tier('dedupe.tolerance', dedupeTol) }
              : reduceMode === 'decimate' ? { factor: tier('decimate.factor', decimateFactor) }
                : { epsilonMeters: tier('simplify.epsilon', simplifyEps) },
          })}>Apply</button>
        </Op>
        <Op opId="round-precision" focused={focusedOp} title="Round precision" desc="Reduce stored decimal places. Rounds through the same formatter the exporters use, so what you see is what a file at this precision round-trips to. Supports selected-range scope.">
          {field('round.coordinate', coordinateDecimals, setCoordinateDecimals)}
          <label className="chk"><input type="checkbox" checked={roundElevation} onChange={(event) => setRoundElevation(event.target.checked)} /> elevation</label>
          {roundElevation && field('round.elevation', elevationDecimals, setElevationDecimals)}
          <label className="chk"><input type="checkbox" checked={roundChannels} onChange={(event) => setRoundChannels(event.target.checked)} /> numeric channels</label>
          {roundChannels && field('round.channel', channelDecimals, setChannelDecimals)}
          <button type="button" onClick={() => void runReplayable('round-precision', {
            coordinateDecimals,
            elevationDecimals: roundElevation ? elevationDecimals : undefined,
            channelDecimals: roundChannels ? channelDecimals : undefined,
          }, {
            scoped,
            tiers: {
              coordinateDecimals: tier('round.coordinate', coordinateDecimals),
              ...(roundElevation ? { elevationDecimals: tier('round.elevation', elevationDecimals) } : {}),
              ...(roundChannels ? { channelDecimals: tier('round.channel', channelDecimals) } : {}),
            },
          })}>Apply{suffix}</button>
        </Op>
      </OpGroup>

      <OpGroup title="Resampling & gaps" desc="Bridge a dropout, or re-grid the track onto an even time or distance axis. Fill gaps before resampling; repair outliers before either.">
        <Op opId="fill-gaps" focused={focusedOp} title="Fill gaps" desc="Bridge dropouts with monotone cubic interpolation fitted through the real points either side, so the fill matches the trajectory going in and coming out without overshooting it. A gap whose fill would imply motion outside the profile is skipped and reported rather than invented. Inserted points are flagged 'interpolated' and are never re-flagged as outliers. The suggested threshold is exactly the gap Track Health grades against. Full dataset only.">
          {prerequisiteNotice('fill-gaps')}
          {field('fill.threshold', gapThresholdSeconds, setGapThresholdSeconds)}
          {field('fill.interval', gapSampleSeconds, setGapSampleSeconds)}
          {field('fill.context', gapContextPoints, setGapContextPoints)}
          <MotionProfileSelect value={motionProfile} suggested={suggestedProfile} onChange={setMotionProfile} />
          <button type="button" disabled={gapSampleSeconds > gapThresholdSeconds} title={gapSampleSeconds > gapThresholdSeconds ? 'A sample interval longer than the gap threshold would detect gaps but produce no samples' : undefined} onClick={() => void runReplayable('fill-gaps', {
            gapThresholdMs: gapThresholdSeconds * 1000,
            sampleIntervalMs: gapSampleSeconds * 1000,
            contextPoints: gapContextPoints,
            profile: motionProfile,
          }, { preserveSelection: false, tiers: { gapThresholdMs: tier('fill.threshold', gapThresholdSeconds), sampleIntervalMs: tier('fill.interval', gapSampleSeconds), contextPoints: tier('fill.context', gapContextPoints) } })}>Apply</button>
        </Op>
        <Op opId="resample-fixed-rate" focused={focusedOp} title="Resample to fixed rate" desc="Generate evenly timed samples off the renderer thread with progress and cancellation. Every new sample is flagged interpolated (and so no longer checked for outliers). Full dataset only.">
          {prerequisiteNotice('resample-fixed-rate')}
          {field('resample.rate', resampleRateHz, setResampleRateHz)}
          <label className="num-field"><span className="preset-label">interpolation<HelpTip label="interpolation" text="Linear draws a straight line between the two samples either side (headings turn the short way round 0°/360°). Step holds the previous sample's values until the next one — right for discrete states, wrong for positions." /></span><select value={resampleMode} onChange={(event) => setResampleMode(event.target.value as InterpolationMode)}><option value="linear">linear</option><option value="step">step / hold</option></select></label>
          <label className="chk"><input type="checkbox" checked={limitResampleGaps} onChange={(event) => setLimitResampleGaps(event.target.checked)} /> skip large gaps</label>
          {limitResampleGaps && field('resample.maxGap', resampleMaxGapSeconds, setResampleMaxGapSeconds)}
          {resampleProgress ? <><span className="muted small">{resampleProgress}</span><button type="button" onClick={() => activeResampleRef.current?.cancel()}>Cancel</button></> : <button type="button" onClick={() => void runResample()}>Apply</button>}
        </Op>
        <Op opId="resample-distance-monotone-cubic" focused={focusedOp} title="Resample by distance (monotone cubic)" desc="Fixed-distance resampling using Fritsch–Carlson monotone cubic interpolation; unlike a naive spline it cannot overshoot past neighbouring samples. Coincident points (a vehicle stopped) collapse, so dwell time is lost. Full dataset only.">
          {field('distance.interval', distanceIntervalMeters, setDistanceIntervalMeters)}
          <button type="button" onClick={() => void runReplayable('resample-distance-monotone-cubic', { intervalMeters: distanceIntervalMeters }, { preserveSelection: false, tiers: { intervalMeters: tier('distance.interval', distanceIntervalMeters) } })}>Apply</button>
        </Op>
      </OpGroup>

      <OpGroup title="Derive" desc="Add computed channels or correct a systematic offset.">
        <Op opId="standard-kinematics" focused={focusedOp} title="Derive kinematics" desc="Compute distance, ground/vertical speed, heading, turn rate, acceleration, and sample timing. Run last: no repair recomputes these, so geometry changes leave them stale. Full dataset only."><button type="button" onClick={() => void runReplayable('standard-kinematics', {})}>Apply</button></Op>
        <Op opId="shift-time" focused={focusedOp} title="Shift time" desc="Add a fixed offset to every timestamp. Full dataset only."><NumField label="seconds" value={timeShift} onChange={setTimeShift} step={1} help="Positive moves every sample later, negative earlier. Example: GPS time runs 18 s ahead of UTC (leap seconds), so shifting a GPS-time track to UTC is −18 s. Shifting by a whole 3600 s corrects an hour-off time zone." /><button type="button" onClick={() => void runReplayable('shift-time', { seconds: timeShift })}>Apply</button></Op>
        <Op opId="offset-elevation" focused={focusedOp} title="Offset elevation" desc="Datum correction: add a fixed offset to every elevation. Full dataset only."><NumField label="meters" value={eleOffset} onChange={setEleOffset} step={1} help="Added to every elevation. Example: converting heights above the WGS-84 ellipsoid to approximate mean sea level where the geoid is 30 m below the ellipsoid is +30 m. 1 ft = 0.3048 m, so a 1000 ft error is 304.8 m." /><button type="button" onClick={() => void runReplayable('offset-elevation', { meters: eleOffset })}>Apply</button></Op>
        <Op opId="declare-references" focused={focusedOp} title="Declare references" desc={`What this track's altitudes and times are measured against — currently altitude ${dataset.metadata?.altitudeReference ?? 'UNKNOWN'}, time ${dataset.metadata?.timeReference ?? 'UNKNOWN'}. Compare, 3D and Fusion treat an unknown reference as not comparable. This relabels only; no value is converted.`}>
          <label className="num-field"><span>altitude reference</span><select value={declaredAltitude} onChange={(event) => setDeclaredAltitude(event.target.value as AltitudeReference)}>{ALTITUDE_REFERENCES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <label className="num-field"><span>time reference</span><select value={declaredTime} onChange={(event) => setDeclaredTime(event.target.value as TimeReference)}>{TIME_REFERENCES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <button type="button" disabled={declaredAltitude === (dataset.metadata?.altitudeReference ?? 'UNKNOWN') && declaredTime === (dataset.metadata?.timeReference ?? 'UNKNOWN')} onClick={() => void runReplayable('declare-references', { altitudeReference: declaredAltitude, timeReference: declaredTime }, { preserveSelection: true })}>Apply</button>
        </Op>
      </OpGroup>

      {pendingRepair && <RepairPreviewDialog request={pendingRepair.request} onAccept={acceptPendingRepair} onRevert={revertPendingRepair} />}
    </div>
  )
}

function elevationFilterParams(mode: ElevationFilterMode, values: { medianWindow: number; emaAlpha: number; hampelWindow: number; hampelSigma: number }): unknown {
  if (mode === 'median') return { mode, window: values.medianWindow }
  if (mode === 'ema') return { mode, alpha: values.emaAlpha }
  return { mode, window: values.hampelWindow, sigmaThreshold: values.hampelSigma }
}

function reducePointsParams(mode: ReducePointsMode, values: { dedupeTol: number; decimateFactor: number; simplifyEps: number }): unknown {
  if (mode === 'dedupe') return { mode, toleranceMeters: values.dedupeTol }
  if (mode === 'decimate') return { mode, factor: values.decimateFactor }
  return { mode, epsilonMeters: values.simplifyEps }
}

/** Blank falls back to the selected/whole-track bound; anything typed must parse. */
function resolveClipBound(raw: string, fallback: number | undefined): number | null {
  if (!raw.trim()) return fallback ?? null
  return parseTimeToEpochMs(raw, 'auto')
}

function unique<T>(value: T, index: number, all: T[]): boolean { return all.indexOf(value) === index }

function OpGroup({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) { return <section className="op-group"><header className="op-group-head"><h3>{title}</h3><p className="muted small">{desc}</p></header><div className="transform-grid">{children}</div></section> }
/** A transform card. `opId` lets fix buttons scroll to it; the focused card glows and says why it was opened. */
function Op({ opId, focused, title, desc, children }: { opId: string; focused: { id: string; reason?: string } | null; title: string; desc: string; children: React.ReactNode }) {
  const isFocused = focused?.id === opId
  return (
    <div className={`op-card${isFocused ? ' is-focused' : ''}`} data-op={opId}>
      <div className="op-head">
        <h4>{title}{isFocused && <WandIcon title="Opened by a fix — suggested values are pre-filled" />}</h4>
        <p className="op-desc">{desc}</p>
        {isFocused && focused?.reason && <p className="op-focus-reason small">{focused.reason}</p>}
      </div>
      <div className="op-controls">{children}</div>
    </div>
  )
}
function NumField({ label, value, onChange, min, step, help }: { label: string; value: number; onChange: (value: number) => void; min?: number; step?: number; help?: string }) {
  // The box keeps its own text so an emptied or half-typed entry is "no value
  // yet" rather than 0; only a finite number reaches the caller.
  const [text, setText] = useState(String(value))
  const [seen, setSeen] = useState(value)
  if (seen !== value) { setSeen(value); if (Number(text) !== value) setText(String(value)) }
  return (
    <label className="num-field">
      <span className="preset-label">{label}{help && <HelpTip text={help} label={label} />}</span>
      <input type="number" value={text} min={min} step={step} onChange={(event) => {
        setText(event.target.value)
        const next = Number(event.target.value)
        if (event.target.value.trim() !== '' && Number.isFinite(next)) onChange(next)
      }} />
    </label>
  )
}
/** Motion-profile picker; the platform's own profile carries the wand while selected. */
function MotionProfileSelect({ value, suggested, onChange }: { value: MotionProfileId; suggested: MotionProfileId; onChange: (value: MotionProfileId) => void }) {
  const isAuto = value === suggested
  const profile = MOTION_PROFILES[value]
  const limits = Number.isFinite(profile.maxGroundSpeedMps)
    ? `Limits: ground speed ${profile.maxGroundSpeedMps} m/s (≈ ${(profile.maxGroundSpeedMps * 1.943844).toFixed(0)} kt), vertical ${profile.maxVerticalSpeedMps} m/s, turn rate θ ${profile.maxTurnRateDps}°/s (a full circle in ${(360 / profile.maxTurnRateDps).toFixed(0)} s), acceleration ${profile.maxHorizontalAccelMps2} m/s² (${(profile.maxHorizontalAccelMps2 / 9.80665).toFixed(1)} g). Rates are judged over at least 1 s so sensor noise on high-rate data is not mistaken for motion.`
    : 'No limits: repairs are straight vectors between the real points either side.'
  return (
    <>
      <label className={`num-field preset-field${isAuto ? ' is-auto' : ''}`}>
        <span className="preset-label">motion profile<HelpTip label="motion profile" text={`The physical envelope a repair must stay inside; a fill or reconstruction that would need faster, steeper or harder motion is refused and reported instead of invented. ${limits}`} />{isAuto && <WandIcon title="Auto-selected from this dataset's platform" />}</span>
        <select value={value} onChange={(event) => onChange(event.target.value as MotionProfileId)}>{MOTION_PROFILE_IDS.map((id) => <option key={id} value={id}>{MOTION_PROFILES[id].label}{id === suggested ? ' (platform)' : ''}</option>)}</select>
      </label>
      <p className="muted small">{profile.description}</p>
    </>
  )
}
function TextField({ label, value, placeholder, onChange }: { label: string; value: string; placeholder?: string; onChange: (value: string) => void }) { return <label className="num-field"><span>{label}</span><input type="text" className="wide-field" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /></label> }
