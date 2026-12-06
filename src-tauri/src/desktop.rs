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

/// Shows and focuses the main StudyNexus window.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// Opens or focuses the always-on-top compact Float Timer window.
pub fn open_float_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if let Some(win) = app.get_webview_window("float") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_always_on_top(true);
        let _ = win.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        app,
        "float",
        WebviewUrl::App("index.html?window=float".into()),
    )
    .title("StudyNexus Timer")
    .inner_size(320.0, 160.0)
    .resizable(false)
    .always_on_top(true)
    .build()?;
    Ok(())
}

/// Closes the Float Timer window if open.
pub fn close_float_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(win) = app.get_webview_window("float") {
        let _ = win.close();
    }
}

/// Sends a native OS notification for timer phase transitions or completed sessions.
pub fn send_native_notification<R: Runtime>(app: &AppHandle<R>, title: &str, body: &str) {
    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();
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
    let toggle_item =
        MenuItem::with_id(app, "tray_toggle", "Start / Pause Timer", true, None::<&str>)?;
    let stop_item = MenuItem::with_id(app, "tray_stop", "Stop & Log", true, None::<&str>)?;
    let float_item =
        MenuItem::with_id(app, "tray_float", "Float Timer Window", true, None::<&str>)?;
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
                let _ = open_float_window(app);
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

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

/// Registers a global start/pause shortcut (`Ctrl+Shift+Space` / `Super+Shift+Space`).
/// Fails softly if the OS shortcut is already claimed by another application.
pub fn setup_global_shortcut<R: Runtime>(app: &App<R>) {
    #[cfg(target_os = "macos")]
    let mods = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let mods = Modifiers::CONTROL | Modifiers::SHIFT;

    let shortcut = Shortcut::new(Some(mods), Code::Space);
    let _ = app
        .global_shortcut()
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_timer_from_shell(app);
            }
        });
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
    }
    let _ = app.emit("timer:state", &result.timer);
    update_tray_tooltip(app, &result.timer);
}
