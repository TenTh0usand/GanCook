use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, AuthPrincipal, ScopedAuth,
};
use crate::db::{get_current_family_id, get_family_settings};
use crate::error::{AppError, AppResult};
use crate::media::{process_meal_photo, try_extract_android_motion_photo, MAX_IMAGE_UPLOAD_BYTES};
use crate::routes::media::load_media_asset;
use crate::routes::photos::decode_meal_photo_base64;
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{add_days, is_valid_date, now_sec, unix_to_local_date};
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Path, Query, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::response::Response;
use axum::Json;
use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::cmp::Reverse;
use std::sync::Arc;
use uuid::Uuid;

pub const MAX_FRIDGE_BATCH_ITEMS: usize = 50;

pub const FRIDGE_CATEGORIES: &[&str] = &[
    "vegetable",
    "meat",
    "seafood",
    "fruit",
    "dairy_egg",
    "drink",
    "condiment",
    "cooked",
    "other",
];

pub const FRIDGE_ZONES: &[&str] = &["freezer", "chilled", "crisper", "door", "pantry"];

pub const FRIDGE_STATUSES: &[&str] = &["in_stock", "consumed", "discarded"];

pub const FRIDGE_SOURCES: &[&str] = &["prep_list", "manual", "agent_crop", "photo"];

pub const FRIDGE_READ_SCOPES: &[&str] = &["read:prep", "read:meals"];
pub const FRIDGE_WRITE_SCOPES: &[&str] = &["write:prep", "write:prep_menu", "write:meals:manage"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FridgeItem {
    pub id: String,
    pub family_id: String,
    pub name: String,
    pub category: String,
    pub zone: String,
    pub quantity: String,
    pub status: String,
    pub image_path: Option<String>,
    pub thumb_path: Option<String>,
    pub media_asset_id: Option<String>,
    pub sticker_key: Option<String>,
    pub source: String,
    pub source_prep_date: Option<String>,
    pub source_batch_id: Option<String>,
    pub bought_at: String,
    pub expires_at: Option<String>,
    pub note: Option<String>,
    pub added_by: String,
    pub added_by_name: Option<String>,
    pub consumed_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub days_remaining: Option<i64>,
    pub expiry_state: String,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FridgeZoneCounts {
    pub freezer: i64,
    pub chilled: i64,
    pub crisper: i64,
    pub door: i64,
    pub pantry: i64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FridgeSummary {
    pub total_in_stock: i64,
    pub expiring_soon_count: i64,
    pub expired_count: i64,
    pub consumed_today_count: i64,
    pub by_zone: FridgeZoneCounts,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FridgeListResponse {
    pub items: Vec<FridgeItem>,
    pub summary: FridgeSummary,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListFridgeQuery {
    pub status: Option<String>,
    pub zone: Option<String>,
    pub category: Option<String>,
    #[serde(alias = "expiring_soon")]
    pub expiring_soon: Option<JsonValue>,
    pub q: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFridgeItemInput {
    pub name: String,
    pub category: Option<String>,
    pub zone: Option<String>,
    pub quantity: Option<String>,
    pub status: Option<String>,
    #[serde(alias = "bought_at")]
    pub bought_at: Option<String>,
    #[serde(alias = "expires_at")]
    pub expires_at: Option<String>,
    #[serde(alias = "auto_estimate_expiry")]
    pub auto_estimate_expiry: Option<bool>,
    pub note: Option<String>,
    pub source: Option<String>,
    #[serde(alias = "source_prep_date")]
    pub source_prep_date: Option<String>,
    #[serde(alias = "source_batch_id")]
    pub source_batch_id: Option<String>,
    #[serde(alias = "media_asset_id")]
    pub media_asset_id: Option<String>,
    #[serde(alias = "sticker_key")]
    pub sticker_key: Option<String>,
    #[serde(alias = "image_base64")]
    pub image_base64: Option<String>,
    #[serde(skip)]
    pub image_bytes: Option<Vec<u8>>,
}

fn deserialize_opt_nullable<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFridgeItemInput {
    pub name: Option<String>,
    pub category: Option<String>,
    pub zone: Option<String>,
    pub quantity: Option<String>,
    #[serde(alias = "bought_at")]
    pub bought_at: Option<String>,
    #[serde(alias = "expires_at")]
    pub expires_at: Option<String>,
    #[serde(alias = "clear_expires_at")]
    pub clear_expires_at: Option<bool>,
    #[serde(alias = "extend_days")]
    pub extend_days: Option<i64>,
    pub note: Option<String>,
    pub status: Option<String>,
    #[serde(alias = "media_asset_id")]
    pub media_asset_id: Option<String>,
    #[serde(default, alias = "sticker_key", deserialize_with = "deserialize_opt_nullable")]
    pub sticker_key: Option<Option<String>>,
    #[serde(alias = "image_base64")]
    pub image_base64: Option<String>,
    #[serde(alias = "remove_image")]
    pub remove_image: Option<bool>,
    #[serde(skip)]
    pub image_bytes: Option<Vec<u8>>,
}

pub fn default_shelf_life_days(category: &str, zone: &str) -> i64 {
    if zone == "freezer" {
        return 30;
    }
    if zone == "pantry" || category == "condiment" {
        return 90;
    }
    match category {
        "vegetable" => 3,
        "meat" | "seafood" => 2,
        "fruit" => 5,
        "dairy_egg" => 7,
        "cooked" => 2,
        "drink" => 14,
        _ => 7,
    }
}

pub fn compute_expiry(today: &str, expires_at: Option<&str>) -> (Option<i64>, &'static str) {
    let Some(exp) = expires_at.map(str::trim).filter(|s| !s.is_empty()) else {
        return (None, "none");
    };
    let (Ok(t), Ok(e)) = (
        NaiveDate::parse_from_str(today, "%Y-%m-%d"),
        NaiveDate::parse_from_str(exp, "%Y-%m-%d"),
    ) else {
        return (None, "none");
    };
    let days = (e - t).num_days();
    let state = if days < 0 {
        "expired"
    } else if days <= 3 {
        "soon"
    } else {
        "fresh"
    };
    (Some(days), state)
}

fn validate_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if count == 0 || count > 80 {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Fridge item name must be 1..=80 characters",
        ));
    }
    Ok(trimmed.to_string())
}

fn validate_category(raw: Option<&str>) -> AppResult<String> {
    let val = raw.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("other");
    if !FRIDGE_CATEGORIES.contains(&val) {
        return Err(AppError::bad_request(
            "INVALID_CATEGORY",
            format!("Unsupported fridge category '{val}'"),
        ));
    }
    Ok(val.to_string())
}

fn validate_zone(raw: Option<&str>) -> AppResult<String> {
    let val = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("chilled");
    if !FRIDGE_ZONES.contains(&val) {
        return Err(AppError::bad_request(
            "INVALID_ZONE",
            format!("Unsupported fridge zone '{val}'"),
        ));
    }
    Ok(val.to_string())
}

fn validate_status(raw: Option<&str>) -> AppResult<String> {
    let val = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("in_stock");
    if !FRIDGE_STATUSES.contains(&val) {
        return Err(AppError::bad_request(
            "INVALID_STATUS",
            format!("Unsupported fridge status '{val}'"),
        ));
    }
    Ok(val.to_string())
}

fn validate_source(raw: Option<&str>) -> AppResult<String> {
    let val = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("manual");
    if !FRIDGE_SOURCES.contains(&val) {
        return Err(AppError::bad_request(
            "INVALID_SOURCE",
            format!("Unsupported fridge source '{val}'"),
        ));
    }
    Ok(val.to_string())
}

fn validate_quantity(raw: Option<&str>) -> AppResult<String> {
    let trimmed = raw.map(str::trim).unwrap_or("");
    if trimmed.chars().count() > 40 {
        return Err(AppError::bad_request(
            "INVALID_QUANTITY",
            "Quantity must be at most 40 characters",
        ));
    }
    Ok(trimmed.to_string())
}

fn validate_note(raw: Option<&str>) -> AppResult<Option<String>> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed.chars().count() > 300 {
        return Err(AppError::bad_request(
            "INVALID_NOTE",
            "Note must be at most 300 characters",
        ));
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_sticker_key(raw: Option<&str>) -> AppResult<Option<String>> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed.chars().count() > 40 {
        return Err(AppError::bad_request(
            "INVALID_STICKER_KEY",
            "stickerKey must be at most 40 characters",
        ));
    }
    Ok(Some(trimmed.to_string()))
}

fn parse_bool_flag(v: Option<&JsonValue>) -> bool {
    match v {
        Some(JsonValue::Bool(b)) => *b,
        Some(JsonValue::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(JsonValue::String(s)) => matches!(
            s.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        _ => false,
    }
}

fn parse_bool_str(s: &str) -> Option<bool> {
    match s.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

fn today_natural_date(conn: &Connection, default_tz: &str) -> AppResult<(String, String)> {
    let settings = get_family_settings(conn, default_tz)?;
    let today = unix_to_local_date(now_sec(), &settings.timezone);
    Ok((today, settings.timezone))
}

fn hydrate_row(
    r: &rusqlite::Row<'_>,
    today: &str,
    principal: &AuthPrincipal,
) -> rusqlite::Result<FridgeItem> {
    let expires_at: Option<String> = r.get(15)?;
    let added_by: String = r.get(17)?;
    let created_at: i64 = r.get(19)?;
    let (days_remaining, expiry_state) = compute_expiry(today, expires_at.as_deref());
    let can_delete = principal
        .require_delete_permission(Some(&added_by), created_at, "fridge item")
        .is_ok();
    Ok(FridgeItem {
        id: r.get(0)?,
        family_id: r.get(1)?,
        name: r.get(2)?,
        category: r.get(3)?,
        zone: r.get(4)?,
        quantity: r.get(5)?,
        status: r.get(6)?,
        image_path: r.get(7)?,
        thumb_path: r.get(8)?,
        media_asset_id: r.get(9)?,
        sticker_key: r.get(10)?,
        source: r.get(11)?,
        source_prep_date: r.get(12)?,
        source_batch_id: r.get(13)?,
        bought_at: r.get(14)?,
        expires_at,
        note: r.get(16)?,
        added_by,
        consumed_at: r.get(18)?,
        created_at,
        updated_at: r.get(20)?,
        added_by_name: r.get(21)?,
        days_remaining,
        expiry_state: expiry_state.to_string(),
        can_delete,
    })
}

const SELECT_FRIDGE_COLS: &str =
    "SELECT f.id, f.family_id, f.name, f.category, f.zone, f.quantity, f.status,
            f.image_path, f.thumb_path, f.media_asset_id, f.sticker_key, f.source,
            f.source_prep_date, f.source_batch_id, f.bought_at, f.expires_at, f.note,
            f.added_by, f.consumed_at, f.created_at, f.updated_at, u.name
     FROM fridge_items f
     LEFT JOIN users u ON u.id = f.added_by";

fn load_fridge_item_by_id(
    conn: &Connection,
    family_id: &str,
    id: &str,
    today: &str,
    principal: &AuthPrincipal,
) -> AppResult<Option<FridgeItem>> {
    let sql = format!("{SELECT_FRIDGE_COLS} WHERE f.id = ?1 AND f.family_id = ?2");
    let item = conn
        .query_row(&sql, params![id, family_id], |r| {
            hydrate_row(r, today, principal)
        })
        .optional()?;
    Ok(item)
}

pub fn compute_fridge_summary(
    conn: &Connection,
    family_id: &str,
    today: &str,
    tz: &str,
) -> AppResult<FridgeSummary> {
    let mut summary = FridgeSummary::default();
    let mut stmt = conn.prepare(
        "SELECT status, zone, expires_at, consumed_at
         FROM fridge_items
         WHERE family_id = ?1",
    )?;
    let rows = stmt.query_map(params![family_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<i64>>(3)?,
        ))
    })?;
    for row in rows {
        let (status, zone, expires_at, consumed_at) = row?;
        if status == "in_stock" {
            summary.total_in_stock += 1;
            match zone.as_str() {
                "freezer" => summary.by_zone.freezer += 1,
                "chilled" => summary.by_zone.chilled += 1,
                "crisper" => summary.by_zone.crisper += 1,
                "door" => summary.by_zone.door += 1,
                "pantry" => summary.by_zone.pantry += 1,
                _ => {}
            }
            let (_, state) = compute_expiry(today, expires_at.as_deref());
            match state {
                "expired" => summary.expired_count += 1,
                "soon" => summary.expiring_soon_count += 1,
                _ => {}
            }
        } else if status == "consumed" {
            if let Some(ts) = consumed_at {
                if unix_to_local_date(ts, tz) == today {
                    summary.consumed_today_count += 1;
                }
            }
        }
    }
    Ok(summary)
}

fn fridge_sort_key(it: &FridgeItem) -> (u8, u8, &str, Reverse<i64>, &str) {
    let status_rank: u8 = if it.status == "in_stock" { 0 } else { 1 };
    let expiry_rank: u8 = match it.expiry_state.as_str() {
        "expired" => 0,
        "soon" => 1,
        "fresh" => 2,
        _ => 3,
    };
    let exp_sort = it.expires_at.as_deref().unwrap_or("9999-99-99");
    (
        status_rank,
        expiry_rank,
        exp_sort,
        Reverse(it.created_at),
        it.id.as_str(),
    )
}

fn sort_fridge_items(items: &mut [FridgeItem]) {
    items.sort_by(|a, b| fridge_sort_key(a).cmp(&fridge_sort_key(b)));
}

pub fn list_fridge_items_core(
    conn: &Connection,
    default_tz: &str,
    principal: &AuthPrincipal,
    q: &ListFridgeQuery,
) -> AppResult<FridgeListResponse> {
    principal.require_any_scope(FRIDGE_READ_SCOPES)?;

    let status_filter = match q.status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => Some("in_stock"),
        Some("all") => None,
        Some(s) if FRIDGE_STATUSES.contains(&s) => Some(s),
        Some(other) => {
            return Err(AppError::bad_request(
                "INVALID_STATUS",
                format!("Unsupported status filter '{other}'"),
            ));
        }
    };
    let zone_filter = match q.zone.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(z) if FRIDGE_ZONES.contains(&z) => Some(z),
        Some(other) => {
            return Err(AppError::bad_request(
                "INVALID_ZONE",
                format!("Unsupported zone filter '{other}'"),
            ));
        }
    };
    let category_filter = match q
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None => None,
        Some(c) if FRIDGE_CATEGORIES.contains(&c) => Some(c),
        Some(other) => {
            return Err(AppError::bad_request(
                "INVALID_CATEGORY",
                format!("Unsupported category filter '{other}'"),
            ));
        }
    };
    let expiring_only = parse_bool_flag(q.expiring_soon.as_ref());
    let needle = q
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    let family_id = get_current_family_id(conn)?;
    let (today, tz) = today_natural_date(conn, default_tz)?;

    let mut sql = format!("{SELECT_FRIDGE_COLS} WHERE f.family_id = ?1");
    let mut bind_vals: Vec<String> = vec![family_id.clone()];

    if let Some(st) = status_filter {
        bind_vals.push(st.to_string());
        sql.push_str(&format!(" AND f.status = ?{}", bind_vals.len()));
    }
    if let Some(z) = zone_filter {
        bind_vals.push(z.to_string());
        sql.push_str(&format!(" AND f.zone = ?{}", bind_vals.len()));
    }
    if let Some(c) = category_filter {
        bind_vals.push(c.to_string());
        sql.push_str(&format!(" AND f.category = ?{}", bind_vals.len()));
    }

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(bind_vals.iter()), |r| {
        hydrate_row(r, &today, principal)
    })?;

    let mut items = Vec::new();
    for row in rows {
        let item = row?;
        if expiring_only && item.expiry_state != "expired" && item.expiry_state != "soon" {
            continue;
        }
        if let Some(ref q_lower) = needle {
            let matches_name = item.name.to_lowercase().contains(q_lower);
            let matches_note = item
                .note
                .as_deref()
                .is_some_and(|n| n.to_lowercase().contains(q_lower));
            if !matches_name && !matches_note {
                continue;
            }
        }
        items.push(item);
    }

    sort_fridge_items(&mut items);
    let summary = compute_fridge_summary(conn, &family_id, &today, &tz)?;
    Ok(FridgeListResponse { items, summary })
}

struct PreparedFridgeItem {
    id: String,
    name: String,
    category: String,
    zone: String,
    quantity: String,
    status: String,
    source: String,
    source_prep_date: Option<String>,
    source_batch_id: Option<String>,
    bought_at: String,
    expires_at: Option<String>,
    note: Option<String>,
    media_asset_id: Option<String>,
    sticker_key: Option<String>,
    raw_image_bytes: Option<Vec<u8>>,
}

async fn store_fridge_image_pair(
    state: &AppState,
    raw: &[u8],
    uploaded_tracker: &mut Vec<String>,
) -> AppResult<(String, String)> {
    let still_owned;
    let effective = if raw.len() > MAX_IMAGE_UPLOAD_BYTES {
        if let Some(extracted) = try_extract_android_motion_photo(raw) {
            still_owned = extracted.still_bytes;
            still_owned.as_slice()
        } else {
            raw
        }
    } else {
        raw
    };
    let processed = process_meal_photo(effective)?;
    let img_id = Uuid::new_v4().to_string();
    let main_name = format!("{img_id}.webp");
    let thumb_name = format!("{img_id}_t.webp");

    let image_path = put_file(state, "fridge", &main_name, processed.main_webp, "image/webp").await?;
    uploaded_tracker.push(image_path.clone());
    let thumb_path = put_file(
        state,
        "fridge",
        &thumb_name,
        processed.thumb_webp,
        "image/webp",
    )
    .await?;
    uploaded_tracker.push(thumb_path.clone());
    Ok((image_path, thumb_path))
}

fn is_upload_path_referenced(conn: &Connection, rel_path: &str) -> AppResult<bool> {
    let queries = [
        "SELECT EXISTS(SELECT 1 FROM fridge_items WHERE image_path = ?1 OR thumb_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM media_assets WHERE image_path = ?1 OR thumb_path = ?1 OR live_video_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM meal_photos WHERE path = ?1 OR thumb_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM dishes WHERE image_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM dish_photos WHERE image_path = ?1 OR thumb_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM prep_logs WHERE image_path = ?1)",
        "SELECT EXISTS(SELECT 1 FROM drinks WHERE image_path = ?1)",
    ];
    for sql in queries {
        let used: bool = conn.query_row(sql, params![rel_path], |r| r.get(0))?;
        if used {
            return Ok(true);
        }
    }
    Ok(false)
}

pub async fn create_fridge_items_core(
    state: &AppState,
    principal: &AuthPrincipal,
    raw_items: Vec<CreateFridgeItemInput>,
    idem_key: Option<&str>,
    idem_path: &str,
    audit_action: &str,
    include_first_item: bool,
) -> AppResult<(Vec<FridgeItem>, FridgeSummary, String)> {
    principal.require_any_scope(FRIDGE_WRITE_SCOPES)?;

    if raw_items.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_ITEMS",
            "At least one fridge item is required",
        ));
    }
    if raw_items.len() > MAX_FRIDGE_BATCH_ITEMS {
        return Err(AppError::bad_request(
            "TOO_MANY_ITEMS",
            format!("Maximum {MAX_FRIDGE_BATCH_ITEMS} items per batch"),
        ));
    }

    let (family_id, today, tz) = {
        let conn = state.db.get()?;
        let fid = get_current_family_id(&conn)?;
        let (t, tz) = today_natural_date(&conn, &state.config.default_tz)?;
        (fid, t, tz)
    };

    // Phase 1: Validate every item completely before touching storage or DB
    let mut prepared: Vec<PreparedFridgeItem> = Vec::with_capacity(raw_items.len());
    for raw in raw_items {
        let name = validate_name(&raw.name)?;
        let category = validate_category(raw.category.as_deref())?;
        let zone = validate_zone(raw.zone.as_deref())?;
        let quantity = validate_quantity(raw.quantity.as_deref())?;
        let status = validate_status(raw.status.as_deref())?;
        let source = validate_source(raw.source.as_deref())?;
        let note = validate_note(raw.note.as_deref())?;
        let sticker_key = validate_sticker_key(raw.sticker_key.as_deref())?;

        let source_prep_date = match raw
            .source_prep_date
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(d) => {
                if !is_valid_date(d) {
                    return Err(AppError::bad_request(
                        "INVALID_DATE",
                        "sourcePrepDate must be YYYY-MM-DD",
                    ));
                }
                Some(d.to_string())
            }
            None => None,
        };
        let source_batch_id = raw
            .source_batch_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(100).collect::<String>());

        let bought_at = match raw
            .bought_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(d) => {
                if !is_valid_date(d) {
                    return Err(AppError::bad_request(
                        "INVALID_DATE",
                        "boughtAt must be YYYY-MM-DD",
                    ));
                }
                d.to_string()
            }
            None => today.clone(),
        };

        let auto_estimate = raw.auto_estimate_expiry.unwrap_or(true);
        let expires_at = match raw
            .expires_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(d) => {
                if !is_valid_date(d) {
                    return Err(AppError::bad_request(
                        "INVALID_DATE",
                        "expiresAt must be YYYY-MM-DD",
                    ));
                }
                Some(d.to_string())
            }
            None if auto_estimate => {
                add_days(&bought_at, default_shelf_life_days(&category, &zone))
            }
            None => None,
        };

        let media_asset_id = raw
            .media_asset_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let raw_image_bytes = if let Some(b) = raw.image_bytes {
            Some(b)
        } else if let Some(b64) = raw
            .image_base64
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(decode_meal_photo_base64(b64)?)
        } else {
            None
        };

        prepared.push(PreparedFridgeItem {
            id: Uuid::new_v4().to_string(),
            name,
            category,
            zone,
            quantity,
            status,
            source,
            source_prep_date,
            source_batch_id,
            bought_at,
            expires_at,
            note,
            media_asset_id,
            sticker_key,
            raw_image_bytes,
        });
    }

    // Phase 2: Resolve media references and upload new images (cleanup all on failure)
    let mut newly_uploaded: Vec<String> = Vec::new();
    let mut resolved_media: Vec<(Option<String>, Option<String>, Option<String>)> =
        Vec::with_capacity(prepared.len());

    let media_res: AppResult<()> = async {
        for item in &prepared {
            if let Some(ref bytes) = item.raw_image_bytes {
                let (img_p, thumb_p) =
                    store_fridge_image_pair(state, bytes, &mut newly_uploaded).await?;
                resolved_media.push((Some(img_p), Some(thumb_p), None));
            } else if let Some(ref maid) = item.media_asset_id {
                let conn = state.db.get()?;
                let asset = load_media_asset(
                    &conn,
                    maid,
                    &principal.user.id,
                    principal.user.is_admin,
                )?
                .ok_or_else(|| AppError::not_found("MEDIA_NOT_FOUND", "Media asset not found"))?;
                resolved_media.push((
                    Some(asset.image_path),
                    Some(asset.thumb_path),
                    Some(asset.id),
                ));
            } else {
                resolved_media.push((None, None, None));
            }
        }
        Ok(())
    }
    .await;

    if let Err(e) = media_res {
        for f in &newly_uploaded {
            remove_file(state, Some(f)).await;
        }
        return Err(e);
    }

    // Phase 3: Atomic DB transaction
    let now = now_sec();
    let db_res: AppResult<(Vec<FridgeItem>, FridgeSummary, String)> = (|| {
        let mut conn = state.db.get()?;
        let tx = conn.transaction()?;

        let mut created_items: Vec<FridgeItem> = Vec::with_capacity(prepared.len());
        for (item, (image_path, thumb_path, media_asset_id)) in
            prepared.into_iter().zip(resolved_media.into_iter())
        {
            let consumed_at = if item.status == "in_stock" {
                None
            } else {
                Some(now)
            };
            tx.execute(
                "INSERT INTO fridge_items
                 (id, family_id, name, category, zone, quantity, status,
                  image_path, thumb_path, media_asset_id, sticker_key, source, source_prep_date,
                  source_batch_id, bought_at, expires_at, note, added_by,
                  consumed_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
                params![
                    item.id,
                    family_id,
                    item.name,
                    item.category,
                    item.zone,
                    item.quantity,
                    item.status,
                    image_path,
                    thumb_path,
                    media_asset_id,
                    item.sticker_key,
                    item.source,
                    item.source_prep_date,
                    item.source_batch_id,
                    item.bought_at,
                    item.expires_at,
                    item.note,
                    principal.user.id,
                    consumed_at,
                    now,
                    now
                ],
            )?;

            let (days_remaining, expiry_state) =
                compute_expiry(&today, item.expires_at.as_deref());
            let can_delete = principal
                .require_delete_permission(Some(&principal.user.id), now, "fridge item")
                .is_ok();
            created_items.push(FridgeItem {
                id: item.id,
                family_id: family_id.clone(),
                name: item.name,
                category: item.category,
                zone: item.zone,
                quantity: item.quantity,
                status: item.status,
                image_path,
                thumb_path,
                media_asset_id,
                sticker_key: item.sticker_key,
                source: item.source,
                source_prep_date: item.source_prep_date,
                source_batch_id: item.source_batch_id,
                bought_at: item.bought_at,
                expires_at: item.expires_at,
                note: item.note,
                added_by: principal.user.id.clone(),
                added_by_name: Some(principal.user.name.clone()),
                consumed_at,
                created_at: now,
                updated_at: now,
                days_remaining,
                expiry_state: expiry_state.to_string(),
                can_delete,
            });
        }

        let summary = compute_fridge_summary(&tx, &family_id, &today, &tz)?;
        let first_item = created_items[0].clone();
        let names_preview: Vec<&str> = created_items
            .iter()
            .take(4)
            .map(|i| i.name.as_str())
            .collect();
        record_audit_log(
            &tx,
            principal,
            audit_action,
            "fridge",
            Some(&first_item.id),
            &format!(
                "冰箱入库 {} 项: {}",
                created_items.len(),
                names_preview.join("、")
            ),
        );

        let body_str = if include_first_item {
            serde_json::to_string(&serde_json::json!({
                "items": created_items,
                "item": first_item,
                "summary": summary
            }))?
        } else {
            serde_json::to_string(&serde_json::json!({
                "items": created_items,
                "summary": summary
            }))?
        };

        if let Some(key) = idem_key {
            save_idempotency(&tx, key, principal, "POST", idem_path, 201, &body_str)?;
        }

        tx.commit()?;
        Ok((created_items, summary, body_str))
    })();

    if let Err(e) = db_res {
        for f in &newly_uploaded {
            remove_file(state, Some(f)).await;
        }
        return Err(e);
    }

    db_res
}

pub async fn update_fridge_item_core(
    state: &AppState,
    principal: &AuthPrincipal,
    id: &str,
    input: UpdateFridgeItemInput,
    audit_action: &str,
) -> AppResult<(FridgeItem, FridgeSummary)> {
    principal.require_any_scope(FRIDGE_WRITE_SCOPES)?;

    let (family_id, today, tz, existing) = {
        let conn = state.db.get()?;
        let fid = get_current_family_id(&conn)?;
        let (t, tz) = today_natural_date(&conn, &state.config.default_tz)?;
        let item = load_fridge_item_by_id(&conn, &fid, id, &t, principal)?
            .ok_or_else(|| AppError::not_found("FRIDGE_ITEM_NOT_FOUND", "Fridge item not found"))?;
        (fid, t, tz, item)
    };

    let next_name = match input.name.as_deref() {
        Some(n) => validate_name(n)?,
        None => existing.name.clone(),
    };
    let next_category = match input.category.as_deref() {
        Some(c) => validate_category(Some(c))?,
        None => existing.category.clone(),
    };
    let next_zone = match input.zone.as_deref() {
        Some(z) => validate_zone(Some(z))?,
        None => existing.zone.clone(),
    };
    let next_quantity = match input.quantity.as_deref() {
        Some(q) => validate_quantity(Some(q))?,
        None => existing.quantity.clone(),
    };
    let next_bought_at = match input.bought_at.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if !is_valid_date(trimmed) {
                return Err(AppError::bad_request(
                    "INVALID_DATE",
                    "boughtAt must be YYYY-MM-DD",
                ));
            }
            trimmed.to_string()
        }
        None => existing.bought_at.clone(),
    };

    let mut next_expires_at = existing.expires_at.clone();
    if input.clear_expires_at == Some(true) {
        next_expires_at = None;
    } else if let Some(ref exp_raw) = input.expires_at {
        let trimmed = exp_raw.trim();
        if trimmed.is_empty() {
            next_expires_at = None;
        } else if !is_valid_date(trimmed) {
            return Err(AppError::bad_request(
                "INVALID_DATE",
                "expiresAt must be YYYY-MM-DD",
            ));
        } else {
            next_expires_at = Some(trimmed.to_string());
        }
    }
    if let Some(delta) = input.extend_days {
        if !(-3650..=3650).contains(&delta) {
            return Err(AppError::bad_request(
                "INVALID_EXTEND_DAYS",
                "extendDays must be within -3650..=3650",
            ));
        }
        let base_date = match next_expires_at.as_deref() {
            Some(orig) if orig > today.as_str() => orig,
            _ => today.as_str(),
        };
        next_expires_at = add_days(base_date, delta);
    }

    let next_note = match input.note.as_deref() {
        Some(n) => validate_note(Some(n))?,
        None => existing.note.clone(),
    };
    let next_sticker_key = match &input.sticker_key {
        Some(opt_val) => validate_sticker_key(opt_val.as_deref())?,
        None => existing.sticker_key.clone(),
    };

    let next_status = match input.status.as_deref() {
        Some(s) => validate_status(Some(s))?,
        None => existing.status.clone(),
    };
    let now = now_sec();
    let next_consumed_at = if next_status == "in_stock" {
        None
    } else if existing.status != next_status || existing.consumed_at.is_none() {
        Some(now)
    } else {
        existing.consumed_at
    };

    let raw_image_bytes = if let Some(b) = input.image_bytes {
        Some(b)
    } else if let Some(b64) = input
        .image_base64
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(decode_meal_photo_base64(b64)?)
    } else {
        None
    };

    let mut newly_uploaded: Vec<String> = Vec::new();
    let mut image_changed = false;
    let (next_image_path, next_thumb_path, next_media_asset_id) =
        if let Some(ref bytes) = raw_image_bytes {
            image_changed = true;
            match store_fridge_image_pair(state, bytes, &mut newly_uploaded).await {
                Ok((img_p, thumb_p)) => (Some(img_p), Some(thumb_p), None),
                Err(e) => {
                    for f in &newly_uploaded {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            }
        } else if let Some(maid) = input
            .media_asset_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            image_changed = true;
            let conn = state.db.get()?;
            let asset = load_media_asset(
                &conn,
                maid,
                &principal.user.id,
                principal.user.is_admin,
            )?
            .ok_or_else(|| AppError::not_found("MEDIA_NOT_FOUND", "Media asset not found"))?;
            (
                Some(asset.image_path),
                Some(asset.thumb_path),
                Some(asset.id),
            )
        } else if input.remove_image == Some(true) {
            image_changed = true;
            (None, None, None)
        } else {
            (
                existing.image_path.clone(),
                existing.thumb_path.clone(),
                existing.media_asset_id.clone(),
            )
        };

    let db_res: AppResult<(FridgeItem, FridgeSummary, Vec<String>)> = (|| {
        let conn = state.db.get()?;
        let affected = conn.execute(
            "UPDATE fridge_items
             SET name = ?1, category = ?2, zone = ?3, quantity = ?4, status = ?5,
                 image_path = ?6, thumb_path = ?7, media_asset_id = ?8, sticker_key = ?9,
                 bought_at = ?10, expires_at = ?11, note = ?12,
                 consumed_at = ?13, updated_at = ?14
             WHERE id = ?15 AND family_id = ?16",
            params![
                next_name,
                next_category,
                next_zone,
                next_quantity,
                next_status,
                next_image_path,
                next_thumb_path,
                next_media_asset_id,
                next_sticker_key,
                next_bought_at,
                next_expires_at,
                next_note,
                next_consumed_at,
                now,
                id,
                family_id
            ],
        )?;
        if affected == 0 {
            return Err(AppError::not_found(
                "FRIDGE_ITEM_NOT_FOUND",
                "Fridge item not found",
            ));
        }
        record_audit_log(
            &conn,
            principal,
            audit_action,
            "fridge",
            Some(id),
            &format!("更新冰箱食材 {next_name} ({next_status})"),
        );

        let mut files_to_cleanup = Vec::new();
        if image_changed && existing.media_asset_id.is_none() {
            if let Some(ref old_img) = existing.image_path {
                if next_image_path.as_deref() != Some(old_img.as_str())
                    && !is_upload_path_referenced(&conn, old_img)?
                {
                    files_to_cleanup.push(old_img.clone());
                }
            }
            if let Some(ref old_thumb) = existing.thumb_path {
                if next_thumb_path.as_deref() != Some(old_thumb.as_str())
                    && !is_upload_path_referenced(&conn, old_thumb)?
                {
                    files_to_cleanup.push(old_thumb.clone());
                }
            }
        }

        let updated = load_fridge_item_by_id(&conn, &family_id, id, &today, principal)?
            .ok_or_else(|| AppError::not_found("FRIDGE_ITEM_NOT_FOUND", "Fridge item not found"))?;
        let summary = compute_fridge_summary(&conn, &family_id, &today, &tz)?;
        Ok((updated, summary, files_to_cleanup))
    })();

    let (updated, summary, files_to_cleanup) = match db_res {
        Ok(v) => v,
        Err(e) => {
            for f in &newly_uploaded {
                remove_file(state, Some(f)).await;
            }
            return Err(e);
        }
    };

    for f in &files_to_cleanup {
        remove_file(state, Some(f)).await;
    }

    Ok((updated, summary))
}

// ── HTTP Route Handlers ──

pub async fn list_fridge_items(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ListFridgeQuery>,
) -> AppResult<Json<FridgeListResponse>> {
    let conn = state.db.get()?;
    let resp = list_fridge_items_core(&conn, &state.config.default_tz, &principal, &q)?;
    Ok(Json(resp))
}

async fn parse_create_fridge_request(
    state: &Arc<AppState>,
    req: Request,
) -> AppResult<Vec<CreateFridgeItemInput>> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ct.starts_with("multipart/form-data") {
        let mut multipart = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        let mut item = CreateFridgeItemInput::default();
        while let Some(field) = multipart.next_field().await? {
            let name = field.name().unwrap_or("").to_string();
            match name.as_str() {
                "name" => item.name = field.text().await?,
                "category" => item.category = Some(field.text().await?),
                "zone" => item.zone = Some(field.text().await?),
                "quantity" => item.quantity = Some(field.text().await?),
                "status" => item.status = Some(field.text().await?),
                "boughtAt" | "bought_at" => item.bought_at = Some(field.text().await?),
                "expiresAt" | "expires_at" => item.expires_at = Some(field.text().await?),
                "autoEstimateExpiry" | "auto_estimate_expiry" => {
                    let s = field.text().await?;
                    item.auto_estimate_expiry = parse_bool_str(&s);
                }
                "note" => item.note = Some(field.text().await?),
                "source" => item.source = Some(field.text().await?),
                "sourcePrepDate" | "source_prep_date" => {
                    item.source_prep_date = Some(field.text().await?)
                }
                "sourceBatchId" | "source_batch_id" => {
                    item.source_batch_id = Some(field.text().await?)
                }
                "mediaAssetId" | "media_asset_id" => {
                    item.media_asset_id = Some(field.text().await?)
                }
                "stickerKey" | "sticker_key" => item.sticker_key = Some(field.text().await?),
                "imageBase64" | "image_base64" => item.image_base64 = Some(field.text().await?),
                "file" | "image" | "photo" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        item.image_bytes = Some(b.to_vec());
                    }
                }
                _ => {}
            }
        }
        return Ok(vec![item]);
    }

    let bytes = Bytes::from_request(req, state)
        .await
        .map_err(|_| AppError::bad_request("INVALID_BODY", "Failed to read request body"))?;
    let val: JsonValue = serde_json::from_slice(&bytes)?;
    let Some(obj) = val.as_object() else {
        return Err(AppError::bad_request(
            "INVALID_JSON",
            "Request body must be a JSON object",
        ));
    };

    if let Some(items_val) = obj.get("items") {
        let items: Vec<CreateFridgeItemInput> = serde_json::from_value(items_val.clone())?;
        return Ok(items);
    }
    if let Some(item_val) = obj.get("item") {
        let item: CreateFridgeItemInput = serde_json::from_value(item_val.clone())?;
        return Ok(vec![item]);
    }
    let single: CreateFridgeItemInput = serde_json::from_value(val)?;
    Ok(vec![single])
}

pub async fn create_fridge_items(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    req: Request,
) -> AppResult<Response> {
    principal.require_any_scope(FRIDGE_WRITE_SCOPES)?;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &principal.user.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let items_in = parse_create_fridge_request(&state, req).await?;
    let (_items, _summary, body_str) = create_fridge_items_core(
        &state,
        &principal,
        items_in,
        idem_key.as_deref(),
        "/api/v1/fridge/items",
        "fridge.create",
        true,
    )
    .await?;

    Ok(idempotent_json_response(201, body_str, false))
}

async fn parse_update_fridge_request(
    state: &Arc<AppState>,
    req: Request,
) -> AppResult<UpdateFridgeItemInput> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ct.starts_with("multipart/form-data") {
        let mut multipart = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        let mut out = UpdateFridgeItemInput::default();
        while let Some(field) = multipart.next_field().await? {
            let name = field.name().unwrap_or("").to_string();
            match name.as_str() {
                "name" => out.name = Some(field.text().await?),
                "category" => out.category = Some(field.text().await?),
                "zone" => out.zone = Some(field.text().await?),
                "quantity" => out.quantity = Some(field.text().await?),
                "boughtAt" | "bought_at" => out.bought_at = Some(field.text().await?),
                "expiresAt" | "expires_at" => out.expires_at = Some(field.text().await?),
                "clearExpiresAt" | "clear_expires_at" => {
                    let s = field.text().await?;
                    out.clear_expires_at = parse_bool_str(&s);
                }
                "extendDays" | "extend_days" => {
                    let s = field.text().await?;
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        let v = trimmed.parse::<i64>().map_err(|_| {
                            AppError::bad_request(
                                "INVALID_EXTEND_DAYS",
                                "extendDays must be an integer",
                            )
                        })?;
                        out.extend_days = Some(v);
                    }
                }
                "note" => out.note = Some(field.text().await?),
                "status" => out.status = Some(field.text().await?),
                "mediaAssetId" | "media_asset_id" => {
                    out.media_asset_id = Some(field.text().await?)
                }
                "stickerKey" | "sticker_key" => {
                    out.sticker_key = Some(Some(field.text().await?));
                }
                "imageBase64" | "image_base64" => out.image_base64 = Some(field.text().await?),
                "removeImage" | "remove_image" => {
                    let s = field.text().await?;
                    out.remove_image = parse_bool_str(&s);
                }
                "file" | "image" | "photo" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.image_bytes = Some(b.to_vec());
                    }
                }
                _ => {}
            }
        }
        return Ok(out);
    }

    let bytes = Bytes::from_request(req, state)
        .await
        .map_err(|_| AppError::bad_request("INVALID_BODY", "Failed to read request body"))?;
    let parsed: UpdateFridgeItemInput = serde_json::from_slice(&bytes)?;
    Ok(parsed)
}

pub async fn update_fridge_item(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_any_scope(FRIDGE_WRITE_SCOPES)?;
    let input = parse_update_fridge_request(&state, req).await?;
    let (item, summary) =
        update_fridge_item_core(&state, &principal, &id, input, "fridge.update").await?;
    Ok(Json(serde_json::json!({
        "item": item,
        "summary": summary
    })))
}

pub async fn delete_fridge_item(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let (files_to_remove, summary) = {
        let conn = state.db.get()?;
        let family_id = get_current_family_id(&conn)?;
        let (today, tz) = today_natural_date(&conn, &state.config.default_tz)?;

        let row: Option<(String, Option<String>, Option<String>, Option<String>, String, i64)> =
            conn.query_row(
                "SELECT added_by, image_path, thumb_path, media_asset_id, name, created_at
                 FROM fridge_items
                 WHERE id = ?1 AND family_id = ?2",
                params![id, family_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()?;

        let Some((added_by, image_path, thumb_path, media_asset_id, name, created_at)) = row else {
            return Err(AppError::not_found(
                "FRIDGE_ITEM_NOT_FOUND",
                "Fridge item not found",
            ));
        };

        principal.require_delete_permission(Some(&added_by), created_at, "fridge item")?;

        conn.execute(
            "DELETE FROM fridge_items WHERE id = ?1 AND family_id = ?2",
            params![id, family_id],
        )?;
        record_audit_log(
            &conn,
            &principal,
            "fridge.delete",
            "fridge",
            Some(&id),
            &format!("删除冰箱食材 {name}"),
        );

        let mut cleanup = Vec::new();
        if media_asset_id.is_none() {
            if let Some(img) = image_path {
                if !is_upload_path_referenced(&conn, &img)? {
                    cleanup.push(img);
                }
            }
            if let Some(thumb) = thumb_path {
                if !is_upload_path_referenced(&conn, &thumb)? {
                    cleanup.push(thumb);
                }
            }
        }

        let summary = compute_fridge_summary(&conn, &family_id, &today, &tz)?;
        (cleanup, summary)
    };

    for path in &files_to_remove {
        remove_file(&state, Some(path)).await;
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "summary": summary
    })))
}
