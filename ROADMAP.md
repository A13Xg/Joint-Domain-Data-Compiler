# Roadmap

Open work only. What shipped is in [`CHANGELOG.md`](CHANGELOG.md); why things are the way they are
is in [`docs/DECISIONS.md`](docs/DECISIONS.md). Each item appears once. When it ships, delete it here
and add it to the changelog.

Priority: **P0** next, **P1** soon, **P2** later. Size: S, M, L.

## Now: reliable from import to export

Goal of the next minor release: open a recording, see what needs attention, save and reopen the
work, and know exactly what an export keeps. Suggested order: 1–5 first, then 6–8, then 9.

| # | Item | Priority · size | Done when |
|---|---|---|---|
| 1 | **GPB export invents values.** `buildGpb` writes `0` for a missing elevation, time or channel, so on re-import the point sits at 0 m or 1970. It also turns text channels into `0`. This breaks the *never fabricate* rule. Needs a way to mark "missing" that stays readable for existing files. | P0 · S–M | A track with gaps survives a GPB round trip with the gaps intact. |
| 2 | **Export fidelity matrix.** Export one synthetic fixture holding every field the model allows to each format, re-import it, and compare field by field: kept, reduced precision, coerced or dropped. Include flags, text channels, missing heights, midnight, antimeridian and sub-millisecond time. | P0 · M | A committed, generated table that a test keeps honest. Every loss has an export-time warning. `.jddc-project` is lossless. |
| 3 | **Show what an export will lose.** One summary in the Export tab, driven by item 2. Also stop the preview serializing the whole dataset on the UI thread. | P1 · M | The summary matches an actual re-import, and large previews do not block. |
| 4 | **Explain import assumptions.** Show the mapping, time interpretation, units, and accepted, skipped and ambiguous row counts. Say so when a unit is unknown: today a CSV with no stated altitude unit silently defaults to metres. | P1 · S–M | Ambiguous units and times are visible before the data is accepted. |
| 5 | **Performance baseline.** Measure import, scan, transform, redraw, save and reopen at 100k, 500k and 1M points, including a workspace with real edit history, 3D with several tracks, and Playback at large sizes. No baseline is recorded today. | P0 · M | Raw timings, medians, peak memory and the machine are committed. Budgets come after measurement. |
| 6 | **Desktop Save / Save As.** *Save complete project* is a browser download even on desktop, so the app never knows the file's path. Write to a chosen path through a temporary file and rename. | P1 · M–L | An interrupted save leaves the previous file intact. |
| 7 | **Recent projects.** Needs item 6. Decide browser behaviour first (persisted file handles, or the plain picker). | P1 · S–M | Reopen without browsing; the list can be cleared. |
| 8 | **Warning review queue.** Next and previous issue across Track Health and the Point Inspector, returning to the same place. Never auto-apply a repair. | P1 · S–M | Usable by keyboard alone, and not dependent on colour. |
| 9 | **Share-safe reports.** A preset that leaves out source names, notes and exact positions unless chosen. Settle here whether reports may follow the display units; today they are always SI. | P2 · S–M | A marker string is absent from a redacted report, including hidden markup. |

## Testing and maintenance

- **Browser coverage gaps:** platform selection, Track Health override and restore, invalid preset
  entry, Point Inspector, 3D, non-GPX exports. Then recapture the guide screenshots.
- **CI runs no browser tests.** `check:e2e` covers two specs and `test:e2e` covers all. Decide which
  should gate a pull request.
- **Release evidence:** native Windows and Linux smoke results with each release; say plainly when
  macOS was not tested.
- **Operation version migrators**, so older recipes can replay where the meaning is preserved.
- **Unwired code, decide to use or remove:** `src/core/plugins/` (plugin registry),
  `src/ui/OperationHistoryPanel.tsx` and `src/ui/FormValidation.ts` are exercised only by tests.
- **Build-tool advisories:** `npm audit` reports some in development dependencies only. Runtime
  dependencies are clean, and CI keeps them so.
- **Known small issues:** the Points tab uses a fixed 5 s gap threshold, the altitude-profile check
  misjudges cropped tracks, outlier windows count samples rather than time, and the repair diff looks
  ahead only 64 points.

## Later

**Visualization:** multi-pane charts · histograms and Lissajous plots · multi-track divergence
heatmap · timestamp-accurate playback scrubbing linked to every view · 3D follow/chase camera.

**Transforms:** Kalman smoothing · cross-track error · memory-efficient undo. Undo keeps up to 50
full snapshots. Replay, *Restore original* and archive checkpoints all rely on the oldest one being
complete, so any delta scheme must handle those three first.

**Formats:** import the satellite detail held in FalconView GPB files · KML network links · NetCDF ·
HDF5 · a streaming XML parser for very large GPX and KML.

**Import and projects:** saved CSV mapping templates · batch import · project size summary before
saving, and a clearer message when an archive is rejected.

**Playback and Graph:** check for 60 fps · replay a chosen time window · separate desktop shortcuts (macOS cannot pass launch arguments) · choosing
among several datasets on load · terrain, drawing tools, tactical symbols and annotations · trend
lines and anomaly markers · video export.

**Accessibility:** finish the WCAG 2.1 AA audit (contrast, headings, focus styling, reduced
motion, live announcements) ·
colour-blind palettes · high-contrast theme and text size.

**Analysis:** fusion templates (GPS, INS, radar) · uncertainty estimates · anomaly detection ·
manoeuvre classification.

**Unscheduled, and a change of direction:** tablet and phone layouts · shared workspaces, comments
and per-user history · cloud storage and dataset versioning · REST API and webhooks · PostGIS tiles.
These conflict with *single user, local first* and need that decision revisited first.

## Known limits

| Limit | Effect |
|---|---|
| GPX and KML are parsed in memory | Capped at 150 MB and 1,000,000 points. |
| Map draws about 4,000 points by default | Display only, adjustable from 500 to 20,000. Exports use every point. |
| 3D uses a 2D canvas | Slower on large tracks; not yet measured. |
| Report comparison runs on the UI thread | Two long tracks can briefly freeze the export. |
| GPB is numeric only | Names, notes, provenance and quality flags are not stored. See [`docs/GPB.md`](docs/GPB.md). |
| Desktop-first layout | No tablet or phone support. |
| Windows builds are unsigned | SmartScreen may warn. Signing through SignPath is planned. |
