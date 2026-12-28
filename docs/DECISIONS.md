# Design decisions

Why JDDC is built the way it is. How it works is in
[`.agents/ARCHITECTURE.md`](../.agents/ARCHITECTURE.md); what is planned is in
[`ROADMAP.md`](../ROADMAP.md). A decision stays here until it is reversed.

## Product

- **Single user, local first.** One analyst, one workbench, no accounts, telemetry or cloud. This
  keeps undo, audit and project archives simple (one writer, no conflict resolution). The only
  network use is map tiles and the airspace overlay download; see [`PRIVACY.md`](../PRIVACY.md).
- **One screen, inline tabs, no router.** Datasets and the log are always in reach. Reconsider only
  if a small-screen layout needs separate views.
- **Same code in the browser and Electron.** Desktop adds the KML/KMZ library, local file archive,
  crash recovery, native PDF reports and installers.

## Data integrity

- **CSV needs confirmation.** Column meaning is ambiguous, so a CSV always goes through the mapping
  screen. Never bypass it with automatic mapping.
- **Two records of every change.** Undo uses full snapshots, which are instant. Operations are also
  recorded with input and output hashes, so a sequence can be replayed and verified independently.
- **One quality-event detector** serves every view. The Map and 3D gap setting can differ from the
  default, so those two may mark different gaps.
- **SHA-256 at import**, kept in project archives, so corruption is detectable.
- **Times without a zone are UTC.** The importing computer's zone must never change the data.
- **One NMEA fix is one point.** GGA, RMC and GLL sentences merge only when their time and position match
  exactly.

## Technology

- **React 19 and strict TypeScript**, with native platform APIs (`File`, `Blob`, Web Crypto,
  `CompressionStream`) in place of npm equivalents. This sets the Node 22 minimum.
- **3D is drawn on a 2D canvas, not WebGL.** It avoids a large dependency and the projection maths
  stays auditable. The cost is speed on large tracks. Benchmark before replacing it, and keep the
  canvas as the fallback.
- **Electron is locked down.** The renderer is sandboxed with no Node access and reaches the main
  process only through `IPC_CHANNELS` in `electron/security.cjs`, with validated, size-limited
  payloads. `test/electron-integration.ts` fails on drift; `test/electron-fuses.ts` covers the fuses.
- **Runtime dependencies allow no high or critical advisories.** CI enforces it. Development
  dependencies are tracked but do not block. Actions are pinned to commit SHAs.
- **Tests use real data, not mocks**, because that is what catches format edge cases.

## Suite (Playback and Graph Analysis)

Decided 2026-09-27 and shipped in 0.8.0. Source comments refer to these by name.

- **One entry point.** `src/main.tsx` picks the app from `?app=`. There is one `index.html` and one
  Electron main process. The Workbench stays in `src/`, not `src/workbench/`.
- **Own windows, narrow preload.** Playback and Graph are read-only viewers. They use
  `electron/preload-suite.cjs` and never touch the Workbench's splash or unsaved-changes state.
- **Launch hand-off.** Main opens or focuses the window, waits for `suite:ready`, then sends
  `suite:load` as gzip bytes. The receiver validates them exactly as it validates a file.
- **`.jddc-playback` reuses the project codec.** It is the `.jddc-project` gzip-JSON archive without
  history, optionally saved uncompressed so a text editor can open it. There is no `.jddc-graph`.
  The original source format and metadata are preserved, and references to datasets outside the
  export are pruned.
- **Entities are identified by `Dataset.id`.** Callsign, aircraft type and colour are labels.
- **Kinematics are filled in on load, never overwritten.** They come from a user-run transform, not
  from import, so a viewer derives only the channels that are missing.
- **Pairwise metrics are never stored.** Range, bearing and closure rate depend on an alignment
  choice, so `src/core/analytics/pairwise.ts` computes them for both apps on demand. It interpolates
  linearly, never extrapolates and never bridges a gap over the caller's limit. Monotone cubic is
  for resampling that creates points.
- **Practical size is about 1.5–2 million points**, set by the archive's 512 MB decompressed limit.
  This is an estimate and has not been benchmarked.
