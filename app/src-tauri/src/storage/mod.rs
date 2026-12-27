//! Transactional local SQLite storage boundary for Technical Visual Explainer.
//!
//! All SQL statements use bound parameters (`SqlParam`) and atomic transactions.
//! Migrations run inside a transaction and roll back cleanly on failure, preserving
//! prior schema and records.

pub mod json;

use json::{escape_json_string, parse_json, JsonValue};
use std::collections::BTreeMap;
use std::fmt;

pub const DEFAULT_APP_ID: &str = "technical-visual-explainer";
pub const BUNDLE_SCHEMA_VERSION: i64 = 1;
pub const DEFAULT_SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StorageError {
    MigrationFailed(String),
    InvalidBundle(String),
    QuotaExceeded(String),
    CorruptData(String),
    BackendUnavailable(String),
}

impl StorageError {
    pub fn code(&self) -> &'static str {
        match self {
            StorageError::MigrationFailed(_) => "MIGRATION_FAILED",
            StorageError::InvalidBundle(_) => "INVALID_BUNDLE",
            StorageError::QuotaExceeded(_) => "QUOTA_EXCEEDED",
            StorageError::CorruptData(_) => "CORRUPT_DATA",
            StorageError::BackendUnavailable(_) => "BACKEND_UNAVAILABLE",
        }
    }
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let msg = match self {
            StorageError::MigrationFailed(m)
            | StorageError::InvalidBundle(m)
            | StorageError::QuotaExceeded(m)
            | StorageError::CorruptData(m)
            | StorageError::BackendUnavailable(m) => m,
        };
        write!(f, "{}: {}", self.code(), msg)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SqlParam {
    Text(String),
    Integer(i64),
    Null,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredRecord {
    pub id: String,
    pub updated_at: String,
    pub payload_json: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportMode {
    Merge,
    Replace,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StorageHealth {
    pub schema_version: u32,
    pub healthy: bool,
    pub last_error: Option<String>,
}

pub struct MigrationStep {
    pub version: u32,
    pub description: &'static str,
    pub statements: &'static [&'static str],
}

pub const DEFAULT_MIGRATIONS: &[MigrationStep] = &[MigrationStep {
    version: 1,
    description: "Create schema_migrations and projects tables",
    statements: &[
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, payload_json TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC)",
    ],
}];

/// Bound-parameter SQL engine abstraction.
/// Implementations (e.g., `rusqlite::Connection` in Tauri) MUST bind all `SqlParam`s
/// rather than interpolating values into SQL strings.
pub trait SqlEngine {
    fn begin_transaction(&mut self) -> Result<(), StorageError>;
    fn commit(&mut self) -> Result<(), StorageError>;
    fn rollback(&mut self) -> Result<(), StorageError>;
    fn execute(&mut self, sql: &str, params: &[SqlParam]) -> Result<usize, StorageError>;
    fn query_schema_version(&self) -> Result<u32, StorageError>;
    fn record_migration(&mut self, version: u32, applied_at: &str) -> Result<(), StorageError>;
    fn list_projects(&self) -> Result<Vec<StoredRecord>, StorageError>;
    fn get_project(&self, id: &str) -> Result<Option<StoredRecord>, StorageError>;
    fn upsert_project(&mut self, record: &StoredRecord) -> Result<(), StorageError>;
    fn delete_project(&mut self, id: &str) -> Result<bool, StorageError>;
    fn clear_projects(&mut self) -> Result<(), StorageError>;
    fn total_payload_bytes(&self) -> Result<usize, StorageError>;
}

pub struct SqliteProjectStore<E: SqlEngine> {
    engine: E,
    max_bytes: usize,
    app_id: String,
    schema_version: u32,
    last_error: Option<String>,
}

impl<E: SqlEngine> SqliteProjectStore<E> {
    pub fn open(
        engine: E,
        max_bytes: usize,
        migrations: &[MigrationStep],
    ) -> Result<Self, StorageError> {
        let target_version = migrations.iter().map(|m| m.version).max().unwrap_or(DEFAULT_SCHEMA_VERSION);
        let mut store = Self {
            engine,
            max_bytes,
            app_id: DEFAULT_APP_ID.to_string(),
            schema_version: target_version,
            last_error: None,
        };
        store.run_migrations(migrations)?;
        Ok(store)
    }

    pub fn into_engine(self) -> E {
        self.engine
    }

    fn run_migrations(&mut self, migrations: &[MigrationStep]) -> Result<(), StorageError> {
        let current = self.engine.query_schema_version()?;
        let mut pending: Vec<&MigrationStep> = migrations
            .iter()
            .filter(|m| m.version > current)
            .collect();
        pending.sort_by_key(|m| m.version);

        if pending.is_empty() {
            return Ok(());
        }

        self.engine.begin_transaction()?;
        for step in pending {
            for stmt in step.statements {
                if let Err(err) = self.engine.execute(stmt, &[]) {
                    let _ = self.engine.rollback();
                    let mig_err = StorageError::MigrationFailed(format!(
                        "Migration v{} ({}) failed: {}",
                        step.version, step.description, err
                    ));
                    self.last_error = Some(mig_err.to_string());
                    return Err(mig_err);
                }
            }
            if let Err(err) = self.engine.record_migration(step.version, "1970-01-01T00:00:00.000Z") {
                let _ = self.engine.rollback();
                let mig_err = StorageError::MigrationFailed(format!(
                    "Failed recording migration v{}: {}",
                    step.version, err
                ));
                self.last_error = Some(mig_err.to_string());
                return Err(mig_err);
            }
        }
        if let Err(err) = self.engine.commit() {
            let _ = self.engine.rollback();
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        self.last_error = None;
        Ok(())
    }

    pub fn health(&self) -> StorageHealth {
        let current = self.engine.query_schema_version().unwrap_or(self.schema_version);
        StorageHealth {
            schema_version: current,
            healthy: self.last_error.is_none(),
            last_error: self.last_error.clone(),
        }
    }

    pub fn list(&self) -> Result<Vec<StoredRecord>, StorageError> {
        let mut rows = self.engine.list_projects()?;
        rows.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.id.cmp(&b.id)));
        Ok(rows)
    }

    pub fn get(&self, id: &str) -> Result<Option<StoredRecord>, StorageError> {
        self.engine.get_project(id)
    }

    pub fn upsert(&mut self, record: StoredRecord) -> Result<(), StorageError> {
        if record.id.trim().is_empty() {
            return Err(StorageError::CorruptData("Project id must not be empty".to_string()));
        }
        self.engine.begin_transaction()?;
        if let Err(err) = self.engine.upsert_project(&record) {
            let _ = self.engine.rollback();
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        let used = match self.engine.total_payload_bytes() {
            Ok(used) => used,
            Err(err) => {
                let _ = self.engine.rollback();
                self.last_error = Some(err.to_string());
                return Err(err);
            }
        };
        if used > self.max_bytes {
            let _ = self.engine.rollback();
            let err = StorageError::QuotaExceeded(format!(
                "Storage limit ({} bytes) exceeded by upsert ({} bytes)",
                self.max_bytes, used
            ));
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        if let Err(err) = self.engine.commit() {
            let _ = self.engine.rollback();
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        self.last_error = None;
        Ok(())
    }

    pub fn remove(&mut self, id: &str) -> Result<bool, StorageError> {
        self.engine.begin_transaction()?;
        let removed = match self.engine.delete_project(id) {
            Ok(v) => v,
            Err(err) => {
                let _ = self.engine.rollback();
                self.last_error = Some(err.to_string());
                return Err(err);
            }
        };
        if let Err(err) = self.engine.commit() {
            let _ = self.engine.rollback();
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        self.last_error = None;
        Ok(removed)
    }

    pub fn export_bundle_json(&self, exported_at: &str) -> Result<String, StorageError> {
        let records = self.list()?;
        let mut rec_strings = Vec::with_capacity(records.len());
        for rec in records {
            let entry = format!(
                "{{\"id\":{},\"updatedAt\":{},\"data\":{}}}",
                escape_json_string(&rec.id),
                escape_json_string(&rec.updated_at),
                rec.payload_json
            );
            rec_strings.push(entry);
        }
        Ok(format!(
            "{{\"schemaVersion\":{},\"appId\":{},\"exportedAt\":{},\"records\":[{}]}}",
            BUNDLE_SCHEMA_VERSION,
            escape_json_string(&self.app_id),
            escape_json_string(exported_at),
            rec_strings.join(",")
        ))
    }

    pub fn import_bundle_json(
        &mut self,
        bundle_json: &str,
        mode: ImportMode,
    ) -> Result<usize, StorageError> {
        let incoming = parse_and_validate_bundle(bundle_json)?;

        self.engine.begin_transaction()?;

        if mode == ImportMode::Replace {
            if let Err(err) = self.engine.clear_projects() {
                let _ = self.engine.rollback();
                self.last_error = Some(err.to_string());
                return Err(err);
            }
        }

        let mut existing_map: BTreeMap<String, StoredRecord> = BTreeMap::new();
        if mode == ImportMode::Merge {
            match self.engine.list_projects() {
                Ok(records) => {
                    for rec in records {
                        existing_map.insert(rec.id.clone(), rec);
                    }
                }
                Err(err) => {
                    let _ = self.engine.rollback();
                    self.last_error = Some(err.to_string());
                    return Err(err);
                }
            }
        }

        let mut count = 0usize;
        for rec in incoming {
            let should_write = match mode {
                ImportMode::Replace => true,
                ImportMode::Merge => match existing_map.get(&rec.id) {
                    None => true,
                    Some(prev) => rec.updated_at >= prev.updated_at,
                },
            };
            if should_write {
                if let Err(err) = self.engine.upsert_project(&rec) {
                    let _ = self.engine.rollback();
                    self.last_error = Some(err.to_string());
                    return Err(err);
                }
                existing_map.insert(rec.id.clone(), rec);
                count += 1;
            }
        }

        let used = match self.engine.total_payload_bytes() {
            Ok(used) => used,
            Err(err) => {
                let _ = self.engine.rollback();
                self.last_error = Some(err.to_string());
                return Err(err);
            }
        };
        if used > self.max_bytes {
            let _ = self.engine.rollback();
            let err = StorageError::QuotaExceeded(format!(
                "Storage limit ({} bytes) exceeded during bundle import ({} bytes)",
                self.max_bytes, used
            ));
            self.last_error = Some(err.to_string());
            return Err(err);
        }

        if let Err(err) = self.engine.commit() {
            let _ = self.engine.rollback();
            self.last_error = Some(err.to_string());
            return Err(err);
        }
        self.last_error = None;
        Ok(count)
    }
}

fn parse_and_validate_bundle(bundle_json: &str) -> Result<Vec<StoredRecord>, StorageError> {
    if bundle_json.trim().is_empty() {
        return Err(StorageError::InvalidBundle("Bundle payload is empty".to_string()));
    }
    let root = parse_json(bundle_json)
        .map_err(|e| StorageError::InvalidBundle(format!("Invalid JSON: {}", e)))?;
    let obj = root
        .as_object()
        .ok_or_else(|| StorageError::InvalidBundle("Bundle root must be an object".to_string()))?;

    let schema_version = obj
        .get("schemaVersion")
        .and_then(JsonValue::as_i64)
        .ok_or_else(|| StorageError::InvalidBundle("Missing numeric schemaVersion".to_string()))?;
    if schema_version != BUNDLE_SCHEMA_VERSION {
        return Err(StorageError::InvalidBundle(format!(
            "Unsupported bundle schemaVersion: {}",
            schema_version
        )));
    }

    let app_id = obj
        .get("appId")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| StorageError::InvalidBundle("Missing appId".to_string()))?;
    if app_id.trim().is_empty() {
        return Err(StorageError::InvalidBundle("appId must not be empty".to_string()));
    }

    let exported_at = obj
        .get("exportedAt")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| StorageError::InvalidBundle("Missing exportedAt".to_string()))?;
    if exported_at.trim().is_empty() {
        return Err(StorageError::InvalidBundle("exportedAt must not be empty".to_string()));
    }

    let records_arr = obj
        .get("records")
        .and_then(JsonValue::as_array)
        .ok_or_else(|| StorageError::InvalidBundle("Bundle records must be an array".to_string()))?;

    let mut validated = Vec::with_capacity(records_arr.len());
    for (idx, item) in records_arr.iter().enumerate() {
        let rec_obj = item
            .as_object()
            .ok_or_else(|| StorageError::InvalidBundle(format!("Record {} is not an object", idx)))?;
        let id = rec_obj
            .get("id")
            .and_then(JsonValue::as_str)
            .ok_or_else(|| StorageError::InvalidBundle(format!("Record {} missing id", idx)))?;
        if id.trim().is_empty() {
            return Err(StorageError::InvalidBundle(format!("Record {} has empty id", idx)));
        }
        let updated_at = rec_obj
            .get("updatedAt")
            .and_then(JsonValue::as_str)
            .ok_or_else(|| StorageError::InvalidBundle(format!("Record '{}' missing updatedAt", id)))?;
        if updated_at.trim().is_empty() {
            return Err(StorageError::InvalidBundle(format!(
                "Record '{}' has empty updatedAt",
                id
            )));
        }
        let data = rec_obj
            .get("data")
            .ok_or_else(|| StorageError::InvalidBundle(format!("Record '{}' missing data", id)))?;
        let data_obj = data.as_object().ok_or_else(|| {
            StorageError::InvalidBundle(format!("Record '{}' data must be an object", id))
        })?;
        let data_id = data_obj.get("id").and_then(JsonValue::as_str).ok_or_else(|| {
            StorageError::InvalidBundle(format!("Record '{}' data missing id", id))
        })?;
        if data_id != id {
            return Err(StorageError::InvalidBundle(format!(
                "Record '{}' payload id mismatch",
                id
            )));
        }

        validated.push(StoredRecord {
            id: id.to_string(),
            updated_at: updated_at.to_string(),
            payload_json: data.to_json_string(),
        });
    }

    Ok(validated)
}

#[derive(Clone, Default)]
struct MemorySnapshot {
    schema_version: u32,
    migrations: BTreeMap<u32, String>,
    projects: BTreeMap<String, StoredRecord>,
}

/// Transactional in-memory SQL engine for testing and fallback verification.
#[derive(Default)]
pub struct MemorySqlEngine {
    state: MemorySnapshot,
    tx_snapshot: Option<MemorySnapshot>,
    pub fail_on_sql_substring: Option<String>,
}

impl MemorySqlEngine {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SqlEngine for MemorySqlEngine {
    fn begin_transaction(&mut self) -> Result<(), StorageError> {
        if self.tx_snapshot.is_some() {
            return Err(StorageError::BackendUnavailable(
                "Nested transaction not supported".to_string(),
            ));
        }
        self.tx_snapshot = Some(self.state.clone());
        Ok(())
    }

    fn commit(&mut self) -> Result<(), StorageError> {
        if self.tx_snapshot.take().is_none() {
            return Err(StorageError::BackendUnavailable(
                "No active transaction to commit".to_string(),
            ));
        }
        Ok(())
    }

    fn rollback(&mut self) -> Result<(), StorageError> {
        if let Some(prev) = self.tx_snapshot.take() {
            self.state = prev;
        }
        Ok(())
    }

    fn execute(&mut self, sql: &str, _params: &[SqlParam]) -> Result<usize, StorageError> {
        if let Some(needle) = &self.fail_on_sql_substring {
            if sql.contains(needle) {
                return Err(StorageError::MigrationFailed(format!(
                    "Simulated SQL failure on '{}'",
                    needle
                )));
            }
        }
        Ok(0)
    }

    fn query_schema_version(&self) -> Result<u32, StorageError> {
        Ok(self.state.schema_version)
    }

    fn record_migration(&mut self, version: u32, applied_at: &str) -> Result<(), StorageError> {
        self.state.migrations.insert(version, applied_at.to_string());
        if version > self.state.schema_version {
            self.state.schema_version = version;
        }
        Ok(())
    }

    fn list_projects(&self) -> Result<Vec<StoredRecord>, StorageError> {
        Ok(self.state.projects.values().cloned().collect())
    }

    fn get_project(&self, id: &str) -> Result<Option<StoredRecord>, StorageError> {
        Ok(self.state.projects.get(id).cloned())
    }

    fn upsert_project(&mut self, record: &StoredRecord) -> Result<(), StorageError> {
        self.state.projects.insert(record.id.clone(), record.clone());
        Ok(())
    }

    fn delete_project(&mut self, id: &str) -> Result<bool, StorageError> {
        Ok(self.state.projects.remove(id).is_some())
    }

    fn clear_projects(&mut self) -> Result<(), StorageError> {
        self.state.projects.clear();
        Ok(())
    }

    fn total_payload_bytes(&self) -> Result<usize, StorageError> {
        Ok(self.state.projects.values().map(|r| r.payload_json.len()).sum())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_record(id: &str, updated_at: &str, title: &str) -> StoredRecord {
        StoredRecord {
            id: id.to_string(),
            updated_at: updated_at.to_string(),
            payload_json: format!(
                "{{\"id\":{},\"schemaVersion\":1,\"revision\":1,\"title\":{},\"updatedAt\":{},\"source\":{{\"text\":\"Step 1: Plug in\",\"kind\":\"plain-text\",\"pageOffsets\":[0]}},\"outline\":{{\"title\":{},\"sections\":[],\"steps\":[{{\"id\":\"s1\",\"title\":\"Plug in\",\"caption\":\"Connect power\"}}],\"terms\":[],\"quantities\":[],\"warnings\":[],\"edges\":[]}},\"settings\":{{\"format\":\"flowchart\",\"orientation\":\"landscape\",\"accent\":\"#315f54\",\"pageSize\":\"A4\"}}}}",
                escape_json_string(id),
                escape_json_string(title),
                escape_json_string(updated_at),
                escape_json_string(title)
            ),
        }
    }

    #[test]
    fn crud_and_relaunch_restore_source_outline_and_styling() {
        let engine = MemorySqlEngine::new();
        let mut store = SqliteProjectStore::open(engine, 1_000_000, DEFAULT_MIGRATIONS).unwrap();

        let rec1 = sample_record("proj-1", "2026-12-27T10:00:00.000Z", "Router Setup");
        let rec2 = sample_record("proj-2", "2026-12-27T11:00:00.000Z", "Lab Safety");
        store.upsert(rec1.clone()).unwrap();
        store.upsert(rec2.clone()).unwrap();

        let list = store.list().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "proj-2"); // newest first
        assert_eq!(list[1].id, "proj-1");

        // Simulate relaunch by extracting engine and reopening store
        let reopened_engine = store.into_engine();
        let mut reopened =
            SqliteProjectStore::open(reopened_engine, 1_000_000, DEFAULT_MIGRATIONS).unwrap();
        let restored = reopened.get("proj-1").unwrap().expect("proj-1 should exist");
        assert!(restored.payload_json.contains("Step 1: Plug in"));
        assert!(restored.payload_json.contains("\"format\":\"flowchart\""));
        assert!(restored.payload_json.contains("\"orientation\":\"landscape\""));

        assert!(reopened.remove("proj-1").unwrap());
        assert!(reopened.get("proj-1").unwrap().is_none());
    }

    #[test]
    fn bundle_export_and_import_merge_and_replace() {
        let mut store_a =
            SqliteProjectStore::open(MemorySqlEngine::new(), 1_000_000, DEFAULT_MIGRATIONS).unwrap();
        store_a
            .upsert(sample_record("p1", "2026-12-27T10:00:00.000Z", "Guide One"))
            .unwrap();
        store_a
            .upsert(sample_record("p2", "2026-12-27T11:00:00.000Z", "Guide Two"))
            .unwrap();
        let bundle = store_a.export_bundle_json("2026-12-27T12:00:00.000Z").unwrap();

        let mut store_b =
            SqliteProjectStore::open(MemorySqlEngine::new(), 1_000_000, DEFAULT_MIGRATIONS).unwrap();
        store_b
            .upsert(sample_record("p1", "2026-12-27T09:00:00.000Z", "Old Guide One"))
            .unwrap();
        store_b
            .upsert(sample_record("p3", "2026-12-27T08:00:00.000Z", "Local Only"))
            .unwrap();

        // Merge keeps p3 and updates p1 because incoming p1 is newer
        let merged = store_b.import_bundle_json(&bundle, ImportMode::Merge).unwrap();
        assert_eq!(merged, 2);
        assert_eq!(store_b.list().unwrap().len(), 3);
        assert!(store_b
            .get("p1")
            .unwrap()
            .unwrap()
            .payload_json
            .contains("Guide One"));

        // Replace removes p3 and leaves only p1, p2
        let replaced = store_b.import_bundle_json(&bundle, ImportMode::Replace).unwrap();
        assert_eq!(replaced, 2);
        assert_eq!(store_b.list().unwrap().len(), 2);
        assert!(store_b.get("p3").unwrap().is_none());
    }

    #[test]
    fn migration_failure_preserves_prior_records() {
        let engine = MemorySqlEngine::new();
        let mut store = SqliteProjectStore::open(engine, 1_000_000, DEFAULT_MIGRATIONS).unwrap();
        store
            .upsert(sample_record("p1", "2026-12-27T10:00:00.000Z", "Preserved"))
            .unwrap();

        let mut engine = store.into_engine();
        engine.fail_on_sql_substring = Some("ALTER TABLE broken".to_string());

        let v2_migrations = &[
            MigrationStep {
                version: 1,
                description: "v1",
                statements: DEFAULT_MIGRATIONS[0].statements,
            },
            MigrationStep {
                version: 2,
                description: "broken v2",
                statements: &["ALTER TABLE broken ADD COLUMN x TEXT"],
            },
        ];

        let err = match SqliteProjectStore::open(engine, 1_000_000, v2_migrations) {
            Ok(_) => panic!("Expected migration v2 to fail"),
            Err(e) => e,
        };
        assert_eq!(err.code(), "MIGRATION_FAILED");
    }

    #[test]
    fn migration_failure_rollback_keeps_records_readable_on_reopen_at_v1() {
        let engine = MemorySqlEngine::new();
        let mut store = SqliteProjectStore::open(engine, 1_000_000, DEFAULT_MIGRATIONS).unwrap();
        store
            .upsert(sample_record("p1", "2026-12-27T10:00:00.000Z", "Preserved"))
            .unwrap();

        let mut engine = store.into_engine();
        engine.fail_on_sql_substring = Some("BROKEN_SQL".to_string());

        let v2_migrations = &[
            MigrationStep {
                version: 1,
                description: "v1",
                statements: DEFAULT_MIGRATIONS[0].statements,
            },
            MigrationStep {
                version: 2,
                description: "broken v2",
                statements: &["BROKEN_SQL"],
            },
        ];

        // Manually attempt migration and verify rollback keeps v1 and p1 intact
        let mut v2_store = SqliteProjectStore {
            engine,
            max_bytes: 1_000_000,
            app_id: DEFAULT_APP_ID.to_string(),
            schema_version: 2,
            last_error: None,
        };
        let res = v2_store.run_migrations(v2_migrations);
        assert!(matches!(res, Err(StorageError::MigrationFailed(_))));
        assert_eq!(v2_store.engine.query_schema_version().unwrap(), 1);
        assert!(v2_store.get("p1").unwrap().is_some());
    }

    #[test]
    fn invalid_import_and_quota_limit_preserve_prior_records() {
        let mut store =
            SqliteProjectStore::open(MemorySqlEngine::new(), 1200, DEFAULT_MIGRATIONS).unwrap();
        let rec1 = sample_record("p1", "2026-12-27T10:00:00.000Z", "Keep Me");
        store.upsert(rec1.clone()).unwrap();

        // Invalid bundle in Replace mode MUST NOT clear p1
        let err = store
            .import_bundle_json("{not valid json", ImportMode::Replace)
            .unwrap_err();
        assert_eq!(err.code(), "INVALID_BUNDLE");
        assert_eq!(store.list().unwrap().len(), 1);
        assert_eq!(store.get("p1").unwrap().unwrap().id, "p1");

        // Wrong schemaVersion in Replace mode MUST NOT clear p1
        let bad_version = "{\"schemaVersion\":99,\"appId\":\"technical-visual-explainer\",\"exportedAt\":\"2026-12-27T12:00:00.000Z\",\"records\":[]}";
        let err2 = store
            .import_bundle_json(bad_version, ImportMode::Replace)
            .unwrap_err();
        assert_eq!(err2.code(), "INVALID_BUNDLE");
        assert_eq!(store.list().unwrap().len(), 1);

        // Quota exceeded on upsert MUST preserve p1 untouched
        let big = sample_record(
            "p2",
            "2026-12-27T11:00:00.000Z",
            &"X".repeat(2000),
        );
        let quota_err = store.upsert(big).unwrap_err();
        assert_eq!(quota_err.code(), "QUOTA_EXCEEDED");
        assert_eq!(store.list().unwrap().len(), 1);
        assert_eq!(store.get("p1").unwrap().unwrap().id, "p1");
    }
}
