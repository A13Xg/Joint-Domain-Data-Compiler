# Task list — Transform cleanup, platform profiles, presets, overrides

Branch: `feat/transform-cleanup`. Status legend: `[ ]` open · `[~]` in progress · `[x]` done · `[-]` dropped (reason given).

Sources: Opus discovery review, Sonnet discovery review (merged below; Sonnet-only items marked **(S)**),
Haiku review of this list **(H)**, adversarial audits **(A-H)** Haiku / **(A-O)** Opus.

User decisions (2026-11-24):
- Override = exclude like N/A (drops from numerator and denominator; other checks keep configured weights).
- Platform drives **both** Track Health thresholds and transform presets; one platform per dataset, persisted.
- Import summary pop-up on every import, one per file; auto-detection (wand + glow) everywhere feasible.
- Testing: full `npm run check:all` once at the end; existing e2e assumed working; no new e2e run.
- Update all documentation, including the how-to user guide (`public/user-guide.html` + `FEATURE_INVENTORY.md`).

---

Decisions after the Haiku list review **(H)**:
- Op version rule: bump an op only when its output *hash* changes on ordinary data — `drop-outliers` → v3,
  `resample-fixed-rate` → v2 (integer-ms grid, no one-sided carry). Seam-only fixes (simplify, dejitter average)
  are not bumped: on affected data the recorded output hash fails replay loudly. Flag/metadata-only changes are not
  hashed. Default UI values changing does not touch recorded params.
- "Errored" metric = a check with status `fail`. Only failed checks can be overridden; N/A cannot. If every scored
  check is overridden or N/A, the panel shows "No scored checks remain" instead of a number.
- The Gaps check is an ordinary weighted check: the score renormalises over applicable, non-overridden checks
  exactly as today.
- The pop-up is a floating, non-modal card (deliberate, so imports in e2e/screenshot flows are not blocked).
- `unconstrained` stays as the 7th platform: it is the existing "None (vector-only)" escape hatch.
- Report = the HTML report export (and the PDF built from it).
- Track Health thresholds are platform-driven, not tiered (they grade; transforms act). Hover text shows the values.
- Shift time / Offset elevation are offsets, not thresholds: no tiers (but hover text explains sign convention).
- Custom preset input is validated at the boundary (empty/NaN/out-of-range rejected inline, never coerced to 0).
- Fixed-point detection pass cap = 25; hitting it is reported as a warning in the summary.
- New regression harnesses deferred per the user ("defer any testing you can"); listed in the commit/PR.

## 1. Reported bugs

- [x] 1.1 **"Rows missing timestamps survive Drop invalid."** Root cause: CSV rows with unparseable time import as
      *untimed points* (`csv.ts:149`); `drop-invalid` only tests lat/lon; the import warning is a frozen string
      re-printed by every scan. Fix:
  - [x] 1.1a New registered op `drop-untimed` (full-dataset, no params), in Validity & structure.
  - [x] 1.1b Schema/Parse check reports **live** counts (invalid coords, untimed points) computed from current
        points, with a fix button; import-time warnings relabelled "Import notes (from the original file — may
        already be resolved)".
  - [x] 1.1c `drop-invalid` description/hover says it does *not* remove untimed points and links to Drop untimed.
- [x] 1.2 **"Drop → re-scan → new outlier at the same spot" (ABC → AXD → AD → flagged again).** Root causes:
  - backward-difference speed (`movementWindow.ts:26`) gives the point *after* a spike a large speed residual
    → collateral flag on a good point;
  - clustered spikes mask each other inside a window; removing one reveals the next on re-scan;
  - reconstruction knots can include other flagged-but-unrepaired points (`drop-outliers.ts:150`).
  Fix:
  - [x] 1.2a Iterative fixed-point detection in `detectOutliers` (`iterative: true` option): per pass, each
        contiguous flagged cluster contributes only its highest-scoring point; flagged points are masked
        (excluded from neighbour windows and speed derivation) and detection repeats until no new flag or a
        pass cap. Scan and op both use it, so a re-scan after repair finds nothing new at that spot.
  - [x] 1.2b Reconstruction knots skip every doomed index, not only synthesized ones.
  - [x] 1.2c Speed residual computed on the masked sequence (centered on surviving neighbours), so a removed
        spike no longer convicts its successor.
  - [x] 1.2d **(S)** Edge points: first/last `window` points were never evaluated, so a spike at index 3 is never
        fixed while its good neighbour at 5 is re-flagged forever. Use one-sided (shrinking) windows at the ends.
  - [x] 1.2e **(repro)** Channel-specific reconstruction: on the real 10 Hz file 39/53 flags were *elevation* outliers,
        but reconstruction refit lat/lon too and was then refused on horizontal acceleration (303 m/s²), so 50 flags
        stayed "unchanged" forever. Refit only the channels that tripped; detector returns every tripped channel.
  - [x] 1.2f **(repro)** Acceleration gate measured over a ≥1 s baseline: differentiating 0.1 s position noise twice
        reads as hundreds of m/s² and blocks every honest repair on high-rate data.
  - [x] 1.2g **(advisor/S)** One shared turn-floor function for scan *and* op: robust characteristic speed (p95 of
        in-motion speeds, capped at the platform limit) instead of `Math.max(...speeds)`, which (i) lets one spike
        inflate the floor and hide smaller spikes until it is repaired, (ii) differed between scan (uncapped, 30°/s)
        and op (capped, profile rate), (iii) throws RangeError above ~200k points.
  - [x] 1.2h **(S)** Freeze the robust scale across iterations so a pass cannot tighten σ for the next.
  - [x] 1.2i Bump `drop-outliers` to v3 (output changes for existing params; replay of v2 records reports a version mismatch, the repo convention).

## 2. Per-operation correctness fixes

- [x] 2.1 `mergeAveraged` (dejitter *average*): antimeridian-safe lon mean; angular ext channels averaged on the circle; keep merged point's provenance flags union.
- [x] 2.2 `simplify` (Douglas–Peucker): unwrap longitudes before projecting so a dateline crossing is not a 40,000 km jump.
- [x] 2.3 Fixed-rate resample: angular ext channels (heading/bearing/course) interpolated across the seam; warn with the count of untimed points discarded.
- [x] 2.4 `drop-outliers` `mergeReconstructed`: union existing quality flags with `interpolated` + `outlier_reconstructed` instead of replacing them.
- [x] 2.5 `shift-time` and `offset-elevation`: reject a scope they silently ignored.
- [x] 2.6 `round-precision`: reject `indexSet` scope it silently ignored.
- [x] 2.7 `smooth` and elevation median filter: add `smoothed` / `median_filtered` quality flags to changed points.
- [x] 2.8 `edit-point`: reject lat outside ±90 / lon outside ±180 (a saved project would otherwise fail to restore).
- [x] 2.9 Track Health "Repair flagged points": use the dataset's platform motion profile (was hardcoded Aircraft).
- [x] 2.10 Time Order & Span: report duplicate timestamps and untimed points as detail lines with fix buttons (required by fill-gaps / reconstruct / resample).
- [x] 2.11 Health outlier floor: turn rate from platform (was hardcoded 30°/s).
- [x] 2.12 **(S)** `drop-outliers` rejects `indexSet` scope (silently ran on everything); `standard-kinematics` rejects scope.
- [x] 2.13 **(S)** `drop-outliers` reconstruction: never erase a real `ele` when knots lack elevation; mark derived channels stale on changed points.
- [x] 2.14 **(S)** Fixed-rate resample: keep declared channel definitions (units/semantic type) like `withPoints`; integer-ms grid timestamps; do not carry a one-sided elevation/channel across an interval (fabrication) — leave it undefined.
- [x] 2.15 **(S)** Distance resample: keep declared channel definitions; warn when elevation is dropped because some points lack it.
- [x] 2.16 **(S)** Smooth / median filter summaries report the effective window (an even window spans `2·⌊w/2⌋+1`).
- [x] 2.17 **(S)** Health "Repair flagged points" never fails silently: errors toast; untimed or non-increasing times redirect to the prerequisite fix instead of silently downgrading to plain removal (advisor: the two reported bugs are linked through this fallback).
- [x] 2.18 **(S)** Revert toast says "Drop flagged points" for a button labelled "Repair flagged points".
- [x] 2.19 **(S)** Hover text warns that dedupe ignores time (collapses dwell) and that simplify/decimate create gaps.
- [-] 2.20 **(S)** events.ts fixed 5 s gap in PointVisualizer, altitude check on cropped tracks, index-vs-time windows, diff 64-point lookahead — logged, out of scope for this pass (noted in PR as follow-ups).

## 3. Repair dependency graph & cycle prevention

- [x] 3.1 `core/operations/prerequisites.ts`: `operationPrerequisites(opId, dataset)` → unmet requirements, each naming the providing op and presets
      (untimed → drop-untimed; unsorted → sort-by-time; duplicate/backward times → dejitter nudge).
- [x] 3.2 `suggestFollowUps(before, after, platform)` → after an op that created gaps over the platform's allowed dropout, suggest Fill gaps with matched presets; after resampling, note outliers are hidden behind interpolated flags.
- [x] 3.3 Transform cards show unmet prerequisites as a warning with a **"Fix first → <op>"** button that scrolls to and highlights that card with presets applied (wand + glow).
- [x] 3.4 Error toasts that name a prerequisite op get the same button (via the focus-request path).
- [x] 3.5 Track Health failing checks get **"Fix in Transform →"** buttons that switch tab and focus the relevant op with presets.
- [x] 3.6 Cycle prevention: thresholds share one source — the scan's gap allowance == Fill gaps' suggested threshold; fill sample interval == native cadence; outlier op defaults == scan settings for the platform; reconstruct (not remove) is the default; interpolated points are never re-flagged.
- [x] 3.7 New Track Health check **Gaps / Continuity** (weight 10) using the platform's allowed dropout, with a Fill-gaps fix button.
      Only runs when the caller passes a platform config (advisor: the default path must keep today's scores and harness expectations).
- [x] 3.8 **(S)** Recommended repair order shown in the Transform tab as a checklist with live status:
      drop invalid → drop untimed → sort → de-jitter → outliers → fill gaps → (resample) → derive kinematics.
      Each unmet step has a "Go →" button (focus + presets).

## 4. Platform profiles

- [x] 4.1 `core/platform/platforms.ts`: `PlatformId` = person | ground | marine | fast-air | slow-air | rotary | unconstrained; label, description, motion profile id, health thresholds, allowed dropout.
- [x] 4.2 Motion profiles gain `person`, `slow-aircraft`, `rotary` (legacy ids kept, so recorded recipes still validate).
- [x] 4.3 `detectPlatform(points)` → platform, confidence, human reasons (p95 speed, max height above start, vertical speed, hover share).
- [x] 4.4 `trackHealthConfigFor(platform)`; altitude-profile check N/A for surface platforms (no takeoff/landing to grade); speed envelope, stagnant limits, outlier turn rate by platform. Summary strings derive from config (no hardcoded "10 kt – Mach 2").
- [x] 4.5 `Dataset.platform`, `Dataset.platformSource` ('auto' | 'user'), `Dataset.healthOverrides`; validated in archive restore; not part of the hash.
- [x] 4.6 Import summary dialog per new dataset: name, start, stop, elapsed, point count, untimed/invalid counts, platform dropdown pre-selected by detection (wand + glow + reasons). Queued for multi-file imports; not shown on project restore.
      Only for user file imports (not Fusion / Notional / P5 rebuild / overlay-as-track). Non-modal (no backdrop,
      no focus trap) so existing e2e import flows and the screenshot script are not blocked.
- [x] 4.7 Platform selector in the Track Health header (wand while auto-detected), changing it re-scans.
- [x] 4.8 Settings default motion profile list includes the new profiles.

## 5. Presets (3 tiers + Custom) on every threshold

- [x] 5.1 `core/platform/presets.ts`: per-parameter tiers (labels such as Strict/Moderate/Relaxed, Small/Medium/Large, Light/Moderate/Heavy), platform- and cadence-aware, with a suggested tier + reason.
- [x] 5.2 `PresetField` UI: select "Moderate ≈ 3 σ" … + "Custom value…" → number input; wand + glow when the value is the auto-suggestion; verbose hover text.
- [x] 5.3 Apply to: dejitter ε; outlier window, σ, context; median window; EMA α; Hampel window/σ; smooth window; dedupe tol; decimate factor; simplify ε; coordinate/elevation/channel decimals; resample rate, max gap; distance interval; fill threshold, sample interval, context.
- [x] 5.4 Motion-profile pickers default to the dataset's platform profile with wand.
- [x] 5.5 Report: transform history lists parameters with their tier, including custom values mapped to the nearest
      tier (`gap threshold 7 s — Custom ≈ Moderate`), plus dataset platform and overridden checks.
      Tier labels are stored beside the record (`OperationRecord.paramTiers`), not in `params` (which `rejectUnknownKeys` guards),
      so the report reflects the cadence/platform at execution time; manifest `validateOperationRecord` accepts it.

## 6. Overrides

- [x] 6.1 `computeTrackHealth(dataset, config, onProgress, overrides)`; overridden *failed* checks flagged `overridden: true`, excluded from score like N/A.
- [x] 6.2 UI: "Override" on a failed check → confirmation checkbox + Confirm; overridden rows show a badge and "Restore"; persisted per dataset.

## 7. Hover text

- [x] 7.1 Verbose explanations with worked examples for σ (robust z), ε, α, window, context points, decimals (6 dp ≈ 0.11 m), gap threshold, motion-profile limits,
      **(H)** θ (turn rate, °/s — "30°/s = a full circle in 12 s") and Δt / δ (sample interval).

## 8. Documentation

- [x] 8.1 `FEATURE_INVENTORY.md` — new op, presets, platform dialog, overrides, gap check, fix buttons.
- [x] 8.2 `public/user-guide.html` — how-to sections for the same (screenshots deferred; `npm run guide:screenshots`).
- [x] 8.3 `CHANGELOG.md`, `.agents/ARCHITECTURE.md` (platform layer, iterative detection, dependency graph).
- [x] 8.4 **(H)** `README.md`, `ONBOARDING.md`, `AGENTS.md` (harness count), `CONTRIBUTING.md` — check each explicitly and update feature/test-count mentions.

## 9. Verification

- [x] 9.1 `npx tsc -b` + lint after each section.
- [x] 9.2 Full `npm run check:all` passed (111 harnesses, lint, web build, app-health check).
- [x] 9.3 Added targeted regression coverage for iterative detection, drop-untimed, presets, compute lifecycle, archive validation and large tracks.
- [ ] 9.4 Dedicated dialog/override browser coverage and screenshot recapture.

## 10. Audit loop

- [x] 10.1 Haiku review of this list (merged above as **(H)**).
- [ ] 10.2 Adversarial audit round 1 (Haiku + Opus) → findings appended below.

### Implementation notes (Opus)
- Real-file repro (local CSV, 70,330 pts @10 Hz, not committed): old code 53 → 50 → 50 → 50 flags (stuck: 39 elevation
  spikes refused on horizontal accel). New: reconstruct 26 → 2 → 1 (the last is the final sample, reported as
  "clip or delete"); remove mode 26 → 5 → 3 → 2, all on one genuine 30 m GPS level shift.
- Two iterations of the detector were rejected on that data: min(in,out) speed as the *value* collapsed the MAD scale
  (917 speed flags); peel-by-removal eroded real climbs. Final design: per-leg residuals for the scale, min of the two
  leg residuals per point, peel-by-*prediction* (simulates the repair), step-aware residuals, time-proportional prediction.
- Found during implementation: project restore re-executes history deltas and refused the whole project on any
  version/output mismatch. Consolidation tightened the fallback to known older operation versions only, after validating the
  full track snapshot. Corrupt fingerprints, unknown operations and future versions remain errors.
  History patches may now touch platform/platformSource/healthOverrides.

- Also fixed while wiring the UI: undo/redo/replay/restore swapped in history snapshots and would have reverted a
  platform or override changed afterwards (labels are not undo steps) — `withCurrentLabels`; KML overlay-as-track no
  longer raises the import card; the old `NumField` coerced an emptied box to 0 (now keeps its text until valid).

### Audit findings log

- Consolidation review: fixed smooth endpoint false positives, worker failure recovery, misleading scan progress, malformed parameters, large-array overflow and archive corruption handling. Runtime dependency audit reported zero vulnerabilities.
