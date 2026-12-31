use crate::config::APP_VERSION;
use crate::db::schema_version;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::storage::{resolve_upload_path, K_SECRET};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use chrono::Utc;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as JsonValue};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use uuid::Uuid;

pub const BACKUP_FORMAT: &str = "gancook-backup";
const MAX_IMPORT_FILE_BYTES: usize = 30 * 1024 * 1024;
const KEEP_SNAPSHOTS: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub format: String,
    pub format_version: i64,
    pub kind: String,
    pub app_version: String,
    pub schema_version: i64,
    pub exported_at: String,
    pub tables: HashMap<String, Vec<Map<String, JsonValue>>>,
    #[serde(default)]
    pub files: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub kind: String,
    pub rows: usize,
    pub records: usize,
    pub files: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped: Option<usize>,
}

fn is_valid_upload_rel_path(rel: &str) -> bool {
    let Some((dir, file)) = rel.split_once('/') else {
        return false;
    };
    if !matches!(
        dir,
        "dishes" | "avatars" | "posters" | "prep" | "photos" | "drinks" | "media" | "fridge"
    ) {
        return false;
    }
    if file.contains('/') || file.contains('\\') || file.is_empty() {
        return false;
    }
    let Some((stem, ext)) = file.rsplit_once('.') else {
        return false;
    };
    if stem.is_empty()
        || !stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return false;
    }
    matches!(ext, "webp" | "png" | "jpg" | "jpeg" | "svg" | "mp4" | "mov")
}

fn user_tables(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows
        .into_iter()
        .filter(|n| !n.starts_with("__") && !n.starts_with("_gancook_"))
        .collect())
}

fn table_columns(conn: &Connection, table: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info(\"{table}\")"))?;
    let cols = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(cols)
}

fn select_all_rows(conn: &Connection, table: &str) -> AppResult<Vec<Map<String, JsonValue>>> {
    let cols = table_columns(conn, table)?;
    let mut stmt = conn.prepare(&format!("SELECT * FROM \"{table}\""))?;
    let mut rows = stmt.query([])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut obj = Map::new();
        for (idx, col) in cols.iter().enumerate() {
            let val = match row.get_ref(idx)? {
                ValueRef::Null => JsonValue::Null,
                ValueRef::Integer(i) => JsonValue::from(i),
                ValueRef::Real(f) => JsonValue::from(f),
                ValueRef::Text(t) => JsonValue::String(String::from_utf8_lossy(t).into_owned()),
                ValueRef::Blob(b) => JsonValue::String(BASE64_STD.encode(b)),
            };
            obj.insert(col.clone(), val);
        }
        out.push(obj);
    }
    Ok(out)
}

fn json_to_sql(v: &JsonValue) -> SqlValue {
    match v {
        JsonValue::Null => SqlValue::Null,
        JsonValue::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(u) = n.as_u64() {
                SqlValue::Integer(u as i64)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                SqlValue::Null
            }
        }
        JsonValue::String(s) => SqlValue::Text(s.clone()),
        JsonValue::Array(_) | JsonValue::Object(_) => SqlValue::Text(v.to_string()),
    }
}

fn list_local_uploads(root: &Path, dir: &Path, prefix: &str, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let path = entry.path();
        if path.is_dir() {
            list_local_uploads(root, &path, &rel, out);
        } else if is_valid_upload_rel_path(&rel) {
            out.push(rel);
        }
    }
}

fn read_upload_files(upload_dir: &Path, rels: &[String]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for rel in rels {
        if !is_valid_upload_rel_path(rel) {
            continue;
        }
        let Some(abs) = resolve_upload_path(upload_dir, rel) else {
            continue;
        };
        if let Ok(bytes) = fs::read(abs) {
            map.insert(rel.clone(), BASE64_STD.encode(bytes));
        }
    }
    map
}

fn write_upload_file(upload_dir: &Path, rel: &str, b64: &str) -> bool {
    if !is_valid_upload_rel_path(rel) {
        return false;
    }
    let Some(abs) = resolve_upload_path(upload_dir, rel) else {
        return false;
    };
    let Ok(bytes) = BASE64_STD.decode(b64) else {
        return false;
    };
    if bytes.is_empty() || bytes.len() > MAX_IMPORT_FILE_BYTES {
        return false;
    }
    if let Some(parent) = abs.parent() {
        if fs::create_dir_all(parent).is_err() {
            return false;
        }
    }
    fs::write(abs, bytes).is_ok()
}

pub fn create_backup(state: &AppState, kind: &str) -> AppResult<BackupFile> {
    let kind = if kind == "dishes" { "dishes" } else { "full" };
    let conn = state.db.get()?;
    let mut tables = HashMap::new();
    let mut file_paths = Vec::new();

    if kind == "full" {
        for t in user_tables(&conn)? {
            let mut rows = select_all_rows(&conn, &t)?;
            if t == "settings" {
                rows.retain(|r| r.get("key").and_then(|v| v.as_str()) != Some(K_SECRET));
            }
            tables.insert(t, rows);
        }
        list_local_uploads(
            &state.config.upload_dir,
            &state.config.upload_dir,
            "",
            &mut file_paths,
        );
    } else {
        tables.insert(
            "dish_categories".to_string(),
            select_all_rows(&conn, "dish_categories")?,
        );
        let mut dishes = select_all_rows(&conn, "dishes")?;
        for d in &mut dishes {
            d.insert("created_by".to_string(), JsonValue::Null);
            if let Some(p) = d.get("image_path").and_then(|v| v.as_str()) {
                file_paths.push(p.to_string());
            }
        }
        tables.insert("dishes".to_string(), dishes);

        let mut dish_photos = select_all_rows(&conn, "dish_photos")?;
        for dp in &mut dish_photos {
            dp.insert("created_by".to_string(), JsonValue::Null);
            dp.insert("media_asset_id".to_string(), JsonValue::Null);
            if let Some(p) = dp.get("image_path").and_then(|v| v.as_str()) {
                file_paths.push(p.to_string());
            }
            if let Some(tp) = dp.get("thumb_path").and_then(|v| v.as_str()) {
                file_paths.push(tp.to_string());
            }
        }
        tables.insert("dish_photos".to_string(), dish_photos);
    }

    let files = read_upload_files(&state.config.upload_dir, &file_paths);

    Ok(BackupFile {
        format: BACKUP_FORMAT.to_string(),
        format_version: 1,
        kind: kind.to_string(),
        app_version: format!("v{APP_VERSION}"),
        schema_version: schema_version(&conn),
        exported_at: Utc::now().to_rfc3339(),
        tables,
        files,
    })
}

pub fn parse_backup(conn: &Connection, raw: &[u8]) -> AppResult<BackupFile> {
    let b: BackupFile = serde_json::from_slice(raw)
        .map_err(|_| AppError::bad_request("BAD_FORMAT", "Invalid GanCook backup JSON"))?;
    if b.format != BACKUP_FORMAT || b.format_version != 1 {
        return Err(AppError::bad_request(
            "BAD_FORMAT",
            "Unsupported backup format or version",
        ));
    }
    if b.kind != "full" && b.kind != "dishes" {
        return Err(AppError::bad_request("BAD_FORMAT", "Invalid backup kind"));
    }
    let max_schema = schema_version(conn).max(8);
    if b.schema_version > max_schema {
        return Err(AppError::bad_request(
            "NEWER_SCHEMA",
            "Backup was created by a newer schema version",
        ));
    }
    Ok(b)
}

fn snapshot_current(state: &AppState) -> AppResult<()> {
    let dir = state.config.data_dir.join("backups");
    fs::create_dir_all(&dir)?;
    let ts = Utc::now().format("%Y%m%d-%H%M%S");
    let snap = create_backup(state, "full")?;
    let json = serde_json::to_vec(&snap)?;
    fs::write(dir.join(format!("before-import-{ts}.json")), json)?;

    let mut existing: Vec<String> = fs::read_dir(&dir)?
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("before-import-") && n.ends_with(".json") {
                Some(n)
            } else {
                None
            }
        })
        .collect();
    existing.sort();
    existing.reverse();
    for old in existing.into_iter().skip(KEEP_SNAPSHOTS) {
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(())
}

pub fn import_backup(
    state: &AppState,
    backup: BackupFile,
    acting_user_id: &str,
) -> AppResult<ImportSummary> {
    if backup.kind == "full" {
        restore_full(state, backup)
    } else {
        merge_dishes(state, backup, acting_user_id)
    }
}

fn restore_full(state: &AppState, backup: BackupFile) -> AppResult<ImportSummary> {
    snapshot_current(state)?;

    let mut conn = state.db.get()?;
    let existing = user_tables(&conn)?;
    let existing_set: HashSet<String> = existing.iter().cloned().collect();

    // Preserve local machine's storage.* settings
    let keep_storage: Vec<(String, Option<String>)> = if existing_set.contains("settings") {
        let mut stmt = conn.prepare("SELECT key, value FROM settings WHERE key LIKE 'storage.%'")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    } else {
        Vec::new()
    };

    let mut rows_inserted = 0usize;
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;

    let tx_result: AppResult<()> = (|| {
        let tx = conn.transaction()?;
        for t in &existing {
            tx.execute(&format!("DELETE FROM \"{t}\""), [])?;
        }
        for (table, list) in &backup.tables {
            if !existing_set.contains(table) {
                continue;
            }
            let cols: HashSet<String> = table_columns(&tx, table)?.into_iter().collect();
            for row in list {
                let keys: Vec<&String> = row.keys().filter(|k| cols.contains(*k)).collect();
                if keys.is_empty() {
                    continue;
                }
                let col_list = keys
                    .iter()
                    .map(|k| format!("\"{k}\""))
                    .collect::<Vec<_>>()
                    .join(", ");
                let placeholders = vec!["?"; keys.len()].join(", ");
                let sql = format!("INSERT INTO \"{table}\" ({col_list}) VALUES ({placeholders})");
                let vals: Vec<SqlValue> = keys.iter().map(|k| json_to_sql(&row[*k])).collect();
                tx.execute(&sql, params_from_iter(vals))?;
                rows_inserted += 1;
            }
        }
        for (k, v) in &keep_storage {
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                rusqlite::params![k, v],
            )?;
        }

        // Verify referential integrity before commit
        let mut fk_stmt = tx.prepare("PRAGMA foreign_key_check")?;
        let mut fk_rows = fk_stmt.query([])?;
        if fk_rows.next()?.is_some() {
            return Err(AppError::bad_request(
                "FK_CHECK_FAILED",
                "Foreign key check failed on imported backup",
            ));
        }
        drop(fk_rows);
        drop(fk_stmt);

        tx.commit()?;
        Ok(())
    })();

    let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
    tx_result?;

    let mut files_written = 0usize;
    for (rel, b64) in &backup.files {
        if write_upload_file(&state.config.upload_dir, rel, b64) {
            files_written += 1;
        }
    }

    Ok(ImportSummary {
        kind: "full".to_string(),
        rows: rows_inserted,
        records: rows_inserted,
        files: files_written,
        added: None,
        skipped: None,
    })
}

fn merge_dishes(
    state: &AppState,
    backup: BackupFile,
    acting_user_id: &str,
) -> AppResult<ImportSummary> {
    let mut conn = state.db.get()?;
    let cats = backup
        .tables
        .get("dish_categories")
        .cloned()
        .unwrap_or_default();
    let dish_rows = backup.tables.get("dishes").cloned().unwrap_or_default();
    let dish_photo_rows = backup.tables.get("dish_photos").cloned().unwrap_or_default();
    let mut photos_by_old_dish: HashMap<String, Vec<Map<String, JsonValue>>> = HashMap::new();
    for dp in dish_photo_rows {
        if let Some(old_did) = dp.get("dish_id").and_then(|v| v.as_str()) {
            photos_by_old_dish
                .entry(old_did.to_string())
                .or_default()
                .push(dp);
        }
    }

    let mut local_cats = select_all_rows(&conn, "dish_categories")?;
    let mut local_dish_names: HashSet<String> = {
        let mut stmt = conn.prepare("SELECT name FROM dishes")?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .map(|n| n.trim().to_lowercase())
            .collect()
    };

    let cat_cols: HashSet<String> = table_columns(&conn, "dish_categories")?
        .into_iter()
        .collect();
    let mut cat_map: HashMap<String, String> = HashMap::new();
    let mut pending_files: Vec<(String, String)> = Vec::new();
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut rows = 0usize;

    let tx = conn.transaction()?;

    // Parents first, then children
    let mut ordered_cats = cats;
    ordered_cats.sort_by_key(|c| c.get("parent_id").and_then(|v| v.as_str()).is_some() as u8);

    for c in ordered_cats {
        let id = c
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let name = c
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if id.is_empty() || name.is_empty() {
            continue;
        }
        let parent: Option<String> = c
            .get("parent_id")
            .and_then(|v| v.as_str())
            .and_then(|pid| cat_map.get(pid).cloned());

        let existing_id = local_cats
            .iter()
            .find(|l| l.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
            .or_else(|| {
                local_cats.iter().find(|l| {
                    l.get("name").and_then(|v| v.as_str()).map(|s| s.trim()) == Some(name.as_str())
                        && l.get("parent_id").and_then(|v| v.as_str()) == parent.as_deref()
                })
            })
            .and_then(|l| l.get("id").and_then(|v| v.as_str()))
            .map(|s| s.to_string());

        if let Some(found) = existing_id {
            cat_map.insert(id, found);
            continue;
        }

        let new_id = Uuid::new_v4().to_string();
        let mut row = c.clone();
        row.insert("id".to_string(), JsonValue::String(new_id.clone()));
        row.insert(
            "parent_id".to_string(),
            parent
                .clone()
                .map(JsonValue::String)
                .unwrap_or(JsonValue::Null),
        );
        let keys: Vec<&String> = row.keys().filter(|k| cat_cols.contains(*k)).collect();
        let col_list = keys
            .iter()
            .map(|k| format!("\"{k}\""))
            .collect::<Vec<_>>()
            .join(", ");
        let placeholders = vec!["?"; keys.len()].join(", ");
        let sql = format!("INSERT INTO dish_categories ({col_list}) VALUES ({placeholders})");
        let vals: Vec<SqlValue> = keys.iter().map(|k| json_to_sql(&row[*k])).collect();
        tx.execute(&sql, params_from_iter(vals))?;

        local_cats.push(row);
        cat_map.insert(id, new_id);
        rows += 1;
    }

    for d in dish_rows {
        let name = d
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let lower = name.to_lowercase();
        if local_dish_names.contains(&lower) {
            skipped += 1;
            continue;
        }

        let id = Uuid::new_v4().to_string();
        let old_dish_id = d
            .get("id")
            .and_then(|v| v.as_str())
            .map(ToString::to_string);
        let mut image_path: Option<String> = None;
        let mut copied_paths: HashMap<String, String> = HashMap::new();
        if let Some(src) = d.get("image_path").and_then(|v| v.as_str()) {
            if let Some(b64) = backup.files.get(src) {
                let ext = src.rsplit('.').next().unwrap_or("webp");
                let ext_clean = if matches!(ext, "webp" | "png" | "jpg" | "jpeg" | "svg") {
                    ext
                } else {
                    "webp"
                };
                let rel = format!("dishes/{}.{ext_clean}", Uuid::new_v4());
                pending_files.push((rel.clone(), b64.clone()));
                copied_paths.insert(src.to_string(), rel.clone());
                image_path = Some(rel);
            }
        }

        let desc = d
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let tags = match d.get("tags") {
            Some(JsonValue::String(s)) => s.clone(),
            Some(other) if !other.is_null() => other.to_string(),
            _ => "[]".to_string(),
        };
        let status = match d.get("status").and_then(|v| v.as_str()) {
            Some("archived") => "archived",
            _ => "active",
        };
        let menu_stage = match d.get("menu_stage").and_then(|v| v.as_str()) {
            Some("prep") => "prep",
            _ => "formal",
        };
        let prep_kind = if menu_stage == "prep" {
            match d.get("prep_kind").and_then(|v| v.as_str()) {
                Some("learning") => Some("learning"),
                _ => Some("wishlist"),
            }
        } else {
            None
        };
        let recipe_md = d
            .get("recipe_md")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let source_url = d
            .get("source_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let cat = d
            .get("category")
            .and_then(|v| v.as_str())
            .and_then(|c| cat_map.get(c).cloned());
        let subcat = d
            .get("subcategory")
            .and_then(|v| v.as_str())
            .and_then(|c| cat_map.get(c).cloned());
        let pinned = match d.get("pinned") {
            Some(JsonValue::Bool(b)) => i64::from(*b),
            Some(JsonValue::Number(n)) => i64::from(n.as_i64().unwrap_or(0) != 0),
            _ => 0,
        };

        tx.execute(
            "INSERT INTO dishes (id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, menu_stage, prep_kind, recipe_md, source_url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            rusqlite::params![
                id,
                name,
                desc,
                image_path,
                tags,
                status,
                cat,
                subcat,
                pinned,
                acting_user_id,
                menu_stage,
                prep_kind,
                recipe_md,
                source_url
            ],
        )?;

        let mut inserted_photos = 0usize;
        if let Some(ref old_id) = old_dish_id {
            if let Some(dp_list) = photos_by_old_dish.get(old_id) {
                for (idx, dp) in dp_list.iter().enumerate() {
                    let Some(src) = dp.get("image_path").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let new_rel = if let Some(existing_rel) = copied_paths.get(src) {
                        Some(existing_rel.clone())
                    } else if let Some(b64) = backup.files.get(src) {
                        let ext = src.rsplit('.').next().unwrap_or("webp");
                        let ext_clean = if matches!(ext, "webp" | "png" | "jpg" | "jpeg" | "svg") {
                            ext
                        } else {
                            "webp"
                        };
                        let rel = format!("dishes/{}.{ext_clean}", Uuid::new_v4());
                        pending_files.push((rel.clone(), b64.clone()));
                        copied_paths.insert(src.to_string(), rel.clone());
                        Some(rel)
                    } else {
                        None
                    };
                    let Some(rel) = new_rel else { continue };
                    let is_cover = match dp.get("is_cover") {
                        Some(JsonValue::Bool(b)) => i64::from(*b),
                        Some(JsonValue::Number(n)) => i64::from(n.as_i64().unwrap_or(0) != 0),
                        _ => i64::from(idx == 0),
                    };
                    let sort = dp
                        .get("sort")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(idx as i64);
                    tx.execute(
                        "INSERT INTO dish_photos (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by)
                         VALUES (?1, ?2, ?3, NULL, NULL, ?4, ?5, ?6)",
                        rusqlite::params![
                            Uuid::new_v4().to_string(),
                            id,
                            rel,
                            is_cover,
                            sort,
                            acting_user_id
                        ],
                    )?;
                    inserted_photos += 1;
                }
            }
        }
        if inserted_photos == 0 {
            if let Some(ref rel) = image_path {
                tx.execute(
                    "INSERT INTO dish_photos (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by)
                     VALUES (?1, ?2, ?3, NULL, NULL, 1, 0, ?4)",
                    rusqlite::params![Uuid::new_v4().to_string(), id, rel, acting_user_id],
                )?;
            }
        }

        local_dish_names.insert(lower);
        added += 1;
        rows += 1;
    }

    tx.commit()?;

    let mut files = 0usize;
    for (rel, b64) in pending_files {
        if write_upload_file(&state.config.upload_dir, &rel, &b64) {
            files += 1;
        }
    }

    Ok(ImportSummary {
        kind: "dishes".to_string(),
        rows,
        records: rows,
        files,
        added: Some(added),
        skipped: Some(skipped),
    })
}
