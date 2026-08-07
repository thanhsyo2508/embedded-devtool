import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { open, save } from '@tauri-apps/plugin-dialog'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { TabState } from '../state/tabsStore'
import { DEFAULT_SFTP_SESSION, formatBytes, useSftpStore } from '../state/sftpStore'
import { useToastStore } from '../state/toastStore'
import { openSshPathInVscode, type SftpEntry } from '../api/sftp'
import {
  filterFtpEntries,
  flattenVisibleFtpEntries,
  ftpFileRangeBetween,
  type FlattenedFtpEntry,
} from '../lib/ftpTreeFlatten'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { ChevronDownIcon, CodeIcon, FolderIcon, RefreshIcon, XIcon } from './icons'

const ROOT_PATH = ''

/** dataTransfer type for dragging a tree row's path into a terminal to
 * insert it (see SshPanel.tsx/SshExtraTerminal.tsx) — distinct from
 * SftpEditorTabs' `application/x-sftp-file` (a different payload shape:
 * a plain path string here, not JSON) and from SshTerminalGroups'
 * `application/x-ssh-terminal`, so none of the three drag systems can
 * misinterpret another's payload. */
export const TREE_DRAG_TYPE = 'application/x-sftp-tree-path'

interface MenuState {
  x: number
  y: number
  parentPath: string
  entry: SftpEntry | null
}

/** Client-side only, over whatever's already been fetched — same "no new
 * recursive backend search" scope boundary as the command-palette Quick
 * Open. Folders are never hidden by a query (so the tree stays navigable
 * while typing and you can still open one to look for a match inside) —
 * only non-matching files get filtered out. */
function filterEntries(entries: SftpEntry[], query: string): SftpEntry[] {
  if (!query) return entries
  return entries.filter((e) => e.isDir || e.name.toLowerCase().includes(query))
}

function TreeRow({
  tab,
  entry,
  depth,
  onMenu,
  filter,
  flattened,
  rangeAnchor,
  onSetAnchor,
}: {
  tab: TabState
  entry: SftpEntry
  depth: number
  onMenu: (e: React.MouseEvent, parentPath: string, entry: SftpEntry) => void
  filter: string
  flattened: FlattenedFtpEntry[]
  rangeAnchor: string | null
  onSetAnchor: (path: string) => void
}) {
  const session = useSftpStore((s) => s.sessions[tab.id]) ?? DEFAULT_SFTP_SESSION
  const toggleNode = useSftpStore((s) => s.toggleNode)
  const openFile = useSftpStore((s) => s.openFile)
  const rename = useSftpStore((s) => s.rename)
  const toggleSelect = useSftpStore((s) => s.toggleSelect)
  const selectRange = useSftpStore((s) => s.selectRange)
  const clearSelection = useSftpStore((s) => s.clearSelection)
  const isExpanded = session.expanded.has(entry.path)
  const node = session.nodes[entry.path]
  const children = node?.entries ? filterFtpEntries(node.entries, filter) : null
  const isSelected = session.selectedPaths.has(entry.path)

  return (
    <>
      <div
        className={`sftp-tree-row ${session.groups.some((g) => g.activeFilePath === entry.path) ? 'on' : ''} ${isSelected ? 'selected' : ''}`}
        style={{ paddingLeft: `${depth * 16 + 6}px` }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(TREE_DRAG_TYPE, entry.path)
          e.dataTransfer.effectAllowed = 'copyMove'
        }}
        onDragOver={(e) => {
          // Only folders are drop targets for a move — dropping a file
          // path onto another file wouldn't mean anything.
          if (!entry.isDir || !e.dataTransfer.types.includes(TREE_DRAG_TYPE)) return
          e.preventDefault()
          e.stopPropagation()
        }}
        onDrop={(e) => {
          if (!entry.isDir || !e.dataTransfer.types.includes(TREE_DRAG_TYPE)) return
          e.preventDefault()
          e.stopPropagation()
          const draggedPath = e.dataTransfer.getData(TREE_DRAG_TYPE)
          if (!draggedPath || draggedPath === entry.path) return
          const name = draggedPath.split('/').pop() ?? draggedPath
          const draggedParent = draggedPath.slice(0, draggedPath.length - name.length - 1)
          // Already directly inside this folder, or being dropped onto
          // itself's own parent by mistake — nothing to do either way.
          if (draggedParent === entry.path) return
          const newPath = entry.path.endsWith('/')
            ? `${entry.path}${name}`
            : `${entry.path}/${name}`
          void rename(tab.id, draggedParent, draggedPath, newPath)
        }}
        onClick={(e) => {
          // Folders are never selectable — a click always expands/collapses
          // regardless of modifiers, so ctrl/shift-clicking through a
          // folder row on the way to files below it doesn't do anything
          // surprising.
          if (entry.isDir) {
            void toggleNode(tab.id, entry.path)
            return
          }
          if (e.shiftKey) {
            const range = ftpFileRangeBetween(flattened, rangeAnchor ?? entry.path, entry.path)
            selectRange(tab.id, range)
            return
          }
          if (e.ctrlKey || e.metaKey) {
            toggleSelect(tab.id, entry.path)
            onSetAnchor(entry.path)
            return
          }
          clearSelection(tab.id)
          // Anchor every click, not just Ctrl-clicks, so a later Shift-click
          // starts its range from the last row the user actually touched —
          // leaving it stale after a plain "open" click made a range that
          // resurrected an old, already-cleared selection.
          onSetAnchor(entry.path)
          void openFile(tab.id, entry)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          // Without this, the event bubbles to the sidebar's own
          // onContextMenu (below), which fires right after and overwrites
          // this row's entry-specific menu with the generic root one —
          // Rename/Delete/Open-in-VS-Code would never show for any row.
          e.stopPropagation()
          onMenu(e, entry.path.slice(0, entry.path.length - entry.name.length - 1), entry)
        }}
      >
        {entry.isDir ? (
          <span className={`sftp-tree-toggle ${isExpanded ? 'open' : ''}`}>
            <ChevronDownIcon />
          </span>
        ) : (
          <span className="sftp-tree-toggle sftp-tree-toggle-spacer" />
        )}
        {entry.isDir ? <FolderIcon /> : <CodeIcon />}
        <span className="sftp-tree-name">{entry.name}</span>
        {node?.loading && <span className="sftp-tree-loading" />}
      </div>
      {entry.isDir && isExpanded && children && (
        <>
          {node?.error && <div className="sftp-tree-error">{node.error}</div>}
          {children.map((child) => (
            <TreeRow
              key={child.path}
              tab={tab}
              entry={child}
              depth={depth + 1}
              onMenu={onMenu}
              filter={filter}
              flattened={flattened}
              rangeAnchor={rangeAnchor}
              onSetAnchor={onSetAnchor}
            />
          ))}
        </>
      )}
    </>
  )
}

export function SftpTreeSidebar({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const session = useSftpStore((s) => s.sessions[tab.id]) ?? DEFAULT_SFTP_SESSION
  const refreshNode = useSftpStore((s) => s.refreshNode)
  const reconnect = useSftpStore((s) => s.reconnect)
  const mkdir = useSftpStore((s) => s.mkdir)
  const rename = useSftpStore((s) => s.rename)
  const deleteEntry = useSftpStore((s) => s.deleteEntry)
  const uploadLocalFile = useSftpStore((s) => s.uploadLocalFile)
  const uploadBytes = useSftpStore((s) => s.uploadBytes)
  const downloadFile = useSftpStore((s) => s.downloadFile)
  const clearSelection = useSftpStore((s) => s.clearSelection)
  const enqueueDownload = useSftpStore((s) => s.enqueueDownload)
  const cancelQueueItem = useSftpStore((s) => s.cancelQueueItem)
  const addToast = useToastStore((s) => s.addToast)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [query, setQuery] = useState('')
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null)

  const rootNode = session.nodes[ROOT_PATH]
  const filter = useMemo(() => query.trim().toLowerCase(), [query])
  const rootEntries = rootNode?.entries ? filterEntries(rootNode.entries, filter) : null
  const flattened = useMemo(
    () =>
      flattenVisibleFtpEntries(rootNode?.entries ?? [], session.nodes, session.expanded, filter),
    [rootNode, session.nodes, session.expanded, filter],
  )

  // Selected paths are looked up against whatever's already been fetched
  // into `session.nodes` (every expanded folder's own listing plus the
  // root) — selection is only ever built by clicking rows that are already
  // rendered from these same listings, so every selected path is
  // guaranteed to be found here.
  const findEntry = (path: string): SftpEntry | undefined => {
    for (const node of Object.values(session.nodes)) {
      const found = node.entries?.find((e) => e.path === path)
      if (found) return found
    }
    return undefined
  }

  const handleDownloadSelected = () => {
    const entries = Array.from(session.selectedPaths)
      .map((path) => findEntry(path))
      .filter((e): e is SftpEntry => e !== undefined)
    if (entries.length === 0) return
    void open({ directory: true }).then((picked) => {
      if (typeof picked === 'string') enqueueDownload(tab.id, entries, picked)
    })
  }

  const openMenu = (e: React.MouseEvent, parentPath: string, entry: SftpEntry | null) => {
    setMenu({ x: e.clientX, y: e.clientY, parentPath, entry })
  }

  const menuItems = (): ContextMenuItem[] => {
    if (!menu) return []
    const targetDir = menu.entry?.isDir ? menu.entry.path : menu.parentPath
    const items: ContextMenuItem[] = [
      {
        label: t('ssh.sftp.newFile'),
        onClick: () => {
          const name = window.prompt(t('ssh.sftp.newFilePrompt'))
          if (name) void uploadBytes(tab.id, targetDir, name, [])
        },
      },
      {
        label: t('ssh.sftp.newFolder'),
        onClick: () => {
          const name = window.prompt(t('ssh.sftp.newFolderPrompt'))
          if (name) void mkdir(tab.id, targetDir, name)
        },
      },
      {
        label: t('ssh.sftp.upload'),
        onClick: () => {
          void open({ multiple: false }).then((picked) => {
            if (typeof picked === 'string') void uploadLocalFile(tab.id, targetDir, picked)
          })
        },
      },
      { label: t('ssh.sftp.refresh'), onClick: () => void refreshNode(tab.id, targetDir) },
    ]
    if (menu.entry) {
      items.push(
        {
          label: t('ssh.sftp.rename'),
          separatorBefore: true,
          onClick: () => {
            const to = window.prompt(t('ssh.sftp.renamePrompt'), menu.entry!.name)
            if (to && to !== menu.entry!.name) {
              void rename(tab.id, menu.parentPath, menu.entry!.path, `${menu.parentPath}/${to}`)
            }
          },
        },
        {
          label: t('ssh.sftp.delete'),
          onClick: () => {
            if (window.confirm(t('ssh.sftp.deleteConfirm', { name: menu.entry!.name }))) {
              void deleteEntry(tab.id, menu.parentPath, menu.entry!)
            }
          },
        },
        {
          label: t('ssh.sftp.copyPath'),
          onClick: () => {
            writeText(menu.entry!.path)
              .then(() => addToast('success', t('common.copied')))
              .catch(() => {})
          },
        },
      )
      if (!menu.entry.isDir) {
        items.push({
          label: t('ssh.sftp.download'),
          onClick: () => {
            void save({ defaultPath: menu.entry!.name }).then((path) => {
              if (path) void downloadFile(tab.id, menu.entry!, path)
            })
          },
        })
      }
      if (tab.connectionConfig.kind === 'ssh') {
        const { host, port, username } = tab.connectionConfig
        items.push({
          label: t('ssh.sftp.openInVscode'),
          separatorBefore: true,
          onClick: () => {
            openSshPathInVscode(host, port, username, menu.entry!.path).catch((err: unknown) => {
              window.alert(String(err))
            })
          },
        })
      }
    }
    return items
  }

  const handleDragOver = (e: React.DragEvent) => {
    // Only claim OS-file drags here — an internal tree-row drag (headed
    // for a terminal, not the sidebar itself) carries no 'Files' type, so
    // this leaves that alone rather than flashing an upload-drop highlight
    // on the sidebar while the user is dragging a path out of it.
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragOver(true)
  }

  const handleDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    for (const file of files) {
      void file.arrayBuffer().then((buf) => {
        void uploadBytes(tab.id, ROOT_PATH, file.name, Array.from(new Uint8Array(buf)))
      })
    }
  }

  return (
    <div
      className={`sftp-tree-sidebar ${dragOver ? 'drag-over' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      onContextMenu={(e) => {
        e.preventDefault()
        openMenu(e, ROOT_PATH, null)
      }}
    >
      <div className="sftp-tree-header">
        <span>{t('ssh.sftp.explorer')}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={t('ssh.sftp.refresh')}
          onClick={() => void refreshNode(tab.id, ROOT_PATH)}
        >
          <RefreshIcon />
        </button>
      </div>
      {session.selectedPaths.size > 0 && (
        <div className="sftp-tree-selection-bar">
          <span>{t('ftp.tree.selectionCount', { count: session.selectedPaths.size })}</span>
          <button
            type="button"
            className="icon-button text-toggle"
            onClick={handleDownloadSelected}
          >
            {t('ftp.tree.downloadSelected')}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('ftp.tree.clearSelection')}
            title={t('ftp.tree.clearSelection')}
            onClick={() => clearSelection(tab.id)}
          >
            <XIcon />
          </button>
        </div>
      )}
      {session.downloadQueue.length > 0 && (
        <div className="sftp-tree-queue">
          {session.downloadQueue.map((item) => (
            <div key={item.id} className={`sftp-tree-queue-item ${item.status}`}>
              <div className="sftp-tree-queue-item-row">
                <div className="sftp-tree-queue-item-name">{item.name}</div>
                {/* SFTP has no per-transfer abort (FTP's ABOR-based cancel
                    doesn't exist for it), so only queued-but-not-yet-started
                    items can be dropped — an in-flight download has to run
                    to completion. */}
                {item.status === 'pending' && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('ftp.tree.cancel')}
                    title={t('ftp.tree.cancel')}
                    onClick={() => cancelQueueItem(tab.id, item.id)}
                  >
                    <XIcon />
                  </button>
                )}
              </div>
              {item.status === 'active' && (
                <div className="sftp-tree-transfer-bar">
                  <div
                    className="sftp-tree-transfer-fill"
                    style={{
                      width:
                        item.total > 0
                          ? `${Math.min(100, (item.transferred / item.total) * 100)}%`
                          : '100%',
                    }}
                  />
                </div>
              )}
              <div className="sftp-tree-queue-item-status">
                {item.status === 'pending' && t('ftp.tree.queuePending')}
                {item.status === 'active' &&
                  (item.total > 0
                    ? `${Math.round((item.transferred / item.total) * 100)}%`
                    : formatBytes(item.transferred)) +
                    (item.bytesPerSec > 0 ? ` · ${formatBytes(item.bytesPerSec)}/s` : '')}
                {item.status === 'done' && t('ftp.tree.queueDone')}
                {item.status === 'error' && (item.error ?? t('ftp.tree.queueError'))}
                {item.status === 'cancelled' && t('ftp.tree.queueCancelled')}
              </div>
            </div>
          ))}
        </div>
      )}
      {session.transferProgress && (
        <div className="sftp-tree-transfer">
          <div className="sftp-tree-transfer-label">
            {t(
              session.transferProgress.operation === 'upload'
                ? 'ssh.sftp.uploading'
                : 'ssh.sftp.downloading',
            )}{' '}
            {session.transferProgress.total > 0
              ? `${Math.round((session.transferProgress.transferred / session.transferProgress.total) * 100)}%`
              : formatBytes(session.transferProgress.transferred)}
          </div>
          <div className="sftp-tree-transfer-bar">
            <div
              className="sftp-tree-transfer-fill"
              style={{
                width:
                  session.transferProgress.total > 0
                    ? `${Math.min(100, (session.transferProgress.transferred / session.transferProgress.total) * 100)}%`
                    : '100%',
              }}
            />
          </div>
        </div>
      )}
      {session.connected && (
        <input
          type="text"
          className="sftp-tree-search"
          placeholder={t('ssh.sftp.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {session.connecting && <p className="sftp-tree-status">{t('ssh.sftp.connecting')}</p>}
      {session.connectError && (
        <div className="sftp-tree-status">
          <p className="connect-error">{session.connectError}</p>
          {session.config && (
            <button
              type="button"
              className="connect-button"
              disabled={session.connecting}
              onClick={() => void reconnect(tab.id)}
            >
              <RefreshIcon /> {t('ssh.reconnect')}
            </button>
          )}
        </div>
      )}
      {session.connected && rootEntries && (
        <div className="sftp-tree-body">
          {rootEntries.map((entry) => (
            <TreeRow
              key={entry.path}
              tab={tab}
              entry={entry}
              depth={0}
              onMenu={openMenu}
              filter={filter}
              flattened={flattened}
              rangeAnchor={rangeAnchor}
              onSetAnchor={setRangeAnchor}
            />
          ))}
        </div>
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems()} onClose={() => setMenu(null)} />
      )}
    </div>
  )
}
