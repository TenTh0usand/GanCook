use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, ScopedAuth,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::media::process_dish_or_svg_image;
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{add_days, is_valid_date, now_sec, today_local};
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Path, Query, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkCategoryItem {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub badge: Option<String>,
    pub sort: i64,
    pub created_at: i64,
    pub drink_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkItem {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub recipe_md: Option<String>,
    pub image_path: Option<String>,
    pub tags: Vec<String>,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub temp_options: Vec<String>,
    pub sugar_options: Vec<String>,
    pub default_temp: Option<String>,
    pub default_sugar: Option<String>,
    pub status: String,
    pub pinned: bool,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub order_total: usize,
    pub order_recent90: usize,
    pub is_new: bool,
    pub can_edit: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkOrderItem {
    pub id: String,
    pub drink_id: String,
    pub drink_name: String,
    pub drink_image_path: Option<String>,
    pub user_id: String,
    pub user_name: String,
    pub user_avatar_path: Option<String>,
    pub maker_id: Option<String>,
    pub maker_name: Option<String>,
    pub meal_id: Option<String>,
    pub date: String,
    pub temp: Option<String>,
    pub sugar: Option<String>,
    pub note: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub can_edit: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinksListResponse {
    pub today: String,
    pub categories: Vec<DrinkCategoryItem>,
    pub drinks: Vec<DrinkItem>,
    pub recent_orders: Vec<DrinkOrderItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkOrdersResponse {
    pub today: String,
    pub orders: Vec<DrinkOrderItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDrinksQuery {
    pub include_archived: Option<String>,
    pub category: Option<String>,
    pub q: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDrinkOrdersQuery {
    pub date: Option<String>,
    pub meal_id: Option<String>,
    pub status: Option<String>,
    pub limit: Option<usize>,
}

fn parse_string_list(raw: Option<&str>, default_vals: &[&str]) -> Vec<String> {
    let Some(s) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return default_vals.iter().map(|v| (*v).to_string()).collect();
    };
    if s.starts_with('[') {
        if let Ok(arr) = serde_json::from_str::<Vec<String>>(s) {
            return normalize_short_list(arr, 12, 10);
        }
    }
    let parts = s
        .split(|c: char| c == ',' || c == '，' || c == '、' || c.is_whitespace())
        .map(ToString::to_string)
        .collect();
    normalize_short_list(parts, 12, 10)
}

fn parse_json_string_list(val: &JsonValue, max_chars: usize, max_items: usize) -> Vec<String> {
    match val {
        JsonValue::Array(arr) => normalize_short_list(
            arr.iter()
                .filter_map(|v| v.as_str().map(ToString::to_string))
                .collect(),
            max_chars,
            max_items,
        ),
        JsonValue::String(s) => {
            let parts = s
                .split(|c: char| c == ',' || c == '，' || c == '、' || c.is_whitespace())
                .map(ToString::to_string)
                .collect();
            normalize_short_list(parts, max_chars, max_items)
        }
        _ => Vec::new(),
    }
}

fn normalize_short_list(raw: Vec<String>, max_chars: usize, max_items: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let clean: String = item.trim().chars().take(max_chars).collect();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            out.push(clean);
            if out.len() >= max_items {
                break;
            }
        }
    }
    out
}

pub fn load_drink_categories(conn: &Connection) -> AppResult<Vec<DrinkCategoryItem>> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(NULLIF(category, ''), 'other'), subcategory FROM drinks WHERE status = 'active'",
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
         FROM drink_categories
         ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END,
                  CASE WHEN id = 'other' THEN 999999 ELSE sort END,
                  created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let drink_count = counts.get(&id).copied().unwrap_or(0);
            Ok(DrinkCategoryItem {
                id,
                name: r.get(1)?,
                parent_id: r.get(2)?,
                badge: r.get(3)?,
                sort: r.get(4)?,
                created_at: r.get(5)?,
                drink_count,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn compute_drink_order_stats(
    conn: &Connection,
    cutoff_90: &str,
) -> AppResult<HashMap<String, (usize, usize)>> {
    let mut stats: HashMap<String, (usize, usize)> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT drink_id, date FROM drink_orders WHERE status != 'cancelled'",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (did, date) = row?;
        let e = stats.entry(did).or_insert((0, 0));
        e.0 += 1;
        if date.as_str() >= cutoff_90 {
            e.1 += 1;
        }
    }
    Ok(stats)
}

pub fn load_drinks_hydrated(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    today: &str,
    include_archived: bool,
    single_id: Option<&str>,
) -> AppResult<Vec<DrinkItem>> {
    let cutoff_90 = add_days(today, -90).unwrap_or_else(|| "1970-01-01".to_string());
    let stats = compute_drink_order_stats(conn, &cutoff_90)?;
    let new_cutoff = now_sec() - 14 * 86400;

    let sql = if single_id.is_some() {
        "SELECT id, name, description, recipe_md, image_path, tags, category, subcategory,
                temp_options, sugar_options, default_temp, default_sugar, status, pinned,
                created_by, created_at, updated_at
         FROM drinks WHERE id = ?1"
    } else if include_archived {
        "SELECT id, name, description, recipe_md, image_path, tags, category, subcategory,
                temp_options, sugar_options, default_temp, default_sugar, status, pinned,
                created_by, created_at, updated_at
         FROM drinks ORDER BY pinned DESC, created_at DESC"
    } else {
        "SELECT id, name, description, recipe_md, image_path, tags, category, subcategory,
                temp_options, sugar_options, default_temp, default_sugar, status, pinned,
                created_by, created_at, updated_at
         FROM drinks WHERE status = 'active' ORDER BY pinned DESC, created_at DESC"
    };

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DrinkItem> {
        let id: String = r.get(0)?;
        let tags_raw: Option<String> = r.get(5)?;
        let tags: Vec<String> = tags_raw
            .as_deref()
            .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
            .unwrap_or_default();
        let temp_raw: Option<String> = r.get(8)?;
        let sugar_raw: Option<String> = r.get(9)?;
        let created_by: Option<String> = r.get(14)?;
        let created_at: i64 = r.get(15)?;
        let (order_total, order_recent90) = stats.get(&id).copied().unwrap_or((0, 0));
        let can_edit = me_is_admin || created_by.as_deref() == Some(me_id);
        Ok(DrinkItem {
            id,
            name: r.get(1)?,
            description: r.get(2)?,
            recipe_md: r.get(3)?,
            image_path: r.get(4)?,
            tags,
            category: r.get(6)?,
            subcategory: r.get(7)?,
            temp_options: parse_string_list(temp_raw.as_deref(), &["ice", "hot"]),
            sugar_options: parse_string_list(sugar_raw.as_deref(), &["none", "half", "standard"]),
            default_temp: r.get(10)?,
            default_sugar: r.get(11)?,
            status: r.get(12)?,
            pinned: r.get::<_, i64>(13)? != 0,
            created_by,
            created_at,
            updated_at: r.get(16)?,
            order_total,
            order_recent90,
            is_new: created_at >= new_cutoff,
            can_edit,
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
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.order_total.cmp(&a.order_total))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(items)
}

pub fn load_drink_orders(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    date_filter: Option<&str>,
    meal_id_filter: Option<&str>,
    status_filter: Option<&str>,
    limit: usize,
) -> AppResult<Vec<DrinkOrderItem>> {
    let mut stmt = conn.prepare(
        "SELECT o.id, o.drink_id, d.name, d.image_path, o.user_id, u.name, u.avatar_path,
                o.maker_id, m.name, o.meal_id, o.date, o.temp, o.sugar, o.note, o.status, o.created_at
         FROM drink_orders o
         INNER JOIN drinks d ON d.id = o.drink_id
         INNER JOIN users u ON u.id = o.user_id
         LEFT JOIN users m ON m.id = o.maker_id
         ORDER BY o.date DESC, o.created_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        let uid: String = r.get(4)?;
        let maker_id: Option<String> = r.get(7)?;
        let can_edit = me_is_admin || uid == me_id;
        let can_delete = me_is_admin || uid == me_id;
        Ok(DrinkOrderItem {
            id: r.get(0)?,
            drink_id: r.get(1)?,
            drink_name: r.get(2)?,
            drink_image_path: r.get(3)?,
            user_id: uid,
            user_name: r.get(5)?,
            user_avatar_path: r.get(6)?,
            maker_id,
            maker_name: r.get(8)?,
            meal_id: r.get(9)?,
            date: r.get(10)?,
            temp: r.get(11)?,
            sugar: r.get(12)?,
            note: r.get(13)?,
            status: r.get(14)?,
            created_at: r.get(15)?,
            can_edit,
            can_delete,
        })
    })?;

    let mut out = Vec::new();
    for row in rows {
        let item = row?;
        if let Some(d) = date_filter {
            if item.date != d {
                continue;
            }
        }
        if let Some(mid) = meal_id_filter {
            if item.meal_id.as_deref() != Some(mid) {
                continue;
            }
        }
        if let Some(st) = status_filter {
            if item.status != st {
                continue;
            }
        }
        out.push(item);
        if out.len() >= limit {
            break;
        }
    }
    Ok(out)
}

pub fn list_drinks_core(
    conn: &Connection,
    default_tz: &str,
    me_id: &str,
    me_is_admin: bool,
    include_archived: bool,
    category_filter: Option<&str>,
    query_filter: Option<&str>,
) -> AppResult<DrinksListResponse> {
    let settings = get_family_settings(conn, default_tz)?;
    let today = today_local(&settings.timezone);
    let categories = load_drink_categories(conn)?;
    let mut drinks = load_drinks_hydrated(conn, me_id, me_is_admin, &today, include_archived, None)?;

    if let Some(cat) = category_filter.map(str::trim).filter(|s| !s.is_empty()) {
        let needle = cat.to_lowercase();
        let cat_ids: HashSet<String> = categories
            .iter()
            .filter(|c| {
                c.id.to_lowercase() == needle || c.name.to_lowercase().contains(&needle)
            })
            .map(|c| c.id.to_lowercase())
            .collect();
        drinks.retain(|d| {
            d.category
                .as_deref()
                .is_some_and(|c| c.to_lowercase() == needle || cat_ids.contains(&c.to_lowercase()))
                || d.subcategory
                    .as_deref()
                    .is_some_and(|s| s.to_lowercase() == needle || cat_ids.contains(&s.to_lowercase()))
        });
    }

    if let Some(q) = query_filter.map(str::trim).filter(|s| !s.is_empty()) {
        let needle = q.to_lowercase();
        drinks.retain(|d| {
            d.name.to_lowercase().contains(&needle)
                || d.description
                    .as_deref()
                    .is_some_and(|s| s.to_lowercase().contains(&needle))
                || d.tags.iter().any(|t| t.to_lowercase().contains(&needle))
        });
    }

    let recent_orders = load_drink_orders(conn, me_id, me_is_admin, None, None, None, 20)?;
    Ok(DrinksListResponse {
        today,
        categories,
        drinks,
        recent_orders,
    })
}

pub async fn list_drinks(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ListDrinksQuery>,
) -> AppResult<Json<DrinksListResponse>> {
    principal.require_scope("read:drinks")?;
    let conn = state.db.get()?;
    let include_archived = q.include_archived.as_deref() == Some("1");
    let resp = list_drinks_core(
        &conn,
        &state.config.default_tz,
        &principal.user.id,
        principal.user.is_admin,
        include_archived,
        q.category.as_deref(),
        q.q.as_deref(),
    )?;
    Ok(Json(resp))
}

#[derive(Default)]
struct DrinkFormFields {
    name: Option<String>,
    description: Option<String>,
    recipe_md: Option<String>,
    tags: Vec<String>,
    tags_provided: bool,
    category: Option<String>,
    subcategory: Option<String>,
    temp_options: Vec<String>,
    temp_options_provided: bool,
    sugar_options: Vec<String>,
    sugar_options_provided: bool,
    default_temp: Option<String>,
    default_sugar: Option<String>,
    pinned: Option<bool>,
    remove_image: bool,
    image_bytes: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DrinkJsonInput {
    name: Option<String>,
    description: Option<String>,
    recipe_md: Option<String>,
    tags: Option<JsonValue>,
    category: Option<String>,
    subcategory: Option<String>,
    temp_options: Option<JsonValue>,
    sugar_options: Option<JsonValue>,
    default_temp: Option<String>,
    default_sugar: Option<String>,
    pinned: Option<bool>,
    remove_image: Option<bool>,
    svg_image: Option<String>,
    image_base64: Option<String>,
}

fn decode_optional_inline_image(
    svg_image: Option<String>,
    image_base64: Option<String>,
) -> AppResult<Option<Vec<u8>>> {
    if let Some(svg) = svg_image.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return Ok(Some(svg.into_bytes()));
    }
    if let Some(b64) = image_base64
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        let stripped = b64
            .split_once("base64,")
            .map(|(_, rest)| rest)
            .unwrap_or(&b64);
        let bytes = BASE64_STD
            .decode(stripped)
            .map_err(|_| AppError::bad_request("BAD_IMAGE", "Invalid imageBase64 payload"))?;
        return Ok(Some(bytes));
    }
    Ok(None)
}

async fn parse_drink_request(state: &Arc<AppState>, req: Request) -> AppResult<DrinkFormFields> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = DrinkFormFields::default();
    if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "name" => out.name = Some(field.text().await?),
                "description" => out.description = Some(field.text().await?),
                "recipeMd" => out.recipe_md = Some(field.text().await?),
                "tags" => {
                    let s = field.text().await?;
                    out.tags = parse_string_list(Some(&s), &[]);
                    out.tags_provided = true;
                }
                "category" => out.category = Some(field.text().await?),
                "subcategory" => out.subcategory = Some(field.text().await?),
                "tempOptions" => {
                    let s = field.text().await?;
                    out.temp_options = parse_string_list(Some(&s), &["ice", "hot"]);
                    out.temp_options_provided = true;
                }
                "sugarOptions" => {
                    let s = field.text().await?;
                    out.sugar_options = parse_string_list(Some(&s), &["none", "half", "standard"]);
                    out.sugar_options_provided = true;
                }
                "defaultTemp" => out.default_temp = Some(field.text().await?),
                "defaultSugar" => out.default_sugar = Some(field.text().await?),
                "pinned" => {
                    let s = field.text().await?;
                    out.pinned = Some(s == "1" || s.eq_ignore_ascii_case("true") || s == "on");
                }
                "removeImage" => {
                    let s = field.text().await?;
                    out.remove_image = s == "1" || s.eq_ignore_ascii_case("true");
                }
                "svgImage" => {
                    let s = field.text().await?;
                    if !s.trim().is_empty() {
                        out.image_bytes = Some(s.into_bytes());
                    }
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
        let parsed: DrinkJsonInput = serde_json::from_slice(&bytes)?;
        out.name = parsed.name;
        out.description = parsed.description;
        out.recipe_md = parsed.recipe_md;
        if let Some(t) = parsed.tags {
            out.tags = parse_json_string_list(&t, 12, 6);
            out.tags_provided = true;
        }
        out.category = parsed.category;
        out.subcategory = parsed.subcategory;
        if let Some(to) = parsed.temp_options {
            out.temp_options = parse_json_string_list(&to, 16, 8);
            out.temp_options_provided = true;
        }
        if let Some(so) = parsed.sugar_options {
            out.sugar_options = parse_json_string_list(&so, 16, 8);
            out.sugar_options_provided = true;
        }
        out.default_temp = parsed.default_temp;
        out.default_sugar = parsed.default_sugar;
        out.pinned = parsed.pinned;
        out.remove_image = parsed.remove_image.unwrap_or(false);
        out.image_bytes = decode_optional_inline_image(parsed.svg_image, parsed.image_base64)?;
    }
    Ok(out)
}

fn sanitize_drink_category(
    conn: &Connection,
    cat: Option<&str>,
    subcat: Option<&str>,
) -> AppResult<(Option<String>, Option<String>)> {
    let cat_clean = cat.map(str::trim).filter(|s| !s.is_empty());
    let valid_cat = if let Some(cid) = cat_clean {
        let ok: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM drink_categories WHERE id = ?1 AND parent_id IS NULL)",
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
                "SELECT EXISTS(SELECT 1 FROM drink_categories WHERE id = ?1 AND parent_id = ?2)",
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

pub async fn create_drink(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    req: Request,
) -> AppResult<Response> {
    principal.require_scope("write:drinks")?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let form = parse_drink_request(&state, req).await?;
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
            "Drink name is required",
        ));
    }

    let description = form
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>());
    let recipe_md = form
        .recipe_md
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(20_000).collect::<String>());
    let tags_json = serde_json::to_string(&form.tags)?;
    let temp_opts = if form.temp_options_provided && !form.temp_options.is_empty() {
        form.temp_options
    } else {
        vec!["ice".to_string(), "hot".to_string()]
    };
    let sugar_opts = if form.sugar_options_provided && !form.sugar_options.is_empty() {
        form.sugar_options
    } else {
        vec![
            "none".to_string(),
            "half".to_string(),
            "standard".to_string(),
        ]
    };
    let temp_json = serde_json::to_string(&temp_opts)?;
    let sugar_json = serde_json::to_string(&sugar_opts)?;
    let default_temp = form
        .default_temp
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(16).collect::<String>());
    let default_sugar = form
        .default_sugar
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(16).collect::<String>());
    let pinned = i64::from(form.pinned.unwrap_or(false));

    let image_path = if let Some(raw) = form.image_bytes {
        let processed = process_dish_or_svg_image(&raw)?;
        let fname = format!("{}.{}", Uuid::new_v4(), processed.ext);
        Some(put_file(&state, "drinks", &fname, processed.bytes, processed.content_type).await?)
    } else {
        None
    };

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    let res: AppResult<String> = (|| {
        let conn = state.db.get()?;
        let (cat, subcat) =
            sanitize_drink_category(&conn, form.category.as_deref(), form.subcategory.as_deref())?;
        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);

        conn.execute(
            "INSERT INTO drinks
             (id, name, description, recipe_md, image_path, tags, category, subcategory,
              temp_options, sugar_options, default_temp, default_sugar, status, pinned,
              created_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'active', ?13, ?14, ?15, ?16)",
            params![
                id,
                name,
                description,
                recipe_md,
                image_path,
                tags_json,
                cat,
                subcat,
                temp_json,
                sugar_json,
                default_temp,
                default_sugar,
                pinned,
                me.id,
                now,
                now
            ],
        )?;

        let drink = load_drinks_hydrated(&conn, &me.id, me.is_admin, &today, true, Some(&id))?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::internal("Created drink not found"))?;
        let body_str = serde_json::to_string(&serde_json::json!({ "drink": drink }))?;

        record_audit_log(
            &conn,
            &principal,
            "drink.create",
            "drink",
            Some(&drink.id),
            &format!("新增饮品 {}", drink.name),
        );
        if let Some(ref key) = idem_key {
            save_idempotency(
                &conn,
                key,
                &principal,
                "POST",
                "/api/v1/drinks",
                201,
                &body_str,
            )?;
        }
        Ok(body_str)
    })();

    let body_str = match res {
        Ok(b) => b,
        Err(e) => {
            remove_file(&state, image_path.as_deref()).await;
            return Err(e);
        }
    };

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn update_drink(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:drinks")?;
    let me = &principal.user;
    let form = parse_drink_request(&state, req).await?;

    let existing = {
        let conn = state.db.get()?;
        conn.query_row(
            "SELECT created_by, image_path, name, description, recipe_md, tags, category, subcategory,
                    temp_options, sugar_options, default_temp, default_sugar, pinned
             FROM drinks WHERE id = ?1",
            params![id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<String>>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, i64>(12)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("DRINK_NOT_FOUND", "Drink not found"))?
    };

    let (
        old_owner,
        old_image,
        old_name,
        old_desc,
        old_recipe,
        old_tags,
        old_cat,
        old_sub,
        old_temp_opts,
        old_sugar_opts,
        old_def_temp,
        old_def_sugar,
        old_pinned,
    ) = existing;

    if !me.is_admin && old_owner.as_deref() != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only creator or admin can edit this drink",
        ));
    }

    let name = match form.name {
        Some(raw) => {
            let trimmed: String = raw.trim().chars().take(30).collect();
            if trimmed.is_empty() {
                return Err(AppError::bad_request(
                    "INVALID_NAME",
                    "Drink name cannot be empty",
                ));
            }
            trimmed
        }
        None => old_name,
    };
    let description = match form.description {
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(200).collect::<String>())
            }
        }
        None => old_desc,
    };
    let recipe_md = match form.recipe_md {
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(20_000).collect::<String>())
            }
        }
        None => old_recipe,
    };
    let tags_json = if form.tags_provided {
        serde_json::to_string(&form.tags)?
    } else {
        old_tags.unwrap_or_else(|| "[]".to_string())
    };
    let temp_json = if form.temp_options_provided {
        serde_json::to_string(&form.temp_options)?
    } else {
        old_temp_opts.unwrap_or_else(|| "[\"ice\",\"hot\"]".to_string())
    };
    let sugar_json = if form.sugar_options_provided {
        serde_json::to_string(&form.sugar_options)?
    } else {
        old_sugar_opts.unwrap_or_else(|| "[\"none\",\"half\",\"standard\"]".to_string())
    };
    let default_temp = match form.default_temp {
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(16).collect::<String>())
            }
        }
        None => old_def_temp,
    };
    let default_sugar = match form.default_sugar {
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(16).collect::<String>())
            }
        }
        None => old_def_sugar,
    };
    let pinned = form.pinned.map(i64::from).unwrap_or(old_pinned);

    let mut new_image = old_image.clone();
    let mut replace_old = false;
    if let Some(raw_img) = form.image_bytes {
        let processed = process_dish_or_svg_image(&raw_img)?;
        let fname = format!("{}.{}", Uuid::new_v4(), processed.ext);
        let saved = put_file(&state, "drinks", &fname, processed.bytes, processed.content_type).await?;
        new_image = Some(saved);
        replace_old = true;
    } else if form.remove_image {
        new_image = None;
        replace_old = true;
    }

    let drink = {
        let conn = state.db.get()?;
        let cat_input = form.category.as_deref().or(old_cat.as_deref());
        let sub_input = if form.category.is_some() || form.subcategory.is_some() {
            form.subcategory.as_deref()
        } else {
            old_sub.as_deref()
        };
        let (cat, subcat) = sanitize_drink_category(&conn, cat_input, sub_input)?;

        conn.execute(
            "UPDATE drinks
             SET name = ?1, description = ?2, recipe_md = ?3, image_path = ?4, tags = ?5,
                 category = ?6, subcategory = ?7, temp_options = ?8, sugar_options = ?9,
                 default_temp = ?10, default_sugar = ?11, pinned = ?12, updated_at = ?13
             WHERE id = ?14",
            params![
                name,
                description,
                recipe_md,
                new_image,
                tags_json,
                cat,
                subcat,
                temp_json,
                sugar_json,
                default_temp,
                default_sugar,
                pinned,
                now_sec(),
                id
            ],
        )?;

        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);
        let drink = load_drinks_hydrated(&conn, &me.id, me.is_admin, &today, true, Some(&id))?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::not_found("DRINK_NOT_FOUND", "Drink not found"))?;
        record_audit_log(
            &conn,
            &principal,
            "drink.update",
            "drink",
            Some(&drink.id),
            &format!("编辑饮品 {}", drink.name),
        );
        drink
    };

    if replace_old && old_image != new_image {
        remove_file(&state, old_image.as_deref()).await;
    }

    Ok(Json(serde_json::json!({ "drink": drink })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkStatusInput {
    pub status: String,
}

pub async fn set_drink_status(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<DrinkStatusInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:drinks")?;
    let me = &principal.user;
    if !matches!(input.status.as_str(), "active" | "archived") {
        return Err(AppError::bad_request(
            "INVALID_STATUS",
            "Status must be active or archived",
        ));
    }
    let conn = state.db.get()?;
    let owner: Option<Option<String>> = conn
        .query_row("SELECT created_by FROM drinks WHERE id = ?1", params![id], |r| {
            r.get(0)
        })
        .optional()?;
    let Some(owner) = owner else {
        return Err(AppError::not_found("DRINK_NOT_FOUND", "Drink not found"));
    };
    if !me.is_admin && owner.as_deref() != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only creator or admin can change drink status",
        ));
    }
    conn.execute(
        "UPDATE drinks SET status = ?1, updated_at = ?2 WHERE id = ?3",
        params![input.status, now_sec(), id],
    )?;
    record_audit_log(
        &conn,
        &principal,
        "drink.status",
        "drink",
        Some(&id),
        &format!("更新饮品状态为 {}", input.status),
    );
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_drink(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let img = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, Option<String>, i64)> = conn
            .query_row(
                "SELECT created_by, image_path, created_at FROM drinks WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((owner, img, created_at)) = row else {
            return Err(AppError::not_found("DRINK_NOT_FOUND", "Drink not found"));
        };
        principal.require_delete_permission(owner.as_deref(), created_at, "drink")?;
        conn.execute("DELETE FROM drinks WHERE id = ?1", params![id])?;
        record_audit_log(
            &conn,
            &principal,
            "drink.delete",
            "drink",
            Some(&id),
            "删除饮品",
        );
        img
    };

    remove_file(&state, img.as_deref()).await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Drink Orders ──

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDrinkOrderInput {
    pub drink_id: String,
    pub meal_id: Option<String>,
    pub date: Option<String>,
    pub temp: Option<String>,
    pub sugar: Option<String>,
    pub note: Option<String>,
    pub maker_id: Option<String>,
}

pub fn create_drink_order_core(
    conn: &Connection,
    default_tz: &str,
    me_id: &str,
    me_is_admin: bool,
    input: &CreateDrinkOrderInput,
) -> AppResult<DrinkOrderItem> {
    let drink_row: Option<(String, Option<String>, Option<String>, String)> = conn
        .query_row(
            "SELECT name, default_temp, default_sugar, status FROM drinks WHERE id = ?1",
            params![input.drink_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((_dname, def_temp, def_sugar, dstatus)) = drink_row else {
        return Err(AppError::not_found("DRINK_NOT_FOUND", "Drink not found"));
    };
    if dstatus != "active" {
        return Err(AppError::bad_request(
            "DRINK_ARCHIVED",
            "Cannot order an archived drink",
        ));
    }

    let meal_id = match input.meal_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(mid) => {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM meals WHERE id = ?1)",
                params![mid],
                |r| r.get(0),
            )?;
            if !exists {
                return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
            }
            Some(mid.to_string())
        }
        None => None,
    };

    let maker_id = match input
        .maker_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(uid) => {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE id = ?1)",
                params![uid],
                |r| r.get(0),
            )?;
            if exists {
                Some(uid.to_string())
            } else {
                None
            }
        }
        None => None,
    };

    let settings = get_family_settings(conn, default_tz)?;
    let date = input
        .date
        .as_deref()
        .filter(|d| is_valid_date(d))
        .map(ToString::to_string)
        .unwrap_or_else(|| today_local(&settings.timezone));

    let temp = input
        .temp
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(16).collect::<String>())
        .or(def_temp);
    let sugar = input
        .sugar
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(16).collect::<String>())
        .or(def_sugar);
    let note = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(120).collect::<String>());

    let id = Uuid::new_v4().to_string();
    let now = now_sec();
    conn.execute(
        "INSERT INTO drink_orders (id, drink_id, user_id, maker_id, meal_id, date, temp, sugar, note, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'ordered', ?10)",
        params![
            id,
            input.drink_id,
            me_id,
            maker_id,
            meal_id,
            date,
            temp,
            sugar,
            note,
            now
        ],
    )?;

    let orders = load_drink_orders(conn, me_id, me_is_admin, Some(&date), None, None, 50)?;
    orders
        .into_iter()
        .find(|o| o.id == id)
        .ok_or_else(|| AppError::internal("Created drink order not found"))
}

pub async fn list_drink_orders(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ListDrinkOrdersQuery>,
) -> AppResult<Json<DrinkOrdersResponse>> {
    principal.require_scope("read:drinks")?;
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let date_filter = q.date.as_deref().filter(|d| is_valid_date(d));
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let orders = load_drink_orders(
        &conn,
        &principal.user.id,
        principal.user.is_admin,
        date_filter,
        q.meal_id.as_deref().filter(|s| !s.trim().is_empty()),
        q.status.as_deref().filter(|s| !s.trim().is_empty()),
        limit,
    )?;
    Ok(Json(DrinkOrdersResponse { today, orders }))
}

pub async fn create_drink_order(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Json(input): Json<CreateDrinkOrderInput>,
) -> AppResult<Response> {
    principal.require_scope("write:drinks")?;
    let me = &principal.user;
    let conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let order = create_drink_order_core(&conn, &state.config.default_tz, &me.id, me.is_admin, &input)?;
    let body_str = serde_json::to_string(&serde_json::json!({ "order": order }))?;

    record_audit_log(
        &conn,
        &principal,
        "drink_order.create",
        "drink_order",
        Some(&order.id),
        &format!("点饮品 {}", order.drink_name),
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "POST",
            "/api/v1/drink-orders",
            201,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(201, body_str, false))
}

fn load_drink_order_by_id(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    order_id: &str,
) -> AppResult<Option<DrinkOrderItem>> {
    let row = conn
        .query_row(
            "SELECT o.id, o.drink_id, d.name, d.image_path, o.user_id, u.name, u.avatar_path,
                    o.maker_id, m.name, o.meal_id, o.date, o.temp, o.sugar, o.note, o.status, o.created_at
             FROM drink_orders o
             INNER JOIN drinks d ON d.id = o.drink_id
             INNER JOIN users u ON u.id = o.user_id
             LEFT JOIN users m ON m.id = o.maker_id
             WHERE o.id = ?1",
            params![order_id],
            |r| {
                let uid: String = r.get(4)?;
                let maker_id: Option<String> = r.get(7)?;
                let can_edit = me_is_admin || uid == me_id;
                let can_delete = me_is_admin || uid == me_id;
                Ok(DrinkOrderItem {
                    id: r.get(0)?,
                    drink_id: r.get(1)?,
                    drink_name: r.get(2)?,
                    drink_image_path: r.get(3)?,
                    user_id: uid,
                    user_name: r.get(5)?,
                    user_avatar_path: r.get(6)?,
                    maker_id,
                    maker_name: r.get(8)?,
                    meal_id: r.get(9)?,
                    date: r.get(10)?,
                    temp: r.get(11)?,
                    sugar: r.get(12)?,
                    note: r.get(13)?,
                    status: r.get(14)?,
                    created_at: r.get(15)?,
                    can_edit,
                    can_delete,
                })
            },
        )
        .optional()?;
    Ok(row)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDrinkOrderInput {
    pub drink_id: Option<String>,
    pub temp: Option<String>,
    pub sugar: Option<String>,
    pub note: Option<String>,
}

pub fn update_drink_order_core(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    order_id: &str,
    input: &UpdateDrinkOrderInput,
) -> AppResult<DrinkOrderItem> {
    let existing: Option<(String, String, Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT user_id, drink_id, temp, sugar, note FROM drink_orders WHERE id = ?1",
            params![order_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((owner_id, old_drink_id, old_temp, old_sugar, old_note)) = existing else {
        return Err(AppError::not_found(
            "DRINK_ORDER_NOT_FOUND",
            "Drink order not found",
        ));
    };

    if !me_is_admin && owner_id != me_id {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only order owner or admin can edit this drink order",
        ));
    }

    let next_drink_id = match input.drink_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(did) if did != old_drink_id => {
            let drink_status: Option<String> = conn
                .query_row(
                    "SELECT status FROM drinks WHERE id = ?1",
                    params![did],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(st) = drink_status else {
                return Err(AppError::not_found("DRINK_NOT_FOUND", "Drink not found"));
            };
            if st != "active" {
                return Err(AppError::bad_request(
                    "DRINK_ARCHIVED",
                    "Cannot switch to an archived drink",
                ));
            }
            did.to_string()
        }
        _ => old_drink_id,
    };

    let next_temp = match input.temp {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(16).collect::<String>())
            }
        }
        None => old_temp,
    };
    let next_sugar = match input.sugar {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(16).collect::<String>())
            }
        }
        None => old_sugar,
    };
    let next_note = match input.note {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(120).collect::<String>())
            }
        }
        None => old_note,
    };

    conn.execute(
        "UPDATE drink_orders SET drink_id = ?1, temp = ?2, sugar = ?3, note = ?4 WHERE id = ?5",
        params![next_drink_id, next_temp, next_sugar, next_note, order_id],
    )?;

    load_drink_order_by_id(conn, me_id, me_is_admin, order_id)?
        .ok_or_else(|| AppError::internal("Updated drink order not found"))
}

pub async fn update_drink_order(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<UpdateDrinkOrderInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:drinks")?;
    let me = &principal.user;
    let conn = state.db.get()?;
    let order = update_drink_order_core(&conn, &me.id, me.is_admin, &id, &input)?;
    record_audit_log(
        &conn,
        &principal,
        "drink_order.update",
        "drink_order",
        Some(&order.id),
        &format!("更新饮品订单 {}", order.drink_name),
    );
    Ok(Json(serde_json::json!({ "order": order })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrinkOrderStatusInput {
    pub status: String,
    pub maker_id: Option<String>,
}

pub async fn set_drink_order_status(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<DrinkOrderStatusInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:drinks")?;
    if !matches!(
        input.status.as_str(),
        "ordered" | "making" | "done" | "cancelled"
    ) {
        return Err(AppError::bad_request(
            "INVALID_STATUS",
            "Status must be ordered, making, done, or cancelled",
        ));
    }
    let conn = state.db.get()?;
    let exists: Option<Option<String>> = conn
        .query_row(
            "SELECT maker_id FROM drink_orders WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(cur_maker) = exists else {
        return Err(AppError::not_found(
            "DRINK_ORDER_NOT_FOUND",
            "Drink order not found",
        ));
    };

    let next_maker = match input.maker_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(uid) => Some(uid.to_string()),
        None if matches!(input.status.as_str(), "making" | "done") && cur_maker.is_none() => {
            Some(principal.user.id.clone())
        }
        None => cur_maker,
    };

    conn.execute(
        "UPDATE drink_orders SET status = ?1, maker_id = ?2 WHERE id = ?3",
        params![input.status, next_maker, id],
    )?;
    record_audit_log(
        &conn,
        &principal,
        "drink_order.status",
        "drink_order",
        Some(&id),
        &format!("更新饮品订单状态为 {}", input.status),
    );
    let updated_order = load_drink_orders(
        &conn,
        &principal.user.id,
        principal.user.is_admin,
        None,
        None,
        None,
        100,
    )?
    .into_iter()
    .find(|o| o.id == id);
    Ok(Json(serde_json::json!({
        "ok": true,
        "status": input.status,
        "order": updated_order
    })))
}

pub async fn delete_drink_order(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT user_id, created_at FROM drink_orders WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((owner, created_at)) = row else {
        return Err(AppError::not_found(
            "DRINK_ORDER_NOT_FOUND",
            "Drink order not found",
        ));
    };
    principal.require_delete_permission(Some(&owner), created_at, "drink order")?;
    conn.execute("DELETE FROM drink_orders WHERE id = ?1", params![id])?;
    record_audit_log(
        &conn,
        &principal,
        "drink_order.delete",
        "drink_order",
        Some(&id),
        "删除饮品订单",
    );
    Ok(Json(serde_json::json!({ "ok": true })))
}
