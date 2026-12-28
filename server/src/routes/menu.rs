use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, ScopedAuth,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::media::process_standard_image;
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{add_days, is_valid_date, now_sec, today_local};
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Path, Query, Request, State};
use axum::http::header::CONTENT_TYPE;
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
pub struct CategoryItem {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub badge: Option<String>,
    pub sort: i64,
    pub created_at: i64,
    pub dish_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookLogItem {
    pub id: String,
    pub dish_id: String,
    pub user_id: Option<String>,
    pub user_name: Option<String>,
    pub date: String,
    pub created_at: i64,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DishItem {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub image_path: Option<String>,
    pub tags: Vec<String>,
    pub status: String,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: bool,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub cook_total: usize,
    pub cook_recent90: usize,
    pub is_new: bool,
    pub can_edit: bool,
    pub recent_logs: Vec<CookLogItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosterItem {
    pub id: String,
    pub dish_id: String,
    pub dish_name: String,
    pub title: Option<String>,
    pub poster_path: Option<String>,
    pub dish_image_path: Option<String>,
    pub cook_count: usize,
    pub is_auto: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuResponse {
    pub categories: Vec<CategoryItem>,
    pub dishes: Vec<DishItem>,
    pub posters: Vec<PosterItem>,
    pub top_dishes: Vec<DishItem>,
    pub everyday_fallback_all: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuQuery {
    pub include_archived: Option<String>,
}

pub fn load_categories(conn: &Connection) -> AppResult<Vec<CategoryItem>> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(NULLIF(category, ''), 'other'), subcategory FROM dishes WHERE status = 'active'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
        })?;
        for row in rows {
            let (cat, sub) = row?;
            *counts.entry(cat).or_insert(0) += 1;
            if let Some(s) = sub.filter(|v| !v.is_empty()) {
                *counts.entry(s).or_insert(0) += 1;
            }
        }
    }

    let mut stmt = conn.prepare(
        "SELECT id, name, parent_id, badge, sort, created_at
         FROM dish_categories
         ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END,
                  CASE WHEN id = 'other' THEN 999999 ELSE sort END,
                  created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let dish_count = counts.get(&id).copied().unwrap_or(0);
            Ok(CategoryItem {
                id,
                name: r.get(1)?,
                parent_id: r.get(2)?,
                badge: r.get(3)?,
                sort: r.get(4)?,
                created_at: r.get(5)?,
                dish_count,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn compute_cook_stats(
    conn: &Connection,
    cutoff_90: &str,
) -> AppResult<HashMap<String, (usize, usize)>> {
    let mut stats: HashMap<String, (usize, usize)> = HashMap::new();

    // Distinct (meal_id, dish_id) from completed home meals
    {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT o.dish_id, o.meal_id, m.date
             FROM orders o
             INNER JOIN meals m ON m.id = o.meal_id
             WHERE m.status = 'done' AND m.kind = 'home'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(2)?))
        })?;
        for row in rows {
            let (dish_id, date) = row?;
            let e = stats.entry(dish_id).or_insert((0, 0));
            e.0 += 1;
            if date.as_str() >= cutoff_90 {
                e.1 += 1;
            }
        }
    }

    // Manual dish_cook_logs
    {
        let mut stmt = conn.prepare("SELECT dish_id, date FROM dish_cook_logs")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (dish_id, date) = row?;
            let e = stats.entry(dish_id).or_insert((0, 0));
            e.0 += 1;
            if date.as_str() >= cutoff_90 {
                e.1 += 1;
            }
        }
    }

    Ok(stats)
}

fn load_dishes_hydrated(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    today: &str,
    include_archived: bool,
    single_id: Option<&str>,
) -> AppResult<Vec<DishItem>> {
    let cutoff_90 = add_days(today, -90).unwrap_or_else(|| "1970-01-01".to_string());
    let stats = compute_cook_stats(conn, &cutoff_90)?;
    let now = now_sec();
    let new_cutoff = now - 14 * 86400;

    // Load cook logs grouped by dish
    let mut logs_by_dish: HashMap<String, Vec<CookLogItem>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT l.id, l.dish_id, l.user_id, u.name, l.date, l.created_at
             FROM dish_cook_logs l
             LEFT JOIN users u ON u.id = l.user_id
             ORDER BY l.date DESC, l.created_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            let uid: Option<String> = r.get(2)?;
            let can_del = me_is_admin || uid.as_deref() == Some(me_id);
            Ok(CookLogItem {
                id: r.get(0)?,
                dish_id: r.get(1)?,
                user_id: uid,
                user_name: r.get(3)?,
                date: r.get(4)?,
                created_at: r.get(5)?,
                can_delete: can_del,
            })
        })?;
        for row in rows {
            let item = row?;
            let list = logs_by_dish.entry(item.dish_id.clone()).or_default();
            if list.len() < 15 {
                list.push(item);
            }
        }
    }

    let sql = if single_id.is_some() {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at
         FROM dishes WHERE id = ?1"
    } else if include_archived {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at
         FROM dishes ORDER BY created_at DESC"
    } else {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at
         FROM dishes WHERE status = 'active' ORDER BY created_at DESC"
    };

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DishItem> {
        let id: String = r.get(0)?;
        let tags_raw: Option<String> = r.get(4)?;
        let tags: Vec<String> = tags_raw
            .as_deref()
            .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
            .unwrap_or_default();
        let created_by: Option<String> = r.get(9)?;
        let created_at: i64 = r.get(10)?;
        let (cook_total, cook_recent90) = stats.get(&id).copied().unwrap_or((0, 0));
        let can_edit = me_is_admin || created_by.as_deref() == Some(me_id);
        let recent_logs = logs_by_dish.get(&id).cloned().unwrap_or_default();
        Ok(DishItem {
            id,
            name: r.get(1)?,
            description: r.get(2)?,
            image_path: r.get(3)?,
            tags,
            status: r.get(5)?,
            category: r.get(6)?,
            subcategory: r.get(7)?,
            pinned: r.get::<_, i64>(8)? != 0,
            created_by,
            created_at,
            cook_total,
            cook_recent90,
            is_new: created_at >= new_cutoff,
            can_edit,
            recent_logs,
        })
    };

    let mut items = if let Some(id) = single_id {
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt
            .query_map(params![id], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    } else {
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt
            .query_map([], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    items.sort_by(|a, b| {
        b.cook_total
            .cmp(&a.cook_total)
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(items)
}

pub async fn get_menu(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<MenuQuery>,
) -> AppResult<Json<MenuResponse>> {
    principal.require_scope("read:menu")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let include_archived = q.include_archived.as_deref() == Some("1");

    let categories = load_categories(&conn)?;
    let dishes = load_dishes_hydrated(&conn, &me.id, me.is_admin, &today, include_archived, None)?;

    let active_dishes: Vec<&DishItem> = dishes.iter().filter(|d| d.status == "active").collect();
    let everyday_fallback_all = !active_dishes
        .iter()
        .any(|d| d.pinned || d.cook_recent90 >= 2);

    let mut top_dishes: Vec<DishItem> = active_dishes
        .iter()
        .filter(|d| d.cook_total > 0)
        .take(6)
        .cloned()
        .cloned()
        .collect();
    top_dishes.sort_by(|a, b| {
        b.cook_total
            .cmp(&a.cook_total)
            .then_with(|| a.name.cmp(&b.name))
    });

    // Seasonal posters (admin-configured active window; fallback to auto top 5)
    let dish_map: HashMap<&str, &DishItem> =
        active_dishes.iter().map(|d| (d.id.as_str(), *d)).collect();

    let mut posters: Vec<PosterItem> = {
        let mut stmt = conn.prepare(
            "SELECT id, dish_id, title, poster_path
             FROM menu_features
             WHERE (start_date IS NULL OR start_date = '' OR start_date <= ?1)
               AND (end_date IS NULL OR end_date = '' OR end_date >= ?1)
             ORDER BY sort ASC, created_at ASC",
        )?;
        let rows = stmt.query_map(params![today], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })?;
        let mut list = Vec::new();
        for row in rows {
            let (id, dish_id, title, poster_path) = row?;
            if let Some(d) = dish_map.get(dish_id.as_str()) {
                list.push(PosterItem {
                    id,
                    dish_id,
                    dish_name: d.name.clone(),
                    title,
                    poster_path,
                    dish_image_path: d.image_path.clone(),
                    cook_count: d.cook_total,
                    is_auto: false,
                });
            }
        }
        list
    };

    if posters.is_empty() {
        let mut candidates: Vec<&DishItem> = active_dishes
            .iter()
            .copied()
            .filter(|d| d.cook_recent90 > 0)
            .collect();
        if candidates.is_empty() {
            candidates = active_dishes
                .iter()
                .copied()
                .filter(|d| d.cook_total > 0)
                .collect();
        }
        candidates.sort_by(|a, b| {
            b.cook_recent90
                .cmp(&a.cook_recent90)
                .then_with(|| b.cook_total.cmp(&a.cook_total))
                .then_with(|| a.name.cmp(&b.name))
        });
        for d in candidates.into_iter().take(5) {
            posters.push(PosterItem {
                id: format!("auto-{}", d.id),
                dish_id: d.id.clone(),
                dish_name: d.name.clone(),
                title: None,
                poster_path: None,
                dish_image_path: d.image_path.clone(),
                cook_count: d.cook_total,
                is_auto: true,
            });
        }
    }

    Ok(Json(MenuResponse {
        categories,
        dishes,
        posters,
        top_dishes,
        everyday_fallback_all,
    }))
}

#[derive(Default)]
struct DishFormFields {
    name: Option<String>,
    description: Option<String>,
    tags: Vec<String>,
    tags_provided: bool,
    category: Option<String>,
    subcategory: Option<String>,
    pinned: Option<bool>,
    remove_image: bool,
    image_bytes: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DishJsonInput {
    name: Option<String>,
    description: Option<String>,
    tags: Option<JsonValue>,
    category: Option<String>,
    subcategory: Option<String>,
    pinned: Option<bool>,
    remove_image: Option<bool>,
}

fn parse_tags_from_str(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.starts_with('[') {
        if let Ok(arr) = serde_json::from_str::<Vec<String>>(trimmed) {
            return normalize_tags(arr);
        }
    }
    let parts = trimmed
        .split(|c: char| c == ',' || c == '，' || c == '、' || c.is_whitespace())
        .map(|s| s.to_string())
        .collect();
    normalize_tags(parts)
}

fn parse_tags_from_json(val: &JsonValue) -> Vec<String> {
    match val {
        JsonValue::Array(arr) => normalize_tags(
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect(),
        ),
        JsonValue::String(s) => parse_tags_from_str(s),
        _ => Vec::new(),
    }
}

fn normalize_tags(raw: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for t in raw {
        let clean: String = t.trim().chars().take(12).collect();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            out.push(clean);
            if out.len() >= 6 {
                break;
            }
        }
    }
    out
}

async fn parse_dish_request(state: &Arc<AppState>, req: Request) -> AppResult<DishFormFields> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = DishFormFields::default();
    if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "name" => out.name = Some(field.text().await?),
                "description" => out.description = Some(field.text().await?),
                "tags" => {
                    let s = field.text().await?;
                    out.tags = parse_tags_from_str(&s);
                    out.tags_provided = true;
                }
                "category" => out.category = Some(field.text().await?),
                "subcategory" => out.subcategory = Some(field.text().await?),
                "pinned" => {
                    let s = field.text().await?;
                    out.pinned = Some(s == "1" || s.eq_ignore_ascii_case("true") || s == "on");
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
        let parsed: DishJsonInput = serde_json::from_slice(&bytes)?;
        out.name = parsed.name;
        out.description = parsed.description;
        if let Some(t) = parsed.tags {
            out.tags = parse_tags_from_json(&t);
            out.tags_provided = true;
        }
        out.category = parsed.category;
        out.subcategory = parsed.subcategory;
        out.pinned = parsed.pinned;
        out.remove_image = parsed.remove_image.unwrap_or(false);
    }
    Ok(out)
}

fn sanitize_category_pair(
    conn: &Connection,
    cat: Option<&str>,
    subcat: Option<&str>,
) -> AppResult<(Option<String>, Option<String>)> {
    let cat_clean = cat.map(str::trim).filter(|s| !s.is_empty());
    let valid_cat = if let Some(cid) = cat_clean {
        let ok: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM dish_categories WHERE id = ?1 AND parent_id IS NULL)",
            params![cid],
            |r| r.get(0),
        )?;
        if ok {
            Some(cid.to_string())
        } else {
            None
        }
    } else {
        None
    };

    let sub_clean = subcat.map(str::trim).filter(|s| !s.is_empty());
    let valid_sub = match (&valid_cat, sub_clean) {
        (Some(parent), Some(sid)) => {
            let ok: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM dish_categories WHERE id = ?1 AND parent_id = ?2)",
                params![sid, parent],
                |r| r.get(0),
            )?;
            if ok {
                Some(sid.to_string())
            } else {
                None
            }
        }
        _ => None,
    };

    Ok((valid_cat, valid_sub))
}

pub async fn create_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    req: Request,
) -> AppResult<Response> {
    principal.require_scope("write:dishes:create")?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let form = parse_dish_request(&state, req).await?;
    let name: String = form
        .name
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(30)
        .collect();
    if name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Dish name is required",
        ));
    }

    let description = form
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>());
    let tags_json = serde_json::to_string(&form.tags)?;
    let pinned = i64::from(form.pinned.unwrap_or(false));

    let image_path = if let Some(raw) = form.image_bytes {
        let webp = process_standard_image(&raw)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        Some(put_file(&state, "dishes", &fname, webp, "image/webp").await?)
    } else {
        None
    };

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    let dish_res: AppResult<(DishItem, String)> = (|| {
        let conn = state.db.get()?;
        let (cat, subcat) =
            sanitize_category_pair(&conn, form.category.as_deref(), form.subcategory.as_deref())?;
        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);

        conn.execute(
            "INSERT INTO dishes (id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9, ?10)",
            params![id, name, description, image_path, tags_json, cat, subcat, pinned, me.id, now],
        )?;

        let dish = load_dishes_hydrated(&conn, &me.id, me.is_admin, &today, true, Some(&id))?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::internal("Created dish not found"))?;
        let body_str = serde_json::to_string(&serde_json::json!({ "dish": dish }))?;

        record_audit_log(
            &conn,
            &principal,
            "dish.create",
            "dish",
            Some(&dish.id),
            &format!("新增菜品 {}", dish.name),
        );
        if let Some(ref key) = idem_key {
            save_idempotency(
                &conn,
                key,
                &principal,
                "POST",
                "/api/v1/dishes",
                201,
                &body_str,
            )?;
        }

        Ok((dish, body_str))
    })();

    let (_dish, body_str) = match dish_res {
        Ok(v) => v,
        Err(e) => {
            remove_file(&state, image_path.as_deref()).await;
            return Err(e);
        }
    };

    Ok(idempotent_json_response(201, body_str, false))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDishEntry {
    pub name: String,
    pub description: Option<String>,
    pub tags: Option<JsonValue>,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDishesInput {
    pub dishes: Vec<BatchDishEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateResult {
    pub created: usize,
    pub skipped: usize,
    pub ids: Vec<String>,
}

pub fn batch_create_dishes_core(
    conn: &mut Connection,
    user_id: &str,
    dishes: Vec<BatchDishEntry>,
) -> AppResult<BatchCreateResult> {
    if dishes.len() > 500 {
        return Err(AppError::bad_request(
            "BATCH_TOO_LARGE",
            "Maximum 500 dishes per batch import",
        ));
    }

    let mut existing_names: HashSet<String> = {
        let mut stmt = conn.prepare("SELECT name FROM dishes")?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .map(|n| n.trim().to_lowercase())
            .collect()
    };

    let tx = conn.transaction()?;
    let now = now_sec();
    let mut created = 0usize;
    let mut skipped = 0usize;
    let mut ids = Vec::new();

    for entry in dishes {
        let name: String = entry.name.trim().chars().take(30).collect();
        if name.is_empty() {
            skipped += 1;
            continue;
        }
        let lower = name.to_lowercase();
        if !existing_names.insert(lower) {
            skipped += 1;
            continue;
        }

        let desc = entry
            .description
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(200).collect::<String>());
        let tags = entry
            .tags
            .as_ref()
            .map(parse_tags_from_json)
            .unwrap_or_default();
        let tags_json = serde_json::to_string(&tags)?;
        let (cat, subcat) =
            sanitize_category_pair(&tx, entry.category.as_deref(), entry.subcategory.as_deref())?;
        let pinned = i64::from(entry.pinned.unwrap_or(false));
        let id = Uuid::new_v4().to_string();

        tx.execute(
            "INSERT INTO dishes (id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at)
             VALUES (?1, ?2, ?3, NULL, ?4, 'active', ?5, ?6, ?7, ?8, ?9)",
            params![id, name, desc, tags_json, cat, subcat, pinned, user_id, now],
        )?;
        ids.push(id);
        created += 1;
    }

    tx.commit()?;
    Ok(BatchCreateResult {
        created,
        skipped,
        ids,
    })
}

pub async fn batch_create_dishes(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Json(input): Json<BatchDishesInput>,
) -> AppResult<Response> {
    principal.require_scope("write:dishes:create")?;
    let me = &principal.user;
    let mut conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let result = batch_create_dishes_core(&mut conn, &me.id, input.dishes)?;
    let body_str = serde_json::to_string(&result)?;

    record_audit_log(
        &conn,
        &principal,
        "dish.batch_create",
        "dish",
        result.ids.first().map(String::as_str),
        &format!("批量导入菜品: 新增 {} 道, 跳过 {} 道", result.created, result.skipped),
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "POST",
            "/api/v1/dishes/batch",
            200,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(200, body_str, false))
}

pub async fn update_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:dishes:edit")?;
    let me = &principal.user;
    let form = parse_dish_request(&state, req).await?;

    let (old_owner, old_image, old_name, old_desc, old_tags, old_cat, old_sub, old_pinned) = {
        let conn = state.db.get()?;
        let row: Option<(
            Option<String>,
            Option<String>,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            i64,
        )> = conn
            .query_row(
                "SELECT created_by, image_path, name, description, tags, category, subcategory, pinned
                 FROM dishes WHERE id = ?1",
                params![id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                    ))
                },
            )
            .optional()?;
        row.ok_or_else(|| AppError::not_found("DISH_NOT_FOUND", "Dish not found"))?
    };

    if !me.is_admin && old_owner.as_deref() != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only creator or admin can edit this dish",
        ));
    }

    let name: String = match form.name {
        Some(raw) => {
            let trimmed: String = raw.trim().chars().take(30).collect();
            if trimmed.is_empty() {
                return Err(AppError::bad_request(
                    "INVALID_NAME",
                    "Dish name cannot be empty",
                ));
            }
            trimmed
        }
        None => old_name,
    };

    let description = match form.description {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(200).collect::<String>())
            }
        }
        None => old_desc,
    };

    let tags_json = if form.tags_provided {
        serde_json::to_string(&form.tags)?
    } else {
        old_tags.unwrap_or_else(|| "[]".to_string())
    };
    let pinned = form.pinned.map(i64::from).unwrap_or(old_pinned);

    let mut new_image = old_image.clone();
    let mut replace_old = false;
    if let Some(raw_img) = form.image_bytes {
        let webp = process_standard_image(&raw_img)?;
        let fname = format!("{}.webp", Uuid::new_v4());
        let saved = put_file(&state, "dishes", &fname, webp, "image/webp").await?;
        new_image = Some(saved);
        replace_old = true;
    } else if form.remove_image {
        new_image = None;
        replace_old = true;
    }

    let dish = {
        let conn = state.db.get()?;
        let cat_input = form.category.as_deref().or(old_cat.as_deref());
        let sub_input = if form.category.is_some() || form.subcategory.is_some() {
            form.subcategory.as_deref()
        } else {
            old_sub.as_deref()
        };
        let (cat, subcat) = sanitize_category_pair(&conn, cat_input, sub_input)?;

        conn.execute(
            "UPDATE dishes
             SET name = ?1, description = ?2, image_path = ?3, tags = ?4, category = ?5, subcategory = ?6, pinned = ?7
             WHERE id = ?8",
            params![name, description, new_image, tags_json, cat, subcat, pinned, id],
        )?;

        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);
        let dish = load_dishes_hydrated(&conn, &me.id, me.is_admin, &today, true, Some(&id))?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::not_found("DISH_NOT_FOUND", "Dish not found"))?;
        record_audit_log(
            &conn,
            &principal,
            "dish.update",
            "dish",
            Some(&dish.id),
            &format!("编辑菜品 {}", dish.name),
        );
        dish
    };

    if replace_old && old_image != new_image {
        remove_file(&state, old_image.as_deref()).await;
    }

    Ok(Json(serde_json::json!({ "dish": dish })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DishStatusInput {
    pub status: String,
}

pub async fn set_dish_status(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<DishStatusInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:dishes:edit")?;
    let me = &principal.user;
    if !matches!(input.status.as_str(), "active" | "archived") {
        return Err(AppError::bad_request(
            "INVALID_STATUS",
            "Status must be active or archived",
        ));
    }
    let conn = state.db.get()?;
    let owner: Option<Option<String>> = conn
        .query_row("SELECT created_by FROM dishes WHERE id = ?1", params![id], |r| {
            r.get(0)
        })
        .optional()?;
    let Some(owner) = owner else {
        return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
    };
    if !me.is_admin && owner.as_deref() != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only creator or admin can change dish status",
        ));
    }
    conn.execute(
        "UPDATE dishes SET status = ?1 WHERE id = ?2",
        params![input.status, id],
    )?;
    record_audit_log(
        &conn,
        &principal,
        "dish.status",
        "dish",
        Some(&id),
        &format!("更新菜品状态为 {}", input.status),
    );
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let (dish_img, poster_paths) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, Option<String>, i64)> = conn
            .query_row(
                "SELECT created_by, image_path, created_at FROM dishes WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((owner, img, created_at)) = row else {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        };
        principal.require_delete_permission(owner.as_deref(), created_at, "dish")?;

        let posters: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT poster_path FROM menu_features WHERE dish_id = ?1 AND poster_path IS NOT NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        conn.execute("DELETE FROM dishes WHERE id = ?1", params![id])?;
        record_audit_log(
            &conn,
            &principal,
            "dish.delete",
            "dish",
            Some(&id),
            "删除菜品",
        );
        (img, posters)
    };

    remove_file(&state, dish_img.as_deref()).await;
    for p in poster_paths {
        remove_file(&state, Some(&p)).await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CookLogInput {
    pub date: Option<String>,
}

pub async fn create_cook_log(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(dish_id): Path<String>,
    body: Option<Json<CookLogInput>>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:duties")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1)",
        params![dish_id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
    }

    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let date = body
        .and_then(|Json(b)| b.date)
        .filter(|d| is_valid_date(d))
        .unwrap_or(today);

    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO dish_cook_logs (id, dish_id, user_id, date, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, dish_id, me.id, date, now_sec()],
    )?;
    record_audit_log(
        &conn,
        &principal,
        "cook_log.create",
        "cook_log",
        Some(&id),
        &format!("记录做菜打卡 ({date})"),
    );

    Ok(Json(serde_json::json!({ "id": id, "date": date })))
}

pub async fn delete_cook_log(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    let row: Option<(Option<String>, i64)> = conn
        .query_row(
            "SELECT user_id, created_at FROM dish_cook_logs WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((owner, created_at)) = row else {
        return Err(AppError::not_found("COOK_LOG_NOT_FOUND", "Cook log not found"));
    };
    principal.require_delete_permission(owner.as_deref(), created_at, "cook log")?;
    conn.execute("DELETE FROM dish_cook_logs WHERE id = ?1", params![id])?;
    record_audit_log(
        &conn,
        &principal,
        "cook_log.delete",
        "cook_log",
        Some(&id),
        "删除做菜打卡",
    );
    Ok(Json(serde_json::json!({ "ok": true })))
}
