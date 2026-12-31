use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, AuthPrincipal, ScopedAuth,
};
use crate::error::{AppError, AppResult};
use crate::media::{
    process_meal_photo, try_extract_android_motion_photo, validate_live_video_bytes,
};
use crate::routes::meals::{elect_cover, PhotoItem};
use crate::routes::media::load_media_asset;
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{now_sec, SCORE_DIMS};
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Path, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

const MAX_PHOTOS_PER_MEAL: i64 = 60;
const MAX_REVIEW_PHOTOS_PER_USER: i64 = 6;

#[derive(Default)]
pub struct MealPhotoUploadInput {
    pub source: String,
    pub media_asset_id: Option<String>,
    pub image_bytes: Option<Vec<u8>>,
    pub video_bytes: Option<Vec<u8>>,
    pub live_duration_ms: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MealPhotoJsonBody {
    media_asset_id: Option<String>,
    image_base64: Option<String>,
    source: Option<String>,
    duration_ms: Option<i64>,
    live_duration_ms: Option<i64>,
}

pub fn decode_meal_photo_base64(raw: &str) -> AppResult<Vec<u8>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::bad_request("BAD_IMAGE", "imageBase64 is empty"));
    }
    let payload = if let Some(rest) = trimmed.strip_prefix("data:") {
        rest.split_once(",")
            .map(|(_, b64)| b64.trim())
            .unwrap_or(trimmed)
    } else {
        trimmed
    };
    let bytes = BASE64_STD
        .decode(payload)
        .map_err(|_| AppError::bad_request("BAD_IMAGE", "Invalid base64 image payload"))?;
    if bytes.is_empty() {
        return Err(AppError::bad_request("BAD_IMAGE", "Decoded image is empty"));
    }
    Ok(bytes)
}

async fn parse_meal_photo_request(
    state: &Arc<AppState>,
    req: Request,
) -> AppResult<MealPhotoUploadInput> {
    let ct = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out = MealPhotoUploadInput {
        source: "meal".to_string(),
        ..Default::default()
    };

    if ct.starts_with("multipart/form-data") {
        let mut multipart = Multipart::from_request(req, state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = multipart.next_field().await? {
            let name = field.name().unwrap_or("").to_string();
            match name.as_str() {
                "source" => {
                    let s = field.text().await?;
                    if s.trim() == "review" {
                        out.source = "review".to_string();
                    }
                }
                "mediaAssetId" | "media_asset_id" => {
                    let s = field.text().await?;
                    if !s.trim().is_empty() {
                        out.media_asset_id = Some(s.trim().to_string());
                    }
                }
                "file" | "photo" | "image" => {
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
        let parsed: MealPhotoJsonBody = serde_json::from_slice(&bytes)?;
        if parsed.source.as_deref().map(str::trim) == Some("review") {
            out.source = "review".to_string();
        }
        out.media_asset_id = parsed
            .media_asset_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(ref b64) = parsed.image_base64 {
            if !b64.trim().is_empty() {
                out.image_bytes = Some(decode_meal_photo_base64(b64)?);
            }
        }
        if let Some(dur) = parsed.live_duration_ms.or(parsed.duration_ms) {
            if (0..=60_000).contains(&dur) {
                out.live_duration_ms = Some(dur);
            }
        }
    }

    Ok(out)
}

pub async fn attach_meal_photo_core(
    state: &AppState,
    principal: &AuthPrincipal,
    meal_id: &str,
    input: MealPhotoUploadInput,
    idem_key: Option<&str>,
    idem_path: &str,
    audit_action: &str,
) -> AppResult<(PhotoItem, String)> {
    principal.require_scope("write:photos")?;
    let me = &principal.user;
    let source = if input.source == "review" {
        "review".to_string()
    } else {
        "meal".to_string()
    };

    if input.media_asset_id.is_none() && input.image_bytes.is_none() {
        return Err(AppError::bad_request(
            "MISSING_FILE",
            "Provide photo file, imageBase64, or mediaAssetId",
        ));
    }

    // Validate meal existence & quotas before heavy processing
    {
        let conn = state.db.get()?;
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM meals WHERE id = ?1)",
            params![meal_id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
        }

        let total_photos: i64 = conn.query_row(
            "SELECT count(*) FROM meal_photos WHERE meal_id = ?1",
            params![meal_id],
            |r| r.get(0),
        )?;
        if total_photos >= MAX_PHOTOS_PER_MEAL {
            return Err(AppError::bad_request(
                "PHOTO_LIMIT_REACHED",
                "Maximum 60 photos per meal",
            ));
        }

        if source == "review" {
            let my_rev_photos: i64 = conn.query_row(
                "SELECT count(*) FROM meal_photos WHERE meal_id = ?1 AND user_id = ?2 AND source = 'review'",
                params![meal_id, me.id],
                |r| r.get(0),
            )?;
            if my_rev_photos >= MAX_REVIEW_PHOTOS_PER_USER {
                return Err(AppError::bad_request(
                    "REVIEW_PHOTO_LIMIT",
                    "Maximum 6 review photos per member per meal",
                ));
            }
        }
    }

    let photo_id = Uuid::new_v4().to_string();
    let created_at = now_sec();
    let mut newly_uploaded_files: Vec<String> = Vec::new();
    let mut new_media_asset_row: Option<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<i64>,
        i64,
        i64,
        i64,
    )> = None;

    let (
        path,
        thumb_path,
        kind,
        media_asset_id,
        live_video_path,
        live_video_mime,
        live_duration_ms,
        width,
        height,
    ) = if let Some(ref maid) = input.media_asset_id {
        let conn = state.db.get()?;
        let asset = load_media_asset(&conn, maid, &me.id, me.is_admin)?
            .ok_or_else(|| AppError::not_found("MEDIA_NOT_FOUND", "Media asset not found"))?;
        (
            asset.image_path,
            asset.thumb_path,
            asset.kind,
            Some(asset.id),
            asset.live_video_path,
            asset.live_video_mime,
            asset.live_duration_ms,
            asset.width,
            asset.height,
        )
    } else {
        let raw = input.image_bytes.unwrap();
        let (still_input, resolved_video): (
            Vec<u8>,
            Option<(Vec<u8>, &'static str, &'static str)>,
        ) = if let Some(vbytes) = input.video_bytes {
            let (vext, vmime) = validate_live_video_bytes(&vbytes)?;
            (raw, Some((vbytes, vext, vmime)))
        } else if let Some(extracted) = try_extract_android_motion_photo(&raw) {
            (
                extracted.still_bytes,
                Some((
                    extracted.video_bytes,
                    extracted.video_ext,
                    extracted.video_mime,
                )),
            )
        } else {
            (raw, None)
        };

        if let Some((vbytes, vext, vmime)) = resolved_video {
            let processed = process_meal_photo(&still_input)?;
            let media_id = Uuid::new_v4().to_string();
            let main_name = format!("{media_id}.webp");
            let thumb_name = format!("{media_id}_t.webp");
            let vname = format!("{media_id}.{vext}");
            let total_size_bytes =
                (processed.main_webp.len() + processed.thumb_webp.len() + vbytes.len()) as i64;

            let image_path =
                put_file(state, "media", &main_name, processed.main_webp, "image/webp").await?;
            newly_uploaded_files.push(image_path.clone());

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
                    newly_uploaded_files.push(tp.clone());
                    tp
                }
                Err(e) => {
                    for f in &newly_uploaded_files {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            };

            let vp = match put_file(state, "media", &vname, vbytes, vmime).await {
                Ok(vp) => {
                    newly_uploaded_files.push(vp.clone());
                    vp
                }
                Err(e) => {
                    for f in &newly_uploaded_files {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            };

            new_media_asset_row = Some((
                media_id.clone(),
                "live_photo".to_string(),
                image_path.clone(),
                thumb_path.clone(),
                Some(vp.clone()),
                Some(vmime.to_string()),
                input.live_duration_ms,
                processed.width as i64,
                processed.height as i64,
                total_size_bytes,
            ));

            (
                image_path,
                thumb_path,
                "live_photo".to_string(),
                Some(media_id),
                Some(vp),
                Some(vmime.to_string()),
                input.live_duration_ms,
                Some(processed.width as i64),
                Some(processed.height as i64),
            )
        } else {
            // Standard static photo flow (legacy compatible)
            let processed = process_meal_photo(&still_input)?;
            let main_name = format!("{photo_id}.webp");
            let thumb_name = format!("{photo_id}_t.webp");

            let path =
                put_file(state, "photos", &main_name, processed.main_webp, "image/webp").await?;
            newly_uploaded_files.push(path.clone());
            let thumb_path = match put_file(
                state,
                "photos",
                &thumb_name,
                processed.thumb_webp,
                "image/webp",
            )
            .await
            {
                Ok(tp) => {
                    newly_uploaded_files.push(tp.clone());
                    tp
                }
                Err(e) => {
                    for f in &newly_uploaded_files {
                        remove_file(state, Some(f)).await;
                    }
                    return Err(e);
                }
            };

            (
                path,
                thumb_path,
                "image".to_string(),
                None,
                None,
                None,
                None,
                Some(processed.width as i64),
                Some(processed.height as i64),
            )
        }
    };

    let item = PhotoItem {
        id: photo_id.clone(),
        user_id: Some(me.id.clone()),
        user_name: Some(me.name.clone()),
        user_avatar_path: me.avatar_path.clone(),
        source: source.clone(),
        path: path.clone(),
        thumb_path: thumb_path.clone(),
        kind: kind.clone(),
        media_asset_id: media_asset_id.clone(),
        live_video_path: live_video_path.clone(),
        live_video_mime: live_video_mime.clone(),
        live_duration_ms,
        width,
        height,
        created_at,
        votes: 0,
        voters: Vec::new(),
        voted_by_me: false,
        can_delete: true,
    };
    let body_str = serde_json::to_string(&serde_json::json!({ "photo": item }))?;

    let insert_res: AppResult<()> = (|| {
        let mut conn = state.db.get()?;
        let tx = conn.transaction()?;
        if let Some((
            mid,
            mkind,
            mimg,
            mthumb,
            mvpath,
            mvmime,
            mdur,
            mw,
            mh,
            msize,
        )) = new_media_asset_row
        {
            tx.execute(
                "INSERT INTO media_assets
                 (id, kind, image_path, thumb_path, live_video_path, live_video_mime, live_duration_ms,
                  width, height, size_bytes, uploaded_by, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    mid, mkind, mimg, mthumb, mvpath, mvmime, mdur, mw, mh, msize, me.id,
                    created_at
                ],
            )?;
        }
        tx.execute(
            "INSERT INTO meal_photos (id, meal_id, user_id, source, path, thumb_path, width, height, created_at, media_asset_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                photo_id,
                meal_id,
                me.id,
                source,
                path,
                thumb_path,
                width,
                height,
                created_at,
                media_asset_id
            ],
        )?;
        record_audit_log(
            &tx,
            principal,
            audit_action,
            "photo",
            Some(&photo_id),
            &format!(
                "{} (meal={meal_id}, source={source})",
                if kind == "live_photo" {
                    "上传饭局实况照片"
                } else {
                    "上传饭局照片"
                }
            ),
        );
        if let Some(key) = idem_key {
            save_idempotency(&tx, key, principal, "POST", idem_path, 201, &body_str)?;
        }
        tx.commit()?;
        Ok(())
    })();

    if let Err(e) = insert_res {
        for f in &newly_uploaded_files {
            remove_file(state, Some(f)).await;
        }
        return Err(e);
    }

    Ok((item, body_str))
}

pub async fn upload_meal_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(meal_id): Path<String>,
    req: Request,
) -> AppResult<Response> {
    principal.require_scope("write:photos")?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(req.headers());
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let input = parse_meal_photo_request(&state, req).await?;
    let idem_path = format!("/api/v1/meals/{meal_id}/photos");
    let (_item, body_str) = attach_meal_photo_core(
        &state,
        &principal,
        &meal_id,
        input,
        idem_key.as_deref(),
        &idem_path,
        "photo.upload",
    )
    .await?;

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn delete_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let (remove_path, remove_thumb) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, String, String, Option<String>, i64)> = conn
            .query_row(
                "SELECT user_id, path, thumb_path, media_asset_id, created_at FROM meal_photos WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((owner_id, path, thumb_path, media_asset_id, created_at)) = row else {
            return Err(AppError::not_found("PHOTO_NOT_FOUND", "Photo not found"));
        };
        principal.require_delete_permission(owner_id.as_deref(), created_at, "photo")?;
        conn.execute("DELETE FROM meal_photos WHERE id = ?1", params![id])?;
        record_audit_log(
            &conn,
            &principal,
            "photo.delete",
            "photo",
            Some(&id),
            "删除饭局照片",
        );
        // Protect shared media_assets files when linked via media_asset_id (matches menu.rs::delete_dish_photo)
        if media_asset_id.is_none() {
            (Some(path), Some(thumb_path))
        } else {
            (None, None)
        }
    };

    remove_file(&state, remove_path.as_deref()).await;
    remove_file(&state, remove_thumb.as_deref()).await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoVoteInput {
    pub photo_id: String,
}

pub async fn toggle_photo_vote(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(meal_id): Path<String>,
    Json(input): Json<PhotoVoteInput>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_scope("write:photos")?;
    let me = &principal.user;
    let mut conn = state.db.get()?;

    let belongs: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM meal_photos WHERE id = ?1 AND meal_id = ?2)",
        params![input.photo_id, meal_id],
        |r| r.get(0),
    )?;
    if !belongs {
        return Err(AppError::not_found(
            "PHOTO_NOT_FOUND",
            "Photo does not belong to this meal",
        ));
    }

    let my_vote_photo_id: Option<String> = {
        let tx = conn.transaction()?;
        let prev: Option<String> = tx
            .query_row(
                "SELECT photo_id FROM meal_photo_votes WHERE meal_id = ?1 AND user_id = ?2",
                params![meal_id, me.id],
                |r| r.get(0),
            )
            .optional()?;

        tx.execute(
            "DELETE FROM meal_photo_votes WHERE meal_id = ?1 AND user_id = ?2",
            params![meal_id, me.id],
        )?;

        let result = if prev.as_deref() == Some(input.photo_id.as_str()) {
            None
        } else {
            tx.execute(
                "INSERT INTO meal_photo_votes (meal_id, user_id, photo_id, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![meal_id, me.id, input.photo_id, now_sec()],
            )?;
            Some(input.photo_id.clone())
        };
        record_audit_log(
            &tx,
            &principal,
            "photo.vote",
            "photo",
            Some(&input.photo_id),
            if result.is_some() {
                "为饭局封面照投票"
            } else {
                "取消饭局封面照投票"
            },
        );
        tx.commit()?;
        result
    };

    // Recompute cover photo ID
    let photos: Vec<(String, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, thumb_path FROM meal_photos WHERE meal_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![meal_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    let votes: Vec<(String, i64)> = {
        let mut stmt = conn.prepare(
            "SELECT photo_id, created_at FROM meal_photo_votes WHERE meal_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![meal_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    let cover_photo_id = elect_cover(&meal_id, &photos, &votes).map(|(pid, _)| pid);

    Ok(Json(serde_json::json!({
        "myVotePhotoId": my_vote_photo_id,
        "coverPhotoId": cover_photo_id
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitReviewInput {
    pub mode: Option<String>,
    pub score_x10: Option<f64>,
    pub score: Option<f64>,
    pub rating: Option<f64>,
    pub dims: Option<HashMap<String, f64>>,
    pub comment: Option<String>,
}

fn clamp_score_x10(val: f64) -> Option<i64> {
    if !val.is_finite() || val <= 0.0 {
        return None;
    }
    Some((val.round() as i64).clamp(10, 50))
}

pub fn submit_review_core(
    conn: &Connection,
    user_id: &str,
    meal_id: &str,
    input: &SubmitReviewInput,
) -> AppResult<i64> {
    let status: Option<String> = conn
        .query_row(
            "SELECT status FROM meals WHERE id = ?1",
            params![meal_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(status) = status else {
        return Err(AppError::not_found("MEAL_NOT_FOUND", "Meal not found"));
    };
    if status != "done" {
        return Err(AppError::bad_request(
            "MEAL_NOT_DONE",
            "Reviews are only allowed after the meal is done",
        ));
    }

    let mut clean_dims: HashMap<String, i64> = HashMap::new();
    if let Some(ref raw_dims) = input.dims {
        for &axis in &SCORE_DIMS {
            if let Some(&v) = raw_dims.get(axis) {
                if let Some(clamped) = clamp_score_x10(v) {
                    clean_dims.insert(axis.to_string(), clamped);
                }
            }
        }
    }

    let mode = if input.mode.as_deref() == Some("sci")
        || (input.mode.is_none() && !clean_dims.is_empty())
    {
        "sci"
    } else {
        "simple"
    };

    let overall_from_dims = if !clean_dims.is_empty() {
        let sum: i64 = clean_dims.values().sum();
        clamp_score_x10((sum as f64) / (clean_dims.len() as f64))
    } else {
        None
    };

    let score_x10 = input
        .score_x10
        .or(input.score)
        .and_then(clamp_score_x10)
        .or(overall_from_dims)
        .or_else(|| input.rating.and_then(|r| clamp_score_x10(r * 10.0)))
        .ok_or_else(|| {
            AppError::bad_request("INVALID_SCORE", "Score must be between 1.0 and 5.0")
        })?;

    let rating = ((score_x10 as f64) / 10.0).round().clamp(1.0, 5.0) as i64;
    let dims_json: Option<String> = if mode == "sci" && !clean_dims.is_empty() {
        Some(serde_json::to_string(&clean_dims)?)
    } else {
        None
    };
    let comment = input
        .comment
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>());

    let now = now_sec();
    conn.execute(
        "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(meal_id, user_id) DO UPDATE SET
           rating = excluded.rating,
           comment = excluded.comment,
           score_x10 = excluded.score_x10,
           mode = excluded.mode,
           dims = excluded.dims,
           created_at = excluded.created_at",
        params![
            Uuid::new_v4().to_string(),
            meal_id,
            user_id,
            rating,
            comment,
            score_x10,
            mode,
            dims_json,
            now
        ],
    )?;

    Ok(score_x10)
}

pub async fn submit_review(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Path(meal_id): Path<String>,
    Json(input): Json<SubmitReviewInput>,
) -> AppResult<Response> {
    principal.require_scope("write:reviews")?;
    let me = &principal.user;
    let conn = state.db.get()?;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let score_x10 = submit_review_core(&conn, &me.id, &meal_id, &input)?;
    let body_str = serde_json::to_string(&serde_json::json!({ "ok": true }))?;

    record_audit_log(
        &conn,
        &principal,
        "review.submit",
        "meal",
        Some(&meal_id),
        &format!("评价饭局 {:.1} 分", (score_x10 as f64) / 10.0),
    );
    if let Some(ref key) = idem_key {
        save_idempotency(
            &conn,
            key,
            &principal,
            "PUT",
            &format!("/api/v1/meals/{meal_id}/review"),
            200,
            &body_str,
        )?;
    }

    Ok(idempotent_json_response(200, body_str, false))
}
