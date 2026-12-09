// Renderer side of desktop crash recovery (see electron/recovery.cjs).
//
// While the project has unsaved changes, App writes a gzip .jddc-project
// snapshot to the archive's recovery folder; a clean quit deletes it. A
// snapshot found at launch is offered back through CrashRecoveryDialog. The
// browser build has no such folder, so every call here is a no-op there.
//
// Snapshot writes are best-effort, like the file archive: a failed write is
// logged and must never interrupt the work it is protecting.
import { logger } from '../core/logger'
import { errorMessage } from '../core/errors'
import { createProjectArchive, decodeProjectArchive, encodeProjectArchive, buildProjectManifest, type ProjectArchive } from '../persistence/project/archive'
import type { RecoveryEntry } from '../types/desktop'

/** Quiet period after the last change before a snapshot is written. */
export const RECOVERY_SNAPSHOT_DELAY_MS = 5_000

export function isCrashRecoveryAvailable(): boolean {
  return Boolean(window.jointDomainCompiler?.recovery)
}

export async function checkPendingRecovery(): Promise<RecoveryEntry | null> {
  const api = window.jointDomainCompiler?.recovery
  if (!api) return null
  try {
    return await api.check()
  } catch (error) {
    logger.warn('recovery', `Could not check for a crash-recovery snapshot: ${errorMessage(error)}`)
    return null
  }
}

/** Reads and validates the pending snapshot through the normal archive decoder. */
export async function readPendingRecovery(): Promise<ProjectArchive> {
  const api = window.jointDomainCompiler?.recovery
  if (!api) throw new Error('Crash recovery is available only in the desktop app')
  const bytes = await api.read()
  return decodeProjectArchive(new Blob([bytes]))
}

export async function writeRecoverySnapshot(input: Parameters<typeof buildProjectManifest>[0] & { histories: Parameters<typeof createProjectArchive>[0]['histories'] }): Promise<void> {
  const api = window.jointDomainCompiler?.recovery
  if (!api) return
  try {
    const { histories, ...manifestInput } = input
    const archive = createProjectArchive({ manifest: buildProjectManifest(manifestInput), datasets: manifestInput.datasets, histories })
    const blob = await encodeProjectArchive(archive)
    await api.write(await blob.arrayBuffer())
  } catch (error) {
    logger.warn('recovery', `Could not write a crash-recovery snapshot: ${errorMessage(error)}`)
  }
}

export async function clearRecoverySnapshot(): Promise<void> {
  try {
    await window.jointDomainCompiler?.recovery?.clear()
  } catch (error) {
    logger.warn('recovery', `Could not clear the crash-recovery snapshot: ${errorMessage(error)}`)
  }
}

export async function discardPendingRecovery(): Promise<void> {
  await window.jointDomainCompiler?.recovery?.discard()
}

export async function acknowledgeRecovery(): Promise<void> {
  await window.jointDomainCompiler?.recovery?.acknowledge()
}
