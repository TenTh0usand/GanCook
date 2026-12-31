use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, AuthPrincipal, ScopedAuth, SessionAdmin,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::media::{
    looks_like_svg, process_dish_or_svg_image, process_meal_photo,
    try_extract_android_motion_photo, validate_live_video_bytes,
};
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
pub struct DishPhotoItem {
    pub id: String,
    pub dish_id: String,
    pub image_path: String,
    pub thumb_path: Option<String>,
    pub kind: String,
    pub media_asset_id: Option<String>,
    pub live_video_path: Option<String>,
    pub live_video_mime: Option<String>,
    pub live_duration_ms: Option<i64>,
    pub is_cover: bool,
    pub sort: i64,
    pub created_by: Option<String>,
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
    pub photos: Vec<DishPhotoItem>,
    pub tags: Vec<String>,
    pub status: String,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: bool,
    pub menu_stage: String,
    pub prep_kind: Option<String>,
    pub recipe_md: Option<String>,
    pub source_url: Option<String>,
    pub promoted_by: Option<String>,
    pub promoted_at: Option<i64>,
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
    pub stage: Option<String>,
    pub prep_kind: Option<String>,
}

pub fn load_categories(conn: &Connection) -> AppResult<Vec<CategoryItem>> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(NULLIF(category, ''), 'other'), subcategory
             FROM dishes
             WHERE status = 'active' AND menu_stage = 'formal'",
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

pub fn load_dishes_hydrated(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    today: &str,
    include_archived: bool,
    single_id: Option<&str>,
    stage_filter: Option<&str>,
    prep_kind_filter: Option<&str>,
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

    // Load dish_photos grouped by dish (joined with optional media_assets for Live Photo support)
    let mut photos_by_dish: HashMap<String, Vec<DishPhotoItem>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT dp.id, dp.dish_id, dp.image_path, COALESCE(dp.thumb_path, ma.thumb_path),
                    CASE WHEN ma.kind = 'live_photo' OR ma.live_video_path IS NOT NULL THEN 'live_photo' ELSE 'image' END,
                    dp.media_asset_id, ma.live_video_path, ma.live_video_mime, ma.live_duration_ms,
                    dp.is_cover, dp.sort, dp.created_by, dp.created_at
             FROM dish_photos dp
             LEFT JOIN media_assets ma ON ma.id = dp.media_asset_id
             ORDER BY dp.is_cover DESC, dp.sort ASC, dp.created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            let created_by: Option<String> = r.get(11)?;
            let can_del = me_is_admin || created_by.as_deref() == Some(me_id);
            Ok(DishPhotoItem {
                id: r.get(0)?,
                dish_id: r.get(1)?,
                image_path: r.get(2)?,
                thumb_path: r.get(3)?,
                kind: r.get(4)?,
                media_asset_id: r.get(5)?,
                live_video_path: r.get(6)?,
                live_video_mime: r.get(7)?,
                live_duration_ms: r.get(8)?,
                is_cover: r.get::<_, i64>(9)? != 0,
                sort: r.get(10)?,
                created_by,
                created_at: r.get(12)?,
                can_delete: can_del,
            })
        })?;
        for row in rows {
            let item = row?;
            photos_by_dish
                .entry(item.dish_id.clone())
                .or_default()
                .push(item);
        }
    }

    let sql = if single_id.is_some() {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned,
                created_by, created_at, menu_stage, prep_kind, recipe_md, source_url, promoted_by, promoted_at
         FROM dishes WHERE id = ?1"
    } else if include_archived {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned,
                created_by, created_at, menu_stage, prep_kind, recipe_md, source_url, promoted_by, promoted_at
         FROM dishes ORDER BY created_at DESC"
    } else {
        "SELECT id, name, description, image_path, tags, status, category, subcategory, pinned,
                created_by, created_at, menu_stage, prep_kind, recipe_md, source_url, promoted_by, promoted_at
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
        let menu_stage: String = r.get(11)?;
        let (cook_total, cook_recent90) = stats.get(&id).copied().unwrap_or((0, 0));
        let can_edit = me_is_admin || created_by.as_deref() == Some(me_id);
        let recent_logs = logs_by_dish.get(&id).cloned().unwrap_or_default();
        let image_path: Option<String> = r.get(3)?;
        let mut photos = photos_by_dish.get(&id).cloned().unwrap_or_default();
        for p in &mut photos {
            if can_edit {
                p.can_delete = true;
            }
        }
        Ok(DishItem {
            id,
            name: r.get(1)?,
            description: r.get(2)?,
            image_path,
            photos,
            tags,
            status: r.get(5)?,
            category: r.get(6)?,
            subcategory: r.get(7)?,
            pinned: r.get::<_, i64>(8)? != 0,
            menu_stage,
            prep_kind: r.get(12)?,
            recipe_md: r.get(13)?,
            source_url: r.get(14)?,
            promoted_by: r.get(15)?,
            promoted_at: r.get(16)?,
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

    if single_id.is_none() {
        if let Some(stage) = stage_filter {
            if stage == "formal" || stage == "prep" {
                items.retain(|d| d.menu_stage == stage);
            }
        }
        if let Some(pk) = prep_kind_filter {
            if matches!(pk, "wishlist" | "learning" | "learned") {
                items.retain(|d| d.prep_kind.as_deref() == Some(pk));
            }
        }
    }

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
    let stage = match q.stage.as_deref().map(str::trim) {
        Some("prep") => "prep",
        Some("all") => "all",
        _ => "formal",
    };
    let prep_kind = q
        .prep_kind
        .as_deref()
        .map(str::trim)
        .map(|s| if s == "wish" { "wishlist" } else { s })
        .filter(|s| matches!(*s, "wishlist" | "learning" | "learned"));

    let categories = load_categories(&conn)?;
    let dishes = load_dishes_hydrated(
        &conn,
        &me.id,
        me.is_admin,
        &today,
        include_archived,
        None,
        Some(stage),
        prep_kind,
    )?;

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
pub struct DishFormFields {
    pub name: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub tags_provided: bool,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: Option<bool>,
    pub menu_stage: Option<String>,
    pub prep_kind: Option<String>,
    pub recipe_md: Option<String>,
    pub source_url: Option<String>,
    pub remove_image: bool,
    pub image_bytes: Option<Vec<u8>>,
    pub video_bytes: Option<Vec<u8>>,
    pub live_duration_ms: Option<i64>,
}

struct NewDishMediaAsset {
    id: String,
    kind: String,
    image_path: String,
    thumb_path: String,
    live_video_path: String,
    live_video_mime: String,
    live_duration_ms: Option<i64>,
    width: i64,
    height: i64,
    size_bytes: i64,
}

struct PreparedDishMedia {
    image_path: String,
    thumb_path: Option<String>,
    kind: String,
    media_asset_id: Option<String>,
    live_video_path: Option<String>,
    live_video_mime: Option<String>,
    live_duration_ms: Option<i64>,
    new_media_asset: Option<NewDishMediaAsset>,
    uploaded_files: Vec<String>,
}

async fn prepare_dish_media_upload(
    state: &AppState,
    raw_image: Vec<u8>,
    video_bytes: Option<Vec<u8>>,
    live_duration_ms: Option<i64>,
) -> AppResult<PreparedDishMedia> {
    if !looks_like_svg(&raw_image) {
        let resolved_live: Option<(Vec<u8>, Vec<u8>, &'static str, &'static str)> =
            if let Some(vbytes) = video_bytes {
                let (vext, vmime) = validate_live_video_bytes(&vbytes)?;
                Some((raw_image.clone(), vbytes, vext, vmime))
            } else if let Some(extracted) = try_extract_android_motion_photo(&raw_image) {
                Some((
                    extracted.still_bytes,
                    extracted.video_bytes,
                    extracted.video_ext,
                    extracted.video_mime,
                ))
            } else {
                None
            };

        if let Some((still_input, vbytes, vext, vmime)) = resolved_live {
            let processed = process_meal_photo(&still_input)?;
            let media_id = Uuid::new_v4().to_string();
            let main_name = format!("{media_id}.webp");
            let thumb_name = format!("{media_id}_t.webp");
            let vname = format!("{media_id}.{vext}");
            let total_size_bytes =
                (processed.main_webp.len() + processed.thumb_webp.len() + vbytes.len()) as i64;
            let mut uploaded_files = Vec::with_capacity(3);

            let image_path =
                put_file(state, "media", &main_name, processed.main_webp, "image/webp").await?;
            uploaded_files.push(image_path.clone());

            let thumb_path = match put_file(
                state,
                "media",
                &thumb_name,
                processed.thumb_webp,
                "image/webp",
            )
            .await
            {
                Ok(tp) => {
                    uploaded_files.push(tp.clone());
                    tp
                }
                Err(e) => {
                    for f in &uploaded_files {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            };

            let vp = match put_file(state, "media", &vname, vbytes, vmime).await {
                Ok(vp) => {
                    uploaded_files.push(vp.clone());
                    vp
                }
                Err(e) => {
                    for f in &uploaded_files {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            };

            let new_asset = NewDishMediaAsset {
                id: media_id.clone(),
                kind: "live_photo".to_string(),
                image_path: image_path.clone(),
                thumb_path: thumb_path.clone(),
                live_video_path: vp.clone(),
                live_video_mime: vmime.to_string(),
                live_duration_ms,
                width: processed.width as i64,
                height: processed.height as i64,
                size_bytes: total_size_bytes,
            };

            return Ok(PreparedDishMedia {
                image_path,
                thumb_path: Some(thumb_path),
                kind: "live_photo".to_string(),
                media_asset_id: Some(media_id),
                live_video_path: Some(vp),
                live_video_mime: Some(vmime.to_string()),
                live_duration_ms,
                new_media_asset: Some(new_asset),
                uploaded_files,
            });
        }
    }

    let processed = process_dish_or_svg_image(&raw_image)?;
    let fname = format!("{}.{}", Uuid::new_v4(), processed.ext);
    let saved = put_file(state, "dishes", &fname, processed.bytes, processed.content_type).await?;
    Ok(PreparedDishMedia {
        image_path: saved.clone(),
        thumb_path: None,
        kind: "image".to_string(),
        media_asset_id: None,
        live_video_path: None,
        live_video_mime: None,
        live_duration_ms: None,
        new_media_asset: None,
        uploaded_files: vec![saved],
    })
}

fn insert_new_dish_media_asset(
    conn: &Connection,
    asset: &NewDishMediaAsset,
    uploader_id: &str,
    created_at: i64,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO media_assets
         (id, kind, image_path, thumb_path, live_video_path, live_video_mime, live_duration_ms,
          width, height, size_bytes, uploaded_by, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            asset.id,
            asset.kind,
            asset.image_path,
            asset.thumb_path,
            asset.live_video_path,
            asset.live_video_mime,
            asset.live_duration_ms,
            asset.width,
            asset.height,
            asset.size_bytes,
            uploader_id,
            created_at
        ],
    )?;
    Ok(())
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
    menu_stage: Option<String>,
    prep_kind: Option<String>,
    recipe_md: Option<String>,
    source_url: Option<String>,
    remove_image: Option<bool>,
    svg_image: Option<String>,
    svg_content: Option<String>,
    image_base64: Option<String>,
}

pub fn decode_inline_dish_image(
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
                "menuStage" => out.menu_stage = Some(field.text().await?),
                "prepKind" => out.prep_kind = Some(field.text().await?),
                "recipeMd" => out.recipe_md = Some(field.text().await?),
                "sourceUrl" => out.source_url = Some(field.text().await?),
                "svgImage" | "svgContent" => {
                    let s = field.text().await?;
                    if !s.trim().is_empty() {
                        out.image_bytes = Some(s.into_bytes());
                    }
                }
                "removeImage" => {
                    let s = field.text().await?;
                    out.remove_image = s == "1" || s.eq_ignore_ascii_case("true");
                }
                "image" | "file" | "photo" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.image_bytes = Some(b.to_vec());
                    }
                }
                "video" | "liveVideo" | "live_video" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.video_bytes = Some(b.to_vec());
                    }
                }
                "durationMs" | "liveDurationMs" => {
                    let s = field.text().await?;
                    if let Ok(v) = s.trim().parse::<i64>() {
                        if (0..=60_000).contains(&v) {
                            out.live_duration_ms = Some(v);
                        }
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
        out.menu_stage = parsed.menu_stage;
        out.prep_kind = parsed.prep_kind;
        out.recipe_md = parsed.recipe_md;
        out.source_url = parsed.source_url;
        out.remove_image = parsed.remove_image.unwrap_or(false);
        out.image_bytes = decode_inline_dish_image(
            parsed.svg_image.or(parsed.svg_content),
            parsed.image_base64,
        )?;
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

fn normalize_menu_stage(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some("prep") => "prep",
        _ => "formal",
    }
}

fn normalize_prep_kind(stage: &str, raw: Option<&str>) -> Option<&'static str> {
    if stage != "prep" {
        return None;
    }
    match raw.map(str::trim) {
        Some("learning") => Some("learning"),
        Some("learned") => Some("learned"),
        _ => Some("wishlist"),
    }
}

fn clean_optional_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw.map(str::trim).filter(|s| !s.is_empty())?;
    let clean: String = trimmed.chars().take(500).collect();
    if clean.starts_with("http://") || clean.starts_with("https://") {
        Some(clean)
    } else {
        None
    }
}

pub async fn create_dish_from_form(
    state: &AppState,
    principal: &AuthPrincipal,
    form: DishFormFields,
    idem_key: Option<&str>,
    idem_path: &str,
) -> AppResult<(DishItem, String)> {
    let menu_stage = normalize_menu_stage(form.menu_stage.as_deref());
    if menu_stage == "prep" {
        principal.require_any_scope(&["write:prep_menu", "write:dishes:create"])?;
    } else {
        principal.require_scope("write:dishes:create")?;
    }
    let me = &principal.user;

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
    let recipe_md = form
        .recipe_md
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(20_000).collect::<String>());
    let source_url = clean_optional_url(form.source_url.as_deref());
    let prep_kind = normalize_prep_kind(menu_stage, form.prep_kind.as_deref());
    let tags_json = serde_json::to_string(&form.tags)?;
    let pinned = i64::from(form.pinned.unwrap_or(false));

    let prepared_media = if let Some(raw) = form.image_bytes {
        Some(
            prepare_dish_media_upload(state, raw, form.video_bytes, form.live_duration_ms).await?,
        )
    } else {
        None
    };
    let image_path = prepared_media.as_ref().map(|m| m.image_path.clone());
    let uploaded_files = prepared_media
        .as_ref()
        .map(|m| m.uploaded_files.clone())
        .unwrap_or_default();

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    let dish_res: AppResult<(DishItem, String)> = (|| {
        let mut conn = state.db.get()?;
        let (cat, subcat) =
            sanitize_category_pair(&conn, form.category.as_deref(), form.subcategory.as_deref())?;
        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);

        let tx = conn.transaction()?;
        if let Some(ref media) = prepared_media {
            if let Some(ref asset) = media.new_media_asset {
                insert_new_dish_media_asset(&tx, asset, &me.id, now)?;
            }
        }

        tx.execute(
            "INSERT INTO dishes
             (id, name, description, image_path, tags, status, category, subcategory, pinned,
              created_by, created_at, menu_stage, prep_kind, recipe_md, source_url)
             VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                id,
                name,
                description,
                image_path,
                tags_json,
                cat,
                subcat,
                pinned,
                me.id,
                now,
                menu_stage,
                prep_kind,
                recipe_md,
                source_url
            ],
        )?;

        if let Some(ref media) = prepared_media {
            tx.execute(
                "INSERT INTO dish_photos (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?7)",
                params![
                    Uuid::new_v4().to_string(),
                    id,
                    media.image_path,
                    media.thumb_path,
                    media.media_asset_id,
                    me.id,
                    now
                ],
            )?;
        }

        let dish = load_dishes_hydrated(&tx, &me.id, me.is_admin, &today, true, Some(&id), None, None)?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::internal("Created dish not found"))?;
        let body_str = serde_json::to_string(&serde_json::json!({ "dish": dish }))?;

        record_audit_log(
            &tx,
            principal,
            if menu_stage == "prep" {
                "prep_dish.create"
            } else {
                "dish.create"
            },
            "dish",
            Some(&dish.id),
            &format!(
                "{} {}",
                if menu_stage == "prep" {
                    "新增预备菜品"
                } else {
                    "新增菜品"
                },
                dish.name
            ),
        );
        if let Some(key) = idem_key {
            save_idempotency(&tx, key, principal, "POST", idem_path, 201, &body_str)?;
        }
        tx.commit()?;

        Ok((dish, body_str))
    })();

    match dish_res {
        Ok(v) => Ok(v),
        Err(e) => {
            for f in &uploaded_files {
                remove_file(state, Some(f)).await;
            }
            Err(e)
        }
    }
}

pub async fn create_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    req: Request,
) -> AppResult<Response> {
    let me = &principal.user;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let form = parse_dish_request(&state, req).await?;
    let (_dish, body_str) =
        create_dish_from_form(&state, &principal, form, idem_key.as_deref(), "/api/v1/dishes")
            .await?;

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
    pub menu_stage: Option<String>,
    pub prep_kind: Option<String>,
    pub recipe_md: Option<String>,
    pub source_url: Option<String>,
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
        let recipe_md = entry
            .recipe_md
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(20_000).collect::<String>());
        let source_url = clean_optional_url(entry.source_url.as_deref());
        let menu_stage = normalize_menu_stage(entry.menu_stage.as_deref());
        let prep_kind = normalize_prep_kind(menu_stage, entry.prep_kind.as_deref());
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
            "INSERT INTO dishes
             (id, name, description, image_path, tags, status, category, subcategory, pinned,
              created_by, created_at, menu_stage, prep_kind, recipe_md, source_url)
             VALUES (?1, ?2, ?3, NULL, ?4, 'active', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                id,
                name,
                desc,
                tags_json,
                cat,
                subcat,
                pinned,
                user_id,
                now,
                menu_stage,
                prep_kind,
                recipe_md,
                source_url
            ],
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
    let all_prep = !input.dishes.is_empty()
        && input
            .dishes
            .iter()
            .all(|d| normalize_menu_stage(d.menu_stage.as_deref()) == "prep");
    if all_prep {
        principal.require_any_scope(&["write:prep_menu", "write:dishes:create"])?;
    } else {
        principal.require_scope("write:dishes:create")?;
    }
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
        &format!(
            "批量导入菜品: 新增 {} 道, 跳过 {} 道",
            result.created, result.skipped
        ),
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

pub async fn update_dish_from_form(
    state: &AppState,
    principal: &AuthPrincipal,
    id: &str,
    form: DishFormFields,
) -> AppResult<DishItem> {
    let me = &principal.user;

    let existing = {
        let conn = state.db.get()?;
        conn.query_row(
            "SELECT created_by, image_path, name, description, tags, category, subcategory, pinned,
                    menu_stage, prep_kind, recipe_md, source_url
             FROM dishes WHERE id = ?1",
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
                    r.get::<_, i64>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, Option<String>>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, Option<String>>(11)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("DISH_NOT_FOUND", "Dish not found"))?
    };

    let (
        old_owner,
        old_image,
        old_name,
        old_desc,
        old_tags,
        old_cat,
        old_sub,
        old_pinned,
        old_stage,
        old_prep_kind,
        old_recipe_md,
        old_source_url,
    ) = existing;

    if old_stage == "prep" {
        // Promotion from prep -> formal is strictly admin-only via /promote!
        if form
            .menu_stage
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| s == "formal")
        {
            return Err(AppError::forbidden(
                "PROMOTION_ADMIN_ONLY",
                "Only an admin can promote a prep dish to the formal menu via /api/v1/dishes/{id}/promote",
            ));
        }

        if principal.is_token() {
            if principal.has_scope("write:prep_menu") {
                // Full CRUD on prep dishes regardless of creator!
            } else {
                principal.require_scope("write:dishes:edit")?;
                if !me.is_admin && old_owner.as_deref() != Some(me.id.as_str()) {
                    return Err(AppError::forbidden(
                        "FORBIDDEN",
                        "Only creator or admin can edit this dish",
                    ));
                }
            }
        } else if !me.is_admin && old_owner.as_deref() != Some(me.id.as_str()) {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                "Only creator or admin can edit this dish",
            ));
        }
    } else {
        // Formal dish: keep strict original scope + owner/admin boundary
        principal.require_scope("write:dishes:edit")?;
        if !me.is_admin && old_owner.as_deref() != Some(me.id.as_str()) {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                "Only creator or admin can edit this dish",
            ));
        }
        if form
            .menu_stage
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| s == "prep")
            && !me.is_admin
        {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                "Only an admin can demote a formal dish to prep menu",
            ));
        }
    }

    let next_stage = if old_stage == "formal"
        && me.is_admin
        && principal.is_session()
        && form.menu_stage.as_deref().map(str::trim) == Some("prep")
    {
        "prep".to_string()
    } else {
        old_stage.clone()
    };

    let next_prep_kind: Option<String> = if next_stage == "prep" {
        match form.prep_kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some("learning") => Some("learning".to_string()),
            Some("learned") => Some("learned".to_string()),
            Some("wishlist") | Some("wish") => Some("wishlist".to_string()),
            _ => old_prep_kind.or_else(|| Some("wishlist".to_string())),
        }
    } else {
        None
    };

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

    let recipe_md = match form.recipe_md {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(20_000).collect::<String>())
            }
        }
        None => old_recipe_md,
    };

    let source_url = match form.source_url {
        Some(ref raw) => clean_optional_url(Some(raw.as_str())),
        None => old_source_url,
    };

    let tags_json = if form.tags_provided {
        serde_json::to_string(&form.tags)?
    } else {
        old_tags.unwrap_or_else(|| "[]".to_string())
    };
    let pinned = form.pinned.map(i64::from).unwrap_or(old_pinned);

    let mut new_image = old_image.clone();
    let mut replace_old = false;
    let mut prepared_media: Option<PreparedDishMedia> = None;
    if let Some(raw_img) = form.image_bytes {
        let prepared =
            prepare_dish_media_upload(state, raw_img, form.video_bytes, form.live_duration_ms)
                .await?;
        new_image = Some(prepared.image_path.clone());
        prepared_media = Some(prepared);
        replace_old = true;
    } else if form.remove_image {
        new_image = None;
        replace_old = true;
    }
    let newly_uploaded_files = prepared_media
        .as_ref()
        .map(|m| m.uploaded_files.clone())
        .unwrap_or_default();

    let mut extra_removed_files: Vec<String> = Vec::new();
    let dish_res: AppResult<DishItem> = (|| {
        let mut conn = state.db.get()?;
        let cat_input = form.category.as_deref().or(old_cat.as_deref());
        let sub_input = if form.category.is_some() || form.subcategory.is_some() {
            form.subcategory.as_deref()
        } else {
            old_sub.as_deref()
        };
        let (cat, subcat) = sanitize_category_pair(&conn, cat_input, sub_input)?;

        let tx = conn.transaction()?;
        let now = now_sec();
        if let Some(ref media) = prepared_media {
            if let Some(ref asset) = media.new_media_asset {
                insert_new_dish_media_asset(&tx, asset, &me.id, now)?;
            }
        }
        tx.execute(
            "UPDATE dishes
             SET name = ?1, description = ?2, image_path = ?3, tags = ?4, category = ?5,
                 subcategory = ?6, pinned = ?7, menu_stage = ?8, prep_kind = ?9,
                 recipe_md = ?10, source_url = ?11
             WHERE id = ?12",
            params![
                name,
                description,
                new_image,
                tags_json,
                cat,
                subcat,
                pinned,
                next_stage,
                next_prep_kind,
                recipe_md,
                source_url,
                id
            ],
        )?;

        if replace_old {
            if let Some(ref media) = prepared_media {
                // Replace current cover row or insert new cover row while keeping other gallery photos intact
                let cur_cover: Option<(String, String, Option<String>)> = tx
                    .query_row(
                        "SELECT id, image_path, media_asset_id FROM dish_photos
                         WHERE dish_id = ?1 AND is_cover = 1
                         ORDER BY sort ASC, created_at ASC LIMIT 1",
                        params![id],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .optional()?;
                if let Some((cid, cpath, cmedia)) = cur_cover {
                    tx.execute(
                        "UPDATE dish_photos SET image_path = ?1, thumb_path = ?2, media_asset_id = ?3 WHERE id = ?4",
                        params![media.image_path, media.thumb_path, media.media_asset_id, cid],
                    )?;
                    if cmedia.is_none() && old_image.as_deref() != Some(cpath.as_str()) {
                        extra_removed_files.push(cpath);
                    }
                } else {
                    tx.execute(
                        "UPDATE dish_photos SET is_cover = 0 WHERE dish_id = ?1",
                        params![id],
                    )?;
                    tx.execute(
                        "INSERT INTO dish_photos (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?7)",
                        params![
                            Uuid::new_v4().to_string(),
                            id,
                            media.image_path,
                            media.thumb_path,
                            media.media_asset_id,
                            me.id,
                            now
                        ],
                    )?;
                }
            } else {
                // removeImage=true: delete current cover row and auto-promote next photo if any
                let cur_cover: Option<(String, String, Option<String>)> = tx
                    .query_row(
                        "SELECT id, image_path, media_asset_id FROM dish_photos
                         WHERE dish_id = ?1 AND is_cover = 1
                         ORDER BY sort ASC, created_at ASC LIMIT 1",
                        params![id],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .optional()?;
                if let Some((cid, cpath, cmedia)) = cur_cover {
                    tx.execute("DELETE FROM dish_photos WHERE id = ?1", params![cid])?;
                    if cmedia.is_none() && old_image.as_deref() != Some(cpath.as_str()) {
                        extra_removed_files.push(cpath);
                    }
                }
                let _ = sync_dish_cover_path(&tx, id)?;
            }
        }
        tx.commit()?;

        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);
        let dish = load_dishes_hydrated(&conn, &me.id, me.is_admin, &today, true, Some(id), None, None)?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::not_found("DISH_NOT_FOUND", "Dish not found"))?;
        record_audit_log(
            &conn,
            principal,
            if next_stage == "prep" {
                "prep_dish.update"
            } else {
                "dish.update"
            },
            "dish",
            Some(&dish.id),
            &format!("编辑菜品 {}", dish.name),
        );
        Ok(dish)
    })();

    let dish = match dish_res {
        Ok(d) => d,
        Err(e) => {
            for f in &newly_uploaded_files {
                remove_file(state, Some(f)).await;
            }
            return Err(e);
        }
    };

    if replace_old && old_image != new_image {
        // Avoid deleting a file still referenced by another dish_photo or media_asset
        let still_ref: bool = state
            .db
            .get()
            .ok()
            .and_then(|c| {
                old_image.as_deref().and_then(|p| {
                    c.query_row(
                        "SELECT EXISTS(SELECT 1 FROM media_assets WHERE image_path = ?1)
                            OR EXISTS(SELECT 1 FROM dish_photos WHERE image_path = ?1)",
                        params![p],
                        |r| r.get(0),
                    )
                    .ok()
                })
            })
            .unwrap_or(false);
        if !still_ref {
            remove_file(state, old_image.as_deref()).await;
        }
    }
    for p in extra_removed_files {
        remove_file(state, Some(&p)).await;
    }

    Ok(dish)
}

pub async fn update_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    req: Request,
) -> AppResult<Json<serde_json::Value>> {
    let form = parse_dish_request(&state, req).await?;
    let dish = update_dish_from_form(&state, &principal, &id, form).await?;
    Ok(Json(serde_json::json!({ "dish": dish })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PromoteDishInput {
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: Option<bool>,
}

/// Strictly admin browser session only (`SessionAdmin` blocks all API Bearer tokens with `403 SESSION_REQUIRED`).
pub async fn promote_dish(
    State(state): State<Arc<AppState>>,
    SessionAdmin(admin): SessionAdmin,
    Path(id): Path<String>,
    body: Option<Json<PromoteDishInput>>,
) -> AppResult<Json<serde_json::Value>> {
    let input = body.map(|Json(v)| v).unwrap_or_default();
    let conn = state.db.get()?;
    let cur: Option<(String, Option<String>, Option<String>, i64)> = conn
        .query_row(
            "SELECT menu_stage, category, subcategory, pinned FROM dishes WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((_stage, old_cat, old_sub, old_pinned)) = cur else {
        return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
    };

    let cat_in = input.category.as_deref().or(old_cat.as_deref());
    let sub_in = if input.category.is_some() || input.subcategory.is_some() {
        input.subcategory.as_deref()
    } else {
        old_sub.as_deref()
    };
    let (cat, subcat) = sanitize_category_pair(&conn, cat_in, sub_in)?;
    let pinned = input.pinned.map(i64::from).unwrap_or(old_pinned);
    let now = now_sec();

    conn.execute(
        "UPDATE dishes
         SET menu_stage = 'formal', prep_kind = NULL, status = 'active',
             category = ?1, subcategory = ?2, pinned = ?3,
             promoted_by = ?4, promoted_at = ?5
         WHERE id = ?6",
        params![cat, subcat, pinned, admin.id, now, id],
    )?;

    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let dish = load_dishes_hydrated(&conn, &admin.id, true, &today, true, Some(&id), None, None)?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("DISH_NOT_FOUND", "Dish not found"))?;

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
    let me = &principal.user;
    if !matches!(input.status.as_str(), "active" | "archived") {
        return Err(AppError::bad_request(
            "INVALID_STATUS",
            "Status must be active or archived",
        ));
    }
    let conn = state.db.get()?;
    let row: Option<(Option<String>, String)> = conn
        .query_row(
            "SELECT created_by, menu_stage FROM dishes WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((owner, stage)) = row else {
        return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
    };

    let prep_token_override =
        stage == "prep" && principal.is_token() && principal.has_scope("write:prep_menu");
    if !prep_token_override {
        principal.require_scope("write:dishes:edit")?;
        if !me.is_admin && owner.as_deref() != Some(me.id.as_str()) {
            return Err(AppError::forbidden(
                "FORBIDDEN",
                "Only creator or admin can change dish status",
            ));
        }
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

pub async fn delete_dish_by_id(
    state: &AppState,
    principal: &AuthPrincipal,
    id: &str,
    prep_only_guard: bool,
) -> AppResult<()> {
    let (dish_img, poster_paths) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, Option<String>, i64, String)> = conn
            .query_row(
                "SELECT created_by, image_path, created_at, menu_stage FROM dishes WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((owner, img, created_at, stage)) = row else {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        };
        if prep_only_guard && stage != "prep" {
            return Err(AppError::forbidden(
                "NOT_PREP_DISH",
                "This operation only applies to prep menu dishes",
            ));
        }

        let prep_token_override =
            stage == "prep" && principal.is_token() && principal.has_scope("write:prep_menu");
        if !prep_token_override {
            principal.require_delete_permission(owner.as_deref(), created_at, "dish")?;
        }

        let posters: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT poster_path FROM menu_features WHERE dish_id = ?1 AND poster_path IS NOT NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        // Collect all standalone dish_photos files (excluding shared media_assets) before CASCADE delete
        let gallery_files: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT image_path, thumb_path FROM dish_photos WHERE dish_id = ?1 AND media_asset_id IS NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let mut out = Vec::new();
            for (ip, tp) in rows {
                out.push(ip);
                if let Some(t) = tp {
                    out.push(t);
                }
            }
            out
        };

        let dish_img_is_media_asset: bool = img
            .as_deref()
            .and_then(|p| {
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM media_assets WHERE image_path = ?1)",
                    params![p],
                    |r| r.get(0),
                )
                .ok()
            })
            .unwrap_or(false);

        conn.execute("DELETE FROM dishes WHERE id = ?1", params![id])?;
        record_audit_log(
            &conn,
            principal,
            if stage == "prep" {
                "prep_dish.delete"
            } else {
                "dish.delete"
            },
            "dish",
            Some(id),
            if stage == "prep" {
                "删除预备菜品"
            } else {
                "删除菜品"
            },
        );
        let safe_img = if dish_img_is_media_asset { None } else { img };
        let mut all_files = posters;
        all_files.extend(gallery_files);
        (safe_img, all_files)
    };

    let mut seen_remove = HashSet::new();
    if let Some(ref p) = dish_img {
        if seen_remove.insert(p.clone()) {
            remove_file(state, Some(p)).await;
        }
    }
    for p in poster_paths {
        if seen_remove.insert(p.clone()) {
            remove_file(state, Some(&p)).await;
        }
    }
    Ok(())
}

pub async fn delete_dish(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    delete_dish_by_id(&state, &principal, &id, false).await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Multi-Photo Dish Gallery (`dish_photos`) ──

const MAX_PHOTOS_PER_DISH: i64 = 30;

/// Synchronize `dish_photos.is_cover` and `dishes.image_path` so there is always at most one
/// cover photo and `dishes.image_path` matches the cover photo (or `NULL` when empty).
/// Returns `(cover_photo_id, cover_image_path)`.
pub fn sync_dish_cover_path(
    conn: &Connection,
    dish_id: &str,
) -> AppResult<(Option<String>, Option<String>)> {
    let rows: Vec<(String, String, i64)> = {
        let mut stmt = conn.prepare(
            "SELECT id, image_path, is_cover FROM dish_photos
             WHERE dish_id = ?1
             ORDER BY is_cover DESC, sort ASC, created_at ASC",
        )?;
        let iter = stmt
            .query_map(params![dish_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        iter
    };

    let Some((cover_id, cover_path, was_cover)) = rows.into_iter().next() else {
        conn.execute(
            "UPDATE dishes SET image_path = NULL WHERE id = ?1",
            params![dish_id],
        )?;
        return Ok((None, None));
    };

    if was_cover == 0 {
        conn.execute(
            "UPDATE dish_photos SET is_cover = CASE WHEN id = ?1 THEN 1 ELSE 0 END WHERE dish_id = ?2",
            params![cover_id, dish_id],
        )?;
    }
    conn.execute(
        "UPDATE dishes SET image_path = ?1 WHERE id = ?2",
        params![cover_path, dish_id],
    )?;
    Ok((Some(cover_id), Some(cover_path)))
}

fn require_dish_gallery_edit_permission(
    principal: &AuthPrincipal,
    dish_owner: Option<&str>,
    dish_stage: &str,
) -> AppResult<()> {
    let me = &principal.user;
    if dish_stage == "prep" && principal.is_token() && principal.has_scope("write:prep_menu") {
        return Ok(());
    }
    principal.require_scope("write:dishes:edit")?;
    if !me.is_admin && dish_owner != Some(me.id.as_str()) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only creator or admin can manage photos of this dish",
        ));
    }
    Ok(())
}

#[derive(Default)]
struct AddDishPhotoParsed {
    image_bytes: Option<Vec<u8>>,
    video_bytes: Option<Vec<u8>>,
    live_duration_ms: Option<i64>,
    media_asset_id: Option<String>,
    is_cover: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddDishPhotoJson {
    svg_image: Option<String>,
    svg_content: Option<String>,
    image_base64: Option<String>,
    media_asset_id: Option<String>,
    #[serde(alias = "setCover")]
    is_cover: Option<bool>,
    duration_ms: Option<i64>,
    live_duration_ms: Option<i64>,
}

async fn parse_add_dish_photo_request(
    state: &Arc<AppState>,
    req: Request,
) -> AppResult<AddDishPhotoParsed> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = AddDishPhotoParsed::default();
    if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "mediaAssetId" | "media_asset_id" => {
                    let s = field.text().await?;
                    if !s.trim().is_empty() {
                        out.media_asset_id = Some(s.trim().to_string());
                    }
                }
                "isCover" | "setCover" => {
                    let s = field.text().await?;
                    out.is_cover = Some(s == "1" || s.eq_ignore_ascii_case("true") || s == "on");
                }
                "svgImage" | "svgContent" => {
                    let s = field.text().await?;
                    if !s.trim().is_empty() {
                        out.image_bytes = Some(s.into_bytes());
                    }
                }
                "image" | "file" | "photo" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.image_bytes = Some(b.to_vec());
                    }
                }
                "video" | "liveVideo" | "live_video" => {
                    let b = field.bytes().await?;
                    if !b.is_empty() {
                        out.video_bytes = Some(b.to_vec());
                    }
                }
                "durationMs" | "liveDurationMs" => {
                    let s = field.text().await?;
                    if let Ok(v) = s.trim().parse::<i64>() {
                        if (0..=60_000).contains(&v) {
                            out.live_duration_ms = Some(v);
                        }
                    }
                }
                _ => {}
            }
        }
    } else {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("INVALID_BODY", "Failed to read request body"))?;
        let parsed: AddDishPhotoJson = serde_json::from_slice(&bytes)?;
        out.media_asset_id = parsed
            .media_asset_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        out.is_cover = parsed.is_cover;
        out.image_bytes = decode_inline_dish_image(
            parsed.svg_image.or(parsed.svg_content),
            parsed.image_base64,
        )?;
        if let Some(dur) = parsed.live_duration_ms.or(parsed.duration_ms) {
            if (0..=60_000).contains(&dur) {
                out.live_duration_ms = Some(dur);
            }
        }
    }
    Ok(out)
}

pub async fn add_dish_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(dish_id): Path<String>,
    req: Request,
) -> AppResult<Response> {
    let me = &principal.user;
    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let (dish_owner, dish_stage, existing_count) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, String)> = conn
            .query_row(
                "SELECT created_by, menu_stage FROM dishes WHERE id = ?1",
                params![dish_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((owner, stage)) = row else {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        };
        require_dish_gallery_edit_permission(&principal, owner.as_deref(), &stage)?;

        let count: i64 = conn.query_row(
            "SELECT count(*) FROM dish_photos WHERE dish_id = ?1",
            params![dish_id],
            |r| r.get(0),
        )?;
        if count >= MAX_PHOTOS_PER_DISH {
            return Err(AppError::bad_request(
                "PHOTO_LIMIT_REACHED",
                "Maximum 30 photos per dish",
            ));
        }
        (owner, stage, count)
    };
    let _ = dish_owner;

    let parsed = parse_add_dish_photo_request(&state, req).await?;

    let mut uploaded_new_files: Vec<String> = Vec::new();
    let mut new_media_asset: Option<NewDishMediaAsset> = None;
    let (
        image_path,
        thumb_path,
        kind,
        media_asset_id,
        live_video_path,
        live_video_mime,
        live_duration_ms,
    ) = if let Some(ref maid) = parsed.media_asset_id {
        let conn = state.db.get()?;
        let row: Option<(
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<i64>,
        )> = conn
            .query_row(
                "SELECT image_path, thumb_path, kind, live_video_path, live_video_mime, live_duration_ms
                 FROM media_assets WHERE id = ?1",
                params![maid],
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
        let Some((ip, tp, mk, lv, lvm, ldur)) = row else {
            return Err(AppError::not_found(
                "MEDIA_NOT_FOUND",
                "Media asset not found",
            ));
        };
        let resolved_kind = if mk == "live_photo" || lv.is_some() {
            "live_photo".to_string()
        } else {
            "image".to_string()
        };
        (ip, Some(tp), resolved_kind, Some(maid.clone()), lv, lvm, ldur)
    } else if let Some(raw) = parsed.image_bytes {
        let prepared = prepare_dish_media_upload(
            &state,
            raw,
            parsed.video_bytes,
            parsed.live_duration_ms,
        )
        .await?;
        uploaded_new_files = prepared.uploaded_files;
        new_media_asset = prepared.new_media_asset;
        (
            prepared.image_path,
            prepared.thumb_path,
            prepared.kind,
            prepared.media_asset_id,
            prepared.live_video_path,
            prepared.live_video_mime,
            prepared.live_duration_ms,
        )
    } else {
        return Err(AppError::bad_request(
            "MISSING_FILE",
            "Provide image file, svgImage, imageBase64, or mediaAssetId",
        ));
    };

    let make_cover = parsed.is_cover.unwrap_or(existing_count == 0) || existing_count == 0;
    let photo_id = Uuid::new_v4().to_string();
    let now = now_sec();

    let res: AppResult<String> = (|| {
        let mut conn = state.db.get()?;
        let tx = conn.transaction()?;
        if let Some(ref asset) = new_media_asset {
            insert_new_dish_media_asset(&tx, asset, &me.id, now)?;
        }
        let max_sort: i64 = tx.query_row(
            "SELECT COALESCE(MAX(sort), -1) FROM dish_photos WHERE dish_id = ?1",
            params![dish_id],
            |r| r.get(0),
        )?;
        let next_sort = max_sort + 1;
        if make_cover {
            tx.execute(
                "UPDATE dish_photos SET is_cover = 0 WHERE dish_id = ?1",
                params![dish_id],
            )?;
        }
        tx.execute(
            "INSERT INTO dish_photos
             (id, dish_id, image_path, thumb_path, media_asset_id, is_cover, sort, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                photo_id,
                dish_id,
                image_path,
                thumb_path,
                media_asset_id,
                i64::from(make_cover),
                next_sort,
                me.id,
                now
            ],
        )?;
        let (_cover_id, cover_image_path) = sync_dish_cover_path(&tx, &dish_id)?;
        let settings = get_family_settings(&tx, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);
        let dish = load_dishes_hydrated(
            &tx,
            &me.id,
            me.is_admin,
            &today,
            true,
            Some(&dish_id),
            None,
            None,
        )?
        .into_iter()
        .next();
        let photo = DishPhotoItem {
            id: photo_id.clone(),
            dish_id: dish_id.clone(),
            image_path: image_path.clone(),
            thumb_path: thumb_path.clone(),
            kind: kind.clone(),
            media_asset_id: media_asset_id.clone(),
            live_video_path,
            live_video_mime,
            live_duration_ms,
            is_cover: make_cover,
            sort: next_sort,
            created_by: Some(me.id.clone()),
            created_at: now,
            can_delete: true,
        };
        let body_str = serde_json::to_string(&serde_json::json!({
            "photo": photo,
            "coverImagePath": cover_image_path,
            "dish": dish
        }))?;
        record_audit_log(
            &tx,
            &principal,
            if dish_stage == "prep" {
                "prep_dish.photo.add"
            } else {
                "dish.photo.add"
            },
            "dish_photo",
            Some(&photo_id),
            &format!(
                "{} (dish={dish_id})",
                if kind == "live_photo" {
                    "添加菜品实况照片"
                } else {
                    "添加菜品照片"
                }
            ),
        );
        if let Some(ref key) = idem_key {
            save_idempotency(
                &tx,
                key,
                &principal,
                "POST",
                &format!("/api/v1/dishes/{dish_id}/photos"),
                201,
                &body_str,
            )?;
        }
        tx.commit()?;
        Ok(body_str)
    })();

    let body_str = match res {
        Ok(s) => s,
        Err(e) => {
            for p in &uploaded_new_files {
                remove_file(&state, Some(p)).await;
            }
            return Err(e);
        }
    };

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn set_dish_photo_cover(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path((dish_id, photo_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    let mut conn = state.db.get()?;
    let dish_row: Option<(Option<String>, String)> = conn
        .query_row(
            "SELECT created_by, menu_stage FROM dishes WHERE id = ?1",
            params![dish_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((dish_owner, dish_stage)) = dish_row else {
        return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
    };
    require_dish_gallery_edit_permission(&principal, dish_owner.as_deref(), &dish_stage)?;

    let photo_path: Option<String> = conn
        .query_row(
            "SELECT image_path FROM dish_photos WHERE id = ?1 AND dish_id = ?2",
            params![photo_id, dish_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(cover_image_path) = photo_path else {
        return Err(AppError::not_found(
            "PHOTO_NOT_FOUND",
            "Dish photo not found",
        ));
    };

    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE dish_photos SET is_cover = CASE WHEN id = ?1 THEN 1 ELSE 0 END WHERE dish_id = ?2",
        params![photo_id, dish_id],
    )?;
    tx.execute(
        "UPDATE dishes SET image_path = ?1 WHERE id = ?2",
        params![cover_image_path, dish_id],
    )?;
    record_audit_log(
        &tx,
        &principal,
        if dish_stage == "prep" {
            "prep_dish.photo.cover"
        } else {
            "dish.photo.cover"
        },
        "dish_photo",
        Some(&photo_id),
        &format!("切换菜品主图 (dish={dish_id})"),
    );
    tx.commit()?;

    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let dish = load_dishes_hydrated(
        &conn,
        &principal.user.id,
        principal.user.is_admin,
        &today,
        true,
        Some(&dish_id),
        None,
        None,
    )?
    .into_iter()
    .next();

    Ok(Json(serde_json::json!({
        "ok": true,
        "coverPhotoId": photo_id,
        "coverImagePath": cover_image_path,
        "dish": dish
    })))
}

pub async fn delete_dish_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path((dish_id, photo_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    let (remove_img, remove_thumb, cover_photo_id, cover_image_path, dish) = {
        let mut conn = state.db.get()?;
        let dish_row: Option<(Option<String>, String)> = conn
            .query_row(
                "SELECT created_by, menu_stage FROM dishes WHERE id = ?1",
                params![dish_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((dish_owner, dish_stage)) = dish_row else {
            return Err(AppError::not_found("DISH_NOT_FOUND", "Dish not found"));
        };

        let photo_row: Option<(String, Option<String>, Option<String>, Option<String>, i64)> = conn
            .query_row(
                "SELECT image_path, thumb_path, media_asset_id, created_by, created_at
                 FROM dish_photos WHERE id = ?1 AND dish_id = ?2",
                params![photo_id, dish_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((img_path, thumb_path, media_asset_id, photo_owner, created_at)) = photo_row
        else {
            return Err(AppError::not_found(
                "PHOTO_NOT_FOUND",
                "Dish photo not found",
            ));
        };

        let prep_token_override =
            dish_stage == "prep" && principal.is_token() && principal.has_scope("write:prep_menu");
        if !prep_token_override {
            let effective_owner = photo_owner.as_deref().or(dish_owner.as_deref());
            if principal.is_session() {
                if !principal.user.is_admin
                    && effective_owner != Some(principal.user.id.as_str())
                    && dish_owner.as_deref() != Some(principal.user.id.as_str())
                {
                    return Err(AppError::forbidden(
                        "FORBIDDEN",
                        "Only owner or admin can delete this dish photo",
                    ));
                }
            } else {
                principal.require_delete_permission(effective_owner, created_at, "dish photo")?;
            }
        }

        let tx = conn.transaction()?;
        tx.execute("DELETE FROM dish_photos WHERE id = ?1", params![photo_id])?;
        let (next_cover_id, next_cover_path) = sync_dish_cover_path(&tx, &dish_id)?;
        record_audit_log(
            &tx,
            &principal,
            if dish_stage == "prep" {
                "prep_dish.photo.delete"
            } else {
                "dish.photo.delete"
            },
            "dish_photo",
            Some(&photo_id),
            &format!("删除菜品照片 (dish={dish_id})"),
        );
        tx.commit()?;

        let (rem_img, rem_thumb) = if media_asset_id.is_none() {
            (Some(img_path), thumb_path)
        } else {
            (None, None)
        };
        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        let today = today_local(&settings.timezone);
        let dish = load_dishes_hydrated(
            &conn,
            &principal.user.id,
            principal.user.is_admin,
            &today,
            true,
            Some(&dish_id),
            None,
            None,
        )?
        .into_iter()
        .next();
        (rem_img, rem_thumb, next_cover_id, next_cover_path, dish)
    };

    remove_file(&state, remove_img.as_deref()).await;
    remove_file(&state, remove_thumb.as_deref()).await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "coverPhotoId": cover_photo_id,
        "coverImagePath": cover_image_path,
        "dish": dish
    })))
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
