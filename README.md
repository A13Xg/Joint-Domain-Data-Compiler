# Joint Domain Data Compiler

[![Quality Gates](https://github.com/A13Xg/Joint-Domain-Data-Compiler/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/A13Xg/Joint-Domain-Data-Compiler/actions/workflows/ci.yml)
<!-- Platform badges are pinned to the release TAG, not to a branch: packaging runs
     on `v*` tags by hand, so a `branch=main` badge only ever sees stale manual runs and
     reads "failing" while every release is green. Bump the tag with package.json;
     test/release-integrity.ts fails if they drift. -->
[![Windows package](https://img.shields.io/github/check-runs/A13Xg/Joint-Domain-Data-Compiler/v0.11.0?nameFilter=release%20%2F%20Package%20Windows&label=Windows%20v0.11.0)](https://github.com/A13Xg/Joint-Domain-Data-Compiler/releases/tag/v0.11.0)
[![Linux package](https://img.shields.io/github/check-runs/A13Xg/Joint-Domain-Data-Compiler/v0.11.0?nameFilter=release%20%2F%20Package%20Linux&label=Linux%20v0.11.0)](https://github.com/A13Xg/Joint-Domain-Data-Compiler/releases/tag/v0.11.0)
[![macOS package](https://img.shields.io/badge/macOS-built_on_demand-64748b)](https://github.com/A13Xg/Joint-Domain-Data-Compiler/actions/workflows/release-macos.yml)
[![Runtime audit](https://img.shields.io/badge/runtime_audit-0_high%2Fcritical-15803d)](docs/DECISIONS.md#technology)

A **single-user trajectory and TSPI engineering workbench** for importing, normalizing, inspecting, transforming, comparing, visualizing, saving and exporting time-space-position-information data.

JDDC runs as a browser application and an Electron desktop application. Data parsing and processing are local and do not require a cloud service. The default OpenStreetMap basemap does require network access; the local dataset workflows continue to work without it.

JDDC is a functional engineering workbench. It is not yet production-complete, and it is for
notional data only.

## Documentation

| Document | For |
|---|---|
| In-app user guide (the **?** button or F1) | Using JDDC. Illustrated, and works offline. |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each release |
| [`ROADMAP.md`](ROADMAP.md) | Open work and known limits |
| [`FEATURE_INVENTORY.md`](FEATURE_INVENTORY.md) | Every control and behavior |
| [`docs/GPB.md`](docs/GPB.md), [`docs/EAG-TSPI.md`](docs/EAG-TSPI.md), [`docs/P5-MSN.md`](docs/P5-MSN.md) | File-format references |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Why JDDC is built this way |
| [`ONBOARDING.md`](ONBOARDING.md), [`CONTRIBUTING.md`](CONTRIBUTING.md) | Developer setup; branches, commits and releases |
| [`.agents/ARCHITECTURE.md`](.agents/ARCHITECTURE.md) | How the code works |

## Import

| Format | Extensions | Web | Desktop | Current behavior |
|---|---|---|---|---|
| CSV / TSV | `.csv .tsv .txt` | ✓ | ✓ | Header analysis, field mapping, type inference, DMS coordinates, decimal-comma handling and multiple timestamp forms. |
| GPX | `.gpx` | ✓ | ✓ | Tracks, routes, waypoints and extension-leaf channels. |
| GeoJSON | `.geojson .json` | ✓ | ✓ | Points, LineStrings, MultiLineStrings and supported geometry collections. |
| KML | `.kml` | ✓ | ✓ | Points, LineStrings and Google `gx:Track`. |
| KML Library | `.kml .kmz` | — | ✓ | Persistent desktop library with disk-backed KML/KMZ overlay storage. Desktop only. |
| NMEA 0183 | `.nmea .gps .log` | ✓ | ✓ | GGA, RMC and GLL positions, with VTG and GSA detail and checksum handling. Sentences for the same fix become one point. |
| GPB | `.gpb .bin` | ✓ | ✓ | Compact JDDC numeric binary transport. GPB is not a complete lossless workspace format. FalconView GPS recordings (`FVWGPS`) with the same extension are import-only. See [`docs/GPB.md`](docs/GPB.md). |
| EAG TSPI | `.eag .txt` | ✓ | ✓ | European Air Group TSPI: tab-delimited ECEF coordinates from NATO/European range instrumentation. Filename-based date extraction and per-row HH:MM:SS time reconstruction. |
| P5 CTS mission | `.msnP5` (+ `.rpt`, `.teq`) | △ | ✓ | P5 Combat Training System recording. Reverse-engineered container: 10 Hz, 50-slot roster, one track per instrumented slot. Positions use an **operator-supplied range georeference** — the file does not record one. The `.rpt` is a block index (optional — JDDC can rebuild it); the `.teq` is an undecoded companion carried through byte-for-byte. Exports the whole set back out byte-identically. Desktop recommended: a recording is typically 400–500 MB and is held in memory for the session, which a browser tab may refuse. See [`docs/P5-MSN.md`](docs/P5-MSN.md). |

All supported inputs normalize into a shared dataset model with source metadata, channel definitions, provenance fields, warnings and quality flags.

### Import Sources: Web vs. Desktop

**Browser mode** supports importing data files directly from disk:
- All formats listed above (except KML Library) are available
- KML/KMZ files are parsed as datasets and added to the workspace
- Bundled overlays ship with the build (served from `kml-library/`) and are drawn on the map
  automatically on first run — no upload step

**Electron desktop app** adds a persistent **KML/KMZ Library**:
- Save KML/KMZ files to a library in the app's own data folder
- Reuse saved overlays across projects without re-importing
- Library persists between sessions and app restarts
- Managed from the **Map** tab
- Every desktop package carries the bundled airspace overlay, copies it into the library on first run
  and draws it automatically

## Analysis and linked inspection

- Overview statistics and basic data-quality checks.
- A versioned standard-kinematics derivation for distance, speed, vertical speed, heading,
  turn rate, acceleration and sample timing, wired into the normal transform workflow.
- Quality-event detection and linked overlays for timestamp gaps/duplicates, coordinate jumps,
  invalid coordinates, elevation spikes and elevation flatlines.
- Default flight/data-state segmentation with linked segment selection.
- Dataset-scoped persistent point selection.
- A point visualizer (**Points** tab) showing one sample in its own neighbourhood: an
  equal-aspect local plan view and elevation profile, the legs either side with interval,
  geodesic distance, implied speed, elevation change and bearing, full provenance and channel
  values, and a whole-track quality strip to jump between samples.
- Synchronized transient data cursor across chart, map, table, points and 3D.
- A selection badge in each view that jumps to the selected samples when clicked — fit, zoom,
  scroll, or camera pan depending on the view — and discards the selection only through its ×.
- Index-range, time-range and segment selection.
- Selection-scoped statistics and supported transforms.
- Keyboard navigation for selection and cursor movement, plus application shortcuts (Ctrl/⌘+O, Ctrl/⌘+S, undo/redo, F1 for the guide).
- Files can be dropped onto any tab to import them.

## Repairs

Every repair that changes the track is shown before it is applied. The original and the
proposed repair are drawn on one frame — plan view, profile, or both — with the samples the
repair added, removed, moved or retimed marked, alongside the operation's summary, warnings and
point counts. Nothing is applied until **Accept**; Escape, clicking away and closing all
**Revert**, so making no choice leaves the track untouched. A repair that only adds computed
channels has nothing to overlay and applies without a gate, and a "preview repairs" toggle in
the Transform toolbar turns the gate off for batch work.

## Visualization

### Charts

- One multi-channel SVG time-series surface.
- Time, source-index and cumulative-distance axes.
- Built-in presets and extrema-preserving source-index-aware downsampling.
- Linked cursor, point selection, range brushing and selected-range statistics.
- Zoom, pan and range reset, plus accessible patterned quality-event overlays.
- Labelled gridlines for the first two series and intermediate time ticks.

### Map

- Leaflet path and bounded point rendering.
- Channel-based coloring, linked cursor/selection/range emphasis and fit-to-range.
- Simultaneous, individually styled multi-source tracks.
- Default OpenStreetMap tiles are online; an offline mode draws a zoom-adaptive lat/lon grid instead.
- Scale bar in the display units, and a Measure tool for great-circle distance and bearing between clicked points or samples.

### 3D

- Local ENU trajectory geometry rendered through a custom Canvas perspective/orthographic viewer.
- Orbit (mouse or keyboard), pan, zoom, Top/Side/reset/fit presets, point picking, channel coloring, altitude exaggeration, floor grid, vertical curtain and linked cursor/selection/ranges.
- An E/N/U orientation gizmo drawn through the scene's rotation.
- Compatible companion tracks in one shared frame, each in its Sources-tab colour.
- Playback proportional to recorded time, with a UTC / elapsed-time readout and speed control.

### Comparison

- Two-dataset reference/target comparison.
- Nearest-time or interpolated alignment with tolerance/gap controls and manual target time offset.
- Local-ENU relative position, horizontal/slant range, bearing, vertical separation, closure rate and closest approach.
- Distribution statistics (n, min, median, P95, max, std dev) per quantity, and a slant-range histogram in the report.

Time/altitude-reference compatibility guards are applied before sensitive analysis. Clock
offset/drift is estimated for nearest-time alignment.

## Transforms

- Sort by time.
- Swap coordinates.
- Remove invalid coordinates, untimed points, or duplicate points.
- Decimate and simplify.
- Moving-average smoothing.
- Shift timestamps and elevation.
- Declare a track's altitude and time references (relabel only; recorded and undoable), which is
  what makes tracks with undeclared datums comparable.
- Remove local elevation outliers.
- Fixed-rate linear or step resampling with gap protection in a Worker.
- Selection-scoped safe transforms.
- Undo and redo using dataset snapshots.
- Before/after previews for destructive operations and in-session versioned operation history.
- Median and Hampel elevation filters.
- Outlier repair that refits only the channels that tripped and iterates detection to a fixed point,
  so a repair followed by a re-scan finds nothing new at the same spot.
- Gap filling gated on a motion profile (person, ground vehicle, boat, fast/slow aircraft, helicopter).
- Three progressive presets plus a custom value for every threshold, tuned to the track's platform
  and cadence; auto-suggested values are marked with a wand, and the report records each choice.
- A recommended repair order with live status, prerequisite warnings with one-click fixes, and
  follow-up suggestions after each change, so repairs never undo one another.

## Platforms and Track Health

Each imported track gets a platform — person, ground vehicle, boat, fast plane, slow plane,
helicopter, or unconstrained — detected from its motion and confirmed on an import summary card
(start, stop, elapsed, point count). The platform sets the Track Health thresholds and every
suggested transform value. A failed check can be overridden behind a confirmation, excluding it
from the score like a not-applicable check.

## Projects

JDDC can save and reopen a bounded, self-contained gzip `.jddc-project` archive containing:

- embedded datasets;
- dataset fingerprints;
- undo/redo dataset snapshots;
- active dataset;
- durable chart, map, 3D, comparison and multi-source display settings;
- linked point/range selection state;
- bookmarks;
- validated transform and operation history;
- named recipes.

The Project tab can also export a self-contained analysis report — as HTML, or as PDF — with
dataset statistics, source/reference metadata, quality-event evidence, warnings, bookmarks,
recorded transform history and, optionally, comparison distributions and a range histogram. The
desktop app renders the PDF itself; in a browser the report opens with the print dialog up.

## Export

- GPX 1.1 with schema validation.
- CSV.
- GeoJSON.
- KML.
- EAG TSPI (tab-delimited ECEF with configurable header metadata).
- GPB compact numeric binary.

Project archives currently provide higher-fidelity JDDC persistence than the individual interchange formats.

## Development

```bash
npm ci
npm run dev          # browser
npm run dev:desktop  # Electron
npm run check:all    # lint, tests, build and app health
```

See [`ONBOARDING.md`](ONBOARDING.md) for the full command list.

## Packaging

```bash
npm run build:desktop
npm run build:desktop:win
npm run build:desktop:linux
```

Configured targets:

- Windows: NSIS installer (`…-Windows-x64-Setup.exe`), a zip to extract and run
  (`…-Windows-x64.zip`: one `Joint Domain Data Compiler` folder holding the launcher, a README and
  the app, built by `scripts/package-zip.mjs`), and a single-file portable executable
  (`…-Windows-x64-Portable.exe`). The zip is the recommended no-install option: the portable
  executable unpacks the whole app into a temporary folder, silently, on every launch. The
  installer's shortcuts and the zip start a small native launcher (`launcher/Launcher.cs`) that
  shows the splash the instant it is double-clicked, before Windows has loaded the app itself.
  The zip is also the option for machines that block writing to `%TEMP%`: the installer and the
  portable executable both unpack themselves there before any of their own code runs, so neither
  can work around it (short of starting them with `TMP`/`TEMP` pointed at another folder; see the
  user guide), while an extracted zip runs from whatever folder it is in, and can add its own Start
  menu and desktop shortcuts from Settings. The app itself
  falls back to `<userData>\tmp` for its own temporary files when the system folder is not
  writable (`JDDC_TEMP_DIR` picks the folder explicitly).
- Linux: AppImage and DEB.
- macOS: DMG and ZIP.

The release workflow also produces SBOMs, SHA-256 checksums, and GitHub/Sigstore build-provenance
attestations; enforces a reviewed Electron fuse set; signs Windows artifacts when repository
certificate secrets are available (otherwise producing and verifying an unsigned fallback); and
runs a native packaged-renderer smoke gate on Linux, Windows and macOS. Release procedures and
rollback recovery steps are documented in `CONTRIBUTING.md`. Linux is locally proven; native
Windows and macOS execution awaits an available GitHub-hosted runner. macOS signing/notarization
still requires owner-provided credentials.

## Continuous integration and releases

| Workflow | Trigger | Purpose |
|---|---|---|
| `ci.yml` ("Quality Gates") | Every push/PR to `main` (code changes only), or manual dispatch | Lint, the full regression suite, a web build, the app-health check, and a runtime dependency audit. Also tags `main` for release on a version bump and prunes old workflow runs after a push. |
| `codeql.yml` | Push/PR to `main`, weekly schedule, or manual dispatch | Static security analysis (CodeQL) of the TypeScript/JavaScript source. |
| `dependency-review.yml` | Pull requests to `main` | Flags dependencies a PR adds or changes that carry a known high-severity vulnerability or an incompatible license. |
| `release.yml` | Started by hand, on the version tag | Packages Linux + Windows (and macOS, opt-in) into one GitHub release. |
| `release-linux.yml` / `release-windows.yml` / `release-macos.yml` | Started by hand, on the version tag | Publish a single platform into an existing (or new) `v<version>` release — for a hotfix on one platform without rebuilding the others. |
| `prune-runs.yml` | Manual dispatch only | One-off sweep of Actions run history across every workflow; the per-workflow prune above handles ongoing housekeeping. |

**No workflow builds a desktop package on an ordinary push.** `ci.yml` only lints, tests, and
builds the *web* bundle — packaging (NSIS/AppImage/DEB/DMG) runs exclusively from the `release*`
workflows above, which are only ever started by hand. All GitHub Actions in every
workflow are pinned to an immutable commit SHA (never a moving tag); `test/release-integrity.ts`
fails the build if one drifts back to a floating ref.

Versions and the release procedure are described in
[`CONTRIBUTING.md`](CONTRIBUTING.md#versions-and-releases). `package.json` holds the version; a minor
or major bump on `main` is tagged automatically, and the release is then started by hand.

## Testing

`npm test` runs standalone TypeScript harnesses covering parsers, exporters, transforms, quality
detection, fusion, analytics, project archives, 3D geometry, desktop integration and bounded fuzz
cases. Playwright browser tests in `test/e2e/` cover the main workflows from import to export. A
benchmark harness exists, but no baseline is recorded yet.

## Test data

`test/fixtures/` contains a documented, public-domain USGS-derived sample corpus with valid and
malformed fixtures for every supported import format, plus comparison inputs. EAG TSPI coverage
uses synthetic fixtures with known WGS-84 waypoints: `test/eag-geographic.ts` asserts that the
ECEF→geodetic conversion recovers them to within 3e-5 degrees and 2 m, against reference values
computed independently of `src/core/geodesy.ts`, across both filename date encodings the parser
supports and across a midnight crossing.

## License

Copyright © 2025–2026 A13Xg Industries.

Joint Domain Data Compiler is free software: you can redistribute it and/or modify it under the
terms of the **GNU Affero General Public License, version 3** (`AGPL-3.0-only`), as published by
the Free Software Foundation. See [`LICENSE`](LICENSE).

In short: anyone may use, study, change and share JDDC, including commercially. Anyone who
distributes a modified version, **or lets others use one over a network**, must make its complete
source code available under the same license. It comes with no warranty.

Third-party software compiled into the app, and its notices, are listed in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), which ships with every build. Every runtime
dependency must be under an AGPL-compatible license; `test/third-party-notices.ts` enforces this.

## Trademarks

"Joint Domain Data Compiler", "JDDC" and the JDDC logo and splash artwork identify this project.
The AGPL grants rights to the code, not to these names or marks. You are welcome to fork JDDC, but
please give a modified version a different name and do not imply it is endorsed by this project.

## Code signing policy

Windows releases are currently **unsigned**, so Windows SmartScreen may warn before the first
launch. Free code signing through the [SignPath Foundation](https://signpath.org) open-source
program is planned; once it is in place, Windows releases will carry:

> Free code signing provided by [SignPath.io](https://signpath.io), certificate by
> [SignPath Foundation](https://signpath.org).

Policy for signed releases:

- Only binaries built by this repository's release workflow on GitHub Actions, from the public
  source, are signed. No locally built binary is ever signed.
- **Committers and reviewers:** [A13Xg](https://github.com/A13Xg). **Approvers** (who approve
  each signing request): [A13Xg](https://github.com/A13Xg).
- See [`PRIVACY.md`](PRIVACY.md): the software transfers no information about its users.
