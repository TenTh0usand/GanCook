use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, AuthPrincipal, ScopedAuth, UserSummary,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::storage::remove_file;
use crate::time_util::{
    add_days, is_valid_date, is_valid_meal_type, local_datetime_to_sec, meal_type_search_labels,
    now_sec, today_local, OUT_CATEGORIES, SCORE_DIMS,
};
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MealListItem {
    pub id: String,
    pub title: Option<String>,
    pub meal_type: String,
    pub date: String,
    pub dining_time: i64,
    pub order_deadline: i64,
    pub status: String,
    pub kind: String,
    pub is_auto: bool,
    pub cooks: Vec<UserSummary>,
    pub order_count: usize,
    pub dish_names: Vec<String>,
    pub avg_score_x10: Option<i64>,
    pub review_count: usize,
    pub photo_count: usize,
    pub cover_thumb_path: Option<String>,
    pub out_category: Option<String>,
    pub venue_name: Option<String>,
    pub total_cents: Option<i64>,
    pub headcount: Option<i64>,
    pub paid_cents: Option<i64>,
    pub companions: Vec<UserSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MealDetailMeal {
    #[serde(flatten)]
    pub base: MealListItem,
    pub created_by: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MealOrderGroup {
    pub dish_id: String,
    pub dish_name: String,
    pub dish_image_path: Option<String>,
    pub dish_category: Option<String>,
    pub users: Vec<UserSummary>,
    pub ordered_by_me: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MealRolesDetail {
    pub prep: Vec<UserSummary>,
    pub cook: Vec<UserSummary>,
    pub clean: Vec<UserSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyRolesFlags {
    pub prep: bool,
    pub cook: bool,
    pub clean: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoItem {
    pub id: String,
    pub user_id: Option<String>,
    pub user_name: Option<String>,
    pub user_avatar_path: Option<String>,
    pub source: String,
    pub path: String,
    pub thumb_path: String,
    pub kind: String,
    pub media_asset_id: Option<String>,
    pub live_video_path: Option<String>,
    pub live_video_mime: Option<String>,
    pub live_duration_ms: Option<i64>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub created_at: i64,
    pub votes: usize,
    pub voters: Vec<UserSummary>,
    pub voted_by_me: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewItem {
    pub id: String,
    pub user_id: String,
    pub user_name: String,
    pub user_avatar_path: Option<String>,
    pub rating: i64,
    pub score_x10: i64,
    pub mode: String,
    pub dims: Option<HashMap<String, i64>>,
    pub comment: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MealDetailResponse {
    pub meal: MealDetailMeal,
    pub can_manage: bool,
    pub can_delete: bool,
    pub can_order: bool,
    pub orders: Vec<MealOrderGroup>,
    pub my_order_dish_ids: Vec<String>,
    pub roles: MealRolesDetail,
    pub my_roles: MyRolesFlags,
    pub photos: Vec<PhotoItem>,
    pub cover_photo_id: Option<String>,
    pub my_vote_photo_id: Option<String>,
    pub reviews: Vec<ReviewItem>,
    pub my_review: Option<ReviewItem>,
    pub avg_dims: Option<HashMap<String, i64>>,
    pub venues: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListMealsQuery {
    pub scope: Option<String>,
    pub kind: Option<String>,
    pub q: Option<String>,
    pub date: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListMealsResponse {
    pub today: String,
    pub meals: Vec<MealListItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMealInput {
    pub meal_type: String,
    pub date: String,
    pub dining_time: String,
    pub deadline: String,
    pub title: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMealResponse {
    pub id: String,
    pub meal: MealListItem,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetStatusInput {
    pub status: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetKindInput {
    pub kind: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutingInput {
    pub venue_name: Option<String>,
    pub category: Option<String>,
    pub total: Option<JsonValue>,
    pub headcount: Option<JsonValue>,
    pub paid: Option<JsonValue>,
    pub companions: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleOrderInput {
    pub dish_id: String,
}

// ── Shared Duty / Slot Link Helpers ──

pub fn find_meal_for_slot(conn: &Connection, date: &str, slot: &str) -> AppResult<Option<String>> {
    let row = conn
        .query_row(
            "SELECT id FROM meals
             WHERE date = ?1 AND meal_type = ?2 AND status != 'cancelled'
             ORDER BY created_at ASC LIMIT 1",
            params![date, slot],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(row)
}

pub fn sync_meal_cooks(conn: &Connection, date: &str, slot: &str) -> AppResult<()> {
    let first_cook: Option<String> = conn
        .query_row(
            "SELECT user_id FROM meal_roles
             WHERE date = ?1 AND slot = ?2 AND kind = 'cook'
             ORDER BY created_at ASC LIMIT 1",
            params![date, slot],
            |r| r.get(0),
        )
        .optional()?;
    conn.execute(
        "UPDATE meals SET cook_id = ?1 WHERE date = ?2 AND meal_type = ?3",
        params![first_cook, date, slot],
    )?;
    Ok(())
}

pub fn link_slot_to_meal(conn: &Connection, date: &str, slot: &str, meal_id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE meal_roles SET meal_id = ?1 WHERE date = ?2 AND slot = ?3 AND meal_id IS NULL",
        params![meal_id, date, slot],
    )?;
    conn.execute(
        "UPDATE prep_logs SET meal_id = ?1 WHERE date = ?2 AND slot = ?3 AND meal_id IS NULL",
        params![meal_id, date, slot],
    )?;
    sync_meal_cooks(conn, date, slot)?;
    Ok(())
}

pub fn remove_meal_sourced_roles(conn: &Connection, meal_id: &str) -> AppResult<()> {
    let meal_slot: Option<(String, String)> = conn
        .query_row(
            "SELECT date, meal_type FROM meals WHERE id = ?1",
            params![meal_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    conn.execute(
        "DELETE FROM meal_roles WHERE meal_id = ?1 AND source = 'meal'",
        params![meal_id],
    )?;
    if let Some((date, slot)) = meal_slot {
        sync_meal_cooks(conn, &date, &slot)?;
    }
    Ok(())
}

/// Toggle a duty (`prep` | `cook` | `clean`) strictly for `user_id`.
/// Returns `true` if active after toggle.
pub fn toggle_role(
    conn: &Connection,
    user_id: &str,
    date: &str,
    slot: &str,
    kind: &str,
    source: &str,
    explicit_meal_id: Option<&str>,
) -> AppResult<bool> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM meal_roles WHERE user_id = ?1 AND date = ?2 AND slot = ?3 AND kind = ?4",
            params![user_id, date, slot, kind],
            |r| r.get(0),
        )
        .optional()?;

    let active = if let Some(id) = existing {
        conn.execute("DELETE FROM meal_roles WHERE id = ?1", params![id])?;
        false
    } else {
        let linked_meal = match explicit_meal_id {
            Some(mid) => Some(mid.to_string()),
            None => find_meal_for_slot(conn, date, slot)?,
        };
        conn.execute(
            "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                Uuid::new_v4().to_string(),
                user_id,
                date,
                slot,
                kind,
                linked_meal,
                source,
                now_sec()
            ],
        )?;
        true
    };

    if kind == "cook" {
        sync_meal_cooks(conn, date, slot)?;
    }
    Ok(active)
}

/// Stable 32-bit FNV-1a index matching legacy `lib/photos.ts` verbatim.
pub fn fnv1a_stable_index(seed: &str, len: usize) -> usize {
    if len == 0 {
        return 0;
    }
    let mut h: u32 = 2166136261;
    for unit in seed.encode_utf16() {
        h ^= unit as u32;
        h = h.wrapping_mul(16777619);
    }
    (h as usize) % len
}

/// Elect cover photo `(photo_id, thumb_path)` for a single meal from its photos (ordered by created_at ASC)
/// and votes `(photo_id, created_at)` (ordered by created_at ASC).
pub fn elect_cover(
    meal_id: &str,
    photos: &[(String, String)],
    votes: &[(String, i64)],
) -> Option<(String, String)> {
    if photos.is_empty() {
        return None;
    }
    let mut best: Option<(&str, &str, usize, i64)> = None;
    for (pid, thumb) in photos {
        let mut count = 0usize;
        let mut last_at = 0i64;
        for (v_pid, v_at) in votes {
            if v_pid == pid {
                count += 1;
                last_at = *v_at;
            }
        }
        if count == 0 {
            continue;
        }
        let replace = match best {
            None => true,
            Some((_, _, best_cnt, best_at)) => {
                count > best_cnt || (count == best_cnt && last_at < best_at)
            }
        };
        if replace {
            best = Some((pid.as_str(), thumb.as_str(), count, last_at));
        }
    }
    if let Some((pid, thumb, _, _)) = best {
        Some((pid.to_string(), thumb.to_string()))
    } else {
        let idx = fnv1a_stable_index(meal_id, photos.len());
        Some(photos[idx].clone())
    }
}

#[derive(Debug)]
struct RawMealRow {
    id: String,
    title: Option<String>,
    meal_type: String,
    date: String,
    dining_time: i64,
    order_deadline: i64,
    status: String,
    is_auto: bool,
    kind: String,
    out_category: Option<String>,
    venue_name: Option<String>,
    total_cents: Option<i64>,
    headcount: Option<i64>,
    paid_cents: Option<i64>,
    created_by: Option<String>,
    created_at: i64,
}

fn hydrate_meal_list_items(
    conn: &Connection,
    raw_meals: Vec<RawMealRow>,
) -> AppResult<Vec<(MealListItem, Option<String>, i64)>> {
    if raw_meals.is_empty() {
        return Ok(Vec::new());
    }

    // Batch-fetch cooks by (date, slot)
    let mut cooks_by_slot: HashMap<(String, String), Vec<UserSummary>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT mr.date, mr.slot, u.id, u.name, u.avatar_path, u.is_admin
             FROM meal_roles mr
             INNER JOIN users u ON u.id = mr.user_id
             WHERE mr.kind = 'cook'
             ORDER BY mr.created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                UserSummary {
                    id: r.get(2)?,
                    name: r.get(3)?,
                    avatar_path: r.get(4)?,
                    is_admin: r.get::<_, i64>(5)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (d, s, u) = row?;
            cooks_by_slot.entry((d, s)).or_default().push(u);
        }
    }

    let meal_ids: HashSet<&str> = raw_meals.iter().map(|m| m.id.as_str()).collect();

    // Batch-fetch orders -> distinct ordering people count & distinct dish names per meal
    let mut orders_by_meal: HashMap<String, (HashSet<String>, Vec<String>)> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT o.meal_id, o.user_id, d.name
             FROM orders o
             INNER JOIN dishes d ON d.id = o.dish_id
             ORDER BY o.created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            let (mid, uid, dname) = row?;
            if !meal_ids.contains(mid.as_str()) {
                continue;
            }
            let entry = orders_by_meal
                .entry(mid)
                .or_insert_with(|| (HashSet::new(), Vec::new()));
            entry.0.insert(uid);
            if !entry.1.contains(&dname) {
                entry.1.push(dname);
            }
        }
    }

    // Batch-fetch reviews -> avg score_x10 & count
    let mut reviews_by_meal: HashMap<String, (i64, usize)> = HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT meal_id, COALESCE(score_x10, rating * 10) FROM reviews")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (mid, sc) = row?;
            if !meal_ids.contains(mid.as_str()) {
                continue;
            }
            let e = reviews_by_meal.entry(mid).or_insert((0, 0));
            e.0 += sc;
            e.1 += 1;
        }
    }

    // Batch-fetch photos & votes -> photoCount & coverThumbPath
    let mut photos_by_meal: HashMap<String, Vec<(String, String)>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT meal_id, id, thumb_path FROM meal_photos ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            let (mid, pid, thumb) = row?;
            if !meal_ids.contains(mid.as_str()) {
                continue;
            }
            photos_by_meal.entry(mid).or_default().push((pid, thumb));
        }
    }
    let mut votes_by_meal: HashMap<String, Vec<(String, i64)>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT meal_id, photo_id, created_at FROM meal_photo_votes ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (mid, pid, at) = row?;
            if !meal_ids.contains(mid.as_str()) {
                continue;
            }
            votes_by_meal.entry(mid).or_default().push((pid, at));
        }
    }

    // Batch-fetch companions
    let mut companions_by_meal: HashMap<String, Vec<UserSummary>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT mc.meal_id, u.id, u.name, u.avatar_path, u.is_admin
             FROM meal_companions mc
             INNER JOIN users u ON u.id = mc.user_id
             ORDER BY u.created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                UserSummary {
                    id: r.get(1)?,
                    name: r.get(2)?,
                    avatar_path: r.get(3)?,
                    is_admin: r.get::<_, i64>(4)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (mid, u) = row?;
            if !meal_ids.contains(mid.as_str()) {
                continue;
            }
            companions_by_meal.entry(mid).or_default().push(u);
        }
    }

    let mut out = Vec::with_capacity(raw_meals.len());
    for m in raw_meals {
        let cooks = cooks_by_slot
            .get(&(m.date.clone(), m.meal_type.clone()))
            .cloned()
            .unwrap_or_default();
        let (order_users, dish_names) = orders_by_meal.remove(&m.id).unwrap_or_default();
        let order_count = order_users.len();
        let (avg_score_x10, review_count) = match reviews_by_meal.get(&m.id) {
            Some(&(sum, cnt)) if cnt > 0 => (Some(((sum as f64) / (cnt as f64)).round() as i64), cnt),
            _ => (None, 0),
        };
        let photos = photos_by_meal.get(&m.id).map(|v| v.as_slice()).unwrap_or(&[]);
        let votes = votes_by_meal.get(&m.id).map(|v| v.as_slice()).unwrap_or(&[]);
        let cover_thumb_path = elect_cover(&m.id, photos, votes).map(|(_, t)| t);
        let photo_count = photos.len();
        let companions = companions_by_meal.remove(&m.id).unwrap_or_default();

        let item = MealListItem {
            id: m.id,
            title: m.title,
            meal_type: m.meal_type,
            date: m.date,
            dining_time: m.dining_time,
            order_deadline: m.order_deadline,
            status: m.status,
            kind: m.kind,
            is_auto: m.is_auto,
            cooks,
            order_count,
            dish_names,
            avg_score_x10,
            review_count,
            photo_count,
            cover_thumb_path,
            out_category: m.out_category,
            venue_name: m.venue_name,
            total_cents: m.total_cents,
            headcount: m.headcount,
            paid_cents: m.paid_cents,
            companions,
        };
        out.push((item, m.created_by, m.created_at));
    }

    Ok(out)
}

fn fetch_raw_meals(conn: &Connection, single_id: Option<&str>) -> AppResult<Vec<RawMealRow>> {
    let base_sql = "SELECT m.id, m.title, m.meal_type, m.date, m.dining_time, m.order_deadline,
                           m.status, m.is_auto, m.kind, m.out_category, v.name,
                           m.total_cents, m.headcount, m.paid_cents, m.created_by, m.created_at
                    FROM meals m
                    LEFT JOIN venues v ON v.id = m.venue_id";
    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<RawMealRow> {
        Ok(RawMealRow {
            id: r.get(0)?,
            title: r.get(1)?,
            meal_type: r.get(2)?,
            date: r.get(3)?,
            dining_time: r.get(4)?,
            order_deadline: r.get(5)?,
            status: r.get(6)?,
            is_auto: r.get::<_, i64>(7)? != 0,
            kind: r.get(8)?,
            out_category: r.get(9)?,
            venue_name: r.get(10)?,
            total_cents: r.get(11)?,
            headcount: r.get(12)?,
            paid_cents: r.get(13)?,
            created_by: r.get(14)?,
            created_at: r.get(15)?,
        })
    };

    if let Some(id) = single_id {
        let mut stmt = conn.prepare(&format!("{base_sql} WHERE m.id = ?1"))?;
        let rows = stmt
            .query_map(params![id], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    } else {
        let mut stmt = conn.prepare(&format!("{base_sql} ORDER BY m.dining_time DESC"))?;
        let rows = stmt
            .query_map([], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}

pub fn list_meals_core(
    conn: &Connection,
    default_tz: &str,
    q: &ListMealsQuery,
) -> AppResult<ListMealsResponse> {
    let settings = get_family_settings(conn, default_tz)?;
    let today = today_local(&settings.timezone);

    let raw = fetch_raw_meals(conn, None)?;
    let mut items: Vec<MealListItem> = hydrate_meal_list_items(conn, raw)?
        .into_iter()
        .map(|(m, _, _)| m)
        .collect();

    if q.scope.as_deref() == Some("home") {
        let max_date = add_days(&today, 3).unwrap_or_else(|| today.clone());
        items.retain(|m| {
            m.date >= today
                && m.date <= max_date
                && (matches!(m.status.as_str(), "ordering" | "cooking")
                    || (m.date == today && m.status == "done"))
        });
        items.sort_by(|a, b| {
            let a_done = a.status == "done";
            let b_done = b.status == "done";
            a_done
                .cmp(&b_done)
                .then_with(|| a.dining_time.cmp(&b.dining_time))
        });
    } else {
        if let Some(kind) = q.kind.as_deref() {
            if kind == "home" || kind == "out" {
                items.retain(|m| m.kind == kind);
            }
        }
        if let Some(date) = q.date.as_deref().filter(|s| !s.trim().is_empty()) {
            let d = date.trim();
            items.retain(|m| m.date == d);
        }
        if let Some(query) = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let needle = query.to_lowercase();
            items.retain(|m| {
                m.title
                    .as_deref()
                    .map(|t| t.to_lowercase().contains(&needle))
                    .unwrap_or(false)
                    || meal_type_search_labels(&m.meal_type)
                        .iter()
                        .any(|lbl| lbl.to_lowercase().contains(&needle))
                    || m.venue_name
                        .as_deref()
                        .map(|v| v.to_lowercase().contains(&needle))
                        .unwrap_or(false)
                    || m.dish_names
                        .iter()
                        .any(|d| d.to_lowercase().contains(&needle))
            });
        }
    }

    Ok(ListMealsResponse { today, meals: items })
}

pub async fn list_meals(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ListMealsQuery>,
) -> AppResult<Json<ListMealsResponse>> {
    principal.require_scope("read:meals")?;
    let conn = state.db.get()?;
    Ok(Json(list_meals_core(&conn, &state.config.default_tz, &q)?))
}

pub fn create_meal_core(
    conn: &mut Connection,
    default_tz: &str,
    user_id: &str,
    input: &CreateMealInput,
) -> AppResult<CreateMealResponse> {
    if !is_valid_meal_type(&input.meal_type) {
        return Err(AppError::bad_request(
            "INVALID_MEAL_TYPE",
            "Invalid meal type",
        ));
    }
    if !is_valid_date(&input.date) {
        return Err(AppError::bad_request(
            "INVALID_DATE",
            "Date must be YYYY-MM-DD",
        ));
    }

    let settings = get_family_settings(conn, default_tz)?;
    let dining_sec = local_datetime_to_sec(&input.date, &input.dining_time, &settings.timezone)?;
    let deadline_sec = local_datetime_to_sec(&input.date, &input.deadline, &settings.timezone)?;
    let title = input
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(30).collect::<String>());

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    {
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'ordering', 0, 'home', ?7, ?8)",
            params![id, title, input.meal_type, input.date, dining_sec, deadline_sec, user_id, now],
        )?;
        link_slot_to_meal(&tx, &input.date, &input.meal_type, &id)?;
        tx.commit()?;
    }

    let raw = fetch_raw_meals(conn, Some(&id))?;
    let meal = hydrate_meal_list_items(conn, raw)?
        .into_iter()
        .next()
        .map(|(m, _, _)| m)
        .ok_or_else(|| AppError::internal("Created meal not found"))?;

    Ok(CreateMealResponse { id, meal })
}

pub async fn create_meal(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Json(input): Json<CreateMealInput>,
) -> AppResult<Response> {
    principal.require_scope("write:meals:create")?;
    let me = &principal.user;
    let mut conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let resp = create_meal_core(&mut conn, &state.config.default_tz, &me.id, &input)?;
    let body_str = serde_json::to_string(&resp)?;

    let summary = format!(
        "创建饭局 {} {} {}",
        input.date,
        input.meal_type,
        input.title.as_deref().unwrap_or("")
    );
    record_audit_log(
        &conn,
        &principal,
        "meal.create",
        "meal",
        Some(&resp.id),
        &summary,
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "POST",
            "/api/v1/meals",
            201,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(201, body_str, false))
}

pub fn get_meal_detail_core(
    conn: &Connection,
    principal: &AuthPrincipal,
    id: &str,
) -> AppResult<MealDetailResponse> {
    let me = &principal.user;
    let raw = fetch_raw_meals(conn, Some(id))?;
    let (base, created_by, created_at) = hydrate_meal_list_items(conn, raw)?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("MEAL_NOT_FOUND", "Meal not found"))?;

    // Roles for this (date, slot)
    let mut roles = MealRolesDetail {
        prep: Vec::new(),
        cook: Vec::new(),
        clean: Vec::new(),
    };
    {
        let mut stmt = conn.prepare(
            "SELECT mr.kind, u.id, u.name, u.avatar_path, u.is_admin
             FROM meal_roles mr
             INNER JOIN users u ON u.id = mr.user_id
             WHERE mr.date = ?1 AND mr.slot = ?2
             ORDER BY mr.created_at ASC",
        )?;
        let rows = stmt.query_map(params![base.date, base.meal_type], |r| {
            Ok((
                r.get::<_, String>(0)?,
                UserSummary {
                    id: r.get(1)?,
                    name: r.get(2)?,
                    avatar_path: r.get(3)?,
                    is_admin: r.get::<_, i64>(4)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (kind, u) = row?;
            match kind.as_str() {
                "prep" => roles.prep.push(u),
                "cook" => roles.cook.push(u),
                "clean" => roles.clean.push(u),
                _ => {}
            }
        }
    }

    let my_roles = MyRolesFlags {
        prep: roles.prep.iter().any(|u| u.id == me.id),
        cook: roles.cook.iter().any(|u| u.id == me.id),
        clean: roles.clean.iter().any(|u| u.id == me.id),
    };

    let can_delete = principal
        .require_delete_permission(created_by.as_deref(), created_at, "meal")
        .is_ok();
    let can_manage = (me.is_admin || created_by.as_deref() == Some(me.id.as_str()) || my_roles.cook)
        && principal.has_scope("write:meals:manage");
    let can_order = base.status == "ordering" && now_sec() < base.order_deadline;

    // Orders grouped by dish
    let mut order_groups: Vec<MealOrderGroup> = Vec::new();
    let mut group_idx: HashMap<String, usize> = HashMap::new();
    let mut my_order_dish_ids: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT o.dish_id, d.name, d.image_path, d.category, u.id, u.name, u.avatar_path, u.is_admin
             FROM orders o
             INNER JOIN dishes d ON d.id = o.dish_id
             INNER JOIN users u ON u.id = o.user_id
             WHERE o.meal_id = ?1
             ORDER BY o.created_at ASC",
        )?;
        let rows = stmt.query_map(params![id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                UserSummary {
                    id: r.get(4)?,
                    name: r.get(5)?,
                    avatar_path: r.get(6)?,
                    is_admin: r.get::<_, i64>(7)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (dish_id, dish_name, dish_image_path, dish_category, user) = row?;
            let is_me = user.id == me.id;
            if is_me && !my_order_dish_ids.contains(&dish_id) {
                my_order_dish_ids.push(dish_id.clone());
            }
            if let Some(&idx) = group_idx.get(&dish_id) {
                order_groups[idx].users.push(user);
                if is_me {
                    order_groups[idx].ordered_by_me = true;
                }
            } else {
                let idx = order_groups.len();
                group_idx.insert(dish_id.clone(), idx);
                order_groups.push(MealOrderGroup {
                    dish_id,
                    dish_name,
                    dish_image_path,
                    dish_category,
                    users: vec![user],
                    ordered_by_me: is_me,
                });
            }
        }
    }

    // Photos + votes + cover (joined with media_assets for Live Photo support)
    struct RawMealPhoto {
        id: String,
        user_id: Option<String>,
        user_name: Option<String>,
        user_avatar_path: Option<String>,
        source: String,
        path: String,
        thumb_path: String,
        kind: String,
        media_asset_id: Option<String>,
        live_video_path: Option<String>,
        live_video_mime: Option<String>,
        live_duration_ms: Option<i64>,
        width: Option<i64>,
        height: Option<i64>,
        created_at: i64,
    }
    let mut raw_photos = Vec::new();
    let mut cover_photo_pairs = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT mp.id, mp.user_id, u.name, u.avatar_path, mp.source,
                    COALESCE(m.image_path, mp.path),
                    COALESCE(m.thumb_path, mp.thumb_path),
                    COALESCE(m.kind, 'image'),
                    mp.media_asset_id,
                    m.live_video_path,
                    m.live_video_mime,
                    m.live_duration_ms,
                    COALESCE(mp.width, m.width),
                    COALESCE(mp.height, m.height),
                    mp.created_at
             FROM meal_photos mp
             LEFT JOIN users u ON u.id = mp.user_id
             LEFT JOIN media_assets m ON m.id = mp.media_asset_id
             WHERE mp.meal_id = ?1
             ORDER BY mp.created_at ASC",
        )?;
        let rows = stmt.query_map(params![id], |r| {
            Ok(RawMealPhoto {
                id: r.get(0)?,
                user_id: r.get(1)?,
                user_name: r.get(2)?,
                user_avatar_path: r.get(3)?,
                source: r.get(4)?,
                path: r.get(5)?,
                thumb_path: r.get(6)?,
                kind: r.get(7)?,
                media_asset_id: r.get(8)?,
                live_video_path: r.get(9)?,
                live_video_mime: r.get(10)?,
                live_duration_ms: r.get(11)?,
                width: r.get(12)?,
                height: r.get(13)?,
                created_at: r.get(14)?,
            })
        })?;
        for row in rows {
            let r = row?;
            cover_photo_pairs.push((r.id.clone(), r.thumb_path.clone()));
            raw_photos.push(r);
        }
    }

    let mut voters_by_photo: HashMap<String, Vec<UserSummary>> = HashMap::new();
    let mut cover_vote_pairs: Vec<(String, i64)> = Vec::new();
    let mut my_vote_photo_id: Option<String> = None;
    {
        let mut stmt = conn.prepare(
            "SELECT v.photo_id, v.created_at, u.id, u.name, u.avatar_path, u.is_admin
             FROM meal_photo_votes v
             INNER JOIN users u ON u.id = v.user_id
             WHERE v.meal_id = ?1
             ORDER BY v.created_at ASC",
        )?;
        let rows = stmt.query_map(params![id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                UserSummary {
                    id: r.get(2)?,
                    name: r.get(3)?,
                    avatar_path: r.get(4)?,
                    is_admin: r.get::<_, i64>(5)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (pid, at, u) = row?;
            if u.id == me.id {
                my_vote_photo_id = Some(pid.clone());
            }
            cover_vote_pairs.push((pid.clone(), at));
            voters_by_photo.entry(pid).or_default().push(u);
        }
    }

    let cover_photo_id = elect_cover(id, &cover_photo_pairs, &cover_vote_pairs).map(|(pid, _)| pid);
    let photos: Vec<PhotoItem> = raw_photos
        .into_iter()
        .map(|p| {
            let voters = voters_by_photo.remove(&p.id).unwrap_or_default();
            let voted_by_me = voters.iter().any(|u| u.id == me.id);
            let can_del = principal
                .require_delete_permission(p.user_id.as_deref(), p.created_at, "photo")
                .is_ok();
            PhotoItem {
                id: p.id,
                user_id: p.user_id,
                user_name: p.user_name,
                user_avatar_path: p.user_avatar_path,
                source: p.source,
                path: p.path,
                thumb_path: p.thumb_path,
                kind: p.kind,
                media_asset_id: p.media_asset_id,
                live_video_path: p.live_video_path,
                live_video_mime: p.live_video_mime,
                live_duration_ms: p.live_duration_ms,
                width: p.width,
                height: p.height,
                created_at: p.created_at,
                votes: voters.len(),
                voters,
                voted_by_me,
                can_delete: can_del,
            }
        })
        .collect();

    // Reviews + average 6-axis dims
    let mut reviews = Vec::new();
    let mut my_review = None;
    let mut dim_sums: HashMap<String, (i64, usize)> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT r.id, r.user_id, u.name, u.avatar_path, r.rating,
                    COALESCE(r.score_x10, r.rating * 10), r.mode, r.dims, r.comment, r.created_at
             FROM reviews r
             INNER JOIN users u ON u.id = r.user_id
             WHERE r.meal_id = ?1
             ORDER BY r.created_at DESC",
        )?;
        let rows = stmt.query_map(params![id], |r| {
            let dims_raw: Option<String> = r.get(7)?;
            let dims: Option<HashMap<String, i64>> = dims_raw
                .as_deref()
                .and_then(|s| serde_json::from_str::<HashMap<String, i64>>(s).ok())
                .filter(|m| !m.is_empty());
            Ok(ReviewItem {
                id: r.get(0)?,
                user_id: r.get(1)?,
                user_name: r.get(2)?,
                user_avatar_path: r.get(3)?,
                rating: r.get(4)?,
                score_x10: r.get(5)?,
                mode: r.get(6)?,
                dims,
                comment: r.get(8)?,
                created_at: r.get(9)?,
            })
        })?;
        for row in rows {
            let rev = row?;
            if let Some(ref d) = rev.dims {
                for &axis in &SCORE_DIMS {
                    if let Some(&val) = d.get(axis) {
                        if val > 0 {
                            let e = dim_sums.entry(axis.to_string()).or_insert((0, 0));
                            e.0 += val;
                            e.1 += 1;
                        }
                    }
                }
            }
            if rev.user_id == me.id {
                my_review = Some(rev.clone());
            }
            reviews.push(rev);
        }
    }

    let avg_dims = if dim_sums.is_empty() {
        None
    } else {
        let mut m = HashMap::new();
        for (k, (sum, cnt)) in dim_sums {
            m.insert(k, ((sum as f64) / (cnt as f64)).round() as i64);
        }
        Some(m)
    };

    // Recent venues list for autocomplete
    let venues: Vec<String> = {
        let mut stmt = conn.prepare("SELECT name FROM venues ORDER BY created_at DESC, rowid DESC")?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    Ok(MealDetailResponse {
        meal: MealDetailMeal {
            base,
            created_by,
            created_at,
        },
        can_manage,
        can_delete,
        can_order,
        orders: order_groups,
        my_order_dish_ids,
        roles,
        my_roles,
        photos,
        cover_photo_id,
        my_vote_photo_id,
        reviews,
        my_review,
        avg_dims,
        venues,
    })
}

pub async fn get_meal_detail(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<MealDetailResponse>> {
    principal.require_scope("read:meals")?;
    let conn = state.db.get()?;
    Ok(Json(get_meal_detail_core(&conn, &principal, &id)?))
}

pub async fn delete_meal(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let photo_paths: Vec<(String, String)> = {
        let mut conn = state.db.get()?;
        let row: Option<(Option<String>, i64)> = conn
            .query_row(
                "SELECT created_by, created_at FROM meals WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((created_by, created_at)) = row else {
            return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
        };
        principal.require_delete_permission(created_by.as_deref(), created_at, "meal")?;

        // v2/v3 FIX: Collect only standalone meal_photos files (media_asset_id IS NULL) BEFORE cascading delete
        // so shared media_assets referenced by journals or dish galleries are never deleted!
        let paths: Vec<(String, String)> = {
            let mut stmt = conn.prepare(
                "SELECT path, thumb_path FROM meal_photos WHERE meal_id = ?1 AND media_asset_id IS NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let tx = conn.transaction()?;
        remove_meal_sourced_roles(&tx, &id)?;
        tx.execute("DELETE FROM meals WHERE id = ?1", params![id])?;
        record_audit_log(
            &tx,
            &principal,
            "meal.delete",
            "meal",
            Some(&id),
            "删除饭局",
        );
        tx.commit()?;

        paths
    };

    for (path, thumb) in photo_paths {
        remove_file(&state, Some(&path)).await;
        remove_file(&state, Some(&thumb)).await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn set_meal_status(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<SetStatusInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:meals:manage")?;
    let me = &principal.user;
    if !matches!(
        input.status.as_str(),
        "ordering" | "cooking" | "done" | "cancelled"
    ) {
        return Err(AppError::bad_request("INVALID_STATUS", "Invalid meal status"));
    }

    let conn = state.db.get()?;
    let meal_info: Option<(Option<String>, String, String)> = conn
        .query_row(
            "SELECT created_by, date, meal_type FROM meals WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((created_by, date, slot)) = meal_info else {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    };

    if matches!(input.status.as_str(), "cancelled" | "ordering") {
        let is_cook: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM meal_roles WHERE user_id = ?1 AND date = ?2 AND slot = ?3 AND kind = 'cook')",
            params![me.id, date, slot],
            |r| r.get(0),
        )?;
        if !me.is_admin && created_by.as_deref() != Some(me.id.as_str()) && !is_cook {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                "Only creator, cook, or admin can reopen or cancel a meal",
            ));
        }
    }

    conn.execute(
        "UPDATE meals SET status = ?1 WHERE id = ?2",
        params![input.status, id],
    )?;
    record_audit_log(
        &conn,
        &principal,
        "meal.status",
        "meal",
        Some(&id),
        &format!("更新饭局状态为 {}", input.status),
    );

    Ok(Json(serde_json::json!({ "status": input.status })))
}

pub async fn set_meal_kind(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<SetKindInput>,
) -> AppResult<Json<serde_json::Value>> {
    if !matches!(input.kind.as_str(), "home" | "out") {
        return Err(AppError::bad_request("INVALID_KIND", "Kind must be home or out"));
    }
    if input.kind == "out" {
        principal.require_any_scope(&["write:meals:manage", "write:outing"])?;
    } else {
        principal.require_scope("write:meals:manage")?;
    }
    let conn = state.db.get()?;
    let changed = conn.execute(
        "UPDATE meals SET kind = ?1 WHERE id = ?2",
        params![input.kind, id],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    }
    record_audit_log(
        &conn,
        &principal,
        "meal.kind",
        "meal",
        Some(&id),
        &format!("切换饭局模式为 {}", input.kind),
    );
    Ok(Json(serde_json::json!({ "kind": input.kind })))
}

pub fn parse_cents_flexible(val: Option<&JsonValue>) -> Option<i64> {
    let v = val?;
    match v {
        JsonValue::Null => None,
        JsonValue::Number(n) => {
            let f = n.as_f64()?;
            if !f.is_finite() || f < 0.0 {
                return None;
            }
            let cents = (f * 100.0).round() as i64;
            Some(cents.min(100_000_000))
        }
        JsonValue::String(s) => {
            let cleaned: String = s
                .trim()
                .replace(['¥', '￥', '元', ',', '，', ' '], "");
            if cleaned.is_empty() {
                return None;
            }
            let f: f64 = cleaned.parse().ok()?;
            if !f.is_finite() || f < 0.0 {
                return None;
            }
            let cents = (f * 100.0).round() as i64;
            Some(cents.min(100_000_000))
        }
        _ => None,
    }
}

fn parse_headcount_flexible(val: Option<&JsonValue>) -> Option<i64> {
    let v = val?;
    let n = match v {
        JsonValue::Number(num) => num.as_i64().or_else(|| num.as_f64().map(|f| f.round() as i64))?,
        JsonValue::String(s) => {
            let cleaned: String = s.trim().replace(['人', '位', ' '], "");
            if cleaned.is_empty() {
                return None;
            }
            cleaned.parse::<f64>().ok()?.round() as i64
        }
        _ => return None,
    };
    if (1..=999).contains(&n) {
        Some(n)
    } else {
        None
    }
}

pub fn save_outing_core(
    conn: &mut Connection,
    id: &str,
    input: &SaveOutingInput,
) -> AppResult<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM meals WHERE id = ?1)",
        params![id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    }

    let category = input
        .category
        .as_deref()
        .map(str::trim)
        .filter(|c| OUT_CATEGORIES.contains(c))
        .map(|s| s.to_string());

    let total_cents = parse_cents_flexible(input.total.as_ref());
    let headcount = parse_headcount_flexible(input.headcount.as_ref());
    let paid_cents = parse_cents_flexible(input.paid.as_ref()).or(total_cents);

    let venue_name = input
        .venue_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(30).collect::<String>());

    let tx = conn.transaction()?;

    let venue_id: Option<String> = if let Some(vname) = venue_name {
        if let Some(vid) = tx
            .query_row(
                "SELECT id FROM venues WHERE name = ?1",
                params![vname],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        {
            Some(vid)
        } else {
            let new_vid = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO venues (id, name, created_at) VALUES (?1, ?2, ?3)",
                params![new_vid, vname, now_sec()],
            )?;
            Some(new_vid)
        }
    } else {
        None
    };

    tx.execute(
        "UPDATE meals
         SET kind = 'out', out_category = ?1, venue_id = ?2, total_cents = ?3, headcount = ?4, paid_cents = ?5
         WHERE id = ?6",
        params![category, venue_id, total_cents, headcount, paid_cents, id],
    )?;

    if let Some(ref companions) = input.companions {
        tx.execute("DELETE FROM meal_companions WHERE meal_id = ?1", params![id])?;
        let mut seen = HashSet::new();
        for uid in companions.iter().take(50) {
            if !seen.insert(uid.clone()) {
                continue;
            }
            let valid_user: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE id = ?1)",
                params![uid],
                |r| r.get(0),
            )?;
            if valid_user {
                tx.execute(
                    "INSERT OR IGNORE INTO meal_companions (meal_id, user_id) VALUES (?1, ?2)",
                    params![id, uid],
                )?;
            }
        }
    }

    tx.commit()?;
    Ok(())
}

pub async fn save_outing(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<SaveOutingInput>,
) -> AppResult<Response> {
    principal.require_scope("write:outing")?;
    let me = &principal.user;
    let mut conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    save_outing_core(&mut conn, &id, &input)?;
    let body_str = serde_json::to_string(&serde_json::json!({ "ok": true }))?;

    let summary = format!(
        "记录外出就餐 {}",
        input
            .venue_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("(未指定店铺)")
    );
    record_audit_log(
        &conn,
        &principal,
        "outing.save",
        "meal",
        Some(&id),
        &summary,
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "PUT",
            &format!("/api/v1/meals/{id}/outing"),
            200,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(200, body_str, false))
}

pub async fn toggle_cook(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:duties")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let meal_slot: Option<(String, String)> = conn
        .query_row(
            "SELECT date, meal_type FROM meals WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((date, slot)) = meal_slot else {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    };

    let is_cook = toggle_role(&conn, &me.id, &date, &slot, "cook", "meal", Some(&id))?;
    let summary = if is_cook {
        format!("认领主厨 ({date} {slot})")
    } else {
        format!("取消主厨 ({date} {slot})")
    };
    record_audit_log(
        &conn,
        &principal,
        "duty.cook_toggle",
        "meal",
        Some(&id),
        &summary,
    );
    Ok(Json(serde_json::json!({ "isCook": is_cook })))
}

pub fn toggle_order_core(
    conn: &Connection,
    user_id: &str,
    meal_id: &str,
    dish_id: &str,
) -> AppResult<bool> {
    let meal_state: Option<(String, i64)> = conn
        .query_row(
            "SELECT status, order_deadline FROM meals WHERE id = ?1",
            params![meal_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((status, order_deadline)) = meal_state else {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    };

    if status != "ordering" || now_sec() >= order_deadline {
        return Err(AppError::bad_request(
            "ORDERING_CLOSED",
            "Ordering is closed for this meal",
        ));
    }

    let dish_exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1 AND status = 'active' AND menu_stage = 'formal')",
        params![dish_id],
        |r| r.get(0),
    )?;
    if !dish_exists {
        return Err(AppError::not_found(
            "DISH_NOT_FOUND",
            "Formal active dish not found",
        ));
    }

    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM orders WHERE meal_id = ?1 AND dish_id = ?2 AND user_id = ?3",
            params![meal_id, dish_id, user_id],
            |r| r.get(0),
        )
        .optional()?;

    let ordered = if let Some(oid) = existing {
        conn.execute("DELETE FROM orders WHERE id = ?1", params![oid])?;
        false
    } else {
        conn.execute(
            "INSERT INTO orders (id, meal_id, dish_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), meal_id, dish_id, user_id, now_sec()],
        )?;
        true
    };

    Ok(ordered)
}

pub async fn toggle_order(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<ToggleOrderInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:orders")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let ordered = toggle_order_core(&conn, &me.id, &id, &input.dish_id)?;
    let summary = if ordered {
        format!("点菜 dish={}", input.dish_id)
    } else {
        format!("取消点菜 dish={}", input.dish_id)
    };
    record_audit_log(
        &conn,
        &principal,
        "order.toggle",
        "meal",
        Some(&id),
        &summary,
    );

    Ok(Json(serde_json::json!({
        "ordered": ordered,
        "dishId": input.dish_id
    })))
}
