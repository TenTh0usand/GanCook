use crate::auth::{
    extract_bearer, generate_api_token, infer_token_preset, list_members, parse_token_scopes,
    resolve_preset_and_scopes, resolve_request_principal, OptionalScopedAuth, ScopedAuth,
    SessionAdmin, UserSummary,
};
use crate::backup::{create_backup, import_backup, parse_backup};
use crate::config::APP_VERSION;
use crate::db::{get_family_settings, set_setting, FamilySettings};
use crate::error::{AppError, AppResult};
use crate::media::process_standard_image;
use crate::routes::meals::sync_meal_cooks;
use crate::routes::menu::{load_categories, CategoryItem};
use crate::scheduler::{tick, TickResult};
use crate::state::AppState;
use crate::storage::{
    get_storage_settings, put_file, remove_file, save_storage_settings, saved_secret, serve_file,
    test_s3, S3Config, ServedFile, StorageSettings, StorageTestResult,
};
use crate::time_util::{
    default_deadline_for_meal_type, is_valid_date, is_valid_meal_type, now_sec, parse_hhmm,
    today_local,
};
use axum::body::{Body, Bytes};
use axum::extract::{FromRequest, Multipart, Path, Query, Request, State};
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, LOCATION, RANGE, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

// ── Admin Overview ──

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleItem {
    pub id: String,
    pub name: String,
    pub meal_type: String,
    pub enabled: bool,
    pub dining_time: String,
    pub create_lead_hours: i64,
    pub deadline_lead_minutes: i64,
    pub deadline_time: Option<String>,
    pub weekdays: Vec<u32>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureItem {
    pub id: String,
    pub dish_id: String,
    pub dish_name: String,
    pub title: Option<String>,
    pub poster_path: Option<String>,
    pub dish_image_path: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub sort: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiTokenItem {
    pub id: String,
    pub name: String,
    pub token_prefix: String,
    pub prefix: String,
    pub scope: String,
    pub preset: String,
    pub scopes: Vec<String>,
    pub user_id: String,
    pub user_name: Option<String>,
    pub last_used_at: Option<i64>,
    pub created_at: i64,
    pub expires_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminOverviewResponse {
    pub settings: FamilySettings,
    pub schedules: Vec<ScheduleItem>,
    pub categories: Vec<CategoryItem>,
    pub features: Vec<FeatureItem>,
    pub members: Vec<UserSummary>,
    pub storage: StorageSettings,
    pub api_tokens: Vec<ApiTokenItem>,
    pub version: &'static str,
}

fn load_schedules(conn: &Connection) -> AppResult<Vec<ScheduleItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, meal_type, enabled, dining_time, create_lead_hours, deadline_lead_minutes, deadline_time, weekdays, created_at
         FROM meal_schedules ORDER BY created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let wd_raw: String = r.get(8)?;
            let weekdays: Vec<u32> =
                serde_json::from_str(&wd_raw).unwrap_or_else(|_| vec![0, 1, 2, 3, 4, 5, 6]);
            Ok(ScheduleItem {
                id: r.get(0)?,
                name: r.get(1)?,
                meal_type: r.get(2)?,
                enabled: r.get::<_, i64>(3)? != 0,
                dining_time: r.get(4)?,
                create_lead_hours: r.get(5)?,
                deadline_lead_minutes: r.get(6)?,
                deadline_time: r.get(7)?,
                weekdays,
                created_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn load_features(conn: &Connection) -> AppResult<Vec<FeatureItem>> {
    let mut stmt = conn.prepare(
        "SELECT f.id, f.dish_id, d.name, f.title, f.poster_path, d.image_path, f.start_date, f.end_date, f.sort, f.created_at
         FROM menu_features f
         INNER JOIN dishes d ON d.id = f.dish_id
         ORDER BY f.sort ASC, f.created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(FeatureItem {
                id: r.get(0)?,
                dish_id: r.get(1)?,
                dish_name: r.get(2)?,
                title: r.get(3)?,
                poster_path: r.get(4)?,
                dish_image_path: r.get(5)?,
                start_date: r.get(6)?,
                end_date: r.get(7)?,
                sort: r.get(8)?,
                created_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn load_api_tokens(conn: &Connection) -> AppResult<Vec<ApiTokenItem>> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.name, t.token_prefix, t.scope, t.scopes, t.preset, t.user_id, u.name, t.last_used_at, t.created_at, t.expires_at
         FROM api_tokens t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.revoked_at IS NULL
         ORDER BY t.created_at DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let pref: String = r.get(2)?;
            let legacy_scope: String = r.get(3)?;
            let scopes_json: Option<String> = r.get(4)?;
            let preset_col: Option<String> = r.get(5)?;
            let scopes = parse_token_scopes(scopes_json.as_deref(), &legacy_scope);
            let preset =
                infer_token_preset(preset_col.as_deref(), scopes_json.as_deref(), &legacy_scope);
            Ok(ApiTokenItem {
                id: r.get(0)?,
                name: r.get(1)?,
                token_prefix: pref.clone(),
                prefix: pref,
                scope: legacy_scope,
                preset,
                scopes,
                user_id: r.get(6)?,
                user_name: r.get(7)?,
                last_used_at: r.get(8)?,
                created_at: r.get(9)?,
                expires_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub async fn overview(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
) -> AppResult<Json<AdminOverviewResponse>> {
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let schedules = load_schedules(&conn)?;
    let categories = load_categories(&conn)?;
    let features = load_features(&conn)?;
    let members = list_members(&conn)?;
    let storage = get_storage_settings(&conn, &state.config.auth_secret)?;
    let api_tokens = load_api_tokens(&conn)?;

    Ok(Json(AdminOverviewResponse {
        settings,
        schedules,
        categories,
        features,
        members,
        storage,
        api_tokens,
        version: APP_VERSION,
    }))
}

// ── Settings ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsInput {
    pub family_name: String,
    pub registration_open: bool,
    pub join_code: Option<String>,
    pub timezone: Option<String>,
}

pub async fn update_settings(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Json(input): Json<UpdateSettingsInput>,
) -> AppResult<Json<serde_json::Value>> {
    let family_name: String = input.family_name.trim().chars().take(20).collect();
    if family_name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_FAMILY_NAME",
            "Family name is required (1-20 chars)",
        ));
    }
    let join_code = input.join_code.as_deref().unwrap_or("").trim().to_string();

    let mut conn = state.db.get()?;
    let tx = conn.transaction()?;
    set_setting(&tx, "familyName", &family_name)?;
    set_setting(
        &tx,
        "registrationOpen",
        if input.registration_open { "1" } else { "0" },
    )?;
    set_setting(&tx, "joinCode", &join_code)?;
    if let Some(tz) = input.timezone.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if tz.parse::<chrono_tz::Tz>().is_ok() {
            set_setting(&tx, "timezone", tz)?;
        }
    }
    tx.commit()?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Schedules & Cron Tick ──

fn deserialize_double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleInput {
    pub name: Option<String>,
    pub meal_type: Option<String>,
    pub enabled: Option<bool>,
    pub dining_time: Option<String>,
    pub create_lead_hours: Option<i64>,
    pub deadline_lead_minutes: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub deadline_time: Option<Option<String>>,
    pub weekdays: Option<Vec<u32>>,
}

pub async fn create_schedule(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    body: Option<Json<ScheduleInput>>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    let input = body.map(|Json(v)| v).unwrap_or_default();
    let name: String = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("新饭局")
        .chars()
        .take(20)
        .collect();
    let meal_type = input
        .meal_type
        .as_deref()
        .filter(|s| is_valid_meal_type(s))
        .unwrap_or("dinner")
        .to_string();
    let enabled = input.enabled.unwrap_or(true);
    let dining_time = input
        .dining_time
        .filter(|s| parse_hhmm(s).is_some())
        .unwrap_or_else(|| "18:00".to_string());
    let create_lead_hours = input.create_lead_hours.unwrap_or(10).clamp(0, 72);
    let deadline_lead_minutes = input.deadline_lead_minutes.unwrap_or(120).clamp(0, 1440);
    let deadline_time = match input.deadline_time {
        Some(Some(ref s)) if parse_hhmm(s).is_some() => Some(s.clone()),
        Some(None) => None,
        Some(Some(ref s)) if s.trim().is_empty() => None,
        _ => Some(default_deadline_for_meal_type(&meal_type).to_string()),
    };
    let mut weekdays: Vec<u32> = input
        .weekdays
        .unwrap_or_else(|| vec![0, 1, 2, 3, 4, 5, 6])
        .into_iter()
        .filter(|&d| d <= 6)
        .collect();
    weekdays.sort();
    weekdays.dedup();
    if weekdays.is_empty() {
        weekdays = vec![0, 1, 2, 3, 4, 5, 6];
    }

    let id = Uuid::new_v4().to_string();
    let now = now_sec();
    let wd_json = serde_json::to_string(&weekdays)?;

    let conn = state.db.get()?;
    conn.execute(
        "INSERT INTO meal_schedules (id, name, meal_type, enabled, dining_time, create_lead_hours, deadline_lead_minutes, deadline_time, weekdays, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            id,
            name,
            meal_type,
            i64::from(enabled),
            dining_time,
            create_lead_hours,
            deadline_lead_minutes,
            deadline_time,
            wd_json,
            now
        ],
    )?;

    let schedule = ScheduleItem {
        id: id.clone(),
        name,
        meal_type,
        enabled,
        dining_time,
        create_lead_hours,
        deadline_lead_minutes,
        deadline_time,
        weekdays,
        created_at: now,
    };

    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "id": id, "schedule": schedule })),
    ))
}

pub async fn update_schedule(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
    Json(input): Json<ScheduleInput>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    let cur = load_schedules(&conn)?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| AppError::not_found("SCHEDULE_NOT_FOUND", "Schedule not found"))?;

    let name: String = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(20).collect())
        .unwrap_or(cur.name);
    let meal_type = input
        .meal_type
        .filter(|s| is_valid_meal_type(s))
        .unwrap_or(cur.meal_type);
    let enabled = input.enabled.unwrap_or(cur.enabled);
    let dining_time = input
        .dining_time
        .filter(|s| parse_hhmm(s).is_some())
        .unwrap_or(cur.dining_time);
    let create_lead_hours = input
        .create_lead_hours
        .unwrap_or(cur.create_lead_hours)
        .clamp(0, 72);
    let deadline_lead_minutes = input
        .deadline_lead_minutes
        .unwrap_or(cur.deadline_lead_minutes)
        .clamp(0, 1440);
    let deadline_time = match input.deadline_time {
        Some(None) => None,
        Some(Some(ref s)) if s.trim().is_empty() => None,
        Some(Some(ref s)) if parse_hhmm(s).is_some() => Some(s.clone()),
        _ => cur.deadline_time,
    };
    let mut weekdays = input
        .weekdays
        .map(|w| w.into_iter().filter(|&d| d <= 6).collect::<Vec<_>>())
        .unwrap_or(cur.weekdays);
    weekdays.sort();
    weekdays.dedup();
    let wd_json = serde_json::to_string(&weekdays)?;

    conn.execute(
        "UPDATE meal_schedules
         SET name = ?1, meal_type = ?2, enabled = ?3, dining_time = ?4, create_lead_hours = ?5,
             deadline_lead_minutes = ?6, deadline_time = ?7, weekdays = ?8
         WHERE id = ?9",
        params![
            name,
            meal_type,
            i64::from(enabled),
            dining_time,
            create_lead_hours,
            deadline_lead_minutes,
            deadline_time,
            wd_json,
            id
        ],
    )?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_schedule(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    conn.execute("DELETE FROM meal_schedules WHERE id = ?1", params![id])?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn run_schedules_now(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
) -> AppResult<Json<TickResult>> {
    let mut conn = state.db.get()?;
    let res = tick(&mut conn, &state.config.default_tz)?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct CronTickQuery {
    pub secret: Option<String>,
}

pub async fn cron_tick(
    State(state): State<Arc<AppState>>,
    OptionalScopedAuth(principal): OptionalScopedAuth,
    headers: HeaderMap,
    Query(q): Query<CronTickQuery>,
) -> AppResult<Json<TickResult>> {
    let secret_ok = q.secret.as_deref() == Some(state.config.cron_secret.as_str())
        || extract_bearer(&headers).as_deref() == Some(state.config.cron_secret.as_str());
    let admin_ok = principal
        .as_ref()
        .is_some_and(|p| p.is_session() && p.user.is_admin);

    if !secret_ok && !admin_ok {
        return Err(AppError::unauthorized(
            "UNAUTHORIZED",
            "Valid cron secret or admin session required",
        ));
    }

    let mut conn = state.db.get()?;
    let res = tick(&mut conn, &state.config.default_tz)?;
    Ok(Json(res))
}

// ── Members ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchMemberInput {
    pub is_admin: bool,
}

pub async fn patch_member(
    State(state): State<Arc<AppState>>,
    SessionAdmin(admin): SessionAdmin,
    Path(id): Path<String>,
    Json(input): Json<PatchMemberInput>,
) -> AppResult<Json<serde_json::Value>> {
    if id == admin.id && !input.is_admin {
        return Err(AppError::bad_request(
            "CANNOT_DEMOTE_SELF",
            "Cannot remove your own admin privileges",
        ));
    }
    let conn = state.db.get()?;
    let changed = conn.execute(
        "UPDATE users SET is_admin = ?1 WHERE id = ?2",
        params![i64::from(input.is_admin), id],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("USER_NOT_FOUND", "Member not found"));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_member(
    State(state): State<Arc<AppState>>,
    SessionAdmin(admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    if id == admin.id {
        return Err(AppError::bad_request(
            "CANNOT_DELETE_SELF",
            "Cannot delete your own account",
        ));
    }
    let avatar_path = {
        let mut conn = state.db.get()?;
        let avatar: Option<Option<String>> = conn
            .query_row("SELECT avatar_path FROM users WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .optional()?;
        let Some(avatar) = avatar else {
            return Err(AppError::not_found("USER_NOT_FOUND", "Member not found"));
        };

        let affected_slots: Vec<(String, String)> = {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT date, slot FROM meal_roles WHERE user_id = ?1 AND kind = 'cook'",
            )?;
            let rows = stmt
                .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let tx = conn.transaction()?;
        tx.execute("DELETE FROM users WHERE id = ?1", params![id])?;
        for (date, slot) in &affected_slots {
            sync_meal_cooks(&tx, date, slot)?;
        }
        tx.commit()?;
        avatar
    };

    remove_file(&state, avatar_path.as_deref()).await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Venues safe delete (sets meals.venue_id = NULL first!) ──

pub async fn delete_venue(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let mut conn = state.db.get()?;
    let tx = conn.transaction()?;
    tx.execute("UPDATE meals SET venue_id = NULL WHERE venue_id = ?1", params![id])?;
    tx.execute("DELETE FROM venues WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Categories ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCategoryInput {
    pub name: String,
    pub parent_id: Option<String>,
    pub badge: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCategoryInput {
    pub name: String,
    pub badge: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveInput {
    pub dir: String,
}

fn load_siblings(conn: &Connection, parent_id: Option<&str>) -> AppResult<Vec<(String, i64)>> {
    if let Some(pid) = parent_id {
        let mut stmt = conn.prepare(
            "SELECT id, sort FROM dish_categories WHERE parent_id = ?1 ORDER BY sort ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![pid], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, sort FROM dish_categories WHERE parent_id IS NULL ORDER BY sort ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}

pub async fn create_category(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Json(input): Json<CreateCategoryInput>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    let name: String = input.name.trim().chars().take(10).collect();
    if name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Category name is required",
        ));
    }
    let parent_id = input
        .parent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let badge = input
        .badge
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(6).collect::<String>());

    let conn = state.db.get()?;
    if let Some(ref pid) = parent_id {
        let ok: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM dish_categories WHERE id = ?1 AND parent_id IS NULL)",
            params![pid],
            |r| r.get(0),
        )?;
        if !ok {
            return Err(AppError::bad_request(
                "INVALID_PARENT",
                "Parent category must be a top-level category",
            ));
        }
    }

    let sibs: Vec<(String, i64)> = load_siblings(&conn, parent_id.as_deref())?
        .into_iter()
        .filter(|(cid, _)| cid != "other")
        .collect();
    let next_sort = sibs.last().map(|(_, s)| s + 1).unwrap_or(1);
    let id = Uuid::new_v4().to_string();

    conn.execute(
        "INSERT INTO dish_categories (id, name, parent_id, badge, sort, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, name, parent_id, badge, next_sort, now_sec()],
    )?;

    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

pub async fn update_category(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
    Json(input): Json<UpdateCategoryInput>,
) -> AppResult<Json<serde_json::Value>> {
    let name: String = input.name.trim().chars().take(10).collect();
    if name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Category name is required",
        ));
    }
    let badge = input
        .badge
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(6).collect::<String>());

    let conn = state.db.get()?;
    let changed = conn.execute(
        "UPDATE dish_categories SET name = ?1, badge = ?2 WHERE id = ?3",
        params![name, badge, id],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("CATEGORY_NOT_FOUND", "Category not found"));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn move_category(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
    Json(input): Json<MoveInput>,
) -> AppResult<Json<serde_json::Value>> {
    if id == "other" {
        return Ok(Json(serde_json::json!({ "ok": true })));
    }
    let delta: isize = match input.dir.as_str() {
        "up" | "-1" => -1,
        "down" | "1" => 1,
        _ => return Err(AppError::bad_request("INVALID_DIR", "dir must be up or down")),
    };

    let mut conn = state.db.get()?;
    let parent_id: Option<Option<String>> = conn
        .query_row(
            "SELECT parent_id FROM dish_categories WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(parent_id) = parent_id else {
        return Ok(Json(serde_json::json!({ "ok": true })));
    };

    let mut ids: Vec<String> = load_siblings(&conn, parent_id.as_deref())?
        .into_iter()
        .map(|(cid, _)| cid)
        .filter(|cid| cid != "other")
        .collect();
    if let Some(pos) = ids.iter().position(|cid| cid == &id) {
        let target = pos as isize + delta;
        if target >= 0 && (target as usize) < ids.len() {
            ids.swap(pos, target as usize);
            let tx = conn.transaction()?;
            for (idx, cid) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE dish_categories SET sort = ?1 WHERE id = ?2",
                    params![(idx + 1) as i64, cid],
                )?;
            }
            tx.commit()?;
        }
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_category(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    if id == "other" {
        return Err(AppError::bad_request(
            "CANNOT_DELETE_OTHER",
            "The default 'other' category cannot be deleted",
        ));
    }
    let mut conn = state.db.get()?;
    let parent_id: Option<Option<String>> = conn
        .query_row(
            "SELECT parent_id FROM dish_categories WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(parent_id) = parent_id else {
        return Ok(Json(serde_json::json!({ "ok": true })));
    };

    let tx = conn.transaction()?;
    if parent_id.is_some() {
        tx.execute(
            "UPDATE dishes SET subcategory = NULL WHERE subcategory = ?1",
            params![id],
        )?;
    } else {
        tx.execute(
            "UPDATE dishes SET category = NULL, subcategory = NULL WHERE category = ?1",
            params![id],
        )?;
        tx.execute(
            "DELETE FROM dish_categories WHERE parent_id = ?1",
            params![id],
        )?;
    }
    tx.execute("DELETE FROM dish_categories WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Seasonal Features / Posters ──

#[derive(Default)]
struct FeatureFormParsed {
    dish_id: Option<String>,
    title: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
    remove_poster: bool,
    poster_bytes: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeatureJsonInput {
    dish_id: Option<String>,
    title: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
    remove_poster: Option<bool>,
}

async fn parse_feature_request(
    state: &Arc<AppState>,
    req: Request,
) -> AppResult<FeatureFormParsed> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = FeatureFormParsed::default();
    if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "dishId" => out.dish_id = Some(field.text().await?),
                "title" => out.title = Some(field.text().await?),
                "startDate" => out.start_date = Some(field.text().await?),
                "endDate" => out.end_date = Some(field.text().await?),
                "removePoster" => {
                    let s = field.text().await?;
                    out.remove_poster = s == "1" || s.eq_ignore_ascii_case("true");
                }
                "poster" | "file" | "image" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.poster_bytes = Some(b.to_vec());
                    }
                }
                _ => {}
            }
        }
    } else {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("INVALID_BODY", "Failed to read request body"))?;
        let parsed: FeatureJsonInput = serde_json::from_slice(&bytes)?;
        out.dish_id = parsed.dish_id;
        out.title = parsed.title;
        out.start_date = parsed.start_date;
        out.end_date = parsed.end_date;
        out.remove_poster = parsed.remove_poster.unwrap_or(false);
    }
    Ok(out)
}

fn clean_feature_dates(
    start: Option<&str>,
    end: Option<&str>,
) -> (Option<String>, Option<String>) {
    let mut s = start
        .map(str::trim)
        .filter(|d| is_valid_date(d))
        .map(|d| d.to_string());
    let mut e = end
        .map(str::trim)
        .filter(|d| is_valid_date(d))
        .map(|d| d.to_string());
    if let (Some(ref sd), Some(ref ed)) = (&s, &e) {
        if sd > ed {
            std::mem::swap(&mut s, &mut e);
        }
    }
    (s, e)
}

pub async fn create_feature(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    req: Request,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    let form = parse_feature_request(&state, req).await?;
    let dish_id = form
        .dish_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("PICK_DISH", "dishId is required"))?
        .to_string();

    {
        let conn = state.db.get()?;
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1)",
            params![dish_id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        }
    }

    let poster_path = if let Some(raw) = form.poster_bytes {
        let webp = process_standard_image(&raw)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        Some(put_file(&state, "posters", &fname, webp, "image/webp").await?)
    } else {
        None
    };

    let title = form
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(12).collect::<String>());
    let (start_date, end_date) =
        clean_feature_dates(form.start_date.as_deref(), form.end_date.as_deref());

    let id = Uuid::new_v4().to_string();
    {
        let conn = state.db.get()?;
        let max_sort: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort), 0) FROM menu_features",
            [],
            |r| r.get(0),
        )?;
        conn.execute(
            "INSERT INTO menu_features (id, dish_id, title, poster_path, start_date, end_date, sort, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                dish_id,
                title,
                poster_path,
                start_date,
                end_date,
                max_sort + 1,
                now_sec()
            ],
        )?;
    }

    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

pub async fn update_feature(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    let form = parse_feature_request(&state, req).await?;

    let (old_dish_id, old_poster) = {
        let conn = state.db.get()?;
        let row: Option<(String, Option<String>)> = conn
            .query_row(
                "SELECT dish_id, poster_path FROM menu_features WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        row.ok_or_else(|| AppError::not_found("FEATURE_NOT_FOUND", "Feature not found"))?
    };

    let dish_id = form
        .dish_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or(old_dish_id);

    {
        let conn = state.db.get()?;
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1)",
            params![dish_id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        }
    }

    let mut new_poster = old_poster.clone();
    let mut poster_changed = false;
    if let Some(raw) = form.poster_bytes {
        let webp = process_standard_image(&raw)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        new_poster = Some(put_file(&state, "posters", &fname, webp, "image/webp").await?);
        poster_changed = true;
    } else if form.remove_poster {
        new_poster = None;
        poster_changed = true;
    }

    let title = form
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(12).collect::<String>());
    let (start_date, end_date) =
        clean_feature_dates(form.start_date.as_deref(), form.end_date.as_deref());

    {
        let conn = state.db.get()?;
        conn.execute(
            "UPDATE menu_features SET dish_id = ?1, title = ?2, poster_path = ?3, start_date = ?4, end_date = ?5 WHERE id = ?6",
            params![dish_id, title, new_poster, start_date, end_date, id],
        )?;
    }

    if poster_changed && old_poster != new_poster {
        remove_file(&state, old_poster.as_deref()).await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn move_feature(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
    Json(input): Json<MoveInput>,
) -> AppResult<Json<serde_json::Value>> {
    let delta: isize = match input.dir.as_str() {
        "up" | "-1" => -1,
        "down" | "1" => 1,
        _ => return Err(AppError::bad_request("INVALID_DIR", "dir must be up or down")),
    };

    let mut conn = state.db.get()?;
    let mut ids: Vec<String> = {
        let mut stmt = conn.prepare("SELECT id FROM menu_features ORDER BY sort ASC, created_at ASC")?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    if let Some(pos) = ids.iter().position(|fid| fid == &id) {
        let target = pos as isize + delta;
        if target >= 0 && (target as usize) < ids.len() {
            ids.swap(pos, target as usize);
            let tx = conn.transaction()?;
            for (idx, fid) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE menu_features SET sort = ?1 WHERE id = ?2",
                    params![(idx + 1) as i64, fid],
                )?;
            }
            tx.commit()?;
        }
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_feature(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let old_poster = {
        let conn = state.db.get()?;
        let p: Option<Option<String>> = conn
            .query_row(
                "SELECT poster_path FROM menu_features WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        conn.execute("DELETE FROM menu_features WHERE id = ?1", params![id])?;
        p.flatten()
    };
    remove_file(&state, old_poster.as_deref()).await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Storage Config & 300KB 4-Step Self-Test ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageTestInput {
    pub s3: S3Config,
    pub secret: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveStorageInput {
    pub driver: String,
    pub s3: S3Config,
    pub secret: Option<String>,
}

pub async fn test_storage(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Json(input): Json<StorageTestInput>,
) -> AppResult<Json<StorageTestResult>> {
    let incoming_secret = input
        .secret
        .as_deref()
        .or(input.s3.secret_access_key.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let secret = match incoming_secret {
        Some(s) => s,
        None => {
            let conn = state.db.get()?;
            saved_secret(&conn, &state.config.auth_secret)?
        }
    };
    let res = test_s3(&state.http, input.s3, secret).await;
    Ok(Json(res))
}

pub async fn save_storage(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Json(input): Json<SaveStorageInput>,
) -> AppResult<Json<serde_json::Value>> {
    let driver = if input.driver == "s3" { "s3" } else { "local" };
    let provided_secret = input
        .secret
        .as_deref()
        .or(input.s3.secret_access_key.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    if driver == "s3" {
        let effective_secret = match provided_secret.clone() {
            Some(s) => s,
            None => {
                let conn = state.db.get()?;
                saved_secret(&conn, &state.config.auth_secret)?
            }
        };
        let check = test_s3(&state.http, input.s3.clone(), effective_secret).await;
        if !check.ok {
            return Err(AppError::bad_request(
                "STORAGE_TEST_FAILED",
                format!(
                    "Storage test failed at step '{}': {}",
                    check.step.unwrap_or("unknown"),
                    check.message.unwrap_or_default()
                ),
            ));
        }
    }

    let conn = state.db.get()?;
    save_storage_settings(
        &conn,
        &state.config.auth_secret,
        driver,
        input.s3,
        provided_secret.as_deref(),
    )?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── API Tokens (Agent-First!) ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTokenInput {
    pub name: String,
    pub scope: Option<String>,
    pub preset: Option<String>,
    pub scopes: Option<Vec<String>>,
    pub expires_in_days: Option<i64>,
}

pub async fn create_token(
    State(state): State<Arc<AppState>>,
    SessionAdmin(admin): SessionAdmin,
    Json(input): Json<CreateTokenInput>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    let name: String = input.name.trim().chars().take(40).collect();
    if name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Token name is required",
        ));
    }
    let (preset, scopes, legacy_scope) = resolve_preset_and_scopes(
        input.preset.as_deref(),
        input.scopes.as_deref(),
        input.scope.as_deref(),
    )?;

    let now = now_sec();
    let expires_at = match input.expires_in_days {
        Some(days) if days <= 0 => {
            return Err(AppError::bad_request(
                "INVALID_EXPIRY",
                "expiresInDays must be positive",
            ));
        }
        Some(days) => Some(now + days.min(3650) * 86400),
        None => None,
    };

    let (raw_token, token_hash, token_prefix) = generate_api_token();
    let id = Uuid::new_v4().to_string();
    let scopes_json = serde_json::to_string(&scopes)?;

    {
        let conn = state.db.get()?;
        conn.execute(
            "INSERT INTO api_tokens (id, name, token_hash, token_prefix, user_id, scope, scopes, preset, expires_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                id,
                name,
                token_hash,
                token_prefix,
                admin.id,
                legacy_scope,
                scopes_json,
                preset,
                expires_at,
                now
            ],
        )?;
    }

    let item = ApiTokenItem {
        id,
        name,
        token_prefix: token_prefix.clone(),
        prefix: token_prefix,
        scope: legacy_scope,
        preset,
        scopes,
        user_id: admin.id,
        user_name: Some(admin.name),
        last_used_at: None,
        created_at: now,
        expires_at,
    };

    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "token": raw_token, "item": item })),
    ))
}

pub async fn delete_token(
    State(state): State<Arc<AppState>>,
    SessionAdmin(_admin): SessionAdmin,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    conn.execute(
        "UPDATE api_tokens SET revoked_at = ?1 WHERE id = ?2",
        params![now_sec(), id],
    )?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Backup Export & Import ──

#[derive(Deserialize)]
pub struct ExportQuery {
    pub kind: Option<String>,
}

pub async fn export_backup(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ExportQuery>,
) -> AppResult<Response> {
    let kind = if q.kind.as_deref() == Some("dishes") {
        "dishes"
    } else {
        "full"
    };
    if kind == "full" {
        if principal.is_token() {
            return Err(AppError::forbidden(
                "SESSION_REQUIRED",
                "This action requires an interactive browser session and cannot be called with an API token",
            ));
        }
        if !principal.user.is_admin {
            return Err(AppError::forbidden("FORBIDDEN", "Admin permission required"));
        }
    } else {
        if !principal.user.is_admin {
            return Err(AppError::forbidden("FORBIDDEN", "Admin permission required"));
        }
        principal.require_scope("read:menu")?;
    }
    let backup = create_backup(&state, kind)?;
    let today = {
        let conn = state.db.get()?;
        let s = get_family_settings(&conn, &state.config.default_tz)?;
        today_local(&s.timezone)
    };
    let body = serde_json::to_vec(&backup)?;
    let filename = format!("gancook-backup-{kind}-{today}.json");

    let mut resp = Response::new(Body::from(body));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(CONTENT_DISPOSITION, cd);
    }
    resp.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(resp)
}

pub async fn import_backup_handler(
    State(state): State<Arc<AppState>>,
    SessionAdmin(admin): SessionAdmin,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let raw_bytes: Vec<u8> = if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, &state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart upload"))?;
        let mut file_data: Option<Vec<u8>> = None;
        while let Some(field) = mp.next_field().await? {
            if matches!(field.name(), Some("file") | Some("backup")) {
                let b = field.bytes().await?;
                if !b.is_empty() {
                    file_data = Some(b.to_vec());
                    break;
                }
            }
        }
        file_data.ok_or_else(|| AppError::bad_request("NO_FILE", "No backup file provided"))?
    } else {
        let b = Bytes::from_request(req, &state)
            .await
            .map_err(|_| AppError::bad_request("INVALID_BODY", "Unable to read backup payload"))?;
        b.to_vec()
    };

    let parsed = {
        let conn = state.db.get()?;
        parse_backup(&conn, &raw_bytes)?
    };
    let summary = import_backup(&state, parsed, &admin.id)?;
    Ok(Json(serde_json::json!({ "ok": true, "summary": summary })))
}

// ── Media Serving (`/api/uploads/{*path}`) ──

pub async fn serve_upload(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(raw_path): Path<String>,
) -> AppResult<Response> {
    let rel = raw_path.trim_start_matches('/');
    if rel.is_empty() || rel.contains("..") || rel.contains('\\') || rel.contains('\0') {
        return Err(AppError::bad_request("INVALID_PATH", "Invalid upload path"));
    }

    // Security fix over v0.8.2: allow avatars publicly (for /login member grid),
    // require valid auth session/token with read scope for private family media!
    let is_public_avatar = rel.starts_with("avatars/") || rel.starts_with("s3/avatars/");
    if !is_public_avatar {
        let Some(principal) = resolve_request_principal(&state, &headers)? else {
            return Err(AppError::unauthorized(
                "UNAUTHORIZED",
                "Login required to view family media",
            ));
        };
        principal.require_any_read()?;
    }

    let fallback_mime = if rel.ends_with(".webp") {
        "image/webp".to_string()
    } else if rel.ends_with(".svg") {
        "image/svg+xml".to_string()
    } else if rel.ends_with(".mp4") {
        "video/mp4".to_string()
    } else if rel.ends_with(".mov") {
        "video/quicktime".to_string()
    } else {
        mime_guess::from_path(rel)
            .first_or_octet_stream()
            .to_string()
    };

    let range_hdr = headers.get(RANGE).and_then(|v| v.to_str().ok());

    match serve_file(&state, rel, &fallback_mime, range_hdr).await? {
        Some(ServedFile::Redirect { url }) => {
            let mut resp = StatusCode::FOUND.into_response();
            if let Ok(loc) = HeaderValue::from_str(&url) {
                resp.headers_mut().insert(LOCATION, loc);
            }
            resp.headers_mut().insert(
                CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=86400"),
            );
            Ok(resp)
        }
        Some(ServedFile::RangeNotSatisfiable { total_len }) => {
            let mut resp = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            if let Ok(cr) = HeaderValue::from_str(&format!("bytes */{total_len}")) {
                resp.headers_mut().insert(CONTENT_RANGE, cr);
            }
            resp.headers_mut()
                .insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            Ok(resp)
        }
        Some(ServedFile::File {
            body,
            content_type,
            total_len,
            range,
        }) => {
            let body_len = body.len();
            let mut resp = Response::new(Body::from(body));
            if let Some((start, end)) = range {
                *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
                if let Ok(cr) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total_len}")) {
                    resp.headers_mut().insert(CONTENT_RANGE, cr);
                }
            } else {
                *resp.status_mut() = StatusCode::OK;
            }
            if let Ok(cl) = HeaderValue::from_str(&body_len.to_string()) {
                resp.headers_mut().insert(CONTENT_LENGTH, cl);
            }
            resp.headers_mut()
                .insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(ct) = HeaderValue::from_str(&content_type) {
                resp.headers_mut().insert(CONTENT_TYPE, ct);
            }
            if content_type.eq_ignore_ascii_case("image/svg+xml") || rel.ends_with(".svg") {
                resp.headers_mut().insert(
                    CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
                );
                resp.headers_mut().insert(
                    X_CONTENT_TYPE_OPTIONS,
                    HeaderValue::from_static("nosniff"),
                );
            }
            let cc = if is_public_avatar {
                "public, max-age=31536000, immutable"
            } else {
                "private, max-age=31536000, immutable"
            };
            resp.headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static(cc));
            Ok(resp)
        }
        None => Err(AppError::not_found("FILE_NOT_FOUND", "Media file not found")),
    }
}
