//! Shared application state managed by Tauri.

use std::sync::{Arc, Mutex, MutexGuard};

use crate::db::Database;
use crate::timer::TimerService;

/// Thread-safe handle to the application's SQLite database and monotonic timer service.
pub struct AppState {
    db: Arc<Mutex<Database>>,
    pub timer: TimerService,
}

impl AppState {
    /// Wraps an initialized [`Database`] and restores any persisted timer checkpoint.
    pub fn new(db: Database) -> Result<Self, String> {
        let db = Arc::new(Mutex::new(db));
        let timer = TimerService::initialize(&db).map_err(|e| e.to_string())?;
        Ok(Self { db, timer })
    }

    /// Returns a cloned handle to the shared database mutex for background workers.
    pub fn db_arc(&self) -> Arc<Mutex<Database>> {
        Arc::clone(&self.db)
    }

    /// Acquires the database mutex lock.
    pub fn lock_db(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.db
            .lock()
            .map_err(|_| "database state lock poisoned".to_string())
    }
}
