import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const {
  DEV_ORIGIN,
  IPC_CHANNELS,
  MAX_ARCHIVE_FILE_BYTES,
  MAX_DIAGNOSTIC_BUNDLE_BYTES,
  MAX_KML_LIBRARY_BYTES,
  diagnosticBundleText,
  ipcBytes,
  isAllowedAppUrl,
  resolveLibraryPath,
  safeArchiveName,
  safeLibraryName,
} = createRequire(import.meta.url)(resolve(process.cwd(), 'electron/security.cjs'))

let failures = 0
function check(name: string, condition: boolean): void {
  if (!condition) failures++
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}`)
}
function rejects(fn: () => unknown): boolean {
  try { fn(); return false } catch { return true }
}

check('IPC channel names are unique', new Set(Object.values(IPC_CHANNELS)).size === Object.keys(IPC_CHANNELS).length)
check('IPC surface exposes only the expected twenty-three operations', Object.keys(IPC_CHANNELS).sort().join(',') === 'archiveFile,launchSuiteApp,list,openUserGuide,readText,recoveryAcknowledge,recoveryCheck,recoveryClear,recoveryDiscard,recoveryRead,recoveryWrite,remove,rendererReady,reseed,reveal,revealArchive,save,saveDiagnostics,saveReportPdf,setUnsavedChanges,shortcutsCreate,shortcutsRemove,shortcutsStatus')
check('Exact development origin is allowed', isAllowedAppUrl(DEV_ORIGIN, true))
check('Development origin paths are allowed', isAllowedAppUrl(`${DEV_ORIGIN}/index.html`, true))
check('Lookalike development origins are blocked', !isAllowedAppUrl(`${DEV_ORIGIN}.attacker.invalid`, true))
check('Development origin suite-app query variants are allowed', isAllowedAppUrl(`${DEV_ORIGIN}/?app=playback`, true) && isAllowedAppUrl(`${DEV_ORIGIN}/?app=graph`, true))
const packagedRendererUrl = 'file:///opt/jddc/dist/index.html'
check('Packaged renderer URL is allowed', isAllowedAppUrl(packagedRendererUrl, false, packagedRendererUrl))
check('Other packaged file URLs are blocked', !isAllowedAppUrl('file:///tmp/attacker.html', false, packagedRendererUrl))
check('Packaged web navigation is blocked', !isAllowedAppUrl('https://example.test', false))
check('Packaged suite-app query variants are allowed', isAllowedAppUrl(`${packagedRendererUrl}?app=playback`, false, packagedRendererUrl) && isAllowedAppUrl(`${packagedRendererUrl}?app=graph`, false, packagedRendererUrl))
check('An arbitrary packaged query string is not allowed (closed allowlist, not a loose prefix)', !isAllowedAppUrl(`${packagedRendererUrl}?app=evil`, false, packagedRendererUrl))
check('Packaged suite-app variant of a different renderer path is not allowed', !isAllowedAppUrl('file:///opt/jddc/dist/other.html?app=playback', false, packagedRendererUrl))

check('Valid KML filename is preserved', safeLibraryName('Track 1.kml') === 'Track 1.kml')
check('Traversal is reduced to a basename', safeLibraryName('../../track.kmz') === 'track.kmz')
check('Unsupported library extension is rejected', rejects(() => safeLibraryName('track.txt')))
check('Non-string library filename is rejected', rejects(() => safeLibraryName({})))
const libraryDirectory = resolve(process.cwd(), '.test-build', 'jddc-library')
check('Resolved library path remains inside its directory', resolveLibraryPath(libraryDirectory, '../track.kml') === join(libraryDirectory, 'track.kml'))
check('Sibling path prefix traversal is reduced into the library', resolveLibraryPath(libraryDirectory, '../jddc-library-escape/track.kml') === join(libraryDirectory, 'track.kml'))

check('Archived filename is reduced to a sanitized basename', safeArchiveName('../../track 1.csv') === 'track 1.csv')
check('Empty archived filename falls back to a safe default', safeArchiveName('') === 'file')
check('Non-string archive filename is rejected', rejects(() => safeArchiveName({})))

// CRLF-normalized: a Windows checkout (core.autocrlf) would otherwise fail every
// pattern below that spans a line break.
const mainProcessSource = readFileSync(resolve(process.cwd(), 'electron/main.cjs'), 'utf8').replace(/\r\n/g, '\n')
check('Desktop app removes Electron default menu bar', /Menu\.setApplicationMenu\(null\)/.test(mainProcessSource))
check('KMZ decompression has a bounded output limit', mainProcessSource.includes('inflateRawSync(payload, { maxOutputLength: MAX_KML_LIBRARY_BYTES })'))
check('Bundled seed reset has an explicit IPC handler', mainProcessSource.includes('IPC_CHANNELS.reseed') && mainProcessSource.includes('seedKmlLibrary(kmlSeedDirectory(), dir)'))
check('File archive registers its IPC handlers at startup', mainProcessSource.includes('registerFileArchiveIpc()'))
check('File archive writes are size-bounded', mainProcessSource.includes('ipcBytes(bytes, MAX_ARCHIVE_FILE_BYTES)'))
check('File archive prunes oldest entries after every write', mainProcessSource.includes('pruneFileArchiveDir(dir, MAX_ARCHIVE_TOTAL_BYTES)'))

// The launch splash is a second BrowserWindow with its own preload, opened
// ahead of everything else in `ready`. Its value is entirely in that ordering
// -- opened after the workbench window it would appear over a window that no
// longer needs covering -- and in staying outside the renderer's IPC surface.
const splashHtmlSource = readFileSync(resolve(process.cwd(), 'electron/splash.html'), 'utf8')
const splashPreloadSource = readFileSync(resolve(process.cwd(), 'electron/splash-preload.cjs'), 'utf8')
// `indexOf` on the bare call text was vacuous: the first `openSplash()` in this
// file is inside a COMMENT and the first `createWindow()` is the function
// declaration, so the assertion passed without ever looking at a call site and
// would have kept passing with both calls deleted. Match the call sites.
const openSplashCall = /^\s*openSplash\(\)$/m.exec(mainProcessSource)
const createWindowCall = /^\s*createWindow\(\)$/m.exec(mainProcessSource)
check('Splash is actually called', openSplashCall !== null)
check('Workbench window is actually created', createWindowCall !== null)
check('Splash opens before the workbench window is created',
  openSplashCall !== null && createWindowCall !== null && openSplashCall.index < createWindowCall.index)
check('Splash runs sandboxed with context isolation', /openSplash[\s\S]*?sandbox: true[\s\S]*?\}\)/.test(mainProcessSource))
check('Splash is dismissed before a fatal startup dialog', /function reportFatal[\s\S]*?dismissSplash\(\)[\s\S]*?showErrorBox/.test(mainProcessSource))
check('Splash stage channel stays out of the renderer IPC surface', !Object.values(IPC_CHANNELS).includes('splash:stage'))
check('Splash preload and main process agree on the stage channel', splashPreloadSource.includes("'splash:stage'") && mainProcessSource.includes("SPLASH_STAGE_CHANNEL = 'splash:stage'"))
check('Splash page runs no script of its own', /script-src 'none'/.test(splashHtmlSource))
check('Splash preload exposes no bridge to the page', !/exposeInMainWorld/.test(splashPreloadSource))
check('Splash art ships beside its page', existsSync(resolve(process.cwd(), 'electron/splash.png')))

// These two assertions previously encoded the BUG as the requirement: they
// demanded that the splash be shown only on an artwork-decoded IPC message and
// never on first paint. That design had no fallback, so any failure to deliver
// that one message meant no splash at all -- which is what users reported after
// four "successful" fixes. splash.html paints its ground, product name, version
// and progress bar entirely from inline CSS, so first paint is already a
// complete splash and the plate is an enhancement.
//
// Behaviour is now asserted by test/electron-launch.ts, which launches Electron
// and checks the splash actually became visible. What is checked here is only
// that the redundancy still exists in the source.
check('Splash is shown on the document first paint', /once\('ready-to-show', \(\) => markShown\(/.test(mainProcessSource))
check('Splash is also shown when the artwork reports in', /ipcMain\.on\(SPLASH_PAINTED_CHANNEL[\s\S]{0,200}markShown\('artwork decoded'\)/.test(mainProcessSource))
check('The artwork report is accepted only from the splash renderer', /SPLASH_PAINTED_CHANNEL[\s\S]{0,200}event\.sender === window\.webContents/.test(mainProcessSource))
// Shown the moment it is created: first paint was a further ~120 ms (Windows
// runner) to seconds (a cold machine) of a double-click producing nothing.
check('Splash is shown as soon as it is created', /markShown\('created'\)\n\}/.test(mainProcessSource))
check('Splash has a taskbar button from the first moment', /openSplash[\s\S]*?skipTaskbar: false/.test(mainProcessSource))
check('The crash reporter starts after the splash, not before `ready`',
  /openSplash\(\)[\s\S]{0,300}startCrashReporter\(\)/.test(mainProcessSource) && !/^crashReporter\.start/m.test(mainProcessSource))
check('Splash events are not taken as evidence the GPU works',
  !/function openSplash[\s\S]*?recordLaunchPhase\('painted'\)[\s\S]*?\nfunction dismissSplash/.test(mainProcessSource))
check('Splash says the launch is still alive when a stage runs long',
  /SLOW_STAGE_MS/.test(splashPreloadSource) && /id="splash-hint"/.test(splashHtmlSource) && /No need to start it again/.test(splashHtmlSource))
check('Splash has a last-resort show timer', /SPLASH_FALLBACK_SHOW_MS/.test(mainProcessSource) && /setTimeout\(\(\) => markShown\(/.test(mainProcessSource))
check('Splash preload reports the decoded artwork', splashPreloadSource.includes("SPLASH_PAINTED_CHANNEL = 'splash:painted'") && splashPreloadSource.includes('plate.decode'))
// A splash that is constructed but never visible must not suppress the
// workbench's own first-paint reveal: that guard, written against the window
// OBJECT rather than its visibility, left a failed splash showing nothing at all
// until the 8-second timeout.
check('Workbench reveals on first paint unless the splash is visible',
  /once\('ready-to-show', \(\) => \{ if \(splashShownAt === null\) reveal\(\) \}\)/.test(mainProcessSource))
check('A dying splash renderer does not strand the launch',
  /render-process-gone[\s\S]{0,300}dismissSplash\(\)/.test(mainProcessSource) && /preload-error[\s\S]{0,300}dismissSplash\(\)/.test(mainProcessSource))
// Startup cannot be diagnosed on a machine you do not own without this.
check('Startup phases can be traced on demand', /JDDC_STARTUP_TRACE/.test(mainProcessSource) && /function tracePhase/.test(mainProcessSource))
// The bundled overlay seed is ~23 MB; copying it synchronously on the main
// process froze the window at the splash-to-workbench handoff on first launch.
check('Startup seeds the overlay library without blocking the main thread',
  /await seedKmlLibraryAsync\(/.test(mainProcessSource))
// The splash window is hidden while it loads, and Chromium runs no frame
// callbacks for a window that is not on screen: a paint signal built on
// requestAnimationFrame never arrived, so the splash was never shown at all.
check('Splash paint signal does not depend on a frame callback', !/requestAnimationFrame\s*\(/.test(splashPreloadSource))

// Launch robustness. Each of these was a way for a packaged launch to fail with
// nothing on screen and nothing recorded anywhere.
{
  const logOpened = mainProcessSource.indexOf('createFileLog(logDir)')
  const firstWindow = mainProcessSource.indexOf('new BrowserWindow(')
  check('The launch log is opened before any window can be created', logOpened > 0 && logOpened < firstWindow)
  check('Every console line is mirrored into the launch log', /mirrorConsole\(launchLog\)/.test(mainProcessSource))
  check('Startup phases are always logged, not only on request', /function tracePhase[\s\S]{0,200}launchLog\.info\(line\)/.test(mainProcessSource))
  check('Fatal dialogs name the launch log', /function reportFatal[\s\S]*?launchLog\.path[\s\S]*?\n\}/.test(mainProcessSource))
  check('A renderer that cannot load exits instead of lingering hidden',
    /reportFatal\(useDevServer \? [^\n]+\{ exit: true \}\)/.test(mainProcessSource))
  check('Startup-time main-process errors exit',
    /uncaughtException[\s\S]{0,120}exit: !startupComplete/.test(mainProcessSource) && /unhandledRejection[\s\S]{0,120}exit: !startupComplete/.test(mainProcessSource))
  check('A lost workbench renderer offers a reload', /render-process-gone[\s\S]{0,400}recoverFromRendererLoss/.test(mainProcessSource) && /buttons: \['Reload', 'Quit'\]/.test(mainProcessSource))
  check('Only one instance runs per profile', /app\.requestSingleInstanceLock\(/.test(mainProcessSource))
  check('A losing instance never starts the app', /if \(isPrimaryInstance\) \{[\s\S]*?startApplication\(\)[\s\S]*?\} else \{[\s\S]*?handOffToRunningInstance\(\)/.test(mainProcessSource))
  check('The running instance acknowledges a second launch before raising its window',
    /'second-instance'[\s\S]{0,400}instanceAckFile\(nonce\)[\s\S]{0,400}bringToFront/.test(mainProcessSource))
  check('A copy still starting is not declared hung', /INSTANCE_STARTING_TIMEOUT_MS/.test(mainProcessSource) && /ready: true/.test(mainProcessSource))
  check('Ending a stuck copy does not relaunch from the portable temp folder',
    /PORTABLE_EXECUTABLE_FILE\) \{[\s\S]{0,400}app\.exit\(0\)[\s\S]{0,40}return\s*\}\s*app\.relaunch\(\)/.test(mainProcessSource))
  check('The second-launch listener exists before `ready`',
    /registerSecondInstanceHandler\(\)\n\s+registerChildProcessDiagnostics\(\)\n\s+startApplication\(\)/.test(mainProcessSource))
  check('The rendering mode is decided before `ready`',
    mainProcessSource.indexOf('app.disableHardwareAcceleration()') > 0 && mainProcessSource.indexOf('app.disableHardwareAcceleration()') < mainProcessSource.indexOf('app.whenReady()'))
  check('A GPU process crash is remembered for the next launch', /details\.type === 'GPU'[\s\S]{0,200}softwareRendering = true/.test(mainProcessSource))
  check('The workbench window is sized to the display', /\.\.\.workbenchBounds\(\)/.test(mainProcessSource))
}
{
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { build: { electronLanguages?: string[] }; scripts: Record<string, string> }
  check('Only the en-US Chromium locale ships (less for the portable launcher to extract)', packageJson.build.electronLanguages?.join(',') === 'en-US')
  check('The Windows release gate launches the portable executable and the GPU path',
    /smoke-packaged\.mjs --gpu/.test(packageJson.scripts['check:desktop:win'] ?? '') && /smoke-packaged\.mjs --portable/.test(packageJson.scripts['check:desktop:win'] ?? ''))
}

// preload.cjs runs under webPreferences.sandbox: true (set in main.cjs), whose
// restricted module loader only resolves 'electron' and Node built-ins — a
// relative require('./security.cjs') throws "module not found" there even
// though the identical require works in the unsandboxed main process. That
// failure aborts the whole preload script, so window.jointDomainCompiler is
// never exposed and the persistent KML/KMZ library silently looks
// unavailable. Guard against reintroducing it, and against the inlined
// channel names drifting from security.cjs's copy.
const preloadSource = readFileSync(resolve(process.cwd(), 'electron/preload.cjs'), 'utf8')
check('Preload script requires only electron, not local sibling files', !/require\(['"]\.\//.test(preloadSource))
for (const [key, value] of Object.entries(IPC_CHANNELS)) {
  check(`Preload IPC channel '${key}' matches security.cjs`, new RegExp(`${key}:\\s*'${value}'`).test(preloadSource))
}

check('ArrayBuffer IPC payload is accepted', ipcBytes(new Uint8Array([1, 2, 3]).buffer).equals(Buffer.from([1, 2, 3])))
check('Typed-array view bounds are preserved', ipcBytes(new Uint8Array([9, 1, 2, 8]).subarray(1, 3)).equals(Buffer.from([1, 2])))
check('Text IPC payload is rejected', rejects(() => ipcBytes('not binary')))
check('Oversized IPC payload is rejected before writing', rejects(() => ipcBytes(new Uint8Array(MAX_KML_LIBRARY_BYTES + 1))))
check('Custom IPC payload limit is honored', rejects(() => ipcBytes(new Uint8Array(10), 5)))
check('Archive file limit sits above the largest import format budget', MAX_ARCHIVE_FILE_BYTES >= 500 * 1024 * 1024)

const validDiagnosticBundle = JSON.stringify({ schemaVersion: 1, generatedAt: 1 })
check('Valid diagnostic JSON is accepted', diagnosticBundleText(validDiagnosticBundle) === validDiagnosticBundle)
check('Non-text diagnostic payload is rejected', rejects(() => diagnosticBundleText(new Uint8Array())))
check('Malformed diagnostic JSON is rejected', rejects(() => diagnosticBundleText('{')))
check('Unsupported diagnostic schema is rejected', rejects(() => diagnosticBundleText('{"schemaVersion":2,"generatedAt":1}')))
check('Oversized diagnostic bundle is rejected', rejects(() => diagnosticBundleText(JSON.stringify({
  schemaVersion: 1,
  generatedAt: 1,
  padding: 'x'.repeat(MAX_DIAGNOSTIC_BUNDLE_BYTES),
}))))

// Windows portable launcher. electron-builder's portable.nsi calls
// `SetSilent silent` only when NO splashImage is configured; with one, the NSIS
// launcher runs in GUI mode and puts up its own dialog and a BgImage window,
// then tears both down before the app starts -- windows that open and close
// before JDDC's own splash, with no progress bar on any of them.
{
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { build: { portable?: Record<string, unknown> } }
  check('Windows portable launcher runs silently (no NSIS splashImage)', packageJson.build.portable?.splashImage === undefined)
}

// The user guide ships inside app.asar. The OS default browser cannot read into
// an asar, so handing it the path (shell.openPath) did nothing in every
// installed build; it has to be loaded by an Electron window instead.
{
  const mainSource = readFileSync(resolve('electron/main.cjs'), 'utf8')
  const guideHandler = mainSource.slice(mainSource.indexOf('function registerUserGuideIpc'), mainSource.indexOf('function registerFileArchiveIpc'))
  check('User guide is not handed to the OS to open', guideHandler.length > 0 && !guideHandler.includes('shell.openPath'))
  check('User guide opens in an app window', guideHandler.includes('openUserGuideWindow()'))
}

// Suite (Playback/Graph) launch windows. These must never reuse createWindow's
// splash/unsaved-changes machinery (that state is process-wide today, not
// per-window — see Suite in docs/DECISIONS.md), and must run with their own,
// narrower preload rather than the workbench's full-surface preload.cjs.
{
  check('Suite windows use their own, narrower preload', mainProcessSource.includes("preload: path.join(__dirname, 'preload-suite.cjs')"))
  check('Suite windows run sandboxed with context isolation', /function openSuiteWindow[\s\S]*?sandbox: true[\s\S]*?\}\)/.test(mainProcessSource))
  check('Suite launch never touches the workbench close-confirmation flag', (() => {
    const start = mainProcessSource.indexOf('// --- Suite windows (Playback / Graph) ---')
    const end = mainProcessSource.indexOf('function registerFileArchiveIpc')
    const suiteSection = mainProcessSource.slice(start, end)
    return start !== -1 && end !== -1 && !suiteSection.includes('hasUnsavedChanges') && !suiteSection.includes('revealCurrentWindow')
  })())
  check('Suite launch validates appType against the closed SUITE_APPS list', mainProcessSource.includes('if (!SUITE_APPS.includes(appType))'))
  check('Suite launch payload is size-bounded the same as every other binary IPC payload', mainProcessSource.includes('ipcBytes(bytes, MAX_ARCHIVE_FILE_BYTES)'))

  const suitePreloadSource = readFileSync(resolve(process.cwd(), 'electron/preload-suite.cjs'), 'utf8')
  check('Suite preload exposes no workbench-only API (file archive, KML library, diagnostics)', !/fileArchive|kmlLibrary|diagnostics/.test(suitePreloadSource))
  check('Suite preload and main process agree on the load/ready channel names', suitePreloadSource.includes("SUITE_LOAD_CHANNEL = 'suite:load'") && mainProcessSource.includes("SUITE_LOAD_CHANNEL = 'suite:load'") && suitePreloadSource.includes("SUITE_READY_CHANNEL = 'suite:ready'") && mainProcessSource.includes("SUITE_READY_CHANNEL = 'suite:ready'"))
}

// Report -> PDF payload validation. The HTML crosses a process boundary, so it
// is typed, size-capped and must be a whole document; the save name is reduced
// to a bare basename so the renderer cannot aim the dialog at another folder.
{
  const { reportHtmlText, safePdfName, MAX_REPORT_HTML_BYTES } = createRequire(import.meta.url)(resolve(process.cwd(), 'electron/security.cjs')) as { reportHtmlText: (v: unknown) => string; safePdfName: (v: unknown) => string; MAX_REPORT_HTML_BYTES: number }
  const rejects = (value: unknown) => { try { reportHtmlText(value); return false } catch { return true } }
  check('Report PDF accepts a complete HTML document', reportHtmlText('<!doctype html><html></html>').length > 0)
  check('Report PDF rejects non-text payloads', rejects(42) && rejects(null) && rejects(new Uint8Array(4)))
  check('Report PDF rejects a fragment that is not a document', rejects('<p>hi</p>'))
  check('Report PDF rejects an oversized payload', rejects(`<!doctype html>${'x'.repeat(MAX_REPORT_HTML_BYTES)}`))
  check('PDF save name is a bare basename ending in .pdf', safePdfName('../../etc/evil.html') === 'evil.pdf' && safePdfName('My report') === 'My report.pdf')
  check('PDF save name falls back when empty or not text', safePdfName('') === 'report.pdf' && safePdfName(undefined) === 'report.pdf')
}

// Temporary files. Locked-down installs can forbid writing to %TEMP%, so the
// main process must not reach for it directly: the only os.tmpdir() call is the
// one that decides whether to redirect TEMP/TMP, and that decision is made
// before Chromium is ready to start child processes.
{
  const tmpdirCalls = mainProcessSource.match(/os\.tmpdir\(\)/g) ?? []
  const decision = mainProcessSource.indexOf('chooseTempDir({ systemTemp: os.tmpdir()')
  // Two calls: the probe, and keeping the system folder if no replacement can be made.
  check('main process reads os.tmpdir() only to decide on a redirect',
    decision >= 0 && tmpdirCalls.length === 2 && mainProcessSource.lastIndexOf('os.tmpdir()') < mainProcessSource.indexOf('if (tempChoice.redirected)'))
  check('TEMP and TMP are redirected before the app is ready',
    /process\.env\.TEMP = tempChoice\.dir/.test(mainProcessSource) && /process\.env\.TMP = tempChoice\.dir/.test(mainProcessSource) &&
    /app\.setPath\('temp', tempChoice\.dir\)/.test(mainProcessSource) &&
    mainProcessSource.indexOf('if (tempChoice.redirected)') < mainProcessSource.indexOf('app.whenReady()'))
  check('the launch log names the temp folder in use', /`temp \$\{tempChoice\.dir\}/.test(mainProcessSource))
  const pdf = mainProcessSource.slice(mainProcessSource.indexOf('async function renderReportPdf'), mainProcessSource.indexOf('function registerReportPdfIpc'))
  check('report PDF scratch file lives under userData, not the system temp folder',
    /path\.join\(userDataDir, APP_TEMP_DIR_NAME\)/.test(pdf) && !/tmpdir|getPath\('temp'\)/.test(pdf) && /fs\.rmSync\(tempPath/.test(pdf))
}

console.log(`\n${failures === 0 ? 'ALL ELECTRON INTEGRATION CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
