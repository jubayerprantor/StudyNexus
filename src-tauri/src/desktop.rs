//! Desktop-native integrations: system tray, float timer window, global shortcut, and notifications.

use studynexus_core::timer::TimerPhase;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

use crate::state::AppState;
use crate::timer::{TimerActionResult, TimerSyncPayload};

pub const TRAY_ID: &str = "main-tray";

static FLOAT_POSITION: std::sync::Mutex<Option<(f64, f64)>> = std::sync::Mutex::new(None);
/// Where opening the checklist moved the widget to, and where it was before (logical y).
static FLOAT_MOVED_UP: std::sync::Mutex<Option<(f64, f64)>> = std::sync::Mutex::new(None);
const FLOAT_WIDTH: f64 = 364.0;
const FLOAT_COMPACT_HEIGHT: f64 = 132.0;
const FLOAT_EXPANDED_HEIGHT: f64 = 420.0;

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MainWindowState {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    #[serde(default)]
    pub maximized: bool,
}

static MAIN_WINDOW_STATE: std::sync::Mutex<Option<MainWindowState>> = std::sync::Mutex::new(None);
static MAIN_WINDOW_FILE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static DESKTOP_PREFS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

const MAIN_WINDOW_MIN_LOGICAL_W: f64 = 960.0;
const MAIN_WINDOW_MIN_LOGICAL_H: f64 = 640.0;

fn main_window_state_path(app_data_dir: &std::path::Path) -> std::path::PathBuf {
    app_data_dir.join("main-window-state.json")
}

fn load_main_window_state(app_data_dir: &std::path::Path) -> MainWindowState {
    let _guard = MAIN_WINDOW_FILE_LOCK.lock();
    let path = main_window_state_path(app_data_dir);
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return MainWindowState::default();
    };
    match serde_json::from_str::<MainWindowState>(&raw) {
        Ok(st) => st,
        Err(err) => {
            tauri_plugin_log::log::warn!("Corrupt main-window-state.json: {err}");
            crate::backup_sync::preserve_corrupt_config(&path);
            MainWindowState::default()
        }
    }
}

fn write_main_window_state(app_data_dir: &std::path::Path, state: &MainWindowState) {
    let _guard = MAIN_WINDOW_FILE_LOCK.lock();
    let path = main_window_state_path(app_data_dir);
    if let Ok(json) = serde_json::to_string_pretty(state) {
        if let Err(err) = crate::backup_sync::atomic_write_file(&path, json.as_bytes()) {
            tauri_plugin_log::log::warn!("Failed writing main-window-state.json: {err}");
        }
    }
}

/// Captures the main window's current physical bounds in memory when visible, unminimized, and unmaximized.
/// Queries OS window geometry outside the mutex lock to avoid re-entrant deadlocks.
pub fn capture_main_window_state<R: Runtime>(win: &tauri::WebviewWindow<R>) {
    let visible = win.is_visible().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);
    // Fullscreen is temporary, so its size must not become the size of the window.
    if !visible || minimized || win.is_fullscreen().unwrap_or(false) {
        return;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let bounds = if !maximized {
        match (win.outer_position(), win.inner_size(), win.scale_factor()) {
            (Ok(pos), Ok(size), Ok(scale)) => {
                let s = scale.max(0.5);
                let min_w = (MAIN_WINDOW_MIN_LOGICAL_W * s).round() as u32;
                let min_h = (MAIN_WINDOW_MIN_LOGICAL_H * s).round() as u32;
                if pos.x > -30_000 && pos.y > -30_000 && size.width >= min_w && size.height >= min_h
                {
                    Some((pos.x, pos.y, size.width, size.height))
                } else {
                    None
                }
            }
            _ => None,
        }
    } else {
        None
    };

    if let Ok(mut guard) = MAIN_WINDOW_STATE.lock() {
        let mut next = guard.clone().unwrap_or_default();
        next.maximized = maximized;
        if let Some((x, y, w, h)) = bounds {
            next.x = Some(x);
            next.y = Some(y);
            next.width = Some(w);
            next.height = Some(h);
        }
        *guard = Some(next);
    }
}

/// Persists the last valid main window bounds + maximized flag to disk.
pub fn persist_main_window_state<R: Runtime>(app: &AppHandle<R>) {
    if let Some(win) = app.get_webview_window("main") {
        capture_main_window_state(&win);
    }
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return;
    };
    let state = MAIN_WINDOW_STATE.lock().ok().and_then(|g| g.clone());
    if let Some(st) = state {
        write_main_window_state(&app_data_dir, &st);
    }
}

fn find_best_monitor_and_clamp(
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    monitors: &[tauri::Monitor],
) -> Option<(i32, i32, u32, u32)> {
    if x <= -30_000 || y <= -30_000 {
        return None;
    }
    let x64 = i64::from(x);
    let y64 = i64::from(y);
    let w64 = i64::from(w);
    let h64 = i64::from(h);
    let right = x64.saturating_add(w64);
    let bottom = y64.saturating_add(h64);

    let mut best: Option<(&tauri::Monitor, i64)> = None;
    for m in monitors {
        let wa = m.work_area();
        let mx = i64::from(wa.position.x);
        let my = i64::from(wa.position.y);
        let m_right = mx.saturating_add(i64::from(wa.size.width));
        let m_bottom = my.saturating_add(i64::from(wa.size.height));
        let overlap_w = right.min(m_right).saturating_sub(x64.max(mx));
        let overlap_h = bottom.min(m_bottom).saturating_sub(y64.max(my));
        if overlap_w >= 64 && overlap_h >= 48 {
            let area = overlap_w.saturating_mul(overlap_h);
            if best.is_none_or(|(_, best_area)| area > best_area) {
                best = Some((m, area));
            }
        }
    }

    let (target, _) = best?;
    let wa = target.work_area();
    let scale = target.scale_factor().max(0.5);
    let min_w = i64::from((MAIN_WINDOW_MIN_LOGICAL_W * scale).round() as u32);
    let min_h = i64::from((MAIN_WINDOW_MIN_LOGICAL_H * scale).round() as u32);

    let mx = i64::from(wa.position.x);
    let my = i64::from(wa.position.y);
    let mw = i64::from(wa.size.width);
    let mh = i64::from(wa.size.height);

    if w64 < min_w || h64 < min_h || mw < min_w || mh < min_h {
        return None;
    }

    let clamped_w = w64.clamp(min_w, mw);
    let clamped_h = h64.clamp(min_h, mh);
    // Keep frameless titlebar strictly reachable inside the target work area.
    let max_x = mx.saturating_add(mw.saturating_sub(clamped_w));
    let max_y = my.saturating_add(mh.saturating_sub(48));
    let clamped_x = x64.clamp(mx, max_x.max(mx));
    let clamped_y = y64.clamp(my, max_y.max(my));

    Some((
        clamped_x as i32,
        clamped_y as i32,
        clamped_w as u32,
        clamped_h as u32,
    ))
}

/// Restores saved physical bounds if valid and on-screen; otherwise centers the window.
pub fn restore_main_window_state<R: Runtime>(
    win: &tauri::WebviewWindow<R>,
    app_data_dir: &std::path::Path,
) {
    let saved = load_main_window_state(app_data_dir);
    if let Ok(mut guard) = MAIN_WINDOW_STATE.lock() {
        *guard = Some(saved.clone());
    }

    let restored = match (saved.x, saved.y, saved.width, saved.height) {
        (Some(x), Some(y), Some(w), Some(h)) => {
            let monitors = win.available_monitors().unwrap_or_default();
            if monitors.is_empty() {
                if w >= MAIN_WINDOW_MIN_LOGICAL_W as u32 && h >= MAIN_WINDOW_MIN_LOGICAL_H as u32 {
                    let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(w, h)));
                    let _ = win.set_position(tauri::Position::Physical(
                        tauri::PhysicalPosition::new(x, y),
                    ));
                    true
                } else {
                    false
                }
            } else if let Some((cx, cy, cw, ch)) =
                find_best_monitor_and_clamp(x, y, w, h, &monitors)
            {
                let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(cw, ch)));
                let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
                    cx, cy,
                )));
                true
            } else {
                false
            }
        }
        _ => false,
    };

    if !restored {
        let _ = win.center();
    }
    if saved.maximized {
        let _ = win.maximize();
    }
}

/// The y the compact widget belongs at. Opening the checklist near the bottom of the screen moves
/// the widget up, and this undoes that unless the user has dragged it since.
fn compact_float_y(y: f64) -> f64 {
    let moved = FLOAT_MOVED_UP.lock().ok().and_then(|g| *g);
    match moved {
        Some((moved_to, before)) if (y - moved_to).abs() < 2.0 => before,
        _ => y,
    }
}

/// Fits the open checklist between `top` and `bottom`, moving it up when there is no room below.
fn fit_expanded_float(y: f64, top: f64, bottom: f64) -> (f64, f64) {
    const GAP: f64 = 8.0;
    let height = FLOAT_EXPANDED_HEIGHT.min((bottom - top - 2.0 * GAP).max(FLOAT_COMPACT_HEIGHT));
    (y.min(bottom - GAP - height), height)
}

pub fn remember_float_position<R: Runtime>(win: &tauri::WebviewWindow<R>) {
    if let (Ok(pos), Ok(scale)) = (win.outer_position(), win.scale_factor()) {
        let s = scale.max(0.5);
        if let Ok(mut guard) = FLOAT_POSITION.lock() {
            *guard = Some((f64::from(pos.x) / s, compact_float_y(f64::from(pos.y) / s)));
        }
    }
}

/// Shows and focuses the main window. If the widget replaced it during fullscreen, it is still
/// fullscreen: ending that earlier would have made Windows show it next to the widget.
pub fn reveal_main_window<R: Runtime>(app: &AppHandle<R>, fullscreen: bool) {
    if let Some(win) = app.get_webview_window("main") {
        let hidden = !win.is_visible().unwrap_or(true);
        if hidden && win.is_fullscreen().unwrap_or(false) != fullscreen {
            let _ = win.set_fullscreen(fullscreen);
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Closes the Companion Widget (if open) and shows/focuses the main StudyNexus window.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    replace_float_with_main(app, false);
}

/// Like `show_main_window`, for the fullscreen timer when `fullscreen` is set.
pub fn replace_float_with_main<R: Runtime>(app: &AppHandle<R>, fullscreen: bool) {
    if let Some(float_win) = app.get_webview_window("float") {
        remember_float_position(&float_win);
        let _ = float_win.destroy();
        let _ = app.emit("float:state", false);
    }
    reveal_main_window(app, fullscreen);
}

fn is_logical_point_on_monitors(
    x: f64,
    y: f64,
    w: f64,
    _h: f64,
    monitors: &[tauri::Monitor],
) -> bool {
    monitors.iter().any(|m| {
        let s = m.scale_factor().max(0.5);
        let wa = m.work_area();
        let mx = f64::from(wa.position.x) / s;
        let my = f64::from(wa.position.y) / s;
        let mw = f64::from(wa.size.width) / s;
        let mh = f64::from(wa.size.height) / s;
        x < mx + mw && x + w > mx && y >= my && y < my + mh
    })
}

/// Hides the main window (preserving state/scroll) and opens or focuses the
/// frameless always-on-top Floating Companion Widget.
pub fn open_float_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(win) = app.get_webview_window("float") {
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = set_display_awake(false);
            let _ = main_win.hide();
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_always_on_top(true);
        let _ = win.set_focus();
        let _ = app.emit("float:state", true);
        return Ok(());
    }

    let monitors = app
        .get_webview_window("main")
        .and_then(|w| w.available_monitors().ok())
        .unwrap_or_default();
    let saved_pos = FLOAT_POSITION
        .lock()
        .ok()
        .and_then(|g| *g)
        .filter(|&(x, y)| {
            monitors.is_empty()
                || is_logical_point_on_monitors(x, y, FLOAT_WIDTH, FLOAT_COMPACT_HEIGHT, &monitors)
        });
    let default_pos = monitor.map(|m| {
        let scale = m.scale_factor().max(0.5);
        let area = m.work_area();
        let lx = f64::from(area.position.x) / scale;
        let ly = f64::from(area.position.y) / scale;
        let lw = f64::from(area.size.width) / scale;
        ((lx + lw - FLOAT_WIDTH - 16.0).max(lx), ly + 16.0)
    });

    let mut builder = WebviewWindowBuilder::new(
        app,
        "float",
        WebviewUrl::App("index.html?window=float".into()),
    )
    .title("StudyNexus Companion")
    .inner_size(FLOAT_WIDTH, FLOAT_COMPACT_HEIGHT)
    .decorations(false)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .general_autofill_enabled(false);

    if let Some((x, y)) = saved_pos.or(default_pos) {
        builder = builder.position(x, y);
    }

    // Build first before hiding main so a build failure never leaves zero visible windows.
    builder.build()?;
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = set_display_awake(false);
        let _ = main_win.hide();
    }
    let _ = app.emit("float:state", true);
    Ok(())
}

/// Resizes the Floating Companion Widget between compact and expanded checklist modes.
pub fn set_float_expanded<R: Runtime>(app: &AppHandle<R>, expanded: bool) -> Result<(), String> {
    let Some(win) = app.get_webview_window("float") else {
        return Ok(());
    };
    let mut height = if expanded {
        FLOAT_EXPANDED_HEIGHT
    } else {
        FLOAT_COMPACT_HEIGHT
    };
    let mut move_to = None;
    if let (Ok(pos), Ok(scale)) = (win.outer_position(), win.scale_factor()) {
        let s = scale.max(0.5);
        let (x, y) = (f64::from(pos.x) / s, f64::from(pos.y) / s);
        let mut new_y = y;
        let mut moved_up = None;
        if !expanded {
            new_y = compact_float_y(y);
        } else if let Ok(Some(m)) = win.current_monitor() {
            let wa = m.work_area();
            let top = f64::from(wa.position.y) / s;
            (new_y, height) = fit_expanded_float(y, top, top + f64::from(wa.size.height) / s);
            if new_y < y {
                moved_up = Some((new_y, y));
            }
        }
        if let Ok(mut guard) = FLOAT_MOVED_UP.lock() {
            *guard = moved_up;
        }
        if (new_y - y).abs() >= 1.0 {
            move_to = Some(tauri::LogicalPosition::new(x, new_y));
        }
    }
    if let Some(pos) = move_to {
        win.set_position(pos).map_err(|e| e.to_string())?;
    }
    win.set_size(tauri::LogicalSize::new(FLOAT_WIDTH, height))
        .map_err(|e| e.to_string())
}

/// Returns whether the Floating Companion Widget window is currently open and visible.
pub fn is_float_window_open<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window("float")
        .is_some_and(|w| w.is_visible().unwrap_or(false))
}

/// Returns true when neither the main window nor float window is actively
/// visible and focused, so native OS notifications only fire in the background.
pub fn should_notify_completion<R: Runtime>(app: &AppHandle<R>) -> bool {
    let is_active = |label: &str| -> bool {
        let Some(win) = app.get_webview_window(label) else {
            return false;
        };
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        visible && !minimized && focused
    };
    !is_active("main") && !is_active("float")
}

/// Returns true when Pomodoro `Focus <-> Break` transition notifications are enabled.
pub fn should_notify_pomodoro<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return true;
    };
    load_stored_prefs(&app_data_dir).pomodoro_notifications_enabled
}

/// Returns true when clicking `×` on the main window should minimize to tray.
pub fn is_minimize_to_tray_on_close<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return false;
    };
    load_stored_prefs(&app_data_dir).minimize_to_tray_on_close
}

#[cfg(target_os = "macos")]
static CAFFEINATE_CHILD: std::sync::OnceLock<std::sync::Mutex<Option<std::process::Child>>> =
    std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
static WINDOWS_KEEPAWAKE_TX: std::sync::OnceLock<std::sync::mpsc::Sender<bool>> =
    std::sync::OnceLock::new();

/// Keeps the OS display awake during fullscreen focus (`awake = true`) or restores normal sleep.
pub fn set_display_awake(awake: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let tx = WINDOWS_KEEPAWAKE_TX.get_or_init(|| {
            let (tx, rx) = std::sync::mpsc::channel::<bool>();
            let _ = std::thread::Builder::new()
                .name("studynexus-keepawake".into())
                .spawn(move || {
                    const ES_CONTINUOUS: u32 = 0x8000_0000;
                    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
                    const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;
                    extern "system" {
                        fn SetThreadExecutionState(es_flags: u32) -> u32;
                    }
                    while let Ok(enable) = rx.recv() {
                        let flags = if enable {
                            ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
                        } else {
                            ES_CONTINUOUS
                        };
                        let prev = unsafe { SetThreadExecutionState(flags) };
                        if prev == 0 {
                            tauri_plugin_log::log::warn!(
                                "SetThreadExecutionState failed (awake={enable})"
                            );
                        }
                    }
                    // Ensure thread clears execution state if channel closes.
                    unsafe {
                        SetThreadExecutionState(ES_CONTINUOUS);
                    }
                });
            tx
        });
        tx.send(awake)
            .map_err(|_| "Failed to signal Windows keep-awake worker.".to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let lock = CAFFEINATE_CHILD.get_or_init(|| std::sync::Mutex::new(None));
        let mut guard = lock
            .lock()
            .map_err(|_| "caffeinate mutex poisoned".to_string())?;
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if awake {
            let pid = std::process::id().to_string();
            let child = std::process::Command::new("caffeinate")
                .args(["-d", "-i", "-w", &pid])
                .spawn()
                .map_err(|e| format!("Failed to start caffeinate: {e}"))?;
            *guard = Some(child);
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = awake;
    }
    Ok(())
}

/// Sends a native OS notification for timer phase transitions, completed sessions,
/// or scheduled reminders.
pub fn send_native_notification<R: Runtime>(app: &AppHandle<R>, title: &str, body: &str) {
    tauri_plugin_log::log::info!("Dispatching native notification");
    if let Err(err) = app.notification().builder().title(title).body(body).show() {
        tauri_plugin_log::log::warn!("Failed to display native notification: {err}");
    }
}

/// Updates the system tray tooltip from the current timer state.
pub fn update_tray_tooltip<R: Runtime>(app: &AppHandle<R>, payload: &TimerSyncPayload) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let text = match payload.phase {
        TimerPhase::Idle => "StudyNexus — Ready".to_string(),
        TimerPhase::Focus if payload.is_running => {
            format!("StudyNexus — Focusing: {}", payload.title)
        }
        TimerPhase::Focus => format!("StudyNexus — Paused: {}", payload.title),
        TimerPhase::Break if payload.is_running => "StudyNexus — Break running".to_string(),
        TimerPhase::Break => "StudyNexus — Break paused".to_string(),
    };
    let _ = tray.set_tooltip(Some(&text));
}

/// Builds the system tray icon and menu.
pub fn setup_tray<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "tray_show", "Show StudyNexus", true, None::<&str>)?;
    let toggle_item = MenuItem::with_id(
        app,
        "tray_toggle",
        "Start / Pause Timer",
        true,
        None::<&str>,
    )?;
    let stop_item = MenuItem::with_id(app, "tray_stop", "Stop & Log", true, None::<&str>)?;
    let float_item = MenuItem::with_id(
        app,
        "tray_float",
        "Toggle Companion Widget",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &toggle_item,
            &stop_item,
            &float_item,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("StudyNexus — Ready")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show" => show_main_window(app),
            "tray_toggle" => toggle_timer_from_shell(app),
            "tray_stop" => stop_timer_from_shell(app),
            "tray_float" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = toggle_float_window(&handle);
                });
            }
            "tray_quit" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let db = state.db_arc();
                    let _ = state.timer.checkpoint_and_shutdown(&db);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    #[cfg(target_os = "macos")]
    {
        let tray_icon = tauri::include_image!("icons/tray-icon-macos.png");
        builder = builder.icon_templated(tray_icon);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let tray_icon = tauri::include_image!("icons/tray-icon.png");
        builder = builder.icon(tray_icon);
    }

    builder.build(app)?;
    Ok(())
}

static LOGS_DIR: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// Registers the local logs directory for panic crash dumps.
pub fn set_logs_dir(dir: std::path::PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOGS_DIR.set(dir);
}

/// Installs a panic hook that writes sanitized local crash reports (OS, app version,
/// timestamp, panic location, message, and backtrace — zero personal study data).
pub fn install_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let dir = LOGS_DIR
            .get()
            .cloned()
            .unwrap_or_else(|| std::env::temp_dir().join("studynexus-logs"));
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let mut crash_files: Vec<(String, std::path::PathBuf)> = entries
                .flatten()
                .filter_map(|e| {
                    let ft = e.file_type().ok()?;
                    if !ft.is_file() {
                        return None;
                    }
                    let name = e.file_name().to_string_lossy().to_string();
                    if name.starts_with("crash-") && name.ends_with(".log") {
                        Some((name, e.path()))
                    } else {
                        None
                    }
                })
                .collect();
            crash_files.sort_by(|a, b| b.0.cmp(&a.0));
            for (_, old_path) in crash_files.into_iter().skip(9) {
                let _ = std::fs::remove_file(old_path);
            }
        }
        let now = chrono::Utc::now();
        let filename = format!("crash-{}.log", now.format("%Y%m%dT%H%M%SZ"));
        let path = dir.join(filename);

        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let message = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let backtrace = std::backtrace::Backtrace::force_capture();
        let report = format!(
            "StudyNexus Crash Report\nTimestamp (UTC): {}\nVersion: {}\nOS: {} ({})\nLocation: {}\nMessage: {}\n\nBacktrace:\n{}\n",
            now.to_rfc3339(),
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            location,
            message,
            backtrace
        );
        let _ = std::fs::write(&path, report);
        prev(info);
    }));
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredDesktopPrefs {
    #[serde(default)]
    pub start_minimized_to_tray: bool,
    #[serde(default)]
    pub minimize_to_tray_on_close: bool,
    #[serde(default = "default_widget_shortcut")]
    pub widget_shortcut: String,
    #[serde(default = "default_zoom_factor")]
    pub zoom_factor: f64,
    #[serde(default = "default_active_theme")]
    pub active_theme: String,
    #[serde(default = "default_sync_themes")]
    pub sync_themes: bool,
    #[serde(default = "default_dark_theme_id")]
    pub default_dark_theme: String,
    #[serde(default = "default_light_theme_id")]
    pub default_light_theme: String,
    #[serde(default = "default_dark_theme_id")]
    pub active_dark_theme_id: String,
    #[serde(default = "default_light_theme_id")]
    pub active_light_theme_id: String,
    #[serde(default = "default_class_reminder_minutes")]
    pub class_reminder_minutes: i64,
    #[serde(default = "default_true")]
    pub task_reminders_enabled: bool,
    #[serde(default)]
    pub streak_nudge_enabled: bool,
    #[serde(default = "default_streak_nudge_time")]
    pub streak_nudge_time: String,
    #[serde(default = "default_true")]
    pub completion_chime_enabled: bool,
    #[serde(default = "default_true")]
    pub pomodoro_notifications_enabled: bool,
    #[serde(default = "default_true")]
    pub keep_awake_fullscreen: bool,
}

fn default_sync_themes() -> bool {
    true
}

fn default_true() -> bool {
    true
}

fn default_class_reminder_minutes() -> i64 {
    10
}

fn default_streak_nudge_time() -> String {
    "20:00".to_string()
}

fn default_dark_theme_id() -> String {
    "dark".to_string()
}

fn default_light_theme_id() -> String {
    "light".to_string()
}

impl Default for StoredDesktopPrefs {
    fn default() -> Self {
        Self {
            start_minimized_to_tray: false,
            minimize_to_tray_on_close: false,
            widget_shortcut: default_widget_shortcut(),
            zoom_factor: default_zoom_factor(),
            active_theme: default_active_theme(),
            sync_themes: true,
            default_dark_theme: default_dark_theme_id(),
            default_light_theme: default_light_theme_id(),
            active_dark_theme_id: default_dark_theme_id(),
            active_light_theme_id: default_light_theme_id(),
            class_reminder_minutes: default_class_reminder_minutes(),
            task_reminders_enabled: true,
            streak_nudge_enabled: false,
            streak_nudge_time: default_streak_nudge_time(),
            completion_chime_enabled: true,
            pomodoro_notifications_enabled: true,
            keep_awake_fullscreen: true,
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPrefs {
    pub launch_at_startup: bool,
    pub start_minimized_to_tray: bool,
    pub minimize_to_tray_on_close: bool,
    pub widget_shortcut: String,
    pub zoom_factor: f64,
    pub active_theme: String,
    pub sync_themes: bool,
    pub default_dark_theme: String,
    pub default_light_theme: String,
    pub active_dark_theme_id: String,
    pub active_light_theme_id: String,
    pub class_reminder_minutes: i64,
    pub task_reminders_enabled: bool,
    pub streak_nudge_enabled: bool,
    pub streak_nudge_time: String,
    pub completion_chime_enabled: bool,
    pub pomodoro_notifications_enabled: bool,
    pub keep_awake_fullscreen: bool,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDesktopPrefsInput {
    pub launch_at_startup: Option<bool>,
    pub start_minimized_to_tray: Option<bool>,
    pub minimize_to_tray_on_close: Option<bool>,
    pub widget_shortcut: Option<String>,
    pub zoom_factor: Option<f64>,
    pub active_theme: Option<String>,
    pub sync_themes: Option<bool>,
    pub default_dark_theme: Option<String>,
    pub default_light_theme: Option<String>,
    pub active_dark_theme_id: Option<String>,
    pub active_light_theme_id: Option<String>,
    pub class_reminder_minutes: Option<i64>,
    pub task_reminders_enabled: Option<bool>,
    pub streak_nudge_enabled: Option<bool>,
    pub streak_nudge_time: Option<String>,
    pub completion_chime_enabled: Option<bool>,
    pub pomodoro_notifications_enabled: Option<bool>,
    pub keep_awake_fullscreen: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCustomTheme {
    pub filename: String,
    pub content: String,
}

pub const MAX_SNTHEME_BYTES: usize = 100 * 1024;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsInfo {
    pub logs_dir: String,
    pub latest_crash_file: Option<String>,
    pub latest_crash_preview: Option<String>,
    pub crash_count: usize,
}

pub fn default_widget_shortcut() -> String {
    #[cfg(target_os = "macos")]
    return "Super+Shift+Space".to_string();
    #[cfg(not(target_os = "macos"))]
    return "Ctrl+Shift+Space".to_string();
}

pub fn default_zoom_factor() -> f64 {
    1.0
}

pub fn default_active_theme() -> String {
    "dark".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemeSchema {
    pub name: String,
    #[serde(default)]
    pub author: Option<String>,
    pub base: String,
    #[serde(default)]
    pub colors: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub swatches: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledTheme {
    pub id: String,
    pub file_name: String,
    pub name: String,
    pub author: Option<String>,
    pub base: String,
    pub colors: std::collections::BTreeMap<String, String>,
    pub swatches: std::collections::BTreeMap<String, String>,
}

pub fn themes_dir(app_config_dir: &std::path::Path) -> std::path::PathBuf {
    app_config_dir.join("themes")
}

fn normalize_core_token(key: &str) -> Option<&'static str> {
    match key.trim() {
        "--topbar-bg" | "topbar-bg" | "topbarBg" => Some("--topbar-bg"),
        "--canvas-bg" | "canvas-bg" | "canvasBg" => Some("--canvas-bg"),
        "--sidebar-bg" | "sidebar-bg" | "sidebarBg" => Some("--sidebar-bg"),
        "--sidebar-active" | "sidebar-active" | "sidebarActive" => Some("--sidebar-active"),
        "--surface" | "surface" => Some("--surface"),
        "--surface-hover" | "surface-hover" | "surfaceHover" => Some("--surface-hover"),
        "--border-subtle" | "border-subtle" | "borderSubtle" => Some("--border-subtle"),
        "--border-strong" | "border-strong" | "borderStrong" => Some("--border-strong"),
        "--text-primary" | "text-primary" | "textPrimary" => Some("--text-primary"),
        "--text-secondary" | "text-secondary" | "textSecondary" => Some("--text-secondary"),
        "--text-muted" | "text-muted" | "textMuted" => Some("--text-muted"),
        "--accent" | "accent" => Some("--accent"),
        _ => None,
    }
}

fn normalize_swatch_token(key: &str) -> Option<&'static str> {
    match key.trim() {
        "--swatch-1" | "swatch-1" | "swatch1" | "1" => Some("--swatch-1"),
        "--swatch-2" | "swatch-2" | "swatch2" | "2" => Some("--swatch-2"),
        "--swatch-3" | "swatch-3" | "swatch3" | "3" => Some("--swatch-3"),
        "--swatch-4" | "swatch-4" | "swatch4" | "4" => Some("--swatch-4"),
        "--swatch-5" | "swatch-5" | "swatch5" | "5" => Some("--swatch-5"),
        "--swatch-6" | "swatch-6" | "swatch6" | "6" => Some("--swatch-6"),
        "--swatch-7" | "swatch-7" | "swatch7" | "7" => Some("--swatch-7"),
        "--swatch-8" | "swatch-8" | "swatch8" | "8" => Some("--swatch-8"),
        _ => None,
    }
}

fn is_valid_css_color(raw: &str) -> bool {
    let val = raw.trim();
    if val.is_empty() || val.len() > 64 || !val.is_ascii() {
        return false;
    }
    if val.contains(';')
        || val.contains('{')
        || val.contains('}')
        || val.contains('<')
        || val.contains('>')
    {
        return false;
    }
    if let Some(hex) = val.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    let lower = val.to_ascii_lowercase();
    for prefix in ["rgb(", "rgba(", "hsl(", "hsla("] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if let Some(inner) = rest.strip_suffix(')') {
                return !inner.is_empty()
                    && inner.bytes().all(|b| {
                        b.is_ascii_digit()
                            || matches!(b, b'.' | b',' | b'%' | b'/' | b' ' | b'+' | b'-')
                    });
            }
        }
    }
    false
}

/// Validates and normalizes a `.sntheme` JSON string strictly to whitelisted tokens and color values.
pub fn parse_and_validate_sntheme(raw: &str) -> Result<CustomThemeSchema, String> {
    let parsed: CustomThemeSchema =
        serde_json::from_str(raw).map_err(|e| format!("Invalid .sntheme JSON: {e}"))?;
    let name = parsed.name.trim().to_string();
    if name.is_empty() || name.len() > 64 {
        return Err("Theme name must be between 1 and 64 characters".to_string());
    }
    let base = parsed.base.trim().to_ascii_lowercase();
    if base != "dark" && base != "light" {
        return Err("Theme 'base' must be \"dark\" or \"light\"".to_string());
    }
    let author = parsed
        .author
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect::<String>());

    let mut colors = std::collections::BTreeMap::new();
    for (k, v) in &parsed.colors {
        let norm_key = normalize_core_token(k).ok_or_else(|| {
            format!("Unsupported color token '{k}' (only the 12 core tokens are allowed)")
        })?;
        let trimmed = v.trim();
        if !is_valid_css_color(trimmed) {
            return Err(format!(
                "Invalid CSS color value for '{norm_key}': '{trimmed}'"
            ));
        }
        colors.insert(norm_key.to_string(), trimmed.to_string());
    }

    let mut swatches = std::collections::BTreeMap::new();
    for (k, v) in &parsed.swatches {
        let norm_key = normalize_swatch_token(k).ok_or_else(|| {
            format!("Unsupported swatch key '{k}' (expected --swatch-1..--swatch-8)")
        })?;
        let trimmed = v.trim();
        if !is_valid_css_color(trimmed) {
            return Err(format!(
                "Invalid CSS color value for '{norm_key}': '{trimmed}'"
            ));
        }
        swatches.insert(norm_key.to_string(), trimmed.to_string());
    }

    Ok(CustomThemeSchema {
        name,
        author,
        base,
        colors,
        swatches,
    })
}

pub fn list_installed_themes(app_config_dir: &std::path::Path) -> Vec<InstalledTheme> {
    let dir = themes_dir(app_config_dir);
    let _ = std::fs::create_dir_all(&dir);
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() || meta.len() > MAX_SNTHEME_BYTES as u64 {
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !ext.eq_ignore_ascii_case("sntheme") {
            continue;
        }
        let file_name = entry.file_name().to_string_lossy().to_string();
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(schema) = parse_and_validate_sntheme(&raw) else {
            continue;
        };
        out.push(InstalledTheme {
            id: format!("custom:{file_name}"),
            file_name,
            name: schema.name,
            author: schema.author,
            base: schema.base,
            colors: schema.colors,
            swatches: schema.swatches,
        });
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

pub fn install_custom_theme(
    app_config_dir: &std::path::Path,
    file_name: &str,
    raw_json: &str,
) -> Result<InstalledTheme, String> {
    if raw_json.len() > MAX_SNTHEME_BYTES {
        return Err(format!(
            "Theme file exceeds {} KB limit.",
            MAX_SNTHEME_BYTES / 1024
        ));
    }
    let schema = parse_and_validate_sntheme(raw_json)?;
    let dir = themes_dir(app_config_dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let stem_source = std::path::Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&schema.name);
    let mut slug: String = stem_source
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    let slug: String = slug.trim_matches('-').chars().take(64).collect();
    let slug = slug.trim_matches('-');
    let is_reserved_win_name = matches!(
        slug.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    let safe_stem = if slug.is_empty() || is_reserved_win_name {
        "custom-theme"
    } else {
        slug
    };
    let safe_file_name = format!("{safe_stem}.sntheme");

    let normalized_json = serde_json::to_string_pretty(&schema).map_err(|e| e.to_string())?;
    crate::backup_sync::atomic_write_file(&dir.join(&safe_file_name), normalized_json.as_bytes())?;

    Ok(InstalledTheme {
        id: format!("custom:{safe_file_name}"),
        file_name: safe_file_name,
        name: schema.name,
        author: schema.author,
        base: schema.base,
        colors: schema.colors,
        swatches: schema.swatches,
    })
}

/// Deletes an installed `.sntheme` file after validating its filename against path traversal,
/// and resets `active_theme`, `default_dark_theme`, or `default_light_theme` in `desktop_prefs.json`
/// if any of them pointed to the deleted theme.
pub fn delete_custom_theme(
    app_config_dir: &std::path::Path,
    app_data_dir: &std::path::Path,
    file_name: &str,
) -> Result<StoredDesktopPrefs, String> {
    let trimmed = file_name.trim();
    if !is_safe_sntheme_filename(trimmed) {
        return Err("Invalid theme filename.".to_string());
    }

    let path = themes_dir(app_config_dir).join(trimmed);
    if !path.is_file() {
        return Err(format!("Theme '{trimmed}' not found."));
    }

    // Read base before deleting so active_theme falls back to matching light/dark built-in.
    let deleted_base = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| parse_and_validate_sntheme(&raw).ok())
        .map(|s| s.base)
        .unwrap_or_else(|| "dark".to_string());

    std::fs::remove_file(&path).map_err(|e| e.to_string())?;

    let theme_id = format!("custom:{trimmed}");
    let mut stored = load_stored_prefs(app_data_dir);
    let mut prefs_changed = false;

    if stored.default_dark_theme == theme_id {
        stored.default_dark_theme = "dark".to_string();
        stored.active_dark_theme_id = "dark".to_string();
        prefs_changed = true;
    }
    if stored.default_light_theme == theme_id {
        stored.default_light_theme = "light".to_string();
        stored.active_light_theme_id = "light".to_string();
        prefs_changed = true;
    }
    if stored.active_theme == theme_id {
        stored.active_theme = if deleted_base == "light" {
            stored.default_light_theme.clone()
        } else {
            stored.default_dark_theme.clone()
        };
        prefs_changed = true;
    }

    if prefs_changed {
        save_stored_prefs(app_data_dir, &stored)?;
    }

    Ok(stored)
}

/// Deletes every installed theme, going back to a built-in one if needed. Tries them all and
/// returns the first error.
pub fn delete_all_custom_themes(
    app_config_dir: &std::path::Path,
    app_data_dir: &std::path::Path,
) -> Result<(), String> {
    let mut first_error = Ok(());
    for theme in list_installed_themes(app_config_dir) {
        let deleted = delete_custom_theme(app_config_dir, app_data_dir, &theme.file_name);
        first_error = first_error.and(deleted.map(|_| ()));
    }
    first_error
}

pub fn starter_theme_template_json() -> String {
    let mut colors = std::collections::BTreeMap::new();
    colors.insert("--topbar-bg".to_string(), "#060607".to_string());
    colors.insert("--canvas-bg".to_string(), "#161615".to_string());
    colors.insert("--sidebar-bg".to_string(), "#1C1C1B".to_string());
    colors.insert("--sidebar-active".to_string(), "#30302C".to_string());
    colors.insert("--surface".to_string(), "#232321".to_string());
    colors.insert("--surface-hover".to_string(), "#2B2B28".to_string());
    colors.insert("--border-subtle".to_string(), "#33332F".to_string());
    colors.insert("--border-strong".to_string(), "#474741".to_string());
    colors.insert("--text-primary".to_string(), "#ECEAE4".to_string());
    colors.insert("--text-secondary".to_string(), "#BBB8AE".to_string());
    colors.insert("--text-muted".to_string(), "#9E9B91".to_string());
    colors.insert("--accent".to_string(), "#DF7443".to_string());

    let mut swatches = std::collections::BTreeMap::new();
    swatches.insert("--swatch-1".to_string(), "#3D6FB3".to_string());
    swatches.insert("--swatch-2".to_string(), "#2E8B84".to_string());
    swatches.insert("--swatch-3".to_string(), "#7A5BB0".to_string());
    swatches.insert("--swatch-4".to_string(), "#B8613B".to_string());
    swatches.insert("--swatch-5".to_string(), "#4A7C59".to_string());
    swatches.insert("--swatch-6".to_string(), "#A85475".to_string());
    swatches.insert("--swatch-7".to_string(), "#8C6D2E".to_string());
    swatches.insert("--swatch-8".to_string(), "#526A82".to_string());

    let template = CustomThemeSchema {
        name: "Custom StudyNexus Theme".to_string(),
        author: Some("StudyNexus".to_string()),
        base: "dark".to_string(),
        colors,
        swatches,
    };
    serde_json::to_string_pretty(&template).unwrap_or_else(|_| "{}".to_string())
}

pub fn clamp_zoom_factor(factor: f64) -> f64 {
    if !factor.is_finite() {
        return 1.0;
    }
    ((factor.clamp(0.8, 1.5)) * 10.0).round() / 10.0
}

/// Applies native WebView zoom factor (clamped to `0.8..=1.5` in `0.1` steps) to `main`.
pub fn apply_main_zoom<R: Runtime>(app: &AppHandle<R>, factor: f64) -> Result<f64, String> {
    let clamped = clamp_zoom_factor(factor);
    if let Some(win) = app.get_webview_window("main") {
        win.set_zoom(clamped).map_err(|e| e.to_string())?;
    }
    Ok(clamped)
}

/// Decides whether the main window stays in the tray at launch. The first launch of a new
/// version always shows it, so the app does not seem to vanish after an in-app update.
pub fn should_start_hidden(
    args: &[String],
    start_minimized_to_tray: bool,
    is_new_version: bool,
) -> bool {
    let has_tray_flag = args.iter().any(|a| a == "--minimized" || a == "--tray");
    has_tray_flag || (start_minimized_to_tray && !is_new_version)
}

/// Remembers the version that is running. Returns true if the last launch used another one.
pub fn record_run_version(app_data_dir: &std::path::Path, version: &str) -> bool {
    let path = app_data_dir.join("last-run-version");
    if std::fs::read_to_string(&path).is_ok_and(|last| last.trim() == version) {
        return false;
    }
    if let Err(err) = std::fs::write(&path, version) {
        // Without the record every launch would look new, and the setting would never work.
        tauri_plugin_log::log::warn!("Could not save the last run version: {err}");
        return false;
    }
    true
}

pub fn load_stored_prefs(app_data_dir: &std::path::Path) -> StoredDesktopPrefs {
    let _guard = DESKTOP_PREFS_LOCK.lock();
    let path = app_data_dir.join("desktop_prefs.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return StoredDesktopPrefs::default();
    };
    match serde_json::from_str::<StoredDesktopPrefs>(&raw) {
        Ok(prefs) => prefs,
        Err(err) => {
            tauri_plugin_log::log::warn!("Corrupt desktop_prefs.json: {err}");
            crate::backup_sync::preserve_corrupt_config(&path);
            StoredDesktopPrefs::default()
        }
    }
}

pub fn save_stored_prefs(
    app_data_dir: &std::path::Path,
    prefs: &StoredDesktopPrefs,
) -> Result<(), String> {
    let _guard = DESKTOP_PREFS_LOCK.lock();
    let path = app_data_dir.join("desktop_prefs.json");
    let json = serde_json::to_string_pretty(prefs).map_err(|e| e.to_string())?;
    crate::backup_sync::atomic_write_file(&path, json.as_bytes())
}

/// Starts a new installation in light mode when the computer uses it. Dark is the default, so only
/// light has to be saved. Anyone with a database or saved settings keeps the theme they have.
pub fn match_system_theme_on_first_launch(app_data_dir: &std::path::Path, system_is_light: bool) {
    let is_first_launch = !app_data_dir.join("studynexus.db").exists()
        && !app_data_dir.join("desktop_prefs.json").exists();
    if !is_first_launch || !system_is_light {
        return;
    }
    let prefs = StoredDesktopPrefs {
        active_theme: default_light_theme_id(),
        ..Default::default()
    };
    if let Err(err) = save_stored_prefs(app_data_dir, &prefs) {
        tauri_plugin_log::log::warn!("Could not save the first theme: {err}");
    }
}

fn is_safe_sntheme_filename(name: &str) -> bool {
    if name.is_empty()
        || !name.ends_with(".sntheme")
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        return false;
    }
    std::path::Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        == Some(name)
}

/// Collects valid `.sntheme` files (`<= 100 KB`) and `active_theme` when `sync_themes` is enabled.
pub fn collect_themes_for_backup(
    app_data_dir: &std::path::Path,
    app_config_dir: &std::path::Path,
) -> (Option<Vec<BackupCustomTheme>>, Option<String>) {
    let prefs = load_stored_prefs(app_data_dir);
    if !prefs.sync_themes {
        return (None, None);
    }

    let dir = themes_dir(app_config_dir);
    let mut themes = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_safe_sntheme_filename(filename) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.len() > MAX_SNTHEME_BYTES as u64 {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else {
                continue;
            };
            if content.len() > MAX_SNTHEME_BYTES || parse_and_validate_sntheme(&content).is_err() {
                continue;
            }
            themes.push(BackupCustomTheme {
                filename: filename.to_string(),
                content,
            });
        }
    }
    themes.sort_by(|a, b| a.filename.cmp(&b.filename));
    (Some(themes), Some(prefs.active_theme))
}

/// Restores backed-up `.sntheme` files (merging without wiping existing local themes) and
/// optionally applies `active_theme` into `desktop_prefs.json` (only on `Replace all`).
/// Returns `Ok(Some(active_theme))` if `active_theme` was updated.
pub fn restore_themes_from_backup(
    app_data_dir: &std::path::Path,
    app_config_dir: &std::path::Path,
    custom_themes: Option<&[BackupCustomTheme]>,
    active_theme: Option<&str>,
    apply_active_theme: bool,
) -> Result<Option<String>, String> {
    let mut prefs = load_stored_prefs(app_data_dir);
    if !prefs.sync_themes {
        return Ok(None);
    }

    if let Some(themes) = custom_themes {
        let dir = themes_dir(app_config_dir);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        for theme in themes {
            if !is_safe_sntheme_filename(&theme.filename) {
                continue;
            }
            if theme.content.len() > MAX_SNTHEME_BYTES {
                continue;
            }
            if parse_and_validate_sntheme(&theme.content).is_err() {
                continue;
            }
            let target = dir.join(&theme.filename);
            std::fs::write(&target, &theme.content).map_err(|e| e.to_string())?;
        }
    }

    let mut restored_active = None;
    if apply_active_theme {
        if let Some(theme_id) = active_theme {
            let trimmed = theme_id.trim();
            if !trimmed.is_empty() && trimmed != prefs.active_theme {
                prefs.active_theme = trimmed.to_string();
                save_stored_prefs(app_data_dir, &prefs)?;
                restored_active = Some(trimmed.to_string());
            }
        }
    }

    Ok(restored_active)
}

pub fn collect_diagnostics(app_data_dir: &std::path::Path) -> DiagnosticsInfo {
    let logs_dir = app_data_dir.join("logs");
    let _ = std::fs::create_dir_all(&logs_dir);
    let mut crash_files: Vec<(String, std::path::PathBuf)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&logs_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("crash-") && name.ends_with(".log") {
                crash_files.push((name, entry.path()));
            }
        }
    }
    crash_files.sort_by(|a, b| b.0.cmp(&a.0));
    let crash_count = crash_files.len();
    let (latest_crash_file, latest_crash_preview) = match crash_files.first() {
        Some((name, path)) => {
            let content = std::fs::read_to_string(path).ok().map(|s| {
                if s.len() > 16_384 {
                    s.chars().take(16_384).collect()
                } else {
                    s
                }
            });
            (Some(name.clone()), content)
        }
        None => (None, None),
    };
    DiagnosticsInfo {
        logs_dir: logs_dir.to_string_lossy().to_string(),
        latest_crash_file,
        latest_crash_preview,
        crash_count,
    }
}

pub fn open_folder_in_os(path: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("explorer").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open").arg(path).spawn();
    status.map(|_| ()).map_err(|e| e.to_string())
}

/// Toggles the floating companion window open or closed. Returns true if opened.
pub fn toggle_float_window<R: Runtime>(app: &AppHandle<R>) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("float") {
        if win.is_visible().unwrap_or(false) {
            show_main_window(app);
            return Ok(false);
        }
    }
    open_float_window(app).map_err(|e| e.to_string())?;
    Ok(true)
}

fn parse_shortcut(raw: &str) -> Result<Shortcut, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Shortcut cannot be empty".to_string());
    }
    let parts: Vec<&str> = trimmed.split('+').map(|p| p.trim()).collect();
    if parts.is_empty() {
        return Err("Invalid shortcut".to_string());
    }
    let key_part = parts[parts.len() - 1];
    let mut mods = Modifiers::empty();
    for m in &parts[..parts.len() - 1] {
        match m.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= Modifiers::CONTROL,
            "shift" => mods |= Modifiers::SHIFT,
            "alt" | "option" => mods |= Modifiers::ALT,
            "super" | "meta" | "cmd" | "command" | "win" => mods |= Modifiers::SUPER,
            other => return Err(format!("Unsupported modifier: {other}")),
        }
    }
    let code = match key_part.to_ascii_lowercase().as_str() {
        "space" => Code::Space,
        "enter" | "return" => Code::Enter,
        "tab" => Code::Tab,
        "escape" | "esc" => Code::Escape,
        "a" => Code::KeyA,
        "b" => Code::KeyB,
        "c" => Code::KeyC,
        "d" => Code::KeyD,
        "e" => Code::KeyE,
        "f" => Code::KeyF,
        "g" => Code::KeyG,
        "h" => Code::KeyH,
        "i" => Code::KeyI,
        "j" => Code::KeyJ,
        "k" => Code::KeyK,
        "l" => Code::KeyL,
        "m" => Code::KeyM,
        "n" => Code::KeyN,
        "o" => Code::KeyO,
        "p" => Code::KeyP,
        "q" => Code::KeyQ,
        "r" => Code::KeyR,
        "s" => Code::KeyS,
        "t" => Code::KeyT,
        "u" => Code::KeyU,
        "v" => Code::KeyV,
        "w" => Code::KeyW,
        "x" => Code::KeyX,
        "y" => Code::KeyY,
        "z" => Code::KeyZ,
        "0" => Code::Digit0,
        "1" => Code::Digit1,
        "2" => Code::Digit2,
        "3" => Code::Digit3,
        "4" => Code::Digit4,
        "5" => Code::Digit5,
        "6" => Code::Digit6,
        "7" => Code::Digit7,
        "8" => Code::Digit8,
        "9" => Code::Digit9,
        "f1" => Code::F1,
        "f2" => Code::F2,
        "f3" => Code::F3,
        "f4" => Code::F4,
        "f5" => Code::F5,
        "f6" => Code::F6,
        "f7" => Code::F7,
        "f8" => Code::F8,
        "f9" => Code::F9,
        "f10" => Code::F10,
        "f11" => Code::F11,
        "f12" => Code::F12,
        _ => key_part
            .parse::<Code>()
            .map_err(|_| format!("Unsupported shortcut key: {key_part}"))?,
    };
    Ok(Shortcut::new(
        if mods.is_empty() { None } else { Some(mods) },
        code,
    ))
}

/// Applies the configured global shortcut to toggle the Floating Companion Widget.
pub fn apply_global_shortcut<R: Runtime>(
    app: &AppHandle<R>,
    shortcut_str: &str,
) -> Result<(), String> {
    let trimmed = shortcut_str.trim();
    if trimmed.is_empty() {
        let _ = app.global_shortcut().unregister_all();
        return Ok(());
    }
    // Validate and parse before unregistering the working shortcut.
    let shortcut = parse_shortcut(trimmed)?;
    let _ = app.global_shortcut().unregister_all();
    app.global_shortcut()
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = toggle_float_window(&handle);
                });
            }
        })
        .map_err(|e| e.to_string())
}

/// Registers the default global widget shortcut (`Ctrl+Shift+Space` / `Super+Shift+Space`).
/// Fails softly if the OS shortcut is already claimed by another application.
pub fn setup_global_shortcut<R: Runtime>(app: &App<R>) {
    let _ = apply_global_shortcut(app.handle(), &default_widget_shortcut());
}

fn toggle_timer_from_shell<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let db = state.db_arc();
    let Ok(current) = state.timer.get_state(&db) else {
        return;
    };
    let res = if current.is_running {
        state.timer.pause(&db)
    } else {
        state.timer.start(&db)
    };
    if let Ok(action) = res {
        emit_and_update_tray(app, &action);
    }
}

fn stop_timer_from_shell<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let db = state.db_arc();
    if let Ok(action) = state.timer.stop(&db) {
        emit_and_update_tray(app, &action);
    }
}

fn emit_and_update_tray<R: Runtime>(app: &AppHandle<R>, result: &TimerActionResult) {
    if let Some(ref session) = result.logged_session {
        let _ = app.emit("timer:session-logged", session);
        if let Some(state) = app.try_state::<AppState>() {
            crate::timer::trigger_daily_auto_backup_if_due(app, &state.db_arc(), session);
        }
    }
    let _ = app.emit("timer:state", &result.timer);
    update_tray_tooltip(app, &result.timer);
}

pub fn normalize_class_reminder_minutes(mins: i64) -> i64 {
    match mins {
        0 | 5 | 10 | 15 => mins,
        _ => 10,
    }
}

pub fn normalize_hhmm_or_default(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    if chrono::NaiveTime::parse_from_str(trimmed, "%H:%M").is_ok() {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingReminder {
    pub dedup_key: (String, String, String, String),
    pub title: String,
    pub body: String,
}

fn resolve_local_dst_safe(
    tz: chrono_tz::Tz,
    naive: chrono::NaiveDateTime,
) -> Option<chrono::DateTime<chrono_tz::Tz>> {
    use chrono::TimeZone;
    if let Some(dt) = tz.from_local_datetime(&naive).earliest() {
        return Some(dt);
    }
    for mins in 1..=90_i64 {
        if let Some(dt) = tz
            .from_local_datetime(&(naive + chrono::Duration::minutes(mins)))
            .earliest()
        {
            return Some(dt);
        }
    }
    None
}

/// Evaluates due Windows/OS reminders for the classes of the day in `overview`, `.ics` events, timed tasks, study blocks,
/// and the optional evening streak nudge.
///
/// Guardrails:
/// - Deduplicates in memory by `(local_date, item_id, kind, trigger_time)` so editing an item
///   to a later time today still fires at the new time.
/// - Only fires when `now_local` is within `[0..=2 min]` past the trigger time so waking a
///   device from sleep never blasts stale reminders from earlier in the day.
pub fn evaluate_due_reminders(
    now_utc: chrono::DateTime<chrono::Utc>,
    tz: chrono_tz::Tz,
    overview: &crate::db::models::TodayOverview,
    today_qualified: bool,
    current_streak: u32,
    prefs: &StoredDesktopPrefs,
    fired_keys: &mut std::collections::HashSet<(String, String, String, String)>,
) -> Vec<PendingReminder> {
    let now_local = now_utc.with_timezone(&tz);
    let today_str = overview.today_date.clone();
    let Ok(today_naive) = chrono::NaiveDate::parse_from_str(&today_str, "%Y-%m-%d") else {
        return Vec::new();
    };

    // Keep memory bounded across midnight rollovers. `overview` may be tomorrow's.
    let current_date = now_local.format("%Y-%m-%d").to_string();
    fired_keys.retain(|(d, _, _, _)| *d >= current_date);

    let mut out = Vec::new();
    let mut check_trigger_dt = |item_id: String,
                                kind: &str,
                                trigger_naive: chrono::NaiveDateTime,
                                title: String,
                                body: String| {
        let Some(trigger_dt) = resolve_local_dst_safe(tz, trigger_naive) else {
            return;
        };
        let delta_secs = now_local.signed_duration_since(trigger_dt).num_seconds();
        if (0..=120).contains(&delta_secs) {
            let trig_key = trigger_naive.format("%Y-%m-%dT%H:%M").to_string();
            let key = (today_str.clone(), item_id, kind.to_string(), trig_key);
            if fired_keys.insert(key.clone()) {
                out.push(PendingReminder {
                    dedup_key: key,
                    title,
                    body,
                });
            }
        }
    };

    let pre_mins = normalize_class_reminder_minutes(prefs.class_reminder_minutes);
    if pre_mins > 0 {
        for entry in &overview.next_up {
            match entry {
                crate::db::models::NextUpEntry::Schedule(item) => {
                    if item.done {
                        continue;
                    }
                    let k = item.kind.to_ascii_lowercase();
                    if k != "class" && k != "event" {
                        continue;
                    }
                    if let Ok(start_t) =
                        chrono::NaiveTime::parse_from_str(&item.start_time, "%H:%M")
                    {
                        let start_dt = today_naive.and_time(start_t);
                        let trigger_dt = start_dt - chrono::Duration::minutes(pre_mins);
                        check_trigger_dt(
                            item.id.clone(),
                            "class_pre",
                            trigger_dt,
                            format!("{} in {} min", item.title, pre_mins),
                            format!("Starts at {}–{}", item.start_time, item.end_time),
                        );
                    }
                }
                crate::db::models::NextUpEntry::Ics(item) => {
                    if item.is_all_day {
                        continue;
                    }
                    // Only the day an event starts gets a reminder, not the days it runs into.
                    if item.is_continuation || item.date != today_str {
                        continue;
                    }
                    if let Ok(start_t) =
                        chrono::NaiveTime::parse_from_str(&item.start_time, "%H:%M")
                    {
                        let start_dt = today_naive.and_time(start_t);
                        let trigger_dt = start_dt - chrono::Duration::minutes(pre_mins);
                        check_trigger_dt(
                            item.id.clone(),
                            "ics_pre",
                            trigger_dt,
                            format!("{} in {} min", item.title, pre_mins),
                            format!("{} · starts at {}", item.source_name, item.start_time),
                        );
                    }
                }
                _ => {}
            }
        }
    }

    if prefs.task_reminders_enabled {
        for entry in &overview.next_up {
            let (id, date, done, hhmm, title) = match entry {
                crate::db::models::NextUpEntry::OneOff(task) => {
                    let Some(ref time) = task.time else { continue };
                    let title = format!("Task reminder: {}", task.title);
                    (&task.id, &task.date, task.done, time, title)
                }
                // Classes and events have their own reminder, some minutes before they start.
                crate::db::models::NextUpEntry::Schedule(item)
                    if !matches!(item.kind.to_ascii_lowercase().as_str(), "class" | "event") =>
                {
                    let label = if item.kind.eq_ignore_ascii_case("task") {
                        "Task reminder"
                    } else {
                        "Time to study"
                    };
                    let title = format!("{label}: {}", item.title);
                    (&item.id, &item.date, item.done, &item.start_time, title)
                }
                _ => continue,
            };
            // Overdue tasks are listed too, but their reminder time was on an earlier day.
            if done || *date != overview.today_date {
                continue;
            }
            if let Ok(t) = chrono::NaiveTime::parse_from_str(hhmm, "%H:%M") {
                check_trigger_dt(
                    id.clone(),
                    "task_due",
                    today_naive.and_time(t),
                    title,
                    format!("Scheduled for {hhmm} today"),
                );
            }
        }
    }

    if prefs.streak_nudge_enabled && !today_qualified {
        let nudge_hhmm = normalize_hhmm_or_default(&prefs.streak_nudge_time, "20:00");
        let body = if current_streak > 0 {
            format!("Log a focus session before midnight to keep your {current_streak}-day streak.")
        } else {
            "Start a short focus session today to build your study streak.".to_string()
        };
        if let Ok(t) = chrono::NaiveTime::parse_from_str(&nudge_hhmm, "%H:%M") {
            check_trigger_dt(
                "daily_streak".to_string(),
                "streak_nudge",
                today_naive.and_time(t),
                "Study streak reminder".to_string(),
                body,
            );
        }
    }

    out
}

static BACKGROUND_SHUTDOWN: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub fn signal_background_shutdown() {
    BACKGROUND_SHUTDOWN.store(true, std::sync::atomic::Ordering::SeqCst);
}

pub fn is_background_shutdown() -> bool {
    BACKGROUND_SHUTDOWN.load(std::sync::atomic::Ordering::SeqCst)
}

/// Spawns a lightweight 30-second background ticker that checks for upcoming class,
/// timed task, and evening streak reminders.
pub fn spawn_reminder_worker<R: Runtime>(
    app: AppHandle<R>,
    db: std::sync::Arc<std::sync::Mutex<crate::db::Database>>,
) {
    std::thread::Builder::new()
        .name("studynexus-reminders".into())
        .spawn(move || {
            let mut fired_keys = std::collections::HashSet::new();
            loop {
                for _ in 0..30 {
                    if is_background_shutdown() {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_secs(1));
                }
                if is_background_shutdown() {
                    return;
                }
                let Ok(app_data_dir) = app.path().app_data_dir() else {
                    continue;
                };
                let prefs = load_stored_prefs(&app_data_dir);
                let pre_mins = normalize_class_reminder_minutes(prefs.class_reminder_minutes);
                let need_overview = pre_mins > 0 || prefs.task_reminders_enabled;
                if !need_overview && !prefs.streak_nudge_enabled {
                    continue;
                }

                let now_utc = chrono::Utc::now();
                let eval_result = {
                    let Ok(guard) = db.lock() else {
                        tauri_plugin_log::log::error!("Reminder worker failed locking database");
                        continue;
                    };
                    let conn = guard.conn();
                    let Ok(settings) = crate::db::settings_repo::get_settings(conn) else {
                        continue;
                    };
                    let Ok(tz) = studynexus_core::streak::parse_timezone(&settings.timezone) else {
                        continue;
                    };
                    let overview = if need_overview {
                        match crate::db::today_repo::get_today_overview(conn, now_utc) {
                            Ok(ov) => ov,
                            Err(_) => continue,
                        }
                    } else {
                        let today_str = now_utc
                            .with_timezone(&tz)
                            .date_naive()
                            .format("%Y-%m-%d")
                            .to_string();
                        crate::db::models::TodayOverview {
                            today_date: today_str,
                            date_label: String::new(),
                            greeting_period: String::new(),
                            is_empty: true,
                            week_days: Vec::new(),
                            week_total_minutes: 0,
                            daily_goal_minutes: 60,
                            next_up: Vec::new(),
                            available_topics: Vec::new(),
                            all_available_topics: Vec::new(),
                        }
                    };
                    // A class just after midnight has its reminder on the day before.
                    let soon = now_utc + chrono::Duration::minutes(pre_mins);
                    let local_date =
                        |t: chrono::DateTime<chrono::Utc>| t.with_timezone(&tz).date_naive();
                    let tomorrow = if local_date(soon) != local_date(now_utc) {
                        crate::db::today_repo::get_today_overview(conn, soon).ok()
                    } else {
                        None
                    };
                    let (today_qualified, streak) = if prefs.streak_nudge_enabled {
                        match crate::db::session_repo::get_stats(conn, now_utc) {
                            Ok(st) => (st.today_qualified, st.display_streak),
                            Err(_) => continue,
                        }
                    } else {
                        (false, 0)
                    };
                    Some((tz, overview, tomorrow, today_qualified, streak))
                };

                if let Some((tz, overview, tomorrow, today_qualified, streak)) = eval_result {
                    for day in std::iter::once(&overview).chain(&tomorrow) {
                        let due = evaluate_due_reminders(
                            now_utc,
                            tz,
                            day,
                            today_qualified,
                            streak,
                            &prefs,
                            &mut fired_keys,
                        );
                        for reminder in due {
                            send_native_notification(&app, &reminder.title, &reminder.body);
                        }
                    }
                }
            }
        })
        .ok();
}

#[cfg(test)]
mod float_tests {
    use super::fit_expanded_float;

    #[test]
    fn open_checklist_stays_on_screen() {
        // Room below: it stays where it is.
        assert_eq!(fit_expanded_float(16.0, 0.0, 1000.0), (16.0, 420.0));
        // Near the bottom it moves up, also on a monitor that does not start at 0.
        assert_eq!(fit_expanded_float(850.0, 0.0, 1000.0), (572.0, 420.0));
        assert_eq!(fit_expanded_float(-60.0, -1000.0, 0.0), (-428.0, 420.0));
        // On a very short screen it is also made shorter.
        assert_eq!(fit_expanded_float(200.0, 0.0, 300.0), (8.0, 284.0));
    }
}
