use crate::error::AppResult;
use crate::time_util::now_sec;
use chrono::Utc;
use r2d2::{CustomizeConnection, Pool, PooledConnection};
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use uuid::Uuid;

pub type DbPool = Pool<SqliteConnectionManager>;
pub type DbConn = PooledConnection<SqliteConnectionManager>;

#[derive(Debug)]
struct SqlitePragmas;

impl CustomizeConnection<Connection, rusqlite::Error> for SqlitePragmas {
    fn on_acquire(&self, conn: &mut Connection) -> Result<(), rusqlite::Error> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;",
        )?;
        Ok(())
    }
}

pub fn init_db(db_path: &Path) -> AppResult<DbPool> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)?;
    }

    // Auto-backup existing legacy app.db before first v2 migration.
    maybe_backup_legacy_db(db_path)?;

    let manager = SqliteConnectionManager::file(db_path);
    let pool = Pool::builder()
        .max_size(12)
        .connection_customizer(Box::new(SqlitePragmas))
        .build(manager)?;

    {
        let conn = pool.get()?;
        run_migrations(&conn)?;
    }

    Ok(pool)
}

fn maybe_backup_legacy_db(db_path: &Path) -> AppResult<()> {
    if !db_path.exists() {
        return Ok(());
    }
    let meta = fs::metadata(db_path)?;
    if meta.len() == 0 {
        return Ok(());
    }

    let needs_backup = {
        let conn = Connection::open(db_path)?;
        let has_v2: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='_gancook_v2_migrations')",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        let has_any_table: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%')",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if !has_v2 && has_any_table {
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            true
        } else {
            false
        }
    };

    if needs_backup {
        let ts = Utc::now().format("%Y%m%d-%H%M%S");
        let file_name = db_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("app.db");
        let backup_path = db_path.with_file_name(format!("{file_name}.pre-v2-{ts}.bak"));
        fs::copy(db_path, &backup_path)?;
        tracing::info!(backup = %backup_path.display(), "created pre-v2 legacy database backup");
    }

    Ok(())
}

fn table_columns(conn: &Connection, table: &str) -> AppResult<HashSet<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info(\"{table}\")"))?;
    let cols = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<HashSet<_>, _>>()?;
    Ok(cols)
}

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    // 1. Base schema for all 17 legacy tables + api_tokens (strictly additive & idempotent).
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            avatar_path TEXT,
            is_admin INTEGER DEFAULT 0 NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS users_name_unique ON users (name);

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT
        );

        CREATE TABLE IF NOT EXISTS dish_categories (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            parent_id TEXT,
            badge TEXT,
            sort INTEGER DEFAULT 0 NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dishes (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            image_path TEXT,
            tags TEXT DEFAULT '[]',
            status TEXT DEFAULT 'active' NOT NULL,
            category TEXT,
            subcategory TEXT,
            pinned INTEGER DEFAULT 0 NOT NULL,
            created_by TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_dishes_status ON dishes (status);

        CREATE TABLE IF NOT EXISTS dish_cook_logs (
            id TEXT PRIMARY KEY NOT NULL,
            dish_id TEXT NOT NULL,
            user_id TEXT,
            date TEXT NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (dish_id) REFERENCES dishes(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cook_logs_dish ON dish_cook_logs (dish_id);

        CREATE TABLE IF NOT EXISTS menu_features (
            id TEXT PRIMARY KEY NOT NULL,
            dish_id TEXT NOT NULL,
            title TEXT,
            poster_path TEXT,
            start_date TEXT,
            end_date TEXT,
            sort INTEGER DEFAULT 0 NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (dish_id) REFERENCES dishes(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS meal_schedules (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT DEFAULT '饭局' NOT NULL,
            meal_type TEXT NOT NULL,
            enabled INTEGER DEFAULT 1 NOT NULL,
            dining_time TEXT NOT NULL,
            create_lead_hours INTEGER DEFAULT 16 NOT NULL,
            deadline_lead_minutes INTEGER DEFAULT 120 NOT NULL,
            deadline_time TEXT,
            weekdays TEXT DEFAULT '[0,1,2,3,4,5,6]' NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL
        );

        CREATE TABLE IF NOT EXISTS venues (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            area TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS venues_name_unique ON venues (name);

        CREATE TABLE IF NOT EXISTS meals (
            id TEXT PRIMARY KEY NOT NULL,
            title TEXT,
            meal_type TEXT NOT NULL,
            date TEXT NOT NULL,
            dining_time INTEGER NOT NULL,
            order_deadline INTEGER NOT NULL,
            cook_id TEXT,
            status TEXT DEFAULT 'ordering' NOT NULL,
            is_auto INTEGER DEFAULT 0 NOT NULL,
            schedule_id TEXT,
            created_by TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            kind TEXT DEFAULT 'home' NOT NULL,
            out_category TEXT,
            venue_id TEXT,
            total_cents INTEGER,
            headcount INTEGER,
            paid_cents INTEGER,
            FOREIGN KEY (cook_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (schedule_id) REFERENCES meal_schedules(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (venue_id) REFERENCES venues(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meals_status ON meals (status);
        CREATE INDEX IF NOT EXISTS idx_meals_date ON meals (date);
        CREATE INDEX IF NOT EXISTS idx_meals_schedule ON meals (schedule_id);

        CREATE TABLE IF NOT EXISTS orders (
            id TEXT PRIMARY KEY NOT NULL,
            meal_id TEXT NOT NULL,
            dish_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            note TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (dish_id) REFERENCES dishes(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_orders_meal ON orders (meal_id);
        CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_order ON orders (meal_id, dish_id, user_id);

        CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY NOT NULL,
            meal_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            rating INTEGER NOT NULL,
            comment TEXT,
            score_x10 INTEGER,
            mode TEXT DEFAULT 'simple' NOT NULL,
            dims TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_meal ON reviews (meal_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_review ON reviews (meal_id, user_id);

        CREATE TABLE IF NOT EXISTS meal_roles (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL,
            date TEXT NOT NULL,
            slot TEXT NOT NULL,
            kind TEXT NOT NULL,
            meal_id TEXT,
            source TEXT DEFAULT 'manual' NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meal_roles_date ON meal_roles (date, slot);
        CREATE INDEX IF NOT EXISTS idx_meal_roles_meal ON meal_roles (meal_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_meal_role ON meal_roles (user_id, date, slot, kind);

        CREATE TABLE IF NOT EXISTS prep_logs (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT,
            date TEXT NOT NULL,
            slot TEXT NOT NULL,
            meal_id TEXT,
            note TEXT,
            image_path TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_prep_logs_date ON prep_logs (date);

        CREATE TABLE IF NOT EXISTS prep_items (
            id TEXT PRIMARY KEY NOT NULL,
            log_id TEXT NOT NULL,
            name TEXT NOT NULL,
            source TEXT DEFAULT 'bought' NOT NULL,
            qty TEXT,
            price_cents INTEGER,
            sort INTEGER DEFAULT 0 NOT NULL,
            FOREIGN KEY (log_id) REFERENCES prep_logs(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_prep_items_log ON prep_items (log_id);

        CREATE TABLE IF NOT EXISTS meal_companions (
            meal_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_meal_companions_meal ON meal_companions (meal_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_meal_companion ON meal_companions (meal_id, user_id);

        CREATE TABLE IF NOT EXISTS meal_photos (
            id TEXT PRIMARY KEY NOT NULL,
            meal_id TEXT NOT NULL,
            user_id TEXT,
            source TEXT DEFAULT 'meal' NOT NULL,
            path TEXT NOT NULL,
            thumb_path TEXT NOT NULL,
            width INTEGER,
            height INTEGER,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meal_photos_meal ON meal_photos (meal_id);

        CREATE TABLE IF NOT EXISTS meal_photo_votes (
            meal_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            photo_id TEXT NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (photo_id) REFERENCES meal_photos(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_photo_votes_photo ON meal_photo_votes (photo_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_photo_vote ON meal_photo_votes (meal_id, user_id);

        CREATE TABLE IF NOT EXISTS api_tokens (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            token_prefix TEXT NOT NULL,
            user_id TEXT NOT NULL,
            scope TEXT DEFAULT 'read_write' NOT NULL,
            scopes TEXT,
            preset TEXT DEFAULT 'custom',
            expires_at INTEGER,
            last_used_at INTEGER,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            revoked_at INTEGER,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens (token_hash);

        CREATE TABLE IF NOT EXISTS idempotency_keys (
            key TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL,
            token_id TEXT,
            method TEXT NOT NULL,
            path TEXT NOT NULL,
            status_code INTEGER NOT NULL,
            response_body TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys (created_at);

        CREATE TABLE IF NOT EXISTS agent_audit_logs (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL,
            token_id TEXT,
            token_name TEXT,
            action TEXT NOT NULL,
            resource_type TEXT NOT NULL,
            resource_id TEXT,
            summary TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ok',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_user_created ON agent_audit_logs (user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS _gancook_v2_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            applied_at INTEGER NOT NULL
        );

        -- v3: Universal media assets (images & Live Photos / Motion Photos)
        CREATE TABLE IF NOT EXISTS media_assets (
            id TEXT PRIMARY KEY NOT NULL,
            kind TEXT DEFAULT 'image' NOT NULL,
            image_path TEXT NOT NULL,
            thumb_path TEXT NOT NULL,
            live_video_path TEXT,
            live_video_mime TEXT,
            live_duration_ms INTEGER,
            width INTEGER,
            height INTEGER,
            size_bytes INTEGER,
            uploaded_by TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (uploaded_by) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_media_assets_created ON media_assets (created_at DESC);

        -- v3: Independent drinks catalog & orders
        CREATE TABLE IF NOT EXISTS drink_categories (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            parent_id TEXT,
            badge TEXT,
            sort INTEGER DEFAULT 0 NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL
        );

        CREATE TABLE IF NOT EXISTS drinks (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            recipe_md TEXT,
            image_path TEXT,
            tags TEXT DEFAULT '[]',
            category TEXT,
            subcategory TEXT,
            temp_options TEXT DEFAULT '["ice","hot"]',
            sugar_options TEXT DEFAULT '["none","half","standard"]',
            default_temp TEXT,
            default_sugar TEXT,
            status TEXT DEFAULT 'active' NOT NULL,
            pinned INTEGER DEFAULT 0 NOT NULL,
            created_by TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            updated_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_drinks_status ON drinks (status);

        CREATE TABLE IF NOT EXISTS drink_orders (
            id TEXT PRIMARY KEY NOT NULL,
            drink_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            maker_id TEXT,
            meal_id TEXT,
            date TEXT NOT NULL,
            temp TEXT,
            sugar TEXT,
            note TEXT,
            status TEXT DEFAULT 'ordered' NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (drink_id) REFERENCES drinks(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (maker_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_drink_orders_date ON drink_orders (date DESC);
        CREATE INDEX IF NOT EXISTS idx_drink_orders_drink ON drink_orders (drink_id);
        CREATE INDEX IF NOT EXISTS idx_drink_orders_meal ON drink_orders (meal_id);

        -- v3: Dual-section food journals (天子食经 shijing & 尚膳司手札 shouza)
        CREATE TABLE IF NOT EXISTS food_journals (
            id TEXT PRIMARY KEY NOT NULL,
            section TEXT DEFAULT 'shijing' NOT NULL,
            title TEXT NOT NULL,
            subtitle TEXT,
            body_md TEXT DEFAULT '' NOT NULL,
            visited_at TEXT NOT NULL,
            venue_id TEXT,
            venue_name TEXT,
            city TEXT,
            district TEXT,
            cuisine_category TEXT,
            note_type TEXT,
            tags TEXT DEFAULT '[]' NOT NULL,
            score_x10 INTEGER,
            cost_cents INTEGER,
            headcount INTEGER,
            meal_id TEXT,
            cover_media_id TEXT,
            pinned INTEGER DEFAULT 0 NOT NULL,
            status TEXT DEFAULT 'published' NOT NULL,
            author_id TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            updated_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (venue_id) REFERENCES venues(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (meal_id) REFERENCES meals(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (cover_media_id) REFERENCES media_assets(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (author_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_journals_sec_date ON food_journals (section, status, visited_at DESC, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_journals_city ON food_journals (city);
        CREATE INDEX IF NOT EXISTS idx_journals_category ON food_journals (cuisine_category);
        CREATE INDEX IF NOT EXISTS idx_journals_venue ON food_journals (venue_name);
        CREATE INDEX IF NOT EXISTS idx_journals_score ON food_journals (score_x10 DESC);

        CREATE TABLE IF NOT EXISTS journal_media (
            id TEXT PRIMARY KEY NOT NULL,
            journal_id TEXT NOT NULL,
            media_id TEXT NOT NULL,
            caption TEXT,
            sort INTEGER DEFAULT 0 NOT NULL,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (journal_id) REFERENCES food_journals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (media_id) REFERENCES media_assets(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_journal_media_jid ON journal_media (journal_id, sort ASC);

        CREATE TABLE IF NOT EXISTS journal_dishes (
            journal_id TEXT NOT NULL,
            dish_id TEXT NOT NULL,
            sort INTEGER DEFAULT 0 NOT NULL,
            PRIMARY KEY (journal_id, dish_id),
            FOREIGN KEY (journal_id) REFERENCES food_journals(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (dish_id) REFERENCES dishes(id) ON UPDATE NO ACTION ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_journal_dishes_dish ON journal_dishes (dish_id);

        -- v3: Multi-photo gallery per dish (supports cover switch & optional Live Photo media_asset_id)
        CREATE TABLE IF NOT EXISTS dish_photos (
            id TEXT PRIMARY KEY NOT NULL,
            dish_id TEXT NOT NULL,
            image_path TEXT NOT NULL,
            thumb_path TEXT,
            media_asset_id TEXT,
            is_cover INTEGER DEFAULT 0 NOT NULL,
            sort INTEGER DEFAULT 0 NOT NULL,
            created_by TEXT,
            created_at INTEGER DEFAULT (unixepoch()) NOT NULL,
            FOREIGN KEY (dish_id) REFERENCES dishes(id) ON UPDATE NO ACTION ON DELETE CASCADE,
            FOREIGN KEY (media_asset_id) REFERENCES media_assets(id) ON UPDATE NO ACTION ON DELETE SET NULL,
            FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_dish_photos_dish
            ON dish_photos (dish_id, is_cover DESC, sort ASC, created_at ASC);

        -- v4: Family-isolated fridge / cold storage inventory
        CREATE TABLE IF NOT EXISTS fridge_items (
            id TEXT PRIMARY KEY NOT NULL,
            family_id TEXT NOT NULL DEFAULT 'default',
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'other',
            zone TEXT NOT NULL DEFAULT 'chilled',
            quantity TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'in_stock',
            image_path TEXT,
            thumb_path TEXT,
            media_asset_id TEXT,
            sticker_key TEXT,
            source TEXT NOT NULL DEFAULT 'manual',
            source_prep_date TEXT,
            source_batch_id TEXT,
            bought_at TEXT NOT NULL,
            expires_at TEXT,
            note TEXT,
            added_by TEXT NOT NULL,
            consumed_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (media_asset_id) REFERENCES media_assets(id) ON UPDATE NO ACTION ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_fridge_items_family_status_expires
            ON fridge_items (family_id, status, expires_at);
        "#,
    )?;

    // 2. Patch missing columns when opening older legacy databases (0000..0005).
    let dish_cols = table_columns(conn, "dishes")?;
    let mut added_dish_category = false;
    if !dish_cols.contains("category") {
        conn.execute("ALTER TABLE dishes ADD COLUMN category TEXT", [])?;
        added_dish_category = true;
    }
    if !dish_cols.contains("subcategory") {
        conn.execute("ALTER TABLE dishes ADD COLUMN subcategory TEXT", [])?;
    }
    if !dish_cols.contains("pinned") {
        conn.execute(
            "ALTER TABLE dishes ADD COLUMN pinned INTEGER DEFAULT 0 NOT NULL",
            [],
        )?;
    }
    // v3 additive columns for prep menu (预备菜单: wishlist / learning) & recipes
    if !dish_cols.contains("menu_stage") {
        conn.execute(
            "ALTER TABLE dishes ADD COLUMN menu_stage TEXT DEFAULT 'formal' NOT NULL",
            [],
        )?;
    }
    if !dish_cols.contains("prep_kind") {
        conn.execute("ALTER TABLE dishes ADD COLUMN prep_kind TEXT", [])?;
    }
    if !dish_cols.contains("recipe_md") {
        conn.execute("ALTER TABLE dishes ADD COLUMN recipe_md TEXT", [])?;
    }
    if !dish_cols.contains("source_url") {
        conn.execute("ALTER TABLE dishes ADD COLUMN source_url TEXT", [])?;
    }
    if !dish_cols.contains("promoted_by") {
        conn.execute("ALTER TABLE dishes ADD COLUMN promoted_by TEXT", [])?;
    }
    if !dish_cols.contains("promoted_at") {
        conn.execute("ALTER TABLE dishes ADD COLUMN promoted_at INTEGER", [])?;
    }
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_dishes_stage ON dishes (menu_stage, status)",
        [],
    )?;

    // v3 additive link from meal_photos -> media_assets for site-wide Live Photo reuse
    let photo_cols = table_columns(conn, "meal_photos")?;
    if !photo_cols.contains("media_asset_id") {
        conn.execute(
            "ALTER TABLE meal_photos ADD COLUMN media_asset_id TEXT",
            [],
        )?;
    }

    // v3 additive note_type for 尚膳司手札 (daily | recipe | practice | tip; NULL = unclassified)
    let journal_cols = table_columns(conn, "food_journals")?;
    if !journal_cols.contains("note_type") {
        conn.execute("ALTER TABLE food_journals ADD COLUMN note_type TEXT", [])?;
    }
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_journals_note_type ON food_journals (section, note_type)",
        [],
    )?;

    // v3 idempotent backfill: mirror existing dishes.image_path into dish_photos cover row
    conn.execute(
        "INSERT INTO dish_photos (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by, created_at)
         SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
                d.id, d.image_path, NULL, NULL, 1, 0, d.created_by, d.created_at
         FROM dishes d
         WHERE d.image_path IS NOT NULL
           AND trim(d.image_path) != ''
           AND NOT EXISTS (SELECT 1 FROM dish_photos dp WHERE dp.dish_id = d.id)",
        [],
    )?;

    let review_cols = table_columns(conn, "reviews")?;
    if !review_cols.contains("score_x10") {
        conn.execute("ALTER TABLE reviews ADD COLUMN score_x10 INTEGER", [])?;
    }
    if !review_cols.contains("mode") {
        conn.execute(
            "ALTER TABLE reviews ADD COLUMN mode TEXT DEFAULT 'simple' NOT NULL",
            [],
        )?;
    }
    if !review_cols.contains("dims") {
        conn.execute("ALTER TABLE reviews ADD COLUMN dims TEXT", [])?;
    }
    conn.execute(
        "UPDATE reviews SET score_x10 = rating * 10 WHERE score_x10 IS NULL",
        [],
    )?;

    let meal_cols = table_columns(conn, "meals")?;
    if !meal_cols.contains("kind") {
        conn.execute(
            "ALTER TABLE meals ADD COLUMN kind TEXT DEFAULT 'home' NOT NULL",
            [],
        )?;
    }
    if !meal_cols.contains("out_category") {
        conn.execute("ALTER TABLE meals ADD COLUMN out_category TEXT", [])?;
    }
    if !meal_cols.contains("venue_id") {
        conn.execute(
            "ALTER TABLE meals ADD COLUMN venue_id TEXT REFERENCES venues(id)",
            [],
        )?;
    }
    if !meal_cols.contains("total_cents") {
        conn.execute("ALTER TABLE meals ADD COLUMN total_cents INTEGER", [])?;
    }
    if !meal_cols.contains("headcount") {
        conn.execute("ALTER TABLE meals ADD COLUMN headcount INTEGER", [])?;
    }
    if !meal_cols.contains("paid_cents") {
        conn.execute("ALTER TABLE meals ADD COLUMN paid_cents INTEGER", [])?;
    }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_meals_kind ON meals (kind)", [])?;

    let sched_cols = table_columns(conn, "meal_schedules")?;
    if !sched_cols.contains("deadline_time") {
        conn.execute(
            "ALTER TABLE meal_schedules ADD COLUMN deadline_time TEXT",
            [],
        )?;
        conn.execute(
            "UPDATE meal_schedules SET deadline_time = CASE meal_type
               WHEN 'breakfast' THEN '10:30'
               WHEN 'lunch' THEN '14:30'
               WHEN 'dinner' THEN '21:30'
               WHEN 'snack' THEN '17:30'
               WHEN 'late' THEN '01:30'
             END WHERE deadline_time IS NULL",
            [],
        )?;
    }

    // Backfill legacy cook_id -> meal_roles if upgrading from 0000.
    let role_count: i64 = conn.query_row("SELECT count(*) FROM meal_roles", [], |r| r.get(0))?;
    if role_count == 0 {
        conn.execute(
            "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
             SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
                    cook_id, date, meal_type, 'cook', id, 'meal', created_at
             FROM meals
             WHERE cook_id IS NOT NULL AND status != 'cancelled'",
            [],
        )?;
    }

    // 3. Seed 19 default dish categories & 6 default drink categories (idempotent).
    seed_default_categories(conn)?;
    seed_default_drink_categories(conn)?;

    if added_dish_category {
        conn.execute(
            "UPDATE dishes SET category = CASE
              WHEN tags LIKE '%汤%' OR name LIKE '%汤%' OR name LIKE '%羹%' THEN 'soup'
              WHEN tags LIKE '%甜%' OR tags LIKE '%饮%' OR name LIKE '%奶茶%' OR name LIKE '%糖水%' THEN 'sweet'
              WHEN tags LIKE '%凉菜%' OR name LIKE '%凉拌%' THEN 'cold'
              WHEN tags LIKE '%主食%' OR name LIKE '%饭%' OR name LIKE '%面%' OR name LIKE '%粥%' OR name LIKE '%饺%' OR name LIKE '%包子%' OR name LIKE '%饼%' THEN 'staple'
              WHEN tags LIKE '%素%' OR name LIKE '%蛋%' OR name LIKE '%豆腐%' OR name LIKE '%时蔬%' OR name LIKE '%青菜%' THEN 'veg'
              WHEN tags LIKE '%荤%' OR name LIKE '%肉%' OR name LIKE '%排骨%' OR name LIKE '%鸡%' OR name LIKE '%鸭%' OR name LIKE '%鱼%' OR name LIKE '%虾%' OR name LIKE '%牛%' OR name LIKE '%羊%' OR name LIKE '%蟹%' THEN 'meat'
              ELSE NULL END
             WHERE category IS NULL",
            [],
        )?;
    }

    // Additive columns for api_tokens (Phase 1 fine-grained scopes, presets, expiry)
    let token_cols = table_columns(conn, "api_tokens")?;
    if !token_cols.contains("scopes") {
        conn.execute("ALTER TABLE api_tokens ADD COLUMN scopes TEXT", [])?;
    }
    if !token_cols.contains("preset") {
        conn.execute(
            "ALTER TABLE api_tokens ADD COLUMN preset TEXT DEFAULT 'custom'",
            [],
        )?;
    }
    if !token_cols.contains("expires_at") {
        conn.execute("ALTER TABLE api_tokens ADD COLUMN expires_at INTEGER", [])?;
    }

    // v4 additive sticker_key column for upgraded dev/prod DBs that already created fridge_items
    let fridge_cols = table_columns(conn, "fridge_items")?;
    if !fridge_cols.contains("sticker_key") {
        conn.execute("ALTER TABLE fridge_items ADD COLUMN sticker_key TEXT", [])?;
    }

    conn.execute(
        "INSERT OR IGNORE INTO _gancook_v2_migrations (version, applied_at) VALUES (1, ?)",
        params![now_sec()],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO _gancook_v2_migrations (version, applied_at) VALUES (2, ?)",
        params![now_sec()],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO _gancook_v2_migrations (version, applied_at) VALUES (3, ?)",
        params![now_sec()],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO _gancook_v2_migrations (version, applied_at) VALUES (4, ?)",
        params![now_sec()],
    )?;

    Ok(())
}

pub fn seed_default_drink_categories(conn: &Connection) -> AppResult<()> {
    const DEFAULTS: [(&str, &str, Option<&str>, i64); 6] = [
        ("coffee", "咖啡", None, 10),
        ("tea", "茶饮", None, 20),
        ("milk_tea", "奶茶特调", None, 30),
        ("juice", "果蔬汁", None, 40),
        ("alcohol", "微醺酒水", None, 50),
        ("other", "其他", None, 99),
    ];
    let mut stmt = conn.prepare(
        "INSERT OR IGNORE INTO drink_categories (id, name, parent_id, sort) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for (id, name, parent_id, sort) in DEFAULTS {
        stmt.execute(params![id, name, parent_id, sort])?;
    }
    Ok(())
}

pub fn seed_default_categories(conn: &Connection) -> AppResult<()> {
    const DEFAULTS: [(&str, &str, Option<&str>, i64); 19] = [
        ("meat", "荤菜", None, 10),
        ("veg", "素菜", None, 20),
        ("soup", "汤羹", None, 30),
        ("staple", "主食", None, 40),
        ("cold", "凉菜小吃", None, 50),
        ("sweet", "甜品饮品", None, 60),
        ("other", "其他", None, 99),
        ("pork", "猪肉", Some("meat"), 11),
        ("beef", "牛羊肉", Some("meat"), 12),
        ("poultry", "禽肉", Some("meat"), 13),
        ("seafood", "鱼虾海鲜", Some("meat"), 14),
        ("leafy", "叶菜", Some("veg"), 21),
        ("root", "根茎瓜果", Some("veg"), 22),
        ("mushroom", "菌菇", Some("veg"), 23),
        ("tofu", "豆制品", Some("veg"), 24),
        ("egg", "蛋类", Some("veg"), 25),
        ("rice", "米饭粥", Some("staple"), 41),
        ("noodle", "面条粉", Some("staple"), 42),
        ("pastry", "面点包饺", Some("staple"), 43),
    ];
    let mut stmt = conn.prepare(
        "INSERT OR IGNORE INTO dish_categories (id, name, parent_id, sort) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for (id, name, parent_id, sort) in DEFAULTS {
        stmt.execute(params![id, name, parent_id, sort])?;
    }
    Ok(())
}

pub fn seed_default_schedules(conn: &Connection) -> AppResult<()> {
    let count: i64 = conn.query_row("SELECT count(*) FROM meal_schedules", [], |r| r.get(0))?;
    if count > 0 {
        return Ok(());
    }
    let now = now_sec();
    conn.execute(
        "INSERT INTO meal_schedules (id, name, meal_type, enabled, dining_time, create_lead_hours, deadline_lead_minutes, deadline_time, weekdays, created_at)
         VALUES (?1, '每日午餐', 'lunch', 1, '12:00', 16, 120, '14:30', '[0,1,2,3,4,5,6]', ?2)",
        params![Uuid::new_v4().to_string(), now],
    )?;
    conn.execute(
        "INSERT INTO meal_schedules (id, name, meal_type, enabled, dining_time, create_lead_hours, deadline_lead_minutes, deadline_time, weekdays, created_at)
         VALUES (?1, '每日晚餐', 'dinner', 1, '18:30', 10, 150, '21:30', '[0,1,2,3,4,5,6]', ?2)",
        params![Uuid::new_v4().to_string(), now],
    )?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let val = conn
        .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()?
        .flatten();
    Ok(val)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilySettings {
    pub family_name: String,
    pub registration_open: bool,
    pub join_code: String,
    pub timezone: String,
}

pub fn get_family_settings(conn: &Connection, default_tz: &str) -> AppResult<FamilySettings> {
    let family_name = get_setting(conn, "familyName")?
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "我家".to_string());
    let registration_open = get_setting(conn, "registrationOpen")?
        .map(|s| s != "0")
        .unwrap_or(true);
    let join_code = get_setting(conn, "joinCode")?.unwrap_or_default();
    let timezone = get_setting(conn, "timezone")?
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| default_tz.to_string());
    Ok(FamilySettings {
        family_name,
        registration_open,
        join_code,
        timezone,
    })
}

pub fn get_current_family_id(conn: &Connection) -> AppResult<String> {
    Ok(get_setting(conn, "familyId")?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "default".to_string()))
}

pub fn schema_version(conn: &Connection) -> i64 {
    let drizzle_count: i64 = conn
        .query_row(
            "SELECT count(*) FROM \"__drizzle_migrations\"",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    drizzle_count.max(7)
}

pub fn db_health_ok(pool: &DbPool) -> bool {
    let Ok(conn) = pool.get() else {
        return false;
    };
    conn.query_row("SELECT 1", [], |r| r.get::<_, i64>(0))
        .map(|v| v == 1)
        .unwrap_or(false)
}
