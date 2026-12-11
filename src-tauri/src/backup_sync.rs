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
use chrono::{DateTime, Utc};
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

const SNAPSHOT_PREFIX: &str = "studynexus-snapshot-";
const SNAPSHOT_EXT: &str = ".json.gz";
const LOCAL_ROTATION_KEEP: usize = 7;
const GDRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
const KEYRING_SERVICE: &str = "com.studynexus.desktop";
const KEYRING_USER: &str = "gdrive_refresh_token";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSyncConfig {
    #[serde(default)]
    pub local_sync_enabled: bool,
    #[serde(default)]
    pub local_sync_dir: Option<String>,
    #[serde(default)]
    pub last_local_synced_at: Option<String>,
    #[serde(default)]
    pub gdrive_connected: bool,
    #[serde(default)]
    pub gdrive_account_email: Option<String>,
    #[serde(default)]
    pub last_gdrive_synced_at: Option<String>,
    #[serde(default)]
    pub last_daily_auto_sync_date: Option<String>,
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
    pub last_local_synced_at: Option<String>,
    pub local_snapshot_count: usize,
    pub suggested_folders: Vec<SuggestedSyncFolder>,
    pub gdrive_credentials_configured: bool,
    pub gdrive_connected: bool,
    pub gdrive_account_email: Option<String>,
    pub last_gdrive_synced_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncExecutionResult {
    pub local_written: bool,
    pub gdrive_uploaded: bool,
    pub status: BackupSyncStatus,
}

pub fn load_sync_config(app_data_dir: &Path) -> BackupSyncConfig {
    let path = app_data_dir.join("backup_sync_config.json");
    let Ok(raw) = fs::read_to_string(&path) else {
        return BackupSyncConfig::default();
    };
    serde_json::from_str::<BackupSyncConfig>(&raw).unwrap_or_default()
}

pub fn save_sync_config(app_data_dir: &Path, cfg: &BackupSyncConfig) -> Result<(), String> {
    fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    let path = app_data_dir.join("backup_sync_config.json");
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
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

/// Serializes SQLite state via `backup_repo::export_backup_json` and compresses it with gzip.
pub fn build_compressed_snapshot(
    conn: &Connection,
    now: DateTime<Utc>,
) -> Result<(String, Vec<u8>), DbError> {
    build_compressed_snapshot_with_themes(conn, now, None, None)
}

/// Serializes SQLite state plus optional custom themes and compresses it with gzip.
pub fn build_compressed_snapshot_with_themes(
    conn: &Connection,
    now: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<(String, Vec<u8>), DbError> {
    let json =
        backup_repo::export_backup_json_with_themes(conn, now, custom_themes, active_theme)?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(json.as_bytes())?;
    let gz_bytes = encoder.finish()?;
    let filename = format!(
        "{SNAPSHOT_PREFIX}{}{SNAPSHOT_EXT}",
        now.format("%Y%m%dT%H%M%SZ")
    );
    Ok((filename, gz_bytes))
}

/// Decompresses a `.json.gz` snapshot (or reads plain UTF-8 JSON if uncompressed).
pub fn decompress_snapshot_bytes(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let mut decoder = GzDecoder::new(bytes);
        let mut out = String::new();
        decoder
            .read_to_string(&mut out)
            .map_err(|e| format!("Failed to decompress snapshot: {e}"))?;
        Ok(out)
    } else {
        String::from_utf8(bytes.to_vec()).map_err(|e| format!("Invalid UTF-8 snapshot: {e}"))
    }
}

fn list_local_snapshot_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return files;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(SNAPSHOT_PREFIX) && name.ends_with(SNAPSHOT_EXT) {
            files.push((name, path));
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files
}

/// Writes a compressed snapshot into `sync_dir` and rotates old snapshots, keeping the latest 7.
pub fn write_local_snapshot_and_rotate(
    sync_dir: &Path,
    filename: &str,
    gz_bytes: &[u8],
) -> Result<PathBuf, String> {
    fs::create_dir_all(sync_dir).map_err(|e| format!("Failed to create sync folder: {e}"))?;
    let target_path = sync_dir.join(filename);
    let tmp_path = sync_dir.join(format!(".{filename}.tmp"));
    fs::write(&tmp_path, gz_bytes).map_err(|e| format!("Failed to write snapshot: {e}"))?;
    fs::rename(&tmp_path, &target_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize snapshot: {e}")
    })?;

    let all = list_local_snapshot_files(sync_dir);
    for (_name, old_path) in all.into_iter().skip(LOCAL_ROTATION_KEEP) {
        let _ = fs::remove_file(old_path);
    }
    Ok(target_path)
}

/// Reads and decompresses the newest snapshot JSON from `sync_dir`.
pub fn read_latest_local_snapshot_json(sync_dir: &Path) -> Result<String, String> {
    let files = list_local_snapshot_files(sync_dir);
    let (_, latest_path) = files
        .first()
        .ok_or_else(|| "No StudyNexus snapshots found in the selected local folder.".to_string())?;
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
    BackupSyncStatus {
        local_sync_enabled: cfg.local_sync_enabled,
        local_sync_dir: cfg.local_sync_dir,
        last_local_synced_at: cfg.last_local_synced_at,
        local_snapshot_count,
        suggested_folders: detect_suggested_sync_folders(),
        gdrive_credentials_configured: gdrive_client_credentials().is_some(),
        gdrive_connected: cfg.gdrive_connected,
        gdrive_account_email: cfg.gdrive_account_email,
        last_gdrive_synced_at: cfg.last_gdrive_synced_at,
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

fn load_refresh_token() -> Result<String, String> {
    keyring_entry()?
        .get_password()
        .map_err(|e| format!("OS keychain error reading refresh token: {e}"))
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
    let status = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", clean])
        .spawn();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(clean).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open").arg(clean).spawn();
    status.map(|_| ()).map_err(|e| e.to_string())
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
        return Err(format!("Google OAuth token exchange failed ({status}): {msg}"));
    }
    serde_json::from_slice::<OAuthTokenResponse>(&bytes)
        .map_err(|e| format!("Invalid OAuth token JSON: {e}"))
}

async fn refresh_access_token(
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
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured in this build.".to_string())?;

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

    let mut auth_url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|e| e.to_string())?;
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

    let (mut stream, _) = tokio::time::timeout(Duration::from_secs(180), listener.accept())
        .await
        .map_err(|_| "Google Drive sign-in timed out after 3 minutes.".to_string())?
        .map_err(|e| format!("Loopback connection error: {e}"))?;

    let mut reader = BufReader::new(&mut stream);
    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .await
        .map_err(|e| e.to_string())?;

    let raw_target = request_line.split_whitespace().nth(1).unwrap_or("/");
    let callback_url = Url::parse(&format!("http://127.0.0.1:{port}{raw_target}"))
        .map_err(|_| "Invalid OAuth callback URL".to_string())?;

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

    if state.as_deref() != Some(expected_state.as_str()) {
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

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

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
    save_sync_config(app_data_dir, &cfg)?;

    Ok(build_sync_status(app_data_dir))
}

/// Uploads a compressed snapshot to the hidden `appDataFolder` on Google Drive
/// and prunes older snapshots beyond the latest 7.
pub async fn upload_snapshot_to_gdrive(
    app_data_dir: &Path,
    filename: &str,
    gz_bytes: &[u8],
) -> Result<(), String> {
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured.".to_string())?;
    let refresh_token = load_refresh_token()?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let access_token =
        refresh_access_token(&client, &client_id, &client_secret, &refresh_token).await?;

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
        return Err(format!("Google Drive upload error ({status}): {msg}"));
    }

    // Rotate remote snapshots inside appDataFolder, keeping latest 7.
    if let Ok(list_resp) = client
        .get("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&orderBy=createdTime%20desc&pageSize=30")
        .bearer_auth(&access_token)
        .send()
        .await
    {
        if list_resp.status().is_success() {
            if let Ok(bytes) = list_resp.bytes().await {
                if let Ok(parsed) = serde_json::from_slice::<DriveFileListResponse>(&bytes) {
                    let snapshots: Vec<DriveFileItem> = parsed
                        .files
                        .into_iter()
                        .filter(|f| f.name.starts_with(SNAPSHOT_PREFIX))
                        .collect();
                    for old in snapshots.into_iter().skip(LOCAL_ROTATION_KEEP) {
                        let _ = client
                            .delete(format!("https://www.googleapis.com/drive/v3/files/{}", old.id))
                            .bearer_auth(&access_token)
                            .send()
                            .await;
                    }
                }
            }
        }
    }

    let mut cfg = load_sync_config(app_data_dir);
    cfg.last_gdrive_synced_at = Some(Utc::now().to_rfc3339());
    save_sync_config(app_data_dir, &cfg)?;
    Ok(())
}

/// Downloads the latest snapshot JSON from Google Drive `appDataFolder` without mutating SQLite.
pub async fn download_latest_gdrive_snapshot_json() -> Result<String, String> {
    let (client_id, client_secret) = gdrive_client_credentials()
        .ok_or_else(|| "Google Drive OAuth credentials are not configured.".to_string())?;
    let refresh_token = load_refresh_token()?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let access_token =
        refresh_access_token(&client, &client_id, &client_secret, &refresh_token).await?;

    let list_resp = client
        .get("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&orderBy=createdTime%20desc&pageSize=20")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| format!("Failed to list Google Drive backups: {e}"))?;

    let status = list_resp.status();
    let bytes = list_resp.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = String::from_utf8_lossy(&bytes);
        return Err(format!("Google Drive list error ({status}): {msg}"));
    }

    let parsed = serde_json::from_slice::<DriveFileListResponse>(&bytes)
        .map_err(|e| format!("Invalid Google Drive file list: {e}"))?;
    let latest = parsed
        .files
        .into_iter()
        .find(|f| f.name.starts_with(SNAPSHOT_PREFIX))
        .ok_or_else(|| "No StudyNexus backup snapshots found in Google Drive.".to_string())?;

    let dl_resp = client
        .get(format!(
            "https://www.googleapis.com/drive/v3/files/{}?alt=media",
            latest.id
        ))
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| format!("Failed to download Google Drive snapshot: {e}"))?;

    let dl_status = dl_resp.status();
    let dl_bytes = dl_resp.bytes().await.map_err(|e| e.to_string())?;
    if !dl_status.is_success() {
        let msg = String::from_utf8_lossy(&dl_bytes);
        return Err(format!("Google Drive download error ({dl_status}): {msg}"));
    }

    decompress_snapshot_bytes(&dl_bytes)
}
