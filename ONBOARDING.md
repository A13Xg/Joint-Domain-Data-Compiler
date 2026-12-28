# Developer onboarding

How to set up, find your way around and make common changes. For how the code works, read
[`.agents/ARCHITECTURE.md`](.agents/ARCHITECTURE.md). For branches, commits and releases, read
[`CONTRIBUTING.md`](CONTRIBUTING.md).

JDDC is a single-screen workbench for trajectory and flight-data (TSPI) logs: import a recording,
inspect and repair it, compare it with others, and export it. One dataset is active at a time, and
the dataset list and log are always visible.

## Set up

You need Node 22 or newer, npm 10 or newer, and Git. On Linux, also install `libxml2-utils`:
without it the GPX and KML schema checks skip silently.

```bash
git clone https://github.com/A13Xg/Joint-Domain-Data-Compiler.git
cd Joint-Domain-Data-Compiler
npm ci               # also installs the version-bump commit hook
npm run dev          # browser app at http://localhost:5173
npm run dev:desktop  # Electron app
```

`scripts/run-server.sh` is an optional wrapper that checks Node, dependencies and the port first.

## Commands

| Command | Does |
|---|---|
| `npx tsc -b` | Type check. The fastest feedback. |
| `npm test` | All test harnesses. `npm test -- outliers project-archive` runs a few. |
| `npm run check:all` | Lint, tests, build and app health. **Run before committing.** |
| `npm run check:e2e` | Main browser workflows. First run `npx playwright install chromium`. |
| `npm run test:e2e` | Every browser test. |
| `npm run bench` / `bench:map` | Performance at 100k, 500k and 1M points / map drawing. |
| `npm run build:desktop:linux` / `:win` | Package for that platform. |
| `npm run build:desktop` | Package for the current platform; use this on macOS. |
| `npm run check:desktop:linux` / `:win` / `:mac` | Smoke-test the package you built. |
| `npm run guide:screenshots` | Retake the user guide's screenshots. |

## Layout

```
src/
  App.tsx, main.tsx   Shell and entry point
  core/               Data model, parsers, transforms, operations, quality, exporters. No UI.
  compute/            Web Worker protocol and tasks
  state/              State shared between tabs
  persistence/        .jddc-project and .jddc-playback files
  ui/                 One component per tab, plus shared components
  visualization/      Chart and 3D rendering
  playback/, graph/   The two companion apps
electron/             Desktop main process, preload scripts, security
launcher/             Windows launcher that shows the splash immediately
test/                 Test harnesses; test/e2e/ holds browser tests
benchmarks/, scripts/ Performance harnesses and build tooling
docs/                 File-format references and design decisions
public/               User guide and static assets
KML-KMZ/              Bundled map overlays
```

[`ARCHITECTURE.md` §3](.agents/ARCHITECTURE.md#3-layer-map) lists every directory's responsibility.

## Common changes

[`ARCHITECTURE.md` §11](.agents/ARCHITECTURE.md#11-common-changes) has the steps for adding a parser,
transform, tab, dialog or export format. If you change a control, update both
`FEATURE_INVENTORY.md` and `public/user-guide.html`.

## Tests

Each file in `test/` is a standalone script, found automatically. Tests use real data and no mocks.

```typescript
// test/my-feature.ts
let failures = 0
function check(name: string, condition: boolean): void {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
  if (!condition) failures++
}

check('feature works', myFeature() === expected)

process.exit(failures === 0 ? 0 : 1)
```

Component tests use `linkedom` with `react-dom/client`; `test/chart-type-selector.tsx` is an example.

## Debugging

- **Browser:** Chrome DevTools, plus the app's own log console.
- **Slow desktop start:** `JDDC_STARTUP_TRACE=1 npm run electron` prints each startup phase.
- **Large files:** the import limits are in `src/core/parsers/limits.ts`.
