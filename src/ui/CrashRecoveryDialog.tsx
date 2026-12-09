// Shown at launch when the desktop app finds a crash-recovery snapshot (see
// src/desktop/crashRecovery.ts). Built on the ConfirmDialog styling so it
// reads as part of the workbench, not as a native box.
//
// Unlike ConfirmDialog, Escape and a click outside do nothing: both answers
// are consequential (one replaces the empty workspace, the other deletes the
// only copy of the unsaved work), so the user has to pick one explicitly.

import { useEffect, useId, useRef } from 'react'
import { trapFocus } from './focusTrap'
import { formatBytes } from '../core/format'
import type { RecoveryEntry } from '../types/desktop'

interface Props {
  entry: RecoveryEntry
  busy: boolean
  error: string | null
  onRecover: () => void
  onClear: () => void
}

export function CrashRecoveryDialog({ entry, busy, error, onRecover, onClear }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const recoverRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => { recoverRef.current?.focus() }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return }
      if (event.key === 'Tab') trapFocus(event, dialogRef.current)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div className="dialog-backdrop">
      <div
        className="dialog dialog-confirm"
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
      >
        <h3 id={titleId} className="dialog-title">
          <span className="dialog-icon dialog-icon-danger" aria-hidden="true">!</span>
          Crash detected
        </h3>
        <p id={messageId} className="dialog-message">
          The last session ended unexpectedly with unsaved changes. A recovery copy was kept. Recover it, or clear the cached
          state and delete the recovery file.
        </p>
        <ul className="dialog-details mono small">
          <li>File: {entry.name}</li>
          <li>Saved: {new Date(entry.modifiedAt).toLocaleString()}</li>
          <li>Size: {formatBytes(entry.bytes)}</li>
        </ul>
        {error && <p className="error-line small" role="alert">Could not recover: {error}</p>}
        <div className="dialog-actions">
          <button type="button" className="danger" disabled={busy} onClick={onClear}>Clear cached state</button>
          <button type="button" className="primary" ref={recoverRef} disabled={busy} onClick={onRecover}>
            {busy ? 'Working…' : 'Recover session'}
          </button>
        </div>
      </div>
    </div>
  )
}
