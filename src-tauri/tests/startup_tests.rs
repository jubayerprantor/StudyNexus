use studynexus_desktop_lib::desktop::{record_run_version, should_start_hidden};

fn args(flags: &[&str]) -> Vec<String> {
    std::iter::once("studynexus-desktop.exe")
        .chain(flags.iter().copied())
        .map(String::from)
        .collect()
}

#[test]
fn start_in_tray_applies_to_every_launch() {
    assert!(should_start_hidden(&args(&[]), true, false));
    assert!(should_start_hidden(&args(&["--autostart"]), true, false));
    assert!(!should_start_hidden(&args(&[]), false, false));
    assert!(!should_start_hidden(&args(&["--autostart"]), false, false));
}

#[test]
fn first_launch_after_an_update_shows_the_window() {
    // The updater passes the old launch arguments on, so --autostart can still be there.
    assert!(!should_start_hidden(&args(&["--autostart"]), true, true));
    assert!(should_start_hidden(&args(&["--tray"]), false, true));
}

#[test]
fn run_version_is_new_once_per_version() {
    let dir = tempfile::tempdir().unwrap();
    assert!(record_run_version(dir.path(), "0.1.1"));
    assert!(!record_run_version(dir.path(), "0.1.1"));
    assert!(record_run_version(dir.path(), "0.1.2"));
}
