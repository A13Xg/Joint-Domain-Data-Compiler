// Start menu and desktop shortcuts for a copy extracted from the Windows zip
// (electron/shortcuts.cjs). The Electron calls that write .lnk files only exist
// on Windows; what is pinned here is the part that decides when the offer
// applies and what may be overwritten or removed -- above all, that another
// working copy's shortcut (the installer's has the same file name) is never
// touched.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve, win32 } from 'node:path'

const {
  LAUNCHER_FILE_NAME,
  SHORTCUT_FILE_NAME,
  ZIP_SHORTCUT_DESCRIPTION,
  classifyShortcut,
  mayRemove,
  mayWrite,
  shortcutDetails,
  shortcutLocations,
  zipCopyLayout,
} = createRequire(import.meta.url)(resolve(process.cwd(), 'electron/shortcuts.cjs'))
const { LAUNCHER_FILE_NAME: BUILT_LAUNCHER_NAME } = await import('../scripts/build-launcher.mjs')

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures++
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { build: { appId: string; productName: string; win: { executableName: string } } }
check('the launcher name matches the one the build produces', LAUNCHER_FILE_NAME === BUILT_LAUNCHER_NAME)
check('the shortcut is named like the installer\'s', SHORTCUT_FILE_NAME === `${pkg.build.productName}.lnk`)

// --- which copies are offered shortcuts ---
{
  const zipFolder = 'C:\\Users\\me\\Tools\\Joint Domain Data Compiler'
  const appExe = win32.join(zipFolder, 'app', `${pkg.build.win.executableName}.exe`)
  const launcher = win32.join(zipFolder, LAUNCHER_FILE_NAME)
  const has = (...present: string[]) => (candidate: string) => present.includes(candidate)
  const base = { execPath: appExe, platform: 'win32', isPackaged: true, env: {} }

  const layout = zipCopyLayout({ ...base, exists: has(launcher) })
  check('an extracted zip copy is recognised', layout?.folder === zipFolder && layout?.launcher === launcher && layout?.appExe === appExe)
  check('the app folder name is matched case-insensitively', zipCopyLayout({ ...base, execPath: win32.join(zipFolder, 'App', 'x.exe'), exists: has(launcher) }) !== null)
  check('no launcher one level up: not a zip copy', zipCopyLayout({ ...base, exists: has() }) === null)
  check('an installed copy (launcher beside the executable) is not offered',
    zipCopyLayout({ ...base, execPath: 'C:\\Program Files\\JDDC\\JointDomainDataCompiler.exe', exists: () => true }) === null)
  check('the portable build is not offered', zipCopyLayout({ ...base, env: { PORTABLE_EXECUTABLE_FILE: 'D:\\p.exe' }, exists: has(launcher) }) === null)
  check('an unpackaged run is not offered', zipCopyLayout({ ...base, isPackaged: false, exists: has(launcher) }) === null)
  check('Linux and macOS are not offered', zipCopyLayout({ ...base, platform: 'linux', exists: has(launcher) }) === null && zipCopyLayout({ ...base, platform: 'darwin', exists: has(launcher) }) === null)

  const locations = shortcutLocations({ appDataDir: 'C:\\Users\\me\\AppData\\Roaming', desktopDir: 'C:\\Users\\me\\Desktop' })
  check('shortcuts go in the per-user Start menu and on the desktop',
    locations.length === 2 &&
    locations[0].path === `C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\${SHORTCUT_FILE_NAME}` &&
    locations[1].path === `C:\\Users\\me\\Desktop\\${SHORTCUT_FILE_NAME}`)

  const details = shortcutDetails(layout, pkg.build.appId)
  check('a shortcut starts the launcher (so the splash shows) from the copy\'s folder', details.target === launcher && details.cwd === zipFolder)
  check('a shortcut keeps the app icon and the taskbar ID the installer uses', details.icon === appExe && details.iconIndex === 0 && details.appUserModelId === pkg.build.appId)
  check('a shortcut is stamped as an extracted copy\'s', details.description === ZIP_SHORTCUT_DESCRIPTION)

  // --- what may be written and removed ---
  const ours = { target: launcher.toUpperCase(), description: ZIP_SHORTCUT_DESCRIPTION }
  check('no shortcut: missing', classifyShortcut({ link: null, launcher, targetExists: false }) === 'missing')
  check('a shortcut at this copy\'s launcher is ours (case-insensitive)', classifyShortcut({ link: ours, launcher, targetExists: true }) === 'ours')
  check('a shortcut at nothing is dead', classifyShortcut({ link: { target: 'D:\\gone\\x.exe', description: '' }, launcher, targetExists: false }) === 'dead')
  const installer = { target: 'C:\\Users\\me\\AppData\\Local\\Programs\\jddc\\Joint Domain Data Compiler.exe', description: 'Local-first trajectory…' }
  check('the installer\'s working shortcut is another copy\'s', classifyShortcut({ link: installer, launcher, targetExists: true }) === 'other')

  check('creating writes over missing, ours and dead, never another copy\'s',
    mayWrite('missing') && mayWrite('ours') && mayWrite('dead') && !mayWrite('other'))
  check('removing takes ours', mayRemove('ours', ours))
  check('removing takes a dead shortcut only if an extracted copy wrote it',
    mayRemove('dead', { target: 'D:\\gone\\x.exe', description: ZIP_SHORTCUT_DESCRIPTION }) && !mayRemove('dead', { target: 'D:\\gone\\x.exe', description: 'installer' }))
  check('removing never takes another copy\'s, or a missing or unreadable one', !mayRemove('other', installer) && !mayRemove('missing', null) && !mayRemove('other', null))
}

// --- wiring: the renderer cannot aim a shortcut anywhere ---
{
  const preload = readFileSync('electron/preload.cjs', 'utf8')
  const main = readFileSync('electron/main.cjs', 'utf8').replace(/\r\n/g, '\n')
  check('the preload shortcut calls take no arguments',
    /status: \(\) => ipcRenderer\.invoke\(IPC_CHANNELS\.shortcutsStatus\)/.test(preload) &&
    /create: \(\) => ipcRenderer\.invoke\(IPC_CHANNELS\.shortcutsCreate\)/.test(preload) &&
    /remove: \(\) => ipcRenderer\.invoke\(IPC_CHANNELS\.shortcutsRemove\)/.test(preload))
  check('the main process registers the shortcut handlers', /registerShortcutIpc\(\)\n/.test(main))
  check('the main process writes only where mayWrite allows and removes only where mayRemove allows',
    /if \(!mayWrite\(item\.state\)\) continue/.test(main) && /if \(!mayRemove\(item\.state, item\.link\)\) continue/.test(main))
  check('an unreadable shortcut is treated as another copy\'s', /catch \{\n\s+\/\/ Unreadable[^\n]*\n\s+return \{ \.\.\.location, state: 'other'/.test(main))
}

console.log(`\n${failures === 0 ? 'ALL ELECTRON SHORTCUT CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
