import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export interface FtpEntry {
  name: string
  /** Full path, joined server-side (backend-side) from the listed directory
   * + name — see `FtpEntry::path`'s doc comment in `ftp/client.rs`. */
  path: string
  isDir: boolean
  size: number
  modifiedMs: number
}

export function ftpConnect(
  id: string,
  host: string,
  port: number,
  username: string,
  password: string,
): Promise<void> {
  return invoke('ftp_connect', { id, host, port, username, password })
}

export function ftpDisconnect(id: string): Promise<void> {
  return invoke('ftp_disconnect', { id })
}

export function ftpList(id: string, path: string): Promise<FtpEntry[]> {
  return invoke('ftp_list', { id, path })
}

export function ftpMkdir(id: string, path: string): Promise<void> {
  return invoke('ftp_mkdir', { id, path })
}

export function ftpRmdir(id: string, path: string): Promise<void> {
  return invoke('ftp_rmdir', { id, path })
}

export function ftpDelete(id: string, path: string): Promise<void> {
  return invoke('ftp_delete', { id, path })
}

export function ftpRename(id: string, from: string, to: string): Promise<void> {
  return invoke('ftp_rename', { id, from, to })
}

export function ftpReadFile(id: string, path: string): Promise<number[]> {
  return invoke('ftp_read_file', { id, path })
}

export function ftpWriteFile(id: string, path: string, content: number[]): Promise<void> {
  return invoke('ftp_write_file', { id, path, content })
}

/** Deterministic local temp-file path for downloading `remotePath` for
 * preview (image/video/audio/PDF) — pure path math on the backend, no
 * network I/O. Feed the result into `ftpDownload` to actually fetch it. */
export function ftpPreviewPath(id: string, remotePath: string): Promise<string> {
  return invoke('ftp_preview_path', { id, remotePath })
}

/** Best-effort delete of one preview temp file — call when its editor tab
 * closes while the FTP session itself stays open. */
export function ftpPreviewRelease(localPath: string): Promise<void> {
  return invoke('ftp_preview_release', { localPath })
}

/** Best-effort delete of a whole tab's preview temp folder — call only
 * when the tab itself closes, not on a soft disconnect (which keeps open
 * previews visible so unsaved edits aren't lost). */
export function ftpPreviewReleaseTab(id: string): Promise<void> {
  return invoke('ftp_preview_release_tab', { id })
}

/** Stops whatever transfer is currently running on `connectionId` (the
 * same value passed as `ftpDownload`/`ftpUpload`'s own `connectionId`, or
 * the tab's own id for the primary connection / `ftpReadFile`) — a no-op
 * if nothing is in flight there. The transfer reports itself done shortly
 * after via the usual `onFtpTransferDone`, not through this call. */
export function ftpCancelTransfer(connectionId: string): Promise<void> {
  return invoke('ftp_cancel_transfer', { connectionId })
}

/** Runs on the backend's own thread; success/failure arrives via
 * onFtpTransferDone rather than this call's promise (matches the
 * flash/OTA "fire and wait for the done event" pattern). `connectionId`,
 * when given, runs the transfer against a different `FtpManager` session
 * than `id` (e.g. a second connection opened for parallel downloads) while
 * `id` still owns the resulting events — omit it for the normal case. */
export function ftpDownload(
  id: string,
  remotePath: string,
  localPath: string,
  connectionId?: string,
): Promise<void> {
  return invoke('ftp_download', { id, remotePath, localPath, connectionId })
}

export function ftpUpload(
  id: string,
  localPath: string,
  remotePath: string,
  connectionId?: string,
): Promise<void> {
  return invoke('ftp_upload', { id, localPath, remotePath, connectionId })
}

export type FtpTransferOperation = 'download' | 'upload'

export interface FtpTransferDoneEvent {
  id: string
  operation: FtpTransferOperation
  remotePath: string
  success: boolean
  message: string
}

export function onFtpTransferDone(cb: (event: FtpTransferDoneEvent) => void): Promise<UnlistenFn> {
  return listen<FtpTransferDoneEvent>('ftp://transferDone', (event) => cb(event.payload))
}

export interface FtpTransferProgressEvent {
  id: string
  operation: FtpTransferOperation
  remotePath: string
  transferred: number
  total: number
}

export function onFtpTransferProgress(
  cb: (event: FtpTransferProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<FtpTransferProgressEvent>('ftp://transferProgress', (event) => cb(event.payload))
}

export function ftpServerStart(
  rootDir: string,
  port: number,
  username?: string,
  password?: string,
): Promise<void> {
  return invoke('ftp_server_start', { rootDir, port, username, password })
}

export function ftpServerStop(): Promise<void> {
  return invoke('ftp_server_stop')
}

export function ftpServerIsRunning(): Promise<boolean> {
  return invoke('ftp_server_is_running')
}
