// Desktop crash recovery (electron/recovery.cjs): the snapshot naming, the
// write-then-rename, and which files survive a clear. Exercised against real
// directories on disk, like test/electron-diagnostics.ts.
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const {
  RECOVERY_DIR_NAME,
  clearRecoveryFiles,
  isRecoveryFileName,
  listRecoveryFiles,
  readRecoveryFile,
  recoveryFileName,
  writeRecoveryFile,
} = createRequire(import.meta.url)(resolve(process.cwd(), 'electron/recovery.cjs'))

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures++
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

// --- naming ---
check('name is DDMMMYY_HHMM.tmp in local time', recoveryFileName(new Date(2026, 11, 9, 14, 32)) === '09DEC26_1432.tmp', recoveryFileName(new Date(2026, 11, 9, 14, 32)))
check('single digits are zero-padded', recoveryFileName(new Date(2027, 0, 3, 7, 5)) === '03JAN27_0705.tmp')
check('generated names are recognised', isRecoveryFileName(recoveryFileName(new Date())))
check('name contains no colon (illegal on Windows)', !recoveryFileName(new Date()).includes(':'))
for (const bad of ['09DEC26_14:32.tmp', '../09DEC26_1432.tmp', '09dec26_1432.tmp', '09DEC26_1432.tmp.partial', 'project.jddc-project', 42]) {
  check(`rejects ${JSON.stringify(bad)} as a recovery name`, !isRecoveryFileName(bad))
}
check('recovery folder is named "recovery"', RECOVERY_DIR_NAME === 'recovery')

const root = resolve(process.cwd(), '.test-build', 'electron-recovery')
rmSync(root, { recursive: true, force: true })

// --- write, list, read ---
{
  const dir = join(root, 'archive', RECOVERY_DIR_NAME)
  check('a missing folder lists no snapshots', listRecoveryFiles(dir).length === 0)
  const first = writeRecoveryFile(dir, Buffer.from('first'), new Date(2026, 11, 9, 10, 0))
  check('write creates the folder and the file', existsSync(join(dir, '09DEC26_1000.tmp')))
  check('write reports name and size', first.name === '09DEC26_1000.tmp' && first.bytes === 5)
  check('no .partial is left behind', !readdirSync(dir).some((name) => name.endsWith('.partial')))
  const second = writeRecoveryFile(dir, Buffer.from('second'), new Date(2026, 11, 9, 10, 5))
  check('a newer snapshot replaces the older one', readdirSync(dir).join(',') === second.name, readdirSync(dir).join(','))
  check('read returns the snapshot bytes', readRecoveryFile(dir, second.name).toString() === 'second')
  let threw = false
  try { readRecoveryFile(dir, '../../outside.tmp') } catch { threw = true }
  check('read refuses a name that is not a recovery file', threw)
  writeRecoveryFile(dir, Buffer.from('same minute'), new Date(2026, 11, 9, 10, 5))
  check('a second write in the same minute overwrites in place', readRecoveryFile(dir, second.name).toString() === 'same minute' && listRecoveryFiles(dir).length === 1)
}

// --- the snapshot on offer survives new writes and clears ---
{
  const dir = join(root, 'pending')
  const crashed = writeRecoveryFile(dir, Buffer.from('crashed session'), new Date(2026, 11, 8, 23, 59))
  // Listing orders by mtime; pin it so two writes in the same millisecond can't tie.
  utimesSync(join(dir, crashed.name), new Date(2026, 11, 8, 23, 59), new Date(2026, 11, 8, 23, 59))
  writeRecoveryFile(dir, Buffer.from('this session'), new Date(2026, 11, 9, 9, 0), crashed.name)
  check('write keeps the pending snapshot', listRecoveryFiles(dir).length === 2)
  check('list is newest first', listRecoveryFiles(dir)[0].name === '09DEC26_0900.tmp')
  writeFileSync(join(dir, '09DEC26_0901.tmp.partial'), 'torn')
  writeFileSync(join(dir, 'unrelated.txt'), 'keep me')
  check('clear reports what it removed', clearRecoveryFiles(dir, crashed.name) === 2)
  check('clear keeps the pending snapshot', readRecoveryFile(dir, crashed.name).toString() === 'crashed session')
  check('clear leaves unrelated files alone', readFileSync(join(dir, 'unrelated.txt'), 'utf8') === 'keep me')
  clearRecoveryFiles(dir)
  check('discard (no keep) removes the pending snapshot too', listRecoveryFiles(dir).length === 0)
  check('clearing a missing folder is harmless', clearRecoveryFiles(join(root, 'nope')) === 0)
}

// --- main process wiring ---
{
  const main = readFileSync(resolve(process.cwd(), 'electron/main.cjs'), 'utf8')
  check('recovery folder sits beside inputs/ and outputs/', /function recoveryDir\(\)[\s\S]{0,80}fileArchiveBaseDir\(\), RECOVERY_DIR_NAME/.test(main))
  check('a clean quit clears snapshots but keeps one still on offer', /will-quit[\s\S]{0,400}clearRecoveryFiles\(recoveryDir\(\), pendingRecovery\?\.name \?\? null\)/.test(main))
  check('a renderer loss puts its last snapshot on offer', /function recoverFromRendererLoss[\s\S]{0,600}pendingRecovery = listRecoveryFiles\(recoveryDir\(\)\)\[0\]/.test(main))
  check('read takes no renderer-supplied name', /recoveryRead, async \(\) =>/.test(main))
  check('writes are size-capped', /recoveryWrite, async \(_event, bytes\)[\s\S]{0,120}ipcBytes\(bytes, MAX_ARCHIVE_FILE_BYTES\)/.test(main))
}

mkdirSync(root, { recursive: true })
rmSync(root, { recursive: true, force: true })
if (failures > 0) {
  console.error(`\n${failures} electron-recovery check(s) failed`)
  process.exit(1)
}
console.log('\nAll electron-recovery checks passed')
