const path = require('path')

const DEV_ORIGIN = 'http://localhost:5173'
const MAX_KML_LIBRARY_BYTES = 50 * 1024 * 1024
const MAX_DIAGNOSTIC_BUNDLE_BYTES = 5 * 1024 * 1024
// A report is text the renderer generated, but it still crosses a process
// boundary, so it is size-capped like every other IPC payload.
const MAX_REPORT_HTML_BYTES = 64 * 1024 * 1024
// A shadow copy of an import/export can legitimately be as large as the
// biggest format budget in src/core/parsers/limits.ts (CSV, 500 MB); this cap
// only needs to sit above that so a large-but-legitimate file isn't silently
// skipped, while still refusing an unbounded payload.
const MAX_ARCHIVE_FILE_BYTES = 512 * 1024 * 1024
// Total bytes retained per archive direction (inputs/outputs) before the
// oldest files are pruned. This is a safety-net cache, not primary storage.
const MAX_ARCHIVE_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
const ARCHIVE_DIRECTIONS = Object.freeze(['inputs', 'outputs'])
// The only suite apps main.cjs knows how to open a window for — also used to
// validate the `?app=` query variant in isAllowedAppUrl and the appType
// argument the renderer passes to IPC_CHANNELS.launchSuiteApp.
const SUITE_APPS = Object.freeze(['playback', 'graph'])
const IPC_CHANNELS = Object.freeze({
  archiveFile: 'file-archive:save',
  list: 'kml-library:list',
  save: 'kml-library:save',
  readText: 'kml-library:read-text',
  remove: 'kml-library:remove',
  rendererReady: 'window:renderer-ready',
  reseed: 'kml-library:reseed',
  reveal: 'kml-library:reveal',
  revealArchive: 'file-archive:reveal',
  openUserGuide: 'user-guide:open',
  saveDiagnostics: 'diagnostics:save',
  saveReportPdf: 'report:save-pdf',
  setUnsavedChanges: 'window:set-unsaved-changes',
  launchSuiteApp: 'suite:launch',
  recoveryAcknowledge: 'recovery:acknowledge',
  recoveryCheck: 'recovery:check',
  recoveryClear: 'recovery:clear',
  recoveryDiscard: 'recovery:discard',
  recoveryRead: 'recovery:read',
  recoveryWrite: 'recovery:write',
  shortcutsStatus: 'shortcuts:status',
  shortcutsCreate: 'shortcuts:create',
  shortcutsRemove: 'shortcuts:remove',
})

// Dev already allows a `?app=` suffix without special-casing it: `DEV_ORIGIN +
// '/'` is a prefix of `DEV_ORIGIN + '/?app=playback'`. The packaged case is
// the opposite — `packagedRendererUrl` is a single exact `file://` path with
// no query-string tolerance at all — so it needs an explicit, closed
// allowlist of the two known suite variants rather than a loose prefix check
// that would accept an arbitrary `?anything=`.
function isAllowedAppUrl(url, isDev, packagedRendererUrl) {
  if (typeof url !== 'string') return false
  if (isDev) return url === DEV_ORIGIN || url.startsWith(`${DEV_ORIGIN}/`)
  if (typeof packagedRendererUrl !== 'string') return false
  if (url === packagedRendererUrl) return true
  return SUITE_APPS.some((appType) => url === `${packagedRendererUrl}?app=${appType}`)
}

function safeLibraryName(name) {
  if (typeof name !== 'string') throw new Error('KML/KMZ filename must be a string')
  const base = path.basename(name).replace(/[^a-z0-9._ -]+/gi, '_').trim()
  if (!base) throw new Error('KML/KMZ filename is empty')
  const ext = path.extname(base).toLowerCase()
  if (ext !== '.kml' && ext !== '.kmz') throw new Error('Only .kml and .kmz files can be stored in the KML/KMZ library')
  return base
}

function resolveChildPath(directory, fileName) {
  const normalizedDirectory = path.normalize(directory)
  const candidate = path.normalize(`${normalizedDirectory}${path.sep}${fileName}`)
  const relative = path.relative(normalizedDirectory, candidate)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('KML/KMZ path escaped the library directory')
  }
  return candidate
}

function resolveLibraryPath(directory, name) {
  const safe = safeLibraryName(name)
  return resolveChildPath(directory, safe)
}

// Unlike safeLibraryName, the archive mirrors whatever a user imports or
// exports (csv, gpx, gpb, ...), so it sanitizes a basename without
// restricting the extension.
function safeArchiveName(name) {
  if (typeof name !== 'string') throw new Error('Archived filename must be a string')
  const base = path.basename(name).replace(/[^a-z0-9._ -]+/gi, '_').trim()
  return base || 'file'
}

function ipcBytes(value, maxBytes = MAX_KML_LIBRARY_BYTES) {
  let bytes
  if (value instanceof ArrayBuffer) bytes = new Uint8Array(value)
  else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  else throw new Error('Payload must be binary data')
  if (bytes.byteLength > maxBytes) throw new Error('File exceeds safety limit')
  return Buffer.from(bytes)
}

function diagnosticBundleText(value) {
  if (typeof value !== 'string') throw new Error('Diagnostic bundle must be text')
  if (Buffer.byteLength(value, 'utf8') > MAX_DIAGNOSTIC_BUNDLE_BYTES) {
    throw new Error('Diagnostic bundle exceeds safety limit')
  }
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error('Diagnostic bundle must be valid JSON')
  }
  if (!parsed || parsed.schemaVersion !== 1 || typeof parsed.generatedAt !== 'number') {
    throw new Error('Diagnostic bundle has an unsupported schema')
  }
  return value
}

function reportHtmlText(value) {
  if (typeof value !== 'string') throw new Error('Report must be HTML text')
  if (Buffer.byteLength(value, 'utf8') > MAX_REPORT_HTML_BYTES) throw new Error('Report exceeds safety limit')
  if (!/^\s*<!doctype html>/i.test(value)) throw new Error('Report must be a complete HTML document')
  return value
}

/** A save-dialog default name: a bare, sanitized basename ending in .pdf. */
function safePdfName(value) {
  const base = typeof value === 'string' ? path.basename(value).replace(/[^a-z0-9._ -]+/gi, '_').trim() : ''
  const stem = base.replace(/\.(pdf|html?)$/i, '') || 'report'
  return `${stem}.pdf`
}

module.exports = {
  ARCHIVE_DIRECTIONS,
  DEV_ORIGIN,
  IPC_CHANNELS,
  MAX_ARCHIVE_FILE_BYTES,
  MAX_ARCHIVE_TOTAL_BYTES,
  MAX_DIAGNOSTIC_BUNDLE_BYTES,
  MAX_KML_LIBRARY_BYTES,
  MAX_REPORT_HTML_BYTES,
  SUITE_APPS,
  diagnosticBundleText,
  reportHtmlText,
  safePdfName,
  ipcBytes,
  isAllowedAppUrl,
  resolveChildPath,
  resolveLibraryPath,
  safeArchiveName,
  safeLibraryName,
}
