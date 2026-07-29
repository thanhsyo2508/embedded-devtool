/** What a remote file browser (FTP/SFTP) should do when a file is opened,
 * decided from its extension alone, before any network call — so a click on
 * a large binary file never triggers a full download just to find out it
 * can't be shown as text. See `sftpFileLanguage.ts`'s `EXTENSION_TO_GRAMMAR`
 * for the sibling pattern this mirrors. */
export type FilePreviewKind = 'text' | 'image' | 'video' | 'audio' | 'pdf' | 'binary-unknown'

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg'])

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi'])

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a'])

const PDF_EXTENSIONS = new Set(['pdf'])

// Formats that are always binary and never useful to preview inline —
// skipped without ever attempting a download. Deliberately conservative:
// anything not on this list falls through to 'text', since this app's
// users routinely open extension-less or unusual files (.ino, .hex, .elf,
// bare config files) from an embedded device's FTP/SFTP server, and
// wrongly refusing those would be worse than the rare case of a stray
// unrecognized binary format going through the existing read-then-sniff
// fallback.
const BINARY_UNKNOWN_EXTENSIONS = new Set([
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'exe',
  'dll',
  'so',
  'dylib',
  'iso',
  'apk',
  'msi',
])

export function previewKindForPath(path: string): FilePreviewKind {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (PDF_EXTENSIONS.has(ext)) return 'pdf'
  if (BINARY_UNKNOWN_EXTENSIONS.has(ext)) return 'binary-unknown'
  return 'text'
}
