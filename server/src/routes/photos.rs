use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, ScopedAuth,
};
use crate::error::{AppError, AppResult};
use crate::media::process_meal_photo;
use crate::routes::meals::{elect_cover, PhotoItem};
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::{now_sec, SCORE_DIMS};
use axum::extract::{Multipart, Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

const MAX_PHOTOS_PER_MEAL: i64 = 60;
const MAX_REVIEW_PHOTOS_PER_USER: i64 = 6;

pub async fn upload_meal_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    Path(meal_id): Path<String>,
    mut multipart: Multipart,
) -> AppResult<Response> {
    principal.require_scope("write:photos")?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let mut source = "meal".to_string();
    let mut raw_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart.next_field().await? {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "source" => {
                let s = field.text().await?;
                if s.trim() == "review" {
                    source = "review".to_string();
                }
            }
            "file" | "photo" | "image" => {
                let b = field.bytes().await?;
                if !b.is_empty() {
                    raw_bytes = Some(b.to_vec());
                }
            }
            _ => {}
        }
    }

    let raw = raw_bytes
        .ok_or_else(|| AppError::bad_request("MISSING_FILE", "No photo file provided"))?;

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

    // Magic-byte sniffing & EXIF-safe WebP encoding (accepts empty MIME from Mobile Chrome!)
    let processed = process_meal_photo(&raw)?;
    let photo_id = Uuid::new_v4().to_string();
    let main_name = format!("{photo_id}.webp");
    let thumb_name = format!("{photo_id}_t.webp");

    let path = put_file(&state, "photos", &main_name, processed.main_webp, "image/webp").await?;
    let thumb_path = match put_file(
        &state,
        "photos",
        &thumb_name,
        processed.thumb_webp,
        "image/webp",
    )
    .await
    {
        Ok(tp) => tp,
        Err(e) => {
            remove_file(&state, Some(&path)).await;
            return Err(e);
        }
    };

    let created_at = now_sec();
    let item = PhotoItem {
        id: photo_id.clone(),
        user_id: Some(me.id.clone()),
        user_name: Some(me.name.clone()),
        user_avatar_path: me.avatar_path.clone(),
        source: source.clone(),
        path: path.clone(),
        thumb_path: thumb_path.clone(),
        width: Some(processed.width as i64),
        height: Some(processed.height as i64),
        created_at,
        votes: 0,
        voters: Vec::new(),
        voted_by_me: false,
        can_delete: true,
    };
    let body_str = serde_json::to_string(&serde_json::json!({ "photo": item }))?;

    let insert_res: AppResult<()> = (|| {
        let conn = state.db.get()?;
        conn.execute(
            "INSERT INTO meal_photos (id, meal_id, user_id, source, path, thumb_path, width, height, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                photo_id,
                meal_id,
                me.id,
                source,
                path,
                thumb_path,
                processed.width as i64,
                processed.height as i64,
                created_at
            ],
        )?;
        record_audit_log(
            &conn,
            &principal,
            "photo.upload",
            "photo",
            Some(&photo_id),
            &format!("上传饭局照片 (meal={meal_id}, source={source})"),
        );
        if let Some(ref key) = idem_key {
            save_idempotency(
                &conn,
                key,
                &principal,
                "POST",
                &format!("/api/v1/meals/{meal_id}/photos"),
                201,
                &body_str,
            )?;
        }
        Ok(())
    })();
    if let Err(e) = insert_res {
        remove_file(&state, Some(&path)).await;
        remove_file(&state, Some(&thumb_path)).await;
        return Err(e);
    }

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn delete_photo(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let (path, thumb_path) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, String, String, i64)> = conn
            .query_row(
                "SELECT user_id, path, thumb_path, created_at FROM meal_photos WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((owner_id, path, thumb_path, created_at)) = row else {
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
        (path, thumb_path)
    };

    remove_file(&state, Some(&path)).await;
    remove_file(&state, Some(&thumb_path)).await;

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
