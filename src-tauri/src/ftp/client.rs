//! FTP client (RFC 959) via `suppaftp`'s blocking API — matches this
//! codebase's thread-per-command style, no async runtime needed. Sessions
//! are keyed by a caller-assigned id (same convention as `PortManager`),
//! since an FTP control connection is stateful (login, current directory,
//! transfer type) and every command after connect runs sequentially on the
//! same TCP connection — this is deliberately not a `DataStream`, since FTP
//! is a request/response file browser, not a byte stream.

use std::collections::HashMap;
use std::io::{self, Cursor, Read, Write};
use std::net::ToSocketAddrs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use regex::Regex;
use serde::Serialize;
use suppaftp::list::ListParser;
use suppaftp::types::FileType;
use suppaftp::{FtpError, FtpStream};

/// `FtpStream::connect` (and every command after it) uses a plain blocking
/// `TcpStream` with no timeout at all — against an unreachable host (wrong
/// IP, a firewall silently dropping the SYN instead of rejecting it) the
/// connect attempt hangs indefinitely, and `connect()` below has no other
/// way to give up. `connect_timeout` bounds the dial; the read/write
/// timeouts set on the control connection right after (see `connect()`)
/// bound every command sent over it afterward (`login`, `list`, ...) the
/// same way — same reasoning `core::ws_stream` already applies to its own
/// raw `TcpStream::connect_timeout` dial.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const IO_TIMEOUT: Duration = Duration::from_secs(30);

/// Chunk size for download/upload progress reporting — same constant and
/// same reasoning as `sftp::client`'s (large enough to not spam progress
/// events for a typical config-file-sized transfer, small enough to report
/// a multi-MB transfer in reasonably fine steps).
const TRANSFER_CHUNK_SIZE: usize = 256 * 1024;

/// Hard cap for `read_file` (the "open as text in the editor" path) —
/// unlike the frontend's own soft warn-before-open confirm (checked against
/// the directory listing's reported size, which some embedded FTP servers
/// never report accurately at all), this is enforced against bytes actually
/// received while streaming, so it can't be bypassed by a missing or wrong
/// LIST size. `TEXT_PREVIEW_LIMIT_MARKER` is a stable substring the
/// frontend matches on to show a "download instead" affordance rather than
/// a generic error message.
const TEXT_READ_HARD_CAP_BYTES: u64 = 20 * 1024 * 1024;
const TEXT_PREVIEW_LIMIT_MARKER: &str = "text-preview-limit-exceeded";

/// Stable marker substring for a transfer stopped via `cancel_transfer` (an
/// explicit user cancel, or `disconnect()` cancelling whatever's in flight
/// so it doesn't block waiting on the session's lock — see both below) —
/// the frontend matches on this to show a quiet "cancelled" state instead
/// of a scary error.
const TRANSFER_CANCELLED_MARKER: &str = "transfer-cancelled";

/// Root of every FTP tab's downloaded-for-preview temp files (images,
/// video, audio, PDF — anything routed away from `read_file` because it's
/// not meant to be opened as text). One subfolder per tab id underneath,
/// so closing a tab or disconnecting can delete just that tab's files, and
/// a whole-root sweep on app startup cleans up anything orphaned by a
/// previous crash.
const PREVIEW_TEMP_DIR: &str = "edt-ftp-preview";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpEntry {
    pub name: String,
    /// Full path, joined client-side from the listed directory + `name` —
    /// unlike `SftpEntry` (whose path comes straight from the server's
    /// `DirEntry::path()`), an FTP `LIST` line only ever carries a bare
    /// filename, so the tree-view frontend would otherwise have to
    /// reconstruct `base + name` itself across every expanded node. Filled
    /// in by `list()`, not by the LIST-line parsers below (they don't know
    /// what directory was listed).
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// Milliseconds since the Unix epoch, or 0 if the server's LIST line
    /// didn't carry a usable timestamp (format varies a lot server to
    /// server — never worth failing the whole listing over).
    pub modified_ms: i64,
}

/// Replaces anything that isn't alphanumeric/`-`/`_` with `_` — used for
/// path components derived from caller-supplied strings (a tab id, a
/// remote file's stem) so they can never escape their intended directory
/// (no `/`, no `..`) or otherwise produce an invalid path component.
fn sanitize_path_component(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Root of every FTP tab's downloaded-for-preview temp files — swept in
/// bulk on app startup to clean up anything orphaned by a previous crash.
pub fn preview_temp_root() -> PathBuf {
    std::env::temp_dir().join(PREVIEW_TEMP_DIR)
}

/// One tab's own preview subfolder — deleted in bulk when that tab's FTP
/// session disconnects.
pub fn preview_temp_dir_for_tab(tab_id: &str) -> PathBuf {
    preview_temp_root().join(sanitize_path_component(tab_id))
}

/// Joins a listed directory and an entry's bare name into a full FTP path.
/// `dir` is always either the caller's requested path or this session's
/// `pwd()` — both already absolute, so this never needs to handle a
/// relative `dir`.
fn join_ftp_path(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// Minimal embedded FTP servers (e.g. the Arduino "SimpleFTPServer" library
/// many ESP32/ESP8266 sketches use) print `ls -l`-*like* LIST lines that
/// suppaftp's strict parser rejects outright: fields separated by tabs
/// instead of spaces, and — the part that actually breaks the regex — only
/// one owner-ish identity column instead of real `ls -l`'s user *and*
/// group. suppaftp's own `parse_posix`/`parse_dos` always run first (real
/// servers still get their real timestamps parsed by those); this only
/// kicks in once both have already failed. Only name/type/size are pulled
/// out — the date field is matched but discarded, so `modified_ms` falls
/// back to 0 here, same as any other line whose timestamp isn't usable.
static EMBEDDED_LS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^([\-ld])[\-rwxsStT]{9}[ \t]+\d+[ \t]+(?:\S+[ \t]+){1,2}(\d+)[ \t]+\S+[ \t]+\d{1,2}[ \t]+(?:\d{1,2}:\d{1,2}|\d{4})[ \t]+(.+)$",
    )
    .unwrap()
});

// `path` is left empty here — these parsers only see one LIST line at a
// time, with no idea what directory produced it. `list()` fills it in
// afterward via `join_ftp_path`, once for the whole listing.
fn parse_embedded_ls_line(line: &str) -> Option<FtpEntry> {
    let captures = EMBEDDED_LS_RE.captures(line.trim_end())?;
    let is_dir = &captures[1] == "d";
    let size: u64 = captures[2].parse().ok()?;
    let name = captures[3].to_string();
    Some(FtpEntry {
        name,
        path: String::new(),
        is_dir,
        size,
        modified_ms: 0,
    })
}

fn parse_list_line(line: &str) -> Option<FtpEntry> {
    if let Ok(file) = ListParser::parse_posix(line).or_else(|_| ListParser::parse_dos(line)) {
        let modified_ms = file
            .modified()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        return Some(FtpEntry {
            name: file.name().to_string(),
            path: String::new(),
            is_dir: file.is_directory(),
            size: file.size() as u64,
            modified_ms,
        });
    }
    parse_embedded_ls_line(line)
}

// Each session gets its own lock; the outer `sessions` lock only guards the
// map's shape and is never held across an FTP operation. Before this, one
// large download held the single map-wide lock for the whole transfer,
// blocking every other FTP command — including on unrelated sessions.
pub struct FtpManager {
    sessions: Mutex<HashMap<String, Arc<Mutex<FtpStream>>>>,
    /// One flag per session with a transfer currently in flight
    /// (`read_file`/`download`/`upload` all register one for their
    /// duration — anything that streams in a chunked loop) — checked each
    /// loop iteration so `cancel_transfer` can stop it promptly, and so
    /// `disconnect()` doesn't block for the entire remaining transfer
    /// waiting to acquire the session's own lock (see `disconnect()`).
    /// `list`/`pwd`/etc. are single blocking calls with nothing to check a
    /// flag between, so they aren't cancellable this way.
    cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for FtpManager {
    fn default() -> Self {
        Self::new()
    }
}

impl FtpManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            cancel_flags: Mutex::new(HashMap::new()),
        }
    }

    /// Registers a fresh, unset flag for `id`, overwriting any stale one
    /// left over from a previous transfer on the same session — so a cancel
    /// click that arrives late (after the transfer it was meant for already
    /// finished) can only ever affect a newer transfer that hasn't started
    /// reading yet, never silently target the wrong one.
    fn register_cancel_flag(&self, id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.cancel_flags
            .lock()
            .unwrap()
            .insert(id.to_string(), flag.clone());
        flag
    }

    fn clear_cancel_flag(&self, id: &str) {
        self.cancel_flags.lock().unwrap().remove(id);
    }

    /// Signals whatever transfer is currently registered for `id` to stop
    /// as soon as it next checks — a no-op if nothing is in flight.
    pub fn cancel_transfer(&self, id: &str) {
        if let Some(flag) = self.cancel_flags.lock().unwrap().get(id) {
            flag.store(true, Ordering::SeqCst);
        }
    }

    pub fn connect(
        &self,
        id: &str,
        host: &str,
        port: u16,
        username: &str,
        password: &str,
    ) -> Result<(), String> {
        let addr = (host, port)
            .to_socket_addrs()
            .map_err(|e| format!("failed to resolve {host}:{port}: {e}"))?
            .next()
            .ok_or_else(|| format!("failed to resolve {host}:{port}"))?;
        let mut stream = FtpStream::connect_timeout(addr, CONNECT_TIMEOUT)
            .map_err(|e| format!("failed to connect: {e}"))?;
        stream
            .get_ref()
            .set_read_timeout(Some(IO_TIMEOUT))
            .map_err(|e| format!("failed to set read timeout: {e}"))?;
        stream
            .get_ref()
            .set_write_timeout(Some(IO_TIMEOUT))
            .map_err(|e| format!("failed to set write timeout: {e}"))?;
        stream
            .login(username, password)
            .map_err(|e| format!("login failed: {e}"))?;
        stream
            .transfer_type(FileType::Binary)
            .map_err(|e| e.to_string())?;
        self.sessions
            .lock()
            .unwrap()
            .insert(id.to_string(), Arc::new(Mutex::new(stream)));
        Ok(())
    }

    /// Signals any in-flight transfer on this session to stop *before*
    /// touching the session lock — without this, disconnecting while a
    /// download/upload/read was in progress would block here until that
    /// entire transfer finished (or the data connection genuinely stalled
    /// out at `IO_TIMEOUT`), since the transfer holds the same lock
    /// `quit()` needs for the whole time it runs.
    pub fn disconnect(&self, id: &str) {
        self.cancel_transfer(id);
        let stream = self.sessions.lock().unwrap().remove(id);
        if let Some(stream) = stream {
            let _ = stream.lock().unwrap().quit();
        }
    }

    fn with_session<T>(
        &self,
        id: &str,
        f: impl FnOnce(&mut FtpStream) -> suppaftp::FtpResult<T>,
    ) -> Result<T, String> {
        let stream = self
            .sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| format!("no FTP session '{id}' — connect first"))?;
        let mut stream = stream.lock().unwrap();
        f(&mut stream).map_err(|e| e.to_string())
    }

    pub fn pwd(&self, id: &str) -> Result<String, String> {
        self.with_session(id, |s| s.pwd())
    }

    pub fn list(&self, id: &str, path: &str) -> Result<Vec<FtpEntry>, String> {
        // An empty path (the frontend's root-node sentinel) lists whatever
        // the session's current directory already is. A non-empty path
        // can't just be passed as `LIST <path>`'s argument — plenty of
        // minimal embedded FTP servers accept that argument but silently
        // ignore it and list the CWD regardless, which (since nothing here
        // ever CWDs) made every tree node show the *root's* own children
        // over and over, however deep it was expanded. CWD-ing there and
        // back instead is universally supported: the whole sequence runs
        // under one `with_session` lock, so it's atomic with respect to any
        // other tab/request touching this same session, and the original
        // cwd is restored afterward so a later root refresh's own `pwd()`
        // isn't left pointing at the last-expanded subfolder.
        let resolved = if path.is_empty() {
            self.pwd(id)?
        } else {
            path.to_string()
        };
        let path = path.to_string();
        let lines = self.with_session(id, |s| {
            if path.is_empty() {
                s.list(None)
            } else {
                let original = s.pwd()?;
                s.cwd(&path)?;
                let result = s.list(None);
                let _ = s.cwd(&original);
                result
            }
        })?;
        Ok(lines
            .iter()
            .filter_map(|line| parse_list_line(line))
            .map(|entry| FtpEntry {
                path: join_ftp_path(&resolved, &entry.name),
                ..entry
            })
            .collect())
    }

    /// Streams instead of `retr_as_buffer`'s one-shot whole-file-into-memory
    /// call — the "open as text in the editor" path is only reached at all
    /// for files `previewKindForPath` (frontend) classified as text, but
    /// that's a guess from the extension alone, and even a real text file
    /// could be unexpectedly huge, so this still needs its own hard cap
    /// rather than trusting the caller. See `TEXT_READ_HARD_CAP_BYTES`.
    pub fn read_file(&self, id: &str, path: &str) -> Result<Vec<u8>, String> {
        let cancel_flag = self.register_cancel_flag(id);
        let result = self.with_session(id, |s| {
            let mut stream = s.retr_as_stream(path)?;
            let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
            let mut data: Vec<u8> = Vec::new();
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    // Just dropping `stream` here (as an earlier version of
                    // this did) leaves the server mid-RETR: it's still
                    // trying to send data our now-closed data connection
                    // will never read, so the control connection's next
                    // command (even just QUIT) can get a stale/unexpected
                    // reply — on some embedded FTP servers that's enough to
                    // make them refuse the *next* connection attempt from
                    // this client until they notice the abandoned session
                    // has gone stale on their own. `abort()` sends the
                    // proper FTP ABOR command and drains the 426+226
                    // handshake it triggers, leaving the connection clean
                    // for whatever comes next (another command, or QUIT).
                    let _ = s.abort(stream);
                    return Err(FtpError::ConnectionError(io::Error::other(
                        TRANSFER_CANCELLED_MARKER,
                    )));
                }
                let n = stream.read(&mut buf).map_err(FtpError::ConnectionError)?;
                if n == 0 {
                    break;
                }
                data.extend_from_slice(&buf[..n]);
                if data.len() as u64 > TEXT_READ_HARD_CAP_BYTES {
                    let _ = s.abort(stream);
                    return Err(FtpError::ConnectionError(io::Error::other(
                        TEXT_PREVIEW_LIMIT_MARKER,
                    )));
                }
            }
            s.finalize_retr_stream(stream)?;
            Ok(data)
        });
        self.clear_cancel_flag(id);
        result
    }

    /// Deterministic local temp-file path for previewing `remote_path` from
    /// tab `tab_id` — no session/network involved, just path math, so the
    /// frontend can get this path before kicking off the actual (chunked,
    /// progress-reporting) download via the existing `download()`/
    /// `ftp_download`. Keyed by a hash of the full remote path, not just
    /// the basename, so two same-named files from different remote folders
    /// opened in the same tab don't collide. The original extension is
    /// preserved so the OS/webview can sniff the right content type for the
    /// asset protocol.
    pub fn preview_temp_path(tab_id: &str, remote_path: &str) -> Result<PathBuf, String> {
        let dir = preview_temp_dir_for_tab(tab_id);
        std::fs::create_dir_all(&dir).map_err(|e| format!("failed to create {dir:?}: {e}"))?;

        let basename = remote_path
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("file");
        let (stem, ext) = match basename.rsplit_once('.') {
            Some((stem, ext)) => (stem, format!(".{ext}")),
            None => (basename, String::new()),
        };

        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&remote_path, &mut hasher);
        let hash = std::hash::Hasher::finish(&hasher);

        Ok(dir.join(format!(
            "{}-{hash:016x}{ext}",
            sanitize_path_component(stem)
        )))
    }

    /// Writes `content`, creating the file if absent and truncating it if
    /// present — `put_file` sends a `STOR`, which per the FTP protocol
    /// itself always replaces the target file wholesale, so (unlike SFTP's
    /// `write_file`) there's no separate "must use create, not write" trap
    /// to avoid here.
    pub fn write_file(&self, id: &str, path: &str, content: &[u8]) -> Result<(), String> {
        let mut cursor = Cursor::new(content.to_vec());
        self.with_session(id, |s| s.put_file(path, &mut cursor).map(|_| ()))
    }

    pub fn cwd(&self, id: &str, path: &str) -> Result<(), String> {
        self.with_session(id, |s| s.cwd(path))
    }

    pub fn mkdir(&self, id: &str, path: &str) -> Result<(), String> {
        self.with_session(id, |s| s.mkdir(path))
    }

    pub fn rmdir(&self, id: &str, path: &str) -> Result<(), String> {
        self.with_session(id, |s| s.rmdir(path))
    }

    pub fn delete(&self, id: &str, path: &str) -> Result<(), String> {
        self.with_session(id, |s| s.rm(path))
    }

    pub fn rename(&self, id: &str, from: &str, to: &str) -> Result<(), String> {
        self.with_session(id, |s| s.rename(from, to))
    }

    /// Downloads in chunks (rather than `read_file`'s whole-file-into-memory
    /// shot) so `on_progress(bytes_so_far, total_bytes)` can report progress
    /// for a large transfer instead of the caller only finding out once the
    /// entire thing has already completed — same shape as `sftp::client`'s
    /// `download`. `SIZE` is queried first since it's a control-channel
    /// command and must complete before `RETR` opens the data connection.
    pub fn download(
        &self,
        id: &str,
        remote_path: &str,
        local_path: &str,
        mut on_progress: impl FnMut(u64, u64) + Send,
    ) -> Result<(), String> {
        let cancel_flag = self.register_cancel_flag(id);
        let mut local_file = match std::fs::File::create(local_path) {
            Ok(f) => f,
            Err(e) => {
                self.clear_cancel_flag(id);
                return Err(format!("failed to write {local_path}: {e}"));
            }
        };
        let result = self.with_session(id, |s| {
            let total = s.size(remote_path).unwrap_or(0) as u64;
            let mut stream = s.retr_as_stream(remote_path)?;
            let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
            let mut transferred: u64 = 0;
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    // See read_file's identical check for why this must be
                    // a proper ABOR, not just dropping the stream.
                    let _ = s.abort(stream);
                    return Err(FtpError::ConnectionError(io::Error::other(
                        TRANSFER_CANCELLED_MARKER,
                    )));
                }
                let n = stream.read(&mut buf).map_err(FtpError::ConnectionError)?;
                if n == 0 {
                    break;
                }
                local_file
                    .write_all(&buf[..n])
                    .map_err(FtpError::ConnectionError)?;
                transferred += n as u64;
                on_progress(transferred, total);
            }
            s.finalize_retr_stream(stream)
        });
        self.clear_cancel_flag(id);
        result
    }

    /// Same chunked-with-progress shape as `download`.
    pub fn upload(
        &self,
        id: &str,
        local_path: &str,
        remote_path: &str,
        mut on_progress: impl FnMut(u64, u64) + Send,
    ) -> Result<(), String> {
        let cancel_flag = self.register_cancel_flag(id);
        let mut local_file = match std::fs::File::open(local_path) {
            Ok(f) => f,
            Err(e) => {
                self.clear_cancel_flag(id);
                return Err(format!("failed to read {local_path}: {e}"));
            }
        };
        let total = local_file.metadata().map(|m| m.len()).unwrap_or(0);
        let result = self.with_session(id, |s| {
            let mut stream = s.put_with_stream(remote_path)?;
            let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
            let mut transferred: u64 = 0;
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    // Unlike a cancelled download, there's no ABOR needed
                    // here: for an upload *we* are the one sending, so
                    // simply closing the data connection early (via the
                    // same finalize call the natural-completion path below
                    // uses) is already a well-formed "end of file, it's
                    // just short" from the server's point of view — it has
                    // nothing left to wait for us to read.
                    let _ = s.finalize_put_stream(stream);
                    return Err(FtpError::ConnectionError(io::Error::other(
                        TRANSFER_CANCELLED_MARKER,
                    )));
                }
                let n = local_file
                    .read(&mut buf)
                    .map_err(FtpError::ConnectionError)?;
                if n == 0 {
                    break;
                }
                stream
                    .write_all(&buf[..n])
                    .map_err(FtpError::ConnectionError)?;
                transferred += n as u64;
                on_progress(transferred, total);
            }
            s.finalize_put_stream(stream)
        });
        self.clear_cancel_flag(id);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Regression coverage for the "FTP shows an empty directory against my
    // ESP32" report: the Arduino SimpleFTPServer library (a common ESP32/
    // ESP8266 FTP server) emits tab-separated LIST lines with a single
    // owner column instead of real `ls -l`'s user+group pair, which
    // suppaftp's strict regex rejects outright — see `EMBEDDED_LS_RE`.
    #[test]
    fn parses_embedded_server_directory_line() {
        let entry = parse_list_line("drwxrwsr-x\t2\tftp\t4096\tMay 17 12:34\tfoldername").unwrap();
        assert_eq!(entry.name, "foldername");
        assert!(entry.is_dir);
    }

    #[test]
    fn parses_embedded_server_file_line() {
        let entry =
            parse_list_line("-rw-rw-r--\t1\tftp\t875315\tMar 23 17:29\tsomefile.txt").unwrap();
        assert_eq!(entry.name, "somefile.txt");
        assert!(!entry.is_dir);
        assert_eq!(entry.size, 875315);
    }

    // Same single-owner-column format but space-separated (not every
    // embedded server uses tabs) and with a 4-digit year instead of a
    // current-year HH:MM time.
    #[test]
    fn parses_embedded_server_line_with_year_and_spaces() {
        let entry = parse_list_line("-rw-rw-r-- 1 ftp 42 Jan 1 2019 old.bin").unwrap();
        assert_eq!(entry.name, "old.bin");
        assert_eq!(entry.size, 42);
    }

    // A normal two-identity-column `ls -l` line (real user *and* group)
    // must still parse via suppaftp's own parser, not the fallback.
    #[test]
    fn parses_standard_posix_line() {
        let entry = parse_list_line("-rw-r--r-- 1 user group 1234 Nov 5 13:46 example.txt")
            .expect("standard posix line should still parse");
        assert_eq!(entry.name, "example.txt");
        assert_eq!(entry.size, 1234);
    }

    #[test]
    fn rejects_garbage_line() {
        assert!(parse_list_line("total 12").is_none());
        assert!(parse_list_line("").is_none());
    }

    #[test]
    fn joins_ftp_paths() {
        assert_eq!(join_ftp_path("/", "file.txt"), "/file.txt");
        assert_eq!(join_ftp_path("/home/user", "docs"), "/home/user/docs");
        assert_eq!(join_ftp_path("/home/user/", "docs"), "/home/user/docs");
    }

    #[test]
    fn list_on_unknown_session_errors() {
        let manager = FtpManager::new();
        let err = manager.list("nope", "/").unwrap_err();
        assert!(err.contains("connect first"));
    }

    #[test]
    fn read_file_on_unknown_session_errors() {
        let manager = FtpManager::new();
        let err = manager.read_file("nope", "/x").unwrap_err();
        assert!(err.contains("connect first"));
    }

    #[test]
    fn write_file_on_unknown_session_errors() {
        let manager = FtpManager::new();
        let err = manager.write_file("nope", "/x", b"hi").unwrap_err();
        assert!(err.contains("connect first"));
    }

    #[test]
    fn preview_temp_path_preserves_extension() {
        let path = FtpManager::preview_temp_path("tab-1", "/videos/clip.mp4").unwrap();
        assert_eq!(path.extension().unwrap(), "mp4");
    }

    #[test]
    fn preview_temp_path_avoids_collisions_across_same_named_files() {
        let a = FtpManager::preview_temp_path("tab-1", "/a/clip.mp4").unwrap();
        let b = FtpManager::preview_temp_path("tab-1", "/b/clip.mp4").unwrap();
        assert_ne!(
            a, b,
            "same basename from different remote folders must not collide"
        );
    }

    #[test]
    fn preview_temp_path_is_deterministic() {
        let a = FtpManager::preview_temp_path("tab-1", "/a/clip.mp4").unwrap();
        let b = FtpManager::preview_temp_path("tab-1", "/a/clip.mp4").unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn preview_temp_path_sanitizes_tab_id() {
        let path = FtpManager::preview_temp_path("tab/../weird id", "/f.png").unwrap();
        let dir_name = path
            .parent()
            .unwrap()
            .file_name()
            .unwrap()
            .to_str()
            .unwrap();
        assert!(!dir_name.contains('/') && !dir_name.contains(".."));
    }
}
