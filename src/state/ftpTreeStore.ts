import { create } from 'zustand'
import {
  ftpCancelTransfer,
  ftpConnect,
  ftpDelete,
  ftpDisconnect,
  ftpDownload,
  ftpList,
  ftpMkdir,
  ftpPreviewPath,
  ftpPreviewRelease,
  ftpPreviewReleaseTab,
  ftpReadFile,
  ftpRename,
  ftpRmdir,
  ftpUpload,
  ftpWriteFile,
  onFtpTransferDone,
  onFtpTransferProgress,
  type FtpEntry,
} from '../api/ftp'
import i18n from '../i18n'
import { assignQueueSlot, resolveQueueDestinations } from '../lib/ftpDownloadQueue'
import { previewKindForPath, type FilePreviewKind } from '../lib/filePreviewKind'
import { useToastStore } from './toastStore'

// Mirrors sftpStore.ts's tree+editor-groups shape, adapted for the FTP
// client instead of SSH's SFTP subsystem — see that file for the fuller
// rationale behind each piece (per-tab session keying, editor groups,
// binary/large-file guards, ...). FTP has no key-based auth, so its
// connection config is just host/port/username/password.
export interface FtpConnectionConfig {
  host: string
  port: number
  username: string
  password: string
}

interface FtpTreeNodeState {
  entries: FtpEntry[] | null
  loading: boolean
  error: string | null
}

export interface OpenFtpFile {
  path: string
  name: string
  content: string
  originalContent: string
  loading: boolean
  saving: boolean
  error: string | null
  isBinary: boolean
  previewKind: FilePreviewKind
  /** Local temp-file path once downloaded for an image/video/audio/pdf
   * preview — null while still loading, or for 'text'/'binary-unknown'
   * kinds, which never download to a local file. */
  previewLocalPath: string | null
  previewProgress: { transferred: number; total: number; bytesPerSec: number } | null
}

export interface FtpEditorGroup {
  id: string
  filePaths: string[]
  activeFilePath: string | null
}

export interface FtpTransferProgress {
  operation: 'upload' | 'download'
  transferred: number
  total: number
  bytesPerSec: number
}

export interface DownloadQueueItem {
  id: string
  remotePath: string
  name: string
  localPath: string
  status: 'pending' | 'active' | 'done' | 'error' | 'cancelled'
  transferred: number
  total: number
  bytesPerSec: number
  error: string | null
  connection: 'primary' | 'secondary' | null
}

/** A second FTP control connection, opened lazily and only if the user
 * opts in — lets up to 2 queued downloads run at once instead of the
 * single control connection's usual one-at-a-time serialization. Off by
 * default and not persisted: whether a server tolerates a second client is
 * a property of that server, re-evaluated fresh per tab. `'failed'` means
 * the one connection attempt this enable-cycle was rejected (common for
 * embedded FTP servers) — toggling off and back on is a deliberate retry;
 * nothing here retries automatically. */
export interface SecondaryConnectionState {
  enabled: boolean
  state: 'idle' | 'connecting' | 'connected' | 'failed'
}

interface FtpTabSession {
  connected: boolean
  connecting: boolean
  connectError: string | null
  /** Stashed on a successful connect so `reconnect` can redial without the
   * caller having to supply host/port/username/password again. */
  config: FtpConnectionConfig | null
  sidebarVisible: boolean
  nodes: Record<string, FtpTreeNodeState>
  expanded: Set<string>
  openFiles: OpenFtpFile[]
  groups: FtpEditorGroup[]
  activeGroupId: string
  transferProgress: FtpTransferProgress | null
  /** Multi-selected file paths in the tree (files only — folders are never
   * selectable, see `FtpTreeSidebar.tsx`) for the batch-download action. */
  selectedPaths: Set<string>
  downloadQueue: DownloadQueueItem[]
  secondaryConnection: SecondaryConnectionState
}

const ROOT_PATH = ''
const INITIAL_GROUP_ID = 'group-1'

/** `FtpManager` session key for a tab's optional second connection — kept
 * distinct from the tab's own id, which must always stay "which tab's UI
 * state owns the resulting transfer events" (see `wireEventsOnce`). */
export function secondaryConnectionId(tabId: string): string {
  return `${tabId}::secondary`
}

function emptySession(): FtpTabSession {
  return {
    connected: false,
    connecting: false,
    connectError: null,
    config: null,
    // Unlike the SSH+SFTP workspace (sidebar is opt-in, the terminal is the
    // useful default view), an FTP tab has no other content — starting
    // collapsed would just show a blank pane until the user finds the
    // toggle button.
    sidebarVisible: true,
    nodes: {},
    expanded: new Set(),
    openFiles: [],
    groups: [{ id: INITIAL_GROUP_ID, filePaths: [], activeFilePath: null }],
    activeGroupId: INITIAL_GROUP_ID,
    transferProgress: null,
    selectedPaths: new Set(),
    downloadQueue: [],
    secondaryConnection: { enabled: false, state: 'idle' },
  }
}

/** Stable fallback for `sessions[tabId]` before `ensureSession`/
 * `toggleSidebar` has ever run for that tab — a single module-level
 * instance so it's referentially stable across renders. */
export const DEFAULT_FTP_SESSION: FtpTabSession = emptySession()

function bytesToText(bytes: number[]): string {
  return new TextDecoder().decode(new Uint8Array(bytes))
}

const BINARY_SNIFF_LENGTH = 8000
function isBinaryContent(bytes: number[]): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF_LENGTH)
  for (let i = 0; i < end; i++) {
    if (bytes[i] === 0) return true
  }
  return false
}

const LARGE_FILE_WARN_BYTES = 2 * 1024 * 1024
/** Matches the backend's `TEXT_READ_HARD_CAP_BYTES` (`ftp/client.rs`) — a
 * known-large size skips straight to the "too large, download instead"
 * state instead of showing the soft confirm dialog and then failing. This
 * is only a fast path: the LIST-reported size can't be trusted (some
 * embedded FTP servers never report one), so the real enforcement is the
 * backend's own streaming cap, matched below via `TEXT_PREVIEW_LIMIT_MARKER`. */
const TEXT_READ_HARD_CAP_BYTES = 20 * 1024 * 1024
const TEXT_PREVIEW_LIMIT_MARKER = 'text-preview-limit-exceeded'
/** Matches the backend's `TRANSFER_CANCELLED_MARKER` (`ftp/client.rs`) —
 * set both by an explicit user cancel and by `disconnect()` cancelling
 * whatever's in flight so it doesn't block. Matched wherever a transfer's
 * error could be this, to show a quiet "cancelled" state instead of a
 * scary error message. */
const TRANSFER_CANCELLED_MARKER = 'transfer-cancelled'
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

function textToBytes(text: string): number[] {
  return Array.from(new TextEncoder().encode(text))
}

function joinPath(base: string, name: string): string {
  if (!base) return name
  return base.endsWith('/') ? `${base}${name}` : `${base}/${name}`
}

interface FtpTreeState {
  sessions: Record<string, FtpTabSession>
  eventsWired: boolean

  wireEventsOnce: () => void
  ensureSession: (tabId: string) => FtpTabSession

  /** Marks this tab's FTP session live and lists the root — a no-op past
   * the first call. Unlike SFTP-over-SSH (a genuinely separate connection
   * from the SSH tab's own), an FTP tab has exactly one control connection
   * total, already dialed by `tabsStore.openTab` before this tab ever
   * existed — dialing a second one here would waste a handshake and, worse,
   * would break the many minimal embedded FTP servers that only accept one
   * client at a time. `config` is stashed only so a later manual
   * `reconnect` can redial without re-prompting for credentials. */
  ensureConnected: (tabId: string, config: FtpConnectionConfig) => void
  toggleSidebar: (tabId: string) => void
  reconnect: (tabId: string) => Promise<void>
  toggleNode: (tabId: string, path: string) => Promise<void>
  refreshNode: (tabId: string, path: string) => Promise<void>

  openFile: (tabId: string, entry: FtpEntry, groupId?: string) => Promise<void>
  closeFile: (tabId: string, groupId: string, path: string) => void
  closeFileEverywhere: (tabId: string, path: string) => void
  setActiveFile: (tabId: string, groupId: string, path: string) => void
  setActiveGroup: (tabId: string, groupId: string) => void
  splitGroupRight: (tabId: string, path: string) => void
  moveFileToGroup: (tabId: string, path: string, fromGroupId: string, toGroupId: string) => void
  closeGroup: (tabId: string, groupId: string) => void
  setFileContent: (tabId: string, path: string, content: string) => void
  saveFile: (tabId: string, path: string) => Promise<void>
  /** Saves every dirty, non-binary open file across both editor groups —
   * the "Save All" toolbar action. Runs concurrently (each write targets a
   * different remote path, so there's nothing to serialize for). */
  saveAllFiles: (tabId: string) => Promise<void>

  mkdir: (tabId: string, parentPath: string, name: string) => Promise<void>
  rmdir: (tabId: string, parentPath: string, entry: FtpEntry) => Promise<void>
  deleteEntry: (tabId: string, parentPath: string, entry: FtpEntry) => Promise<void>
  rename: (tabId: string, parentPath: string, from: string, to: string) => Promise<void>
  uploadBytes: (
    tabId: string,
    parentPath: string,
    fileName: string,
    bytes: number[],
  ) => Promise<void>
  uploadLocalFile: (tabId: string, parentPath: string, localPath: string) => Promise<void>
  downloadFile: (tabId: string, entry: FtpEntry, localPath: string) => Promise<void>

  toggleSelect: (tabId: string, path: string) => void
  selectRange: (tabId: string, paths: string[]) => void
  clearSelection: (tabId: string) => void
  /** Queues a batch download of `entries` into `destFolder` — skips any
   * entry that's currently an active preview download (see the comment
   * inside) or already queued, then kicks off `processQueue`. */
  enqueueDownload: (tabId: string, entries: FtpEntry[], destFolder: string) => void
  /** Starts as many `pending` queue items as there are free connections
   * (1 normally, 2 once the secondary connection is up) — called after
   * enqueueing and after each item completes, to backfill the next one. */
  processQueue: (tabId: string) => void
  /** Opens the optional second control connection, at most once per
   * enable-cycle (see `SecondaryConnectionState`). */
  ensureSecondaryConnection: (tabId: string) => Promise<void>
  toggleSecondaryConnection: (tabId: string) => void
  /** Cancels a queue item — removes it outright if it hasn't started yet
   * (`pending`), or signals the backend to stop it if it's `active`
   * (its status updates to `'cancelled'` once the resulting
   * "ftp://transferDone" arrives, same as any other completion). */
  cancelQueueItem: (tabId: string, itemId: string) => void
  /** Cancels the single ad-hoc "Download to disk" / "Upload" in progress
   * (`session.transferProgress`) — always the primary connection, since
   * that action never uses a `connectionId`. */
  cancelTransfer: (tabId: string) => void

  disconnectSession: (tabId: string) => void
  disposeSession: (tabId: string) => void
}

function patchSession(
  set: (fn: (state: FtpTreeState) => Partial<FtpTreeState>) => void,
  tabId: string,
  patch: Partial<FtpTabSession> | ((session: FtpTabSession) => Partial<FtpTabSession>),
) {
  set((state) => {
    const current = state.sessions[tabId] ?? emptySession()
    const resolved = typeof patch === 'function' ? patch(current) : patch
    return { sessions: { ...state.sessions, [tabId]: { ...current, ...resolved } } }
  })
}

// Rate isn't carried on the progress event itself (the backend only knows
// cumulative bytes transferred) — derived here from consecutive samples,
// keyed by `${tabId}:${remotePath}` so a preview download and an explicit
// "Download to disk" of a different file in the same tab don't clobber each
// other's rate. Module-level and ephemeral by design, same pattern as
// tabsStore.ts's `triggerLastFired`/`silenceState` maps — not real Zustand
// state, since nothing needs to react to a sample beyond the next event.
const transferSpeedSamples = new Map<string, { transferred: number; atMs: number }>()

function sampleTransferSpeed(key: string, transferred: number): number {
  const now = Date.now()
  const prev = transferSpeedSamples.get(key)
  transferSpeedSamples.set(key, { transferred, atMs: now })
  if (!prev || now <= prev.atMs) return 0
  return Math.max(0, ((transferred - prev.transferred) / (now - prev.atMs)) * 1000)
}

export const useFtpTreeStore = create<FtpTreeState>((set, get) => ({
  sessions: {},
  eventsWired: false,

  wireEventsOnce: () => {
    if (get().eventsWired) return
    set({ eventsWired: true })

    // A preview download (image/video/audio/pdf) shares the same
    // "ftp://transferProgress"/"ftp://transferDone" events as an explicit
    // "Download to disk" — matched here by remote path against a still-
    // loading, non-text open file, and routed into that file's own
    // progress/loading state instead of the session-wide toast + sidebar
    // progress bar, which should stay reserved for real user-initiated
    // downloads (a toast firing every time someone opens an image would be
    // noise).
    const matchPreviewFile = (tabId: string, remotePath: string) =>
      get().sessions[tabId]?.openFiles.find(
        (f) => f.path === remotePath && f.previewKind !== 'text' && f.loading,
      )

    // A batch download queue item shares the same event stream too (both
    // the primary and, once enabled, the secondary connection emit through
    // these same two event names — `id` always stays the tab id, only
    // `remote_path` tells items apart, see `secondaryConnectionId`'s doc
    // comment). `enqueueDownload` skips any path that's an active preview
    // download, so this and `matchPreviewFile` can never both match the
    // same event.
    const matchQueueItem = (tabId: string, remotePath: string) =>
      get().sessions[tabId]?.downloadQueue.find(
        (q) => q.remotePath === remotePath && q.status === 'active',
      )

    void onFtpTransferDone((event) => {
      transferSpeedSamples.delete(`${event.id}:${event.remotePath}`)
      if (matchPreviewFile(event.id, event.remotePath)) {
        patchSession(set, event.id, (s) => ({
          openFiles: s.openFiles.map((f) =>
            f.path === event.remotePath
              ? { ...f, loading: false, error: event.success ? null : event.message }
              : f,
          ),
        }))
        return
      }
      // A tab that's since disconnected can still have an in-flight
      // transfer's completion event arrive late — ignore it rather than
      // toasting about a session the user no longer sees as connected, or
      // (via patchSession's `?? emptySession()` fallback) resurrecting a
      // tab that was fully disposed.
      if (!get().sessions[event.id]?.connected) return
      if (matchQueueItem(event.id, event.remotePath)) {
        const cancelled = !event.success && event.message.includes(TRANSFER_CANCELLED_MARKER)
        patchSession(set, event.id, (s) => ({
          downloadQueue: s.downloadQueue.map((q) =>
            q.remotePath === event.remotePath && q.status === 'active'
              ? {
                  ...q,
                  status: cancelled ? 'cancelled' : event.success ? 'done' : 'error',
                  error: cancelled || event.success ? null : event.message,
                }
              : q,
          ),
        }))
        get().processQueue(event.id)
        const queue = get().sessions[event.id]?.downloadQueue ?? []
        const stillRunning = queue.some((q) => q.status === 'pending' || q.status === 'active')
        if (!stillRunning && queue.length > 0) {
          const failed = queue.filter((q) => q.status === 'error').length
          const cancelledCount = queue.filter((q) => q.status === 'cancelled').length
          const addToast = useToastStore.getState().addToast
          if (failed === 0 && cancelledCount === 0) {
            addToast('success', i18n.t('ftp.tree.queueSummarySuccess', { count: queue.length }))
          } else if (failed > 0) {
            addToast(
              'error',
              i18n.t('ftp.tree.queueSummaryPartial', { failed, total: queue.length }),
            )
          }
          // Only cancellations, no real errors: no summary toast — the
          // per-item "Cancelled" label already told the user, and this was
          // their own action, not something to alert them about.
        }
        return
      }
      const addToast = useToastStore.getState().addToast
      if (event.success) {
        addToast('success', event.message)
      } else if (!event.message.includes(TRANSFER_CANCELLED_MARKER)) {
        addToast('error', i18n.t('toast.ftpTransferError', { message: event.message }))
      }
      patchSession(set, event.id, { transferProgress: null })
    })

    void onFtpTransferProgress((event) => {
      const bytesPerSec = sampleTransferSpeed(`${event.id}:${event.remotePath}`, event.transferred)
      if (matchPreviewFile(event.id, event.remotePath)) {
        patchSession(set, event.id, (s) => ({
          openFiles: s.openFiles.map((f) =>
            f.path === event.remotePath
              ? {
                  ...f,
                  previewProgress: {
                    transferred: event.transferred,
                    total: event.total,
                    bytesPerSec,
                  },
                }
              : f,
          ),
        }))
        return
      }
      if (!get().sessions[event.id]?.connected) return
      if (matchQueueItem(event.id, event.remotePath)) {
        patchSession(set, event.id, (s) => ({
          downloadQueue: s.downloadQueue.map((q) =>
            q.remotePath === event.remotePath && q.status === 'active'
              ? { ...q, transferred: event.transferred, total: event.total, bytesPerSec }
              : q,
          ),
        }))
        return
      }
      patchSession(set, event.id, {
        transferProgress: {
          operation: event.operation,
          transferred: event.transferred,
          total: event.total,
          bytesPerSec,
        },
      })
    })
  },

  ensureSession: (tabId) => {
    const existing = get().sessions[tabId]
    if (existing) return existing
    const fresh = emptySession()
    set((state) => ({ sessions: { ...state.sessions, [tabId]: fresh } }))
    return fresh
  },

  ensureConnected: (tabId, config) => {
    get().wireEventsOnce()
    const session = get().ensureSession(tabId)
    if (session.connected || session.connecting) return
    patchSession(set, tabId, { connected: true, config })
    void get().toggleNode(tabId, ROOT_PATH)
  },

  toggleSidebar: (tabId) => {
    const session = get().ensureSession(tabId)
    patchSession(set, tabId, { sidebarVisible: !session.sidebarVisible })
  },

  /** Manual recovery for a session that's gone stale (e.g. the FTP control
   * connection silently dropped after a network blip) — `ftp_connect`
   * overwrites any existing session for this id server-side, so there's no
   * need to explicitly disconnect the dead one first. */
  reconnect: async (tabId) => {
    const session = get().ensureSession(tabId)
    if (!session.config || session.connecting) return
    const { config } = session
    patchSession(set, tabId, { connecting: true, connectError: null })
    try {
      await ftpConnect(tabId, config.host, config.port, config.username, config.password)
      patchSession(set, tabId, {
        connected: true,
        connecting: false,
        nodes: {},
        expanded: new Set(),
      })
      await get().toggleNode(tabId, ROOT_PATH)
    } catch (err) {
      patchSession(set, tabId, { connected: false, connecting: false, connectError: String(err) })
    }
  },

  toggleNode: async (tabId, path) => {
    const session = get().ensureSession(tabId)
    const expanded = new Set(session.expanded)
    if (expanded.has(path)) {
      expanded.delete(path)
      patchSession(set, tabId, { expanded })
      return
    }
    expanded.add(path)
    patchSession(set, tabId, { expanded })

    const node = session.nodes[path]
    if (node?.entries !== undefined && node?.entries !== null) return
    await get().refreshNode(tabId, path)
  },

  refreshNode: async (tabId, path) => {
    patchSession(set, tabId, (s) => ({
      nodes: {
        ...s.nodes,
        [path]: { entries: s.nodes[path]?.entries ?? null, loading: true, error: null },
      },
    }))
    try {
      const entries = await ftpList(tabId, path)
      patchSession(set, tabId, (s) => ({
        nodes: { ...s.nodes, [path]: { entries, loading: false, error: null } },
      }))
    } catch (err) {
      // A failure listing the *root* specifically (not some subfolder,
      // which could just be a permissions error) is the strongest signal
      // available that the whole FTP session died rather than one
      // operation — surface it as a disconnect so the sidebar shows a
      // Reconnect affordance instead of a dead, silently-stale tree. If
      // there's unsaved editor content sitting on top of that dead
      // connection, a toast is the only warning the user gets that a
      // Save right now won't actually persist anywhere.
      if (path === ROOT_PATH) {
        const hasUnsavedEdits = get().sessions[tabId]?.openFiles.some(
          (f) => f.content !== f.originalContent,
        )
        if (hasUnsavedEdits) {
          useToastStore.getState().addToast('error', i18n.t('ftp.tree.connectionLostWhileEditing'))
        }
      }
      patchSession(set, tabId, (s) => ({
        nodes: {
          ...s.nodes,
          [path]: { entries: s.nodes[path]?.entries ?? null, loading: false, error: String(err) },
        },
        ...(path === ROOT_PATH ? { connected: false, connectError: String(err) } : {}),
      }))
    }
  },

  openFile: async (tabId, entry, groupId) => {
    const session = get().ensureSession(tabId)
    const targetGroupId = groupId ?? session.activeGroupId
    const already = session.openFiles.find((f) => f.path === entry.path)
    if (already) {
      patchSession(set, tabId, (s) => ({
        groups: s.groups.map((g) =>
          g.id === targetGroupId
            ? {
                ...g,
                filePaths: g.filePaths.includes(entry.path)
                  ? g.filePaths
                  : [...g.filePaths, entry.path],
                activeFilePath: entry.path,
              }
            : g,
        ),
        activeGroupId: targetGroupId,
      }))
      return
    }
    const previewKind = previewKindForPath(entry.path)
    const addToOpenFiles = (file: OpenFtpFile) => {
      patchSession(set, tabId, (s) => ({
        openFiles: [...s.openFiles, file],
        groups: s.groups.map((g) =>
          g.id === targetGroupId
            ? { ...g, filePaths: [...g.filePaths, entry.path], activeFilePath: entry.path }
            : g,
        ),
        activeGroupId: targetGroupId,
      }))
    }
    const basePlaceholder = {
      path: entry.path,
      name: entry.name,
      content: '',
      originalContent: '',
      saving: false,
      previewKind,
      previewLocalPath: null,
      previewProgress: null,
    }

    // Known-always-binary formats (archives, executables, ...) never even
    // attempt a download — same "binary file" notice as today's sniffed
    // fallback, but without the wasted round trip.
    if (previewKind === 'binary-unknown') {
      addToOpenFiles({ ...basePlaceholder, loading: false, error: null, isBinary: true })
      return
    }

    // Image/video/audio/pdf: skip straight to a streaming download into a
    // local temp file (reusing the same chunked/progress-reporting
    // ftpDownload the "Download to disk" action already uses) instead of
    // ftpReadFile's whole-file-into-memory-then-JSON-over-IPC path, which
    // is what made opening a large video hang.
    if (previewKind !== 'text') {
      addToOpenFiles({ ...basePlaceholder, loading: true, error: null, isBinary: true })
      try {
        const localPath = await ftpPreviewPath(tabId, entry.path)
        patchSession(set, tabId, (s) => ({
          openFiles: s.openFiles.map((f) =>
            f.path === entry.path ? { ...f, previewLocalPath: localPath } : f,
          ),
        }))
        // Fire-and-forget: ftpDownload's own promise resolves once the
        // transfer is merely *started* (it runs on a background thread) —
        // actual completion/progress arrives via the events wired in
        // wireEventsOnce, matched back to this file by remote path.
        await ftpDownload(tabId, entry.path, localPath)
      } catch (err) {
        patchSession(set, tabId, (s) => ({
          openFiles: s.openFiles.map((f) =>
            f.path === entry.path ? { ...f, loading: false, error: String(err) } : f,
          ),
        }))
      }
      return
    }

    // Text kind: a real text file, or (the safety-net case) an
    // unrecognized/no extension — still guarded by the existing sniff-for-
    // binary fallback below in case it turns out not to be text after all.
    if (entry.size > TEXT_READ_HARD_CAP_BYTES) {
      addToOpenFiles({
        ...basePlaceholder,
        loading: false,
        error: i18n.t('ftp.tree.textTooLarge', { size: formatBytes(entry.size) }),
        isBinary: false,
      })
      return
    }
    if (
      entry.size > LARGE_FILE_WARN_BYTES &&
      !window.confirm(
        i18n.t('ftp.tree.largeFileConfirm', { size: formatBytes(entry.size), name: entry.name }),
      )
    ) {
      return
    }
    addToOpenFiles({ ...basePlaceholder, loading: true, error: null, isBinary: false })
    try {
      const bytes = await ftpReadFile(tabId, entry.path)
      if (isBinaryContent(bytes)) {
        patchSession(set, tabId, (s) => ({
          openFiles: s.openFiles.map((f) =>
            f.path === entry.path ? { ...f, loading: false, isBinary: true } : f,
          ),
        }))
        return
      }
      const text = bytesToText(bytes)
      patchSession(set, tabId, (s) => ({
        openFiles: s.openFiles.map((f) =>
          f.path === entry.path
            ? { ...f, content: text, originalContent: text, loading: false }
            : f,
        ),
      }))
    } catch (err) {
      const message = String(err).includes(TEXT_PREVIEW_LIMIT_MARKER)
        ? i18n.t('ftp.tree.textTooLarge', { size: formatBytes(entry.size) })
        : String(err).includes(TRANSFER_CANCELLED_MARKER)
          ? i18n.t('ftp.tree.transferCancelled')
          : String(err)
      patchSession(set, tabId, (s) => ({
        openFiles: s.openFiles.map((f) =>
          f.path === entry.path ? { ...f, loading: false, error: message } : f,
        ),
      }))
    }
  },

  closeFile: (tabId, groupId, path) => {
    let releasedPath: string | null = null
    patchSession(set, tabId, (s) => {
      const groups = s.groups.map((g) => {
        if (g.id !== groupId) return g
        const filePaths = g.filePaths.filter((p) => p !== path)
        const activeFilePath =
          g.activeFilePath === path ? (filePaths[filePaths.length - 1] ?? null) : g.activeFilePath
        return { ...g, filePaths, activeFilePath }
      })
      const stillReferenced = new Set(groups.flatMap((g) => g.filePaths))
      const openFiles = s.openFiles.filter((f) => {
        if (stillReferenced.has(f.path)) return true
        if (f.path === path) releasedPath = f.previewLocalPath
        return false
      })
      return { groups, openFiles }
    })
    if (releasedPath) void ftpPreviewRelease(releasedPath)
  },

  closeFileEverywhere: (tabId, path) => {
    let releasedPath: string | null = null
    patchSession(set, tabId, (s) => {
      const groups = s.groups.map((g) => {
        if (!g.filePaths.includes(path)) return g
        const filePaths = g.filePaths.filter((p) => p !== path)
        const activeFilePath =
          g.activeFilePath === path ? (filePaths[filePaths.length - 1] ?? null) : g.activeFilePath
        return { ...g, filePaths, activeFilePath }
      })
      const openFiles = s.openFiles.filter((f) => {
        if (f.path !== path) return true
        releasedPath = f.previewLocalPath
        return false
      })
      return { groups, openFiles }
    })
    if (releasedPath) void ftpPreviewRelease(releasedPath)
  },

  setActiveFile: (tabId, groupId, path) => {
    patchSession(set, tabId, (s) => ({
      groups: s.groups.map((g) => (g.id === groupId ? { ...g, activeFilePath: path } : g)),
      activeGroupId: groupId,
    }))
  },

  setActiveGroup: (tabId, groupId) => {
    patchSession(set, tabId, { activeGroupId: groupId })
  },

  splitGroupRight: (tabId, path) => {
    patchSession(set, tabId, (s) => {
      const [first, second] = s.groups
      const firstFilePaths = first.filePaths.filter((p) => p !== path)
      const firstActiveFilePath =
        first.activeFilePath === path
          ? (firstFilePaths[firstFilePaths.length - 1] ?? null)
          : first.activeFilePath
      const updatedFirst: FtpEditorGroup = {
        ...first,
        filePaths: firstFilePaths,
        activeFilePath: firstActiveFilePath,
      }
      if (second) {
        const groups = [
          updatedFirst,
          {
            ...second,
            filePaths: second.filePaths.includes(path)
              ? second.filePaths
              : [...second.filePaths, path],
            activeFilePath: path,
          },
        ]
        return { groups, activeGroupId: second.id }
      }
      const newGroup: FtpEditorGroup = {
        id: `group-${Date.now()}`,
        filePaths: [path],
        activeFilePath: path,
      }
      return { groups: [updatedFirst, newGroup], activeGroupId: newGroup.id }
    })
  },

  moveFileToGroup: (tabId, path, fromGroupId, toGroupId) => {
    if (fromGroupId === toGroupId) return
    patchSession(set, tabId, (s) => {
      const groups = s.groups.map((g) => {
        if (g.id === fromGroupId) {
          const filePaths = g.filePaths.filter((p) => p !== path)
          const activeFilePath =
            g.activeFilePath === path ? (filePaths[filePaths.length - 1] ?? null) : g.activeFilePath
          return { ...g, filePaths, activeFilePath }
        }
        if (g.id === toGroupId) {
          const filePaths = g.filePaths.includes(path) ? g.filePaths : [...g.filePaths, path]
          return { ...g, filePaths, activeFilePath: path }
        }
        return g
      })
      return { groups, activeGroupId: toGroupId }
    })
  },

  closeGroup: (tabId, groupId) => {
    const releasedPaths: string[] = []
    patchSession(set, tabId, (s) => {
      if (s.groups.length <= 1) return {}
      const remaining = s.groups.filter((g) => g.id !== groupId)
      const stillReferenced = new Set(remaining.flatMap((g) => g.filePaths))
      const openFiles = s.openFiles.filter((f) => {
        if (stillReferenced.has(f.path)) return true
        if (f.previewLocalPath) releasedPaths.push(f.previewLocalPath)
        return false
      })
      const activeGroupId = s.activeGroupId === groupId ? remaining[0].id : s.activeGroupId
      return { groups: remaining, activeGroupId, openFiles }
    })
    releasedPaths.forEach((p) => void ftpPreviewRelease(p))
  },

  setFileContent: (tabId, path, content) => {
    patchSession(set, tabId, (s) => ({
      openFiles: s.openFiles.map((f) => (f.path === path ? { ...f, content } : f)),
    }))
  },

  saveFile: async (tabId, path) => {
    const session = get().ensureSession(tabId)
    const file = session.openFiles.find((f) => f.path === path)
    if (!file || file.isBinary || file.content === file.originalContent) return
    patchSession(set, tabId, (s) => ({
      openFiles: s.openFiles.map((f) =>
        f.path === path ? { ...f, saving: true, error: null } : f,
      ),
    }))
    try {
      await ftpWriteFile(tabId, path, textToBytes(file.content))
      patchSession(set, tabId, (s) => ({
        openFiles: s.openFiles.map((f) =>
          f.path === path ? { ...f, saving: false, originalContent: f.content } : f,
        ),
      }))
    } catch (err) {
      patchSession(set, tabId, (s) => ({
        openFiles: s.openFiles.map((f) =>
          f.path === path ? { ...f, saving: false, error: String(err) } : f,
        ),
      }))
    }
  },

  saveAllFiles: async (tabId) => {
    const session = get().ensureSession(tabId)
    const dirty = session.openFiles.filter((f) => !f.isBinary && f.content !== f.originalContent)
    await Promise.all(dirty.map((f) => get().saveFile(tabId, f.path)))
  },

  mkdir: async (tabId, parentPath, name) => {
    await ftpMkdir(tabId, joinPath(parentPath, name)).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  rmdir: async (tabId, parentPath, entry) => {
    await ftpRmdir(tabId, entry.path).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  deleteEntry: async (tabId, parentPath, entry) => {
    const remove = entry.isDir ? ftpRmdir : ftpDelete
    await remove(tabId, entry.path).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    get().closeFileEverywhere(tabId, entry.path)
    await get().refreshNode(tabId, parentPath)
  },

  rename: async (tabId, parentPath, from, to) => {
    await ftpRename(tabId, from, to).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
    // A plain same-folder rename has toParent === parentPath, so this is a
    // harmless repeat refresh there — but for a move (drag onto a
    // different folder), the destination's own listing needs refreshing
    // too, or the moved file won't show up in it until manually refreshed.
    const toName = to.split('/').pop() ?? to
    const toParent = to.slice(0, to.length - toName.length - 1)
    if (toParent !== parentPath) {
      await get().refreshNode(tabId, toParent)
    }
  },

  uploadBytes: async (tabId, parentPath, fileName, bytes) => {
    const remotePath = joinPath(parentPath, fileName)
    await ftpWriteFile(tabId, remotePath, bytes).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  uploadLocalFile: async (tabId, parentPath, localPath) => {
    const fileName = localPath.split(/[\\/]/).pop() ?? localPath
    const remotePath = joinPath(parentPath, fileName)
    await ftpUpload(tabId, localPath, remotePath).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  downloadFile: async (tabId, entry, localPath) => {
    await ftpDownload(tabId, entry.path, localPath).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
  },

  toggleSelect: (tabId, path) => {
    patchSession(set, tabId, (s) => {
      const selectedPaths = new Set(s.selectedPaths)
      if (selectedPaths.has(path)) selectedPaths.delete(path)
      else selectedPaths.add(path)
      return { selectedPaths }
    })
  },

  selectRange: (tabId, paths) => {
    patchSession(set, tabId, { selectedPaths: new Set(paths) })
  },

  clearSelection: (tabId) => {
    patchSession(set, tabId, { selectedPaths: new Set() })
  },

  enqueueDownload: (tabId, entries, destFolder) => {
    const session = get().ensureSession(tabId)
    // A file that's simultaneously an active preview download would only
    // ever be matched by `matchPreviewFile` in wireEventsOnce (checked
    // first), leaving a queued copy of it stuck `active` forever — so it's
    // simply excluded from the batch rather than raced.
    const activePreviewPaths = new Set(
      session.openFiles.filter((f) => f.loading).map((f) => f.path),
    )
    const queuedPaths = new Set(
      session.downloadQueue
        .filter((q) => q.status === 'pending' || q.status === 'active')
        .map((q) => q.remotePath),
    )
    const eligible = entries.filter(
      (e) => !activePreviewPaths.has(e.path) && !queuedPaths.has(e.path),
    )
    if (eligible.length === 0) return
    const destinations = resolveQueueDestinations(eligible, destFolder)
    const newItems: DownloadQueueItem[] = destinations.map((d) => ({
      id: crypto.randomUUID(),
      remotePath: d.remotePath,
      name: d.name,
      localPath: d.localPath,
      status: 'pending',
      transferred: 0,
      total: 0,
      bytesPerSec: 0,
      error: null,
      connection: null,
    }))
    patchSession(set, tabId, (s) => ({ downloadQueue: [...s.downloadQueue, ...newItems] }))
    get().clearSelection(tabId)
    get().processQueue(tabId)
  },

  processQueue: (tabId) => {
    const session = get().sessions[tabId]
    if (!session) return
    const pendingCount = session.downloadQueue.filter((q) => q.status === 'pending').length
    if (pendingCount === 0) return
    if (
      session.secondaryConnection.enabled &&
      session.secondaryConnection.state === 'idle' &&
      pendingCount > 1
    ) {
      // Settling (success or failure) re-invokes processQueue itself.
      void get().ensureSecondaryConnection(tabId)
      return
    }
    const maxSlots: 1 | 2 = session.secondaryConnection.state === 'connected' ? 2 : 1
    const assignments = assignQueueSlot(
      session.downloadQueue.map((q) => ({ id: q.id, status: q.status, connection: q.connection })),
      maxSlots,
    )
    if (assignments.length === 0) return
    patchSession(set, tabId, (s) => ({
      downloadQueue: s.downloadQueue.map((q) => {
        const assignment = assignments.find((a) => a.id === q.id)
        return assignment ? { ...q, status: 'active', connection: assignment.connection } : q
      }),
    }))
    for (const assignment of assignments) {
      const item = session.downloadQueue.find((q) => q.id === assignment.id)
      if (!item) continue
      void ftpDownload(
        tabId,
        item.remotePath,
        item.localPath,
        assignment.connection === 'secondary' ? secondaryConnectionId(tabId) : undefined,
      ).catch((err) => {
        patchSession(set, tabId, (s) => ({
          downloadQueue: s.downloadQueue.map((q) =>
            q.id === assignment.id ? { ...q, status: 'error', error: String(err) } : q,
          ),
        }))
      })
    }
  },

  ensureSecondaryConnection: async (tabId) => {
    const session = get().sessions[tabId]
    if (!session || session.secondaryConnection.state !== 'idle' || !session.config) return
    const { config } = session
    patchSession(set, tabId, (s) => ({
      secondaryConnection: { ...s.secondaryConnection, state: 'connecting' },
    }))
    try {
      await ftpConnect(
        secondaryConnectionId(tabId),
        config.host,
        config.port,
        config.username,
        config.password,
      )
      patchSession(set, tabId, (s) => ({
        secondaryConnection: { ...s.secondaryConnection, state: 'connected' },
      }))
      get().processQueue(tabId)
    } catch (err) {
      patchSession(set, tabId, { secondaryConnection: { enabled: false, state: 'failed' } })
      useToastStore
        .getState()
        .addToast('error', i18n.t('ftp.tree.secondaryConnectionFailed', { message: String(err) }))
      // Still process the queue sequentially on the primary connection —
      // the second connection being unavailable shouldn't stall the batch.
      get().processQueue(tabId)
    }
  },

  toggleSecondaryConnection: (tabId) => {
    const session = get().ensureSession(tabId)
    const enabling = !session.secondaryConnection.enabled
    if (!enabling && session.secondaryConnection.state === 'connected') {
      void ftpDisconnect(secondaryConnectionId(tabId)).catch(() => {})
    }
    patchSession(set, tabId, { secondaryConnection: { enabled: enabling, state: 'idle' } })
    if (enabling) get().processQueue(tabId)
  },

  cancelQueueItem: (tabId, itemId) => {
    const session = get().sessions[tabId]
    const item = session?.downloadQueue.find((q) => q.id === itemId)
    if (!item) return
    if (item.status === 'pending') {
      // Never started — nothing running on the backend to cancel, just
      // drop it from the queue.
      patchSession(set, tabId, (s) => ({
        downloadQueue: s.downloadQueue.filter((q) => q.id !== itemId),
      }))
      return
    }
    if (item.status === 'active') {
      void ftpCancelTransfer(
        item.connection === 'secondary' ? secondaryConnectionId(tabId) : tabId,
      ).catch(() => {})
    }
  },

  cancelTransfer: (tabId) => {
    void ftpCancelTransfer(tabId).catch(() => {})
  },

  // Unlike SFTP-over-SSH's `disconnectSession`, this doesn't call
  // `ftpDisconnect` itself — an FTP tab has exactly one connection, and
  // `tabsStore.disconnectTab` already closes it (the same way it closes a
  // serial/TCP/etc. tab's own stream). This only resets local tree/editor
  // state so the sidebar shows a Reconnect affordance instead of a
  // dead, silently-stale tree.
  disconnectSession: (tabId) => {
    const session = get().sessions[tabId]
    if (
      session?.secondaryConnection.state === 'connected' ||
      session?.secondaryConnection.state === 'connecting'
    ) {
      void ftpDisconnect(secondaryConnectionId(tabId)).catch(() => {})
    }
    patchSession(set, tabId, {
      connected: false,
      connecting: false,
      nodes: {},
      expanded: new Set(),
      selectedPaths: new Set(),
      downloadQueue: [],
      secondaryConnection: { enabled: false, state: 'idle' },
    })
  },

  disposeSession: (tabId) => {
    // Unlike closeFile/closeFileEverywhere/closeGroup (which release one
    // preview temp file at a time as the user closes it), the tab itself
    // closing here means every remaining open preview's temp file needs
    // cleaning up too — one bulk per-tab delete instead of walking
    // `openFiles` individually.
    void ftpPreviewReleaseTab(tabId)
    const session = get().sessions[tabId]
    if (
      session?.secondaryConnection.state === 'connected' ||
      session?.secondaryConnection.state === 'connecting'
    ) {
      void ftpDisconnect(secondaryConnectionId(tabId)).catch(() => {})
    }
    set((state) => {
      const sessions = { ...state.sessions }
      delete sessions[tabId]
      return { sessions }
    })
  },
}))
