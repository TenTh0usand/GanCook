use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, ScopedAuth, UserSummary,
};
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::routes::meals::parse_cents_flexible;
use crate::routes::media::{load_media_asset, MediaAssetItem};
use crate::state::AppState;
use crate::time_util::{is_valid_date, now_sec, today_local};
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

pub const MAX_JOURNAL_DISHES: usize = 50;

fn normalize_and_validate_dish_ids(raw: &[String]) -> AppResult<Vec<String>> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for did in raw {
        let clean = did.trim();
        if clean.is_empty() {
            continue;
        }
        if seen.insert(clean.to_string()) {
            out.push(clean.to_string());
        }
    }
    if out.len() > MAX_JOURNAL_DISHES {
        return Err(AppError::bad_request(
            "TOO_MANY_DISHES",
            format!("At most {MAX_JOURNAL_DISHES} dishes can be linked to a journal entry"),
        ));
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalMediaItem {
    pub id: String,
    pub media_id: String,
    pub caption: Option<String>,
    pub sort: i64,
    pub media: MediaAssetItem,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalDishRef {
    pub id: String,
    pub name: String,
    pub image_path: Option<String>,
    pub menu_stage: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalSummary {
    pub id: String,
    pub section: String,
    pub note_type: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub excerpt: String,
    pub visited_at: String,
    pub venue_id: Option<String>,
    pub venue_name: Option<String>,
    pub city: Option<String>,
    pub district: Option<String>,
    pub cuisine_category: Option<String>,
    pub tags: Vec<String>,
    pub score_x10: Option<i64>,
    pub cost_cents: Option<i64>,
    pub headcount: Option<i64>,
    pub meal_id: Option<String>,
    pub cover_media: Option<MediaAssetItem>,
    pub media_count: usize,
    pub has_live_photo: bool,
    pub dishes: Vec<JournalDishRef>,
    pub pinned: bool,
    pub status: String,
    pub author: Option<UserSummary>,
    pub created_at: i64,
    pub updated_at: i64,
    pub can_edit: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalDetail {
    #[serde(flatten)]
    pub summary: JournalSummary,
    pub body_md: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SameVenueHistoryItem {
    pub id: String,
    pub section: String,
    pub title: String,
    pub visited_at: String,
    pub score_x10: Option<i64>,
    pub cost_cents: Option<i64>,
    pub cover_thumb_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FacetCount {
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VenueFacet {
    pub name: String,
    pub visit_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YearFacet {
    pub year: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DishFacet {
    pub id: String,
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteTypeCounts {
    pub daily: usize,
    pub recipe: usize,
    pub practice: usize,
    pub tip: usize,
    pub unclassified: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalFacets {
    pub cities: Vec<FacetCount>,
    pub categories: Vec<FacetCount>,
    pub venues: Vec<VenueFacet>,
    pub years: Vec<YearFacet>,
    pub tags: Vec<FacetCount>,
    pub dishes: Vec<DishFacet>,
    pub note_type_counts: NoteTypeCounts,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListJournalsResponse {
    pub total: usize,
    pub journals: Vec<JournalSummary>,
    pub facets: JournalFacets,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalDetailResponse {
    pub journal: JournalDetail,
    pub media: Vec<JournalMediaItem>,
    pub dishes: Vec<JournalDishRef>,
    pub same_venue_history: Vec<SameVenueHistoryItem>,
}

fn deserialize_opt_bool_flexible<'de, D>(deserializer: D) -> Result<Option<bool>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val = Option::<JsonValue>::deserialize(deserializer)?;
    let Some(v) = val else {
        return Ok(None);
    };
    match v {
        JsonValue::Bool(b) => Ok(Some(b)),
        JsonValue::Number(n) => Ok(Some(n.as_i64().unwrap_or(0) != 0)),
        JsonValue::String(s) => match s.trim().to_ascii_lowercase().as_str() {
            "" => Ok(None),
            "1" | "true" | "yes" | "on" => Ok(Some(true)),
            "0" | "false" | "no" | "off" => Ok(Some(false)),
            _ => Ok(None),
        },
        _ => Ok(None),
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListJournalsQuery {
    pub section: Option<String>,
    pub note_type: Option<String>,
    pub note_quick: Option<String>,
    pub city: Option<String>,
    pub category: Option<String>,
    pub venue: Option<String>,
    pub tag: Option<String>,
    pub dish_id: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_bool_flexible")]
    pub has_live: Option<bool>,
    pub min_score: Option<f64>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub q: Option<String>,
    pub status: Option<String>,
    pub sort: Option<String>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalMediaInput {
    pub media_id: String,
    pub caption: Option<String>,
}

fn deserialize_nullable_opt_f64<'de, D>(
    deserializer: D,
) -> Result<Option<Option<f64>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<f64>::deserialize(deserializer)?))
}

fn deserialize_nullable_opt_string<'de, D>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveJournalInput {
    pub section: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_opt_string")]
    pub note_type: Option<Option<String>>,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub body_md: Option<String>,
    pub visited_at: Option<String>,
    pub venue_name: Option<String>,
    pub city: Option<String>,
    pub district: Option<String>,
    pub cuisine_category: Option<String>,
    pub tags: Option<JsonValue>,
    #[serde(default, deserialize_with = "deserialize_nullable_opt_f64")]
    pub score_x10: Option<Option<f64>>,
    #[serde(default, deserialize_with = "deserialize_nullable_opt_f64")]
    pub score: Option<Option<f64>>,
    pub cost: Option<JsonValue>,
    pub cost_cents: Option<i64>,
    pub headcount: Option<i64>,
    pub meal_id: Option<String>,
    pub cover_media_id: Option<String>,
    pub media: Option<Vec<JournalMediaInput>>,
    pub media_ids: Option<Vec<String>>,
    pub dish_ids: Option<Vec<String>>,
    pub pinned: Option<bool>,
    pub status: Option<String>,
}

fn normalize_section(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some("shouza") => "shouza",
        _ => "shijing",
    }
}

/// Strictly accept only the 4 canonical Kitchen Note types (`daily | recipe | practice | tip`).
/// Unknown, empty, or missing values are stored as `None` (unclassified); never inferred.
pub fn normalize_note_type(raw: Option<&str>) -> Option<String> {
    match raw.map(str::trim) {
        Some("daily") => Some("daily".to_string()),
        Some("recipe") => Some("recipe".to_string()),
        Some("practice") => Some("practice".to_string()),
        Some("tip") => Some("tip".to_string()),
        _ => None,
    }
}

fn normalize_status(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some("draft") => "draft",
        Some("archived") => "archived",
        _ => "published",
    }
}

fn parse_tags_json(val: Option<&JsonValue>) -> Vec<String> {
    let raw_list: Vec<String> = match val {
        Some(JsonValue::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(ToString::to_string))
            .collect(),
        Some(JsonValue::String(s)) => s
            .split(|c: char| c == ',' || c == '，' || c == '、' || c.is_whitespace())
            .map(ToString::to_string)
            .collect(),
        _ => Vec::new(),
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for t in raw_list {
        let clean: String = t.trim().chars().take(16).collect();
        if !clean.is_empty() && seen.insert(clean.to_lowercase()) {
            out.push(clean);
            if out.len() >= 12 {
                break;
            }
        }
    }
    out
}

/// Strictly parse score inputs without conflating `score_x10` (5..=50) and `score` (0.5..=5.0):
/// - `score_x10` is ALWAYS on the 10x scale (`5` = 0.5 stars, `50` = 5.0 stars).
/// - `score` is ALWAYS on the star scale (`0.5`..`5.0`, converted via `* 10.0`).
fn parse_score_x10_strict(score_x10: Option<f64>, score: Option<f64>) -> Option<i64> {
    if let Some(v) = score_x10 {
        if v.is_finite() && v > 0.0 {
            return Some((v.round() as i64).clamp(5, 50));
        }
    }
    if let Some(v) = score {
        if v.is_finite() && v > 0.0 {
            return Some(((v * 10.0).round() as i64).clamp(5, 50));
        }
    }
    None
}

/// Parse `minScore` query filter: values <= 5.0 are star scale (0.5..5.0 -> 5..50),
/// values > 5.0 are accepted as x10 scale (6..50).
fn parse_min_score_x10(min_score: f64) -> Option<i64> {
    if !min_score.is_finite() || min_score <= 0.0 {
        return None;
    }
    let scaled = if min_score <= 5.0 {
        min_score * 10.0
    } else {
        min_score
    };
    Some((scaled.round() as i64).clamp(5, 50))
}

fn make_excerpt(body_md: &str) -> String {
    let plain: String = body_md
        .lines()
        .map(|l| l.trim().trim_start_matches(['#', '>', '-', '*', ' ']))
        .filter(|l| !l.is_empty() && !l.starts_with("!["))
        .collect::<Vec<_>>()
        .join(" ");
    let chars: Vec<char> = plain.chars().collect();
    if chars.len() <= 140 {
        plain
    } else {
        let mut s: String = chars.into_iter().take(140).collect();
        s.push('…');
        s
    }
}

struct RawJournalRow {
    id: String,
    section: String,
    note_type: Option<String>,
    title: String,
    subtitle: Option<String>,
    body_md: String,
    visited_at: String,
    venue_id: Option<String>,
    venue_name: Option<String>,
    city: Option<String>,
    district: Option<String>,
    cuisine_category: Option<String>,
    tags: Vec<String>,
    score_x10: Option<i64>,
    cost_cents: Option<i64>,
    headcount: Option<i64>,
    meal_id: Option<String>,
    cover_media_id: Option<String>,
    pinned: bool,
    status: String,
    author: Option<UserSummary>,
    created_at: i64,
    updated_at: i64,
}

fn fetch_raw_journals(conn: &Connection, single_id: Option<&str>) -> AppResult<Vec<RawJournalRow>> {
    let base_sql = "SELECT j.id, j.section, j.title, j.subtitle, j.body_md, j.visited_at,
                           j.venue_id, COALESCE(j.venue_name, v.name), j.city, j.district,
                           j.cuisine_category, j.tags, j.score_x10, j.cost_cents, j.headcount,
                           j.meal_id, j.cover_media_id, j.pinned, j.status,
                           u.id, u.name, u.avatar_path, u.is_admin, j.created_at, j.updated_at,
                           j.note_type
                    FROM food_journals j
                    LEFT JOIN venues v ON v.id = j.venue_id
                    LEFT JOIN users u ON u.id = j.author_id";

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<RawJournalRow> {
        let tags_raw: String = r.get(11)?;
        let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
        let uid: Option<String> = r.get(19)?;
        let author = uid.map(|id| UserSummary {
            id,
            name: r.get::<_, Option<String>>(20).unwrap_or(None).unwrap_or_default(),
            avatar_path: r.get::<_, Option<String>>(21).unwrap_or(None),
            is_admin: r.get::<_, Option<i64>>(22).unwrap_or(None).unwrap_or(0) != 0,
        });
        let raw_note_type: Option<String> = r.get(25)?;
        Ok(RawJournalRow {
            id: r.get(0)?,
            section: r.get(1)?,
            note_type: normalize_note_type(raw_note_type.as_deref()),
            title: r.get(2)?,
            subtitle: r.get(3)?,
            body_md: r.get(4)?,
            visited_at: r.get(5)?,
            venue_id: r.get(6)?,
            venue_name: r.get(7)?,
            city: r.get(8)?,
            district: r.get(9)?,
            cuisine_category: r.get(10)?,
            tags,
            score_x10: r.get(12)?,
            cost_cents: r.get(13)?,
            headcount: r.get(14)?,
            meal_id: r.get(15)?,
            cover_media_id: r.get(16)?,
            pinned: r.get::<_, i64>(17)? != 0,
            status: r.get(18)?,
            author,
            created_at: r.get(23)?,
            updated_at: r.get(24)?,
        })
    };

    if let Some(id) = single_id {
        let mut stmt = conn.prepare(&format!("{base_sql} WHERE j.id = ?1"))?;
        let rows = stmt
            .query_map(params![id], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    } else {
        let mut stmt = conn.prepare(&format!(
            "{base_sql} ORDER BY j.pinned DESC, j.visited_at DESC, j.created_at DESC, j.id ASC"
        ))?;
        let rows = stmt
            .query_map([], map_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}

fn load_journal_media_map(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    journal_ids: &HashSet<&str>,
) -> AppResult<HashMap<String, Vec<JournalMediaItem>>> {
    let mut map: HashMap<String, Vec<JournalMediaItem>> = HashMap::new();
    if journal_ids.is_empty() {
        return Ok(map);
    }
    let mut stmt = conn.prepare(
        "SELECT jm.id, jm.journal_id, jm.media_id, jm.caption, jm.sort,
                m.kind, m.image_path, m.thumb_path, m.live_video_path, m.live_video_mime,
                m.live_duration_ms, m.width, m.height, m.size_bytes, m.uploaded_by, m.created_at
         FROM journal_media jm
         INNER JOIN media_assets m ON m.id = jm.media_id
         ORDER BY jm.sort ASC, jm.created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        let jid: String = r.get(1)?;
        let media_id: String = r.get(2)?;
        let uploaded_by: Option<String> = r.get(14)?;
        let can_delete = me_is_admin || uploaded_by.as_deref() == Some(me_id);
        Ok((
            jid,
            JournalMediaItem {
                id: r.get(0)?,
                media_id: media_id.clone(),
                caption: r.get(3)?,
                sort: r.get(4)?,
                media: MediaAssetItem {
                    id: media_id,
                    kind: r.get(5)?,
                    image_path: r.get(6)?,
                    thumb_path: r.get(7)?,
                    live_video_path: r.get(8)?,
                    live_video_mime: r.get(9)?,
                    live_duration_ms: r.get(10)?,
                    width: r.get(11)?,
                    height: r.get(12)?,
                    size_bytes: r.get(13)?,
                    uploaded_by,
                    created_at: r.get(15)?,
                    can_delete,
                },
            },
        ))
    })?;
    for row in rows {
        let (jid, item) = row?;
        if journal_ids.contains(jid.as_str()) {
            map.entry(jid).or_default().push(item);
        }
    }
    Ok(map)
}

fn load_journal_dishes_map(
    conn: &Connection,
    journal_ids: &HashSet<&str>,
) -> AppResult<HashMap<String, Vec<JournalDishRef>>> {
    let mut map: HashMap<String, Vec<JournalDishRef>> = HashMap::new();
    if journal_ids.is_empty() {
        return Ok(map);
    }
    let mut stmt = conn.prepare(
        "SELECT jd.journal_id, d.id, d.name, d.image_path, d.menu_stage
         FROM journal_dishes jd
         INNER JOIN dishes d ON d.id = jd.dish_id
         ORDER BY jd.sort ASC, d.name ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            JournalDishRef {
                id: r.get(1)?,
                name: r.get(2)?,
                image_path: r.get(3)?,
                menu_stage: r.get(4)?,
            },
        ))
    })?;
    for row in rows {
        let (jid, dref) = row?;
        if journal_ids.contains(jid.as_str()) {
            map.entry(jid).or_default().push(dref);
        }
    }
    Ok(map)
}

fn hydrate_journal_summary(
    conn: &Connection,
    row: RawJournalRow,
    me_id: &str,
    me_is_admin: bool,
    media_list: &[JournalMediaItem],
    dishes: Vec<JournalDishRef>,
) -> AppResult<(JournalSummary, String)> {
    let cover_media = if let Some(ref cid) = row.cover_media_id {
        media_list
            .iter()
            .find(|m| m.media_id == *cid)
            .map(|m| m.media.clone())
            .or_else(|| load_media_asset(conn, cid, me_id, me_is_admin).ok().flatten())
    } else {
        media_list.first().map(|m| m.media.clone())
    };
    let has_live_photo = media_list.iter().any(|m| m.media.kind == "live_photo")
        || cover_media
            .as_ref()
            .is_some_and(|m| m.kind == "live_photo");
    let author_id = row.author.as_ref().map(|u| u.id.as_str());
    let can_edit = me_is_admin || author_id == Some(me_id);
    let excerpt = make_excerpt(&row.body_md);

    let summary = JournalSummary {
        id: row.id,
        section: row.section,
        note_type: row.note_type,
        title: row.title,
        subtitle: row.subtitle,
        excerpt,
        visited_at: row.visited_at,
        venue_id: row.venue_id,
        venue_name: row.venue_name,
        city: row.city,
        district: row.district,
        cuisine_category: row.cuisine_category,
        tags: row.tags,
        score_x10: row.score_x10,
        cost_cents: row.cost_cents,
        headcount: row.headcount,
        meal_id: row.meal_id,
        cover_media,
        media_count: media_list.len(),
        has_live_photo,
        dishes,
        pinned: row.pinned,
        status: row.status,
        author: row.author,
        created_at: row.created_at,
        updated_at: row.updated_at,
        can_edit,
        can_delete: can_edit,
    };
    Ok((summary, row.body_md))
}

fn compute_facets(
    rows: &[RawJournalRow],
    dishes_by_journal: &HashMap<String, Vec<JournalDishRef>>,
) -> JournalFacets {
    let mut city_cnt: HashMap<String, usize> = HashMap::new();
    let mut cat_cnt: HashMap<String, usize> = HashMap::new();
    let mut venue_cnt: HashMap<String, usize> = HashMap::new();
    let mut year_cnt: HashMap<String, usize> = HashMap::new();
    let mut tag_cnt: HashMap<String, (String, usize)> = HashMap::new();
    let mut dish_cnt: HashMap<String, (String, usize)> = HashMap::new();

    for r in rows {
        if let Some(ref c) = r.city {
            let t = c.trim();
            if !t.is_empty() {
                *city_cnt.entry(t.to_string()).or_insert(0) += 1;
            }
        }
        if let Some(ref cat) = r.cuisine_category {
            let t = cat.trim();
            if !t.is_empty() {
                *cat_cnt.entry(t.to_string()).or_insert(0) += 1;
            }
        }
        if let Some(ref v) = r.venue_name {
            let t = v.trim();
            if !t.is_empty() {
                *venue_cnt.entry(t.to_string()).or_insert(0) += 1;
            }
        }
        if r.visited_at.len() >= 4 {
            *year_cnt.entry(r.visited_at[..4].to_string()).or_insert(0) += 1;
        }
        let mut seen_tags_for_row: HashSet<String> = HashSet::new();
        for tag in &r.tags {
            let t = tag.trim();
            if !t.is_empty() {
                let key = t.to_lowercase();
                if seen_tags_for_row.insert(key.clone()) {
                    let entry = tag_cnt
                        .entry(key)
                        .or_insert_with(|| (t.to_string(), 0));
                    entry.1 += 1;
                }
            }
        }
        if let Some(dlist) = dishes_by_journal.get(&r.id) {
            let mut seen_for_row = HashSet::new();
            for d in dlist {
                if seen_for_row.insert(d.id.as_str()) {
                    let entry = dish_cnt
                        .entry(d.id.clone())
                        .or_insert_with(|| (d.name.clone(), 0));
                    entry.1 += 1;
                }
            }
        }
    }

    let mut cities: Vec<FacetCount> = city_cnt
        .into_iter()
        .map(|(name, count)| FacetCount { name, count })
        .collect();
    cities.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    let mut categories: Vec<FacetCount> = cat_cnt
        .into_iter()
        .map(|(name, count)| FacetCount { name, count })
        .collect();
    categories.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    let mut venues: Vec<VenueFacet> = venue_cnt
        .into_iter()
        .map(|(name, visit_count)| VenueFacet { name, visit_count })
        .collect();
    venues.sort_by(|a, b| {
        b.visit_count
            .cmp(&a.visit_count)
            .then_with(|| a.name.cmp(&b.name))
    });

    let mut years: Vec<YearFacet> = year_cnt
        .into_iter()
        .map(|(year, count)| YearFacet { year, count })
        .collect();
    years.sort_by(|a, b| b.year.cmp(&a.year));

    let mut tags: Vec<FacetCount> = tag_cnt
        .into_iter()
        .map(|(_key, (name, count))| FacetCount { name, count })
        .collect();
    tags.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    let mut dishes: Vec<DishFacet> = dish_cnt
        .into_iter()
        .map(|(id, (name, count))| DishFacet { id, name, count })
        .collect();
    dishes.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    JournalFacets {
        cities,
        categories,
        venues,
        years,
        tags,
        dishes,
        note_type_counts: NoteTypeCounts::default(),
    }
}

fn compute_note_type_counts(rows: &[RawJournalRow]) -> NoteTypeCounts {
    let mut counts = NoteTypeCounts::default();
    for r in rows {
        match r.note_type.as_deref() {
            Some("daily") => counts.daily += 1,
            Some("recipe") => counts.recipe += 1,
            Some("practice") => counts.practice += 1,
            Some("tip") => counts.tip += 1,
            _ => counts.unclassified += 1,
        }
    }
    counts
}

fn load_live_journal_ids(conn: &Connection) -> AppResult<HashSet<String>> {
    let mut set = HashSet::new();
    let mut stmt = conn.prepare(
        "SELECT DISTINCT jm.journal_id
         FROM journal_media jm
         INNER JOIN media_assets m ON m.id = jm.media_id
         WHERE m.kind = 'live_photo'
         UNION
         SELECT j.id
         FROM food_journals j
         INNER JOIN media_assets m ON m.id = j.cover_media_id
         WHERE m.kind = 'live_photo'",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    for row in rows {
        set.insert(row?);
    }
    Ok(set)
}

pub fn list_journals_core(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    q: &ListJournalsQuery,
) -> AppResult<ListJournalsResponse> {
    let mut rows = fetch_raw_journals(conn, None)?;

    // Section & status scoping (facets reflect the active section + status scope)
    let section_filter = q
        .section
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");
    if let Some(sec) = section_filter {
        rows.retain(|r| r.section == sec);
    }

    let status_filter = q.status.as_deref().map(str::trim).unwrap_or("published");
    if status_filter != "all" {
        rows.retain(|r| r.status == status_filter);
    }

    let scoped_ids: HashSet<&str> = rows.iter().map(|r| r.id.as_str()).collect();
    let scoped_dishes_map = load_journal_dishes_map(conn, &scoped_ids)?;
    let mut facets = compute_facets(&rows, &scoped_dishes_map);

    // Apply multi-dimensional filters
    if let Some(city) = q.city.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = city.to_lowercase();
        rows.retain(|r| {
            r.city
                .as_deref()
                .is_some_and(|c| c.to_lowercase() == needle)
        });
    }
    if let Some(cat) = q.category.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = cat.to_lowercase();
        rows.retain(|r| {
            r.cuisine_category
                .as_deref()
                .is_some_and(|c| c.to_lowercase() == needle)
        });
    }
    if let Some(venue) = q.venue.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = venue.to_lowercase();
        rows.retain(|r| {
            r.venue_name
                .as_deref()
                .is_some_and(|v| v.to_lowercase().contains(&needle))
        });
    }
    if let Some(tag) = q.tag.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = tag.to_lowercase();
        rows.retain(|r| r.tags.iter().any(|t| t.to_lowercase() == needle));
    }
    if let Some(dish_id) = q.dish_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        rows.retain(|r| {
            scoped_dishes_map
                .get(&r.id)
                .is_some_and(|list| list.iter().any(|d| d.id == dish_id))
        });
    }
    if let Some(want_live) = q.has_live {
        let live_ids = load_live_journal_ids(conn)?;
        rows.retain(|r| live_ids.contains(&r.id) == want_live);
    }
    if let Some(min_sc) = q.min_score.and_then(parse_min_score_x10) {
        rows.retain(|r| r.score_x10.is_some_and(|s| s >= min_sc));
    }
    if let Some(from) = q.from.as_deref().filter(|d| is_valid_date(d)) {
        rows.retain(|r| r.visited_at.as_str() >= from);
    }
    if let Some(to) = q.to.as_deref().filter(|d| is_valid_date(d)) {
        rows.retain(|r| r.visited_at.as_str() <= to);
    }
    if let Some(kw) = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = kw.to_lowercase();
        rows.retain(|r| {
            r.title.to_lowercase().contains(&needle)
                || r.subtitle
                    .as_deref()
                    .is_some_and(|s| s.to_lowercase().contains(&needle))
                || r.body_md.to_lowercase().contains(&needle)
                || r.venue_name
                    .as_deref()
                    .is_some_and(|v| v.to_lowercase().contains(&needle))
                || r.city
                    .as_deref()
                    .is_some_and(|c| c.to_lowercase().contains(&needle))
                || r.cuisine_category
                    .as_deref()
                    .is_some_and(|c| c.to_lowercase().contains(&needle))
                || r.tags.iter().any(|t| t.to_lowercase().contains(&needle))
        });
    }

    // Compute noteTypeCounts AFTER dishId/tag/search filters and BEFORE noteType/noteQuick filters
    // so quick-nav and type counts accurately reflect the active dish/tag intersection.
    facets.note_type_counts = compute_note_type_counts(&rows);

    // Exact noteType takes precedence over noteQuick. Legacy unclassified notes (NULL) NEVER
    // leak into `daily` or `insights`; they appear only in `all` or exact `noteType=unclassified`.
    let exact_note_type = q
        .note_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");
    if let Some(nt) = exact_note_type {
        match nt {
            "daily" | "recipe" | "practice" | "tip" => {
                rows.retain(|r| r.note_type.as_deref() == Some(nt));
            }
            "unclassified" => {
                rows.retain(|r| {
                    !matches!(
                        r.note_type.as_deref(),
                        Some("daily" | "recipe" | "practice" | "tip")
                    )
                });
            }
            _ => rows.clear(),
        }
    } else if let Some(quick) = q.note_quick.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        match quick {
            "daily" => rows.retain(|r| r.note_type.as_deref() == Some("daily")),
            "insights" => rows.retain(|r| {
                matches!(r.note_type.as_deref(), Some("recipe" | "practice" | "tip"))
            }),
            _ => {}
        }
    }

    match q.sort.as_deref() {
        Some("score_desc") => rows.sort_by(|a, b| {
            b.score_x10
                .unwrap_or(0)
                .cmp(&a.score_x10.unwrap_or(0))
                .then_with(|| b.visited_at.cmp(&a.visited_at))
                .then_with(|| b.created_at.cmp(&a.created_at))
                .then_with(|| a.id.cmp(&b.id))
        }),
        Some("updated_desc") => rows.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| a.id.cmp(&b.id))
        }),
        Some("visited_desc") => rows.sort_by(|a, b| {
            b.visited_at
                .cmp(&a.visited_at)
                .then_with(|| b.created_at.cmp(&a.created_at))
                .then_with(|| a.id.cmp(&b.id))
        }),
        _ if section_filter == Some("shouza") => rows.sort_by(|a, b| {
            b.visited_at
                .cmp(&a.visited_at)
                .then_with(|| b.created_at.cmp(&a.created_at))
                .then_with(|| a.id.cmp(&b.id))
        }),
        _ => rows.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.visited_at.cmp(&a.visited_at))
                .then_with(|| b.created_at.cmp(&a.created_at))
                .then_with(|| a.id.cmp(&b.id))
        }),
    }

    let total = rows.len();
    let offset = q.offset.unwrap_or(0);
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    let page: Vec<RawJournalRow> = rows.into_iter().skip(offset).take(limit).collect();

    let ids: HashSet<&str> = page.iter().map(|r| r.id.as_str()).collect();
    let media_map = load_journal_media_map(conn, me_id, me_is_admin, &ids)?;
    let dishes_map = load_journal_dishes_map(conn, &ids)?;

    let mut journals = Vec::with_capacity(page.len());
    for row in page {
        let jid = row.id.clone();
        let mlist = media_map.get(&jid).map(Vec::as_slice).unwrap_or(&[]);
        let dlist = dishes_map.get(&jid).cloned().unwrap_or_default();
        let (summary, _) = hydrate_journal_summary(conn, row, me_id, me_is_admin, mlist, dlist)?;
        journals.push(summary);
    }

    Ok(ListJournalsResponse {
        total,
        journals,
        facets,
    })
}

pub async fn list_journals(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Query(q): Query<ListJournalsQuery>,
) -> AppResult<Json<ListJournalsResponse>> {
    principal.require_scope("read:journals")?;
    let conn = state.db.get()?;
    let resp = list_journals_core(&conn, &principal.user.id, principal.user.is_admin, &q)?;
    Ok(Json(resp))
}

pub fn get_journal_detail_core(
    conn: &Connection,
    me_id: &str,
    me_is_admin: bool,
    id: &str,
) -> AppResult<JournalDetailResponse> {
    let raw = fetch_raw_journals(conn, Some(id))?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("JOURNAL_NOT_FOUND", "Journal entry not found"))?;

    let mut ids = HashSet::new();
    ids.insert(id);
    let mut media_map = load_journal_media_map(conn, me_id, me_is_admin, &ids)?;
    let mut dishes_map = load_journal_dishes_map(conn, &ids)?;
    let media = media_map.remove(id).unwrap_or_default();
    let dishes = dishes_map.remove(id).unwrap_or_default();

    let venue_id_cmp = raw.venue_id.clone();
    let venue_name_cmp = raw.venue_name.clone();

    let (summary, body_md) =
        hydrate_journal_summary(conn, raw, me_id, me_is_admin, &media, dishes.clone())?;

    // Same-venue visit history (supports multiple visits to the same restaurant/shop!)
    let mut same_venue_history = Vec::new();
    if venue_id_cmp.is_some() || venue_name_cmp.as_deref().is_some_and(|v| !v.trim().is_empty()) {
        let venue_lower = venue_name_cmp.as_deref().unwrap_or("").trim().to_lowercase();
        let mut stmt = conn.prepare(
            "SELECT j.id, j.section, j.title, j.visited_at, j.score_x10, j.cost_cents,
                    j.venue_id, COALESCE(j.venue_name, v.name), m.thumb_path
             FROM food_journals j
             LEFT JOIN venues v ON v.id = j.venue_id
             LEFT JOIN media_assets m ON m.id = j.cover_media_id
             WHERE j.id != ?1 AND j.status != 'archived'
             ORDER BY j.visited_at DESC, j.created_at DESC",
        )?;
        let rows = stmt.query_map(params![id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<i64>>(4)?,
                r.get::<_, Option<i64>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, Option<String>>(8)?,
            ))
        })?;
        for row in rows {
            let (oid, sec, title, visited_at, score_x10, cost_cents, vid, vname, cover_thumb_path) =
                row?;
            let id_match = venue_id_cmp.is_some() && vid == venue_id_cmp;
            let name_match = !venue_lower.is_empty()
                && vname
                    .as_deref()
                    .is_some_and(|n| n.trim().to_lowercase() == venue_lower);
            if id_match || name_match {
                same_venue_history.push(SameVenueHistoryItem {
                    id: oid,
                    section: sec,
                    title,
                    visited_at,
                    score_x10,
                    cost_cents,
                    cover_thumb_path,
                });
            }
        }
    }

    Ok(JournalDetailResponse {
        journal: JournalDetail { summary, body_md },
        media,
        dishes,
        same_venue_history,
    })
}

pub async fn get_journal_detail(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<JournalDetailResponse>> {
    principal.require_scope("read:journals")?;
    let conn = state.db.get()?;
    let resp = get_journal_detail_core(&conn, &principal.user.id, principal.user.is_admin, &id)?;
    Ok(Json(resp))
}

fn upsert_venue(conn: &Connection, venue_name: Option<&str>) -> AppResult<Option<String>> {
    let Some(vname) = venue_name.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let clean: String = vname.chars().take(60).collect();
    if let Some(vid) = conn
        .query_row(
            "SELECT id FROM venues WHERE name = ?1",
            params![clean],
            |r| r.get::<_, String>(0),
        )
        .optional()?
    {
        return Ok(Some(vid));
    }
    let new_vid = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO venues (id, name, created_at) VALUES (?1, ?2, ?3)",
        params![new_vid, clean, now_sec()],
    )?;
    Ok(Some(new_vid))
}

fn resolve_media_entries(input: &SaveJournalInput) -> Option<Vec<(String, Option<String>)>> {
    if let Some(ref media_list) = input.media {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for item in media_list.iter().take(60) {
            let mid = item.media_id.trim();
            if !mid.is_empty() && seen.insert(mid.to_string()) {
                let caption = item
                    .caption
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.chars().take(200).collect::<String>());
                out.push((mid.to_string(), caption));
            }
        }
        return Some(out);
    }
    if let Some(ref media_ids) = input.media_ids {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for raw in media_ids.iter().take(60) {
            let mid = raw.trim();
            if !mid.is_empty() && seen.insert(mid.to_string()) {
                out.push((mid.to_string(), None));
            }
        }
        return Some(out);
    }
    None
}

pub fn create_journal_core(
    conn: &mut Connection,
    default_tz: &str,
    me_id: &str,
    me_is_admin: bool,
    input: &SaveJournalInput,
) -> AppResult<JournalDetailResponse> {
    let title: String = input
        .title
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(100)
        .collect();
    if title.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_TITLE",
            "Journal title is required",
        ));
    }

    let settings = get_family_settings(conn, default_tz)?;
    let section = normalize_section(input.section.as_deref());
    let note_type = if section == "shouza" {
        normalize_note_type(input.note_type.as_ref().and_then(|o| o.as_deref()))
    } else {
        None
    };
    let status = normalize_status(input.status.as_deref());
    let subtitle = input
        .subtitle
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(160).collect::<String>());
    let body_md: String = input
        .body_md
        .as_deref()
        .unwrap_or("")
        .trim()
        .chars()
        .take(100_000)
        .collect();
    let visited_at = input
        .visited_at
        .as_deref()
        .filter(|d| is_valid_date(d))
        .map(ToString::to_string)
        .unwrap_or_else(|| today_local(&settings.timezone));
    let venue_name = input
        .venue_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(60).collect::<String>());
    let city = input
        .city
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(40).collect::<String>());
    let district = input
        .district
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(40).collect::<String>());
    let cuisine_category = input
        .cuisine_category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(40).collect::<String>());
    let tags = parse_tags_json(input.tags.as_ref());
    let tags_json = serde_json::to_string(&tags)?;
    let score_x10 = parse_score_x10_strict(
        input.score_x10.flatten(),
        input.score.flatten(),
    );
    let cost_cents = input
        .cost_cents
        .filter(|&c| (0..=100_000_000).contains(&c))
        .or_else(|| parse_cents_flexible(input.cost.as_ref()));
    let headcount = input.headcount.filter(|&h| (1..=999).contains(&h));
    let pinned = i64::from(input.pinned.unwrap_or(false));

    let media_entries = resolve_media_entries(input).unwrap_or_default();
    let validated_dish_ids = match input.dish_ids {
        Some(ref list) => Some(normalize_and_validate_dish_ids(list)?),
        None => None,
    };

    let id = Uuid::new_v4().to_string();
    let now = now_sec();

    {
        let tx = conn.transaction()?;
        let venue_id = upsert_venue(&tx, venue_name.as_deref())?;

        let meal_id = match input.meal_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(mid) => {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM meals WHERE id = ?1)",
                    params![mid],
                    |r| r.get(0),
                )?;
                if exists {
                    Some(mid.to_string())
                } else {
                    None
                }
            }
            None => None,
        };

        let mut valid_media: Vec<(String, Option<String>)> = Vec::new();
        for (mid, cap) in media_entries {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM media_assets WHERE id = ?1)",
                params![mid],
                |r| r.get(0),
            )?;
            if exists {
                valid_media.push((mid, cap));
            }
        }

        let requested_cover = input
            .cover_media_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let cover_media_id = match requested_cover {
            Some(cid) => {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM media_assets WHERE id = ?1)",
                    params![cid],
                    |r| r.get(0),
                )?;
                if exists {
                    Some(cid)
                } else {
                    valid_media.first().map(|(m, _)| m.clone())
                }
            }
            None => valid_media.first().map(|(m, _)| m.clone()),
        };

        tx.execute(
            "INSERT INTO food_journals
             (id, section, note_type, title, subtitle, body_md, visited_at, venue_id, venue_name, city, district,
              cuisine_category, tags, score_x10, cost_cents, headcount, meal_id, cover_media_id,
              pinned, status, author_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
            params![
                id,
                section,
                note_type,
                title,
                subtitle,
                body_md,
                visited_at,
                venue_id,
                venue_name,
                city,
                district,
                cuisine_category,
                tags_json,
                score_x10,
                cost_cents,
                headcount,
                meal_id,
                cover_media_id,
                pinned,
                status,
                me_id,
                now,
                now
            ],
        )?;

        for (idx, (mid, cap)) in valid_media.into_iter().enumerate() {
            tx.execute(
                "INSERT INTO journal_media (id, journal_id, media_id, caption, sort, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![Uuid::new_v4().to_string(), id, mid, cap, idx as i64, now],
            )?;
        }

        if let Some(ref dish_ids) = validated_dish_ids {
            for (idx, clean) in dish_ids.iter().enumerate() {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1)",
                    params![clean],
                    |r| r.get(0),
                )?;
                if exists {
                    tx.execute(
                        "INSERT OR IGNORE INTO journal_dishes (journal_id, dish_id, sort) VALUES (?1, ?2, ?3)",
                        params![id, clean, idx as i64],
                    )?;
                }
            }
        }

        tx.commit()?;
    }

    get_journal_detail_core(conn, me_id, me_is_admin, &id)
}

pub async fn create_journal(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Json(input): Json<SaveJournalInput>,
) -> AppResult<Response> {
    principal.require_scope("write:journals")?;
    let me = &principal.user;
    let mut conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let detail = create_journal_core(&mut conn, &state.config.default_tz, &me.id, me.is_admin, &input)?;
    let jid = detail.journal.summary.id.clone();
    let title = detail.journal.summary.title.clone();
    let sec = detail.journal.summary.section.clone();
    let body_str = serde_json::to_string(&serde_json::json!({
        "id": jid,
        "journal": detail.journal,
        "media": detail.media,
        "dishes": detail.dishes,
        "sameVenueHistory": detail.same_venue_history
    }))?;

    record_audit_log(
        &conn,
        &principal,
        "journal.create",
        "journal",
        Some(&jid),
        &format!(
            "新建{}《{}》",
            if sec == "shouza" { "尚膳司手札" } else { "天子食经" },
            title
        ),
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "POST",
            "/api/v1/journals",
            201,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(201, body_str, false))
}

pub fn update_journal_core(
    conn: &mut Connection,
    me_id: &str,
    me_is_admin: bool,
    id: &str,
    input: &SaveJournalInput,
) -> AppResult<JournalDetailResponse> {
    let existing = fetch_raw_journals(conn, Some(id))?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("JOURNAL_NOT_FOUND", "Journal entry not found"))?;

    let owner_id = existing.author.as_ref().map(|u| u.id.as_str());
    if !me_is_admin && owner_id != Some(me_id) {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "Only author or admin can edit this journal entry",
        ));
    }

    let section = input
        .section
        .as_deref()
        .map(|s| normalize_section(Some(s)).to_string())
        .unwrap_or(existing.section);
    let note_type = if section != "shouza" {
        None
    } else if let Some(ref provided) = input.note_type {
        normalize_note_type(provided.as_deref())
    } else {
        existing.note_type
    };
    let status = input
        .status
        .as_deref()
        .map(|s| normalize_status(Some(s)).to_string())
        .unwrap_or(existing.status);
    let title = match input.title {
        Some(ref raw) => {
            let t: String = raw.trim().chars().take(100).collect();
            if t.is_empty() {
                return Err(AppError::bad_request(
                    "INVALID_TITLE",
                    "Journal title cannot be empty",
                ));
            }
            t
        }
        None => existing.title,
    };
    let subtitle = match input.subtitle {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(160).collect::<String>())
            }
        }
        None => existing.subtitle,
    };
    let body_md = match input.body_md {
        Some(ref raw) => raw.trim().chars().take(100_000).collect(),
        None => existing.body_md,
    };
    let visited_at = match input.visited_at.as_deref().filter(|d| is_valid_date(d)) {
        Some(d) => d.to_string(),
        None => existing.visited_at,
    };
    let venue_name = match input.venue_name {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(60).collect::<String>())
            }
        }
        None => existing.venue_name,
    };
    let city = match input.city {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(40).collect::<String>())
            }
        }
        None => existing.city,
    };
    let district = match input.district {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(40).collect::<String>())
            }
        }
        None => existing.district,
    };
    let cuisine_category = match input.cuisine_category {
        Some(ref raw) => {
            let t = raw.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.chars().take(40).collect::<String>())
            }
        }
        None => existing.cuisine_category,
    };
    let tags_json = if input.tags.is_some() {
        serde_json::to_string(&parse_tags_json(input.tags.as_ref()))?
    } else {
        serde_json::to_string(&existing.tags)?
    };
    let score_x10 = if input.score_x10.is_some() || input.score.is_some() {
        parse_score_x10_strict(input.score_x10.flatten(), input.score.flatten())
    } else {
        existing.score_x10
    };
    let cost_cents = if input.cost_cents.is_some() || input.cost.is_some() {
        input
            .cost_cents
            .filter(|&c| (0..=100_000_000).contains(&c))
            .or_else(|| parse_cents_flexible(input.cost.as_ref()))
    } else {
        existing.cost_cents
    };
    let headcount = if input.headcount.is_some() {
        input.headcount.filter(|&h| (1..=999).contains(&h))
    } else {
        existing.headcount
    };
    let pinned = i64::from(input.pinned.unwrap_or(existing.pinned));
    let media_replacement = resolve_media_entries(input);
    let validated_dish_ids = match input.dish_ids {
        Some(ref list) => Some(normalize_and_validate_dish_ids(list)?),
        None => None,
    };
    let now = now_sec();

    {
        let tx = conn.transaction()?;
        let venue_id = if input.venue_name.is_some() {
            upsert_venue(&tx, venue_name.as_deref())?
        } else {
            existing.venue_id
        };

        let mut new_cover = existing.cover_media_id;
        if let Some(entries) = media_replacement {
            tx.execute("DELETE FROM journal_media WHERE journal_id = ?1", params![id])?;
            let mut first_valid: Option<String> = None;
            for (idx, (mid, cap)) in entries.into_iter().enumerate() {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM media_assets WHERE id = ?1)",
                    params![mid],
                    |r| r.get(0),
                )?;
                if exists {
                    if first_valid.is_none() {
                        first_valid = Some(mid.clone());
                    }
                    tx.execute(
                        "INSERT INTO journal_media (id, journal_id, media_id, caption, sort, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![Uuid::new_v4().to_string(), id, mid, cap, idx as i64, now],
                    )?;
                }
            }
            if input.cover_media_id.is_none() {
                new_cover = first_valid;
            }
        }
        if let Some(ref cid_raw) = input.cover_media_id {
            let trimmed = cid_raw.trim();
            if trimmed.is_empty() {
                new_cover = None;
            } else {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM media_assets WHERE id = ?1)",
                    params![trimmed],
                    |r| r.get(0),
                )?;
                if exists {
                    new_cover = Some(trimmed.to_string());
                }
            }
        }

        if let Some(ref dish_ids) = validated_dish_ids {
            tx.execute("DELETE FROM journal_dishes WHERE journal_id = ?1", params![id])?;
            for (idx, clean) in dish_ids.iter().enumerate() {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM dishes WHERE id = ?1)",
                    params![clean],
                    |r| r.get(0),
                )?;
                if exists {
                    tx.execute(
                        "INSERT OR IGNORE INTO journal_dishes (journal_id, dish_id, sort) VALUES (?1, ?2, ?3)",
                        params![id, clean, idx as i64],
                    )?;
                }
            }
        }

        tx.execute(
            "UPDATE food_journals
             SET section = ?1, note_type = ?2, title = ?3, subtitle = ?4, body_md = ?5, visited_at = ?6,
                 venue_id = ?7, venue_name = ?8, city = ?9, district = ?10, cuisine_category = ?11,
                 tags = ?12, score_x10 = ?13, cost_cents = ?14, headcount = ?15,
                 cover_media_id = ?16, pinned = ?17, status = ?18, updated_at = ?19
             WHERE id = ?20",
            params![
                section,
                note_type,
                title,
                subtitle,
                body_md,
                visited_at,
                venue_id,
                venue_name,
                city,
                district,
                cuisine_category,
                tags_json,
                score_x10,
                cost_cents,
                headcount,
                new_cover,
                pinned,
                status,
                now,
                id
            ],
        )?;
        tx.commit()?;
    }

    get_journal_detail_core(conn, me_id, me_is_admin, id)
}

pub async fn update_journal(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
    Json(input): Json<SaveJournalInput>,
) -> AppResult<Json<JournalDetailResponse>> {
    principal.require_scope("write:journals")?;
    let mut conn = state.db.get()?;
    let detail = update_journal_core(
        &mut conn,
        &principal.user.id,
        principal.user.is_admin,
        &id,
        &input,
    )?;
    record_audit_log(
        &conn,
        &principal,
        "journal.update",
        "journal",
        Some(&id),
        &format!("更新食记《{}》", detail.journal.summary.title),
    );
    Ok(Json(detail))
}

pub async fn delete_journal(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    let row: Option<(Option<String>, String, i64)> = conn
        .query_row(
            "SELECT author_id, title, created_at FROM food_journals WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((author_id, title, created_at)) = row else {
        return Err(AppError::not_found(
            "JOURNAL_NOT_FOUND",
            "Journal entry not found",
        ));
    };
    principal.require_delete_permission(author_id.as_deref(), created_at, "journal entry")?;
    conn.execute("DELETE FROM food_journals WHERE id = ?1", params![id])?;
    record_audit_log(
        &conn,
        &principal,
        "journal.delete",
        "journal",
        Some(&id),
        &format!("删除食记《{title}》"),
    );
    Ok(Json(serde_json::json!({ "ok": true })))
}
