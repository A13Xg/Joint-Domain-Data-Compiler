export interface KmlLibraryEntry {
  name: string
  bytes: number
  modifiedAt: number
  kind: 'kml' | 'kmz'
}

export interface KmlTextResult {
  text: string
  entryName: string
  modifiedAt: number
}

/** A crash-recovery snapshot on disk: `<DDMMMYY_HHMM>.tmp` in the archive's recovery folder. */
export interface RecoveryEntry {
  name: string
  bytes: number
  modifiedAt: number
}

/** One shortcut location (Start menu or desktop) for a copy extracted from the Windows zip. */
export interface DesktopShortcut {
  id: 'startMenu' | 'desktop'
  label: string
  path: string
  /** missing; ours (points at this copy); dead (points at nothing); other (another working copy's — never touched). */
  state: 'missing' | 'ours' | 'dead' | 'other'
  target: string | null
}

export interface DesktopShortcutStatus {
  /** True only for a copy extracted from the Windows zip; the installer makes its own shortcuts. */
  available: boolean
  folder: string | null
  items: DesktopShortcut[]
}

export interface JointDomainCompilerDesktopApi {
  platform: string
  isDesktop: boolean
  kmlLibrary?: {
    list: () => Promise<KmlLibraryEntry[]>
    save: (name: string, bytes: ArrayBuffer) => Promise<KmlLibraryEntry>
    readText: (name: string) => Promise<KmlTextResult>
    remove: (name: string) => Promise<boolean>
    reseed: () => Promise<string[]>
    reveal: () => Promise<string>
  }
  diagnostics?: {
    save: (text: string) => Promise<string | null>
  }
  fileArchive?: {
    save: (direction: 'inputs' | 'outputs', name: string, bytes: ArrayBuffer) => Promise<{ path: string; bytes: number }>
    reveal: () => Promise<string>
  }
  /** Opens the packaged user guide in an app window; resolves with the URL loaded. */
  openUserGuide?: () => Promise<string>
  /** Renders a generated HTML report to PDF and asks where to save it; null when cancelled. */
  saveReportPdf?: (html: string, suggestedName: string) => Promise<string | null>
  /** Hands the unsaved-changes flag to the main process, which owns the close prompt. */
  setUnsavedChanges?: (dirty: boolean) => void
  /** Reports that the workbench has mounted, retiring the launch splash. */
  notifyRendererReady?: () => void
  /** Opens (or focuses) the Playback/Graph window and delivers a gzip .jddc-playback archive to it. */
  launchSuiteApp?: (appType: 'playback' | 'graph', bytes: ArrayBuffer) => Promise<void>
  recovery?: {
    /** The snapshot a crashed session left behind, or null. */
    check: () => Promise<RecoveryEntry | null>
    /** Bytes of the pending snapshot (a gzip .jddc-project). */
    read: () => Promise<ArrayBuffer>
    write: (bytes: ArrayBuffer) => Promise<RecoveryEntry>
    /** Removes this session's snapshots; never the one still on offer. */
    clear: () => Promise<void>
    /** Deletes every snapshot, including the one on offer. */
    discard: () => Promise<void>
    /** Marks the pending snapshot as restored. */
    acknowledge: () => Promise<void>
  }
  /** Start menu and desktop shortcuts for a copy extracted from the Windows zip. */
  shortcuts?: {
    status: () => Promise<DesktopShortcutStatus>
    /** Writes or repairs ours; leaves another copy's shortcut alone. Resolves with the new status. */
    create: () => Promise<DesktopShortcutStatus>
    /** Removes only shortcuts this copy wrote. Resolves with the new status. */
    remove: () => Promise<DesktopShortcutStatus>
  }
}

declare global {
  interface Window {
    jointDomainCompiler?: JointDomainCompilerDesktopApi
  }
}

export {}
