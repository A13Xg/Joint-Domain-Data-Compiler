import { haversineMeters, type TrackPoint } from '../model'
import { characteristicSpeedMps, medianSampleIntervalMs } from './cadence'

export type OutlierChannel = 'position' | 'elevation' | 'speed'

export interface OutlierConfig {
  windowSize: number
  scoreThreshold: number
  minPositionScaleMeters: number
  minElevationScaleMeters: number
  minSpeedScaleMps: number
  /**
   * Channels allowed to flag a point. Omitted means all three.
   *
   * `channelByIndex` reports only the channel with the *highest* score, so it
   * cannot be used to filter after the fact: a point whose speed residual
   * dominates may also have broken the position threshold, and dropping it
   * from a position-only selection on that basis would be wrong in both
   * directions. Restricting the channels here scores the subset directly.
   */
  channels?: readonly OutlierChannel[]
  /** Peel-and-rescore pass cap; 1 reproduces a single-pass scan. Defaults to `DEFAULT_OUTLIER_MAX_PASSES`. */
  maxPasses?: number
}

export interface OutlierResult {
  flaggedIndices: number[]
  scoreByIndex: Map<number, number>
  /** Which channel produced the point's score, for drill-down labels. */
  channelByIndex: Map<number, OutlierChannel>
  /**
   * Every channel that exceeded the threshold for the point. A repair refits
   * only these: an elevation spike gets a new elevation, not a new position.
   */
  channelsByIndex: Map<number, OutlierChannel[]>
  /** Detection passes run (1 = nothing needed peeling). */
  passes: number
  /** The pass cap was reached with points still over the threshold; those are all flagged. */
  capped: boolean
}

export const ALL_OUTLIER_CHANNELS: readonly OutlierChannel[] = ['position', 'elevation', 'speed']

/** Scales a median absolute deviation to a standard-deviation equivalent for normally distributed data. */
const MAD_TO_SIGMA = 1.4826

function median(sorted: readonly number[]): number {
  if (sorted.length === 0) return 0
  const mid = sorted.length / 2
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : sorted[Math.floor(mid)] ?? 0
}

/**
 * Median absolute deviation.
 *
 * The deviations must be re-sorted before their median is taken: deviations computed over an
 * already-sorted input are V-shaped, so indexing their midpoint without sorting returns the
 * series minimum (usually 0) rather than the median.
 */
export function medianAbsoluteDeviation(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const center = median(sorted)
  const deviations = sorted.map((value) => Math.abs(value - center)).sort((left, right) => left - right)
  return median(deviations)
}

/**
 * Median of an unsorted series.
 *
 * The window predictor uses a median rather than a mean so that the very point under test —
 * or another spike sharing its window — cannot drag the prediction toward itself and mask the
 * anomaly, or smear it across the neighbours.
 */
function medianOf(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined
  return median([...values].sort((left, right) => left - right))
}

/** True for a point already synthesized by another operation (a gap fill or a repair), rather than measured. */
export function isSynthesized(point: TrackPoint): boolean {
  const flags = point.provenance?.qualityFlags
  return flags !== undefined && (flags.includes('interpolated') || flags.includes('notional'))
}

/** Robust scale for a residual series, floored so sub-noise residuals can't be amplified. */
function robustScale(residuals: readonly number[], floor: number): number {
  const finite = residuals.filter((value) => Number.isFinite(value))
  return Math.max(medianAbsoluteDeviation(finite) * MAD_TO_SIGMA, floor)
}

/**
 * Estimates the position-channel floor a *legitimate*, sustained turn at
 * `turnRateDps` produces under this detector's own window-median-vs-chord
 * math (see the position residual computed below), by running that same
 * math against a synthetic planar arc at the track's own characteristic
 * speed and sample cadence rather than deriving it in closed form — the
 * discrete median-of-window geometry does not reduce to a clean formula at
 * the turn rates real platforms use, and an approximation risks being wrong
 * in either direction. A MAD-derived scale cannot catch this on its own:
 * residuals across a steady turn are large but nearly constant sample to
 * sample, so their local scatter (what MAD measures) stays near zero even
 * though the absolute deviation from the backward/forward chord is not —
 * every point in the turn ends up scoring as an outlier. A straight track,
 * or one whose speed or cadence isn't known, returns 0 and leaves the
 * caller's own floor in charge.
 */
export function estimateTurnPositionFloorMeters(
  characteristicSpeedMps: number,
  turnRateDps: number,
  windowSize: number,
  sampleIntervalSeconds: number,
): number {
  if (!Number.isFinite(turnRateDps) || turnRateDps <= 0) return 0
  if (!(characteristicSpeedMps > 0) || !(sampleIntervalSeconds > 0) || windowSize < 1) return 0

  const omega = turnRateDps * Math.PI / 180
  const n = windowSize * 2 + 3
  const center = windowSize + 1
  const xs: number[] = []
  const ys: number[] = []
  let x = 0
  let y = 0
  let heading = 0
  for (let i = 0; i < n; i++) {
    xs.push(x)
    ys.push(y)
    heading += omega * sampleIntervalSeconds
    x += characteristicSpeedMps * sampleIntervalSeconds * Math.cos(heading)
    y += characteristicSpeedMps * sampleIntervalSeconds * Math.sin(heading)
  }

  const backX = median([...xs.slice(center - windowSize, center)].sort((a, b) => a - b))
  const backY = median([...ys.slice(center - windowSize, center)].sort((a, b) => a - b))
  const fwdX = median([...xs.slice(center + 1, center + windowSize + 1)].sort((a, b) => a - b))
  const fwdY = median([...ys.slice(center + 1, center + windowSize + 1)].sort((a, b) => a - b))
  const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by)
  const toBack = dist(xs[center]!, ys[center]!, backX, backY)
  const toFwd = dist(xs[center]!, ys[center]!, fwdX, fwdY)
  const chord = dist(backX, backY, fwdX, fwdY)
  return Math.max(0, (toBack + toFwd - chord) / 2)
}

/**
 * The smallest step a channel can actually resolve, estimated as the median gap
 * between its consecutive distinct values. Returns 0 for a channel that is not
 * quantized, which leaves the caller's own floor in charge.
 *
 * Altimeters quantize. A recorder reporting GPS altitude in 4 ft steps puts
 * every sample on a 1.219 m grid, so across a short window most residuals are
 * exactly zero, the median absolute deviation collapses to zero, and
 * `robustScale` silently degenerates into the configured floor — turning a
 * "3 sigma" test into a fixed 3 m bar that sits *inside* the sensor's own
 * resolution, at 2.46 quantization steps. A residual smaller than one step is
 * not evidence of anything, so the step is a lower bound on any honest scale.
 * On a continuous channel the MAD is far above the step and this changes
 * nothing.
 */
function quantizationStep(values: readonly number[]): number {
  const distinct = Array.from(new Set(values.filter((value) => Number.isFinite(value)))).sort((left, right) => left - right)
  if (distinct.length < 2) return 0
  const gaps: number[] = []
  for (let index = 1; index < distinct.length; index++) gaps.push(distinct[index]! - distinct[index - 1]!)
  return median(gaps.sort((left, right) => left - right))
}

/** Default cap on peel-and-rescore passes. A burst of k bad samples needs at most k passes. */
export const DEFAULT_OUTLIER_MAX_PASSES = 25


interface PointResiduals { position: number; elevation?: number; speed?: number }
interface ChannelScales { position: number; elevation: number; speed: number }

function recordedSpeed(point: TrackPoint): number | undefined {
  const value = point.ext?.ground_speed_mps ?? point.ext?.speed_mps
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function hasUsableCoordinates(point: TrackPoint): boolean {
  return Number.isFinite(point.lat) && Number.isFinite(point.lon) && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180
}

/** Shortest signed longitude difference, so window medians are taken across the antimeridian rather than through 0°. */
function lonDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}

/**
 * Departure of `value` from what its two window medians predict, robust to a
 * level shift.
 *
 * The midpoint of the medians is the prediction for a ramp. At a *step* — an
 * altimeter re-datum, a speed change between two steady legs — the points on
 * either edge sit on one side's level and half a step from the midpoint, so
 * the plain midpoint test convicts them; deleting them only moves the edge one
 * sample along, and the next scan convicts the new edge. That was the
 * drop → re-scan → drop walk. A value matching either side is consistent with
 * a step, so the residual is the smallest of the three departures, and a value
 * outside both sides keeps its full distance from the nearer one.
 */
function sidedResidual(value: number, back: number, forward: number, predicted = (back + forward) / 2): number {
  const low = Math.min(back, forward)
  const high = Math.max(back, forward)
  if (value > high) return value - high
  if (value < low) return value - low
  const candidates = [value - predicted, value - back, value - forward]
  return candidates.reduce((best, item) => (Math.abs(item) < Math.abs(best) ? item : best))
}

/**
 * Where between its two window medians a point should sit, in time: 0.5 on an
 * evenly sampled track, skewed when one side spans a hole. Index windows
 * either side of a dropped block cover very different time spans, so on a
 * climb the plain midpoint was biased toward the long side and the points
 * next to the hole were convicted on the next scan; a removal then moved the
 * hole one sample and the scan after convicted the next pair.
 */
function timeFraction(point: TrackPoint, backward: readonly TrackPoint[], forward: readonly TrackPoint[]): number {
  if (point.time === undefined) return 0.5
  const backTime = definedMedian(backward.map((item) => item.time))
  const fwdTime = definedMedian(forward.map((item) => item.time))
  if (backTime === undefined || fwdTime === undefined || fwdTime <= backTime) return 0.5
  return Math.min(1, Math.max(0, (point.time - backTime) / (fwdTime - backTime)))
}

function definedMedian(values: readonly (number | undefined)[]): number | undefined {
  return medianOf(values.filter((value): value is number => value !== undefined && Number.isFinite(value)))
}

/**
 * Mutable view of the track the detector iterates on. `points` starts as the
 * input; a point set aside is replaced by its neighbours' prediction, which is
 * what a reconstruction would write there — so later passes judge the
 * neighbours against the track as it will look after the repair, without the
 * window-stretching a removal would cause (stretching made legitimate climbs
 * and turns look worse with every pass and eroded them away).
 */
class DetectorState {
  readonly points: TrackPoint[]
  /** legs[k]: ground speed from seq[k-1] to seq[k]. */
  readonly legs: (number | undefined)[]
  /** legResidual[k]: legs[k] against the median legs either side of it. */
  readonly legResidual: (number | undefined)[]
  readonly recordedResidual: (number | undefined)[]
  readonly seq: readonly number[]
  readonly window: number

  constructor(source: readonly TrackPoint[], seq: readonly number[], window: number) {
    this.seq = seq
    this.window = window
    this.points = [...source]
    this.legs = new Array<number | undefined>(seq.length)
    this.legResidual = new Array<number | undefined>(seq.length)
    this.recordedResidual = new Array<number | undefined>(seq.length)
    this.refreshLegs(0, seq.length - 1)
    this.refreshSpeedResiduals(0, seq.length - 1)
  }

  at(k: number): TrackPoint { return this.points[this.seq[k]!]! }

  refreshLegs(from: number, to: number): void {
    for (let k = Math.max(1, from); k <= Math.min(this.seq.length - 1, to); k++) {
      const a = this.at(k - 1)
      const b = this.at(k)
      this.legs[k] = a.time === undefined || b.time === undefined || b.time <= a.time
        ? undefined
        : haversineMeters(a.lat, a.lon, b.lat, b.lon) * 1000 / (b.time - a.time)
    }
  }

  refreshSpeedResiduals(from: number, to: number): void {
    const last = this.seq.length - 1
    for (let k = Math.max(0, from); k <= Math.min(last, to); k++) {
      const lo = Math.max(0, k - this.window)
      const hi = Math.min(last, k + this.window)
      const leg = this.legs[k]
      const back = definedMedian(this.legs.slice(lo, k))
      const fwd = definedMedian(this.legs.slice(k + 1, hi + 1))
      this.legResidual[k] = leg === undefined
        ? undefined
        : back !== undefined && fwd !== undefined ? sidedResidual(leg, back, fwd) : leg - (back ?? fwd ?? leg)
      const recorded = recordedSpeed(this.at(k))
      if (recorded === undefined) { this.recordedResidual[k] = undefined; continue }
      const backRec = definedMedian(this.seq.slice(lo, k).map((index) => recordedSpeed(this.points[index]!)))
      const fwdRec = definedMedian(this.seq.slice(k + 1, hi + 1).map((index) => recordedSpeed(this.points[index]!)))
      this.recordedResidual[k] = backRec !== undefined && fwdRec !== undefined ? sidedResidual(recorded, backRec, fwdRec) : undefined
    }
  }

  /**
   * Speed residual charged to the point at `k`.
   *
   * A recorded speed channel is judged on its own values. A derived speed lives
   * on the *legs* either side of the point, and a displaced sample X between
   * good A and D spoils both A→X and X→D. Charging a point only the smaller of
   * its two leg residuals convicts X (both legs bad) and acquits A and D (one
   * good leg each); the backward difference this replaced charged X→D to D, so
   * D was flagged with X, and dropping both left a hole the next scan flagged.
   */
  speedResidual(k: number): number | undefined {
    const recorded = this.recordedResidual[k]
    if (recorded !== undefined) return recorded
    const into = this.legResidual[k]
    const out = k + 1 < this.seq.length ? this.legResidual[k + 1] : undefined
    if (into !== undefined && out !== undefined) return Math.abs(into) < Math.abs(out) ? into : out
    return into ?? out
  }

  /** Backward/forward window members of position `k` (shrinking at the ends of the track). */
  windows(k: number): { backward: TrackPoint[]; forward: TrackPoint[] } {
    const lo = Math.max(0, k - this.window)
    const hi = Math.min(this.seq.length - 1, k + this.window)
    const backward: TrackPoint[] = []
    const forward: TrackPoint[] = []
    for (let j = lo; j < k; j++) backward.push(this.at(j))
    for (let j = k + 1; j <= hi; j++) forward.push(this.at(j))
    return { backward, forward }
  }

  /** Neighbour prediction for position `k`: the midpoint of the window medians (or an end extrapolation). */
  predict(k: number): TrackPoint {
    const point = this.at(k)
    const { backward, forward } = this.windows(k)
    if (backward.length > 0 && forward.length > 0) {
      const f = timeFraction(point, backward, forward)
      const backLat = medianOf(backward.map((item) => item.lat))!
      const fwdLat = medianOf(forward.map((item) => item.lat))!
      const backLon = medianOf(backward.map((item) => lonDelta(point.lon, item.lon)))!
      const fwdLon = medianOf(forward.map((item) => lonDelta(point.lon, item.lon)))!
      const lon = point.lon + backLon + (fwdLon - backLon) * f
      const backEle = definedMedian(backward.map((item) => item.ele))
      const fwdEle = definedMedian(forward.map((item) => item.ele))
      return {
        ...point,
        lat: backLat + (fwdLat - backLat) * f,
        lon: ((lon + 540) % 360) - 180,
        ele: backEle !== undefined && fwdEle !== undefined ? backEle + (fwdEle - backEle) * f : point.ele,
      }
    }
    const near = forward.length > 0 ? forward : [...backward].reverse()
    return near[0] ? { ...point, lat: near[0].lat, lon: near[0].lon, ele: near[0].ele ?? point.ele } : point
  }

  /**
   * Residuals for the point at sequence position `k`.
   *
   * Interior points use the backward/forward window medians, shrinking at the
   * ends of the track rather than skipping them. The two end points have no
   * second side, so they are compared against a straight-line extrapolation from
   * up to three nearest neighbours — previously the first and last `window`
   * samples were never scored at all, and a spike there could never be repaired
   * while its good neighbour was re-flagged on every scan.
   */
  residuals(k: number): PointResiduals | null {
    const point = this.at(k)
    const { backward, forward } = this.windows(k)
    if (backward.length > 0 && forward.length > 0) {
      const backLat = medianOf(backward.map((item) => item.lat))!
      const backLon = point.lon + medianOf(backward.map((item) => lonDelta(point.lon, item.lon)))!
      const fwdLat = medianOf(forward.map((item) => item.lat))!
      const fwdLon = point.lon + medianOf(forward.map((item) => lonDelta(point.lon, item.lon)))!
      const toBackward = haversineMeters(point.lat, point.lon, backLat, backLon)
      const toForward = haversineMeters(point.lat, point.lon, fwdLat, fwdLon)
      const chord = haversineMeters(backLat, backLon, fwdLat, fwdLon)
      const backEle = definedMedian(backward.map((item) => item.ele))
      const fwdEle = definedMedian(forward.map((item) => item.ele))
      const fraction = timeFraction(point, backward, forward)
      return {
        // Excess path length over the direct chord: zero on the chord, growing with off-track offset.
        position: Math.max(0, (toBackward + toForward - chord) / 2),
        elevation: point.ele !== undefined && backEle !== undefined && fwdEle !== undefined
          ? sidedResidual(point.ele, backEle, fwdEle, backEle + (fwdEle - backEle) * fraction)
          : undefined,
        speed: this.speedResidual(k),
      }
    }

    const near = forward.length > 0 ? forward : [...backward].reverse()
    if (near.length < 2) return null
    // Three neighbouring samples allow a curved trend at either endpoint.
    // Linear extrapolation alone mistakes a smooth turn for a displaced point.
    // Use actual time spacing when it is well-conditioned; a degenerate or
    // very uneven time grid cannot support an honest endpoint prediction.
    const neighbours = near.slice(0, 3)
    const timed = point.time !== undefined && Number.isFinite(point.time)
      && neighbours.every((item) => item.time !== undefined && Number.isFinite(item.time))
    const offsets = timed
      ? neighbours.map((item) => item.time! - point.time!)
      : neighbours.map((_, index) => index + 1)
    if (offsets.some((offset) => offset === 0) || new Set(offsets).size !== offsets.length) return null
    const weights = offsets.map((_, i) => offsets.reduce((weight, other, j) =>
      i === j ? weight : weight * (-other / (offsets[i]! - other)), 1))
    if (weights.some((weight) => !Number.isFinite(weight) || Math.abs(weight) > 20)) return null
    const noise = Math.sqrt(1 + weights.reduce((sum, weight) => sum + weight * weight, 0))
    const a = neighbours[0]!
    const weighted = (value: (item: TrackPoint) => number) =>
      neighbours.reduce((sum, item, index) => sum + value(item) * weights[index]!, 0)
    const predictedLat = weighted((item) => item.lat)
    const predictedLon = a.lon + weighted((item) => lonDelta(a.lon, item.lon))
    const hasElevation = point.ele !== undefined && Number.isFinite(point.ele)
      && neighbours.every((item) => item.ele !== undefined && Number.isFinite(item.ele))
    return {
      position: haversineMeters(point.lat, point.lon, predictedLat, predictedLon) / noise,
      elevation: hasElevation ? (point.ele! - weighted((item) => item.ele!)) / noise : undefined,
      speed: this.speedResidual(k),
    }
  }
}

/**
 * Flags points that break their local trend in position, elevation, or ground speed.
 *
 * Each channel's residual is the point's departure from what its neighbours predict — for
 * position, the offset from the chord joining the backward and forward window medians; for
 * elevation, the gap from the midpoint of those two window medians; for derived speed, the
 * smaller of its two adjacent legs' departures. A steady climb, a constant-rate acceleration,
 * or a smooth turn all predict their own midpoint, so they produce near-zero residuals and are
 * not outliers. Residuals are normalised by a robust (MAD-derived) scale per channel and
 * compared against a z-score threshold; a point is flagged when any single channel exceeds it.
 *
 * Detection iterates to a fixed point so one repair and one re-scan agree. Each pass takes the
 * single worst point from every run of adjacent over-threshold points, replaces it with its
 * neighbours' prediction (what a reconstruction would write there), and re-scores only the
 * neighbourhood that changed. Clustered spikes mask each other inside a shared window, so a
 * single pass used to report only the most obvious member; repairing it then revealed the next
 * "at the same spot". The channel scales are fixed on the first pass, so the iteration can never
 * tighten the test for the points that remain. A pass cap bounds the work; hitting it flags every
 * point still over the threshold and sets `capped`.
 *
 * This is deliberately separate from detectQualityEvents' `elevation-spike` rule, which is a
 * single-sample reversal test over one channel feeding the map/chart event markers.
 */
export function detectOutliers(points: readonly TrackPoint[], config: OutlierConfig): OutlierResult {
  const flaggedIndices: number[] = []
  const scoreByIndex = new Map<number, number>()
  const channelByIndex = new Map<number, OutlierChannel>()
  const channelsByIndex = new Map<number, OutlierChannel[]>()
  const empty = (): OutlierResult => ({ flaggedIndices, scoreByIndex, channelByIndex, channelsByIndex, passes: 0, capped: false })

  const window = Math.max(1, Math.floor(config.windowSize))
  if (points.length < window * 2 + 1) return empty()
  const allowed = new Set<OutlierChannel>(config.channels ?? ALL_OUTLIER_CHANNELS)
  const maxPasses = Math.max(1, Math.floor(config.maxPasses ?? DEFAULT_OUTLIER_MAX_PASSES))

  // Points with unusable coordinates neither score nor serve as anyone's neighbour: a NaN in a
  // window median poisons every point it touches. Drop invalid coordinates repairs them.
  const seq: number[] = []
  for (let index = 0; index < points.length; index++) if (hasUsableCoordinates(points[index]!)) seq.push(index)
  if (seq.length < 3) return empty()
  const state = new DetectorState(points, seq, window)

  // A point already marked interpolated or notional is a synthesized fit, not a measurement —
  // judging it would score the fit's own small residual as a fresh anomaly. It still serves as
  // its real neighbours' window member; it just cannot be flagged itself.
  const eligible = (k: number) => !isSynthesized(points[seq[k]!]!)

  const residualByPosition = new Map<number, PointResiduals>()
  for (let k = 0; k < seq.length; k++) {
    if (!eligible(k)) continue
    const residuals = state.residuals(k)
    if (residuals) residualByPosition.set(k, residuals)
  }
  const all = [...residualByPosition.values()]
  const elevationValues = points.map((point) => point.ele).filter((value): value is number => value !== undefined)
  const scales: ChannelScales = {
    position: robustScale(all.map((item) => item.position), config.minPositionScaleMeters),
    // Elevation arrives pre-quantized from the instrument, so its floor also comes from the data.
    elevation: Math.max(
      robustScale(all.map((item) => item.elevation).filter((value): value is number => value !== undefined), config.minElevationScaleMeters),
      quantizationStep(elevationValues),
    ),
    // Scale from the raw per-leg residuals, not the per-point minimum: taking the smaller of two
    // legs suppresses exactly the scatter MAD measures, which collapsed the scale to its floor.
    speed: robustScale([
      ...state.legResidual.filter((value): value is number => value !== undefined),
      ...state.recordedResidual.filter((value): value is number => value !== undefined),
    ], config.minSpeedScaleMps),
  }

  const score = new Map<number, number>()
  const scoreAt = (k: number, residuals: PointResiduals) => {
    const index = seq[k]!
    const scores: [OutlierChannel, number][] = []
    if (allowed.has('position')) scores.push(['position', Math.abs(residuals.position) / scales.position])
    if (allowed.has('elevation') && residuals.elevation !== undefined) scores.push(['elevation', Math.abs(residuals.elevation) / scales.elevation])
    if (allowed.has('speed') && residuals.speed !== undefined) scores.push(['speed', Math.abs(residuals.speed) / scales.speed])
    let channel: OutlierChannel = scores[0]?.[0] ?? 'position'
    let best = 0
    for (const [name, value] of scores) if (value > best) { best = value; channel = name }
    score.set(k, best)
    scoreByIndex.set(index, best)
    channelByIndex.set(index, channel)
    channelsByIndex.set(index, scores.filter(([, value]) => value > config.scoreThreshold).map(([name]) => name))
  }
  for (const [k, residuals] of residualByPosition) scoreAt(k, residuals)

  const setAside = new Set<number>()
  let passes = 0
  let capped = false
  for (;;) {
    passes++
    const over = [...score.keys()].filter((k) => !setAside.has(k) && score.get(k)! > config.scoreThreshold).sort((a, b) => a - b)
    if (over.length === 0) break
    if (passes >= maxPasses) {
      // Out of passes: report everything still over the line rather than pretend it converged.
      for (const k of over) setAside.add(k)
      capped = true
      break
    }

    // Worst point of each run of adjacent over-threshold points.
    const worst: number[] = []
    let runBest = -1
    for (let i = 0; i < over.length; i++) {
      const k = over[i]!
      if (runBest < 0 || score.get(k)! > score.get(runBest)!) runBest = k
      const next = over[i + 1]
      if (next === undefined || next !== k + 1) { worst.push(runBest); runBest = -1 }
    }

    for (const k of worst) {
      setAside.add(k)
      state.points[seq[k]!] = state.predict(k)
    }
    // Re-score the neighbourhood of every replaced point. A leg is shared by two points and a
    // leg residual reaches `window` legs further, hence the margins.
    const reach = window + 2
    const dirty = new Set<number>()
    for (const k of worst) {
      state.refreshLegs(k, k + 1)
      state.refreshSpeedResiduals(k - window - 1, k + window + 1)
      for (let j = Math.max(0, k - reach); j <= Math.min(seq.length - 1, k + reach); j++) dirty.add(j)
    }
    for (const k of dirty) {
      if (setAside.has(k) || !eligible(k)) continue
      const residuals = state.residuals(k)
      if (residuals) scoreAt(k, residuals)
    }
  }

  for (const index of [...setAside].map((k) => seq[k]!).sort((a, b) => a - b)) flaggedIndices.push(index)
  return { flaggedIndices, scoreByIndex, channelByIndex, channelsByIndex, passes, capped }
}

/**
 * The position-channel noise floor for a track, widened to cover a legitimate
 * sustained turn at `turnRateDps`.
 *
 * One function for both the Track Health scan and the drop-outliers operation,
 * so what the scan reports and what the repair acts on cannot disagree. The
 * speed input is the track's p95 in-motion speed capped at the platform's
 * ceiling — never its maximum, which a single spike sets (see
 * `characteristicSpeedMps`).
 */
export function turnAwarePositionFloor(
  points: readonly TrackPoint[],
  baseFloorMeters: number,
  turnRateDps: number,
  windowSize: number,
  speedCeilingMps = Number.POSITIVE_INFINITY,
): number {
  const intervalMs = medianSampleIntervalMs(points)
  if (intervalMs === null) return baseFloorMeters
  const speed = characteristicSpeedMps(points, speedCeilingMps)
  if (speed === null || speed <= 0) return baseFloorMeters
  return Math.max(baseFloorMeters, estimateTurnPositionFloorMeters(speed, turnRateDps, windowSize, intervalMs / 1000))
}
