// Start menu and desktop shortcuts for a copy extracted from the Windows zip.
//
// The installer makes its own shortcuts; the zip, which exists for machines
// where the installer cannot run, has none. These helpers decide when the offer
// applies and what may be touched. They are pure so test/electron-shortcuts.ts
// can pin them on any platform; main.cjs does the Electron calls.
//
// The rule that matters: a shortcut is only ever written over, or removed, when
// it is ours or when it is dead. One that still works and points at some other
// copy -- the installer's, which has the same file name, or another extracted
// folder -- is left alone and reported.
const fs = require('fs')
const path = require('path')

// Must match package.json build.productName: the launcher's file name (see
// scripts/build-launcher.mjs) and the name the installer gives its shortcuts.
const PRODUCT_NAME = 'Joint Domain Data Compiler'
const LAUNCHER_FILE_NAME = `${PRODUCT_NAME}.exe`
const SHORTCUT_FILE_NAME = `${PRODUCT_NAME}.lnk`
// Stamped on every shortcut this module writes, so a dead one can later be
// recognised as ours. The installer's shortcuts carry the app description.
const ZIP_SHORTCUT_DESCRIPTION = `${PRODUCT_NAME} (extracted copy)`

const SHORTCUT_STATES = Object.freeze(['missing', 'ours', 'dead', 'other'])

/**
 * The extracted-zip layout, or null when this copy is not one:
 *   <folder>\Joint Domain Data Compiler.exe   (the launcher)
 *   <folder>\app\JointDomainDataCompiler.exe  (execPath)
 * An installed copy has the launcher beside the executable instead, and the
 * portable build runs from a fresh temp folder every launch, so neither is offered shortcuts.
 */
function zipCopyLayout({ execPath, platform, isPackaged, env = {}, exists = fs.existsSync }) {
  if (platform !== 'win32' || !isPackaged || env.PORTABLE_EXECUTABLE_FILE) return null
  const win = path.win32
  const appDir = win.dirname(execPath)
  if (win.basename(appDir).toLowerCase() !== 'app') return null
  const folder = win.dirname(appDir)
  const launcher = win.join(folder, LAUNCHER_FILE_NAME)
  if (!exists(launcher)) return null
  return { folder, launcher, appExe: execPath }
}

/** Where the shortcuts go: the per-user Start menu and the desktop. */
function shortcutLocations({ appDataDir, desktopDir }) {
  const win = path.win32
  return [
    { id: 'startMenu', label: 'Start menu', path: win.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', SHORTCUT_FILE_NAME) },
    { id: 'desktop', label: 'Desktop', path: win.join(desktopDir, SHORTCUT_FILE_NAME) },
  ]
}

const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()

/**
 * What is at one shortcut location now.
 * @param link null when no shortcut exists there, else { target, description } as read
 * @param targetExists whether link.target is a file that exists
 */
function classifyShortcut({ link, launcher, targetExists }) {
  if (!link) return 'missing'
  if (samePath(link.target, launcher)) return 'ours'
  if (!targetExists) return 'dead'
  return 'other'
}

/** Creating may write over a missing, ours or dead shortcut; never another copy's. */
const mayWrite = (state) => state === 'missing' || state === 'ours' || state === 'dead'

/** Removing takes ours, and a dead one only if this module wrote it. */
const mayRemove = (state, link) => state === 'ours' || (state === 'dead' && link?.description === ZIP_SHORTCUT_DESCRIPTION)

/** The options handed to Electron's shell.writeShortcutLink. */
function shortcutDetails(layout, appUserModelId) {
  return {
    target: layout.launcher,
    cwd: layout.folder,
    description: ZIP_SHORTCUT_DESCRIPTION,
    icon: layout.appExe,
    iconIndex: 0,
    appUserModelId,
  }
}

module.exports = {
  LAUNCHER_FILE_NAME,
  SHORTCUT_FILE_NAME,
  SHORTCUT_STATES,
  ZIP_SHORTCUT_DESCRIPTION,
  classifyShortcut,
  mayRemove,
  mayWrite,
  shortcutDetails,
  shortcutLocations,
  zipCopyLayout,
}
