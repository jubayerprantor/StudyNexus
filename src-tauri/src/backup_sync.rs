//! Dual automatic snapshot backup engine (Local Sync Folder + Google Drive `drive.appdata`).
//!
//! Snapshots reuse the existing JSON backup serializer compressed with gzip (`.json.gz`).
//! Restores are ALWAYS explicit — startup never overwrites local SQLite silently.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, NaiveDateTime, Utc};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use rand::RngCore;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use url::{form_urlencoded, Url};

use crate::db::backup_repo::{self, BackupImportSummary, ImportMode};
use crate::db::DbError;
use crate::desktop::BackupCustomTheme;

const UNIFIED_SNAPSHOT_PREFIX: &str = "sn-backup-";
const UNIFIED_SNAPSHOT_DESKTOP_SUFFIX: &str = "-desktop.json.gz";
const LEGACY_SNAPSHOT_PREFIX: &str = "studynexus-snapshot-";
const SAFETY_SNAPSHOT_PREFIX: &str = "pre-restore-safety-";
const SNAPSHOT_EXT: &str = ".json.gz";
const LOCAL_ROTATION_KEEP: usize = 7;
const SAFETY_ROTATION_KEEP: usize = 5;
pub const MAX_COMPRESSED_SNAPSHOT_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_DECOMPRESSED_SNAPSHOT_BYTES: usize = 50 * 1024 * 1024;

static SYNC_CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Writes `bytes` atomically via a temporary sibling file and rename.
pub fn atomic_write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config");
    let tmp_name = format!("{file_name}.tmp-{}", std::process::id());
    let tmp_path = path.with_file_name(tmp_name);
    {
        let mut f = fs::File::create(&tmp_path).map_err(|e| e.to_string())?;
        std::io::Write::write_all(&mut f, bytes).map_err(|e| e.to_string())?;
        let _ = f.sync_all();
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.to_string());
    }
    Ok(())
}

/// Backs up a corrupt config file before falling back to defaults.
pub fn preserve_corrupt_config(path: &Path) {
    let ts = Utc::now().timestamp();
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config.json");
    let corrupt_path = path.with_file_name(format!("{file_name}.corrupt-{ts}"));
    if let Err(err) = fs::rename(path, &corrupt_path) {
        tauri_plugin_log::log::warn!("Failed to preserve corrupt config {}: {err}", file_name);
    } else {
        tauri_plugin_log::log::warn!(
            "Preserved corrupt config {} as {}",
            file_name,
            corrupt_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("corrupt")
        );
    }
}
const GDRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
const KEYRING_SERVICE: &str = "com.studynexus.desktop";
const KEYRING_USER: &str = "gdrive_refresh_token";

/// Returns `true` if a filename matches the unified `sn-backup-*` or legacy `studynexus-snapshot-*` format.
pub fn is_supported_snapshot_name(name: &str) -> bool {
    let valid_prefix =
        name.starts_with(UNIFIED_SNAPSHOT_PREFIX) || name.starts_with(LEGACY_SNAPSHOT_PREFIX);
    let valid_ext = name.ends_with(SNAPSHOT_EXT) || name.ends_with(".json");
    valid_prefix && valid_ext
}

/// Selects Desktop-owned Google Drive snapshot IDs beyond `keep` for rotation.
/// Never selects Android (`*-android.*`) or unknown snapshot files.
pub fn select_desktop_gdrive_prune_ids(
    snapshots: &[GdriveSnapshotInfo],
    keep: usize,
) -> Vec<String> {
    snapshots
        .iter()
        .filter(|s| s.device_type == "Desktop")
        .skip(keep)
        .filter(|s| validate_gdrive_file_id(&s.id).is_ok())
        .map(|s| s.id.clone())
        .collect()
}

/// Infers the originating platform (`"Desktop"`, `"Android"`, or `"Unknown"`) from a snapshot filename.
pub fn snapshot_device_type(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.contains("-android.") {
        "Android"
    } else if lower.contains("-desktop.") || lower.starts_with(LEGACY_SNAPSHOT_PREFIX) {
        "Desktop"
    } else {
        "Unknown"
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GdriveSnapshotInfo {
    pub id: String,
    pub name: String,
    pub modified_time: Option<String>,
    pub size_bytes: Option<u64>,
    pub device_type: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSyncConfig {
    #[serde(default)]
    pub local_sync_enabled: bool,
    #[serde(default)]
    pub local_sync_dir: Option<String>,
    /// Automatic folder backup was turned off by clearing all data, not by the user.
    #[serde(default)]
    pub local_paused_after_clear: bool,
    #[serde(default)]
    pub last_local_synced_at: Option<String>,
    #[serde(default)]
    pub gdrive_connected: bool,
    #[serde(default)]
    pub gdrive_account_email: Option<String>,
    #[serde(default)]
    pub last_gdrive_synced_at: Option<String>,
    #[serde(default)]
    pub last_daily_local_date: Option<String>,
    #[serde(default)]
    pub last_daily_gdrive_date: Option<String>,
    /// Content fingerprint and file name of the last snapshot written to `local_sync_dir`.
    #[serde(default)]
    pub last_local_fingerprint: Option<String>,
    #[serde(default)]
    pub last_local_snapshot_name: Option<String>,
    /// Content fingerprint of the last snapshot uploaded to Google Drive.
    #[serde(default)]
    pub last_gdrive_fingerprint: Option<String>,
}

impl BackupSyncConfig {
    /// `true` when the local folder still holds a snapshot of exactly this data.
    pub fn local_snapshot_is_current(&self, fingerprint: &str) -> bool {
        let (Some(dir), Some(name)) = (&self.local_sync_dir, &self.last_local_snapshot_name) else {
            return false;
        };
        self.last_local_fingerprint.as_deref() == Some(fingerprint)
            && Path::new(dir).join(name).is_file()
    }

    /// `true` when the last Google Drive upload held exactly this data.
    pub fn gdrive_snapshot_is_current(&self, fingerprint: &str) -> bool {
        self.last_gdrive_fingerprint.as_deref() == Some(fingerprint)
    }

    pub fn daily_local_due(&self, local_date: &str) -> bool {
        self.local_sync_enabled
            && self.local_sync_dir.is_some()
            && self.last_daily_local_date.as_deref() != Some(local_date)
    }

    pub fn daily_gdrive_due(&self, local_date: &str) -> bool {
        self.gdrive_connected && self.last_daily_gdrive_date.as_deref() != Some(local_date)
    }

    /// Changes the local folder. A new folder starts with no snapshot history.
    pub fn set_local_sync_dir(&mut self, dir: Option<String>) {
        if self.local_sync_dir != dir {
            self.last_daily_local_date = None;
            self.last_local_fingerprint = None;
            self.last_local_snapshot_name = None;
        }
        self.local_sync_dir = dir;
    }
}

/// A compressed snapshot ready to be written to any backup destination.
#[derive(Debug, Clone)]
pub struct Snapshot {
    pub filename: String,
    pub gz_bytes: Vec<u8>,
    /// Identifies the data in the snapshot, ignoring when it was taken.
    pub fingerprint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedSyncFolder {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSyncStatus {
    pub local_sync_enabled: bool,
    pub local_sync_dir: Option<String>,
    pub local_paused_after_clear: bool,
    pub last_local_synced_at: Option<String>,
    pub local_snapshot_count: usize,
    pub suggested_folders: Vec<SuggestedSyncFolder>,
    pub gdrive_credentials_configured: bool,
    pub gdrive_connected: bool,
    pub gdrive_account_email: Option<String>,
    pub last_gdrive_synced_at: Option<String>,
    pub has_pre_restore_safety_backup: bool,
    pub latest_safety_backup_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncExecutionResult {
    pub local_written: bool,
    pub gdrive_uploaded: bool,
    pub status: BackupSyncStatus,
}

fn load_sync_config_unlocked(app_data_dir: &Path) -> BackupSyncConfig {
    let path = app_data_dir.join("backup_sync_config.json");
    let Ok(raw) = fs::read_to_string(&path) else {
        return BackupSyncConfig::default();
    };
    match serde_json::from_str::<BackupSyncConfig>(&raw) {
        Ok(cfg) => cfg,
        Err(err) => {
            tauri_plugin_log::log::warn!("Corrupt backup_sync_config.json: {err}");
            preserve_corrupt_config(&path);
            BackupSyncConfig::default()
        }
    }
}

pub fn load_sync_config(app_data_dir: &Path) -> BackupSyncConfig {
    let _guard = SYNC_CONFIG_LOCK.lock();
    load_sync_config_unlocked(app_data_dir)
}

pub fn save_sync_config(app_data_dir: &Path, cfg: &BackupSyncConfig) -> Result<(), String> {
    let _guard = SYNC_CONFIG_LOCK.lock();
    let path = app_data_dir.join("backup_sync_config.json");
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    atomic_write_file(&path, json.as_bytes())
}

/// Atomically reloads, mutates, and persists `backup_sync_config.json` under lock.
pub fn update_sync_config<F>(app_data_dir: &Path, mutate: F) -> Result<BackupSyncConfig, String>
where
    F: FnOnce(&mut BackupSyncConfig),
{
    let _guard = SYNC_CONFIG_LOCK.lock();
    let mut cfg = load_sync_config_unlocked(app_data_dir);
    mutate(&mut cfg);
    let path = app_data_dir.join("backup_sync_config.json");
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    atomic_write_file(&path, json.as_bytes())?;
    Ok(cfg)
}

/// Turns automatic folder backup off before all data is cleared. The folder keeps only the latest
/// snapshots, so nearly empty ones would otherwise push out those that still hold the old data.
pub fn pause_local_sync_for_clear(app_data_dir: &Path) -> Result<(), String> {
    update_sync_config(app_data_dir, |cfg| {
        if cfg.local_sync_enabled {
            cfg.local_sync_enabled = false;
            cfg.local_paused_after_clear = true;
        }
    })
    .map(|_| ())
}

pub fn gdrive_client_credentials() -> Option<(String, String)> {
    let client_id = option_env!("STUDYNEXUS_GDRIVE_CLIENT_ID")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            std::env::var("STUDYNEXUS_GDRIVE_CLIENT_ID")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    let client_secret = option_env!("STUDYNEXUS_GDRIVE_CLIENT_SECRET")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            std::env::var("STUDYNEXUS_GDRIVE_CLIENT_SECRET")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    match (client_id, client_secret) {
        (Some(id), Some(secret)) => Some((id, secret)),
        _ => None,
    }
}

pub fn detect_suggested_sync_folders() -> Vec<SuggestedSyncFolder> {
    let mut suggestions = Vec::new();
    let mut seen_paths = std::collections::HashSet::new();

    let mut push_if_exists = |label: &str, base: PathBuf| {
        if base.is_dir() {
            let target = base.join("StudyNexus Backups");
            let key = target.to_string_lossy().to_string();
            if seen_paths.insert(key.clone()) {
                suggestions.push(SuggestedSyncFolder {
                    label: label.to_string(),
                    path: key,
                });
            }
        }
    };

    for env_key in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Ok(val) = std::env::var(env_key) {
            if !val.trim().is_empty() {
                push_if_exists("OneDrive", PathBuf::from(val));
            }
        }
    }

    if let Some(home) = dirs::home_dir() {
        push_if_exists("OneDrive", home.join("OneDrive"));
        push_if_exists("iCloud Drive", home.join("iCloudDrive"));
        push_if_exists(
            "iCloud Drive",
            home.join("Library/Mobile Documents/com~apple~CloudDocs"),
        );
        push_if_exists("Google Drive", home.join("Google Drive"));
        push_if_exists("Google Drive", home.join("My Drive"));
        push_if_exists("Dropbox", home.join("Dropbox"));
    }

    suggestions
}

fn gzip(bytes: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes)?;
    encoder.finish()
}

/// Serializes SQLite state plus optional custom themes and compresses it with gzip.
pub fn build_snapshot(
    conn: &Connection,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<Snapshot, DbError> {
    let json = backup_repo::export_backup_json_with_themes(conn, now, custom_themes, active_theme)?;
    Ok(Snapshot {
        filename: format!(
            "{UNIFIED_SNAPSHOT_PREFIX}{}{UNIFIED_SNAPSHOT_DESKTOP_SUFFIX}",
            now.format("%Y%m%d-%H%M%S")
        ),
        gz_bytes: gzip(json.as_bytes())?,
        fingerprint: snapshot_fingerprint(&json)?,
    })
}

/// Hashes the user data in a backup. Leaves out the export time and anything that changes by
/// itself when a calendar subscription refreshes, since neither is a user edit.
fn snapshot_fingerprint(json: &str) -> Result<String, DbError> {
    let mut root: serde_json::Value = serde_json::from_str(json)
        .map_err(|e| DbError::Validation(format!("failed reading backup: {e}")))?;
    if let Some(obj) = root.as_object_mut() {
        obj.remove("exportedAt");
    }
    if let Some(sources) = root
        .get_mut("calendarSources")
        .and_then(|v| v.as_array_mut())
    {
        for source in sources.iter_mut().filter_map(|s| s.as_object_mut()) {
            source.remove("lastSyncedAt");
            if source.get("sourceKind").and_then(|v| v.as_str()) == Some("url") {
                source.remove("rawIcs");
                source.remove("updatedAt");
            }
        }
    }
    Ok(URL_SAFE_NO_PAD.encode(Sha256::digest(root.to_string().as_bytes())))
}

/// Decompresses a `.json.gz` snapshot (or reads plain UTF-8 JSON if uncompressed)
/// with strict compressed (25 MB) and decompressed (50 MB) size limits.
pub fn decompress_snapshot_bytes(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_COMPRESSED_SNAPSHOT_BYTES {
        return Err(format!(
            "Snapshot exceeds maximum compressed size of {} MB.",
            MAX_COMPRESSED_SNAPSHOT_BYTES / (1024 * 1024)
        ));
    }
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let mut decoder = GzDecoder::new(bytes).take((MAX_DECOMPRESSED_SNAPSHOT_BYTES + 1) as u64);
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| format!("Failed to decompress snapshot: {e}"))?;
        if out.len() > MAX_DECOMPRESSED_SNAPSHOT_BYTES {
            return Err(format!(
                "Decompressed snapshot exceeds maximum size of {} MB.",
                MAX_DECOMPRESSED_SNAPSHOT_BYTES / (1024 * 1024)
            ));
        }
        String::from_utf8(out).map_err(|e| format!("Invalid UTF-8 snapshot: {e}"))
    } else {
        String::from_utf8(bytes.to_vec()).map_err(|e| format!("Invalid UTF-8 snapshot: {e}"))
    }
}

/// Reads the UTC time in a snapshot name: `20261218-090000` or the legacy `20261218T090000Z`.
fn snapshot_name_time(name: &str) -> Option<DateTime<Utc>> {
    let rest = name
        .strip_prefix(UNIFIED_SNAPSHOT_PREFIX)
        .or_else(|| name.strip_prefix(LEGACY_SNAPSHOT_PREFIX))?;
    let stamp = rest.get(..15)?.replace('T', "-");
    NaiveDateTime::parse_from_str(&stamp, "%Y%m%d-%H%M%S")
        .ok()
        .map(|t| t.and_utc())
}

/// Lists supported snapshots, newest first, by the time in the name (or modified time without one).
fn list_local_snapshot_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if is_supported_snapshot_name(&name) {
            let time = snapshot_name_time(&name).or_else(|| {
                let modified = entry.metadata().and_then(|m| m.modified()).ok()?;
                Some(DateTime::<Utc>::from(modified))
            });
            files.push((time, name, path));
        }
    }
    files.sort_by(|a, b| (b.0, &b.1).cmp(&(a.0, &a.1)));
    files
        .into_iter()
        .map(|(_, name, path)| (name, path))
        .collect()
}

fn safety_backup_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("backups")
}

fn list_safety_backup_files(app_data_dir: &Path) -> Vec<(String, PathBuf)> {
    let dir = safety_backup_dir(app_data_dir);
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return files;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(SAFETY_SNAPSHOT_PREFIX) && name.ends_with(SNAPSHOT_EXT) {
            files.push((name, path));
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files
}

fn build_safety_backup(
    conn: &Connection,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<Vec<u8>, DbError> {
    let json = backup_repo::export_backup_json_with_themes(conn, now, custom_themes, active_theme)?;
    Ok(gzip(json.as_bytes())?)
}

/// Writes safety backup bytes and rotates older ones, keeping the latest 5.
fn store_safety_backup(
    app_data_dir: &Path,
    gz_bytes: &[u8],
    now: DateTime<Utc>,
) -> Result<PathBuf, String> {
    let dir = safety_backup_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create safety backup folder: {e}"))?;
    // Two backups in the same second must not overwrite each other, and the later one must sort
    // first, so move to the next free second.
    let mut stamp = now;
    let (filename, target) = loop {
        let filename = format!(
            "{SAFETY_SNAPSHOT_PREFIX}{}{SNAPSHOT_EXT}",
            stamp.format("%Y%m%d-%H%M%S")
        );
        let target = dir.join(&filename);
        if !target.exists() {
            break (filename, target);
        }
        stamp += chrono::Duration::seconds(1);
    };
    let tmp = dir.join(format!(".{filename}.tmp"));
    fs::write(&tmp, gz_bytes).map_err(|e| format!("Failed to write safety backup: {e}"))?;
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed to finalize safety backup: {e}")
    })?;

    for (_name, old_path) in list_safety_backup_files(app_data_dir)
        .into_iter()
        .skip(SAFETY_ROTATION_KEEP)
    {
        let _ = fs::remove_file(old_path);
    }
    Ok(target)
}

/// Writes a compressed safety snapshot of the current data before it is wiped,
/// rotating older safety backups to keep the latest 5.
pub fn write_pre_restore_safety_backup(
    app_data_dir: &Path,
    conn: &Connection,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<PathBuf, String> {
    let gz_bytes = build_safety_backup(conn, now, custom_themes, active_theme)
        .map_err(|e| format!("Failed to build pre-restore safety backup: {e}"))?;
    store_safety_backup(app_data_dir, &gz_bytes, now)
}

/// Imports a backup. For `Replace`, the current data is saved as a safety backup first.
///
/// The safety file is written only once the import has succeeded, just before it is committed.
/// A bad file therefore cannot rotate out good safety backups, and nothing is replaced unless
/// the safety backup is on disk.
pub fn import_with_safety_backup(
    app_data_dir: &Path,
    conn: &mut Connection,
    raw_json: &str,
    mode: ImportMode,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<BackupImportSummary, DbError> {
    if mode != ImportMode::Replace {
        return backup_repo::import_backup_json(conn, raw_json, mode, now);
    }
    let gz_bytes = build_safety_backup(conn, now, custom_themes, active_theme)?;
    backup_repo::import_backup_json_guarded(conn, raw_json, mode, now, &mut || {
        store_safety_backup(app_data_dir, &gz_bytes, now)
            .map(|_| ())
            .map_err(|e| DbError::Io(std::io::Error::other(e)))
    })
}

/// Restores the newest safety backup, saving the current data as a new one so the undo can itself
/// be undone. Returns the restored JSON too, for its themes.
pub fn undo_last_replace(
    app_data_dir: &Path,
    conn: &mut Connection,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<(String, BackupImportSummary), DbError> {
    let (_name, raw_json) = read_latest_safety_backup_json(app_data_dir)
        .map_err(|e| DbError::Io(std::io::Error::other(e)))?;
    let summary = import_with_safety_backup(
        app_data_dir,
        conn,
        &raw_json,
        ImportMode::Replace,
        now,
        custom_themes,
        active_theme,
    )?;
    Ok((raw_json, summary))
}

/// Reads and decompresses the newest pre-restore safety backup.
pub fn read_latest_safety_backup_json(app_data_dir: &Path) -> Result<(String, String), String> {
    let files = list_safety_backup_files(app_data_dir);
    let (name, path) = files
        .first()
        .ok_or_else(|| "No pre-restore safety backup found.".to_string())?;
    let bytes = fs::read(path).map_err(|e| format!("Failed to read safety backup: {e}"))?;
    let json = decompress_snapshot_bytes(&bytes)?;
    Ok((name.clone(), json))
}

fn latest_safety_backup_info(app_data_dir: &Path) -> (bool, Option<String>) {
    let files = list_safety_backup_files(app_data_dir);
    let Some((name, path)) = files.first() else {
        return (false, None);
    };
    let modified = fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .map(|st| DateTime::<Utc>::from(st).to_rfc3339())
        .or_else(|| Some(name.clone()));
    (true, modified)
}

/// Writes a compressed snapshot into `sync_dir` and rotates old Desktop snapshots, keeping the
/// latest 7. Never deletes the file just written, nor Android or unrecognized snapshots.
pub fn write_local_snapshot_and_rotate(
    sync_dir: &Path,
    filename: &str,
    gz_bytes: &[u8],
) -> Result<PathBuf, String> {
    if !sync_dir.is_absolute() {
        return Err("Local sync folder must be an absolute path.".to_string());
    }
    if let Ok(meta) = fs::symlink_metadata(sync_dir) {
        if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
            return Err("Refusing to write to a symlink or non-directory sync path.".to_string());
        }
    }
    fs::create_dir_all(sync_dir).map_err(|e| format!("Failed to create sync folder: {e}"))?;
    let target_path = sync_dir.join(filename);
    let tmp_path = sync_dir.join(format!(".{filename}.tmp"));
    fs::write(&tmp_path, gz_bytes).map_err(|e| format!("Failed to write snapshot: {e}"))?;
    fs::rename(&tmp_path, &target_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize snapshot: {e}")
    })?;

    let older = list_local_snapshot_files(sync_dir)
        .into_iter()
        .filter(|(name, _)| name != filename && snapshot_device_type(name) == "Desktop")
        .skip(LOCAL_ROTATION_KEEP - 1);
    for (_name, old_path) in older {
        let _ = fs::remove_file(old_path);
    }
    Ok(target_path)
}

/// Writes `snapshot` to the local folder and remembers what was saved.
pub fn save_local_snapshot(
    app_data_dir: &Path,
    sync_dir: &Path,
    snapshot: &Snapshot,
) -> Result<(), String> {
    write_local_snapshot_and_rotate(sync_dir, &snapshot.filename, &snapshot.gz_bytes)?;
    update_sync_config(app_data_dir, |cfg| {
        cfg.last_local_synced_at = Some(Utc::now().to_rfc3339());
        cfg.last_local_fingerprint = Some(snapshot.fingerprint.clone());
        cfg.last_local_snapshot_name = Some(snapshot.filename.clone());
    })
    .map(|_| ())
}

/// Uploads `snapshot` to Google Drive and remembers what was saved.
pub async fn save_gdrive_snapshot(app_data_dir: &Path, snapshot: &Snapshot) -> Result<(), String> {
    upload_snapshot_to_gdrive(app_data_dir, &snapshot.filename, &snapshot.gz_bytes).await?;
    update_sync_config(app_data_dir, |cfg| {
        cfg.last_gdrive_synced_at = Some(Utc::now().to_rfc3339());
        cfg.last_gdrive_fingerprint = Some(snapshot.fingerprint.clone());
    })
    .map(|_| ())
}

/// Reads and decompresses the newest snapshot JSON from `sync_dir`.
pub fn read_latest_local_snapshot_json(sync_dir: &Path) -> Result<String, String> {
    let files = list_local_snapshot_files(sync_dir);
    let (_, latest_path) = files
        .first()
        .ok_or_else(|| "No StudyNexus snapshots found in the selected local folder.".to_string())?;
    let meta = fs::symlink_metadata(latest_path)
        .map_err(|e| format!("Failed to inspect snapshot: {e}"))?;
    if !meta.file_type().is_file() {
        return Err("Refusing to read non-regular snapshot file.".to_string());
    }
    if meta.len() > MAX_COMPRESSED_SNAPSHOT_BYTES as u64 {
        return Err(format!(
            "Snapshot exceeds maximum compressed size of {} MB.",
            MAX_COMPRESSED_SNAPSHOT_BYTES / (1024 * 1024)
        ));
    }
    let bytes = fs::read(latest_path).map_err(|e| format!("Failed to read snapshot: {e}"))?;
    decompress_snapshot_bytes(&bytes)
}

/// Restores the newest snapshot from `sync_dir` using explicit `mode` (`Merge` or `Replace`).
pub fn restore_latest_local_snapshot(
    conn: &mut Connection,
    sync_dir: &Path,
    mode: ImportMode,
) -> Result<BackupImportSummary, String> {
    let raw_json = read_latest_local_snapshot_json(sync_dir)?;
    backup_repo::import_backup_json(conn, &raw_json, mode, Utc::now()).map_err(|e| e.to_string())
}

pub fn build_sync_status(app_data_dir: &Path) -> BackupSyncStatus {
    let cfg = load_sync_config(app_data_dir);
    let local_snapshot_count = cfg
        .local_sync_dir
        .as_deref()
        .map(Path::new)
        .map(|p| list_local_snapshot_files(p).len())
        .unwrap_or(0);
    let (has_pre_restore_safety_backup, latest_safety_backup_at) =
        latest_safety_backup_info(app_data_dir);
    BackupSyncStatus {
        local_sync_enabled: cfg.local_sync_enabled,
        local_paused_after_clear: cfg.local_paused_after_clear,
        local_sync_dir: cfg.local_sync_dir,
        last_local_synced_at: cfg.last_local_synced_at,
        local_snapshot_count,
        suggested_folders: detect_suggested_sync_folders(),
        gdrive_credentials_configured: gdrive_client_credentials().is_some(),
        gdrive_connected: cfg.gdrive_connected,
        gdrive_account_email: cfg.gdrive_account_email,
        last_gdrive_synced_at: cfg.last_gdrive_synced_at,
        has_pre_restore_safety_backup,
        latest_safety_backup_at,
    }
}

fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn save_refresh_token(token: &str) -> Result<(), String> {
    keyring_entry()?
        .set_password(token)
        .map_err(|e| format!("OS keychain error saving refresh token: {e}"))
}

/// Why the saved Google Drive sign-in could not be read.
#[derive(Debug)]
pub(crate) enum RefreshTokenError {
    /// The keychain works but holds no token, so the user has to reconnect.
    Missing,
    /// The keychain could not be read (locked, denied, unavailable). The token may still be there.
    Unavailable(String),
}

impl From<keyring::Error> for RefreshTokenError {
    fn from(err: keyring::Error) -> Self {
        match err {
            keyring::Error::NoEntry => Self::Missing,
            other => Self::Unavailable(other.to_string()),
        }
    }
}

pub(crate) fn load_refresh_token() -> Result<String, RefreshTokenError> {
    Ok(keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)?.get_password()?)
}

/// Disconnects Google Drive only if the token is really gone, and returns the message to show.
fn handle_refresh_token_error(app_data_dir: &Path, err: RefreshTokenError) -> String {
    match err {
        RefreshTokenError::Missing => {
            mark_gdrive_disconnected(app_data_dir);
            "Google Drive sign-in was not found on this device. Please reconnect Google Drive."
                .to_string()
        }
        RefreshTokenError::Unavailable(detail) => {
            format!("Could not read the Google Drive sign-in from the system keychain: {detail}")
        }
    }
}

pub fn clear_refresh_token() {
    if let Ok(entry) = keyring_entry() {
        let _ = entry.delete_credential();
    }
}

pub fn open_url_in_os(url: &str) -> Result<(), String> {
    let parsed = Url::parse(url.trim()).map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http:// and https:// URLs can be opened externally.".to_string());
    }
    let clean = parsed.as_str();
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        extern "system" {
            fn ShellExecuteW(
                hwnd: isize,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }
        let op: Vec<u16> = std::ffi::OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = std::ffi::OsStr::new(clean)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let res = unsafe {
            ShellExecuteW(
                0,
                op.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if res <= 32 {
            return Err(format!(
                "Failed to open URL in browser (ShellExecuteW code {res})"
            ));
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(clean)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(clean)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[derive(Deserialize)]
struct OAuthTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct DriveAboutResponse {
    user: Option<DriveUser>,
}

#[derive(Deserialize)]
struct DriveUser {
    #[serde(rename = "emailAddress")]
    email_address: Option<String>,
}

#[derive(Deserialize)]
struct DriveFileListResponse {
    files: Vec<DriveFileItem>,
}

#[derive(Deserialize)]
struct DriveFileItem {
    id: String,
    name: String,
    #[serde(rename = "modifiedTime")]
    modified_time: Option<String>,
    #[serde(default)]
    size: Option<serde_json::Value>,
}

/// Parses Google Drive `files(id,name,modifiedTime,size)` JSON into sorted snapshot metadata.
pub fn parse_gdrive_snapshot_list(bytes: &[u8]) -> Result<Vec<GdriveSnapshotInfo>, String> {
    let parsed = serde_json::from_slice::<DriveFileListResponse>(bytes)
        .map_err(|e| format!("Invalid Google Drive file list: {e}"))?;
    let snapshots = parsed
        .files
        .into_iter()
        .filter(|f| is_supported_snapshot_name(&f.name))
        .map(|f| {
            let size_bytes = match f.size {
                Some(serde_json::Value::Number(n)) => n.as_u64(),
                Some(serde_json::Value::String(s)) => s.parse::<u64>().ok(),
                _ => None,
            };
            let device_type = snapshot_device_type(&f.name).to_string();
            GdriveSnapshotInfo {
                id: f.id,
                name: f.name,
                modified_time: f.modified_time,
                size_bytes,
                device_type,
            }
        })
        .collect();
    Ok(snapshots)
}

fn build_http_client(read_timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(read_timeout_secs))
        .build()
        .map_err(|e| e.to_string())
}

pub(crate) fn clear_gdrive_auth_state(app_data_dir: &Path) {
    clear_refresh_token();
    mark_gdrive_disconnected(app_data_dir);
}

fn mark_gdrive_disconnected(app_data_dir: &Path) {
    let mut cfg = load_sync_config(app_data_dir);
    if cfg.gdrive_connected || cfg.gdrive_account_email.is_some() {
        cfg.gdrive_connected = false;
        cfg.gdrive_account_email = None;
        let _ = save_sync_config(app_data_dir, &cfg);
    }
}

fn is_auth_revoked_response(status: reqwest::StatusCode, body: &str) -> bool {
    status == reqwest::StatusCode::UNAUTHORIZED
        || (status == reqwest::StatusCode::BAD_REQUEST && body.contains("invalid_grant"))
}

async fn exchange_auth_code(
    client: &reqwest::Client,
    client_id: &str,
    client_secret: &str,
    code: &str,
    code_verifier: &str,
    redirect_uri: &str,
) -> Result<OAuthTokenResponse, String> {
    let body = form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("client_secret", client_secret)
        .append_pair("code", code)
        .append_pair("code_verifier", code_verifier)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("grant_type", "authorization_code")
        .finish();

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Token request failed: {e}"))?;

    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = String::from_utf8_lossy(&bytes);
        return Err(format!(
            "Google OAuth token exchange failed ({status}): {msg}"
        ));
    }
    serde_json::from_slice::<OAuthTokenResponse>(&bytes)
        .map_err(|e| format!("Invalid OAuth token JSON: {e}"))
}

async fn refresh_access_token(
    app_data_dir: &Path,
    client: &reqwest::Client,
    client_id: &str,
    client_secret: &str,
    refresh_token: &str,
) -> Result<String, String> {
    let body = form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("client_secret", client_secret)
        .append_pair("refresh_token", refresh_token)
        .append_pair("grant_type", "refresh_token")
        .finish();

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Token refresh failed: {e}"))?;

    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = String::from_utf8_lossy(&bytes);
        if is_auth_revoked_response(status, &msg) {
            clear_gdrive_auth_state(app_data_dir);
            return Err(
                "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
                    .to_string(),
            );
        }
        return Err(format!("Google Drive session expired ({status}): {msg}"));
    }
    let parsed = serde_json::from_slice::<OAuthTokenResponse>(&bytes)
        .map_err(|e| format!("Invalid OAuth refresh JSON: {e}"))?;
    Ok(parsed.access_token)
}

async fn fetch_gdrive_user_email(client: &reqwest::Client, access_token: &str) -> Option<String> {
    let resp = client
        .get("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    serde_json::from_slice::<DriveAboutResponse>(&bytes)
        .ok()
        .and_then(|a| a.user)
        .and_then(|u| u.email_address)
}

/// Runs desktop OAuth 2.0 PKCE with a temporary `127.0.0.1` loopback listener,
/// stores the refresh token in the OS keychain, and updates `backup_sync_config.json`.
pub async fn connect_google_drive(app_data_dir: &Path) -> Result<BackupSyncStatus, String> {
    let (client_id, client_secret) = gdrive_client_credentials().ok_or_else(|| {
        "Google Drive OAuth credentials are not configured in this build.".to_string()
    })?;

    let mut verifier_bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut verifier_bytes);
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);

    let mut state_bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut state_bytes);
    let expected_state = URL_SAFE_NO_PAD.encode(state_bytes);

    let challenge_digest = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_digest);

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to start OAuth loopback listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let mut auth_url =
        Url::parse("https://accounts.google.com/o/oauth2/v2/auth").map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", GDRIVE_SCOPE)
        .append_pair("code_challenge", &code_challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &expected_state)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");

    open_url_in_os(auth_url.as_str())?;

    let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
    let mut callback_result: Option<(tokio::net::TcpStream, Url)> = None;

    while tokio::time::Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        let (mut stream, _) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| "Google Drive sign-in timed out after 3 minutes.".to_string())?
            .map_err(|e| format!("Loopback connection error: {e}"))?;

        let mut request_line = String::new();
        {
            use tokio::io::AsyncReadExt;
            let mut limited = BufReader::new((&mut stream).take(8192));
            let read_res = tokio::time::timeout(
                Duration::from_secs(10),
                limited.read_line(&mut request_line),
            )
            .await;
            if !matches!(read_res, Ok(Ok(n)) if n > 0) {
                continue;
            }
        }

        let raw_target = request_line.split_whitespace().nth(1).unwrap_or("/");
        let Ok(parsed_url) = Url::parse(&format!("http://127.0.0.1:{port}{raw_target}")) else {
            continue;
        };
        if parsed_url.path() != "/callback" {
            let _ = stream
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await;
            continue;
        }
        callback_result = Some((stream, parsed_url));
        break;
    }

    let (mut stream, callback_url) = callback_result
        .ok_or_else(|| "Google Drive sign-in timed out waiting for OAuth callback.".to_string())?;

    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    let mut oauth_error: Option<String> = None;
    for (k, v) in callback_url.query_pairs() {
        match k.as_ref() {
            "code" => code = Some(v.into_owned()),
            "state" => state = Some(v.into_owned()),
            "error" => oauth_error = Some(v.into_owned()),
            _ => {}
        }
    }

    let html_ok = "<!doctype html><html><body style=\"font-family:system-ui,sans-serif;background:#161615;color:#ECEAE4;padding:48px;text-align:center\"><h2>StudyNexus Connected</h2><p>Google Drive (appData) authorization succeeded. You can close this browser tab and return to StudyNexus.</p></body></html>";
    let html_err = "<!doctype html><html><body style=\"font-family:system-ui,sans-serif;background:#161615;color:#ECEAE4;padding:48px;text-align:center\"><h2>Authorization Cancelled</h2><p>You can close this tab and try again from StudyNexus Settings.</p></body></html>";

    if let Some(err_name) = oauth_error {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html_err}",
            html_err.len()
        );
        let _ = stream.write_all(resp.as_bytes()).await;
        return Err(format!("Google sign-in returned error: {err_name}"));
    }

    let state_matches = state.as_deref().is_some_and(|s| {
        let a = s.as_bytes();
        let b = expected_state.as_bytes();
        if a.len() != b.len() {
            return false;
        }
        let mut diff = 0_u8;
        for (x, y) in a.iter().zip(b.iter()) {
            diff |= x ^ y;
        }
        diff == 0
    });
    if !state_matches {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html_err}",
            html_err.len()
        );
        let _ = stream.write_all(resp.as_bytes()).await;
        return Err("OAuth state mismatch; please retry sign-in.".to_string());
    }

    let auth_code = code.ok_or_else(|| "Missing OAuth authorization code".to_string())?;
    let resp_http = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html_ok}",
        html_ok.len()
    );
    let _ = stream.write_all(resp_http.as_bytes()).await;
    drop(listener);

    let client = build_http_client(20)?;

    let token_res = exchange_auth_code(
        &client,
        &client_id,
        &client_secret,
        &auth_code,
        &code_verifier,
        &redirect_uri,
    )
    .await?;

    let refresh_token = token_res.refresh_token.ok_or_else(|| {
        "Google did not return a refresh token. Revoke StudyNexus access in your Google Account and reconnect.".to_string()
    })?;
    save_refresh_token(&refresh_token)?;

    let email = fetch_gdrive_user_email(&client, &token_res.access_token).await;
    let mut cfg = load_sync_config(app_data_dir);
    cfg.gdrive_connected = true;
    cfg.gdrive_account_email = email;
    // This may be a different account, which has none of the earlier snapshots.
    cfg.last_daily_gdrive_date = None;
    cfg.last_gdrive_fingerprint = None;
    save_sync_config(app_data_dir, &cfg)?;

    Ok(build_sync_status(app_data_dir))
}

fn validate_gdrive_file_id(id: &str) -> Result<&str, String> {
    if !id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        Ok(id)
    } else {
        Err("Invalid Google Drive file identifier.".to_string())
    }
}

/// Best-effort revocation of a Google OAuth refresh token on disconnect.
pub async fn revoke_refresh_token(refresh_token: &str) {
    let Ok(client) = build_http_client(5) else {
        return;
    };
    let body = form_urlencoded::Serializer::new(String::new())
        .append_pair("token", refresh_token)
        .finish();
    let _ = tokio::time::timeout(
        Duration::from_secs(5),
        client
            .post("https://oauth2.googleapis.com/revoke")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body)
            .send(),
    )
    .await;
}

/// Uploads a compressed snapshot to the hidden `appDataFolder` on Google Drive
/// and prunes older snapshots beyond the latest 7.
async fn upload_snapshot_to_gdrive(
    app_data_dir: &Path,
    filename: &str,
    gz_bytes: &[u8],
) -> Result<(), String> {
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured.".to_string())?;
    let refresh_token =
        load_refresh_token().map_err(|e| handle_refresh_token_error(app_data_dir, e))?;

    let client = build_http_client(25)?;
    let access_token = refresh_access_token(
        app_data_dir,
        &client,
        &client_id,
        &client_secret,
        &refresh_token,
    )
    .await?;

    let boundary = "studynexus_appdata_boundary_7f9a";
    let metadata_json = serde_json::json!({
        "name": filename,
        "parents": ["appDataFolder"]
    })
    .to_string();

    let mut body = Vec::with_capacity(metadata_json.len() + gz_bytes.len() + 256);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata_json}\r\n--{boundary}\r\nContent-Type: application/gzip\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(gz_bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let upload_resp = client
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        .bearer_auth(&access_token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Google Drive upload failed: {e}"))?;

    let status = upload_resp.status();
    if !status.is_success() {
        let msg = upload_resp.text().await.unwrap_or_default();
        if is_auth_revoked_response(status, &msg) {
            clear_gdrive_auth_state(app_data_dir);
            return Err(
                "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
                    .to_string(),
            );
        }
        return Err(format!("Google Drive upload error ({status}): {msg}"));
    }

    // Rotate Desktop-owned remote snapshots inside appDataFolder, keeping latest 7 Desktop files.
    // Never prunes Android (`*-android.*`) snapshots.
    if let Ok(list_resp) = client
        .get("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&orderBy=modifiedTime%20desc&pageSize=30")
        .bearer_auth(&access_token)
        .send()
        .await
    {
        if list_resp.status().is_success() {
            if let Ok(bytes) = list_resp.bytes().await {
                if let Ok(snapshots) = parse_gdrive_snapshot_list(&bytes) {
                    for old_id in select_desktop_gdrive_prune_ids(&snapshots, LOCAL_ROTATION_KEEP) {
                        let _ = client
                            .delete(format!(
                                "https://www.googleapis.com/drive/v3/files/{old_id}"
                            ))
                            .bearer_auth(&access_token)
                            .send()
                            .await;
                    }
                }
            }
        }
    }

    Ok(())
}

/// Lists recent StudyNexus snapshots stored in Google Drive `appDataFolder`.
pub async fn list_gdrive_snapshots(app_data_dir: &Path) -> Result<Vec<GdriveSnapshotInfo>, String> {
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured.".to_string())?;
    let refresh_token =
        load_refresh_token().map_err(|e| handle_refresh_token_error(app_data_dir, e))?;

    let client = build_http_client(25)?;
    let access_token = refresh_access_token(
        app_data_dir,
        &client,
        &client_id,
        &client_secret,
        &refresh_token,
    )
    .await?;

    let list_resp = client
        .get("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&orderBy=modifiedTime%20desc&pageSize=15&fields=files(id,name,modifiedTime,size)")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| format!("Failed to list Google Drive backups: {e}"))?;

    let status = list_resp.status();
    let bytes = list_resp.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = String::from_utf8_lossy(&bytes);
        if is_auth_revoked_response(status, &msg) {
            clear_gdrive_auth_state(app_data_dir);
            return Err(
                "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
                    .to_string(),
            );
        }
        return Err(format!("Google Drive list error ({status}): {msg}"));
    }

    parse_gdrive_snapshot_list(&bytes)
}

/// Downloads a specific (or latest) snapshot JSON from Google Drive `appDataFolder` without mutating SQLite.
pub async fn download_gdrive_snapshot_json(
    app_data_dir: &Path,
    file_id: Option<&str>,
) -> Result<(String, String), String> {
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured.".to_string())?;
    let refresh_token =
        load_refresh_token().map_err(|e| handle_refresh_token_error(app_data_dir, e))?;

    let client = build_http_client(25)?;
    let access_token = refresh_access_token(
        app_data_dir,
        &client,
        &client_id,
        &client_secret,
        &refresh_token,
    )
    .await?;

    let (target_id, target_name) = match file_id {
        Some(id) if !id.trim().is_empty() => {
            (validate_gdrive_file_id(id.trim())?.to_string(), None)
        }
        _ => {
            let list_resp = client
                .get("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&orderBy=modifiedTime%20desc&pageSize=10&fields=files(id,name,modifiedTime,size)")
                .bearer_auth(&access_token)
                .send()
                .await
                .map_err(|e| format!("Failed to list Google Drive backups: {e}"))?;

            let status = list_resp.status();
            let bytes = list_resp.bytes().await.map_err(|e| e.to_string())?;
            if !status.is_success() {
                let msg = String::from_utf8_lossy(&bytes);
                if is_auth_revoked_response(status, &msg) {
                    clear_gdrive_auth_state(app_data_dir);
                    return Err(
                        "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
                            .to_string(),
                    );
                }
                return Err(format!("Google Drive list error ({status}): {msg}"));
            }

            let latest = parse_gdrive_snapshot_list(&bytes)?
                .into_iter()
                .next()
                .ok_or_else(|| {
                    "No StudyNexus backup snapshots found in Google Drive.".to_string()
                })?;
            (latest.id, Some(latest.name))
        }
    };

    let mut dl_resp = client
        .get(format!(
            "https://www.googleapis.com/drive/v3/files/{target_id}?alt=media"
        ))
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| format!("Failed to download Google Drive snapshot: {e}"))?;

    let dl_status = dl_resp.status();
    if let Some(len) = dl_resp.content_length() {
        if len > MAX_COMPRESSED_SNAPSHOT_BYTES as u64 {
            return Err(format!(
                "Google Drive snapshot exceeds maximum size of {} MB.",
                MAX_COMPRESSED_SNAPSHOT_BYTES / (1024 * 1024)
            ));
        }
    }
    let mut dl_bytes = Vec::new();
    while let Some(chunk) = dl_resp.chunk().await.map_err(|e| e.to_string())? {
        if dl_bytes.len().saturating_add(chunk.len()) > MAX_COMPRESSED_SNAPSHOT_BYTES {
            return Err(format!(
                "Google Drive snapshot exceeds maximum size of {} MB.",
                MAX_COMPRESSED_SNAPSHOT_BYTES / (1024 * 1024)
            ));
        }
        dl_bytes.extend_from_slice(&chunk);
    }
    if !dl_status.is_success() {
        let msg = String::from_utf8_lossy(&dl_bytes);
        if is_auth_revoked_response(dl_status, &msg) {
            clear_gdrive_auth_state(app_data_dir);
            return Err(
                "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
                    .to_string(),
            );
        }
        return Err(format!("Google Drive download error ({dl_status}): {msg}"));
    }

    let json = decompress_snapshot_bytes(&dl_bytes)?;
    Ok((target_name.unwrap_or(target_id), json))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn connected_config(dir: &Path) {
        let cfg = BackupSyncConfig {
            gdrive_connected: true,
            gdrive_account_email: Some("student@example.com".into()),
            ..Default::default()
        };
        save_sync_config(dir, &cfg).unwrap();
    }

    #[test]
    fn unreadable_keychain_keeps_google_drive_connected() {
        let tmp = tempfile::tempdir().unwrap();
        connected_config(tmp.path());
        let err = keyring::Error::NoStorageAccess("keychain is locked".into());

        let msg = handle_refresh_token_error(tmp.path(), err.into());

        assert!(msg.contains("system keychain"));
        assert!(load_sync_config(tmp.path()).gdrive_connected);
    }

    #[test]
    fn missing_token_disconnects_google_drive() {
        let tmp = tempfile::tempdir().unwrap();
        connected_config(tmp.path());

        let msg = handle_refresh_token_error(tmp.path(), keyring::Error::NoEntry.into());

        assert!(msg.contains("reconnect"));
        let cfg = load_sync_config(tmp.path());
        assert!(!cfg.gdrive_connected);
        assert_eq!(cfg.gdrive_account_email, None);
    }
}
