use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tracing::warn;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct BatchRecord {
    pub id: String,
    pub chat_id: i64,
    pub tg_user_id: i64,
    pub started_at: i64,
    pub last_msg_at: i64,
    pub status: String,
    pub plan_json: Option<String>,
    pub receipt_msg_id: Option<i64>,
    pub created_resources_json: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct CollectingBatchSummary {
    pub batch: BatchRecord,
    pub msg_count: usize,
    pub image_count: usize,
}

#[derive(Debug, Clone)]
pub struct InboxMessage {
    pub id: String,
    pub batch_id: String,
    pub chat_id: i64,
    pub tg_user_id: i64,
    pub tg_message_id: i64,
    pub text: Option<String>,
    pub orig_image_path: Option<String>,
    pub vision_image_path: Option<String>,
    pub img_label: Option<String>,
    pub raw_media_path: Option<String>,
    pub video_path: Option<String>,
    pub media_kind: Option<String>,
    pub media_group_id: Option<String>,
    pub received_at: i64,
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create DB directory: {e}"))?;
            }
        }
        let conn = Connection::open(path)
            .map_err(|e| format!("Failed to open SQLite DB '{}': {e}", path.display()))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| format!("Failed to configure SQLite PRAGMAs: {e}"))?;

        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS bot_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS batches (
                id TEXT PRIMARY KEY,
                chat_id INTEGER NOT NULL,
                tg_user_id INTEGER NOT NULL,
                started_at INTEGER NOT NULL,
                last_msg_at INTEGER NOT NULL,
                status TEXT NOT NULL,
                plan_json TEXT,
                receipt_msg_id INTEGER,
                created_resources_json TEXT,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_batches_status_chat
                ON batches(status, chat_id, tg_user_id);

            CREATE TABLE IF NOT EXISTS inbox_messages (
                id TEXT PRIMARY KEY,
                batch_id TEXT NOT NULL,
                chat_id INTEGER NOT NULL,
                tg_user_id INTEGER NOT NULL,
                tg_message_id INTEGER NOT NULL,
                text TEXT,
                orig_image_path TEXT,
                vision_image_path TEXT,
                img_label TEXT,
                raw_media_path TEXT,
                video_path TEXT,
                media_kind TEXT,
                media_group_id TEXT,
                received_at INTEGER NOT NULL,
                FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_inbox_batch_recv
                ON inbox_messages(batch_id, received_at ASC);
            CREATE INDEX IF NOT EXISTS idx_inbox_chat_msgid
                ON inbox_messages(chat_id, tg_message_id);",
        )
        .map_err(|e| format!("Failed to initialize bot SQLite schema: {e}"))?;

        // Additive columns for existing bot.db upgrades (Live Photo / Motion Photo / Video)
        let mut stmt = conn
            .prepare("PRAGMA table_info(inbox_messages)")
            .map_err(|e| format!("PRAGMA table_info failed: {e}"))?;
        let cols: std::collections::HashSet<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(|e| format!("read table_info failed: {e}"))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("collect table_info failed: {e}"))?;
        drop(stmt);

        for (col, ddl) in [
            ("raw_media_path", "ALTER TABLE inbox_messages ADD COLUMN raw_media_path TEXT"),
            ("video_path", "ALTER TABLE inbox_messages ADD COLUMN video_path TEXT"),
            ("media_kind", "ALTER TABLE inbox_messages ADD COLUMN media_kind TEXT"),
            ("media_group_id", "ALTER TABLE inbox_messages ADD COLUMN media_group_id TEXT"),
        ] {
            if !cols.contains(col) {
                conn.execute(ddl, [])
                    .map_err(|e| format!("Failed adding {col} column: {e}"))?;
            }
        }
        Ok(())
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())
    }

    // ── Bot State ──

    pub fn get_state(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT value FROM bot_state WHERE key = ?1",
            params![key],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| format!("get_state({key}) failed: {e}"))
    }

    pub fn set_state(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO bot_state (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| format!("set_state({key}) failed: {e}"))?;
        Ok(())
    }

    pub fn get_last_update_id(&self) -> Result<Option<i64>, String> {
        match self.get_state("last_update_id")? {
            Some(v) => v
                .parse::<i64>()
                .map(Some)
                .map_err(|e| format!("Invalid last_update_id '{v}': {e}")),
            None => Ok(None),
        }
    }

    pub fn set_last_update_id(&self, update_id: i64) -> Result<(), String> {
        self.set_state("last_update_id", &update_id.to_string())
    }

    // ── Crash Recovery & Deduplication ──

    /// Resets any batches left in `flushing` from a previous abrupt shutdown back to `collecting`.
    pub fn recover_stuck_flushing_batches(&self, now: i64) -> Result<usize, String> {
        let conn = self.lock()?;
        let changed = conn
            .execute(
                "UPDATE batches SET status = 'collecting', updated_at = ?1 WHERE status = 'flushing'",
                params![now],
            )
            .map_err(|e| format!("recover_stuck_flushing_batches failed: {e}"))?;
        Ok(changed)
    }

    pub fn has_message(&self, chat_id: i64, tg_message_id: i64) -> Result<bool, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM inbox_messages WHERE chat_id = ?1 AND tg_message_id = ?2)",
            params![chat_id, tg_message_id],
            |r| r.get::<_, bool>(0),
        )
        .map_err(|e| format!("has_message failed: {e}"))
    }

    // ── Batch & Inbox Lifecycle ──

    pub fn get_active_collecting_batch(
        &self,
        chat_id: i64,
        tg_user_id: i64,
    ) -> Result<Option<BatchRecord>, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT id, chat_id, tg_user_id, started_at, last_msg_at, status,
                    plan_json, receipt_msg_id, created_resources_json, updated_at
             FROM batches
             WHERE chat_id = ?1 AND tg_user_id = ?2 AND status = 'collecting'
             ORDER BY started_at ASC
             LIMIT 1",
            params![chat_id, tg_user_id],
            row_to_batch,
        )
        .optional()
        .map_err(|e| format!("get_active_collecting_batch failed: {e}"))
    }

    pub fn get_or_create_collecting_batch(
        &self,
        chat_id: i64,
        tg_user_id: i64,
        now: i64,
    ) -> Result<BatchRecord, String> {
        if let Some(existing) = self.get_active_collecting_batch(chat_id, tg_user_id)? {
            return Ok(existing);
        }

        let id = Uuid::new_v4().simple().to_string();
        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO batches (id, chat_id, tg_user_id, started_at, last_msg_at, status, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'collecting', ?6)",
            params![id, chat_id, tg_user_id, now, now, now],
        )
        .map_err(|e| format!("insert collecting batch failed: {e}"))?;

        Ok(BatchRecord {
            id,
            chat_id,
            tg_user_id,
            started_at: now,
            last_msg_at: now,
            status: "collecting".to_string(),
            plan_json: None,
            receipt_msg_id: None,
            created_resources_json: None,
            updated_at: now,
        })
    }

    pub fn count_batch_images(&self, batch_id: &str) -> Result<usize, String> {
        let conn = self.lock()?;
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM inbox_messages
                 WHERE batch_id = ?1 AND img_label IS NOT NULL",
                params![batch_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("count_batch_images failed: {e}"))?;
        Ok(count.max(0) as usize)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn append_message(
        &self,
        batch_id: &str,
        chat_id: i64,
        tg_user_id: i64,
        tg_message_id: i64,
        text: Option<&str>,
        orig_image_path: Option<&str>,
        vision_image_path: Option<&str>,
        received_at: i64,
    ) -> Result<(InboxMessage, usize), String> {
        self.append_message_with_media(
            batch_id,
            chat_id,
            tg_user_id,
            tg_message_id,
            text,
            orig_image_path,
            vision_image_path,
            None,
            None,
            if orig_image_path.is_some() || vision_image_path.is_some() {
                Some("image")
            } else {
                None
            },
            None,
            received_at,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn append_message_with_media(
        &self,
        batch_id: &str,
        chat_id: i64,
        tg_user_id: i64,
        tg_message_id: i64,
        text: Option<&str>,
        orig_image_path: Option<&str>,
        vision_image_path: Option<&str>,
        raw_media_path: Option<&str>,
        video_path: Option<&str>,
        media_kind: Option<&str>,
        media_group_id: Option<&str>,
        received_at: i64,
    ) -> Result<(InboxMessage, usize), String> {
        let mut conn = self.lock()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("begin append_message tx failed: {e}"))?;

        let existing_images: i64 = tx
            .query_row(
                "SELECT count(*) FROM inbox_messages
                 WHERE batch_id = ?1 AND img_label LIKE 'img#%'",
                params![batch_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("count batch images failed: {e}"))?;

        let has_image = orig_image_path.is_some() || vision_image_path.is_some();
        let has_video_only = !has_image && video_path.is_some();
        let (img_label, total_images) = if has_image {
            let next_idx = existing_images + 1;
            (Some(format!("img#{next_idx}")), next_idx as usize)
        } else if has_video_only {
            let existing_vids: i64 = tx
                .query_row(
                    "SELECT count(*) FROM inbox_messages
                     WHERE batch_id = ?1 AND video_path IS NOT NULL AND orig_image_path IS NULL",
                    params![batch_id],
                    |r| r.get(0),
                )
                .map_err(|e| format!("count batch videos failed: {e}"))?;
            (
                Some(format!("vid#{}", existing_vids + 1)),
                existing_images.max(0) as usize,
            )
        } else {
            (None, existing_images.max(0) as usize)
        };

        let msg_id = Uuid::new_v4().simple().to_string();
        tx.execute(
            "INSERT INTO inbox_messages
             (id, batch_id, chat_id, tg_user_id, tg_message_id, text,
              orig_image_path, vision_image_path, img_label,
              raw_media_path, video_path, media_kind, media_group_id, received_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                msg_id,
                batch_id,
                chat_id,
                tg_user_id,
                tg_message_id,
                text,
                orig_image_path,
                vision_image_path,
                img_label,
                raw_media_path,
                video_path,
                media_kind,
                media_group_id,
                received_at
            ],
        )
        .map_err(|e| format!("insert inbox_message failed: {e}"))?;

        tx.execute(
            "UPDATE batches
             SET last_msg_at = MAX(last_msg_at, ?1), updated_at = ?1
             WHERE id = ?2",
            params![received_at, batch_id],
        )
        .map_err(|e| format!("update batch last_msg_at failed: {e}"))?;

        tx.commit()
            .map_err(|e| format!("commit append_message tx failed: {e}"))?;

        let record = InboxMessage {
            id: msg_id,
            batch_id: batch_id.to_string(),
            chat_id,
            tg_user_id,
            tg_message_id,
            text: text.map(ToString::to_string),
            orig_image_path: orig_image_path.map(ToString::to_string),
            vision_image_path: vision_image_path.map(ToString::to_string),
            img_label,
            raw_media_path: raw_media_path.map(ToString::to_string),
            video_path: video_path.map(ToString::to_string),
            media_kind: media_kind.map(ToString::to_string),
            media_group_id: media_group_id.map(ToString::to_string),
            received_at,
        };
        Ok((record, total_images))
    }

    pub fn list_collecting_batches(&self) -> Result<Vec<CollectingBatchSummary>, String> {
        let conn = self.lock()?;
        let mut stmt = conn
            .prepare(
                "SELECT b.id, b.chat_id, b.tg_user_id, b.started_at, b.last_msg_at, b.status,
                        b.plan_json, b.receipt_msg_id, b.created_resources_json, b.updated_at,
                        COUNT(m.id) AS msg_count,
                        SUM(CASE WHEN m.img_label IS NOT NULL THEN 1 ELSE 0 END) AS img_count
                 FROM batches b
                 LEFT JOIN inbox_messages m ON m.batch_id = b.id
                 WHERE b.status = 'collecting'
                 GROUP BY b.id
                 ORDER BY b.started_at ASC",
            )
            .map_err(|e| format!("prepare list_collecting_batches failed: {e}"))?;

        let rows = stmt
            .query_map([], |r| {
                let batch = row_to_batch(r)?;
                let msg_count: i64 = r.get(10)?;
                let img_count: Option<i64> = r.get(11)?;
                Ok(CollectingBatchSummary {
                    batch,
                    msg_count: msg_count.max(0) as usize,
                    image_count: img_count.unwrap_or(0).max(0) as usize,
                })
            })
            .map_err(|e| format!("query list_collecting_batches failed: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("read collecting batch row failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn get_batch(&self, batch_id: &str) -> Result<Option<BatchRecord>, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT id, chat_id, tg_user_id, started_at, last_msg_at, status,
                    plan_json, receipt_msg_id, created_resources_json, updated_at
             FROM batches WHERE id = ?1",
            params![batch_id],
            row_to_batch,
        )
        .optional()
        .map_err(|e| format!("get_batch failed: {e}"))
    }

    pub fn get_batch_messages(&self, batch_id: &str) -> Result<Vec<InboxMessage>, String> {
        let conn = self.lock()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, batch_id, chat_id, tg_user_id, tg_message_id, text,
                        orig_image_path, vision_image_path, img_label,
                        raw_media_path, video_path, media_kind, media_group_id, received_at
                 FROM inbox_messages
                 WHERE batch_id = ?1
                 ORDER BY received_at ASC, rowid ASC",
            )
            .map_err(|e| format!("prepare get_batch_messages failed: {e}"))?;

        let rows = stmt
            .query_map(params![batch_id], |r| {
                Ok(InboxMessage {
                    id: r.get(0)?,
                    batch_id: r.get(1)?,
                    chat_id: r.get(2)?,
                    tg_user_id: r.get(3)?,
                    tg_message_id: r.get(4)?,
                    text: r.get(5)?,
                    orig_image_path: r.get(6)?,
                    vision_image_path: r.get(7)?,
                    img_label: r.get(8)?,
                    raw_media_path: r.get(9)?,
                    video_path: r.get(10)?,
                    media_kind: r.get(11)?,
                    media_group_id: r.get(12)?,
                    received_at: r.get(13)?,
                })
            })
            .map_err(|e| format!("query get_batch_messages failed: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("read inbox_message row failed: {e}"))?);
        }
        Ok(out)
    }

    /// Atomically transitions a batch from `collecting` to `flushing`.
    /// Returns `true` iff this caller won the transition.
    pub fn mark_batch_flushing(&self, batch_id: &str, now: i64) -> Result<bool, String> {
        let conn = self.lock()?;
        let changed = conn
            .execute(
                "UPDATE batches SET status = 'flushing', updated_at = ?1
                 WHERE id = ?2 AND status = 'collecting'",
                params![now, batch_id],
            )
            .map_err(|e| format!("mark_batch_flushing failed: {e}"))?;
        Ok(changed == 1)
    }

    pub fn restore_batch_collecting(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'collecting', updated_at = ?1
             WHERE id = ?2 AND status = 'flushing'",
            params![now, batch_id],
        )
        .map_err(|e| format!("restore_batch_collecting failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_awaiting_confirm(
        &self,
        batch_id: &str,
        plan_json: &str,
        receipt_msg_id: Option<i64>,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches
             SET status = 'awaiting_confirm', plan_json = ?1, receipt_msg_id = ?2, updated_at = ?3
             WHERE id = ?4",
            params![plan_json, receipt_msg_id, now, batch_id],
        )
        .map_err(|e| format!("mark_batch_awaiting_confirm failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_committed(
        &self,
        batch_id: &str,
        plan_json: &str,
        receipt_msg_id: Option<i64>,
        created_resources_json: &str,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches
             SET status = 'committed', plan_json = ?1, receipt_msg_id = ?2,
                 created_resources_json = ?3, updated_at = ?4
             WHERE id = ?5",
            params![
                plan_json,
                receipt_msg_id,
                created_resources_json,
                now,
                batch_id
            ],
        )
        .map_err(|e| format!("mark_batch_committed failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_cancelled(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'cancelled', updated_at = ?1 WHERE id = ?2",
            params![now, batch_id],
        )
        .map_err(|e| format!("mark_batch_cancelled failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_undone(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'undone', updated_at = ?1 WHERE id = ?2",
            params![now, batch_id],
        )
        .map_err(|e| format!("mark_batch_undone failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_failed(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'failed', updated_at = ?1 WHERE id = ?2",
            params![now, batch_id],
        )
        .map_err(|e| format!("mark_batch_failed failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_ready_for_agent(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'ready_for_agent', updated_at = ?1 WHERE id = ?2",
            params![now, batch_id],
        )
        .map_err(|e| format!("mark_batch_ready_for_agent failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_dispatched(&self, batch_id: &str, now: i64) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches SET status = 'dispatched', updated_at = ?1 WHERE id = ?2",
            params![now, batch_id],
        )
        .map_err(|e| format!("mark_batch_dispatched failed: {e}"))?;
        Ok(())
    }

    pub fn mark_batch_done(
        &self,
        batch_id: &str,
        receipt_msg_id: Option<i64>,
        created_resources_json: &str,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute(
            "UPDATE batches
             SET status = 'done', receipt_msg_id = ?1, created_resources_json = ?2, updated_at = ?3
             WHERE id = ?4",
            params![receipt_msg_id, created_resources_json, now, batch_id],
        )
        .map_err(|e| format!("mark_batch_done failed: {e}"))?;
        Ok(())
    }

    pub fn list_ready_batches(&self) -> Result<Vec<BatchRecord>, String> {
        let conn = self.lock()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, chat_id, tg_user_id, started_at, last_msg_at, status,
                        plan_json, receipt_msg_id, created_resources_json, updated_at
                 FROM batches
                 WHERE status IN ('ready_for_agent', 'dispatched')
                 ORDER BY started_at ASC",
            )
            .map_err(|e| format!("prepare list_ready_batches failed: {e}"))?;

        let rows = stmt
            .query_map([], row_to_batch)
            .map_err(|e| format!("query list_ready_batches failed: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("read ready batch row failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn count_pending_messages(&self) -> Result<usize, String> {
        let conn = self.lock()?;
        let count: i64 = conn
            .query_row(
                "SELECT count(*)
                 FROM inbox_messages m
                 INNER JOIN batches b ON b.id = m.batch_id
                 WHERE b.status = 'collecting'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("count_pending_messages failed: {e}"))?;
        Ok(count.max(0) as usize)
    }

    pub fn count_ready_batches(&self) -> Result<usize, String> {
        let conn = self.lock()?;
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM batches WHERE status IN ('ready_for_agent', 'dispatched')",
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("count_ready_batches failed: {e}"))?;
        Ok(count.max(0) as usize)
    }
}

fn row_to_batch(r: &rusqlite::Row<'_>) -> rusqlite::Result<BatchRecord> {
    Ok(BatchRecord {
        id: r.get(0)?,
        chat_id: r.get(1)?,
        tg_user_id: r.get(2)?,
        started_at: r.get(3)?,
        last_msg_at: r.get(4)?,
        status: r.get(5)?,
        plan_json: r.get(6)?,
        receipt_msg_id: r.get(7)?,
        created_resources_json: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

/// Safely removes cached media files (`orig`, `vision`, `raw`, `video`) belonging to a batch once committed/cancelled/dropped.
pub fn delete_batch_cache_files(messages: &[InboxMessage]) {
    for msg in messages {
        for path in [
            &msg.orig_image_path,
            &msg.vision_image_path,
            &msg.raw_media_path,
            &msg.video_path,
        ]
        .into_iter()
        .flatten()
        {
            if let Err(e) = std::fs::remove_file(path) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    warn!(path = %path, error = %e, "Failed to remove cached media file");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn sqlite_state_batch_lifecycle_and_cache_cleanup() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("bot.db");
        let cache_dir = dir.path().join("cache");
        std::fs::create_dir_all(&cache_dir).unwrap();

        let db = Db::open(&db_path).unwrap();

        // 1. bot_state persistence across reopen
        assert_eq!(db.get_last_update_id().unwrap(), None);
        db.set_last_update_id(42001).unwrap();
        assert_eq!(db.get_last_update_id().unwrap(), Some(42001));
        drop(db);

        let db = Db::open(&db_path).unwrap();
        assert_eq!(db.get_last_update_id().unwrap(), Some(42001));

        // 2. Create collecting batch + append text & two photos
        let chat_id = 10001;
        let user_id = 10001;
        let batch = db
            .get_or_create_collecting_batch(chat_id, user_id, 1000)
            .unwrap();
        assert_eq!(batch.status, "collecting");

        // Re-fetching returns the exact same batch
        let same = db
            .get_or_create_collecting_batch(chat_id, user_id, 1010)
            .unwrap();
        assert_eq!(same.id, batch.id);

        let orig1 = cache_dir.join("img1_orig.jpg");
        let vis1 = cache_dir.join("img1_vis.jpg");
        std::fs::write(&orig1, b"orig1").unwrap();
        std::fs::write(&vis1, b"vis1").unwrap();

        let (m1, img_cnt1) = db
            .append_message(
                &batch.id,
                chat_id,
                user_id,
                501,
                Some("今天买的菜"),
                Some(orig1.to_str().unwrap()),
                Some(vis1.to_str().unwrap()),
                1005,
            )
            .unwrap();
        assert_eq!(m1.img_label.as_deref(), Some("img#1"));
        assert_eq!(img_cnt1, 1);
        assert!(db.has_message(chat_id, 501).unwrap());
        assert!(!db.has_message(chat_id, 999).unwrap());

        let (m2, img_cnt2) = db
            .append_message(
                &batch.id,
                chat_id,
                user_id,
                502,
                Some("小票拍完了"),
                None,
                None,
                1020,
            )
            .unwrap();
        assert_eq!(m2.img_label, None);
        assert_eq!(img_cnt2, 1);

        let orig2 = cache_dir.join("img2_orig.jpg");
        let vis2 = cache_dir.join("img2_vis.jpg");
        std::fs::write(&orig2, b"orig2").unwrap();
        std::fs::write(&vis2, b"vis2").unwrap();
        let (m3, img_cnt3) = db
            .append_message(
                &batch.id,
                chat_id,
                user_id,
                503,
                None,
                Some(orig2.to_str().unwrap()),
                Some(vis2.to_str().unwrap()),
                1030,
            )
            .unwrap();
        assert_eq!(m3.img_label.as_deref(), Some("img#2"));
        assert_eq!(img_cnt3, 2);

        // Collecting summary reflects updated last_msg_at & counts
        let collecting = db.list_collecting_batches().unwrap();
        assert_eq!(collecting.len(), 1);
        assert_eq!(collecting[0].msg_count, 3);
        assert_eq!(collecting[0].image_count, 2);
        assert_eq!(collecting[0].batch.last_msg_at, 1030);

        // 3. Atomic flushing lock & crash recovery
        assert!(db.mark_batch_flushing(&batch.id, 2000).unwrap());
        assert!(!db.mark_batch_flushing(&batch.id, 2001).unwrap());
        assert_eq!(db.recover_stuck_flushing_batches(2005).unwrap(), 1);
        assert_eq!(
            db.get_batch(&batch.id).unwrap().unwrap().status,
            "collecting"
        );

        // 4. Transition to awaiting_confirm -> committed -> undone
        assert!(db.mark_batch_flushing(&batch.id, 2010).unwrap());
        db.mark_batch_awaiting_confirm(&batch.id, "{\"summary\":\"ok\"}", Some(700), 2015)
            .unwrap();
        let awaiting = db.get_batch(&batch.id).unwrap().unwrap();
        assert_eq!(awaiting.status, "awaiting_confirm");
        assert_eq!(awaiting.receipt_msg_id, Some(700));

        db.mark_batch_committed(&batch.id, "{\"summary\":\"ok\"}", Some(700), "[]", 2020)
            .unwrap();
        assert_eq!(
            db.get_batch(&batch.id).unwrap().unwrap().status,
            "committed"
        );

        db.mark_batch_undone(&batch.id, 2030).unwrap();
        assert_eq!(db.get_batch(&batch.id).unwrap().unwrap().status, "undone");

        // 5. Cache cleanup deletes all cached image files on disk
        let msgs = db.get_batch_messages(&batch.id).unwrap();
        assert_eq!(msgs.len(), 3);
        delete_batch_cache_files(&msgs);
        assert!(!orig1.exists());
        assert!(!vis1.exists());
        assert!(!orig2.exists());
        assert!(!vis2.exists());
    }

    #[test]
    fn webhook_and_pull_batch_state_transitions() {
        let dir = tempdir().unwrap();
        let db = Db::open(&dir.path().join("bot.db")).unwrap();

        // Pull mode batch: collecting -> flushing -> ready_for_agent -> done
        let b_pull = db.get_or_create_collecting_batch(100, 100, 1000).unwrap();
        db.append_message(&b_pull.id, 100, 100, 1, Some("午饭照"), None, None, 1005)
            .unwrap();
        assert_eq!(db.count_pending_messages().unwrap(), 1);
        assert_eq!(db.count_ready_batches().unwrap(), 0);

        assert!(db.mark_batch_flushing(&b_pull.id, 2000).unwrap());
        db.mark_batch_ready_for_agent(&b_pull.id, 2001).unwrap();
        assert_eq!(db.count_pending_messages().unwrap(), 0);
        assert_eq!(db.count_ready_batches().unwrap(), 1);

        // Webhook mode batch: collecting -> flushing -> dispatched -> done
        let b_wh = db.get_or_create_collecting_batch(100, 100, 3000).unwrap();
        db.append_message(&b_wh.id, 100, 100, 2, Some("买菜小票"), None, None, 3005)
            .unwrap();
        assert!(db.mark_batch_flushing(&b_wh.id, 4000).unwrap());
        db.mark_batch_dispatched(&b_wh.id, 4001).unwrap();

        let ready = db.list_ready_batches().unwrap();
        assert_eq!(ready.len(), 2);
        assert_eq!(ready[0].id, b_pull.id);
        assert_eq!(ready[0].status, "ready_for_agent");
        assert_eq!(ready[1].id, b_wh.id);
        assert_eq!(ready[1].status, "dispatched");

        db.mark_batch_done(
            &b_pull.id,
            Some(9001),
            r#"[{"resourceType":"prep","resourceId":"p1","label":"备菜"}]"#,
            5000,
        )
        .unwrap();
        let finished = db.get_batch(&b_pull.id).unwrap().unwrap();
        assert_eq!(finished.status, "done");
        assert_eq!(finished.receipt_msg_id, Some(9001));
        assert_eq!(db.count_ready_batches().unwrap(), 1);
    }

    #[test]
    fn detects_live_photo_pairs_by_media_group_and_time_window() {
        let dir = tempdir().unwrap();
        let db = Db::open(&dir.path().join("bot_live.db")).unwrap();
        let batch = db.get_or_create_collecting_batch(100, 100, 1000).unwrap();

        // Pair 1: same media_group_id ("grp1")
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            1,
            Some("探店实况"),
            Some("/tmp/img1.jpg"),
            Some("/tmp/vis1.jpg"),
            None,
            None,
            Some("image"),
            Some("grp1"),
            1000,
        )
        .unwrap();
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            2,
            None,
            None,
            None,
            None,
            Some("/tmp/live1.mov"),
            Some("video"),
            Some("grp1"),
            1025,
        )
        .unwrap();

        // Pair 2: within 10s without media_group_id
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            3,
            None,
            Some("/tmp/img2.jpg"),
            Some("/tmp/vis2.jpg"),
            None,
            None,
            Some("image"),
            None,
            2000,
        )
        .unwrap();
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            4,
            None,
            None,
            None,
            None,
            Some("/tmp/live2.mp4"),
            Some("video"),
            None,
            2006,
        )
        .unwrap();

        // Unpaired image + video >10s apart
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            5,
            None,
            Some("/tmp/img3.jpg"),
            Some("/tmp/vis3.jpg"),
            None,
            None,
            Some("image"),
            None,
            3000,
        )
        .unwrap();
        db.append_message_with_media(
            &batch.id,
            100,
            100,
            6,
            None,
            None,
            None,
            None,
            Some("/tmp/vid3.mp4"),
            Some("video"),
            None,
            3030,
        )
        .unwrap();

        let msgs = db.get_batch_messages(&batch.id).unwrap();
        let pairs = crate::bridge::detect_live_photo_pairs(&msgs);
        assert_eq!(pairs.get("img1").map(String::as_str), Some("vid1"));
        assert_eq!(pairs.get("img2").map(String::as_str), Some("vid2"));
        assert!(!pairs.contains_key("img3"));
    }
}
