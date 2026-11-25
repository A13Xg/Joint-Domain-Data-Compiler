/**
 * Global default tuning for the track health scan.
 *
 * This is a plain data module on purpose: a future settings menu edits a copy of
 * this shape and passes it through as the scan's `config` payload, and per-source-format
 * overrides slot in the same way. Nothing here is persisted today.
 */
export interface TrackHealthConfig {
  altitudeProfile: {
    /**
     * False for platforms with no takeoff/climb/landing to grade (surface
     * platforms, low-level rotary). The check then reports N/A for the
     * platform rather than failing every honest boat or walker track.
     */
    enabled: boolean
    /** 1000 ft ASL in meters — TrackPoint.ele is meters. */
    floorMeters: number
    /** Fraction of points that must carry `ele` before this check runs at all. */
    minElevationCoverage: number
    /** Median of the first/last N elevation samples, so one bad ground sample can't skew start/end. */
    groundSampleCount: number
    startEndToleranceMeters: number
    startEndToleranceFraction: number
    /** The above-floor span must cover at least this fraction of the track. */
    minSustainedFraction: number
    /** The climb must be established before this fraction of the track has elapsed. */
    maxClimbStartFraction: number
  }
  speedEnvelope: {
    enabled: boolean
    /** 10 kt. */
    minSpeedMps: number
    /** Mach 2, using Mach 1 ~ 661.5 kt at sea-level standard. */
    maxSpeedMps: number
    /**
     * Share of in-window samples allowed outside the envelope before the check fails.
     * Takeoff roll and landing rollout cross the floor within the movement window, and
     * a single GPS-noise sample should not fail an otherwise clean flight.
     */
    maxViolationFraction: number
    /**
     * Leading share of the file this check ignores outright, on top of the movement
     * window. Recordings routinely start with the aircraft parked and powered up, which
     * sits below the 10 kt floor for as long as the crew takes to get moving; that is
     * normal operation, not a data defect, and it should not spend this check's violation
     * budget. Applies to the speed envelope only — every other check still sees the whole
     * track, and nothing is removed from the dataset.
     */
    leadInIgnoreFraction: number
  }
  timeOrderSpan: {
    minSpanMs: number
    maxSpanMs: number
  }
  schemaParse: {
    minValidCoordinateFraction: number
  }
  outlier: {
    /** Samples on each side of the point under test. */
    windowSize: number
    /** Robust z-score (residual / scaled MAD) above which a channel flags a point. */
    scoreThreshold: number
    maxFlaggedFraction: number
    /**
     * Per-channel noise floors. A residual smaller than the sensor's own noise is not
     * evidence of anything, and without these a perfectly smooth track divides a tiny
     * residual by a near-zero scale and flags everything.
     */
    minPositionScaleMeters: number
    minElevationScaleMeters: number
    minSpeedScaleMps: number
    /**
     * Turn rate (θ, °/s) a legitimate sustained turn can reach. Only widens the
     * position floor so a real turn is not scored as an outlier; it is not a
     * pass/fail limit. 30°/s matches the fast-aircraft motion profile.
     */
    turnRateDps: number
  }
  stagnant: {
    enabled: boolean
    /** 0.25 mi. */
    radiusMeters: number
    /** 3 min. */
    maxDurationMs: number
  }
  gpsFixQuality: {
    /** HDOP above this is a degraded fix — 5 is a commonly cited "moderate,
     *  accuracy noticeably reduced" threshold (1-2 excellent, 2-5 good,
     *  5-10 moderate, 10-20 fair, 20+ poor). */
    hdopThreshold: number
    /** Fewer satellites than this is a marginal fix — 4 is the theoretical
     *  minimum for a 3D position solution. */
    minSatellites: number
    /** Share of hdop/sat-carrying points allowed to be flagged before this
     *  check reports fail. Informational (weight 0): never blocks or scores,
     *  only surfaces where a track's own fix quality was already degraded. */
    maxPoorFraction: number
  }
  /**
   * Dropout grading. Off by default so a caller that names no platform keeps
   * the historical score; a platform config switches it on with that
   * platform's allowed dropout (a helicopter masked by terrain is allowed far
   * longer than a fighter on a range).
   */
  gaps: {
    enabled: boolean
    /** A sample interval longer than this (and than `cadenceMultiple` × the median interval) is a gap. */
    maxGapMs: number
    /** Gaps shorter than this multiple of the median sample interval are never gaps, whatever `maxGapMs` says. */
    cadenceMultiple: number
    /** Share of the timed span that may sit inside gaps before the check fails. */
    maxLostFraction: number
  }
  movementWindow: {
    /**
     * Deliberately equal to speedEnvelope.minSpeedMps: the window marks where the vehicle
     * is genuinely under way, so the speed check's own floor defines the same boundary.
     * A lower threshold here would place the taxi/rollout band inside the window and fail
     * every real flight.
     */
    speedThresholdMps: number
    displacementFallbackMeters: number
    minSustainedSamples: number
  }
}

const MIN_SPEED_MPS = 5.144 // 10 kt

export const DEFAULT_TRACK_HEALTH_CONFIG: TrackHealthConfig = {
  altitudeProfile: {
    enabled: true,
    floorMeters: 304.8,
    minElevationCoverage: 0.8,
    groundSampleCount: 5,
    startEndToleranceMeters: 100,
    startEndToleranceFraction: 0.15,
    minSustainedFraction: 0.1,
    maxClimbStartFraction: 0.9,
  },
  speedEnvelope: {
    enabled: true,
    minSpeedMps: MIN_SPEED_MPS,
    maxSpeedMps: 680.7,
    maxViolationFraction: 0.02,
    leadInIgnoreFraction: 0.2,
  },
  timeOrderSpan: {
    minSpanMs: 600_000,
    maxSpanMs: 43_200_000,
  },
  schemaParse: {
    minValidCoordinateFraction: 0.5,
  },
  outlier: {
    windowSize: 5,
    scoreThreshold: 3.0,
    maxFlaggedFraction: 0.05,
    minPositionScaleMeters: 1,
    minElevationScaleMeters: 1,
    minSpeedScaleMps: 0.5,
    turnRateDps: 30,
  },
  stagnant: {
    enabled: true,
    radiusMeters: 402.34,
    maxDurationMs: 180_000,
  },
  gpsFixQuality: {
    hdopThreshold: 5,
    minSatellites: 4,
    maxPoorFraction: 0.1,
  },
  gaps: {
    enabled: false,
    maxGapMs: 5_000,
    cadenceMultiple: 3,
    maxLostFraction: 0.02,
  },
  movementWindow: {
    speedThresholdMps: MIN_SPEED_MPS,
    displacementFallbackMeters: 50,
    minSustainedSamples: 3,
  },
}

/** The schema gate contributes no points; it blocks scoring instead. */
export const SCHEMA_PARSE_WEIGHT = 0
