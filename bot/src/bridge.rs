use crate::config::AgentMode;
use crate::db::{delete_batch_cache_files, BatchRecord, Db, InboxMessage};
use crate::executor::{build_undo_keyboard, CreatedResource};
use crate::gancook::KitchenContext;
use crate::llm::format_batch_timeline;
use crate::telegram::TelegramClient;
use axum::extract::{Path, Query, State};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use chrono_tz::Tz;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tracing::{info, warn};

#[derive(Clone)]
pub struct BridgeState {
    pub db: Db,
    pub tg: TelegramClient,
    pub gancook_url: String,
    pub agent_mode: AgentMode,
    pub bridge_secret: Option<String>,
    pub tz: Tz,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeMessageItem {
    pub id: String,
    pub tg_message_id: i64,
    pub text: Option<String>,
    pub img_label: Option<String>,
    pub image_slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_group_id: Option<String>,
    pub received_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeImageRef {
    pub label: String,
    pub slug: String,
    pub orig_path: String,
    pub vision_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_media_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paired_video_slug: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeBatchPayload {
    pub batch_id: String,
    pub status: String,
    pub chat_id: i64,
    pub started_at: i64,
    pub last_msg_at: i64,
    pub timeline: String,
    pub messages: Vec<BridgeMessageItem>,
    pub images: Vec<BridgeImageRef>,
    pub complete_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookDispatchPayload {
    #[serde(flatten)]
    pub batch: BridgeBatchPayload,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kitchen_context: Option<KitchenContext>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageQuery {
    pub track: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteResourceInput {
    pub resource_type: String,
    pub resource_id: String,
    #[serde(default)]
    pub extra_id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteBatchRequest {
    pub receipt_text: String,
    #[serde(default)]
    pub created_resources: Vec<CompleteResourceInput>,
}

pub fn build_bridge_router(state: Arc<BridgeState>) -> Router {
    Router::new()
        .route("/health", get(handle_health))
        .route("/api/batches/ready", get(handle_ready_batches))
        .route("/api/batches/{id}/images/{label}", get(handle_batch_image))
        .route("/api/batches/{id}/media/{label}", get(handle_batch_raw_media))
        .route("/api/batches/{id}/complete", post(handle_complete_batch))
        .with_state(state)
}

/// Pair standalone video clips in a batch with adjacent still images (same `media_group_id` or <= 10s apart)
/// so iPhone Live Photos (photo + MOV) are linked cleanly.
pub fn detect_live_photo_pairs(messages: &[InboxMessage]) -> std::collections::HashMap<String, String> {
    let mut pairs = std::collections::HashMap::new();
    let mut used_videos = std::collections::HashSet::new();

    for img in messages {
        let Some(ref img_label) = img.img_label else {
            continue;
        };
        if !img_label.starts_with("img#") {
            continue;
        }
        // Prefer same media_group_id first, then nearest timestamp within 10s
        let matched = messages
            .iter()
            .filter(|m| {
                m.video_path.is_some()
                    && m.img_label
                        .as_deref()
                        .is_some_and(|l| l.starts_with("vid#"))
                    && !used_videos.contains(&m.id)
            })
            .find(|v| {
                (img.media_group_id.is_some() && img.media_group_id == v.media_group_id)
                    || (img.received_at - v.received_at).abs() <= 10
            });
        if let Some(vid) = matched {
            if let Some(ref vlabel) = vid.img_label {
                pairs.insert(label_to_slug(img_label), label_to_slug(vlabel));
                used_videos.insert(vid.id.clone());
            }
        }
    }
    pairs
}

pub fn build_batch_payload(
    batch: &BatchRecord,
    messages: &[InboxMessage],
    tz: Tz,
) -> BridgeBatchPayload {
    let timeline = format_batch_timeline(messages, tz);
    let pairs = detect_live_photo_pairs(messages);
    let mut msg_items = Vec::with_capacity(messages.len());
    let mut images = Vec::new();

    for m in messages {
        let slug = m.img_label.as_deref().map(label_to_slug);
        if let (Some(label), Some(ref s)) = (&m.img_label, &slug) {
            let has_raw = m.raw_media_path.is_some() || m.video_path.is_some();
            images.push(BridgeImageRef {
                label: label.clone(),
                slug: s.clone(),
                orig_path: format!("/api/batches/{}/images/{s}?track=orig", batch.id),
                vision_path: format!("/api/batches/{}/images/{s}?track=vision", batch.id),
                raw_media_path: if has_raw {
                    Some(format!("/api/batches/{}/media/{s}", batch.id))
                } else {
                    None
                },
                media_kind: m.media_kind.clone(),
                paired_video_slug: pairs.get(s).cloned(),
            });
        }
        msg_items.push(BridgeMessageItem {
            id: m.id.clone(),
            tg_message_id: m.tg_message_id,
            text: m.text.clone(),
            img_label: m.img_label.clone(),
            image_slug: slug,
            media_kind: m.media_kind.clone(),
            media_group_id: m.media_group_id.clone(),
            received_at: m.received_at,
        });
    }

    BridgeBatchPayload {
        batch_id: batch.id.clone(),
        status: batch.status.clone(),
        chat_id: batch.chat_id,
        started_at: batch.started_at,
        last_msg_at: batch.last_msg_at,
        timeline,
        messages: msg_items,
        images,
        complete_path: format!("/api/batches/{}/complete", batch.id),
    }
}

pub async fn dispatch_webhook_batch(
    webhook_url: &str,
    bridge_secret: &str,
    payload: &WebhookDispatchPayload,
) -> Result<(), String> {
    let http = Client::builder()
        .use_rustls_tls()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Failed building webhook HTTP client: {e}"))?;

    let resp = http
        .post(webhook_url)
        .header("Authorization", format!("Bearer {bridge_secret}"))
        .header("X-GanCook-Batch-Id", &payload.batch.batch_id)
        .json(payload)
        .send()
        .await
        .map_err(|e| format!("Webhook POST failed: {e}"))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        let snippet: String = body.trim().chars().take(200).collect();
        return Err(format!("Webhook HTTP {}: {snippet}", status.as_u16()));
    }
    Ok(())
}

async fn handle_health(State(state): State<Arc<BridgeState>>) -> Response {
    let pending = state.db.count_pending_messages().unwrap_or(0);
    let ready = state.db.count_ready_batches().unwrap_or(0);
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "mode": state.agent_mode.as_str(),
            "pendingMessages": pending,
            "readyBatches": ready
        })),
    )
        .into_response()
}

async fn handle_ready_batches(
    State(state): State<Arc<BridgeState>>,
    headers: HeaderMap,
) -> Response {
    if let Some(resp) = check_bridge_auth(&headers, state.bridge_secret.as_deref()) {
        return resp;
    }

    let batches = match state.db.list_ready_batches() {
        Ok(list) => list,
        Err(e) => {
            return error_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_ERROR",
                &format!("Failed listing ready batches: {e}"),
            );
        }
    };

    let mut out = Vec::with_capacity(batches.len());
    for batch in batches {
        let msgs = state.db.get_batch_messages(&batch.id).unwrap_or_default();
        out.push(build_batch_payload(&batch, &msgs, state.tz));
    }

    (StatusCode::OK, Json(json!({ "batches": out }))).into_response()
}

async fn handle_batch_image(
    State(state): State<Arc<BridgeState>>,
    headers: HeaderMap,
    Path((batch_id, label)): Path<(String, String)>,
    Query(query): Query<ImageQuery>,
) -> Response {
    if let Some(resp) = check_bridge_auth(&headers, state.bridge_secret.as_deref()) {
        return resp;
    }

    let Some(_batch) = state.db.get_batch(&batch_id).ok().flatten() else {
        return error_json(StatusCode::NOT_FOUND, "BATCH_NOT_FOUND", "Batch not found");
    };

    let msgs = state.db.get_batch_messages(&batch_id).unwrap_or_default();
    let target_slug = label_to_slug(&label);
    let Some(msg) = msgs.iter().find(|m| {
        m.img_label
            .as_deref()
            .is_some_and(|l| label_to_slug(l) == target_slug)
    }) else {
        return error_json(
            StatusCode::NOT_FOUND,
            "IMAGE_NOT_FOUND",
            "Image label not found in batch",
        );
    };

    let want_orig = query
        .track
        .as_deref()
        .is_some_and(|t| t.eq_ignore_ascii_case("orig"));

    let path = if want_orig {
        msg.orig_image_path
            .as_deref()
            .or(msg.vision_image_path.as_deref())
    } else {
        msg.vision_image_path
            .as_deref()
            .or(msg.orig_image_path.as_deref())
    };

    let Some(path) = path else {
        return error_json(
            StatusCode::NOT_FOUND,
            "IMAGE_MISSING",
            "No cached image path available",
        );
    };

    match std::fs::read(path) {
        Ok(bytes) => (StatusCode::OK, [(CONTENT_TYPE, "image/jpeg")], bytes).into_response(),
        Err(e) => error_json(
            StatusCode::NOT_FOUND,
            "IMAGE_UNAVAILABLE",
            &format!("Cached image unavailable: {e}"),
        ),
    }
}

async fn handle_batch_raw_media(
    State(state): State<Arc<BridgeState>>,
    headers: HeaderMap,
    Path((batch_id, label)): Path<(String, String)>,
) -> Response {
    if let Some(resp) = check_bridge_auth(&headers, state.bridge_secret.as_deref()) {
        return resp;
    }
    let Some(_batch) = state.db.get_batch(&batch_id).ok().flatten() else {
        return error_json(StatusCode::NOT_FOUND, "BATCH_NOT_FOUND", "Batch not found");
    };
    let msgs = state.db.get_batch_messages(&batch_id).unwrap_or_default();
    let target_slug = label_to_slug(&label);
    let Some(msg) = msgs.iter().find(|m| {
        m.img_label
            .as_deref()
            .is_some_and(|l| label_to_slug(l) == target_slug)
    }) else {
        return error_json(
            StatusCode::NOT_FOUND,
            "MEDIA_NOT_FOUND",
            "Media label not found in batch",
        );
    };

    let path = msg
        .raw_media_path
        .as_deref()
        .or(msg.video_path.as_deref())
        .or(msg.orig_image_path.as_deref());
    let Some(path) = path else {
        return error_json(
            StatusCode::NOT_FOUND,
            "MEDIA_MISSING",
            "No cached raw media available",
        );
    };
    let lower = path.to_ascii_lowercase();
    let mime = if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "image/jpeg"
    };
    match std::fs::read(path) {
        Ok(bytes) => (StatusCode::OK, [(CONTENT_TYPE, mime)], bytes).into_response(),
        Err(e) => error_json(
            StatusCode::NOT_FOUND,
            "MEDIA_UNAVAILABLE",
            &format!("Cached raw media unavailable: {e}"),
        ),
    }
}

async fn handle_complete_batch(
    State(state): State<Arc<BridgeState>>,
    headers: HeaderMap,
    Path(batch_id): Path<String>,
    Json(input): Json<CompleteBatchRequest>,
) -> Response {
    if let Some(resp) = check_bridge_auth(&headers, state.bridge_secret.as_deref()) {
        return resp;
    }

    let receipt = input.receipt_text.trim();
    if receipt.is_empty() {
        return error_json(
            StatusCode::BAD_REQUEST,
            "EMPTY_RECEIPT",
            "receiptText cannot be empty",
        );
    }

    let Some(batch) = state.db.get_batch(&batch_id).ok().flatten() else {
        return error_json(StatusCode::NOT_FOUND, "BATCH_NOT_FOUND", "Batch not found");
    };

    if matches!(batch.status.as_str(), "done" | "committed" | "undone") {
        return (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "alreadyCompleted": true,
                "batchId": batch_id
            })),
        )
            .into_response();
    }

    if !matches!(batch.status.as_str(), "ready_for_agent" | "dispatched") {
        return error_json(
            StatusCode::CONFLICT,
            "INVALID_BATCH_STATE",
            &format!(
                "Batch is in state '{}', expected ready_for_agent or dispatched",
                batch.status
            ),
        );
    }

    let created_resources: Vec<CreatedResource> = input
        .created_resources
        .into_iter()
        .filter(|r| !r.resource_type.trim().is_empty() && !r.resource_id.trim().is_empty())
        .map(|r| {
            let rtype = r.resource_type.trim().to_string();
            let rid = r.resource_id.trim().to_string();
            let label = r
                .label
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("{rtype}:{rid}"));
            CreatedResource {
                resource_type: rtype,
                resource_id: rid,
                extra_id: r.extra_id,
                label,
            }
        })
        .collect();

    let keyboard = if !created_resources.is_empty() {
        Some(build_undo_keyboard(&batch_id, &state.gancook_url))
    } else {
        None
    };

    let receipt_msg_id = match state
        .tg
        .send_message(batch.chat_id, receipt, keyboard.as_ref())
        .await
    {
        Ok(id) => Some(id),
        Err(e) => {
            warn!(batch_id = %batch_id, error = %e, "Bridge complete failed to send Telegram receipt");
            return error_json(
                StatusCode::BAD_GATEWAY,
                "TELEGRAM_SEND_FAILED",
                &format!("Failed sending Telegram receipt: {e}"),
            );
        }
    };

    let messages = state.db.get_batch_messages(&batch_id).unwrap_or_default();
    for msg in &messages {
        state
            .tg
            .set_reaction(batch.chat_id, msg.tg_message_id, "✅")
            .await;
    }

    let resources_json =
        serde_json::to_string(&created_resources).unwrap_or_else(|_| "[]".to_string());
    if let Err(e) = state.db.mark_batch_done(
        &batch_id,
        receipt_msg_id,
        &resources_json,
        Utc::now().timestamp(),
    ) {
        return error_json(
            StatusCode::INTERNAL_SERVER_ERROR,
            "DB_ERROR",
            &format!("Failed marking batch done: {e}"),
        );
    }

    delete_batch_cache_files(&messages);
    info!(
        batch_id = %batch_id,
        created = created_resources.len(),
        "External agent completed batch cleanly"
    );

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "batchId": batch_id,
            "receiptMessageId": receipt_msg_id
        })),
    )
        .into_response()
}

/// Converts `"img#1"`, `"[img#1]"`, `"img1"`, or `"1"` into canonical URL-safe slug `"img1"`.
pub fn label_to_slug(raw: &str) -> String {
    let cleaned = raw
        .trim()
        .trim_matches(|c| c == '[' || c == ']')
        .to_ascii_lowercase();
    if let Some(num) = cleaned.strip_prefix("img#") {
        format!("img{num}")
    } else if let Some(num) = cleaned.strip_prefix("img_") {
        format!("img{num}")
    } else if let Some(num) = cleaned.strip_prefix("vid#") {
        format!("vid{num}")
    } else if let Some(num) = cleaned.strip_prefix("vid_") {
        format!("vid{num}")
    } else if let Some(num) = cleaned.strip_prefix('#') {
        format!("img{num}")
    } else if !cleaned.is_empty() && cleaned.chars().all(|c| c.is_ascii_digit()) {
        format!("img{cleaned}")
    } else {
        cleaned.replace('#', "")
    }
}

fn check_bridge_auth(headers: &HeaderMap, expected_secret: Option<&str>) -> Option<Response> {
    let Some(expected) = expected_secret.filter(|s| !s.is_empty()) else {
        return Some(error_json(
            StatusCode::UNAUTHORIZED,
            "BRIDGE_DISABLED",
            "AGENT_BRIDGE_SECRET is not configured",
        ));
    };

    let provided = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::trim);

    match provided {
        Some(token) if constant_time_eq(token.as_bytes(), expected.as_bytes()) => None,
        _ => Some(error_json(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Invalid or missing Authorization Bearer secret",
        )),
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn error_json(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({
            "error": {
                "code": code,
                "message": message
            }
        })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tempfile::tempdir;
    use tower::ServiceExt;

    #[test]
    fn normalizes_image_label_slugs() {
        assert_eq!(label_to_slug("img#1"), "img1");
        assert_eq!(label_to_slug("[img#12]"), "img12");
        assert_eq!(label_to_slug("img1"), "img1");
        assert_eq!(label_to_slug("img_3"), "img3");
        assert_eq!(label_to_slug("#2"), "img2");
        assert_eq!(label_to_slug("5"), "img5");
    }

    #[tokio::test]
    async fn bridge_health_auth_ready_batches_and_image_serving() {
        let dir = tempdir().unwrap();
        let db = Db::open(&dir.path().join("bot.db")).unwrap();
        let tg = TelegramClient::new("dummy:token".to_string()).unwrap();

        let orig_path = dir.path().join("orig.jpg");
        let vis_path = dir.path().join("vis.jpg");
        std::fs::write(&orig_path, b"ORIG_JPEG_BYTES").unwrap();
        std::fs::write(&vis_path, b"VIS_JPEG_BYTES").unwrap();

        let batch = db.get_or_create_collecting_batch(100, 100, 1000).unwrap();
        db.append_message(
            &batch.id,
            100,
            100,
            55,
            Some("小票图"),
            Some(orig_path.to_str().unwrap()),
            Some(vis_path.to_str().unwrap()),
            1005,
        )
        .unwrap();
        db.mark_batch_flushing(&batch.id, 2000).unwrap();
        db.mark_batch_ready_for_agent(&batch.id, 2001).unwrap();

        let state = Arc::new(BridgeState {
            db: db.clone(),
            tg,
            gancook_url: "https://gancook.10k.ren".to_string(),
            agent_mode: AgentMode::Pull,
            bridge_secret: Some("top-secret-bridge".to_string()),
            tz: chrono_tz::Asia::Shanghai,
        });
        let app = build_bridge_router(state);

        // 1. Public /health works without auth
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body = resp.into_body().collect().await.unwrap().to_bytes();
        let health: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(health["ok"], true);
        assert_eq!(health["mode"], "pull");
        assert_eq!(health["pendingMessages"], 0);
        assert_eq!(health["readyBatches"], 1);

        // 2. /api/batches/ready rejects missing/wrong bearer token
        let unauth = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/batches/ready")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 3. /api/batches/ready returns structured batch with image paths when authorized
        let ready_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/batches/ready")
                    .header("Authorization", "Bearer top-secret-bridge")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ready_resp.status(), StatusCode::OK);
        let ready_body = ready_resp.into_body().collect().await.unwrap().to_bytes();
        let ready_json: serde_json::Value = serde_json::from_slice(&ready_body).unwrap();
        assert_eq!(ready_json["batches"].as_array().unwrap().len(), 1);
        assert_eq!(ready_json["batches"][0]["batchId"], batch.id);
        assert_eq!(ready_json["batches"][0]["images"][0]["slug"], "img1");

        // 4. Image download supports both ?track=vision (default) and ?track=orig
        let vis_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/batches/{}/images/img1?track=vision",
                        batch.id
                    ))
                    .header("Authorization", "Bearer top-secret-bridge")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(vis_resp.status(), StatusCode::OK);
        let vis_bytes = vis_resp.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&vis_bytes[..], b"VIS_JPEG_BYTES");

        let orig_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/batches/{}/images/img1?track=orig", batch.id))
                    .header("Authorization", "Bearer top-secret-bridge")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(orig_resp.status(), StatusCode::OK);
        let orig_bytes = orig_resp.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&orig_bytes[..], b"ORIG_JPEG_BYTES");

        // 5. Complete endpoint validates empty receipt (400), collecting state (409), and idempotent done (200)
        let bad_req = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/batches/{}/complete", batch.id))
                    .header("Authorization", "Bearer top-secret-bridge")
                    .header("Content-Type", "application/json")
                    .body(Body::from(r#"{"receiptText":"   "}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_req.status(), StatusCode::BAD_REQUEST);

        let collecting = db.get_or_create_collecting_batch(100, 100, 3000).unwrap();
        let conflict = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/batches/{}/complete", collecting.id))
                    .header("Authorization", "Bearer top-secret-bridge")
                    .header("Content-Type", "application/json")
                    .body(Body::from(r#"{"receiptText":"ok"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(conflict.status(), StatusCode::CONFLICT);

        // Already-done batch returns idempotent 200 OK
        db.mark_batch_done(&batch.id, Some(999), "[]", 4000)
            .unwrap();
        let idem_done = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/batches/{}/complete", batch.id))
                    .header("Authorization", "Bearer top-secret-bridge")
                    .header("Content-Type", "application/json")
                    .body(Body::from(r#"{"receiptText":"已录入"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(idem_done.status(), StatusCode::OK);
        let done_body = idem_done.into_body().collect().await.unwrap().to_bytes();
        let done_json: serde_json::Value = serde_json::from_slice(&done_body).unwrap();
        assert_eq!(done_json["alreadyCompleted"], true);
    }

    #[tokio::test]
    async fn webhook_dispatch_sends_bearer_header_and_batch_payload() {
        let received = Arc::new(tokio::sync::Mutex::new(None::<(String, serde_json::Value)>));
        let cap = Arc::clone(&received);

        let mock_app = Router::new().route(
            "/hook",
            post(
                move |headers: HeaderMap, Json(body): Json<serde_json::Value>| {
                    let cap = Arc::clone(&cap);
                    async move {
                        let auth = headers
                            .get(AUTHORIZATION)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        *cap.lock().await = Some((auth, body));
                        StatusCode::OK
                    }
                },
            ),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let batch = BatchRecord {
            id: "wh-batch-1".to_string(),
            chat_id: 100,
            tg_user_id: 100,
            started_at: 1000,
            last_msg_at: 1010,
            status: "dispatched".to_string(),
            plan_json: None,
            receipt_msg_id: None,
            created_resources_json: None,
            updated_at: 1020,
        };
        let payload = WebhookDispatchPayload {
            batch: build_batch_payload(&batch, &[], chrono_tz::Asia::Shanghai),
            reason: "window_and_quiet".to_string(),
            kitchen_context: None,
        };

        dispatch_webhook_batch(&format!("http://{addr}/hook"), "wh-secret-xyz", &payload)
            .await
            .unwrap();

        let got = received.lock().await.clone().expect("webhook received");
        assert_eq!(got.0, "Bearer wh-secret-xyz");
        assert_eq!(got.1["batchId"], "wh-batch-1");
        assert_eq!(got.1["reason"], "window_and_quiet");
        assert_eq!(got.1["completePath"], "/api/batches/wh-batch-1/complete");

        server.abort();
    }
}
