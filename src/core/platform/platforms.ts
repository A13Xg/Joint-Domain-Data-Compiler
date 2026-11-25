// What kind of thing made this track.
//
// One choice per dataset that drives everything platform-dependent: the
// Track Health thresholds (a boat is not failed for never climbing through
// 1000 ft), the motion envelope gap filling and outlier repair are gated on,
// and the transform presets (a person's "small" dedupe tolerance is not a
// fighter's). Detection only *suggests*; the user confirms or changes it, and
// both the choice and whether it was auto-detected are kept with the dataset.

import type { TrackPoint } from '../model'
import { MOTION_PROFILES, type MotionProfileId } from '../operations/motionProfiles'
import { characteristicSpeedMps, quantileOf, segmentSpeeds } from '../quality/cadence'
import { DEFAULT_TRACK_HEALTH_CONFIG, type TrackHealthConfig } from '../quality/trackHealthConfig'

export type PlatformId = 'person' | 'ground' | 'marine' | 'fast-air' | 'slow-air' | 'rotary' | 'unconstrained'
export type PlatformSource = 'auto' | 'user'

export const PLATFORM_IDS: readonly PlatformId[] = ['person', 'ground', 'marine', 'fast-air', 'slow-air', 'rotary', 'unconstrained']

export interface Platform {
  id: PlatformId
  label: string
  /** One line for the picker. */
  description: string
  motionProfile: MotionProfileId
  /**
   * Longest dropout that is normal for the platform. A helicopter flying low
   * loses line of sight to terrain constantly; a fighter on an instrumented
   * range should not.
   */
  allowedGapMs: number
  health: {
    /** Takeoff → climb → landing grading applies. */
    altitudeProfile: boolean
    /** Under-way speed band; null switches the envelope check off. */
    speedEnvelope: { minMps: number; maxMps: number } | null
    /** Speed below which the platform is "not under way" (start/end trimming). */
    movingThresholdMps: number
    /** Holding position longer than this inside the radius is flagged; null switches the check off. */
    stagnant: { radiusMeters: number; maxDurationMs: number } | null
    span: { minMs: number; maxMs: number }
  }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const PLATFORMS: Record<PlatformId, Platform> = {
  person: {
    id: 'person',
    label: 'Person',
    description: 'On foot: walking pace, frequent stops, turns on the spot.',
    motionProfile: 'person',
    allowedGapMs: 30_000,
    health: {
      altitudeProfile: false,
      speedEnvelope: { minMps: 0.3, maxMps: 12 },
      movingThresholdMps: 0.5,
      stagnant: { radiusMeters: 25, maxDurationMs: 20 * MINUTE },
      span: { minMs: MINUTE, maxMs: 48 * HOUR },
    },
  },
  ground: {
    id: 'ground',
    label: 'Ground vehicle',
    description: 'Car, truck or tracked vehicle: road speeds, traffic stops, tight turns.',
    motionProfile: 'ground',
    allowedGapMs: 15_000,
    health: {
      altitudeProfile: false,
      speedEnvelope: { minMps: 0.5, maxMps: 100 },
      movingThresholdMps: 1,
      stagnant: { radiusMeters: 50, maxDurationMs: 15 * MINUTE },
      span: { minMs: MINUTE, maxMs: 48 * HOUR },
    },
  },
  marine: {
    id: 'marine',
    label: 'Boat',
    description: 'Surface vessel: slow turns, near-zero vertical motion, long holds at anchor.',
    motionProfile: 'marine',
    allowedGapMs: 60_000,
    health: {
      altitudeProfile: false,
      speedEnvelope: { minMps: 0.3, maxMps: 40 },
      movingThresholdMps: 0.5,
      stagnant: { radiusMeters: 100, maxDurationMs: 45 * MINUTE },
      span: { minMs: 5 * MINUTE, maxMs: 72 * HOUR },
    },
  },
  'fast-air': {
    id: 'fast-air',
    label: 'Fast plane (fighter)',
    description: 'Fighter/attack aircraft: up to Mach 2, high climb rates, hard turns.',
    motionProfile: 'aircraft',
    allowedGapMs: 5_000,
    health: {
      altitudeProfile: true,
      speedEnvelope: { minMps: DEFAULT_TRACK_HEALTH_CONFIG.speedEnvelope.minSpeedMps, maxMps: DEFAULT_TRACK_HEALTH_CONFIG.speedEnvelope.maxSpeedMps },
      movingThresholdMps: DEFAULT_TRACK_HEALTH_CONFIG.movementWindow.speedThresholdMps,
      stagnant: { radiusMeters: DEFAULT_TRACK_HEALTH_CONFIG.stagnant.radiusMeters, maxDurationMs: DEFAULT_TRACK_HEALTH_CONFIG.stagnant.maxDurationMs },
      span: { minMs: DEFAULT_TRACK_HEALTH_CONFIG.timeOrderSpan.minSpanMs, maxMs: DEFAULT_TRACK_HEALTH_CONFIG.timeOrderSpan.maxSpanMs },
    },
  },
  'slow-air': {
    id: 'slow-air',
    label: 'Slow plane (tanker / ISR)',
    description: 'Transport, tanker or ISR orbiter: up to Mach 0.9, gentle turns, long sorties.',
    motionProfile: 'slow-aircraft',
    allowedGapMs: 10_000,
    health: {
      altitudeProfile: true,
      speedEnvelope: { minMps: DEFAULT_TRACK_HEALTH_CONFIG.speedEnvelope.minSpeedMps, maxMps: 300 },
      movingThresholdMps: DEFAULT_TRACK_HEALTH_CONFIG.movementWindow.speedThresholdMps,
      // An ISR orbit is kilometres wide, so 0.25 mi for 5 min still means "parked".
      stagnant: { radiusMeters: 402.34, maxDurationMs: 5 * MINUTE },
      span: { minMs: 10 * MINUTE, maxMs: 24 * HOUR },
    },
  },
  rotary: {
    id: 'rotary',
    label: 'Helicopter',
    description: 'Rotary wing: low level, hover, very tight turns; longer dropouts from terrain masking are normal.',
    motionProfile: 'rotary',
    allowedGapMs: 45_000,
    health: {
      // Low-level flight never clears a 1000 ft floor, and a hover is not a landing.
      altitudeProfile: false,
      speedEnvelope: { minMps: 0, maxMps: 100 },
      movingThresholdMps: 2,
      stagnant: { radiusMeters: 100, maxDurationMs: 20 * MINUTE },
      span: { minMs: 5 * MINUTE, maxMs: 12 * HOUR },
    },
  },
  unconstrained: {
    id: 'unconstrained',
    label: 'Unconstrained',
    description: 'No platform assumptions: no speed envelope, no profile, no gap limit. Repairs use straight vectors.',
    motionProfile: 'unconstrained',
    allowedGapMs: Number.POSITIVE_INFINITY,
    health: {
      altitudeProfile: false,
      speedEnvelope: null,
      movingThresholdMps: DEFAULT_TRACK_HEALTH_CONFIG.movementWindow.speedThresholdMps,
      stagnant: null,
      span: { minMs: 0, maxMs: 7 * 24 * HOUR },
    },
  },
}

export function isPlatformId(value: unknown): value is PlatformId {
  return typeof value === 'string' && (PLATFORM_IDS as readonly string[]).includes(value)
}

/**
 * The Track Health config for a platform.
 *
 * Starts from the defaults so anything a platform does not speak to keeps
 * its historical value, then switches checks on/off and swaps thresholds.
 */
export function trackHealthConfigFor(platformId: PlatformId): TrackHealthConfig {
  const platform = PLATFORMS[platformId]
  const profile = MOTION_PROFILES[platform.motionProfile]
  const base = structuredClone(DEFAULT_TRACK_HEALTH_CONFIG)
  const envelope = platform.health.speedEnvelope
  return {
    ...base,
    altitudeProfile: { ...base.altitudeProfile, enabled: platform.health.altitudeProfile },
    speedEnvelope: envelope
      ? { ...base.speedEnvelope, enabled: true, minSpeedMps: envelope.minMps, maxSpeedMps: envelope.maxMps }
      : { ...base.speedEnvelope, enabled: false },
    timeOrderSpan: { minSpanMs: platform.health.span.minMs, maxSpanMs: platform.health.span.maxMs },
    outlier: {
      ...base.outlier,
      // An infinite turn rate would widen the floor to infinity and blind the check;
      // Unconstrained keeps the default turn allowance instead.
      turnRateDps: Number.isFinite(profile.maxTurnRateDps) ? profile.maxTurnRateDps : base.outlier.turnRateDps,
    },
    stagnant: platform.health.stagnant
      ? { enabled: true, radiusMeters: platform.health.stagnant.radiusMeters, maxDurationMs: platform.health.stagnant.maxDurationMs }
      : { ...base.stagnant, enabled: false },
    gaps: Number.isFinite(platform.allowedGapMs)
      ? { ...base.gaps, enabled: true, maxGapMs: platform.allowedGapMs }
      : { ...base.gaps, enabled: false },
    movementWindow: { ...base.movementWindow, speedThresholdMps: platform.health.movingThresholdMps },
  }
}

export interface PlatformGuess {
  platform: PlatformId
  /** 0–1. Below ~0.5 the dialog says so rather than presenting the guess as settled. */
  confidence: number
  /** Plain-language evidence for the wand tooltip. */
  reasons: string[]
}

/**
 * Suggests a platform from the track's own motion.
 *
 * Uses robust statistics only (p95 speed, p95 climb rate, height gained above
 * the start, share of slow samples while airborne), so one bad sample cannot
 * swing the guess. An untimed track has no speeds and falls back to
 * Unconstrained with low confidence.
 */
export function detectPlatform(points: readonly TrackPoint[]): PlatformGuess {
  const speeds = segmentSpeeds(points)
  const p95 = characteristicSpeedMps(points)
  if (speeds.length < 3 || p95 === null) {
    return { platform: 'unconstrained', confidence: 0.2, reasons: ['Too few timed samples to measure speed'] }
  }

  const elevations = points.map((point) => point.ele).filter((value): value is number => value !== undefined && Number.isFinite(value))
  const startEle = quantileOf(elevations.slice(0, 10), 0.5)
  const highEle = quantileOf(elevations, 0.95)
  const heightGain = startEle !== undefined && highEle !== undefined ? highEle - startEle : 0
  const climbRates: number[] = []
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!
    const b = points[index]!
    if (a.ele === undefined || b.ele === undefined || a.time === undefined || b.time === undefined || b.time <= a.time) continue
    climbRates.push(Math.abs(b.ele - a.ele) * 1000 / (b.time - a.time))
  }
  const p95Climb = quantileOf(climbRates, 0.95) ?? 0
  const kt = (mps: number) => `${mps.toFixed(1)} m/s (≈ ${(mps * 1.943844).toFixed(0)} kt)`
  const reasons = [`95th-percentile speed ${kt(p95)}`]
  if (elevations.length > 0) reasons.push(`climbs ≈ ${heightGain.toFixed(0)} m above its start`)

  const airborne = heightGain > 150
  if (airborne) {
    // Hover: a meaningful share of samples nearly stationary while well above the start.
    const slow = speeds.filter((speed) => speed < 5).length / speeds.length
    if (p95 > 250 || p95Climb > 60) return { platform: 'fast-air', confidence: 0.75, reasons: [...reasons, 'speed or climb rate beyond transport aircraft'] }
    if (p95 < 90 && slow > 0.05) return { platform: 'rotary', confidence: 0.6, reasons: [...reasons, `${(slow * 100).toFixed(0)}% of samples near-stationary while airborne (hover)`] }
    if (p95 >= 60) return { platform: 'slow-air', confidence: 0.65, reasons: [...reasons, 'airborne at transport/ISR speeds'] }
    return { platform: 'rotary', confidence: 0.5, reasons: [...reasons, 'airborne below fixed-wing speeds'] }
  }
  if (p95 > 120) return { platform: 'fast-air', confidence: 0.55, reasons: [...reasons, 'faster than any surface platform (no altitude change recorded)'] }
  if (p95 > 45) return { platform: 'slow-air', confidence: 0.45, reasons: [...reasons, 'faster than surface platforms, little altitude change'] }
  if (p95 < 3) return { platform: 'person', confidence: 0.7, reasons: [...reasons, 'walking/running pace'] }
  // Boats and road vehicles overlap in speed; a vessel's elevation barely moves.
  const eleSpread = (quantileOf(elevations, 0.95) ?? 0) - (quantileOf(elevations, 0.05) ?? 0)
  if (elevations.length > 0 && eleSpread < 3 && p95 < 25) return { platform: 'marine', confidence: 0.45, reasons: [...reasons, `elevation varies only ${eleSpread.toFixed(1)} m (sea level)`] }
  return { platform: 'ground', confidence: 0.5, reasons: [...reasons, 'surface speeds with terrain-following elevation'] }
}
