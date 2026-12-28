use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, list_members,
    record_audit_log, save_idempotency, ScopedAuth, UserSummary,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::media::process_standard_image;
use crate::routes::meals::{find_meal_for_slot, parse_cents_flexible, toggle_role};
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{
    add_days, is_valid_date, is_valid_duty_kind, is_valid_meal_type, meal_type_order,
    monday_of_week, now_sec, today_local, unix_to_local_date, MEAL_TYPES,
};
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Path, Query, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::response::Response;
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

// ── Prep Ledger ──

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepItemOut {
    pub id: String,
    pub name: String,
    pub source: String,
    pub qty: Option<String>,
    pub price_cents: Option<i64>,
    pub sort: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepLogOut {
    pub id: String,
    pub user_id: Option<String>,
    pub date: String,
    pub slot: String,
    pub meal_id: Option<String>,
    pub note: Option<String>,
    pub image_path: Option<String>,
    pub created_at: i64,
    pub user: Option<UserSummary>,
    pub items: Vec<PrepItemOut>,
    pub can_edit: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepPageResponse {
    pub date: String,
    pub today: String,
    pub day_spent_cents: i64,
    pub week_spent_cents: i64,
    pub prep_members: Vec<UserSummary>,
    pub logs: Vec<PrepLogOut>,
    pub suggestions: Vec<String>,
}

#[derive(Deserialize)]
pub struct DateQuery {
    pub date: Option<String>,
}

pub async fn get_prep(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<DateQuery>,
) -> AppResult<Json<PrepPageResponse>> {
    principal.require_scope("read:prep")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let date = q
        .date
        .filter(|d| is_valid_date(d))
        .unwrap_or_else(|| today.clone());
    let monday = monday_of_week(&date).unwrap_or_else(|| date.clone());

    let day_spent_cents: i64 = conn.query_row(
        "SELECT COALESCE(SUM(pi.price_cents), 0)
         FROM prep_items pi
         INNER JOIN prep_logs pl ON pl.id = pi.log_id
         WHERE pl.date = ?1 AND pi.price_cents IS NOT NULL",
        params![date],
        |r| r.get(0),
    )?;

    let week_spent_cents: i64 = conn.query_row(
        "SELECT COALESCE(SUM(pi.price_cents), 0)
         FROM prep_items pi
         INNER JOIN prep_logs pl ON pl.id = pi.log_id
         WHERE pl.date >= ?1 AND pl.date <= ?2 AND pi.price_cents IS NOT NULL",
        params![monday, date],
        |r| r.get(0),
    )?;

    // Unique prep members for this date (from meal_roles(prep) + prep_logs)
    let mut prep_members: Vec<UserSummary> = Vec::new();
    let mut seen_members: HashSet<String> = HashSet::new();
    {
        let mut stmt = conn.prepare(
            "SELECT u.id, u.name, u.avatar_path, u.is_admin
             FROM meal_roles mr
             INNER JOIN users u ON u.id = mr.user_id
             WHERE mr.date = ?1 AND mr.kind = 'prep'
             ORDER BY mr.created_at ASC",
        )?;
        let rows = stmt.query_map(params![date], |r| {
            Ok(UserSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                avatar_path: r.get(2)?,
                is_admin: r.get::<_, i64>(3)? != 0,
            })
        })?;
        for row in rows {
            let u = row?;
            if seen_members.insert(u.id.clone()) {
                prep_members.push(u);
            }
        }
    }

    // Logs on this date
    let mut logs: Vec<PrepLogOut> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT pl.id, pl.date, pl.slot, pl.meal_id, pl.note, pl.image_path, pl.created_at,
                    u.id, u.name, u.avatar_path, u.is_admin
             FROM prep_logs pl
             LEFT JOIN users u ON u.id = pl.user_id
             WHERE pl.date = ?1
             ORDER BY pl.created_at ASC",
        )?;
        let rows = stmt.query_map(params![date], |r| {
            let uid: Option<String> = r.get(7)?;
            let user = uid.clone().map(|id| UserSummary {
                id,
                name: r.get::<_, Option<String>>(8).unwrap_or(None).unwrap_or_default(),
                avatar_path: r.get::<_, Option<String>>(9).unwrap_or(None),
                is_admin: r.get::<_, Option<i64>>(10).unwrap_or(None).unwrap_or(0) != 0,
            });
            let can_edit = me.is_admin || uid.as_deref() == Some(me.id.as_str());
            Ok(PrepLogOut {
                id: r.get(0)?,
                user_id: uid,
                date: r.get(1)?,
                slot: r.get(2)?,
                meal_id: r.get(3)?,
                note: r.get(4)?,
                image_path: r.get(5)?,
                created_at: r.get(6)?,
                user,
                items: Vec::new(),
                can_edit,
            })
        })?;
        for row in rows {
            let log = row?;
            if let Some(ref u) = log.user {
                if seen_members.insert(u.id.clone()) {
                    prep_members.push(u.clone());
                }
            }
            logs.push(log);
        }
    }

    // Load items per log
    let mut items_by_log: HashMap<String, Vec<PrepItemOut>> = HashMap::new();
    if !logs.is_empty() {
        let mut stmt = conn.prepare(
            "SELECT pi.log_id, pi.id, pi.name, pi.source, pi.qty, pi.price_cents, pi.sort
             FROM prep_items pi
             INNER JOIN prep_logs pl ON pl.id = pi.log_id
             WHERE pl.date = ?1
             ORDER BY pi.sort ASC, pi.rowid ASC",
        )?;
        let rows = stmt.query_map(params![date], |r| {
            Ok((
                r.get::<_, String>(0)?,
                PrepItemOut {
                    id: r.get(1)?,
                    name: r.get(2)?,
                    source: r.get(3)?,
                    qty: r.get(4)?,
                    price_cents: r.get(5)?,
                    sort: r.get(6)?,
                },
            ))
        })?;
        for row in rows {
            let (lid, item) = row?;
            items_by_log.entry(lid).or_default().push(item);
        }
    }

    for log in &mut logs {
        log.items = items_by_log.remove(&log.id).unwrap_or_default();
    }
    logs.sort_by(|a, b| {
        meal_type_order(&a.slot)
            .cmp(&meal_type_order(&b.slot))
            .then_with(|| a.created_at.cmp(&b.created_at))
    });

    // Recent ingredient suggestions
    let suggestions: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT pi.name
             FROM prep_items pi
             INNER JOIN prep_logs pl ON pl.id = pi.log_id
             GROUP BY pi.name
             ORDER BY MAX(pl.created_at) DESC
             LIMIT 30",
        )?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    Ok(Json(PrepPageResponse {
        date,
        today,
        day_spent_cents,
        week_spent_cents,
        prep_members,
        logs,
        suggestions,
    }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPrepItem {
    pub name: String,
    pub source: Option<String>,
    pub qty: Option<String>,
    pub price: Option<JsonValue>,
    pub price_cents: Option<i64>,
}

pub struct CleanPrepItem {
    pub name: String,
    pub source: String,
    pub qty: Option<String>,
    pub price_cents: Option<i64>,
}

#[derive(Default)]
struct PrepFormParsed {
    date: Option<String>,
    slot: Option<String>,
    note: Option<String>,
    items: Vec<CleanPrepItem>,
    remove_image: bool,
    image_bytes: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrepJsonInput {
    date: Option<String>,
    slot: Option<String>,
    note: Option<String>,
    items: Option<Vec<RawPrepItem>>,
    remove_image: Option<bool>,
}

pub fn clean_prep_items(raw: Vec<RawPrepItem>) -> Vec<CleanPrepItem> {
    let mut out = Vec::new();
    for item in raw.into_iter().take(40) {
        let name: String = item.name.trim().chars().take(30).collect();
        if name.is_empty() {
            continue;
        }
        let source = match item.source.as_deref().map(str::trim) {
            Some("fridge") => "fridge".to_string(),
            Some("other") => "other".to_string(),
            _ => "bought".to_string(),
        };
        let qty = item
            .qty
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(20).collect::<String>());
        let price_cents = item
            .price_cents
            .filter(|&c| (0..=100_000_000).contains(&c))
            .or_else(|| parse_cents_flexible(item.price.as_ref()));
        out.push(CleanPrepItem {
            name,
            source,
            qty,
            price_cents,
        });
    }
    out
}

async fn parse_prep_request(state: &Arc<AppState>, req: Request) -> AppResult<PrepFormParsed> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = PrepFormParsed::default();
    if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "date" => out.date = Some(field.text().await?),
                "slot" => out.slot = Some(field.text().await?),
                "note" => out.note = Some(field.text().await?),
                "items" => {
                    let s = field.text().await?;
                    let parsed: Vec<RawPrepItem> = serde_json::from_str(&s).unwrap_or_default();
                    out.items = clean_prep_items(parsed);
                }
                "removeImage" => {
                    let s = field.text().await?;
                    out.remove_image = s == "1" || s.eq_ignore_ascii_case("true");
                }
                "image" | "file" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.image_bytes = Some(b.to_vec());
                    }
                }
                _ => {}
            }
        }
    } else {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("INVALID_BODY", "Failed to read request body"))?;
        let parsed: PrepJsonInput = serde_json::from_slice(&bytes)?;
        out.date = parsed.date;
        out.slot = parsed.slot;
        out.note = parsed.note;
        out.items = clean_prep_items(parsed.items.unwrap_or_default());
        out.remove_image = parsed.remove_image.unwrap_or(false);
    }
    Ok(out)
}

fn ensure_prep_role(
    conn: &Connection,
    user_id: &str,
    date: &str,
    slot: &str,
    meal_id: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
         VALUES (?1, ?2, ?3, ?4, 'prep', ?5, 'prep_log', ?6)",
        params![
            Uuid::new_v4().to_string(),
            user_id,
            date,
            slot,
            meal_id,
            now_sec()
        ],
    )?;
    Ok(())
}

fn cleanup_prep_role_if_no_logs(
    conn: &Connection,
    user_id: &str,
    date: &str,
    slot: &str,
) -> AppResult<()> {
    let remaining: i64 = conn.query_row(
        "SELECT count(*) FROM prep_logs WHERE user_id = ?1 AND date = ?2 AND slot = ?3",
        params![user_id, date, slot],
        |r| r.get(0),
    )?;
    if remaining == 0 {
        conn.execute(
            "DELETE FROM meal_roles
             WHERE user_id = ?1 AND date = ?2 AND slot = ?3 AND kind = 'prep' AND source = 'prep_log'",
            params![user_id, date, slot],
        )?;
    }
    Ok(())
}

pub fn create_prep_core(
    conn: &mut Connection,
    default_tz: &str,
    user_id: &str,
    date_opt: Option<String>,
    slot: &str,
    note: Option<String>,
    items: &[CleanPrepItem],
    image_path: Option<&str>,
) -> AppResult<(String, String)> {
    if items.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_ITEMS",
            "At least one ingredient item is required",
        ));
    }
    if !is_valid_meal_type(slot) {
        return Err(AppError::bad_request("INVALID_SLOT", "Invalid meal slot"));
    }

    let settings = get_family_settings(conn, default_tz)?;
    let date = date_opt
        .filter(|d| is_valid_date(d))
        .unwrap_or_else(|| today_local(&settings.timezone));
    let clean_note = note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(300).collect::<String>());

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    let tx = conn.transaction()?;
    let meal_id = find_meal_for_slot(&tx, &date, slot)?;
    tx.execute(
        "INSERT INTO prep_logs (id, user_id, date, slot, meal_id, note, image_path, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, user_id, date, slot, meal_id, clean_note, image_path, now],
    )?;
    for (idx, item) in items.iter().enumerate() {
        tx.execute(
            "INSERT INTO prep_items (id, log_id, name, source, qty, price_cents, sort)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                Uuid::new_v4().to_string(),
                id,
                item.name,
                item.source,
                item.qty,
                item.price_cents,
                idx as i64
            ],
        )?;
    }
    ensure_prep_role(&tx, user_id, &date, slot, meal_id.as_deref())?;
    tx.commit()?;
    Ok((id, date))
}

pub async fn create_prep(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    req: Request,
) -> AppResult<Response> {
    principal.require_scope("write:prep")?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let form = parse_prep_request(&state, req).await?;
    if form.items.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_ITEMS",
            "At least one ingredient item is required",
        ));
    }

    let slot = form.slot.as_deref().unwrap_or("dinner").trim().to_string();
    if !is_valid_meal_type(&slot) {
        return Err(AppError::bad_request("INVALID_SLOT", "Invalid meal slot"));
    }

    let image_path = if let Some(raw) = form.image_bytes {
        let webp = process_standard_image(&raw)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        Some(put_file(&state, "prep", &fname, webp, "image/webp").await?)
    } else {
        None
    };

    let res: AppResult<(String, String)> = (|| {
        let mut conn = state.db.get()?;
        let (id, date) = create_prep_core(
            &mut conn,
            &state.config.default_tz,
            &me.id,
            form.date,
            &slot,
            form.note,
            &form.items,
            image_path.as_deref(),
        )?;
        let body_str = serde_json::to_string(&serde_json::json!({ "id": id }))?;

        let names: Vec<&str> = form.items.iter().take(4).map(|i| i.name.as_str()).collect();
        let summary = format!(
            "录入备菜 ({date} {slot}, {}项: {})",
            form.items.len(),
            names.join("、")
        );
        record_audit_log(&conn, &principal, "prep.create", "prep", Some(&id), &summary);
        if let Some(ref key) = idem_key {
            save_idempotency(
                &conn,
                key,
                &principal,
                "POST",
                "/api/v1/prep",
                201,
                &body_str,
            )?;
        }
        Ok((id, body_str))
    })();

    let (_id, body_str) = match res {
        Ok(v) => v,
        Err(e) => {
            remove_file(&state, image_path.as_deref()).await;
            return Err(e);
        }
    };

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn update_prep(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:prep")?;
    let me = &principal.user;
    let form = parse_prep_request(&state, req).await?;
    if form.items.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_ITEMS",
            "At least one ingredient item is required",
        ));
    }

    let (old_user_id, old_date, old_slot, old_image) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, String, String, Option<String>)> = conn
            .query_row(
                "SELECT user_id, date, slot, image_path FROM prep_logs WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        row.ok_or_else(|| AppError::not_found("PREP_NOT_FOUND", "Prep log not found"))?
    };

    if !me.is_admin && old_user_id.as_deref() != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only owner or admin can edit this prep log",
        ));
    }

    let new_date = form
        .date
        .filter(|d| is_valid_date(d))
        .unwrap_or_else(|| old_date.clone());
    let new_slot = form
        .slot
        .filter(|s| is_valid_meal_type(s))
        .unwrap_or_else(|| old_slot.clone());
    let note = form
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(300).collect::<String>());

    let mut new_image = old_image.clone();
    let mut image_changed = false;
    if let Some(raw) = form.image_bytes {
        let webp = process_standard_image(&raw)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        new_image = Some(put_file(&state, "prep", &fname, webp, "image/webp").await?);
        image_changed = true;
    } else if form.remove_image {
        new_image = None;
        image_changed = true;
    }

    {
        let mut conn = state.db.get()?;
        let tx = conn.transaction()?;
        let meal_id = find_meal_for_slot(&tx, &new_date, &new_slot)?;
        tx.execute(
            "UPDATE prep_logs SET date = ?1, slot = ?2, meal_id = ?3, note = ?4, image_path = ?5 WHERE id = ?6",
            params![new_date, new_slot, meal_id, note, new_image, id],
        )?;
        tx.execute("DELETE FROM prep_items WHERE log_id = ?1", params![id])?;
        for (idx, item) in form.items.iter().enumerate() {
            tx.execute(
                "INSERT INTO prep_items (id, log_id, name, source, qty, price_cents, sort)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    Uuid::new_v4().to_string(),
                    id,
                    item.name,
                    item.source,
                    item.qty,
                    item.price_cents,
                    idx as i64
                ],
            )?;
        }

        if let Some(ref owner) = old_user_id {
            if old_date != new_date || old_slot != new_slot {
                ensure_prep_role(&tx, owner, &new_date, &new_slot, meal_id.as_deref())?;
                cleanup_prep_role_if_no_logs(&tx, owner, &old_date, &old_slot)?;
            }
        }
        record_audit_log(
            &tx,
            &principal,
            "prep.update",
            "prep",
            Some(&id),
            &format!("更新备菜 ({new_date} {new_slot}, {}项)", form.items.len()),
        );
        tx.commit()?;
    }

    if image_changed && old_image != new_image {
        remove_file(&state, old_image.as_deref()).await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_prep(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let old_image = {
        let mut conn = state.db.get()?;
        let row: Option<(Option<String>, String, String, Option<String>, i64)> = conn
            .query_row(
                "SELECT user_id, date, slot, image_path, created_at FROM prep_logs WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((owner, date, slot, img, created_at)) = row else {
            return Err(AppError::not_found("PREP_NOT_FOUND", "Prep log not found"));
        };
        principal.require_delete_permission(owner.as_deref(), created_at, "prep log")?;

        let tx = conn.transaction()?;
        tx.execute("DELETE FROM prep_logs WHERE id = ?1", params![id])?;
        if let Some(ref uid) = owner {
            cleanup_prep_role_if_no_logs(&tx, uid, &date, &slot)?;
        }
        record_audit_log(
            &tx,
            &principal,
            "prep.delete",
            "prep",
            Some(&id),
            &format!("删除备菜 ({date} {slot})"),
        );
        tx.commit()?;
        img
    };

    remove_file(&state, old_image.as_deref()).await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Duties (Me Page) ──

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotDutyFlags {
    pub prep: bool,
    pub cook: bool,
    pub clean: bool,
    pub order: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleCounts {
    pub prep: usize,
    pub cook: usize,
    pub order: usize,
    pub clean: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DutiesResponse {
    pub today: String,
    pub yesterday: String,
    pub today_slots: HashMap<String, SlotDutyFlags>,
    pub yesterday_slots: HashMap<String, SlotDutyFlags>,
    pub counts: RoleCounts,
}

fn build_day_slots(conn: &Connection, user_id: &str, date: &str) -> AppResult<HashMap<String, SlotDutyFlags>> {
    let mut map: HashMap<String, SlotDutyFlags> = MEAL_TYPES
        .iter()
        .map(|s| ((*s).to_string(), SlotDutyFlags::default()))
        .collect();

    {
        let mut stmt = conn.prepare(
            "SELECT slot, kind FROM meal_roles WHERE user_id = ?1 AND date = ?2",
        )?;
        let rows = stmt.query_map(params![user_id, date], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (slot, kind) = row?;
            if let Some(flags) = map.get_mut(&slot) {
                match kind.as_str() {
                    "prep" => flags.prep = true,
                    "cook" => flags.cook = true,
                    "clean" => flags.clean = true,
                    _ => {}
                }
            }
        }
    }

    {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT m.meal_type
             FROM orders o
             INNER JOIN meals m ON m.id = o.meal_id
             WHERE o.user_id = ?1 AND m.date = ?2",
        )?;
        let rows = stmt.query_map(params![user_id, date], |r| r.get::<_, String>(0))?;
        for row in rows {
            let slot = row?;
            if let Some(flags) = map.get_mut(&slot) {
                flags.order = true;
            }
        }
    }

    Ok(map)
}

pub async fn get_duties(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<DateQuery>,
) -> AppResult<Json<DutiesResponse>> {
    principal.require_any_scope(&["read:prep", "read:stats", "read:meals"])?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = q
        .date
        .filter(|d| is_valid_date(d))
        .unwrap_or_else(|| today_local(&settings.timezone));
    let yesterday = add_days(&today, -1).unwrap_or_else(|| today.clone());

    let today_slots = build_day_slots(&conn, &me.id, &today)?;
    let yesterday_slots = build_day_slots(&conn, &me.id, &yesterday)?;

    // Personal lifetime counts matching stats rules
    let stats = compute_stats(&conn, &settings.timezone)?;
    let counts = stats
        .members
        .into_iter()
        .find(|m| m.user.id == me.id)
        .map(|m| RoleCounts {
            prep: m.totals.prep,
            cook: m.totals.cook,
            order: m.totals.order,
            clean: m.totals.clean,
        })
        .unwrap_or_default();

    Ok(Json(DutiesResponse {
        today,
        yesterday,
        today_slots,
        yesterday_slots,
        counts,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleDutyInput {
    pub date: String,
    pub slot: String,
    pub kind: String,
}

pub async fn toggle_duty(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Json(input): Json<ToggleDutyInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:duties")?;
    let me = &principal.user;
    if !is_valid_date(&input.date) {
        return Err(AppError::bad_request("INVALID_DATE", "Date must be YYYY-MM-DD"));
    }
    if !is_valid_meal_type(&input.slot) {
        return Err(AppError::bad_request("INVALID_SLOT", "Invalid meal slot"));
    }
    if !is_valid_duty_kind(&input.kind) {
        return Err(AppError::bad_request(
            "INVALID_KIND",
            "Kind must be prep, cook, or clean",
        ));
    }

    let conn = state.db.get()?;
    let active = toggle_role(
        &conn,
        &me.id,
        &input.date,
        &input.slot,
        &input.kind,
        "manual",
        None,
    )?;
    record_audit_log(
        &conn,
        &principal,
        "duty.toggle",
        "duty",
        None,
        &format!(
            "{} {} {} {}",
            if active { "打卡" } else { "取消打卡" },
            input.date,
            input.slot,
            input.kind
        ),
    );
    Ok(Json(serde_json::json!({ "active": active })))
}

// ── 4-Role Stats & Heatmaps ──

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsTotals {
    pub prep: usize,
    pub cook: usize,
    pub order: usize,
    pub clean: usize,
    pub all: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayStatEntry {
    pub prep: usize,
    pub prep_raw: usize,
    pub cook: usize,
    pub order: usize,
    pub clean: usize,
    pub clean_raw: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberStatsOut {
    pub user: UserSummary,
    pub streak: usize,
    pub totals: StatsTotals,
    pub days: HashMap<String, DayStatEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsResponse {
    pub today: String,
    pub weeks: usize,
    pub members: Vec<MemberStatsOut>,
}

fn current_streak(active: &HashSet<String>, today: &str) -> usize {
    let mut cursor = if active.contains(today) {
        today.to_string()
    } else if let Some(yest) = add_days(today, -1) {
        if active.contains(&yest) {
            yest
        } else {
            return 0;
        }
    } else {
        return 0;
    };

    let mut streak = 0usize;
    while active.contains(&cursor) {
        streak += 1;
        match add_days(&cursor, -1) {
            Some(prev) => cursor = prev,
            None => break,
        }
    }
    streak
}

#[derive(Default)]
struct UserBuckets {
    prep: HashMap<String, HashSet<String>>,
    cook: HashMap<String, HashSet<String>>,
    order: HashMap<String, HashSet<String>>,
    clean: HashMap<String, HashSet<String>>,
}

pub fn compute_stats(conn: &Connection, tz: &str) -> AppResult<StatsResponse> {
    let today = today_local(tz);
    let members = list_members(conn)?;
    let mut buckets: HashMap<String, UserBuckets> = HashMap::new();

    // 1) prep / cook / clean from meal_roles
    {
        let mut stmt = conn.prepare(
            "SELECT mr.user_id, mr.date, mr.slot, mr.kind, m.status
             FROM meal_roles mr
             LEFT JOIN meals m ON m.id = mr.meal_id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        })?;
        for row in rows {
            let (uid, date, slot, kind, meal_status) = row?;
            if kind == "cook" {
                if let Some(st) = meal_status.as_deref() {
                    if st != "cooking" && st != "done" {
                        continue;
                    }
                }
            }
            let b = buckets.entry(uid).or_default();
            match kind.as_str() {
                "prep" => {
                    b.prep.entry(date).or_default().insert(slot);
                }
                "cook" => {
                    b.cook.entry(date).or_default().insert(slot);
                }
                "clean" => {
                    b.clean.entry(date).or_default().insert(slot);
                }
                _ => {}
            }
        }
    }

    // 2) order from orders JOIN meals WHERE kind = 'home'
    {
        let mut stmt = conn.prepare(
            "SELECT o.user_id, o.meal_id, o.created_at
             FROM orders o
             INNER JOIN meals m ON m.id = o.meal_id
             WHERE m.kind = 'home'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (uid, meal_id, created_at) = row?;
            let day = unix_to_local_date(created_at, tz);
            buckets
                .entry(uid)
                .or_default()
                .order
                .entry(day)
                .or_default()
                .insert(meal_id);
        }
    }

    let mut out: Vec<MemberStatsOut> = members
        .into_iter()
        .map(|user| {
            let b = buckets.remove(&user.id).unwrap_or_default();
            let mut days: HashMap<String, DayStatEntry> = HashMap::new();
            let mut totals = StatsTotals::default();
            let mut active: HashSet<String> = HashSet::new();

            for (day, set) in b.prep {
                let raw = set.len();
                let daily = usize::from(raw > 0);
                let e = days.entry(day.clone()).or_default();
                e.prep = daily;
                e.prep_raw = raw;
                totals.prep += daily;
                active.insert(day);
            }
            for (day, set) in b.cook {
                let n = set.len();
                let e = days.entry(day.clone()).or_default();
                e.cook = n;
                totals.cook += n;
                active.insert(day);
            }
            for (day, set) in b.order {
                let n = set.len();
                let e = days.entry(day.clone()).or_default();
                e.order = n;
                totals.order += n;
                active.insert(day);
            }
            for (day, set) in b.clean {
                let raw = set.len();
                let daily = usize::from(raw > 0);
                let e = days.entry(day.clone()).or_default();
                e.clean = daily;
                e.clean_raw = raw;
                totals.clean += daily;
                active.insert(day);
            }
            totals.all = totals.prep + totals.cook + totals.order + totals.clean;
            let streak = current_streak(&active, &today);

            MemberStatsOut {
                user,
                streak,
                totals,
                days,
            }
        })
        .collect();

    out.sort_by(|a, b| {
        b.totals
            .all
            .cmp(&a.totals.all)
            .then_with(|| b.totals.cook.cmp(&a.totals.cook))
    });

    Ok(StatsResponse {
        today,
        weeks: 18,
        members: out,
    })
}

pub async fn get_stats(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
) -> AppResult<Json<StatsResponse>> {
    principal.require_scope("read:stats")?;
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    Ok(Json(compute_stats(&conn, &settings.timezone)?))
}
