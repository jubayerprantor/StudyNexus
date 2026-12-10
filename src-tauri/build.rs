use std::fs;
use std::path::Path;

fn load_env_if_missing(path: &Path, keys: &[&str]) {
    let Ok(contents) = fs::read_to_string(path) else {
        return;
    };
    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").map(str::trim).unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        if !keys.contains(&key) || std::env::var_os(key).is_some() {
            continue;
        }
        let mut val = v.trim();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = &val[1..val.len() - 1];
        }
        if !val.is_empty() {
            println!("cargo:rustc-env={key}={val}");
        }
    }
}

fn main() {
    let keys = [
        "STUDYNEXUS_GDRIVE_CLIENT_ID",
        "STUDYNEXUS_GDRIVE_CLIENT_SECRET",
    ];
    for key in keys {
        println!("cargo:rerun-if-env-changed={key}");
    }
    println!("cargo:rerun-if-changed=../.env");
    println!("cargo:rerun-if-changed=.env");

    load_env_if_missing(Path::new("../.env"), &keys);
    load_env_if_missing(Path::new(".env"), &keys);

    tauri_build::build();
}
