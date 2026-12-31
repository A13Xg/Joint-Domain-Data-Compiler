// The launch log and the rendering decision in electron/diagnostics.cjs.
//
// Both exist for launches nobody can watch: a packaged Windows build has no
// console, and a GPU that wedges before first paint leaves only a process in
// Task Manager. These are exercised against real directories on disk.
import { createRequire } from 'node:module'
import { chmodSync, existsSync, utimesSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const {
  APP_TEMP_DIR_NAME,
  REPORT_SCRATCH_PREFIX,
  chooseTempDir,
  sweepStaleScratch,
  isWritableDir,
  LAUNCH_STATE_FILE_NAME,
  LOG_FILE_NAME,
  MAX_LOG_BYTES,
  PREVIOUS_LOG_FILE_NAME,
  createFileLog,
  decideRendering,
  mirrorConsole,
  readLaunchState,
  writeLaunchState,
} = createRequire(import.meta.url)(resolve(process.cwd(), 'electron/diagnostics.cjs'))

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures++
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

const root = resolve(process.cwd(), '.test-build', 'electron-diagnostics')
rmSync(root, { recursive: true, force: true })

// --- the log file ---
{
  const dir = join(root, 'logs')
  const log = createFileLog(dir)
  check('log directory is created on demand', existsSync(dir))
  check('log reports itself available', log.available === true)
  check('log lives at <dir>/main.log', log.path === join(dir, LOG_FILE_NAME))
  log.info('first line')
  log.warn('second\nline')
  log.error('third')
  const text = readFileSync(log.path, 'utf8')
  check('lines are written synchronously, in order', /INFO\s+first line[\s\S]*WARN\s+second[\s\S]*ERROR\s+third/.test(text))
  check('each line carries a timestamp and the pid', new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[^ ]+ \\[${process.pid}\\] INFO`).test(text))
  check('continuation lines stay with their entry', /\n\s+line\n/.test(text))

  const second = createFileLog(dir)
  second.info('appended')
  check('a later launch appends rather than truncating', readFileSync(log.path, 'utf8').includes('first line') && readFileSync(log.path, 'utf8').includes('appended'))
}

{
  const dir = join(root, 'rotation')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, LOG_FILE_NAME), 'x'.repeat(MAX_LOG_BYTES + 1))
  const log = createFileLog(dir)
  log.info('fresh')
  check('an oversized log is rotated at startup', existsSync(join(dir, PREVIOUS_LOG_FILE_NAME)) && statSync(join(dir, PREVIOUS_LOG_FILE_NAME)).size > MAX_LOG_BYTES)
  check('the new log starts small', statSync(log.path).size < 1024)
}

{
  // A path that cannot be a directory: a FILE sits where the directory should be.
  const blocker = join(root, 'blocked')
  mkdirSync(root, { recursive: true })
  writeFileSync(blocker, 'not a directory')
  let threw = false
  let log: { available: boolean; info: (text: string) => void } | null = null
  try {
    log = createFileLog(join(blocker, 'logs'))
    log.info('goes nowhere')
  } catch {
    threw = true
  }
  check('an unwritable log location never throws into startup', !threw)
  check('and reports itself unavailable', log?.available === false)
}

{
  const dir = join(root, 'console')
  const log = createFileLog(dir)
  const seen: string[] = []
  const target = {
    log: (...args: unknown[]) => seen.push(`log:${args.join(' ')}`),
    info: (...args: unknown[]) => seen.push(`info:${args.join(' ')}`),
    warn: (...args: unknown[]) => seen.push(`warn:${args.join(' ')}`),
    error: (...args: unknown[]) => seen.push(`error:${args.join(' ')}`),
  }
  mirrorConsole(log, target)
  target.warn('[splash] could not load', 42)
  target.error(new Error('boom'))
  const text = readFileSync(log.path, 'utf8')
  check('mirrored console calls still reach the original console', seen[0] === 'warn:[splash] could not load 42')
  check('mirrored console calls land in the log at their level', /WARN\s+\[splash\] could not load 42/.test(text))
  check('errors are logged with their stack', /ERROR\s+Error: boom\n\s+at /.test(text))
}

// --- launch state ---
{
  const dir = join(root, 'state')
  check('no state file reads as an empty state', JSON.stringify(readLaunchState(dir)) === '{}')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, LAUNCH_STATE_FILE_NAME), '{ truncated')
  check('a corrupt state file reads as an empty state', JSON.stringify(readLaunchState(dir)) === '{}')
  writeFileSync(join(dir, LAUNCH_STATE_FILE_NAME), '[1,2]')
  check('a non-object state file reads as an empty state', JSON.stringify(readLaunchState(dir)) === '{}')
  check('state round-trips', writeLaunchState(dir, { phase: 'painted', rendering: 'hardware' }) && readLaunchState(dir).phase === 'painted')
}

// --- rendering decision ---
{
  const healthy = decideRendering({ phase: 'ready', rendering: 'hardware' }, {}, [])
  check('a healthy previous launch keeps hardware rendering', healthy.software === false && healthy.remember === false)
  check('a first launch keeps hardware rendering', decideRendering({}, {}, []).software === false)

  const neverPainted = decideRendering({ phase: 'started', rendering: 'hardware', startedAt: '2026-11-23T10:00:00Z' }, {}, [])
  check('a hardware launch that never painted triggers software rendering', neverPainted.software === true)
  check('and asks to remember it once this launch succeeds', neverPainted.remember === true)
  check('and says why', /never painted/.test(neverPainted.reason ?? ''))

  check('a launch that painted and then failed is not taken as GPU evidence',
    decideRendering({ phase: 'painted', rendering: 'hardware' }, {}, []).software === false)
  check('a software launch that never painted does not loop into "remember"',
    decideRendering({ phase: 'started', rendering: 'software' }, {}, []).remember === false)

  const remembered = decideRendering({ phase: 'ready', rendering: 'software', softwareRendering: true, softwareReason: 'GPU process crashed' }, {}, [])
  check('remembered software rendering persists across healthy launches', remembered.software === true && /GPU process crashed/.test(remembered.reason ?? ''))
  check('JDDC_GPU=on overrides a remembered fallback',
    decideRendering({ softwareRendering: true }, { JDDC_GPU: 'on' }, []).software === false)
  check('JDDC_GPU=on overrides a never-painted launch',
    decideRendering({ phase: 'started', rendering: 'hardware' }, { JDDC_GPU: 'on' }, []).software === false)
  check('JDDC_GPU=off forces software', decideRendering({}, { JDDC_GPU: 'off' }, []).software === true)
  check('--disable-gpu forces software without remembering it',
    decideRendering({}, {}, ['app.exe', '--disable-gpu']).software === true && decideRendering({}, {}, ['--disable-gpu']).remember === false)
}

// --- the temp folder: some locked-down installs forbid writing to %TEMP% ---
{
  const userData = join(root, 'temp-userdata')
  // These checks are about the fallback itself; a checkout's path is often too
  // deep for a Unix lock socket, which the socket checks below cover separately.
  const platform = 'win32'
  const goodTemp = join(root, 'temp-good')
  mkdirSync(goodTemp, { recursive: true })
  const kept = chooseTempDir({ systemTemp: goodTemp, userDataDir: userData, env: {} , platform })
  check('a writable system temp folder is kept', kept.dir === goodTemp && kept.redirected === false)
  check('the writability probe leaves nothing behind', readdirSync(goodTemp).length === 0)

  const missingTemp = join(root, 'temp-missing', 'nested')
  const fallback = chooseTempDir({ systemTemp: missingTemp, userDataDir: userData, env: {} , platform })
  check('an unusable system temp folder falls back to <userData>/tmp',
    fallback.redirected === true && fallback.dir === join(userData, APP_TEMP_DIR_NAME) && existsSync(fallback.dir))
  check('the fallback says why', /not writable/.test(fallback.reason ?? '') && fallback.reason.includes(missingTemp))
  check('the fallback folder is itself writable', isWritableDir(fallback.dir).writable === true)

  // A real read-only folder, where the platform enforces it (root ignores modes).
  const lockedTemp = join(root, 'temp-locked')
  mkdirSync(lockedTemp, { recursive: true })
  chmodSync(lockedTemp, 0o555)
  if (!isWritableDir(lockedTemp).writable) {
    const locked = chooseTempDir({ systemTemp: lockedTemp, userDataDir: userData, env: {} , platform })
    check('a read-only system temp folder falls back to <userData>/tmp', locked.redirected === true && locked.dir === join(userData, APP_TEMP_DIR_NAME))
  } else {
    console.log('  [SKIP] read-only folder check: this user can write to a 0555 folder')
  }
  chmodSync(lockedTemp, 0o755)

  // Chromium aborts at launch, off Windows, if its lock socket path under the
  // temp folder does not fit a Unix socket address. Found by launching for real.
  const deep = join(root, 'x'.repeat(90))
  const ignored = chooseTempDir({ systemTemp: goodTemp, userDataDir: userData, env: { JDDC_TEMP_DIR: deep }, platform: 'linux' })
  check('off Windows a JDDC_TEMP_DIR too long for the lock socket is ignored, with a reason',
    ignored.redirected === false && ignored.dir === goodTemp && /too long/.test(ignored.reason ?? '') && !existsSync(deep))
  const deepFallback = chooseTempDir({ systemTemp: missingTemp, userDataDir: deep, env: {}, platform: 'darwin' })
  check('off Windows a fallback too long for the lock socket is not used, with a reason',
    deepFallback.redirected === false && /not writable/.test(deepFallback.reason ?? '') && /too long/.test(deepFallback.reason ?? ''))
  const deepWindows = chooseTempDir({ systemTemp: goodTemp, userDataDir: userData, env: { JDDC_TEMP_DIR: deep }, platform: 'win32' })
  check('on Windows a long JDDC_TEMP_DIR is fine: no socket lives there', deepWindows.redirected === true && deepWindows.dir === resolve(deep))

  const forced = join(root, 'temp-forced')
  const override = chooseTempDir({ systemTemp: goodTemp, userDataDir: userData, env: { JDDC_TEMP_DIR: forced } , platform })
  check('JDDC_TEMP_DIR forces and creates a folder even when temp works',
    override.redirected === true && override.dir === resolve(forced) && existsSync(forced))
}

// --- stale report scratch files: a crash mid-render can leave one behind ---
{
  const dir = join(root, 'scratch')
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  const old = join(dir, `${REPORT_SCRATCH_PREFIX}old.html`)
  const fresh = join(dir, `${REPORT_SCRATCH_PREFIX}fresh.html`)
  const unrelated = join(dir, 'chromium-file.tmp')
  for (const file of [old, fresh, unrelated]) writeFileSync(file, 'x')
  const twoHoursAgo = (now - 2 * 60 * 60 * 1000) / 1000
  utimesSync(old, twoHoursAgo, twoHoursAgo)
  utimesSync(unrelated, twoHoursAgo, twoHoursAgo)
  const removed = sweepStaleScratch(dir, { now })
  check('a report scratch file older than an hour is removed', removed === 1 && !existsSync(old))
  check('a recent one is kept: another launch may still be rendering it', existsSync(fresh))
  check('files that are not report scratch files are never touched', existsSync(unrelated))
  check('a missing folder is not an error', sweepStaleScratch(join(root, 'no-such-folder')) === 0)
}

rmSync(root, { recursive: true, force: true })

console.log(`\n${failures === 0 ? 'ALL ELECTRON DIAGNOSTICS CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
