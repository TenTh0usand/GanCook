use crate::db::get_family_settings;
use crate::error::AppResult;
use crate::routes::meals::link_slot_to_meal;
use crate::state::AppState;
use crate::time_util::{
    add_days, local_datetime_to_sec, now_sec, today_local_at, weekday_sunday0,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

pub const DONE_AFTER_SEC: i64 = 4 * 3600;
pub const PURGE_EMPTY_AUTO_AFTER_SEC: i64 = 3 * 86400;
pub const PRUNE_IDEMPOTENCY_AFTER_SEC: i64 = 7 * 86400;

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TickResult {
    pub created: usize,
    pub started: usize,
    pub finished: usize,
    pub purged: usize,
}

#[derive(Debug)]
struct ScheduleRow {
    id: String,
    name: String,
    meal_type: String,
    dining_time: String,
    create_lead_hours: i64,
    deadline_lead_minutes: i64,
    deadline_time: Option<String>,
    weekdays: String,
}

pub fn tick(conn: &mut Connection, default_tz: &str) -> AppResult<TickResult> {
    tick_at(conn, default_tz, now_sec())
}

pub fn tick_at(conn: &mut Connection, default_tz: &str, now: i64) -> AppResult<TickResult> {
    let settings = get_family_settings(conn, default_tz)?;
    let tz = settings.timezone;
    let base_day = today_local_at(now, &tz);

    let tx = conn.transaction()?;
    let mut created = 0usize;

    let schedules = {
        let mut stmt = tx.prepare(
            "SELECT id, name, meal_type, dining_time, create_lead_hours, deadline_lead_minutes, deadline_time, weekdays
             FROM meal_schedules WHERE enabled = 1",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ScheduleRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    meal_type: r.get(2)?,
                    dining_time: r.get(3)?,
                    create_lead_hours: r.get(4)?,
                    deadline_lead_minutes: r.get(5)?,
                    deadline_time: r.get(6)?,
                    weekdays: r.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    // 1) Auto-create upcoming meals matching enabled schedules
    for s in &schedules {
        let days: Vec<u32> = serde_json::from_str(&s.weekdays).unwrap_or_else(|_| vec![0, 1, 2, 3, 4, 5, 6]);
        for offset in 0..=2 {
            let Some(date) = add_days(&base_day, offset) else {
                continue;
            };
            let Some(dow) = weekday_sunday0(&date) else {
                continue;
            };
            if !days.contains(&dow) {
                continue;
            }
            let Ok(dining_sec) = local_datetime_to_sec(&date, &s.dining_time, &tz) else {
                continue;
            };
            let create_sec = dining_sec - s.create_lead_hours * 3600;
            if now < create_sec || now >= dining_sec {
                continue;
            }

            let deadline_sec = match s.deadline_time.as_deref().filter(|t| !t.trim().is_empty()) {
                Some(dt) => local_datetime_to_sec(&date, dt, &tz)
                    .unwrap_or(dining_sec - s.deadline_lead_minutes * 60),
                None => dining_sec - s.deadline_lead_minutes * 60,
            };

            let exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM meals WHERE schedule_id = ?1 AND date = ?2",
                    params![s.id, date],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_some() {
                continue;
            }

            let meal_id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, schedule_id, kind, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'ordering', 1, ?7, 'home', ?8)",
                params![meal_id, s.name, s.meal_type, date, dining_sec, deadline_sec, s.id, now],
            )?;
            link_slot_to_meal(&tx, &date, &s.meal_type, &meal_id)?;
            created += 1;
        }
    }

    // 2) ordering -> cooking (v2 FIX: strictly kind = 'home' so outings are untouched!)
    let started = tx.execute(
        "UPDATE meals
         SET status = 'cooking'
         WHERE kind = 'home'
           AND status = 'ordering'
           AND order_deadline <= ?1
           AND dining_time > ?1",
        params![now],
    )?;

    // 3) ordering/cooking -> done (v2 FIX: strictly kind = 'home'!)
    let finished = tx.execute(
        "UPDATE meals
         SET status = 'done'
         WHERE kind = 'home'
           AND (
             (status = 'ordering' AND order_deadline <= ?1 AND dining_time <= ?1)
             OR (status = 'cooking' AND dining_time <= ?2)
           )",
        params![now, now - DONE_AFTER_SEC],
    )?;

    // 4) Purge empty auto-generated home meals older than 3 days
    //    (v2 FIX: also check NOT EXISTS meal_photos so photo-only meals are NEVER purged!)
    let purged = tx.execute(
        "DELETE FROM meals
         WHERE is_auto = 1
           AND kind = 'home'
           AND status IN ('done', 'cancelled')
           AND cook_id IS NULL
           AND dining_time <= ?1
           AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.meal_id = meals.id)
           AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.meal_id = meals.id)
           AND NOT EXISTS (SELECT 1 FROM meal_photos mp WHERE mp.meal_id = meals.id)
           AND NOT EXISTS (SELECT 1 FROM meal_roles mr
                           WHERE mr.meal_id = meals.id OR (mr.date = meals.date AND mr.slot = meals.meal_type))
           AND NOT EXISTS (SELECT 1 FROM prep_logs p
                           WHERE p.meal_id = meals.id OR (p.date = meals.date AND p.slot = meals.meal_type))",
        params![now - PURGE_EMPTY_AUTO_AFTER_SEC],
    )?;

    // 5) Prune idempotency_keys older than 7 days
    let _ = tx.execute(
        "DELETE FROM idempotency_keys WHERE created_at < ?1",
        params![now - PRUNE_IDEMPOTENCY_AFTER_SEC],
    )?;

    tx.commit()?;
    Ok(TickResult {
        created,
        started,
        finished,
        purged,
    })
}

pub fn spawn_scheduler(state: Arc<AppState>) {
    tokio::spawn(async move {
        // Initial tick on boot
        run_once(&state);
        let mut interval = tokio::time::interval(Duration::from_secs(5 * 60));
        // Consume immediate first tick of tokio::time::interval
        interval.tick().await;
        loop {
            interval.tick().await;
            run_once(&state);
        }
    });
}

fn run_once(state: &AppState) {
    match state.db.get() {
        Ok(mut conn) => match tick(&mut conn, &state.config.default_tz) {
            Ok(r) => {
                if r.created > 0 || r.started > 0 || r.finished > 0 || r.purged > 0 {
                    tracing::info!(?r, "scheduler tick applied changes");
                }
            }
            Err(e) => tracing::error!(error = %e.message, "scheduler tick failed"),
        },
        Err(e) => tracing::error!(error = %e, "scheduler failed to acquire db connection"),
    }
}
