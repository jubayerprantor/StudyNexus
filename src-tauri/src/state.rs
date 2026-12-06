//! Shared application state managed by Tauri.

use std::sync::{Mutex, MutexGuard};

use crate::db::Database;

/// Thread-safe handle to the application's SQLite database.
pub struct AppState {
    db: Mutex<Database>,
}

impl AppState {
    /// Wraps an initialized [`Database`] inside `AppState`.
    pub fn new(db: Database) -> Self {
        Self { db: Mutex::new(db) }
    }

    /// Acquires the database mutex lock.
    pub fn lock_db(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.db
            .lock()
            .map_err(|_| "database state lock poisoned".to_string())
    }
}
