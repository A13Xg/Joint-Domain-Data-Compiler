// Three progressive presets (plus Custom) for every threshold a transform
// takes, derived from the dataset's platform and the track's own cadence and
// step length — so "Moderate" for a 10 Hz fighter track and for a 1/30 Hz
// walker are both sensible, and the auto-suggested tier is the one a
// cycle-free repair needs (e.g. Fill gaps' suggested threshold is exactly the
// gap Track Health grades against).
//
// Values are in the units the Transform tab shows (seconds, metres, Hz…),
// not necessarily the operation's parameter units; the panel converts.

import type { TrackPoint } from '../model'
import { medianSampleIntervalMs, medianStepMeters } from '../quality/cadence'
import { PLATFORMS, type PlatformId } from './platforms'

export type TierId = 'low' | 'mid' | 'high'

export interface PresetTier {
  id: TierId
  label: string
  value: number
}

export interface ParamPreset {
  label: string
  /** Unit suffix shown after the value. */
  unit: string
  tiers: readonly [PresetTier, PresetTier, PresetTier]
  /** The tier auto-detection recommends for this track. */
  suggested: TierId
  /** Why that tier, for the wand tooltip. */
  reason: string
  /** Verbose hover text: what the number means, with worked examples. */
  help: string
  min: number
  max?: number
  integer?: boolean
}

export type PresetKey =
  | 'dejitter.epsilonMs'
  | 'outlier.window' | 'outlier.sigma' | 'outlier.context'
  | 'median.window' | 'ema.alpha' | 'hampel.window' | 'hampel.sigma'
  | 'smooth.window'
  | 'dedupe.tolerance' | 'decimate.factor' | 'simplify.epsilon'
  | 'round.coordinate' | 'round.elevation' | 'round.channel'
  | 'resample.rate' | 'resample.maxGap'
  | 'distance.interval'
  | 'fill.threshold' | 'fill.interval' | 'fill.context'

/** Two significant figures, so a derived value reads as a preset rather than a measurement. */
function nice(value: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  const magnitude = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 1)
  return Math.round(value / magnitude) * magnitude
}

function tiers(labels: readonly [string, string, string], values: readonly [number, number, number]): readonly [PresetTier, PresetTier, PresetTier] {
  return [
    { id: 'low', label: labels[0], value: values[0] },
    { id: 'mid', label: labels[1], value: values[1] },
    { id: 'high', label: labels[2], value: values[2] },
  ]
}

/** Per-platform position noise (m) used to scale distance tolerances. */
const POSITION_NOISE_M: Record<PlatformId, number> = {
  person: 1, ground: 2, marine: 3, 'fast-air': 5, 'slow-air': 5, rotary: 3, unconstrained: 2,
}

export interface PresetContext {
  platform: PlatformId
  /** Median sample interval, seconds. */
  cadenceS: number | null
  /** Median step between samples, metres. */
  stepM: number | null
}

export function presetContext(platform: PlatformId, points: readonly TrackPoint[]): PresetContext {
  const cadenceMs = medianSampleIntervalMs(points)
  return { platform, cadenceS: cadenceMs === null ? null : cadenceMs / 1000, stepM: medianStepMeters(points) }
}

/** Every preset for one dataset. Cheap; recompute when the dataset or platform changes. */
export function transformPresets(context: PresetContext): Record<PresetKey, ParamPreset> {
  const platform = PLATFORMS[context.platform]
  const c = context.cadenceS
  const cadenceText = c === null ? 'no timestamps' : `median Δt ${formatSeconds(c)}`
  const noise = POSITION_NOISE_M[context.platform]
  const allowedGapS = Number.isFinite(platform.allowedGapMs) ? platform.allowedGapMs / 1000 : null
  // The gap Track Health grades against: the larger of the platform allowance and 3 × Δt.
  const scanGapS = c === null ? (allowedGapS ?? 10) : Math.max(allowedGapS ?? 10 * c, 3 * c)
  const step = context.stepM

  const simplifyByPlatform: Record<PlatformId, [number, number, number]> = {
    person: [1, 3, 10], ground: [2, 5, 15], marine: [5, 10, 30], 'fast-air': [5, 15, 50],
    'slow-air': [5, 15, 50], rotary: [2, 5, 15], unconstrained: [1, 5, 20],
  }
  const decimateTarget = c !== null && c < 1 ? Math.round(1 / c) : 2

  return {
    'dejitter.epsilonMs': {
      label: 'ε (ms)', unit: 'ms', min: 0.001,
      tiers: tiers(['Fine', 'Moderate', 'Coarse'], [1, 10, 100]),
      suggested: c !== null && c < 0.5 ? 'low' : 'mid',
      reason: c === null ? 'Default spacing' : `Small next to the ${cadenceText}, so a nudged sample never overtakes its successor`,
      help: 'ε (epsilon) is the minimum spacing forced between two timestamps that were equal or ran backwards. Nudge moves the later one to previous + ε. Example: two samples both stamped 12:00:00.000 with ε = 10 ms become …00.000 and …00.010. Keep ε well under the sample interval: at 10 Hz (Δt = 100 ms) anything over ~20 ms starts to distort timing.',
    },
    'outlier.window': {
      label: 'window', unit: 'samples', min: 1, integer: true,
      tiers: tiers(['Narrow', 'Moderate', 'Wide'], [3, 5, 9]),
      suggested: 'mid',
      reason: 'Matches the Track Health scan, so the repair acts on exactly what the scan reports',
      help: 'Samples on each side used to predict where a point should be. A burst of k bad samples in a row needs a window of about 2k + 3 to be caught: 3 catches single spikes, 5 (the scan default) catches pairs, 9 catches runs of three. Wider windows also smooth over genuine short manoeuvres.',
    },
    'outlier.sigma': {
      label: 'σ threshold', unit: 'σ', min: 0.1,
      tiers: tiers(['Strict', 'Moderate', 'Relaxed'], [2.5, 3, 4]),
      suggested: 'mid',
      reason: 'Matches the Track Health scan threshold',
      help: 'σ (sigma) is a robust z-score: how many "typical deviations" (1.4826 × the median absolute deviation) a point sits from what its neighbours predict. 3σ ≈ a 1-in-370 event for well-behaved noise. Example: if the typical position wobble is 2 m, 3σ flags a point 6 m off the local path, 4σ only one 8 m off. Lower = more flags.',
    },
    'outlier.context': {
      label: 'context points', unit: 'points', min: 2, integer: true,
      tiers: tiers(['Few', 'Moderate', 'Many'], [2, 4, 8]),
      suggested: 'mid',
      reason: 'Enough real neighbours for a curved fit without reaching into the next manoeuvre',
      help: 'Real (measured, unflagged) points on each side used as knots for the replacement fit. 2 gives a straight line between the nearest good points; 4 lets the fit follow a turn going in and coming out; 8 follows longer curves but can be pulled by distant motion.',
    },
    'median.window': {
      label: 'window', unit: 'samples', min: 3, integer: true,
      tiers: tiers(['Small', 'Medium', 'Large'], [3, 5, 9]),
      suggested: 'mid', reason: 'Removes one- and two-sample spikes without flattening climbs',
      help: 'Each elevation becomes the median of this many samples centred on it. A median ignores spikes shorter than half the window: 5 removes spikes up to 2 samples long. Even values are widened by one so the window stays centred.',
    },
    'ema.alpha': {
      label: 'α', unit: '', min: 0.01, max: 0.99,
      tiers: tiers(['Light', 'Moderate', 'Heavy'], [0.5, 0.25, 0.1]),
      suggested: 'mid', reason: 'Balanced smoothing and lag',
      help: 'α (alpha) is how much of each new sample the running average takes: new = α·sample + (1 − α)·previous. α = 0.5 reacts within ~2 samples; 0.1 smooths heavily but lags a climb by ~10 samples (1 s at 10 Hz). Causal: it never looks ahead, so it always lags.',
    },
    'hampel.window': {
      label: 'window', unit: 'samples', min: 5, integer: true,
      tiers: tiers(['Small', 'Medium', 'Large'], [7, 11, 21]),
      suggested: 'mid', reason: 'Standard Hampel window',
      help: 'Samples (centred) used to compute the local median and spread that a point is judged against. Larger windows judge against a longer stretch of the climb or descent.',
    },
    'hampel.sigma': {
      label: 'σ threshold', unit: 'σ', min: 0.1,
      tiers: tiers(['Strict', 'Moderate', 'Relaxed'], [2, 3, 4]),
      suggested: 'mid', reason: 'Classic 3σ Hampel identifier',
      help: 'A point is replaced by the local median when it is more than this many robust deviations (1.4826 × MAD) from it. Example: altitude wobbling ±2 m with σ = 3 replaces values more than ~9 m off the local median.',
    },
    'smooth.window': {
      label: 'window', unit: 'samples', min: 2, integer: true,
      tiers: tiers(['Light', 'Moderate', 'Heavy'], [3, 5, 11]),
      suggested: 'mid', reason: c === null ? 'Default' : `≈ ${formatSeconds(5 * c)} of track at ${cadenceText}`,
      help: 'Moving average over this many samples, centred. At 10 Hz a window of 5 averages half a second of track; a window of 11 averages a full second and will round off the apex of a hard turn.',
    },
    'dedupe.tolerance': {
      label: 'tolerance', unit: 'm', min: 0,
      tiers: tiers(['Exact', 'Moderate', 'Relaxed'], [0, noise, nice(noise * 3)]),
      suggested: 'low',
      reason: 'Only exact repeats are removed unless you choose otherwise — dedupe ignores time, so a tolerance collapses genuine stops',
      help: `Consecutive points within this distance of the last kept point are removed. ${PLATFORMS[context.platform].label} position noise is about ${noise} m. Caution: dedupe ignores time — a vehicle parked for 30 minutes collapses to one point, and Track Health then sees a long gap there.`,
    },
    'decimate.factor': {
      label: 'factor', unit: '×', min: 2, integer: true,
      tiers: tiers(['Light', 'Moderate', 'Heavy'], [2, 5, 10]),
      suggested: decimateTarget >= 8 ? 'high' : decimateTarget >= 4 ? 'mid' : 'low',
      reason: c === null ? 'Default' : `Brings ${cadenceText} to about one sample per second`,
      help: 'Keep every Nth point (the last point is always kept). Factor 5 on 10 Hz data gives 2 Hz. Every decimation multiplies the sample interval, which can create gaps that Fill gaps would then try to refill — decimate after filling, not before.',
    },
    'simplify.epsilon': {
      label: 'ε', unit: 'm', min: 0.1,
      tiers: tiers(['Fine', 'Moderate', 'Coarse'], simplifyByPlatform[context.platform]),
      suggested: 'mid', reason: `Scaled to ${PLATFORMS[context.platform].label.toLowerCase()} manoeuvre size`,
      help: 'ε (epsilon) is the largest sideways error Douglas–Peucker may introduce: any point further than ε from the simplified line is kept. ε = 5 m keeps every bend wider than 5 m. Simplify ignores time, so long straight legs lose almost all their points and read as gaps afterwards.',
    },
    'round.coordinate': {
      label: 'coordinate decimals', unit: 'dp', min: 0, max: 15, integer: true,
      tiers: tiers(['Survey', 'GPS', 'Coarse'], [7, 6, 5]),
      suggested: 'mid', reason: 'Six decimals ≈ 0.11 m, already finer than GPS accuracy',
      help: 'Decimal places of latitude/longitude kept. 1° of latitude ≈ 111 km, so: 5 dp ≈ 1.1 m, 6 dp ≈ 0.11 m, 7 dp ≈ 1.1 cm. Rounding coarser than the platform moves can make consecutive points identical and zero their derived speed.',
    },
    'round.elevation': {
      label: 'elevation decimals', unit: 'dp', min: 0, max: 15, integer: true,
      tiers: tiers(['Fine', 'Moderate', 'Coarse'], [2, 1, 0]),
      suggested: 'low', reason: 'Centimetres — below any altimeter resolution',
      help: 'Decimal places of elevation (metres) kept. 2 dp = 1 cm, 1 dp = 10 cm, 0 dp = 1 m. A barometric altimeter in 4 ft steps resolves about 1.2 m, so 0 dp loses nothing for it.',
    },
    'round.channel': {
      label: 'channel decimals', unit: 'dp', min: 0, max: 15, integer: true,
      tiers: tiers(['Fine', 'Moderate', 'Coarse'], [4, 3, 2]),
      suggested: 'mid', reason: 'Three decimals suits m/s, degrees and seconds alike',
      help: 'Decimal places kept on every numeric channel (speed, heading, …). 3 dp on a heading is 0.001°; on a speed, 1 mm/s.',
    },
    'resample.rate': {
      label: 'rate', unit: 'Hz', min: 0.001, max: 1000,
      tiers: tiers(['Sparse', 'Native', 'Dense'], c === null ? [0.5, 1, 2] : [Math.max(0.001, Math.min(1000, nice(0.5 / c))), Math.max(0.001, Math.min(1000, 1 / c)), Math.max(0.001, Math.min(1000, nice(2 / c)))]),
      suggested: 'mid', reason: c === null ? 'Default 1 Hz' : `Native rate of this track (${cadenceText})`,
      help: 'Samples per second on the new grid. 1 Hz = one point per second; 10 Hz = every 100 ms. Above the native rate every extra point is interpolated (flagged interpolated, and therefore no longer checked for outliers) — repair outliers before resampling.',
    },
    'resample.maxGap': {
      label: 'max gap', unit: 's', min: 0.001,
      tiers: tiers(['Strict', 'Moderate', 'Relaxed'], [Math.max(0.001, nice(Math.min(scanGapS, c === null ? scanGapS / 3 : 3 * c))), scanGapS, nice(scanGapS * 3)]),
      suggested: 'mid', reason: `Same gap Track Health grades against for ${platform.label.toLowerCase()} (${formatSeconds(scanGapS)})`,
      help: 'Intervals longer than this are left empty instead of being bridged by straight-line interpolation. Keeping it equal to the Track Health gap threshold means the resample neither invents points across a reported gap nor leaves a hole the scan will not mention.',
    },
    'distance.interval': {
      label: 'interval', unit: 'm', min: 0.001,
      tiers: tiers(['Fine', 'Medium', 'Coarse'], step === null ? [5, 10, 25] : [Math.max(0.001, nice(step)), Math.max(0.001, nice(step * 3)), Math.max(0.001, nice(step * 10))]),
      suggested: 'low', reason: step === null ? 'Default' : `≈ the track's own median step (${step.toFixed(1)} m)`,
      help: 'Distance between output points along the path. Matching the native step keeps the point count about the same; 10 m on a 200 m/s jet (20 m/sample at 10 Hz) doubles the points, every one of them interpolated.',
    },
    'fill.threshold': {
      label: 'gap threshold', unit: 's', min: 0.001,
      tiers: tiers(['Tight', 'Moderate', 'Relaxed'], [Math.max(0.001, nice(c === null ? scanGapS / 3 : Math.min(3 * c, scanGapS))), scanGapS, nice(scanGapS * 3)]),
      suggested: 'mid',
      reason: `Exactly the gap Track Health grades against (${formatSeconds(scanGapS)}), so a fill clears what the scan reports and nothing else`,
      help: `An interval longer than this counts as a gap and is filled. ${platform.label} dropouts up to ${allowedGapS === null ? 'any length' : formatSeconds(allowedGapS)} are normal. A threshold below the Track Health gap fills dropouts the scan never complained about; one above it leaves reported gaps unfilled.`,
    },
    'fill.interval': {
      label: 'sample interval', unit: 's', min: 0.001,
      tiers: tiers(['Dense', 'Native', 'Sparse'], c === null ? [0.5, 1, 2] : [Math.max(0.001, nice(c / 2)), Math.max(0.001, c), Math.max(0.001, nice(c * 2))]),
      suggested: 'mid', reason: c === null ? 'Default 1 s' : `Native cadence (${cadenceText}), so filled stretches look like the rest of the track`,
      help: 'Spacing (Δt) of inserted points. Native cadence means a filled 10 s gap on 1 Hz data gets 9 points. Denser than native invents more points than the sensor ever produced.',
    },
    'fill.context': {
      label: 'context points', unit: 'points', min: 2, integer: true,
      tiers: tiers(['Few', 'Moderate', 'Many'], [2, 4, 8]),
      suggested: 'mid', reason: 'Matches the trajectory going into and out of the gap',
      help: 'Real points each side of the gap used as spline knots. 2 = straight line between the gap ends; 4 = matches the turn rate going in and coming out; 8 = follows longer curves.',
    },
  }
}

export function tierById(preset: ParamPreset, id: TierId): PresetTier {
  return preset.tiers.find((tier) => tier.id === id)!
}

/** The tier a value is, or is closest to (on a log scale, since presets are progressive). */
export function nearestTier(preset: ParamPreset, value: number): { tier: PresetTier; exact: boolean } {
  const exact = preset.tiers.find((tier) => Math.abs(tier.value - value) <= 1e-9 * Math.max(1, Math.abs(tier.value)))
  if (exact) return { tier: exact, exact: true }
  const distance = (tier: PresetTier) => tier.value > 0 && value > 0 ? Math.abs(Math.log(tier.value / value)) : Math.abs(tier.value - value)
  return { tier: [...preset.tiers].sort((a, b) => distance(a) - distance(b))[0]!, exact: false }
}

/** "Moderate ≈ 5 s", or for a typed value "Custom 7 s ≈ Moderate" — the form the report records. */
export function describeTier(preset: ParamPreset, value: number): string {
  const { tier, exact } = nearestTier(preset, value)
  const unit = preset.unit ? ` ${preset.unit}` : ''
  return exact ? `${tier.label} ≈ ${formatNumber(value)}${unit}` : `Custom ${formatNumber(value)}${unit} ≈ ${tier.label}`
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  return Math.abs(value) >= 100 ? value.toFixed(0) : String(Number(value.toPrecision(3)))
}

function formatSeconds(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`
  if (seconds < 120) return `${Number(seconds.toPrecision(3))} s`
  return `${(seconds / 60).toFixed(1)} min`
}
