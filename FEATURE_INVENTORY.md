# JDDC Feature Inventory

An exhaustive reference for every control, behavior, and rule in the workbench. It is the source
material behind `public/user-guide.html`, and stands on its own as a developer reference.

**Organization:** By functional area (shell, pipeline, visualization, desktop).
**Scope note:** this describes what each control *does*. For why the app is shaped this way, see
`docs/DECISIONS.md`; for what is planned, `ROADMAP.md`; for what shipped, `CHANGELOG.md`.

---

## Part 1: App Shell & Global Controls

### Main Window
- **App logo and title/subtitle** — the app icon, then "Joint Domain Data Compiler" / "TSPI flight-data conversion & analysis workbench" (static branding)
- **Spinner** — displayed next to status light while async operations (import/analysis/build) are in progress; shows operation text ("Analyzing…", "Building dataset…", "Parsing…")
- **StatusLight** — persistent indicator: `idle` ("No datasets loaded"), `busy` ("Working"), `ok` ("Ready", shows dataset count), `warn` (N warnings), `error` (N errors); precedence: errors > warnings > ok
- **Release info button** (`v<version>`, next to the **?** help button) — opens a modal dialog
  showing the running app version (from `package.json` via `__APP_VERSION__`), the four key
  libraries JDDC is built on, "A13Xg Industries" copyright attribution, the AGPL-3.0 license
  notice with links to the license and the complete source code (the offer AGPL section 13
  requires toward network users of the browser build), and a disclaimer that the app is for
  notional data only and not a source of Truth/Evidentiary Data. In the desktop app only, a
  small-print note below it says that local copies of imported/exported files, and a
  crash-recovery file while work is unsaved, are kept in the archive folder on this machine and
  nothing is uploaded. Closes on Escape, backdrop click, or the Close button.

### Sidebar
- **"+ Load data" button** — opens hidden `<input type="file" multiple>` picker; accepts `.csv,.tsv,.txt,.gpx,.geojson,.json,.kml,.kmz,.nmea,.gps,.log,.gpb,.bin,.msnP5,.rpt,.teq`
- **Dataset list** — one row per loaded dataset (name, source format, point count `format · N pts`)
  - Click row → sets active dataset; if on Import/Mapping tab, switches to Overview
  - **Remove button (×)** — deletes dataset, history, operation records, recipes, bookmarks, fusion artifacts; reconciles Comparison refs; re-selects another dataset if removed one was active
- **"Supported in:" footer** — informational format badges (title = format description)

### Tab Bar
Always present; tabs enabled/disabled by state:
1. **Import** — always enabled
2. **CSV Mapping** — enabled only if pending CSV
3. **Overview** — enabled if dataset active
4. **Map** — enabled if dataset active OR desktop KML library available
5. **Charts** — enabled if dataset active
6. **Table** — enabled if dataset active
7. **Points** — enabled if dataset active
8. **Compare** — enabled if ≥2 datasets
9. **3D** — enabled if dataset active
10. **Transform** — enabled if dataset active
11. **Project** — enabled if ≥1 dataset
12. **Export** — enabled if dataset active
13. **Sources** — enabled if ≥1 dataset
14. **Fusion** — enabled if ≥2 datasets
15. **P5 Mission** — enabled if any loaded dataset has `sourceFormat === 'p5'`
16. **Settings** — always enabled

**Active dataset name** shown at right of tab bar; it shrinks into whatever the row has left and ellipsizes, with the full name on hover.

**Wraps, never clips** — the bar wraps onto a second row in a narrow window (tabs tighten below 1560 px). It used to be `overflow: hidden`, which made Settings unreachable at the default 1480 px window and everything after Project unreachable at the 1100 px minimum.

**`?` user-guide button** (header and Settings) — desktop: opens the bundled guide in an app window (see Part 24); browser: opens `user-guide.html` in a named tab.

### Global Progress & Control
- **Progress bar** — visible when `progress !== null` (CSV analysis/build); shows % + busy text
- **Cancel button** — visible only while building CSV; sets cancel flag, produces "CSV import cancelled." toast

### Global Undo/Redo
- **Undo button (↶)** — pops history; disabled when no history
- **Redo button (↷)** — re-applies future state; disabled when no future stack

### Log Dock
- **Collapsed bar** — shows "▲ log" button, single most-recent log line, counters (N err, N warn, N total)
- **Expanded state** — shows "▼ log" button, level filter select, text filter input, autoscroll checkbox, counters, Export & Clear buttons, scrollable log stream (time, level badge, category, message, detail JSON)

### Toast Stack
- Up to 3 toasts visible simultaneously; older ones drop off
- Each toast: icon (info/success/warn/error), message + optional detail, auto-dismiss (info/success 3.6s, warn 6s, error 9s), manual dismiss (×)
- Tone auto-inferred from message text unless explicit
- Roles: info/success → `role="status" aria-live="polite"`; warn/error → `role="alert" aria-live="assertive"`

### Global Escape Key
- Clears all point/range selection app-wide unless modal (RepairPreviewDialog, ConfirmDialog) intercepts with `stopPropagation()`

### Application Shortcuts (`src/ui/shortcuts.ts`)
- **Ctrl/⌘+O** — opens the load-data picker
- **Ctrl/⌘+S** — saves the complete project from any tab (switches to Project; ProjectPanel runs its own save via a `pendingSave` request, acknowledged in the same timer callback so it cannot run twice); with no datasets, a toast says there is nothing to save
- **Ctrl/⌘+Z** — undo; **Ctrl/⌘+Shift+Z** or **Ctrl+Y** — redo (same handlers as the Transform buttons)
- **F1** — opens the user guide
- Undo/redo are suppressed while focus is in a text-like field (its own undo wins); save/open/help work there too. Everything is suppressed while any `aria-modal="true"` dialog is open. Ctrl/⌘+S, Ctrl/⌘+O and F1 always `preventDefault` (no browser Save Page / Open File / Help)
- Keyboard undo/redo raise a toast saying what happened, or that there was nothing to undo/redo
- Hints on the Load data, Save complete project, Undo and Redo buttons

### Window-wide File Drop (`src/ui/useWindowFileDrop.ts`)
- Files dropped on **any** tab import; only drags carrying files are handled (text/link drags untouched)
- `dragover`/`drop` are preventDefault-ed, so a browser never navigates to a dropped file and loses the session
- The whole FileList goes to `onFiles` in one call, keeping `.msnP5`/`.rpt`/`.teq` pairing
- Enter/leave depth counter; a "Drop to import" overlay shows over every tab but Import

### Unsaved Changes Guard
- Browser: `beforeunload` prompt when `projectDirty`
- Electron: native close-confirmation dialog (text: "This project has unsaved changes. Closing now discards every change made since the last save."); buttons: "Close without saving" (closes) / "Cancel" (default, aborts close)

### Crash Recovery (Electron Only)
- **Snapshot** — while `projectDirty` and at least one dataset is loaded, a gzip `.jddc-project` snapshot is written 5 s after the last change to `<archive>/recovery/<DDMMMYY_HHMM>.tmp` (local time, no colon because Windows forbids it), via a `.partial` + rename; each write removes the previous snapshot
- **Cleared** — when the project becomes clean (saved, or emptied) and on a clean quit
- **Crash detected dialog** — at launch, if a snapshot is left over (or after Reload following a renderer crash): title "Crash detected", file name / saved time / size; buttons **"Clear cached state"** (deletes every recovery file, starts empty) and **"Recover session"** (default; restores the snapshot through the normal archive validator and leaves it marked unsaved). Escape and backdrop clicks are ignored: one of the two must be chosen
- **Unanswered prompt** — quitting without choosing keeps the snapshot for the next launch

---

## Part 2: Import & Data Loading

### ImportView Tab
- **Dropzone** — "Drop TSPI data here" / "or click to browse"; reflects the window-wide drag state (`.drag`); the drop itself is handled window-wide so a drop here imports once; keyboard operable (`role="button"`, Enter/Space browses)
- **Format pills** — one per INPUT_FORMATS (CSV/TSV, GPX, GeoJSON, KML/KMZ, NMEA 0183, GPB, EAG, P5 CTS mission); informational
- **Conversion matrix note** — explains unified point model, export targets, auto-detection (DMS/comma decimals, epoch/Excel/ISO times)

### File Ingestion Logic
- **`.kml/.kmz` on desktop** → saved to persistent KML/KMZ library; `.kmz` requires Electron
- **`.txt` ambiguity** → sniffs content to disambiguate EAG vs CSV
- **CSV/needs-mapping** → routed to `analyzeCsv` (Web Worker), opens Mapping tab on completion
- **`.msnP5`** → read via `importP5File`; `.rpt` and `.teq` of the same basename dropped in the same batch are paired with it. The index is cross-checked against the layout derived from the recording; the `.teq` is carried verbatim for export and flagged if its start clock disagrees. Produces one dataset per instrumented roster slot (labelled `<file> — slot N <callsign> <id>`, unique even when two slots share an identity) and switches to the P5 Mission tab
- **`.rpt` / `.teq` on their own** → skipped with a log note; they are P5 companion files, not importable sources
- **P5 point budget** → truncates with a per-track warning rather than throwing: a 450 MB recording is this format's normal case, not a runaway file
- **All other formats** → parsed directly, added via `addDataset`
- **Every imported file** (except KML/KMZ) mirrored into local file archive (desktop best-effort)

### File Archive (Electron Only)
- **`archiveFile(direction, name, data)`** — saves timestamped+UUID-suffixed copy of imported/exported file
- **`revealFileArchive()`** — opens archive folder in OS file manager
- Exposed in ProjectPanel as "Open archive folder" button

### KML Library (Electron Only)
- **`listKmlLibrary()`** — enumerate stored KML/KMZ files (sorted newest-first)
- **`saveKmlLibraryFile(file)`** — persist imported KML/KMZ
- **`readKmlLibraryText(name)`** — read/extract KMZ
- **`removeKmlLibraryFile(name)`** — delete from library
- **`reseedKmlLibrary()`** — re-fetch bundled/remote overlays
- **`revealKmlLibrary()`** — open library folder in OS file manager

---

## Part 3: CSV Mapping Panel

### Summary Strip
- Delimiter, column count, sampled rows, "N valid in sample" (read-only)
- Valid count shown with `warn` styling if 0

### Preview & Configuration
- **"Preview first N physical rows" `<details>`** — expands raw sampled table
- **"Header interpretation override" checkbox** — toggles `additionalHeaders` mode; shows auto-detected count + confidence + reason
- **"Data begins after row" number input** — sets `dataStartRow` (min 0, max sampled-1)
- **"Why row 1 looks like a header / does not" `<details>`** — lists heuristic reasons per column

### Column Mapping (Required: Lat/Lon)
- **Latitude dropdown** — required; shows confidence % when ≥45%; includes InfoTooltip (column name, type, 4 sample values)
- **Longitude dropdown** — required; same as above
- **Build disabled** until both lat/lon mapped

### Optional Mappings
- **Elevation dropdown** — optional; unit select ("Meters" / "Feet")
- **Timestamp dropdown** — optional; format select ("Auto-detect", "ISO 8601", "Epoch seconds", "Epoch milliseconds", "Epoch microseconds", "Excel serial date", "IRIG range time")
- **Name dropdown** — optional
- **Description dropdown** — optional

### Column Swap Hint
- **"⚠ Reversing latitude/longitude yields more valid points…"** + **"Swap" button** — shown only if swapped count ≥ max(8, 1.5× current)

### Build Action
- **"Build dataset from full CSV" button** — dynamic label ("Building dataset…" while busy); streams full CSV through mapping, computes checksum, creates dataset, switches to Overview
- Disabled until lat/lon mapped and not already building

---

## Part 4: Data Transformation (TransformPanel)

### Global Controls
- **Undo / Redo buttons** — pops/pushes history; disabled per state
- **Point count readout** — read-only current state
- **"Scope to selection" checkbox** — limits ops to selected index range where supported; disabled when no range selected
- **"Preview repairs" checkbox** — tooltip "Draw original & proposed repair on one frame, apply nothing until Accept"; toggles repair-gate gating (session-only, not persisted)
- **"Restore original" button** — with dynamic title; opens ConfirmDialog; resets to original import, clears operation history

### Presets, auto-suggestions and fixes (every card)
- **Preset fields** — every threshold is a select of three progressive presets with their values (e.g. "Strict ≈ 2.5 σ / Moderate ≈ 3 σ / Relaxed ≈ 4 σ", "Small / Medium / Large", "Light / Moderate / Heavy") plus **"Custom value…"**, which reveals a text box validated inline (empty, non-numeric, out-of-range and non-integer entries are rejected, never coerced to 0) and shows the nearest tier ("≈ Moderate")
  - Tiers are computed per dataset from its **platform** and its own median sample interval (Δt) and step length (`src/core/platform/presets.ts`)
  - The **suggested** tier is marked "(suggested)" in the list; while the value in use is the suggestion (or a value a fix pre-filled) the control is outlined with a violet **glow** and shows a **wand** icon whose tooltip says why it was suggested
  - **"?" help tooltip** on every preset field, motion-profile picker, duplicate policy, interpolation, shift-time and offset-elevation field: what the number means with worked examples (σ, ε, α, θ turn rate, Δt, decimal places ≈ metres)
  - Presets re-seed to the new suggestions when the active dataset or its platform changes
- **Motion profile pickers** default to the dataset platform's profile (wand + glow while selected); options: Person, Ground vehicle, Marine, Fast aircraft, Slow aircraft, Helicopter, None (vector-only)
- **Recommended repair order** (`<details>`, open) — checklist for the dataset's platform: Drop invalid → Drop untimed → Sort → De-jitter → Repair outliers → Fill gaps → Derive kinematics, each with a live status badge (✓ done / ! needed / ? check / · optional), a detail ("12 untimed", "3 gap(s) over 15 s") and a **"Go →"** button that scrolls to and highlights that card with presets applied
- **"Needs first" notice** inside De-jitter, Drop outliers (when reconstructing), Fill gaps and Resample to fixed rate when a prerequisite is unmet (invalid coordinates, untimed points, out-of-order or duplicate timestamps), with one **fix button** per prerequisite ("Drop 12 untimed point(s) →", "De-jitter timestamps (nudge) →")
- **Focused card** — a card opened by a fix/remedy/Go button glows, shows the wand in its title and the reason it was opened; its suggested values are pre-filled and wand-marked
- **Next-steps banner** — after an Apply, names what the change set up (e.g. "Fill 2 new gap(s) →" with the gap threshold Track Health uses, "Re-derive kinematics →"); after a blocked Apply, lists the prerequisites with fix buttons; "Dismiss"
- **Report tiers** — each Apply records how every tiered parameter was chosen ("Moderate ≈ 15 s" or "Custom 7 s ≈ Moderate") beside the operation record; the HTML report prints them

### Operation History & Named Recipes
- **"Operation history (N)" `<details>`** — lists last 20 ops reverse-chrono with time + summary; flags non-replayable entries
- **"Replay verified history" button** — replays all history against retained original snapshot; disabled + shows reason if no source
- **Recipe name field** — placeholder "e.g. clean and derive"
- **"Save named recipe" button** — disabled + shows reason unless history is replayable, source exists, name non-empty
- **"Named recipes (N)" `<details>`** (open by default) — lists recipes with op count; shows "— loaded" tag
  - **"Load" button** per recipe
  - **"Replay" button** per recipe
  - **"Delete" button** per recipe → opens ConfirmDialog

### OpGroup: Validity & Structure
1. **Sort by time** — Apply button; orders points chronologically; untimed last
2. **Swap lat/lon** — Apply / Apply to range button
3. **Drop invalid coordinates** — removes points whose lat/lon is missing or out of range (full dataset only). Does **not** remove untimed points
4. **Drop untimed points** — removes points with no timestamp (e.g. CSV rows whose time would not parse); description shows the live untimed count; Apply disabled when there are none (full dataset only). Registered operation `drop-untimed`
5. **De-jitter timestamps** — duplicate policy select (nudge +ε / drop / average); ε(ms) preset field; Apply / Apply to range. Average merges along the short arc (antimeridian- and heading-safe)
   - drop/average cannot be scoped; Apply button disabled when scoped + non-nudge
6. **Clip to time window** — start/end ISO or epoch fields; "untimed points" select (keep/drop); Apply button
   - Disabled when no time bounds; blank fields fall back to selection/full bounds

### OpGroup: Outliers & Smoothing
1. **Drop outliers** (operation v3) — channel checkboxes (position/elevation/speed); window, σ presets; motion profile; "reconstruct" checkbox; context points preset
   - Detection is iterated to a fixed point (worst point of each cluster replaced by its neighbours' prediction, neighbourhood re-scored, ≤ 25 passes) so a re-scan after the repair finds nothing new at the same spot; summary says "converged in N passes" or that the pass cap was hit
   - Reconstruction refits **only the channels that tripped** (an elevation spike gets a new elevation, not a new position) and is gated only on the dimensions it changed; acceleration and turn rate are judged over ≥ 1 s
   - Reconstructed points keep their existing quality flags plus `interpolated` and `outlier_reconstructed`; derived channels on them are marked stale
   - Reconstruct disabled + forced off if any point untimed; warning when removing instead ("opens gaps")
   - Apply disabled unless channel selected
   - Supports selected-range scope (detection uses full track)
2. **Elevation filter** — mode select (rolling median / EMA / Hampel); mode-specific fields; Apply / Apply to range
3. **Smooth** — window preset; position/elevation checkboxes; Apply / Apply to range. Changed points flagged `smoothed`; summaries report the effective window when an even value widens it
   - Apply disabled unless at least one channel checked

### OpGroup: Density & Precision
1. **Reduce points** — mode select (dedupe / decimate / simplify); mode-specific preset field; Apply button (full dataset only). Simplify unwraps longitude so dateline-crossing tracks simplify correctly
2. **Round precision** — coordinate decimals, elevation checkbox + decimals, numeric channels checkbox + decimals; Apply / Apply to range

### OpGroup: Resampling & Gaps
1. **Resample to fixed rate** (operation v2) — rate (Hz) preset (Sparse / Native / Dense from the track's Δt); interpolation select (linear / step); "skip large gaps" checkbox + max-gap preset; Apply button with progress + Cancel while running (Web Worker)
   - Full dataset only; integer-millisecond grid; heading-type channels interpolated across 0°/360°; a value present on only one side of an interval is not carried across it; warns with the number of untimed points discarded and grid samples skipped
2. **Resample by distance** — interval (m) preset; Apply button; Fritsch–Carlson monotone cubic (full dataset only); keeps declared channel definitions; warns when elevation is dropped
3. **Fill gaps** — gap threshold, sample interval, context points presets (threshold suggested = the gap Track Health grades against; interval suggested = native Δt), motion profile; Apply button
   - Full dataset only; requires strictly increasing timestamps
   - Apply disabled when sample interval > gap threshold
   - Inserted points flagged "interpolated"; fills skipped if motion profile violated

### OpGroup: Derive
1. **Derive kinematics** — Apply button; computes distance, speed, heading, turn rate, accel, sample timing (full dataset only)
2. **Shift time** — seconds field with help tooltip; Apply button (full dataset only)
3. **Offset elevation** — meters field with help tooltip; Apply button (full dataset only)
4. **Declare references** — altitude reference (MSL/HAE/AGL/PRESSURE/UNKNOWN) and time reference (UTC/GPS/TAI/LOCAL/UNKNOWN) selects, seeded from the dataset and re-seeded when it changes; Apply disabled until something differs. Registered operation `declare-references`: recorded, undoable, replayable, fuzz-covered params. Relabels only — never converts values; relabelling an already-declared reference warns that nothing was converted. Unblocks Compare/3D/Fusion compatibility
### Repair Gate Logic
- With "preview repairs" on + visualizable diff → RepairPreviewDialog, destructive ConfirmDialog never shown for that run
- With "preview repairs" off (or no visualizable diff) → destructive ConfirmDialog used instead
- Resampling also routes through repair gate check

---

## Part 5: Repair Preview Dialog

### Structure
- **Dialog title** — "{operation title} — proposed repair"
- **View tabs** (role=tablist) — "Plan view" / "Profile" (only if multiple views available)
  - Plan: position/geometry changes
  - Profile: elevation/time changes

### Visualization & Details
- **`TrackDiffPlot`** — before (Original, muted/dashed) vs after (Proposed, solid); added/removed/moved markers; scale bar
- **Fact list** — structured before/after facts
- **Optional note** — "Scoped to selected range X–Y" if applicable
- **Warnings list** — if any, shown with `warn` styling

### Actions
- **"Revert" button** — discards repair, track unchanged, logs "Reverted: {summary}"; has initial focus
- **"Accept" button** — applies repair via normal transform pipeline (undoable)
- **Escape key / backdrop click** — both act as Revert; `stopPropagation()` prevents global selection clear
- **Footer note** — "Nothing has been applied yet. Closing this reverts."

---

## Part 6: Point Inspector Panel

Mounted only on Charts tab, next to TimeSeriesChart.

### Visibility & Edit Mode
- Renders `null` if no point selected
- **"✎ Edit" chip button** — tooltip "Edit this point"; begins edit; shows warning box on first unlock per dataset
- **Warning box** — "Editing writes real values into this track. Change recorded as undoable operation, but derived channels (speed/heading) not auto-recomputed."
  - **"Understood, unlock fields" button** — acknowledges, unlocks fields
  - **"Cancel" button** — dismisses without unlocking
- **"✓ Apply" chip button** — tooltip "Apply changes"; validates draft, commits via `edit-point` operation (undoable)
  - Shown only while unlocked
- **"Cancel" chip button** — tooltip "Cancel edit"; discards draft, re-locks fields
  - Shown only while unlocked

### Scalar Fields
All read-only by default; editable text inputs when unlocked:
- Latitude, Longitude, Elevation (m), Time (UTC), Name, Description
- Lat/Lon parsed via `parseCoordinate`; Elevation via `parseNumber`; Time via ISO parse
- Unparsable values → inline error text ("Latitude could not be parsed"); blocks Apply

### Extension Channels
- One row per `point.ext` key; read-only by default
- Editable text input or checkbox (for booleans) when unlocked
- Value coerced to original type
- **"stale" badge** — tooltip "Computed before manual edit changed an input. Re-run Derive kinematics to refresh."; marks channels in `point.provenance.staleChannels`

### Channel Details
- **"Channels (N)" `<details>`** (open) — expands extension-channel list; only shown if point has extension channels

---

## Part 7: Visualization: Map

### Display & Basemap
- **Display mode select** — "Path + Points" / "Path only" / "Points only"
- **Basemap select** — "OpenStreetMap" / "OpenStreetMap Dark" / "OSM Humanitarian" / "OpenTopoMap" / "offline grid"
- **Basemap error banner** — "⚠ Basemap tiles failed to load (offline?) — track data still fully usable." + "Switch to offline grid" button (only when tiles error and basemap ≠ none)
- **Basemap network notice** — "Basemap requires network access; local track data does not." (while basemap status unknown)

### Visualization Controls
- **Color-by select** — "none", "elevation", plus remaining numeric channels
  - Color legend swatch (gradient bar with min/max labels) shown only when `colorBy !== 'none'` and values exist
- **Split-gaps input** — sets `maxGapMinutes`; gaps beyond threshold break polyline, mark quality events
- **Density toggle** — show/hide spatial density heatmap
- **Density cell size input** — meters (min 1, step 50); only shown when density checked
- **Offline grid basemap** — draws a zoom-adaptive lat/lon graticule (`graticuleStep`/`graticuleLines`); latitude labels on the right edge, longitude labels along the bottom (skipped under the scale bar), wrapped into ±180
- **Scale bar** — lower-left, 1/2/5×10ⁿ in display units (m/km or ft/NM), measured at the view's vertical centre
- **Measure toggle** (`aria-pressed`) — click map to add vertices A, B, C…; clicking a sample snaps to it without selecting; panel ("Measurement" region) lists each leg's distance and initial true bearing, and the total; **Undo point** / **Clear**; method stated: great-circle on a spherical Earth (R = 6,371,008.8 m); crosshair cursor while active

### Navigation & Fit
- **Fit active button** — fits map to active track's rendered points
- **Fit visible button** (N) — fits to active + all other visible datasets; only shown when `otherTracks > 0`; N = count+1
- **Fit range button** — fits to current index-range selection; disabled unless range with valid positions exists

### Data Summary & Selection
- **Hover cursor marker** — drawn over the hovered sample, non-interactive so a click reaches the sample underneath (before this, map click-to-select never worked)
- **Point/valid count readout** — "{n} valid pts · {m} drawn" (m = downsampled to `mapPointBudget` from Settings)
- **Selection chips:**
  - **Point chip** — label "selected #{index}"; jump ("Centre the map on this point") / clear
  - **Range chip** — label "range {start}–{end}", tone `range`; jump ("Fit map to this range") / clear
- **Other-visible-tracks legend** — "other visible:" + colored name chips; only shown when other tracks visible

### Interaction
- **Pan/zoom** — `MapContainer` (`src/ui/leaflet/`, in-house bindings over Leaflet that replaced react-leaflet in 0.9.2 for license compatibility) with `scrollWheelZoom` enabled
- **Point click-to-select** — clicking CircleMarker toggles point selection (mode ≠ `path`)
- **Point hover** — sets `hoverIndex`, shows cyan ring + "cursor #N" tooltip (mode ≠ `path`)
- **Point tooltip** — mono block: index, lat/lon, notional warning, "selected range", elevation, ISO time, name, channel value

### Quality & Overlays
- **Quality event markers** — amber circle (gap) / red dashed (coordinate jump); tooltip shows event kind + explanation
- **Start/end markers** — green "start" / red "end" circle markers
- **Selection highlight polyline** — thick yellow line for selected index-range (mode ≠ `points`)
- **Other-track rendering** — colored polylines/polygons per dataset (by `sourceFeatureIndex`); capped at MAX_OVERLAY_SHAPES × MAX_OVERLAY_SHAPE_POINTS
- **Empty state** — "No valid coordinates to display." (still shows overlay panel)
- **Auto resize** — ResizeObserver calls `invalidateSize()` on container resize

---

## Part 8: Visualization: Map Overlay Panel

### Library Management
- **Drawer toggle** — "Overlays" / "Overlays (v/n)"; collapses/expands overlay manager with visible/total count
- **Overlay library picker** — `<select>` placeholder "Select a KML/KMZ overlay…"; shows `visibleEntries`
- **Show selected button** — adds picked library file as visible overlay; disabled while busy; rejected if name/source-key too long or MAX_OVERLAY_COUNT reached (specific error messages)
- **Import overlay button** — "+ Import overlay"; opens hidden file input (`.kml,.kmz` multiple)
- **Refresh button** — reloads library from disk/session, reconciles overlay state; disabled while busy
- **Reset bundled seed button** — restores bundled KML files without overwriting existing; Electron-only; disabled while busy
- **Open folder button** — reveals KML/KMZ library folder in OS file explorer; Electron-only
- **Stored file count** — "{n} stored file(s)" (informational)
- **Error line** — "✕ {message}"; `role="alert"` (e.g., rejection reasons, "KMZ requires Electron", "not a .kml/.kmz file")
- **Status line** — "✓ {message}"; `role="status"` (e.g., "Saved N file(s)…", "{name} is now visible…")

### On-the-Map List
- **Heading** — "On the map"
- **Empty state** — "No overlays shown yet. Use 'Show on map' below on a stored file."
- **Per-overlay row:**
  - Visibility checkbox — `aria-label="Toggle visibility of overlay {name}"`
  - Source badge — "📦 Bundled seed" / "🗂 Project" / "📁 Library"
  - Status line — "✓ Ready" / "⚠ Missing source file" / "✕ Failed to load"
  - Opacity slider — 0–1, step 0.05; shows `{pct}%` readout; `aria-label="Opacity for overlay {name}"`
  - Reorder buttons — "▲" / "▼"; `aria-label="Move overlay {name} up/down"`; disabled at list ends
  - Remove from map button — removes overlay (keeps library file)

### KML/KMZ Library Table
- **Columns** — file | kind | size | modified | actions
- **Empty state** — "No KML/KMZ files stored yet."
- **Bundled badge** — "📦 bundled" (marks seed files)
- **Per-row actions:**
  - "Show on map" — same as library picker + Show button
  - "Import as track" — routes KML/KMZ through normal dataset-import flow
  - "Remove" — deletes from library after native `window.confirm` dialog; also removes overlays referencing it

### Explanatory Copy
- "Files uploaded here are separate map overlays, not TSPI datasets…"

---

## Part 9: Visualization: Charts

### Chart Type & Preset
- **Chart type selector** — (delegates to ChartTypeSelector) "Time Series" / "Scatter" / "Area"
- **Mismatch warning banner** — "⚠ This chart type doesn't match your data." + validator reason + "Switch to {recommended}" button
- **Auto-correction toast** — "'{old}' doesn't fit this dataset — switched to '{new}'." (when dataset changes underneath incompatible chart type)
- **Preset select** — options: "Altitude over time", "Ground speed over time", "Vertical speed over time", "Heading and turn rate", "Sample timing", "Altitude over distance"; applies bundled channel/x-axis combo, resets zoom

### Channel Management
- **Channel chips** — one per available channel (label = channel name); toggles that channel on/off in plot; active chip colored per palette
- **X-axis select** — "time" (if `hasTime`), "index", "distance" (if `hasDistance`), plus "{channel} (channel)" options when scatter
  - Manual selection resets preset to "custom", resets zoom

### Selection & Navigation
- **Selection chips:**
  - **Point chip** — label "point #{index}"; jump ("Zoom chart to this point") / clear
  - **Range chip** — label "range {start}–{end}", tone `range`; jump ("Zoom chart to this range") / clear
  - **Multi-select chip** — label "set of {n}", tone `set`; clear only (no jump)
  - Shown when corresponding selections active
- **Delete points button** — "Delete {n} point(s)"; confirms via dialog, then deletes set (undoable from operation history); requires `onDeletePoints` prop, non-empty set
- **Reset zoom button** — "Reset zoom ×"; clears both X and Y zoom domains; only shown when zoomed

### Export
- **Export SVG button** — title "Export the current chart view as a standalone SVG file"; serializes & downloads/archives
- **Export PNG button** — title "Export the current chart view as a PNG image"; rasterizes & downloads/archives

### Interaction
- **Click-to-select** — click (no drag) selects nearest sample on reference series; distance-unbounded nearest search
- **Drag-to-zoom** — dragging on plot zooms X to span; pixel span ≥ 5px else treated as click
- **Wheel zoom (X)** — mouse wheel zooms X-axis, cursor-anchored
- **Shift+wheel / trackpad swipe** — pans X domain
- **Ctrl/⌘+wheel** — zooms Y domain (fraction of each series' span), cursor-anchored
- **Ctrl/⌘+shift+wheel** — pans Y domain
- **Ctrl/⌘+click** — toggles nearest sample into delete set (only when reference series not downsampled)
- **Ctrl/⌘+drag** — adds samples between drag endpoints to delete set (same precondition)
- **Shift+click** — extends delete set from anchor to clicked sample (same precondition)

### Display
- **Hover crosshair + readout** — persistent mono line: "cursor {x}" + per-series "{key} ({unit}): {value}"
- **Quality event markers** — vertical lines (solid/dashed/dotted by severity); `title="{kind} ({severity}): {explanation}"`
- **Time/x-range summary** — "{axis} range" / "start {..}" / "end {..}" / "(zoomed view shown above)" when zoomed
- **Range statistics readout** — "{n} pts", distance (m), duration (s), per-channel "μ {mean} · {min}–{max}"; only when range selected
- **Quality event count line** — "⚠ {n} quality event(s) detected…"; only when events exist
- **Gridline values** — the 25/50/75% gridlines carry the values of the first two plotted series (left and right edges, in series colours); min/max still printed per series
- **Interior x ticks** — three, between the full start/end labels; time of day (`HH:MM:SS.sZ`) on a time axis
- **Usage hint text** — documents gestures; conditional sentence: "Ctrl/⌘+click or +drag adds to delete set…" OR "Zoom in to build delete set…"; note about downsampling budget (Settings)

### Chart Legend
- One entry per **plotted** series, in plot order, with the swatch in the exact colour the line is drawn with
- **Hide** per entry — removes that series from the chart through the same toggle as its channel chip (the entry disappears with it; re-select the chip to restore)
- Standalone `ChartLegend` still defaults to a dataset's plottable channels and an 8-colour palette when no `channels` / `colorFor` are passed
- **Fixed in 0.7.0:** it used to keep visibility state of its own that nothing plotted from, so its Show/Hide buttons did nothing, and it omitted elevation

### Chart Type Selector
- **Buttons** — "Time Series" / "Scatter" / "Area" (`role="group"` labeled "Chart type"); `aria-pressed` marks active
- **Disabled-button tooltip** — title = validator reason string when invalid:
  - Time Series: "Dataset has no timestamp data; time-series charts require a time value on each point."
  - Scatter: "Scatter charts require 2+ numeric channels (found {n})."
  - Area (no time): "Dataset has no timestamp data; area charts require a time value on each point."
  - Area (no channels): "Area charts require 1+ numeric channel (found {n})."
- **Accessible label** — `aria-label="{label} chart, unavailable: {reason}"` (screen-reader)

---

## Part 10: Visualization: Data Table

### Filtering & Control
- **Filter input** — placeholder "filter rows…"; free-text substring filter across all values
- **Row count readout** — "{shown} / {total} rows"
- **Export visible CSV button** — downloads/archives currently filtered+sorted rows **at full precision** (raw values, never the grid's display rounding — fixed after 0.7.0, see CHANGELOG Unreleased); disabled when zero rows
- **Grid height** — fills the tab (ResizeObserver; min 260 px); was a fixed 460 px
- **Column widths** — per-column minimums: time fits a whole ISO instant, channel columns fit their names; coordinates display with six decimals
- **Quality-events-only checkbox** — filters to quality-event-flagged rows; only shown when events exist
- **Next quality event button** — selects next flagged point after current (wraps); only shown when events exist
- **Selected-range-only checkbox** — filters to active index range; only shown when range exists

### Selection & Navigation
- **Selection chips:**
  - **Point chip** — label "selected #{index}"; jump ("Scroll to this row") / clear
  - **Range chip** — label "range {start}–{end}", tone `range`; jump ("Scroll to start of range"; unchecks "selected range only" on clear) / clear
  - **Multi-select chip** — label "set of {n}", tone `set`; jump ("Scroll to first selected") / clear
- **Delete set button** — "Delete {n} point(s)"; confirms via dialog, then deletes; only shown when set non-empty
- **Selection hint text** — "Ctrl/⌘+click a row to add/remove from delete set; shift+click extends it to a range." OR (when sorted/filtered) "shift+click adds one row at a time."; plus arrow-key navigation hint + role/modifiers

### Interaction
- **Column header sort** — click cycles ascending → descending → unsorted per column; shows "▲"/"▼" arrow
- **Row click select** — click toggles that point (toggle mode)
- **Row Ctrl/⌘+click** — toggles row into delete set
- **Row Shift+click** — extends set-range from anchor (natural order) or single-toggle (when sorted/filtered)
- **Row hover** — sets shared hover selection; syncs Map/Chart/3D cursor
- **Keyboard grid navigation** — ArrowUp/Down/Home/End/PageUp/Down move focus; Enter/Space activate (respects Shift/Ctrl modifiers); implemented in `handleGridKeyDown`
  - Grid has `tabIndex=0`, `role="grid"`
- **Auto cross-panel scroll** — scrolls grid to bring point/hover selected elsewhere into view (unless sorted/filtered/searched)

### Visual Indicators
- **Row flags** — "⚠" prefix on index cell + `quality-flagged` styling + `title` listing event kinds
- **Empty dataset state** — "This dataset has no points to visualize."

---

## Part 11: Visualization: Track Health Panel

### Platform
- **Platform select** in the header — Person, Ground vehicle, Boat, Fast plane (fighter), Slow plane (tanker / ISR), Helicopter, Unconstrained; the detected platform is marked "(detected)" and, while the platform is still the auto-detected one, the select glows with the wand (tooltip: confidence and evidence)
  - Changing it records the choice on the dataset (not an undo step; saved with the project) and re-scans with that platform's thresholds
  - Projects saved before platforms existed show "Not set — aircraft defaults" and keep the historical thresholds until a platform is chosen
- **"?" help** — what the platform controls

### Health Score
- **Health score badge** — numeric score + label ("Excellent"/"Good"/"Fair"/"Poor"), colored by band (≥90 green, ≥75 blue, ≥60 amber, else red)
  - Shown only when scan status `ready` and `report.status === 'scored'` with non-null score
- **Re-scan button** — "Re-scan" / "Scanning…" while busy; disabled while scanning
- **Scanning progress** — Spinner + ProgressBar (indeterminate if no total)

### Loading & Error States
- **Skeleton loading** — 6 placeholder check rows while scanning and no report yet
- **Scan error** — "Scan failed: {error}" + "Retry" button
- **Blocked state** — "Unreliable — cannot score" + blocking reason
- **Unscoreable state** — "Not enough data to score" / "No weighted check could run against this track."; or "No scored checks remain" when every scorable check is overridden or N/A
- **Override note** — "{n} failed check(s) overridden and excluded from the score; the other checks keep their weights"

### Per-Check Rows
- Badge "Pass" / "Fail" / "N/A" / "Overridden"
- Check label
- Points: "{awarded}/{weight}" or "gate" or "—" (overridden: "—")
- Checks: Schema / Parse (gate; live invalid-coordinate and untimed counts, then "Import notes" that describe the original file and may already be resolved), Altitude Profile (fixed-wing only), Speed Envelope (platform band), Time Order & Span (also reports duplicate and untimed timestamps), Outliers (iterative, platform turn rate), Stagnant (platform radius/duration), **Gaps / Continuity** (new, weight 10: dropouts longer than the larger of the platform allowance and 3 × Δt; fails when > 2% of the span is lost; listed only when a platform is set), GPS Fix Quality (informational)
- **Override…** (failed, weighted checks only) — reveals a confirmation checkbox ("I have reviewed this failure and want it excluded from the score…") and **Confirm override** (disabled until checked) / Cancel. An overridden check stays visible with its findings, is excluded from the score like N/A, and is listed in the HTML report. **Restore to score** undoes it
- Summary text
- Optional detail bullet list

### Repair & Drill-Down
- **Repair flagged points button** — runs drop-outliers reconstruction at the scan's thresholds and the platform's motion profile, through the Accept/Revert preview; shown whenever the outlier check has flags. If untimed points or non-increasing times block reconstruction it no longer falls back to removal: a toast names the blocker and the Transform tab opens at the fix
- **Repair helper text** — explains the method (refit only tripped channels, at the platform profile and scan thresholds)
- **Fix in Transform → buttons** — one per remedy a check reports (Drop invalid, Drop untimed, Sort by time, De-jitter, Fill gaps with the scan's own gap threshold and native Δt), each with a one-line reason; opens the Transform tab at that card with the presets pre-filled and wand-marked
- **Flag chips** — button per flag (label = flag.label); `title="Show on map"` or `"Show on chart"`
  - Drill-down: selects flagged point/range in selection state, switches to Map or Charts tab
- **Meta footer** — "{n} points", "{n} warning(s)" (warning count only if > 0)

### Hook: useTrackHealthScan.ts
- Runs scan on Web Worker (`track-health-scan` task)
- Auto-triggers on dataset identity change (debounced zero-delay timer)
- Cancels superseded runs
- Exposes `rescan()` for button clicks

---

### Import Summary Card (`src/ui/ImportSummaryCard.tsx`)
- Floating, **non-modal** card (bottom-right, no backdrop or focus trap) after each user file import (CSV, GPX, GeoJSON, KML/KMZ, NMEA, GPB, EAG, P5); queued one per file ("N more waiting"); not shown for project restore, Fusion, Notional smoothing, P5 rebuild or overlay-as-track
- Shows: start, stop, elapsed, point count, median sample interval, untimed count and invalid count (when > 0)
- **"What is it?"** platform select, pre-selected by detection with wand + glow (tooltip: confidence and evidence); low-confidence guesses say so
- **Confirm** records the platform as the user's; **Later** keeps the auto-detected platform (changeable in Track Health)

---

## Part 12: Visualization: Track Metrics & Stats

### TrackMetricsPanel (read-only report)
- **Metric cards** — "Elapsed", "Distance", "Max speed", "Min speed", "Max altitude", "Min altitude"
- **Time span table** — start, stop, elapsed, avg rate, ordering (ascending / out-of-order)
- **Point accounting table** — total, valid/invalid coords, with timestamp, with elevation, duplicate coords, plus provenance counts (Interpolated, Hampel-corrected elev, EMA-smoothed elev, De-jittered timestamp, etc.)
- **Dropped at import table** — (only if any) humanized reason rows + total offered
- **Metadata detected table** — file/size/parser/imported-at, coordinate system, altitude/time reference, format-specific fields (GPX creator, EAG platform/exercise/mission, GPB track name); or "No metadata detected…"
- **Footnote** — speed derived from great-circle distance (only if speed stats exist)

### StatsPanel (read-only report)
- **Metric cards** — "Points", "Valid coords", "Distance", "Duration", "Avg rate", "Max speed", "Elev gain", "Elev range"
- **Import platform confirmation card** — queued after file imports on Overview; Confirm records the selection, Later retains detection. Hidden on other tabs without discarding the queue.
- **Import summary** (if `dataset.metadata.source` exists) — file, accepted/warnings, checksum (sha256 truncated + full in title), parser, references
- **Bookmarks section:**
  - Heading "Bookmarks (n)"
  - Label input (placeholder "Select a point to bookmark it" or "Label (default: Point #{i})"); disabled when no point selected
  - "Bookmark current point" button; disabled when no point selected
  - Bookmark list (button per bookmark = label; shows index + ISO time); empty state: "No bookmarks yet…"
  - Remove bookmark button ("×"; `aria-label="Remove bookmark {label}"`)
- **Selection controls:**
  - Start time / End time `datetime-local` inputs (step 0.001)
  - "Select time range" button; disabled unless both parse
  - Time-range selection chip (label "{isoStart} → {isoEnd}", tone `range`); clear only
- **Segment chips** — button per detected segment ("{kind}", "#{start}–{end}", "{n} pts"); selects that segment as active range; empty state: "No segments available."
- **Keyboard shortcuts hint** — documents ←/→ (cursor), Shift+←/→ (extend range), Enter (select cursor), Home/End (jump), Escape (clear)
  - **Note:** this is documentation only; implementation lives elsewhere
- **Data-quality list** — Coordinate validity / Timestamps present / Time monotonic / Elevation present / Duplicate coords; ✓/! with detail
- **Quality-event summary** — "Detected events: {n}" + counts by kind (gaps, dup timestamps, coord jumps, invalid coords, elev spikes, elev flatlines); or "No additional timing/coord events detected."
- **Time-span / bbox readouts** — ISO start→end, lat/lon bounding box
- **Warnings list** — "⚠ {warning}" per dataset warning; only if warnings exist
- **Channels table** — columns "channel | n | min | max | mean | σ"; per-channel numeric stats; or "No extension channels."

---

## Part 13: Visualization: 3D Trajectory

### Camera & Display
- **Altitude exaggeration** — numeric 0.1–100, step 0.5
- **Color channel** — "single color" / "elevation" / dataset channels
- **Projection** — "perspective" / "orthographic"
- **Gap-split** — seconds, min 0
- **Ground grid checkbox**
- **Vertical curtain checkbox**
- **Points checkbox**
- **Reset camera button** — default oblique view from above
- **Top** — straight down, north up the screen (matches the Map); **Side** — along the horizon towards north
- **Fit trajectory button** — resets zoom/pan, keeps yaw/pitch
- **Orientation gizmo** — E / N / U axes in the lower-left corner, drawn through the scene's rotation; an axis pointing at the viewer collapses to its label
- **Floor** — the grid and the curtain's foot sit at the scene's lowest sample (across all tracks), not at the first sample's height
- **Vertical curtain** — each drop line runs to that sample's own projected foot on the floor
- **Companion tracks** — compatible datasets that are *visible* in the Sources tab, each in its Sources colour, listed by name under the scene. All tracks are projected through one shared frame (fixed in 0.7.0: companions used to be re-centred onto the primary track)

### Selection & Playback
- **Selection chips:**
  - **Point chip** — label "selected #{index}"; jump ("Centre scene on point") / clear
  - **Range chip** — label "range {start}–{end}", tone `range`; jump ("Centre on range midpoint") / clear
- **Play / Pause buttons** — animates marker along trajectory
- **Restart button** — resets playback position to 0
- **Playback scrubber** — range input 0–1; `aria-label="Playback position"` (manual scrub pauses playback)
- **Playback speed select** — "0.25×", "0.5×", "1×", "2×", "4×"
- **Playback readout** — sample UTC time and `T+m:ss` elapsed; "{pct}% (untimed — by sample order)" when timestamps are missing or out of order
- **Time-proportional playback** — marker and scrubber positions map to recorded time (`playbackVertexIndex`), falling back to sample order for untimed/out-of-order tracks

### Interaction
- **Orbit drag** — left-drag rotates camera (yaw/pitch). Dragging **down raises the camera** (fixed in 0.7.0: the projection rotated by −pitch, so it used to view from below the floor and the Top preset was a side view)
- **Keyboard (canvas focused, `tabIndex=0`)** — arrows orbit (same directions as dragging), Shift+arrows pan, `+`/`-` zoom, `Home`/`0` reset
- **Pan drag** — shift+drag or right-drag pans camera; right-click context menu suppressed
- **Wheel zoom** — clamped 0.15×–12×
- **Hover select** — nearest vertex within 18px hit radius sets shared hover
- **Click select** — click (no drag) selects nearest vertex as persistent point selection

### Metadata & State
- **Reference metadata warning** — "Reference metadata is incomplete: 3D geometry is local visualization only and must not be used for cross-source altitude/time comparison." (shown if altitude or time reference UNKNOWN)
- **Companion plan** (`planSceneCompanions`) — every other visible dataset lands in one bucket: `compatible` (declared, matching references) and `same-recording` (P5 slots sharing a `p5DocumentKey`) are drawn; `unknown-reference` is counted with an opt-in checkbox ("also show {n} track(s) whose altitude or time reference is unknown") and marked "(ref. unknown)" when drawn; `blocked` (declared and conflicting) is counted as excluded; datasets hidden in Sources are counted
- **Companion legend** — "Shared ENU frame with {n} companion track(s):" + a colour chip and name per track
- **Metric cards** — source points, valid coords, rendered vertices, E/N/U spans
- **Usage hint** — "Drag to orbit, Shift/right-drag to pan, wheel to zoom. Hover/playback updates cursor; click selects persistent point."

### Geometry Building
- `buildSharedTrajectory3dGeometry` / `buildTrajectory3dGeometry` (visualization/scene3d/trajectory.ts)
  - Converts geodetic points to local ENU frame
  - Applies `altitudeExaggeration`
  - Uniformly downsamples to `maxPoints` (default 20,000, driven by `scenePointBudget`)
  - Preserves endpoints
  - Computes per-channel `colorRange` for "color channel" select
  - Throws (surfaced as panel errors) if no valid coordinate or invalid exaggeration/maxPoints

---

## Part 14: Visualization: Point Visualizer Panel

### Navigation
- **Prev button** — "← Prev"; `aria-label="Previous point"`; disabled at index 0
- **Index input** — numeric field; `aria-label="Point index"`; only accepts valid integer in range
- **Next button** — "Next →"; `aria-label="Next point"`; disabled at last index
- **Total count** — "of {n}"
- **Neighbourhood size** — "±5", "±10", "±25", "±50", "±100"
- **Default-view hint** — "Showing first sample — select a point anywhere in workspace to follow…"

### Quality & Visualizations
- **Quality strip** — SVG strip colored by worst severity per column (`strip-error`/`strip-warning`/`strip-info`)
  - Click jumps to sample; hover previews; marker line shows current index
  - Caption: column-to-sample ratio when track is long
- **Neighbourhood plan view** — equal-aspect local SVG with scale bar
  - Click node to select; focus ring on current
  - "No plottable coordinates near this sample." when unavailable
- **Neighbourhood elevation profile** — small SVG line plot
  - Focus ring on current elevation sample
  - "No elevation profile near this sample." when < 2 elevation samples

### Point Details
- **Fields** — Latitude, Longitude, Elevation, Time, Epoch ms, Name, Description, Source record, Source segment, Geometry index (read-only)
  - Optional fields (Name/Desc) shown only if present
- **Quality flag badges** — per `qualityFlags` entry (only if flags exist)
- **Overlapping quality events** — bullet list "{kind} + explanation" (only if any overlap)
- **Neighbour deltas table** — columns "Leg | Δt | Distance | Implied speed | Δ elev | Bearing"
  - Rows: "from previous" / "to next"
  - Computes leg-by-leg kinematics
  - Shows "no neighbouring sample" at track ends
- **Channels details** — "`<details>` Channels (n), expanded by default"
  - Lists every `ext` channel value
  - Stale badge (tooltip: "Computed before manual edit…. Re-run Derive kinematics to refresh.") on stale channels
- **Empty dataset state** — "This dataset has no points to visualize."

---

## Part 15: Visualization: Comparison Panel

### Setup
- **Reference dataset select** — chooses baseline
- **Target dataset select** — dataset compared against reference
- **Tolerance field** — "tolerance (ms)" numeric, min 0; max time gap for nearest-time alignment
- **Target offset field** — "target offset (ms)" numeric; clock-offset correction
- **Interpolate checkbox** — switches between nearest-time and interpolated alignment

### Preconditions
- **Two-dataset guard** — "Load at least two datasets…" (shown if < 2)
- **Same-dataset warning** — "Choose two different datasets." (shown if reference === target)
- **Compatibility error** — blocks comparison when metadata incompatible
- **No-alignment message** — "No timed samples aligned within selected tolerance."

### Results
- **Metric cards** — aligned samples, closest slant range, mean slant range, max slant range, mean horizontal/along-track/cross-track range, max |cross-track|, estimated clock offset, estimated clock drift
  - Offset/drift show "n/a — not meaningful with interpolation enabled" when `interpolateTarget` on
- **Closest-approach summary** — "Closest approach at reference index {i}, target index {j}: bearing {b}°, Δt {d} ms, vertical separation {v} m."
- **Aligned-samples table** — columns "Ref | Target | Kind | Δt ms | Slant m | Horizontal m | Bearing° | Up m | Closure m/s"
  - Rows: time-aligned pairs; `Kind` = interpolated/observed
  - Capped to first 250 rows: "Showing first 250 aligned samples."
  - Reference-index link button per row (`aria-label="Select reference point {i}"`); calls `onSelectReferenceSample`
- **Distribution table** — for slant range, horizontal range, |vertical separation| and closure rate: n, min, median, P95 (linear interpolation), max, sample std dev (n − 1); display units follow Settings; non-finite values skipped, empty quantities omitted
- **Export comparison CSV** — downloads/archives aligned samples + drift estimate
- **Ref index link** — styled as an inline link (`.link-button`); the table no longer inherits the key/value table's 45% first column

---

## Part 16: Data Transformation: Comparison Visualization (TrackDiffPlot)

No interactive controls; pure rendering driven by caller (RepairPreviewDialog).

### Plan View
- Original (muted/dashed) vs repaired (solid) track paths, equal-aspect local meters
- Scale bar (with `formatScaleBar`: "250 m", "1.2 km", "50 cm", etc.)
- Added/removed/modified markers (×/+/dot, capped MAX_DIFF_MARKERS=300, evenly sampled)
- Focus ring when `focusIndex` set
- Caption: "Paths drawn from every {Nth} sample (display only — full track applied)." or "Every sample drawn."

### Profile View
- Elevation-vs-x or timestamp-vs-index before/after
- Dashed original underneath solid repair (or "The repair resynthesized samples, so the two lines share only the axes." when `diff.alignment === 'rebuilt'`)

### Empty States
- "No plottable coordinates in either track — compare profile or counts below."
- "Neither track carries elevation/timestamps, so no profile to compare."

---

## Part 17: Fusion Panel

### Configuration
- **Empty state** — "Load at least two datasets to fuse…" (shown if < 2)
- **Explanation text** — "Pick two or more datasets to auto-combine into fused track…"
- **Source table** — columns: include checkbox, name, points, priority number field
  - Toggle dataset as fusion source; set numeric priority (field disabled unless included)
- **Time tolerance field** — "time tolerance (ms)", min 1; sets grouping tolerance
- **Manual source overrides** — `<details>` expands:
  - Point group select — "No point override" + time-aligned group options
  - Point source select — "Select source" + candidate sources (disabled until group chosen)
  - Interval start / end `datetime-local` inputs — define manual override interval
  - Interval source select — "Select source" + included sources (disabled unless interval set)

### Run & Results
- **Run Auto-Combine button** — runs grouping + auto-combine, creates new fused Dataset + FusionArtifact, switches to Fusion tab; disabled when < 2 datasets included
- **Compatibility gate line** — "⚠ Fusion blocked: {reasons}" or "Compatibility gate: {reasons or default}"
  - Styled as error when `level === 'blocked'`; run refused with error if blocked
- **Error line** — "⚠ {message}" (e.g., "Select at least two datasets…", "None have timed points…")
- **Fusion report** — markdown `<pre>` text; shown after successful run
- **Fusion evidence** — `<details>` "Fusion evidence (N persisted run(s))", open by default
  - Lists every past FusionArtifact (timestamp, decision timeline table: group | chosen source | skipped sources | reason/confidence | override)
  - Full markdown report per run
  - Shown only when ≥1 artifact exists

---

## Part 18: Notional Smoothing Panel

### Configuration & Execution
- **Panel header** — "Notional gap-fill (new track)"; explains separate track creation, gap-fill method, inserted-point flagging
- **Gap threshold field** — milliseconds, min 1; sets `gapThresholdMs`
- **Override sample interval checkbox** — toggles `useCustomInterval`
- **Sample interval field** — milliseconds, min 1; sets `sampleIntervalMs` (shown only when override checked)
- **Live preview** — "No gaps above threshold — nothing to fill." or "{N} gap(s) found; would insert {M} notional point(s)." or error text
  - Computed via `useMemo` on param change
- **Create derived track button** — creates + adds new dataset with notional points (never mutates source); disabled if preview errored or 0 gaps

---

## Part 19: Export Panel

### Format Selection
- **Format cards** — "GPX 1.1", "CSV", "GeoJSON", "KML", "EAG TSPI" (from EXPORTERS) + synthetic "GPB (binary)" (extension: 'gpb', description "Compact numeric JDDC container…")
- Active card highlighted

### Output Configuration
- **Output name field** — sets filename stem; extension tag shown (e.g. `.gpx`)
- **GPX-specific options** (shown only when target=gpx):
  - "Sort points by time" checkbox
  - "Include extension channels" checkbox
  - "Prepend UTF-8 BOM (legacy Windows)" checkbox
  - "Coordinate precision" number field (min 4, max 9)
- **EAG-specific options** (shown only when target=eag):
  - "Platform type" text (maxLength 1)
  - "Exercise ID" text
  - "Mission ID" text
  - "Field 4 (constant)" text

### Export Workflow
- **Export warnings list** — dynamic ⚠ lines from `preview.warnings`
- **Notional export gate** — "⚠ This dataset contains {N} notional (interpolated, not observed) point(s)…" + "I understand this export includes notional, non-observed samples" checkbox
  - Export blocked until acknowledged; reset to unacknowledged when active dataset id changes
- **GPX worker progress** — large GPX exports run on chunked, cancellable Web Worker (byte-identical to sync path)
  - Triggered automatically when `shouldUseGpxExportWorker(pointCount)`
- **Export button** — "Export {N} points"; dynamic count; disabled when 0 points or export blocked; tooltip explains block reason
  - Downloads + archives file

### Preview
- **Live preview pane** — "preview" / "first 1.4 KB" of serialized output (or "«binary GPB container» N bytes" for GPB)
- Recomputed on every option change

---

## Part 20: Project Panel

### Project State
- **Unsaved changes badge** — shown when `projectDirty`
- **Project name field** — sets `projectName` (stored in project manifest)
- **Project notes textarea** — placeholder "Purpose, assumptions, provenance, handoff notes…"; sets `projectNotes`

### Save/Open/Export
- **"Save complete project" button** — dynamic "Working…" while busy
  - Encodes full `.jddc-project` gzip archive (datasets, semantic metadata, undo/redo snapshots, active dataset/tab, selection)
  - Archives to local file archive
  - Disabled with 0 datasets or while busy
- **"Open project" button** — opens hidden file input (`.jddc-project,.json`)
  - Uses native `window.confirm("Open this project and discard unsaved workspace changes?")` only if `projectDirty`
  - **Note:** ProjectPanel is the one place `window.confirm` survives (not ConfirmDialog)
- **"Export manifest only" button** — human-readable JSON project manifest without embedded data; disabled with 0 datasets or busy
- **"Export report (HTML / PDF)" button** — opens ReportExportDialog; disabled with 0 datasets or busy
- **"Export to Playback" button** — opens PlaybackExportDialog; disabled with 0 datasets or busy
- **"Launch Playback" / "Launch Graph Analysis" buttons** — desktop only (hidden when `window.jointDomainCompiler?.launchSuiteApp` is absent, i.e. the browser build)
  - Quick-send: every loaded dataset, no metadata prompt (unlike "Export to Playback")
  - Builds a gzip `.jddc-playback` archive and sends it over IPC to `launchSuiteApp(appType, bytes)`, which opens (or focuses/reuses) the Playback or Graph Analysis window and delivers it once that window reports ready
  - Disabled with 0 datasets or busy

### Diagnostics
- **Diagnostics note textarea** — placeholder "Describe what happened…"; optional free-text included in bundle
- **"Export diagnostic bundle" button** — builds JSON bundle (app/workspace config, dataset summaries, recent logs, optional note; **excludes** raw points, KML/KMZ library)
  - Saves via desktop dialog or downloads in browser
  - Disabled while busy

### Metrics & Utilities
- **Metric grid** — read-only cards: "loaded datasets", "current points", "history snapshots", "history points", "active dataset", "active tab"
- **"Open archive folder" button** — opens desktop local file archive; Electron-only; calls `revealFileArchive()`
- **Error/status line** — dynamic text showing last error or success/status message

### ReportExportDialog (opened from "Export report (HTML / PDF)" button)

#### Configuration
- **Report title field** — prefilled with suggested title (project name + date)
- **Download filename field** — prefilled from suggested filename; sanitized separately; preview shows "{sanitizedFilename}.html" / ".pdf" and how PDF is produced on this platform
- **"Evidence sections (n/N included)" `<details>` checklist** — 9 checkboxes:
  1. Source file, checksum, parser, reference-frame metadata
  2. Import/parser warnings
  3. Automated quality-event detection
  4. Bookmarks
  5. Recorded transform/operation history
  6. Cross-dataset comparison analytics
  7. Multi-source fusion decisions
  8. Data quality disclosure (notional/derived, manually edited points)
  9. Map overlay inventory
  - Toggle each section; prefilled from `persistedOptions` if remembered, else DEFAULT_REPORT_OPTIONS (metadata/warnings/quality events/bookmarks/operation history/notional disclosure default true; comparison/fusion/overlays default false)

#### State Persistence
- **"Remember these settings for this project" checkbox** — if checked at confirm time, persists chosen ReportOptions into workspace/project state
  - Always starts unchecked, even if previously remembered
- **"Reset to defaults" button** — resets title, filename, sections, checkbox to defaults

#### Actions
- **"Cancel" button** — closes dialog; no download
- **Escape key / backdrop click** — both close (no download)
- **"Save PDF" button** — same report as PDF. Desktop: `saveReportPdf` IPC renders it in a hidden, script-disabled window via `printToPDF` (A4, CSS page size) from a scratch file in `<userData>/tmp` (never the system temp folder), then a native save dialog. Browser: opens the report in a new tab with the print dialog up; a blocked pop-up is reported as an error
- **"Save HTML" button** — builds self-contained HTML analysis report
  - Title, generated timestamp, app version, datasets, bookmarks, operation records, overlays
  - Latest fusion run's report if fusion has run ≥1 time (only most recent)
  - Cross-dataset comparison summary, when that section is enabled: re-derived at export time
    from the saved Compare settings, so it is populated even if the Compare tab was never opened
    this session, and always describes the same dataset pair that tab would show. A configured
    comparison that aligned nothing reports zero samples rather than claiming no comparison
    exists. Re-deriving runs the alignment synchronously, so enabling the section on two long
    tracks can briefly block at export time; the work is skipped entirely when it is off.
    Includes the distribution table (n / min / median / P95 / max / std dev per quantity) and a
    20-bin slant-range histogram as inline SVG.
  - Downloads file

### PlaybackExportDialog (opened from "Export to Playback" button)
- **Scenario name field** — prefilled from the project name
- **Download filename field** — prefilled and sanitized separately; preview shows "{sanitizedFilename}.jddc-playback"
- **"Gzip-compress" checkbox** — checked by default; unchecked saves plain, human-readable JSON instead (both are valid `.jddc-playback` input — the decoder sniffs gzip magic bytes rather than assuming either)
- **Per-dataset table** — one row per loaded dataset: name (read-only), callsign field (defaults to the dataset name), aircraft type field (free text, e.g. "F-16C")
- **"Cancel" button** — closes dialog; no download
- **Escape key / backdrop click** — both close (no download)
- **"Export" button** — builds a `.jddc-playback` archive (every loaded dataset's current points/channels; no undo history, recipes, or fusion artifacts; original `sourceFormat`/`sourceFileName` preserved, never rewritten) and downloads it

---

## Part 21: Sources Panel

### Display
- **Empty state** — "Load one or more datasets to manage sources." (shown when 0 datasets)
- **Explanation text** — "Toggle which loaded datasets are visible as additional color-coded paths on map…Visibility is display-only — never changes or removes any dataset."
- **Sources table** — columns: active marker (●), colour, name, format, points, visible checkbox, action

### Interactions
- **Colour picker** — per dataset (`aria-label="Track colour for {name}"`); `setColor` accepts only `#rrggbb`, the rule a restored project is validated against. Drives the map, 3D and legends; saved with the project
- **Visibility checkbox** — per dataset, `aria-label="Toggle visibility of {name}"`; toggles WorkspaceDisplay `visible` flag (affects Map `otherTracks` and 3D companions)
- **"Make active" button** — sets that dataset as active dataset; only shown for non-active rows

---

## Part 22: Settings Panel

### Display
- **Header** — "Settings"; note "Stored on this device, not inside any project…"
- **Visualization point budgets group** — three numeric inputs (type=number, step=100, clamped to configured min/max), shown as "Range min–max":
  - Chart point budget
  - Map point budget
  - 3D scene point budget
- **Display units group:**
  - Unit system `<select>` — Metric (m, km, m/s) or Aviation/marine (ft, NM, kn). Changes every
    distance, altitude, and speed *readout* across the Overview metrics, track metrics, Point
    Inspector, Compare tab (summary cards and the aligned-samples table, whose column headers
    carry the active unit), the map's point tooltip, and the chart window readout.
  - Deliberately unaffected: extension channel values and the units inferred from their key
    suffixes (an arbitrary channel is not metres), operation *inputs* such as the map's density
    cell size, and bearings, sample rates, and time deltas.
  - Stored data, every export, and the HTML analysis report stay in canonical metres and m/s
    regardless of this setting — stated in the panel's own help text.
- **Transform defaults group:**
  - Default motion profile `<select>` — populated from MOTION_PROFILE_IDS
- **Reset to defaults button** — disabled when all settings equal defaults; calls `resetSettings()`
- **Desktop shortcuts group** (0.11.0) — rendered only when `jointDomainCompiler.shortcuts.status()` reports `available`, i.e. a packaged Windows copy extracted from the zip (`zipCopyLayout` in `electron/shortcuts.cjs`: executable in an `app` folder with the launcher one level up, not the portable build). Lists the Start menu (`%APPDATA%\Microsoft\Windows\Start Menu\Programs`) and desktop `.lnk` with its state — none / points at this copy / points at a folder that no longer exists / belongs to another copy. **Add shortcuts** (**Update shortcuts** once one is ours or dead) writes both through `shell.writeShortcutLink`: target the launcher (so the splash shows), working folder the copy's folder, icon the app executable, `build.appId` as AppUserModelID, description `Joint Domain Data Compiler (extracted copy)`. **Remove shortcuts** deletes ours, and dead ones carrying that description. A working shortcut that points at another copy (the installer's has the same file name), or one that cannot be read, is never written or removed. The three IPC calls take no arguments; the main process decides every path

---

## Part 23: Infrastructure & Dialogs

### ConfirmDialog
- `confirm(title, message, options)` async function returns boolean promise
- Single modal only; second concurrent request immediately resolves `false` (declined)
- Icon: "!" (destructive) or "?" (non-destructive, default)
- Cancel button (default label "Cancel", or `cancelLabel` option) → resolves `false`
- Confirm button (default "Continue", or `confirmLabel` option, e.g. "Apply", "Delete") → resolves `true`; styled `danger` if destructive, else `primary`; has initial focus
- Escape key / backdrop click → resolves `false` (Cancel); `stopPropagation()` prevents global selection clear
- Focus restore on close

### RepairPreviewDialog
(Covered above in Part 5)

### LogConsole
(Covered above in Part 1)

### Toast Stack
(Covered above in Part 1)

### InfoTooltip
- Small "i" info badge, tabbable; `role="tooltip"` popover on hover/focus
- Shows column name, estimated type, up to 4 example values (used in CSV Mapping UI)
- Renders nothing if no column supplied
- Passive/informational, no state-changing action

### SelectionChip (shared primitive)
Two-button chip: body (optional) jumps via `onJump`/`jumpTitle`; trailing × (`aria-label`/`title` = `clearLabel`) clears via `onClear`.

Tone styling: `point` (default, `chip-on`), `range` (`chip-range`), `set` (`chip-set`).

Call-site labels:
- MapView (point): "selected #{index}" | jumpTitle: "Centre the map on this point" | clearLabel: "Clear point selection"
- MapView (range): "range {start}–{end}" | "Fit the map to this range" | "Clear range selection"
- TimeSeriesChart (point): "point #{index}" | "Zoom the chart to this point" | "Clear point selection"
- TimeSeriesChart (range): "range {start}–{end}" | "Zoom the chart to this range" | "Clear range selection"
- TimeSeriesChart (set): "set of {n}" | (no jump) | "Clear multi-select"
- DataTable (point): "selected #{index}" | "Scroll to this row" | "Clear point selection"
- DataTable (range): "range {start}–{end}" | "Scroll to start of range" | "Clear range selection"
- DataTable (set): "set of {n}" | "Scroll to first selected" | "Clear multi-select"
- Trajectory3dPanel (point): "selected #{index}" | "Centre scene on this point" | "Clear point selection"
- Trajectory3dPanel (range): "range {start}–{end}" | "Centre scene on this range" | "Clear range selection"
- StatsPanel (time range): "{isoStart} → {isoEnd}" | (no jump) | "Clear time range selection"

---

## Part 24: Desktop & Electron Features

### Launch Splash
- Frameless 800×343 always-on-top window, opened as the first act of Electron's `ready`, before any IPC registration or filesystem work
- Shows the product name, version and an easing progress bar (a 6 px inset track since 0.7.0 — the old 3 px line on the window's bottom edge read as a border); all of it painted from inline CSS so the **first paint is already a complete splash**. The 222 KB plate is an enhancement that fades in and is never waited on
- **Shown the moment it is created** (0.9.1, route `created`) in its `--ink` background colour, filling in a moment later; first paint was a further ~120 ms (Windows runner) to seconds (cold machine). It also has a **taskbar button** from the start (`skipTaskbar: false`), titled "Starting Joint Domain Data Compiler", grouping with the workbench's
- **"Still starting" note** — if one stage runs longer than `SLOW_STAGE_MS` (4 s, in `splash-preload.cjs`), a line on a dark backing says the first launch after an install or update can take longer while security software checks the app, and that there is no need to start it again; it clears on the next stage
- The crash reporter starts just after the splash, not before `ready` (its first-run setup cost ~500 ms on a cold launch). Splash events are never taken as GPU evidence; only the hidden workbench's first paint is
- **Backstop routes to visibility** — document first paint, an artwork-decoded report from its preload, and a last-resort timer (`SPLASH_FALLBACK_SHOW_MS`). Any one suffices; the previous single-route design showed nothing at all when its one message was lost
- A splash whose renderer or preload dies is dismissed rather than left hidden; the artwork report is accepted only from the splash's own renderer
- Progress stages: `boot` 0.18 → `renderer` 0.32 (workbench `dom-ready`) → `workbench` 0.55 (workbench `did-finish-load`, still before `App.tsx` is imported) → `ready` 1.0 (renderer reports mounted)
- **The workbench reveals on its own first paint whenever the splash is not visible** (`splashShownAt === null`), so a failed splash cannot hold the window back
- `SPLASH_MIN_VISIBLE_MS` (900 ms) only binds on launches fast enough to outrun it, so a slow launch pays nothing for it
- **`JDDC_STARTUP_TRACE=1`** prints one line per startup phase, including the pre-`ready` gap no in-app window can cover, **and every window the process creates, labelled, with each show/hide/close**. `JDDC_EXIT_AFTER_STARTUP=1` quits once the workbench reports in; `JDDC_SMOKE_OPEN_GUIDE=1` / `JDDC_SMOKE_REPORT_PDF=1` additionally open the guide and render a report PDF first; `JDDC_NO_DEVTOOLS=1` suppresses the dev-mode DevTools window. All for `test/electron-launch.ts`
- **Windows portable launcher runs silent** — no NSIS `splashImage` (removed in 0.7.0). With one, electron-builder's portable launcher runs in NSIS GUI mode and flashes its own dialog and a BgImage window before the app starts

### Launch Diagnostics and Recovery (0.9.0)
- **Launch log** at `<userData>/logs/main.log` (Windows: `%APPDATA%\joint-domain-data-compiler\logs\main.log` — the folder is named from package.json `name`, not the product name), opened before anything else in `main.cjs` because a packaged Windows build has no console. Records versions, OS, executable, arguments, portable-launcher detection, every startup phase (always, not only under `JDDC_STARTUP_TRACE`), every main-process `console.*` line, workbench console warnings/errors, page load failures, preload errors, unresponsive/responsive renderers, child-process exits (GPU included), GPU feature status and devices. Rotated to `main.previous.log` past 2 MB at startup; `JDDC_LOG_DIR` overrides the folder. Every fatal dialog names the file
- **Temp folder fallback** — at startup `chooseTempDir` (`electron/diagnostics.cjs`) probes the system temp folder by creating and removing a directory in it. If that fails (locked-down machines that block `%TEMP%`), or `JDDC_TEMP_DIR` is set, `TEMP`/`TMP` (and `TMPDIR` off Windows) and `app.getPath('temp')` are pointed at `<userData>/tmp` (or the override) before Chromium starts child processes. The launch log's `temp` line names the folder in use and why it was redirected. Off Windows a folder is never chosen if `<dir>/scoped_dirXXXXXX/SingletonSocket` would exceed a Unix socket address (Chromium's single-instance lock aborts the process at launch otherwise); the system folder is kept and the log says why
- **Stale report scratch sweep** — at startup `sweepStaleScratch` removes `jddc-report-*` files older than an hour from `<userData>/tmp` (a crash mid-render can leave one); younger ones are kept in case another launch is rendering, and nothing else in the folder is touched. A sweep that removes anything is noted on the launch log's `temp` line
- **Local crash dumps** via `crashReporter` with uploads off, in `<userData>/Crashpad`
- **Single instance per profile.** A second launch hands off to the running copy, which acknowledges and brings its window forward (or reveals a still-hidden workbench). If the running copy does not acknowledge within 6 s, the new launch says so and offers to end it and start fresh
- **Software-rendering fallback** (`electron/diagnostics.cjs` `decideRendering`). `launch-state.json` in userData records each launch's phase (`started` → `painted` → `ready`). A hardware launch that never painted makes the next launch use software rendering, and that choice is remembered once it succeeds; a GPU process crash is remembered the same way. A launch that painted and failed later is not treated as a GPU problem. `JDDC_GPU=on` / `JDDC_GPU=off` override; `--disable-gpu` is honoured
- **No invisible leftovers.** A renderer that cannot load, or a main-process error before the workbench is shown, shows the error and exits non-zero instead of leaving a hidden window alive. A workbench renderer that dies after startup offers *Reload* / *Quit*
- **Window placement.** The workbench is clamped to the primary display's work area (the 1100×700 minimum no longer exceeds small laptop screens), and on Windows is briefly pinned on top when revealed so a launch that outlived the foreground lock does not open behind other windows
- **Windows zip** (`…-Windows-x64.zip`, 0.9.1) — `scripts/package-zip.mjs --windows` packs `release/win-unpacked` under ONE top-level `Joint Domain Data Compiler/` folder holding only the launcher, `README.txt` and `app/` (everything else) — electron-builder's own `zip` target puts ~80 files at the archive root. Dependency-free (`node:zlib`), UTF-8 names, Unix modes recorded, incompressible files stored, no ZIP64. Refuses any entry path over `MAX_ENTRY_PATH_LENGTH` (150) characters, so over 100 remain for the extract folder under Explorer's 260-character limit. The release gate extracts it with .NET's `ZipFile.ExtractToDirectory` (what `Expand-Archive` wraps; called directly because `Expand-Archive` reports failure and still exits 0) and launches the launcher from the extracted folder (`smoke-packaged.mjs --zip`)
- **Smaller payload.** Only the `en-US` Chromium locale ships (`electronLanguages`), about 46 MB less for the portable launcher to unpack and antivirus to scan on every launch
- **Release gate** (`check:desktop:win`) launches `win-unpacked` with `--disable-gpu`, again with hardware acceleration, and then the real Portable.exe, reporting launch-to-mounted time and asserting the launch log was written

### Windows Launcher (0.9.1)
- `Joint Domain Data Compiler.exe` — `launcher/Launcher.cs`, compiled by `scripts/build-launcher.mjs` with the C# 5 compiler in every .NET Framework 4.x install (Mono `mcs` off Windows, for `test/launcher.ts`). Copied beside the app by `build.win.extraFiles`; the zip's only top-level program; the installer's shortcuts are re-pointed at it by `build/installer.nsh`
- Starts the app on a background thread at once and paints the splash (same art, scrim, 6 px bar, version bottom-left, status bottom-right — "Starting…" then "Loading application runtime") on the UI thread in parallel, so neither waits on the other: `CreateProcess` blocks while antivirus scans the 190 MB executable, which is the gap the splash covers, and the launcher's own .NET start-up never delays the app. If the app's splash beats it to the screen, the launcher shows nothing. "Still starting" note after 4 s
- Starts the app with CreateProcess (no second SmartScreen prompt), forwarding arguments with Windows quoting and the environment, plus `JDDC_LAUNCHER_PID`, `JDDC_SPAWN_MS` (the double-click) and `JDDC_LAUNCHER_BOUNDS` (its splash rectangle in px). The app opens its splash over that rectangle (`screen.screenToDipRect`), shows it only once its artwork is painted, continues the bar from 0.14, and removes those variables from its environment
- Closes 250 ms after any visible window of the app appears; exits quietly when the app hands off to a running copy (exit 0); reports a non-zero exit with the log path; Esc closes only the splash. Skips the splash when the app is already running or another launcher holds `Local\JDDC-Launcher-Splash`. Run from inside the zip (app files missing), it explains how to extract
- Same AppUserModelID as the app (`app.setAppUserModelId`) and the shortcuts, so one taskbar button throughout. Logs to `<logs>\launcher.log`
- `--render-splash <png> [progress] [hint]` and `--print-command-line <args…>` exist for tests

### User Guide Window
- Opened by the `?` buttons through the `openUserGuide` IPC (no arguments — the path is resolved in main)
- A sandboxed, preload-free `BrowserWindow` loading `dist/user-guide.html` out of `app.asar` (dev: the dev server's copy); the OS default browser cannot read inside an asar, which is why `shell.openPath` did nothing in installed builds before 0.7.0
- Reused and focused if already open; shown at first paint; navigation locked to in-page anchors; `https://` links go to the system browser; closed when the workbench closes

### File Archive
- **`archiveFile(direction, name, data)`** — best-effort duplicate-save of every imported/exported file into local archive folder (outside Downloads); failures logged as warnings, never thrown
- **`revealFileArchive()`** — opens archive folder in OS file manager (throws if not in Electron)
- Exposed in ProjectPanel as "Open archive folder" button

### KML Library
- **`listKmlLibrary()`** — enumerate `.kml`/`.kmz` files, sorted newest-first
- **`saveKmlLibraryFile(file)`** — persist imported KML/KMZ
- **`readKmlLibraryText(name)`** — read/parse KML or KMZ (extracts first `.kml` from KMZ zip)
- **`removeKmlLibraryFile(name)`** — delete from library
- **`reseedKmlLibrary()`** — re-copy bundled seed files and/or fetch known remote overlays (e.g. Special_Use_Airspace.kml from GitHub); returns `{ local, remote, failed }`
- **`revealKmlLibrary()`** — open library folder in OS file manager

### Electron Main Process
- **No native menu** — `Menu.setApplicationMenu(null)` explicitly called; all commands in React UI
- **Window** — 1480×920 default, min 1100×700, dark (`#0f172a`), held hidden until `ready-to-show` or 1s fallback
- **External links** — redirected to OS default browser via `shell.openExternal`
- **Unsaved-changes close guard** — native modal dialog; buttons: "Close without saving" (id 0, forces close) / "Cancel" (id 1, default, aborts)
- **DevTools** — auto-opened in detached mode when `isDev` (unless `JDDC_NO_DEVTOOLS`)
- **KML library IPC** — handlers: `list`, `save`, `readText`, `remove`, `reseed`, `reveal`
- **File archive IPC** — handlers: `archiveFile`, `revealArchive`
- **Crash recovery IPC** — handlers: `recoveryCheck`, `recoveryRead` (no name argument: only the snapshot on offer), `recoveryWrite` (≤ 512 MB), `recoveryClear` (keeps a snapshot still on offer), `recoveryDiscard`, `recoveryAcknowledge`
- **Window-state IPC** — `setUnsavedChanges` (one-way send)
- **Diagnostics IPC** — `saveDiagnostics` (native save dialog, returns path or null)
- **Report PDF IPC** — `saveReportPdf(html, suggestedName)`: HTML must be a complete document ≤ 64 MB; suggested name reduced to a bare `*.pdf` basename; returns the saved path or null
- **User guide IPC** — `openUserGuide` (see User Guide Window)
- **Startup KML fetch** — background, non-blocking, caches overlays before Map tab opened

### Electron Preload
- `window.jointDomainCompiler` (contextBridge, sandboxed):
  - `platform`, `isDesktop: true`
  - `kmlLibrary.{list, save, readText, remove, reseed, reveal}`
  - `diagnostics.save(text)`
  - `saveReportPdf(html, suggestedName)`
  - `openUserGuide()`
  - `fileArchive.{save, reveal}`
  - `setUnsavedChanges(dirty)`

---

## Part 25: Cross-Cutting Behaviors & Rules

1. **Repair gate precedence** — with "preview repairs" on + visualizable diff → RepairPreviewDialog (no destructive ConfirmDialog for that run); off (or no visualizable diff) → destructive ConfirmDialog used
2. **Only one modal at a time** — `ConfirmProvider.confirm()` second request immediately resolves `false` rather than queueing
3. **`window.confirm` survives** — ProjectPanel's "Open project" flow uses native browser confirm, not app's ConfirmDialog
4. **Global Escape intercept** — RepairPreviewDialog & ConfirmDialog `stopPropagation()` Escape to trigger their own Revert/Cancel instead of app-wide selection clear
5. **Session-only vs persisted** — "preview repairs" & log-dock state = session-only; "Remember settings" in ReportExportDialog = opt-in exception, always defaults unchecked
6. **Notional-point export gate** — NotionalSmoothingPanel only ever creates new dataset (never mutates source); any dataset with notional points blocked from export until explicitly acknowledged per-dataset-session
7. **Downsampling budgets** — chart/map/3D point budgets from Settings cap display (not export/stats/analysis); chart/map show actual rendered count when downsampled; user notified in usage hints

---

**END OF FEATURE INVENTORY**

Keep this in step with the app: a new control, or a change to what one does, belongs here as well
as in `CHANGELOG.md`. `public/user-guide.html` is written from this document, so a gap here
becomes a gap in the user guide.

---

## Part 26: P5 Mission Panel (P5Panel)

Appears once a `.msnP5` is loaded. Format reference: `docs/P5-MSN.md`.

### Files in this set
- Table of the three files — `.msnP5`, `.rpt`, `.teq` — with what each is and what this session holds of it:
  - `.msnP5`: loaded, with size
  - `.rpt` (block index, confirmed): supplied and cross-checked / supplied but disagreeing (warning) / not supplied — derived from the recording, and export writes a fresh one
  - `.teq` (contents not decoded): supplied with matching start time / supplied with a different start time (warning) / not supplied — export produces `.msnP5` + `.rpt` only
- Claims keep `docs/P5-MSN.md`'s evidence tiers

### Recording summary
- Mission date, block count, subframe count, duration at 10 Hz, instrumented-vs-total slot count
- Any load warnings (e.g. a `.rpt` index that disagrees with the recording) shown inline

### Range georeference
- **Frame origin** — `Range center` (frame (0,0,0) is the surveyed range center; the only mode that yields absolute positions) or `First live sample` (no survey data needed; every position displaced by however far that sample sat from the true center). Field labels change with the mode
- **Anchor latitude / longitude / height** — the range center itself, or where the first live sample is pinned
- **Horizontal m/unit, Vertical m/unit** — separate scales; the two axes demonstrably differ
- **Axis order** — `X = East, Y = North` or `Y = East, X = North`
- **Rebuild tracks** — re-derives every track of that recording with the current settings; no re-import. Flushes any un-exported point edits into the recording first, so a rebuild cannot discard them
- All tracks of one recording share a single frame anchor, so the geometry between them is preserved
- Defaults are assumptions, surfaced as an import warning and as a `p5_assumed_georeference` flag on every point

### Participant roster
- One row per slot; **show all 50 slots** toggle reveals the slots that carry no data
- Editable: **callsign** (20 chars), **aircraft id** (8), **unit** (8), **type code** (one byte, 0–255; shown in hex beside the field; wide enough for three digits — it used to clip to one)
- **Colour** — per-slot swatch bound to the workspace display settings; does *not* round-trip into the file
- Edited rows highlighted until **Apply**; applying patches the source document and rebuilds tracks
- **Discard changes** — drops unapplied roster edits and re-reads the roster from the recording
- Type code input offers the observed byte values (`0x58`, `0x5F`, `0x62`) as suggestions; any other byte is accepted and preserved
- A pending roster edit is carried through **Rebuild tracks** rather than silently reset

### Where each track has data
- **Scan coverage** — one pass over the recording producing, per live slot, a bucketed availability bar, the percentage of the recording covered, and the bounded list of dropout gaps
- Gaps are invisible on a map (the track draws straight across them); this is the only place they are shown
- Explicitly labelled **data-availability** changes, not line-up changes — no mid-mission roster update exists in the format as decoded

### Integrity & export
- **Validate structure & integrity** — re-walks every block, subframe and slot record; reports counts, clock anomalies, and any invariant violations
- Includes the **per-subframe XOR integrity word** covering all 4,400 payload bytes of every subframe — the format's only whole-payload check, so a single flipped byte anywhere is caught
- Position edits maintain that word incrementally, so an edited file stays internally consistent and an edit-then-undo restores the original bytes exactly
- **Export .msnP5 + .rpt (+ .teq)** — the button names the `.teq` when one was supplied; patches the imported bytes and emits the whole set; an unedited export is byte-identical to the source
- **Disabled while the georeference form differs from the one the tracks were built with**, with an inline explanation: exporting then would rewrite every sample through a transform it was never in. Rebuild first
- Roster edits are validated as a batch and applied all-or-nothing; only the fields that actually changed are written
- P5 exports are not mirrored into the desktop file archive — a 450 MB shadow copy per export is not a safety net worth its cost
- Point moves are inverted through the current georeference; no-data records are never promoted to live
- **Every modification the format cannot represent is reported, never dropped in silence** — deleted points, edited timestamps, directly-edited `p5_x`/`p5_y`/`p5_z` channels, two points claiming one record, and points added after import each produce an export warning
- Export rebuilds the tracks afterwards whenever anything was written, so the raw frame channels stay in step with the file
