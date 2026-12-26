//! `--smoke-test`: starts the real app, waits until Home shows its data, and exits.
//!
//! Exit code 0 and `SMOKE_TEST_OK` mean that it worked. The release workflow runs this on every
//! installer. It uses an app id of its own, so it never opens real study data and does not talk
//! to a StudyNexus that is already running.

use std::io::Write;

use tauri::{plugin::TauriPlugin, AppHandle, Config, Manager, Runtime};

const APP_ID: &str = "com.studynexus.smoketest";

fn is_requested(mut args: impl Iterator<Item = String>, env: Option<String>) -> bool {
    env.as_deref() == Some("1") || args.any(|arg| arg == "--smoke-test")
}

pub fn is_enabled() -> bool {
    is_requested(
        std::env::args().skip(1),
        std::env::var("STUDYNEXUS_SMOKE_TEST").ok(),
    )
}

/// Moves the app to an empty data folder.
pub fn isolate(config: &mut Config) {
    config.identifier = APP_ID.into();
    for base in [dirs::data_dir(), dirs::data_local_dir(), dirs::config_dir()]
        .into_iter()
        .flatten()
    {
        let _ = std::fs::remove_dir_all(base.join(APP_ID));
    }
}

/// Tells the page to report back.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("smoke-test")
        .js_init_script("window.__STUDYNEXUS_SMOKE_TEST__ = true;".to_string())
        .build()
}

/// Called by the page: without an error when Home shows its data. Does nothing in normal use.
#[tauri::command]
pub fn report_smoke_test<R: Runtime>(app: AppHandle<R>, error: Option<String>) {
    if !is_enabled() {
        return;
    }
    let window_is_visible = app
        .get_webview_window("main")
        .is_some_and(|win| win.is_visible().unwrap_or(false));
    let error = error.or_else(|| (!window_is_visible).then(|| "main window is hidden".into()));
    let line = match &error {
        None => "SMOKE_TEST_OK".to_string(),
        Some(err) => format!("SMOKE_TEST_FAILED: {err}"),
    };
    let _ = writeln!(std::io::stdout(), "{line}");
    // The Windows app has no console, so its output can get lost.
    if let Some(path) = std::env::var_os("STUDYNEXUS_SMOKE_TEST_OUT") {
        let _ = std::fs::write(path, format!("{line}\n"));
    }
    app.exit(i32::from(error.is_some()));
}

#[cfg(test)]
mod tests {
    use super::is_requested;

    #[test]
    fn only_runs_when_asked() {
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(!is_requested(args(&[]).into_iter(), None));
        assert!(!is_requested(
            args(&["--autostart"]).into_iter(),
            Some("0".into())
        ));
        assert!(is_requested(args(&["--smoke-test"]).into_iter(), None));
        assert!(is_requested(args(&[]).into_iter(), Some("1".into())));
    }
}
