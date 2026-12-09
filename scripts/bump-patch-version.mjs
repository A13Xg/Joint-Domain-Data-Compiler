// Pre-commit hook body: auto-increments package.json's patch version unless
// the developer already changed the version as part of this commit.
//
// "Already changed" covers both a manual bump (the minor/major release
// trigger the CI auto-tag job watches for) and a merge that carried a newer
// version in from another branch -- either way the right move is to leave it
// alone, not stack an increment on top of it.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseVersion } from './version-format.mjs'

const PKG_PATH = 'package.json'
const LOCK_PATH = 'package-lock.json'

/** Pure so it is unit-testable without touching git or the filesystem. */
export function nextPatchVersion(currentVersion) {
  const { major, minor, patch, suffix } = parseVersion(currentVersion)
  return `${major}.${minor}.${patch + 1}${suffix}`
}

/**
 * Returns `lock` with its root version set to `version`. The lockfile repeats
 * the project version twice (top level and the root `packages[""]` entry); left
 * behind, every auto-bumped commit carried a lockfile one version stale.
 */
export function withLockVersion(lock, version) {
  const next = { ...lock, version }
  if (next.packages && next.packages[''] && typeof next.packages[''] === 'object') {
    next.packages = { ...next.packages, '': { ...next.packages[''], version } }
  }
  return next
}

/** Brings package-lock.json's root version in line with package.json and stages it. */
function syncLockVersion(version) {
  if (!existsSync(LOCK_PATH)) return
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'))
  if (lock.version === version && lock.packages?.['']?.version === version) return
  writeFileSync(LOCK_PATH, `${JSON.stringify(withLockVersion(lock, version), null, 2)}\n`)
  execFileSync('git', ['add', LOCK_PATH])
}

function previousCommittedVersion() {
  try {
    const raw = execFileSync('git', ['show', 'HEAD:package.json'], { encoding: 'utf8' })
    return JSON.parse(raw).version
  } catch {
    return null // No prior commit (first commit in the repo) -- nothing to compare against.
  }
}

function main() {
  const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8'))
  const previous = previousCommittedVersion()

  if (previous !== null && previous !== pkg.version) {
    console.log(`bump-patch-version: version already changed (${previous} -> ${pkg.version}), leaving it as-is`)
    syncLockVersion(pkg.version)
    return
  }

  pkg.version = nextPatchVersion(pkg.version)
  writeFileSync(PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`)
  execFileSync('git', ['add', PKG_PATH])
  syncLockVersion(pkg.version)
  console.log(`bump-patch-version: ${previous ?? '(none)'} -> ${pkg.version}`)
}

if (process.argv[1] && basename(process.argv[1]) === 'bump-patch-version.mjs') main()
