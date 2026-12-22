/**
 * Plausibility envelopes for gap filling, in canonical SI.
 *
 * This is a plain data module in the same spirit as `trackHealthConfig.ts`: a
 * future settings menu edits a copy of this shape and passes it through.
 *
 * Deliberately not aviation-hardcoded. The interpolation math is
 * domain-neutral and the derived kinematics channels are already neutral SI,
 * so the only aircraft-specific thing about gap filling would be the limits —
 * and this is a joint-domain tool. Track Health does bake in a 1000 ft floor
 * and a Mach 2 ceiling, but that is a scan grading flight data, not a
 * transform rewriting it.
 *
 * The numbers are intentionally generous. Their job is to catch a fill that is
 * physically absurd for the platform — a ship "turning" at 40°/s across a
 * ten-minute dropout — not to enforce a performance model. A limit tight
 * enough to be interesting would start refusing real manoeuvres, and refusing
 * to fill is the failure mode users cannot see.
 */

// 'aircraft' is the fast-jet envelope and keeps its id so recorded recipes still validate.
export type MotionProfileId = 'aircraft' | 'slow-aircraft' | 'rotary' | 'ground' | 'marine' | 'person' | 'unconstrained'

export interface MotionProfile {
  id: MotionProfileId
  label: string
  description: string
  /** Ceiling on ground speed implied by the filled points. */
  maxGroundSpeedMps: number
  /** Ceiling on |vertical speed| implied by the filled points. */
  maxVerticalSpeedMps: number
  /** Ceiling on |turn rate| implied by the filled points. */
  maxTurnRateDps: number
  /** Ceiling on |along-track acceleration| implied by the filled points. */
  maxHorizontalAccelMps2: number
  /**
   * `'spline'` fits a Fritsch–Carlson monotone cubic through the real context
   * points either side of a gap, matching the trajectory's tangent going in
   * and coming out. `'unconstrained'` has no plausibility ceiling to check a
   * curve's tangents against, so it takes `'linear'` instead — a straight
   * secant between the two real endpoints, i.e. a raw position/time vector,
   * which is what makes it the predictable "none" escape hatch rather than a
   * curve fit with the safety rails removed.
   */
  interpolation: 'spline' | 'linear'
}

export const MOTION_PROFILES: Record<MotionProfileId, MotionProfile> = {
  aircraft: {
    id: 'aircraft',
    label: 'Fast aircraft',
    // Mach 2 at sea-level standard, 20,000 ft/min, and a 3 g turn — a fighter
    // envelope, so a transport-category fill is never refused for being slow.
    description: 'Fixed-wing envelope: up to Mach 2, 100 m/s vertical, 3 g.',
    maxGroundSpeedMps: 680,
    maxVerticalSpeedMps: 100,
    maxTurnRateDps: 30,
    maxHorizontalAccelMps2: 30,
    interpolation: 'spline',
  },
  'slow-aircraft': {
    id: 'slow-aircraft',
    label: 'Slow aircraft',
    // Tankers, transports and ISR orbiters: Mach 0.9 and a standard-rate turn
    // with five times the headroom, so a tight orbit is never refused.
    description: 'Transport/tanker/ISR envelope: up to 300 m/s, 40 m/s vertical, 15°/s.',
    maxGroundSpeedMps: 300,
    maxVerticalSpeedMps: 40,
    maxTurnRateDps: 15,
    maxHorizontalAccelMps2: 10,
    interpolation: 'spline',
  },
  rotary: {
    id: 'rotary',
    label: 'Helicopter',
    // Hover and pedal turns mean the turn ceiling is high and there is no
    // speed floor; the speed ceiling sits just above a fast helicopter's VNE.
    description: 'Rotary-wing envelope: up to 100 m/s, 25 m/s vertical, 90°/s (pedal turns), hover allowed.',
    maxGroundSpeedMps: 100,
    maxVerticalSpeedMps: 25,
    maxTurnRateDps: 90,
    maxHorizontalAccelMps2: 10,
    interpolation: 'spline',
  },
  ground: {
    id: 'ground',
    label: 'Ground vehicle',
    description: 'Surface vehicle envelope: up to 100 m/s, shallow gradients, tight turns.',
    maxGroundSpeedMps: 100,
    // Gradients, not flight: 20 m/s vertical is a very steep road at speed.
    maxVerticalSpeedMps: 20,
    // A vehicle can pivot far faster than an aircraft can turn.
    maxTurnRateDps: 90,
    maxHorizontalAccelMps2: 15,
    interpolation: 'spline',
  },
  marine: {
    id: 'marine',
    label: 'Marine',
    description: 'Surface vessel envelope: up to 40 m/s, near-zero vertical, slow turns.',
    maxGroundSpeedMps: 40,
    // Tide and swell only; a vessel does not climb.
    maxVerticalSpeedMps: 2,
    maxTurnRateDps: 20,
    maxHorizontalAccelMps2: 5,
    interpolation: 'spline',
  },
  person: {
    id: 'person',
    label: 'Person',
    // A sprinting human with GPS noise on top; a person can turn on the spot.
    description: 'Dismounted envelope: up to 12 m/s, 5 m/s vertical, 180°/s.',
    maxGroundSpeedMps: 12,
    maxVerticalSpeedMps: 5,
    maxTurnRateDps: 180,
    maxHorizontalAccelMps2: 6,
    interpolation: 'spline',
  },
  unconstrained: {
    id: 'unconstrained',
    label: 'None (vector-only)',
    description: 'No plausibility limits and no curve fit — a straight line (vector) between the two real points either side. Every gap within the threshold is filled.',
    maxGroundSpeedMps: Number.POSITIVE_INFINITY,
    maxVerticalSpeedMps: Number.POSITIVE_INFINITY,
    maxTurnRateDps: Number.POSITIVE_INFINITY,
    maxHorizontalAccelMps2: Number.POSITIVE_INFINITY,
    interpolation: 'linear',
  },
}

export const MOTION_PROFILE_IDS: readonly MotionProfileId[] = ['person', 'ground', 'marine', 'aircraft', 'slow-aircraft', 'rotary', 'unconstrained']
