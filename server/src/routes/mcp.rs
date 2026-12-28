use crate::auth::{
    check_idempotency, extract_idempotency_key, normalize_idempotency_key, record_audit_log,
    save_idempotency, AuthPrincipal, ScopedAuth,
};
use crate::config::APP_VERSION;
use crate::error::{AppError, AppResult};
use crate::routes::agent::build_kitchen_context;
use crate::routes::meals::{
    create_meal_core, list_meals_core, save_outing_core, toggle_order_core, toggle_role,
    CreateMealInput, ListMealsQuery, SaveOutingInput,
};
use crate::routes::menu::{batch_create_dishes_core, BatchDishEntry};
use crate::routes::photos::{submit_review_core, SubmitReviewInput};
use crate::routes::prep_stats::{clean_prep_items, create_prep_core, RawPrepItem};
use crate::state::AppState;
use crate::time_util::{is_valid_date, is_valid_duty_kind, is_valid_meal_type};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::header::{ALLOW, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    #[serde(default)]
    id: Option<JsonValue>,
    method: String,
    #[serde(default)]
    params: JsonValue,
}

fn jsonrpc_ok(id: JsonValue, result: JsonValue) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        })),
    )
        .into_response()
}

fn jsonrpc_err(id: JsonValue, code: i64, message: impl Into<String>) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": code,
                "message": message.into()
            }
        })),
    )
        .into_response()
}

fn mcp_tool_ok(id: JsonValue, text: String) -> Response {
    jsonrpc_ok(
        id,
        json!({
            "content": [{ "type": "text", "text": text }],
            "isError": false
        }),
    )
}

fn mcp_tool_err(id: JsonValue, err: &AppError) -> Response {
    jsonrpc_ok(
        id,
        json!({
            "content": [{ "type": "text", "text": format!("[{}] {}", err.code, err.message) }],
            "isError": true
        }),
    )
}

pub async fn handle_mcp_get(ScopedAuth(_principal): ScopedAuth) -> Response {
    let mut resp = (
        StatusCode::METHOD_NOT_ALLOWED,
        Json(json!({
            "name": "gancook-mcp",
            "version": APP_VERSION,
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "transport": "streamable-http",
            "message": "Use POST /api/mcp with JSON-RPC 2.0 requests"
        })),
    )
        .into_response();
    resp.headers_mut()
        .insert(ALLOW, HeaderValue::from_static("POST"));
    resp
}

pub async fn handle_mcp_post(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let req: JsonRpcRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return jsonrpc_err(JsonValue::Null, -32700, format!("Parse error: {e}"));
        }
    };

    // Notifications have no id and return 202 Accepted with empty body.
    if req.method == "notifications/initialized"
        || (req.method.starts_with("notifications/") && req.id.is_none())
    {
        return StatusCode::ACCEPTED.into_response();
    }

    let id = req.id.unwrap_or(JsonValue::Null);

    match req.method.as_str() {
        "initialize" => jsonrpc_ok(
            id,
            json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {
                    "tools": { "listChanged": false }
                },
                "serverInfo": {
                    "name": "gancook-mcp",
                    "version": APP_VERSION
                }
            }),
        ),
        "ping" => jsonrpc_ok(id, json!({})),
        "tools/list" => jsonrpc_ok(id, json!({ "tools": mcp_tool_definitions() })),
        "tools/call" => {
            let Some(name) = req.params.get("name").and_then(|v| v.as_str()) else {
                return jsonrpc_err(id, -32602, "Invalid params: missing tool 'name'");
            };
            let args = match req.params.get("arguments") {
                Some(v) if !v.is_null() => v.clone(),
                _ => json!({}),
            };

            match dispatch_tool_call(&state, &principal, &headers, name, args) {
                Ok(Some(text)) => mcp_tool_ok(id, text),
                Ok(None) => jsonrpc_err(id, -32602, format!("Unknown tool '{name}'")),
                Err(err) => mcp_tool_err(id, &err),
            }
        }
        other => {
            let mut resp = jsonrpc_err(id, -32601, format!("Method not found: {other}"));
            resp.headers_mut()
                .insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
            resp
        }
    }
}

fn mcp_tool_definitions() -> JsonValue {
    json!([
        {
            "name": "get_kitchen_context",
            "description": "Fetch a compact snapshot of the family kitchen: timezone, today's business date, guessed meal slot, today/tomorrow meals, categories, active dishes, recent ingredients, and recent venues.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "list_meals",
            "description": "List family meals with optional filtering by scope ('home' or 'all'), kind ('home' or 'out'), search query, or date (YYYY-MM-DD).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "enum": ["home", "all"] },
                    "kind": { "type": "string", "enum": ["home", "out"] },
                    "q": { "type": "string" },
                    "date": { "type": "string", "description": "YYYY-MM-DD" }
                }
            }
        },
        {
            "name": "create_meal",
            "description": "Create a new meal slot for the family.",
            "inputSchema": {
                "type": "object",
                "required": ["mealType", "date", "diningTime", "deadline"],
                "properties": {
                    "mealType": { "type": "string", "enum": ["breakfast", "lunch", "snack", "dinner", "late"] },
                    "date": { "type": "string", "description": "YYYY-MM-DD" },
                    "diningTime": { "type": "string", "description": "HH:MM" },
                    "deadline": { "type": "string", "description": "HH:MM" },
                    "title": { "type": "string" },
                    "idempotencyKey": { "type": "string" }
                }
            }
        },
        {
            "name": "toggle_meal_orders",
            "description": "Toggle one or more dish orders for the authenticated member on an open ordering meal.",
            "inputSchema": {
                "type": "object",
                "required": ["mealId", "dishIds"],
                "properties": {
                    "mealId": { "type": "string" },
                    "dishIds": {
                        "type": "array",
                        "items": { "type": "string" },
                        "minItems": 1
                    }
                }
            }
        },
        {
            "name": "log_prep",
            "description": "Log grocery/prep ingredients for a date and meal slot, automatically marking the member's prep duty.",
            "inputSchema": {
                "type": "object",
                "required": ["date", "slot", "items"],
                "properties": {
                    "date": { "type": "string", "description": "YYYY-MM-DD" },
                    "slot": { "type": "string", "enum": ["breakfast", "lunch", "snack", "dinner", "late"] },
                    "note": { "type": "string" },
                    "idempotencyKey": { "type": "string" },
                    "items": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "required": ["name"],
                            "properties": {
                                "name": { "type": "string" },
                                "source": { "type": "string", "enum": ["bought", "fridge", "other"] },
                                "qty": { "type": "string" },
                                "priceCents": { "type": "integer", "minimum": 0 }
                            }
                        }
                    }
                }
            }
        },
        {
            "name": "record_outing",
            "description": "Switch a meal to dining-out mode and record venue name, category, total cost (yuan), headcount, and paid amount (yuan).",
            "inputSchema": {
                "type": "object",
                "required": ["mealId"],
                "properties": {
                    "mealId": { "type": "string" },
                    "venueName": { "type": "string" },
                    "category": { "type": "string", "enum": ["meal", "drink", "dessert", "snack"] },
                    "totalYuan": { "type": "number", "minimum": 0 },
                    "headcount": { "type": "integer", "minimum": 1 },
                    "paidYuan": { "type": "number", "minimum": 0 },
                    "idempotencyKey": { "type": "string" }
                }
            }
        },
        {
            "name": "search_dishes",
            "description": "Search active dishes in the family menu by keyword query and/or category ID or name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "category": { "type": "string" }
                }
            }
        },
        {
            "name": "batch_create_dishes",
            "description": "Batch-create multiple dishes in the family menu (case-insensitively skipping existing dish names).",
            "inputSchema": {
                "type": "object",
                "required": ["dishes"],
                "properties": {
                    "idempotencyKey": { "type": "string" },
                    "dishes": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "required": ["name"],
                            "properties": {
                                "name": { "type": "string" },
                                "description": { "type": "string" },
                                "tags": { "type": "array", "items": { "type": "string" } },
                                "category": { "type": "string" },
                                "subcategory": { "type": "string" },
                                "pinned": { "type": "boolean" }
                            }
                        }
                    }
                }
            }
        },
        {
            "name": "submit_meal_review",
            "description": "Submit or update the authenticated member's review for a completed ('done') meal. scoreX10 is an integer from 10 (1.0 star) to 50 (5.0 stars).",
            "inputSchema": {
                "type": "object",
                "required": ["mealId", "scoreX10"],
                "properties": {
                    "mealId": { "type": "string" },
                    "scoreX10": { "type": "integer", "minimum": 10, "maximum": 50 },
                    "comment": { "type": "string" },
                    "dims": {
                        "type": "object",
                        "description": "Optional 6-axis scores (taste, texture, look, portion, value, experience) each 10..50",
                        "additionalProperties": { "type": "number" }
                    },
                    "idempotencyKey": { "type": "string" }
                }
            }
        },
        {
            "name": "toggle_my_duty",
            "description": "Toggle the authenticated member's own prep, cook, or clean duty on a given date and meal slot.",
            "inputSchema": {
                "type": "object",
                "required": ["date", "slot", "kind"],
                "properties": {
                    "date": { "type": "string", "description": "YYYY-MM-DD" },
                    "slot": { "type": "string", "enum": ["breakfast", "lunch", "snack", "dinner", "late"] },
                    "kind": { "type": "string", "enum": ["prep", "cook", "clean"] }
                }
            }
        }
    ])
}

fn resolve_mcp_idem_key(arg_key: Option<&str>, headers: &HeaderMap) -> Option<String> {
    arg_key
        .and_then(normalize_idempotency_key)
        .or_else(|| extract_idempotency_key(headers))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpCreateMealArgs {
    meal_type: String,
    date: String,
    dining_time: String,
    deadline: String,
    title: Option<String>,
    idempotency_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpToggleOrdersArgs {
    meal_id: String,
    dish_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpLogPrepArgs {
    date: Option<String>,
    slot: String,
    items: Vec<RawPrepItem>,
    note: Option<String>,
    idempotency_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpRecordOutingArgs {
    meal_id: String,
    venue_name: Option<String>,
    category: Option<String>,
    total_yuan: Option<JsonValue>,
    total: Option<JsonValue>,
    headcount: Option<JsonValue>,
    paid_yuan: Option<JsonValue>,
    paid: Option<JsonValue>,
    companions: Option<Vec<String>>,
    idempotency_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpSearchDishesArgs {
    query: Option<String>,
    category: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct McpDishMatch {
    id: String,
    name: String,
    description: Option<String>,
    tags: Vec<String>,
    category: Option<String>,
    subcategory: Option<String>,
    pinned: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpBatchCreateDishesArgs {
    dishes: Vec<BatchDishEntry>,
    idempotency_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpSubmitReviewArgs {
    meal_id: String,
    score_x10: Option<f64>,
    comment: Option<String>,
    dims: Option<HashMap<String, f64>>,
    idempotency_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpToggleDutyArgs {
    date: String,
    slot: String,
    kind: String,
}

fn dispatch_tool_call(
    state: &AppState,
    principal: &AuthPrincipal,
    headers: &HeaderMap,
    name: &str,
    args: JsonValue,
) -> AppResult<Option<String>> {
    match name {
        "get_kitchen_context" => {
            principal.require_any_read()?;
            let conn = state.db.get()?;
            let ctx = build_kitchen_context(&conn, &state.config.default_tz, &principal.user)?;
            Ok(Some(serde_json::to_string(&ctx)?))
        }

        "list_meals" => {
            principal.require_scope("read:meals")?;
            let q: ListMealsQuery = serde_json::from_value(args)?;
            let conn = state.db.get()?;
            let resp = list_meals_core(&conn, &state.config.default_tz, &q)?;
            Ok(Some(serde_json::to_string(&resp)?))
        }

        "create_meal" => {
            principal.require_scope("write:meals:create")?;
            let parsed: McpCreateMealArgs = serde_json::from_value(args)?;
            let mut conn = state.db.get()?;
            let idem_key = resolve_mcp_idem_key(parsed.idempotency_key.as_deref(), headers);
            if let Some(ref key) = idem_key {
                if let Some((_status, body)) = check_idempotency(&conn, key, &principal.user.id)? {
                    return Ok(Some(body));
                }
            }
            let input = CreateMealInput {
                meal_type: parsed.meal_type,
                date: parsed.date,
                dining_time: parsed.dining_time,
                deadline: parsed.deadline,
                title: parsed.title,
            };
            let res = create_meal_core(
                &mut conn,
                &state.config.default_tz,
                &principal.user.id,
                &input,
            )?;
            let text = serde_json::to_string(&res)?;
            record_audit_log(
                &conn,
                principal,
                "mcp.create_meal",
                "meal",
                Some(&res.id),
                &format!("MCP 创建饭局 {} {}", input.date, input.meal_type),
            );
            if let Some(ref key) = idem_key {
                save_idempotency(
                    &conn,
                    key,
                    principal,
                    "POST",
                    "/api/mcp#create_meal",
                    201,
                    &text,
                )?;
            }
            Ok(Some(text))
        }

        "toggle_meal_orders" => {
            principal.require_scope("write:orders")?;
            let parsed: McpToggleOrdersArgs = serde_json::from_value(args)?;
            if parsed.dish_ids.is_empty() {
                return Err(AppError::bad_request(
                    "EMPTY_DISH_IDS",
                    "dishIds must contain at least one dish ID",
                ));
            }
            let conn = state.db.get()?;
            let mut seen = HashSet::new();
            let mut results = Vec::new();
            for did in parsed.dish_ids.into_iter().take(30) {
                if !seen.insert(did.clone()) {
                    continue;
                }
                let ordered = toggle_order_core(&conn, &principal.user.id, &parsed.meal_id, &did)?;
                results.push(json!({ "dishId": did, "ordered": ordered }));
            }
            record_audit_log(
                &conn,
                principal,
                "mcp.toggle_meal_orders",
                "meal",
                Some(&parsed.meal_id),
                &format!("MCP 批量点菜 ({} 道)", results.len()),
            );
            Ok(Some(serde_json::to_string(&json!({
                "mealId": parsed.meal_id,
                "results": results
            }))?))
        }

        "log_prep" => {
            principal.require_scope("write:prep")?;
            let parsed: McpLogPrepArgs = serde_json::from_value(args)?;
            let mut conn = state.db.get()?;
            let idem_key = resolve_mcp_idem_key(parsed.idempotency_key.as_deref(), headers);
            if let Some(ref key) = idem_key {
                if let Some((_status, body)) = check_idempotency(&conn, key, &principal.user.id)? {
                    return Ok(Some(body));
                }
            }
            let items = clean_prep_items(parsed.items);
            let (id, resolved_date) = create_prep_core(
                &mut conn,
                &state.config.default_tz,
                &principal.user.id,
                parsed.date,
                &parsed.slot,
                parsed.note,
                &items,
                None,
            )?;
            let names: Vec<&str> = items.iter().take(4).map(|i| i.name.as_str()).collect();
            let text = serde_json::to_string(&json!({
                "id": id,
                "date": resolved_date,
                "slot": parsed.slot,
                "itemCount": items.len()
            }))?;
            record_audit_log(
                &conn,
                principal,
                "mcp.log_prep",
                "prep",
                Some(&id),
                &format!(
                    "MCP 录入备菜 ({resolved_date} {}, {}项: {})",
                    parsed.slot,
                    items.len(),
                    names.join("、")
                ),
            );
            if let Some(ref key) = idem_key {
                save_idempotency(
                    &conn,
                    key,
                    principal,
                    "POST",
                    "/api/mcp#log_prep",
                    201,
                    &text,
                )?;
            }
            Ok(Some(text))
        }

        "record_outing" => {
            principal.require_scope("write:outing")?;
            let parsed: McpRecordOutingArgs = serde_json::from_value(args)?;
            let mut conn = state.db.get()?;
            let idem_key = resolve_mcp_idem_key(parsed.idempotency_key.as_deref(), headers);
            if let Some(ref key) = idem_key {
                if let Some((_status, body)) = check_idempotency(&conn, key, &principal.user.id)? {
                    return Ok(Some(body));
                }
            }
            let input = SaveOutingInput {
                venue_name: parsed.venue_name,
                category: parsed.category,
                total: parsed.total_yuan.or(parsed.total),
                headcount: parsed.headcount,
                paid: parsed.paid_yuan.or(parsed.paid),
                companions: parsed.companions,
            };
            save_outing_core(&mut conn, &parsed.meal_id, &input)?;
            let text = serde_json::to_string(&json!({
                "ok": true,
                "mealId": parsed.meal_id
            }))?;
            record_audit_log(
                &conn,
                principal,
                "mcp.record_outing",
                "meal",
                Some(&parsed.meal_id),
                &format!(
                    "MCP 记录外出就餐 {}",
                    input
                        .venue_name
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("(未指定店铺)")
                ),
            );
            if let Some(ref key) = idem_key {
                save_idempotency(
                    &conn,
                    key,
                    principal,
                    "PUT",
                    "/api/mcp#record_outing",
                    200,
                    &text,
                )?;
            }
            Ok(Some(text))
        }

        "search_dishes" => {
            principal.require_scope("read:menu")?;
            let parsed: McpSearchDishesArgs = serde_json::from_value(args)?;
            let conn = state.db.get()?;

            // Map category names -> IDs so callers can pass either "meat" or "荤菜"
            let cat_filter_ids: Option<HashSet<String>> = parsed
                .category
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|needle| {
                    let needle_lower = needle.to_lowercase();
                    let mut ids = HashSet::new();
                    ids.insert(needle_lower.clone());
                    if let Ok(mut stmt) = conn.prepare("SELECT id, name FROM dish_categories") {
                        if let Ok(rows) = stmt.query_map([], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                        }) {
                            for row in rows.flatten() {
                                if row.0.to_lowercase() == needle_lower
                                    || row.1.to_lowercase().contains(&needle_lower)
                                {
                                    ids.insert(row.0.to_lowercase());
                                }
                            }
                        }
                    }
                    ids
                });

            let needle = parsed
                .query
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_lowercase());

            let mut stmt = conn.prepare(
                "SELECT id, name, description, tags, category, subcategory, pinned
                 FROM dishes
                 WHERE status = 'active'
                 ORDER BY pinned DESC, created_at DESC, name ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                let tags_raw: Option<String> = r.get(3)?;
                let tags: Vec<String> = tags_raw
                    .as_deref()
                    .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
                    .unwrap_or_default();
                Ok(McpDishMatch {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    tags,
                    category: r.get(4)?,
                    subcategory: r.get(5)?,
                    pinned: r.get::<_, i64>(6)? != 0,
                })
            })?;

            let mut matches = Vec::new();
            for row in rows {
                let dish = row?;
                if let Some(ref cids) = cat_filter_ids {
                    let cat_ok = dish
                        .category
                        .as_deref()
                        .is_some_and(|c| cids.contains(&c.to_lowercase()))
                        || dish
                            .subcategory
                            .as_deref()
                            .is_some_and(|s| cids.contains(&s.to_lowercase()));
                    if !cat_ok {
                        continue;
                    }
                }
                if let Some(ref q) = needle {
                    let q_str = q.as_str();
                    let q_ok = dish.name.to_lowercase().contains(q_str)
                        || dish
                            .description
                            .as_deref()
                            .is_some_and(|d| d.to_lowercase().contains(q_str))
                        || dish.tags.iter().any(|t| t.to_lowercase().contains(q_str));
                    if !q_ok {
                        continue;
                    }
                }
                matches.push(dish);
                if matches.len() >= 100 {
                    break;
                }
            }

            Ok(Some(serde_json::to_string(&json!({
                "count": matches.len(),
                "dishes": matches
            }))?))
        }

        "batch_create_dishes" => {
            principal.require_scope("write:dishes:create")?;
            let parsed: McpBatchCreateDishesArgs = serde_json::from_value(args)?;
            let mut conn = state.db.get()?;
            let idem_key = resolve_mcp_idem_key(parsed.idempotency_key.as_deref(), headers);
            if let Some(ref key) = idem_key {
                if let Some((_status, body)) = check_idempotency(&conn, key, &principal.user.id)? {
                    return Ok(Some(body));
                }
            }
            let res = batch_create_dishes_core(&mut conn, &principal.user.id, parsed.dishes)?;
            let text = serde_json::to_string(&res)?;
            record_audit_log(
                &conn,
                principal,
                "mcp.batch_create_dishes",
                "dish",
                res.ids.first().map(String::as_str),
                &format!(
                    "MCP 批量导入菜品: 新增 {} 道, 跳过 {} 道",
                    res.created, res.skipped
                ),
            );
            if let Some(ref key) = idem_key {
                save_idempotency(
                    &conn,
                    key,
                    principal,
                    "POST",
                    "/api/mcp#batch_create_dishes",
                    200,
                    &text,
                )?;
            }
            Ok(Some(text))
        }

        "submit_meal_review" => {
            principal.require_scope("write:reviews")?;
            let parsed: McpSubmitReviewArgs = serde_json::from_value(args)?;
            let conn = state.db.get()?;
            let idem_key = resolve_mcp_idem_key(parsed.idempotency_key.as_deref(), headers);
            if let Some(ref key) = idem_key {
                if let Some((_status, body)) = check_idempotency(&conn, key, &principal.user.id)? {
                    return Ok(Some(body));
                }
            }
            let input = SubmitReviewInput {
                mode: None,
                score_x10: parsed.score_x10,
                score: None,
                rating: None,
                dims: parsed.dims,
                comment: parsed.comment,
            };
            let score_x10 = submit_review_core(&conn, &principal.user.id, &parsed.meal_id, &input)?;
            let text = serde_json::to_string(&json!({
                "ok": true,
                "mealId": parsed.meal_id,
                "scoreX10": score_x10
            }))?;
            record_audit_log(
                &conn,
                principal,
                "mcp.submit_meal_review",
                "meal",
                Some(&parsed.meal_id),
                &format!("MCP 评价饭局 {:.1} 分", (score_x10 as f64) / 10.0),
            );
            if let Some(ref key) = idem_key {
                save_idempotency(
                    &conn,
                    key,
                    principal,
                    "PUT",
                    "/api/mcp#submit_meal_review",
                    200,
                    &text,
                )?;
            }
            Ok(Some(text))
        }

        "toggle_my_duty" => {
            principal.require_scope("write:duties")?;
            let parsed: McpToggleDutyArgs = serde_json::from_value(args)?;
            if !is_valid_date(&parsed.date) {
                return Err(AppError::bad_request(
                    "INVALID_DATE",
                    "Date must be YYYY-MM-DD",
                ));
            }
            if !is_valid_meal_type(&parsed.slot) {
                return Err(AppError::bad_request("INVALID_SLOT", "Invalid meal slot"));
            }
            if !is_valid_duty_kind(&parsed.kind) {
                return Err(AppError::bad_request(
                    "INVALID_KIND",
                    "Kind must be prep, cook, or clean",
                ));
            }
            let conn = state.db.get()?;
            let active = toggle_role(
                &conn,
                &principal.user.id,
                &parsed.date,
                &parsed.slot,
                &parsed.kind,
                "manual",
                None,
            )?;
            record_audit_log(
                &conn,
                principal,
                "mcp.toggle_my_duty",
                "duty",
                None,
                &format!(
                    "MCP {} {} {} {}",
                    if active { "打卡" } else { "取消打卡" },
                    parsed.date,
                    parsed.slot,
                    parsed.kind
                ),
            );
            Ok(Some(serde_json::to_string(&json!({
                "active": active,
                "date": parsed.date,
                "slot": parsed.slot,
                "kind": parsed.kind
            }))?))
        }

        _ => Ok(None),
    }
}
