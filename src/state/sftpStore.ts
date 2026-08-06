import { create } from 'zustand'
import {
  onSftpTransferDone,
  onSftpTransferProgress,
  sftpConnect,
  sftpDelete,
  sftpDisconnect,
  sftpDownload,
  sftpList,
  sftpMkdir,
  sftpReadFile,
  sftpRename,
  sftpRmdir,
  sftpUpload,
  sftpWriteFile,
  type SftpEntry,
} from '../api/sftp'
import { resolveQueueDestinations } from '../lib/ftpDownloadQueue'
import i18n from '../i18n'
import { useToastStore } from './toastStore'

export interface SftpConnectionConfig {
  host: string
  port: number
  username: string
  password: string
  privateKeyPath?: string
  passphrase?: string
}

interface SftpTreeNodeState {
  entries: SftpEntry[] | null
  loading: boolean
  error: string | null
}

export interface OpenSftpFile {
  path: string
  name: string
  content: string
  originalContent: string
  loading: boolean
  saving: boolean
  error: string | null
  /** True if the file's bytes look binary (see `isBinaryContent`) — the
   * editor shows a "can't edit" message instead of the code editor for
   * these, since decoding binary data as UTF-8 text and saving it back
   * would corrupt it (lossy round-trip through the replacement character
   * for any invalid byte sequences). */
  isBinary: boolean
}

/** One editor column (VSCode-style "editor group"). `filePaths` are
 * references into the session's shared `openFiles` — a file split into two
 * groups is the same underlying buffer in both, so editing it in either
 * group updates the other immediately (no separate copy to keep in sync). */
export interface SftpEditorGroup {
  id: string
  filePaths: string[]
  activeFilePath: string | null
}

export interface SftpTransferProgress {
  operation: 'upload' | 'download'
  transferred: number
  total: number
  bytesPerSec: number
}

/** One entry in a tab's batch-download queue (multi-select → "Download N
 * selected…"). Unlike `SftpTransferProgress` (the single right-click
 * "Download…" bar), there can be several of these at once — the backend
 * (`SftpManager`) multiplexes concurrent SFTP requests over one SSH
 * connection, so up to `MAX_CONCURRENT_DOWNLOADS` run in parallel with no
 * second connection (that's FTP's problem; SFTP doesn't share it). */
export interface SftpQueueItem {
  id: string
  remotePath: string
  name: string
  localPath: string
  status: 'pending' | 'active' | 'done' | 'error' | 'cancelled'
  transferred: number
  total: number
  bytesPerSec: number
  error: string | null
}

/** The backend has no per-transfer cancel for SFTP (FTP's ABOR-based
 * `ftp_cancel_transfer` doesn't exist here), so a batch runs at most this
 * many downloads concurrently and the rest wait their turn. */
const MAX_CONCURRENT_DOWNLOADS = 3

interface SftpTabSession {
  connected: boolean
  connecting: boolean
  connectError: string | null
  /** Stashed on a successful connect so `reconnect` can redial without the
   * caller having to supply host/port/username/password again — the SSH
   * tab's own connectionConfig doesn't change while the tab is open, so
   * this is safe to reuse for as long as the session lives. */
  config: SftpConnectionConfig | null
  sidebarVisible: boolean
  nodes: Record<string, SftpTreeNodeState>
  expanded: Set<string>
  openFiles: OpenSftpFile[]
  groups: SftpEditorGroup[]
  activeGroupId: string
  /** Only one transfer's progress is tracked per tab at a time — same
   * simplification the pre-existing transferDone event already made
   * (both are keyed by the tab's own SFTP session id, not a per-transfer
   * id), so two concurrent transfers on the same tab would show whichever
   * one's progress event landed last. Good enough for this app's actual
   * usage (one deliberate upload/download at a time from the tree). */
  transferProgress: SftpTransferProgress | null
  /** Multi-selected file paths in the tree (files only — folders are never
   * selectable, see `SftpTreeSidebar.tsx`) for the batch-download action. */
  selectedPaths: Set<string>
  downloadQueue: SftpQueueItem[]
}

const ROOT_PATH = ''
const INITIAL_GROUP_ID = 'group-1'

function emptySession(): SftpTabSession {
  return {
    connected: false,
    connecting: false,
    connectError: null,
    config: null,
    sidebarVisible: false,
    nodes: {},
    expanded: new Set(),
    openFiles: [],
    groups: [{ id: INITIAL_GROUP_ID, filePaths: [], activeFilePath: null }],
    activeGroupId: INITIAL_GROUP_ID,
    transferProgress: null,
    selectedPaths: new Set(),
    downloadQueue: [],
  }
}

/** Stable fallback for `sessions[tabId]` before `ensureSession`/
 * `toggleSidebar` has ever run for that tab — a single module-level
 * instance so it's referentially stable across renders (not a new object
 * per selector call). */
export const DEFAULT_SFTP_SESSION: SftpTabSession = emptySession()

function bytesToText(bytes: number[]): string {
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** Same heuristic git/most editors use: a NUL byte anywhere in the first
 * chunk of the file is a strong, cheap signal it's not text — real text
 * files (in any encoding editors commonly round-trip through) never
 * legitimately contain one. Checked before decoding so a genuinely binary
 * file (image, executable, ...) never gets silently mangled by a lossy
 * UTF-8 decode-then-re-encode round trip if someone hits Save. */
const BINARY_SNIFF_LENGTH = 8000
function isBinaryContent(bytes: number[]): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF_LENGTH)
  for (let i = 0; i < end; i++) {
    if (bytes[i] === 0) return true
  }
  return false
}

// Above this, decoding the whole file into a JS string and handing it to
// react-simple-code-editor (an uncontrolled-textarea-based editor with no
// virtualization) risks a real UI freeze — worth a confirm rather than
// silently trying and possibly hanging.
const LARGE_FILE_WARN_BYTES = 2 * 1024 * 1024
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

interface SftpState {
  sessions: Record<string, SftpTabSession>
  eventsWired: boolean

  wireEventsOnce: () => void
  ensureSession: (tabId: string) => SftpTabSession

  toggleSidebar: (tabId: string, config: SftpConnectionConfig) => Promise<void>
  reconnect: (tabId: string) => Promise<void>
  toggleNode: (tabId: string, path: string) => Promise<void>
  refreshNode: (tabId: string, path: string) => Promise<void>

  openFile: (tabId: string, entry: SftpEntry, groupId?: string) => Promise<void>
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
  rmdir: (tabId: string, parentPath: string, entry: SftpEntry) => Promise<void>
  deleteEntry: (tabId: string, parentPath: string, entry: SftpEntry) => Promise<void>
  rename: (tabId: string, parentPath: string, from: string, to: string) => Promise<void>
  uploadBytes: (
    tabId: string,
    parentPath: string,
    fileName: string,
    bytes: number[],
  ) => Promise<void>
  uploadLocalFile: (tabId: string, parentPath: string, localPath: string) => Promise<void>
  downloadFile: (tabId: string, entry: SftpEntry, localPath: string) => Promise<void>

  toggleSelect: (tabId: string, path: string) => void
  selectRange: (tabId: string, paths: string[]) => void
  clearSelection: (tabId: string) => void
  /** Queues a batch download of `entries` into `destFolder`, then starts as
   * many as `MAX_CONCURRENT_DOWNLOADS` at once. Skips paths already
   * `pending`/`active` in the queue. */
  enqueueDownload: (tabId: string, entries: SftpEntry[], destFolder: string) => void
  /** Starts the next `pending` items, up to the concurrency cap — called
   * after enqueueing and after each item completes, to backfill. */
  processQueue: (tabId: string) => void
  /** Removes a not-yet-started (`pending`) queue item. Active items can't be
   * cancelled — the SFTP backend has no per-transfer abort. */
  cancelQueueItem: (tabId: string, itemId: string) => void

  disconnectSession: (tabId: string) => Promise<void>
  disposeSession: (tabId: string) => void
}

function patchSession(
  set: (fn: (state: SftpState) => Partial<SftpState>) => void,
  tabId: string,
  patch: Partial<SftpTabSession> | ((session: SftpTabSession) => Partial<SftpTabSession>),
) {
  set((state) => {
    const current = state.sessions[tabId] ?? emptySession()
    const resolved = typeof patch === 'function' ? patch(current) : patch
    return { sessions: { ...state.sessions, [tabId]: { ...current, ...resolved } } }
  })
}

// Matches the `TRANSFER_CANCELLED_MARKER` in `ftp/client.rs` — the SFTP
// backend has no cancel path of its own, but a cancelled *FTP* transfer and
// this queue share the same event shape, so the marker's meaning is
// preserved here for future-proofing if SFTP gains an abort.
const TRANSFER_CANCELLED_MARKER = 'transfer-cancelled'

// Rate isn't carried on the progress event itself (the backend only knows
// cumulative bytes transferred) — derived here from consecutive samples,
// keyed by `${tabId}:${remotePath}` so two concurrent queue items (or a
// queue item and a right-click single download) in the same tab don't
// clobber each other's rate. Module-level and ephemeral by design, same
// pattern as ftpTreeStore.ts.
const transferSpeedSamples = new Map<string, { transferred: number; atMs: number }>()

function sampleTransferSpeed(key: string, transferred: number): number {
  const now = Date.now()
  const prev = transferSpeedSamples.get(key)
  transferSpeedSamples.set(key, { transferred, atMs: now })
  if (!prev || now <= prev.atMs) return 0
  return Math.max(0, ((transferred - prev.transferred) / (now - prev.atMs)) * 1000)
}

export const useSftpStore = create<SftpState>((set, get) => ({
  sessions: {},
  eventsWired: false,

  wireEventsOnce: () => {
    if (get().eventsWired) return
    set({ eventsWired: true })

    // A batch download-queue item shares the same "sftp://transferDone"/
    // "sftp://transferProgress" event stream as the single right-click
    // "Download…" — matched by remote path against an `active` queue item so
    // each concurrent transfer's progress lands on its own queue entry
    // instead of clobbering the single per-tab `transferProgress` bar.
    const matchQueueItem = (tabId: string, remotePath: string) =>
      get().sessions[tabId]?.downloadQueue.find(
        (q) => q.remotePath === remotePath && q.status === 'active',
      )

    void onSftpTransferDone((event) => {
      transferSpeedSamples.delete(`${event.id}:${event.remotePath}`)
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
          // per-item "Cancelled" label already told the user.
        }
        return
      }
      const addToast = useToastStore.getState().addToast
      if (event.success) {
        addToast('success', event.message)
      } else if (!event.message.includes(TRANSFER_CANCELLED_MARKER)) {
        addToast('error', i18n.t('toast.sftpTransferError', { message: event.message }))
      }
      patchSession(set, event.id, { transferProgress: null })
    })

    void onSftpTransferProgress((event) => {
      const bytesPerSec = sampleTransferSpeed(`${event.id}:${event.remotePath}`, event.transferred)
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

  toggleSidebar: async (tabId, config) => {
    get().wireEventsOnce()
    const session = get().ensureSession(tabId)
    const nextVisible = !session.sidebarVisible
    patchSession(set, tabId, { sidebarVisible: nextVisible })
    if (!nextVisible || session.connected || session.connecting) return

    patchSession(set, tabId, { connecting: true, connectError: null, config })
    try {
      await sftpConnect(
        tabId,
        config.host,
        config.port,
        config.username,
        config.password,
        config.privateKeyPath,
        config.passphrase,
      )
      patchSession(set, tabId, { connected: true, connecting: false })
      await get().toggleNode(tabId, ROOT_PATH)
    } catch (err) {
      patchSession(set, tabId, { connecting: false, connectError: String(err) })
    }
  },

  /** Manual recovery for a session that's gone stale (e.g. the SSH
   * connection silently dropped after a network blip) — `sftp_connect`
   * overwrites any existing session for this id server-side, so there's no
   * need to explicitly disconnect the dead one first. */
  reconnect: async (tabId) => {
    const session = get().ensureSession(tabId)
    if (!session.config || session.connecting) return
    const { config } = session
    patchSession(set, tabId, { connecting: true, connectError: null })
    try {
      await sftpConnect(
        tabId,
        config.host,
        config.port,
        config.username,
        config.password,
        config.privateKeyPath,
        config.passphrase,
      )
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
      const entries = await sftpList(tabId, path)
      patchSession(set, tabId, (s) => ({
        nodes: { ...s.nodes, [path]: { entries, loading: false, error: null } },
      }))
    } catch (err) {
      // A failure listing the *root* specifically (not some subfolder,
      // which could just be a permissions error) is the strongest signal
      // available that the whole SFTP session died rather than one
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
          useToastStore.getState().addToast('error', i18n.t('ssh.sftp.connectionLostWhileEditing'))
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
    if (
      entry.size > LARGE_FILE_WARN_BYTES &&
      !window.confirm(
        i18n.t('ssh.sftp.largeFileConfirm', { size: formatBytes(entry.size), name: entry.name }),
      )
    ) {
      return
    }
    const placeholder: OpenSftpFile = {
      path: entry.path,
      name: entry.name,
      content: '',
      originalContent: '',
      loading: true,
      saving: false,
      error: null,
      isBinary: false,
    }
    patchSession(set, tabId, (s) => ({
      openFiles: [...s.openFiles, placeholder],
      groups: s.groups.map((g) =>
        g.id === targetGroupId
          ? { ...g, filePaths: [...g.filePaths, entry.path], activeFilePath: entry.path }
          : g,
      ),
      activeGroupId: targetGroupId,
    }))
    try {
      const bytes = await sftpReadFile(tabId, entry.path)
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
      patchSession(set, tabId, (s) => ({
        openFiles: s.openFiles.map((f) =>
          f.path === entry.path ? { ...f, loading: false, error: String(err) } : f,
        ),
      }))
    }
  },

  closeFile: (tabId, groupId, path) => {
    patchSession(set, tabId, (s) => {
      const groups = s.groups.map((g) => {
        if (g.id !== groupId) return g
        const filePaths = g.filePaths.filter((p) => p !== path)
        const activeFilePath =
          g.activeFilePath === path ? (filePaths[filePaths.length - 1] ?? null) : g.activeFilePath
        return { ...g, filePaths, activeFilePath }
      })
      const stillReferenced = new Set(groups.flatMap((g) => g.filePaths))
      const openFiles = s.openFiles.filter((f) => stillReferenced.has(f.path))
      return { groups, openFiles }
    })
  },

  closeFileEverywhere: (tabId, path) => {
    patchSession(set, tabId, (s) => {
      const groups = s.groups.map((g) => {
        if (!g.filePaths.includes(path)) return g
        const filePaths = g.filePaths.filter((p) => p !== path)
        const activeFilePath =
          g.activeFilePath === path ? (filePaths[filePaths.length - 1] ?? null) : g.activeFilePath
        return { ...g, filePaths, activeFilePath }
      })
      const openFiles = s.openFiles.filter((f) => f.path !== path)
      return { groups, openFiles }
    })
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

  /** VSCode-style "Split Right": opens `path` in a second editor group to
   * the right, capped at two groups for v1 (not arbitrary N-way nesting).
   * Both groups reference the same path, so they share the same buffer. */
  splitGroupRight: (tabId, path) => {
    patchSession(set, tabId, (s) => {
      const [first, second] = s.groups
      // Splitting *moves* the file into the new/second group — it must not
      // stay referenced in `first` too, or the same file ends up shown as
      // a tab in both groups at once.
      const firstFilePaths = first.filePaths.filter((p) => p !== path)
      const firstActiveFilePath =
        first.activeFilePath === path
          ? (firstFilePaths[firstFilePaths.length - 1] ?? null)
          : first.activeFilePath
      const updatedFirst: SftpEditorGroup = {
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
      const newGroup: SftpEditorGroup = {
        id: `group-${Date.now()}`,
        filePaths: [path],
        activeFilePath: path,
      }
      return { groups: [updatedFirst, newGroup], activeGroupId: newGroup.id }
    })
  },

  /** Drag-a-tab-onto-the-other-group move (VSCode-style) — distinct from
   * `splitGroupRight`, which creates the second group in the first place.
   * A no-op if the file is already in the target group or the two ids are
   * the same, so a drag that ends where it started doesn't touch state. */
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
    patchSession(set, tabId, (s) => {
      if (s.groups.length <= 1) return {}
      const remaining = s.groups.filter((g) => g.id !== groupId)
      const stillReferenced = new Set(remaining.flatMap((g) => g.filePaths))
      const openFiles = s.openFiles.filter((f) => stillReferenced.has(f.path))
      const activeGroupId = s.activeGroupId === groupId ? remaining[0].id : s.activeGroupId
      return { groups: remaining, activeGroupId, openFiles }
    })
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
      await sftpWriteFile(tabId, path, textToBytes(file.content))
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
    await sftpMkdir(tabId, joinPath(parentPath, name)).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  rmdir: async (tabId, parentPath, entry) => {
    await sftpRmdir(tabId, entry.path).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  deleteEntry: async (tabId, parentPath, entry) => {
    const remove = entry.isDir ? sftpRmdir : sftpDelete
    await remove(tabId, entry.path).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    get().closeFileEverywhere(tabId, entry.path)
    await get().refreshNode(tabId, parentPath)
  },

  rename: async (tabId, parentPath, from, to) => {
    await sftpRename(tabId, from, to).catch((err) =>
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
    await sftpWriteFile(tabId, remotePath, bytes).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  uploadLocalFile: async (tabId, parentPath, localPath) => {
    const fileName = localPath.split(/[\\/]/).pop() ?? localPath
    const remotePath = joinPath(parentPath, fileName)
    await sftpUpload(tabId, localPath, remotePath).catch((err) =>
      patchSession(set, tabId, { connectError: String(err) }),
    )
    await get().refreshNode(tabId, parentPath)
  },

  downloadFile: async (tabId, entry, localPath) => {
    await sftpDownload(tabId, entry.path, localPath).catch((err) =>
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
    const queuedPaths = new Set(
      session.downloadQueue
        .filter((q) => q.status === 'pending' || q.status === 'active')
        .map((q) => q.remotePath),
    )
    const eligible = entries.filter((e) => !queuedPaths.has(e.path))
    if (eligible.length === 0) return
    const destinations = resolveQueueDestinations(eligible, destFolder)
    const newItems: SftpQueueItem[] = destinations.map((d) => ({
      id: crypto.randomUUID(),
      remotePath: d.remotePath,
      name: d.name,
      localPath: d.localPath,
      status: 'pending',
      transferred: 0,
      total: 0,
      bytesPerSec: 0,
      error: null,
    }))
    patchSession(set, tabId, (s) => ({ downloadQueue: [...s.downloadQueue, ...newItems] }))
    get().clearSelection(tabId)
    get().processQueue(tabId)
  },

  processQueue: (tabId) => {
    const session = get().sessions[tabId]
    if (!session) return
    const activeCount = session.downloadQueue.filter((q) => q.status === 'active').length
    const pending = session.downloadQueue.filter((q) => q.status === 'pending')
    const toStart = pending.slice(0, Math.max(0, MAX_CONCURRENT_DOWNLOADS - activeCount))
    if (toStart.length === 0) return
    const startingIds = new Set(toStart.map((q) => q.id))
    patchSession(set, tabId, (s) => ({
      downloadQueue: s.downloadQueue.map((q) =>
        startingIds.has(q.id) ? { ...q, status: 'active' } : q,
      ),
    }))
    for (const item of toStart) {
      void sftpDownload(tabId, item.remotePath, item.localPath).catch((err) => {
        patchSession(set, tabId, (s) => ({
          downloadQueue: s.downloadQueue.map((q) =>
            q.id === item.id ? { ...q, status: 'error', error: String(err) } : q,
          ),
        }))
      })
    }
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
    }
    // Active items can't be cancelled (the SFTP backend has no per-transfer
    // abort, unlike FTP's ABOR-based `ftp_cancel_transfer`) — deliberately a
    // no-op so the UI doesn't offer a button that can't do anything.
  },

  disconnectSession: async (tabId) => {
    await sftpDisconnect(tabId).catch(() => {})
    patchSession(set, tabId, {
      connected: false,
      connecting: false,
      nodes: {},
      expanded: new Set(),
      selectedPaths: new Set(),
      downloadQueue: [],
    })
  },

  disposeSession: (tabId) => {
    set((state) => {
      const sessions = { ...state.sessions }
      delete sessions[tabId]
      return { sessions }
    })
  },
}))
