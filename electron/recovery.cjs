const fs = require('fs')
const path = require('path')

// Crash recovery for the desktop build.
//
// While a project has unsaved changes the renderer periodically hands the main
// process a gzip .jddc-project snapshot, written here as `<DDMMMYY_HHMM>.tmp`
// beside the file archive's inputs/ and outputs/ folders. A clean quit deletes
// it. So a .tmp still present at the next launch means the last session ended
// with unsaved work and without a clean quit, and the workbench offers to
// restore it.
//
// The time has no colon (the requested `HH:MM`): ':' is not a legal filename
// character on Windows.
//
// Deliberately free of `electron` imports so test/electron-recovery.ts can
// drive it with plain directories.

const RECOVERY_DIR_NAME = 'recovery'
const RECOVERY_EXTENSION = '.tmp'
const PARTIAL_EXTENSION = '.partial'
const MONTHS = Object.freeze(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'])
const RECOVERY_NAME_PATTERN = /^\d{2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\d{2}_\d{4}\.tmp$/

const pad = (value) => String(value).padStart(2, '0')

/** `09DEC26_1432.tmp` for 2026-12-09 14:32 local time. */
function recoveryFileName(date) {
  return `${pad(date.getDate())}${MONTHS[date.getMonth()]}${pad(date.getFullYear() % 100)}_${pad(date.getHours())}${pad(date.getMinutes())}${RECOVERY_EXTENSION}`
}

function isRecoveryFileName(name) {
  return typeof name === 'string' && RECOVERY_NAME_PATTERN.test(name)
}

/** Recovery files in `dir`, newest first. A missing directory has none. */
function listRecoveryFiles(dir) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isFile() && isRecoveryFileName(entry.name))
    .map((entry) => {
      const stat = fs.statSync(path.join(dir, entry.name)) // nosemgrep -- name matched RECOVERY_NAME_PATTERN
      return { name: entry.name, bytes: stat.size, modifiedAt: stat.mtimeMs }
    })
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
}

/**
 * Writes a snapshot and removes every older one except `keep` (the file a
 * pending recovery prompt is still offering). Written to a `.partial` first and
 * renamed, so a crash mid-write leaves the previous snapshot, never a torn one.
 */
function writeRecoveryFile(dir, bytes, now = new Date(), keep = null) {
  fs.mkdirSync(dir, { recursive: true })
  const name = recoveryFileName(now)
  const target = path.join(dir, name)
  const partial = `${target}${PARTIAL_EXTENSION}`
  fs.writeFileSync(partial, bytes)
  fs.renameSync(partial, target)
  for (const entry of listRecoveryFiles(dir)) {
    if (entry.name !== name && entry.name !== keep) fs.rmSync(path.join(dir, entry.name), { force: true })
  }
  const stat = fs.statSync(target)
  return { name, bytes: stat.size, modifiedAt: stat.mtimeMs }
}

function readRecoveryFile(dir, name) {
  if (!isRecoveryFileName(name)) throw new Error('Not a recovery file name')
  return fs.readFileSync(path.join(dir, name))
}

/** Removes every recovery snapshot (and any torn `.partial`) except `keep`. */
function clearRecoveryFiles(dir, keep = null) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let removed = 0
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === keep) continue
    const stem = entry.name.endsWith(PARTIAL_EXTENSION) ? entry.name.slice(0, -PARTIAL_EXTENSION.length) : entry.name
    if (!isRecoveryFileName(stem)) continue
    fs.rmSync(path.join(dir, entry.name), { force: true })
    removed++
  }
  return removed
}

module.exports = {
  RECOVERY_DIR_NAME,
  clearRecoveryFiles,
  isRecoveryFileName,
  listRecoveryFiles,
  readRecoveryFile,
  recoveryFileName,
  writeRecoveryFile,
}
