use crate::auth::{
    generate_api_token, infer_token_preset, official_presets, parse_token_scopes,
    resolve_preset_and_scopes, ScopedAuth, SessionUser, TokenPresetDef, UserSummary,
};
use crate::config::APP_VERSION;
use crate::db::get_family_settings;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::time_util::{add_days, guess_meal_slot, now_sec, today_local};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

// ── Personal Scoped API Tokens & Audit Logs (`/api/v1/me/tokens`) ──

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopedApiTokenItem {
    pub id: String,
    pub name: String,
    pub prefix: String,
    pub preset: String,
    pub scopes: Vec<String>,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAuditLogItem {
    pub id: String,
    pub token_id: Option<String>,
    pub token_name: Option<String>,
    pub action: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub summary: String,
    pub status: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyTokensResponse {
    pub tokens: Vec<ScopedApiTokenItem>,
    pub audit_logs: Vec<AgentAuditLogItem>,
    pub presets: Vec<TokenPresetDef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMyTokenInput {
    pub name: String,
    pub preset: Option<String>,
    pub scopes: Option<Vec<String>>,
    pub expires_in_days: Option<i64>,
}

pub async fn list_my_tokens(
    State(state): State<Arc<AppState>>,
    SessionUser(me): SessionUser,
) -> AppResult<Json<MyTokensResponse>> {
    let conn = state.db.get()?;

    let tokens = {
        let mut stmt = conn.prepare(
            "SELECT id, name, token_prefix, scope, scopes, preset, created_at, last_used_at, expires_at
             FROM api_tokens
             WHERE user_id = ?1 AND revoked_at IS NULL
             ORDER BY created_at DESC",
        )?;
        let rows = stmt
            .query_map(params![me.id], |r| {
                let legacy_scope: String = r.get(3)?;
                let scopes_json: Option<String> = r.get(4)?;
                let preset_col: Option<String> = r.get(5)?;
                let scopes = parse_token_scopes(scopes_json.as_deref(), &legacy_scope);
                let preset = infer_token_preset(
                    preset_col.as_deref(),
                    scopes_json.as_deref(),
                    &legacy_scope,
                );
                Ok(ScopedApiTokenItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    prefix: r.get(2)?,
                    preset,
                    scopes,
                    created_at: r.get(6)?,
                    last_used_at: r.get(7)?,
                    expires_at: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    let audit_logs = {
        let mut stmt = conn.prepare(
            "SELECT id, token_id, token_name, action, resource_type, resource_id, summary, status, created_at
             FROM agent_audit_logs
             WHERE user_id = ?1
             ORDER BY created_at DESC
             LIMIT 50",
        )?;
        let rows = stmt
            .query_map(params![me.id], |r| {
                Ok(AgentAuditLogItem {
                    id: r.get(0)?,
                    token_id: r.get(1)?,
                    token_name: r.get(2)?,
                    action: r.get(3)?,
                    resource_type: r.get(4)?,
                    resource_id: r.get(5)?,
                    summary: r.get(6)?,
                    status: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    Ok(Json(MyTokensResponse {
        tokens,
        audit_logs,
        presets: official_presets(),
    }))
}

pub async fn create_my_token(
    State(state): State<Arc<AppState>>,
    SessionUser(me): SessionUser,
    Json(input): Json<CreateMyTokenInput>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    let name: String = input.name.trim().chars().take(40).collect();
    if name.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Token name is required",
        ));
    }

    let (preset, scopes, legacy_scope) =
        resolve_preset_and_scopes(input.preset.as_deref(), input.scopes.as_deref(), None)?;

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
                me.id,
                legacy_scope,
                scopes_json,
                preset,
                expires_at,
                now
            ],
        )?;
    }

    let item = ScopedApiTokenItem {
        id,
        name,
        prefix: token_prefix,
        preset,
        scopes,
        created_at: now,
        last_used_at: None,
        expires_at,
    };

    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "token": raw_token, "item": item })),
    ))
}

pub async fn delete_my_token(
    State(state): State<Arc<AppState>>,
    SessionUser(me): SessionUser,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let conn = state.db.get()?;
    let owner: Option<String> = conn
        .query_row(
            "SELECT user_id FROM api_tokens WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(owner) = owner else {
        return Err(AppError::not_found("TOKEN_NOT_FOUND", "API token not found"));
    };
    if owner != me.id {
        return Err(AppError::forbidden(
            "FORBIDDEN",
            "You can only revoke your own API tokens",
        ));
    }

    conn.execute(
        "UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, ?1) WHERE id = ?2 AND user_id = ?3",
        params![now_sec(), id, me.id],
    )?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Compact Agent Context Snapshot (`GET /api/v1/agent/context`) ──

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextUser {
    pub id: String,
    pub name: String,
    pub is_admin: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextMeal {
    pub id: String,
    pub title: Option<String>,
    pub date: String,
    pub meal_type: String,
    pub status: String,
    pub kind: String,
    pub ordered_dish_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextCategory {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDish {
    pub id: String,
    pub name: String,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextPrepDish {
    pub id: String,
    pub name: String,
    pub prep_kind: Option<String>,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    pub has_image: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDrink {
    pub id: String,
    pub name: String,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextResponse {
    pub version: &'static str,
    pub family_name: String,
    pub timezone: String,
    pub today: String,
    pub now_sec: i64,
    pub guessed_slot: &'static str,
    pub user: ContextUser,
    pub meals: Vec<ContextMeal>,
    pub categories: Vec<ContextCategory>,
    pub dishes: Vec<ContextDish>,
    pub prep_dishes: Vec<ContextPrepDish>,
    pub drinks: Vec<ContextDrink>,
    pub recent_ingredients: Vec<String>,
    pub recent_venues: Vec<String>,
}

pub fn build_kitchen_context(
    conn: &Connection,
    default_tz: &str,
    user: &UserSummary,
) -> AppResult<AgentContextResponse> {
    let settings = get_family_settings(conn, default_tz)?;
    let now = now_sec();
    let today = today_local(&settings.timezone);
    let tomorrow = add_days(&today, 1).unwrap_or_else(|| today.clone());
    let guessed_slot = guess_meal_slot(now, &settings.timezone);

    // 1. Today & tomorrow non-cancelled meals + ordered dish names
    let mut meals: Vec<ContextMeal> = {
        let mut stmt = conn.prepare(
            "SELECT id, title, date, meal_type, status, kind
             FROM meals
             WHERE date >= ?1 AND date <= ?2 AND status != 'cancelled'
             ORDER BY date ASC, dining_time ASC",
        )?;
        let rows = stmt
            .query_map(params![today, tomorrow], |r| {
                Ok(ContextMeal {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    date: r.get(2)?,
                    meal_type: r.get(3)?,
                    status: r.get(4)?,
                    kind: r.get(5)?,
                    ordered_dish_names: Vec::new(),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    if !meals.is_empty() {
        let mut dish_names_by_meal: HashMap<String, Vec<String>> = HashMap::new();
        {
            let meal_ids: HashSet<&str> = meals.iter().map(|m| m.id.as_str()).collect();
            let mut stmt = conn.prepare(
                "SELECT o.meal_id, d.name
                 FROM orders o
                 INNER JOIN dishes d ON d.id = o.dish_id
                 INNER JOIN meals m ON m.id = o.meal_id
                 WHERE m.date >= ?1 AND m.date <= ?2 AND m.status != 'cancelled'
                 ORDER BY o.created_at ASC",
            )?;
            let rows = stmt.query_map(params![today, tomorrow], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows {
                let (mid, dname) = row?;
                if !meal_ids.contains(mid.as_str()) {
                    continue;
                }
                let list = dish_names_by_meal.entry(mid).or_default();
                if !list.contains(&dname) {
                    list.push(dname);
                }
            }
        }
        for m in &mut meals {
            m.ordered_dish_names = dish_names_by_meal.remove(&m.id).unwrap_or_default();
        }
    }

    // 2. Compact categories
    let categories: Vec<ContextCategory> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, parent_id
             FROM dish_categories
             ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END,
                      CASE WHEN id = 'other' THEN 999999 ELSE sort END,
                      created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ContextCategory {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    parent_id: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    // 3. Compact active formal dishes lookup table
    let dishes: Vec<ContextDish> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, category, subcategory, pinned
             FROM dishes
             WHERE status = 'active' AND menu_stage = 'formal'
             ORDER BY pinned DESC, created_at DESC, name ASC
             LIMIT 200",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ContextDish {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    category: r.get(2)?,
                    subcategory: r.get(3)?,
                    pinned: r.get::<_, i64>(4)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    // 3b. Compact active prep dishes (预备菜单: wishlist / learning)
    let prep_dishes: Vec<ContextPrepDish> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, prep_kind, category, subcategory, image_path
             FROM dishes
             WHERE status = 'active' AND menu_stage = 'prep'
             ORDER BY created_at DESC, name ASC
             LIMIT 200",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let img: Option<String> = r.get(5)?;
                Ok(ContextPrepDish {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    prep_kind: r.get(2)?,
                    category: r.get(3)?,
                    subcategory: r.get(4)?,
                    has_image: img.as_deref().is_some_and(|s| !s.is_empty()),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    // 3c. Compact active drinks lookup table
    let drinks: Vec<ContextDrink> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, category
             FROM drinks
             WHERE status = 'active'
             ORDER BY pinned DESC, created_at DESC, name ASC
             LIMIT 100",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ContextDrink {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    category: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    // 4. Recent 30d ingredients (fallback to all-time latest 30)
    let cutoff_30d = now - 30 * 86400;
    let mut recent_ingredients: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT pi.name
             FROM prep_items pi
             INNER JOIN prep_logs pl ON pl.id = pi.log_id
             WHERE pl.created_at >= ?1
             GROUP BY pi.name
             ORDER BY COUNT(*) DESC, MAX(pl.created_at) DESC
             LIMIT 30",
        )?;
        let rows = stmt
            .query_map(params![cutoff_30d], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    if recent_ingredients.is_empty() {
        let mut stmt = conn.prepare(
            "SELECT pi.name
             FROM prep_items pi
             INNER JOIN prep_logs pl ON pl.id = pi.log_id
             GROUP BY pi.name
             ORDER BY MAX(pl.created_at) DESC
             LIMIT 30",
        )?;
        recent_ingredients = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
    }

    // 5. Recent venues
    let recent_venues: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT v.name
             FROM venues v
             LEFT JOIN meals m ON m.venue_id = v.id
             GROUP BY v.id, v.name, v.created_at
             ORDER BY COALESCE(MAX(m.created_at), v.created_at) DESC
             LIMIT 20",
        )?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    Ok(AgentContextResponse {
        version: APP_VERSION,
        family_name: settings.family_name,
        timezone: settings.timezone,
        today,
        now_sec: now,
        guessed_slot,
        user: ContextUser {
            id: user.id.clone(),
            name: user.name.clone(),
            is_admin: user.is_admin,
        },
        meals,
        categories,
        dishes,
        prep_dishes,
        drinks,
        recent_ingredients,
        recent_venues,
    })
}

pub async fn get_agent_context(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
) -> AppResult<Json<AgentContextResponse>> {
    principal.require_any_read()?;
    let conn = state.db.get()?;
    let ctx = build_kitchen_context(&conn, &state.config.default_tz, &principal.user)?;
    Ok(Json(ctx))
}
