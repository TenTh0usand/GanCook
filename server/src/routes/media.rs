use crate::auth::{
    check_idempotency, extract_idempotency_key, idempotent_json_response, record_audit_log,
    save_idempotency, ScopedAuth,
};
use crate::error::{AppError, AppResult};
use crate::media::{
    process_meal_photo, try_extract_android_motion_photo, validate_live_video_bytes,
};
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::now_sec;
use axum::extract::{Multipart, Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAssetItem {
    pub id: String,
    pub kind: String,
    pub image_path: String,
    pub thumb_path: String,
    pub live_video_path: Option<String>,
    pub live_video_mime: Option<String>,
    pub live_duration_ms: Option<i64>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub size_bytes: Option<i64>,
    pub uploaded_by: Option<String>,
    pub created_at: i64,
    pub can_delete: bool,
}

pub fn load_media_asset(
    conn: &Connection,
    id: &str,
    me_id: &str,
    me_is_admin: bool,
) -> AppResult<Option<MediaAssetItem>> {
    let row = conn
        .query_row(
            "SELECT id, kind, image_path, thumb_path, live_video_path, live_video_mime,
                    live_duration_ms, width, height, size_bytes, uploaded_by, created_at
             FROM media_assets
             WHERE id = ?1",
            params![id],
            |r| {
                let uploaded_by: Option<String> = r.get(10)?;
                let can_delete = me_is_admin || uploaded_by.as_deref() == Some(me_id);
                Ok(MediaAssetItem {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    image_path: r.get(2)?,
                    thumb_path: r.get(3)?,
                    live_video_path: r.get(4)?,
                    live_video_mime: r.get(5)?,
                    live_duration_ms: r.get(6)?,
                    width: r.get(7)?,
                    height: r.get(8)?,
                    size_bytes: r.get(9)?,
                    uploaded_by,
                    created_at: r.get(11)?,
                    can_delete,
                })
            },
        )
        .optional()?;
    Ok(row)
}

/// `POST /api/v1/media` (multipart/form-data, up to 40MB):
/// 1) Static image (`image` | `file` | `photo`) -> WebP main + thumb (`kind = "image"`)
/// 2) Paired Live Photo (`image` + `video` | `liveVideo`) -> WebP cover + MP4/MOV (`kind = "live_photo"`)
/// 3) Android Motion Photo single JPEG (`image` containing embedded MP4) -> auto-split zero-FFmpeg (`kind = "live_photo"`)
pub async fn upload_media(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> AppResult<Response> {
    principal.require_any_scope(&["write:media", "write:photos", "write:journals"])?;
    let me = &principal.user;

    let idem_key = extract_idempotency_key(&headers);
    if let Some(ref key) = idem_key {
        let conn = state.db.get()?;
        if let Some((status_code, body)) = check_idempotency(&conn, key, &me.id)? {
            return Ok(idempotent_json_response(status_code, body, true));
        }
    }

    let mut image_bytes: Option<Vec<u8>> = None;
    let mut video_bytes: Option<Vec<u8>> = None;
    let mut live_duration_ms: Option<i64> = None;

    while let Some(field) = multipart.next_field().await? {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "image" | "file" | "photo" => {
                let b = field.bytes().await?;
                if !b.is_empty() {
                    image_bytes = Some(b.to_vec());
                }
            }
            "video" | "liveVideo" | "live_video" => {
                let b = field.bytes().await?;
                if !b.is_empty() {
                    video_bytes = Some(b.to_vec());
                }
            }
            "durationMs" | "liveDurationMs" => {
                let s = field.text().await?;
                if let Ok(v) = s.trim().parse::<i64>() {
                    if (0..=60_000).contains(&v) {
                        live_duration_ms = Some(v);
                    }
                }
            }
            _ => {}
        }
    }

    let raw_image = image_bytes
        .ok_or_else(|| AppError::bad_request("MISSING_FILE", "No image file provided"))?;

    // Resolve static vs paired Live Photo vs single-file Android Motion Photo
    let (still_input, resolved_video): (Vec<u8>, Option<(Vec<u8>, &'static str, &'static str)>) =
        if let Some(vbytes) = video_bytes {
            let (vext, vmime) = validate_live_video_bytes(&vbytes)?;
            (raw_image, Some((vbytes, vext, vmime)))
        } else if let Some(extracted) = try_extract_android_motion_photo(&raw_image) {
            (
                extracted.still_bytes,
                Some((extracted.video_bytes, extracted.video_ext, extracted.video_mime)),
            )
        } else {
            (raw_image, None)
        };

    let processed = process_meal_photo(&still_input)?;
    let media_id = Uuid::new_v4().to_string();
    let main_name = format!("{media_id}.webp");
    let thumb_name = format!("{media_id}_t.webp");

    let mut total_size_bytes: i64 = (processed.main_webp.len() + processed.thumb_webp.len()) as i64;
    let image_path = put_file(&state, "media", &main_name, processed.main_webp, "image/webp").await?;
    let thumb_path = match put_file(
        &state,
        "media",
        &thumb_name,
        processed.thumb_webp,
        "image/webp",
    )
    .await
    {
        Ok(tp) => tp,
        Err(e) => {
            remove_file(&state, Some(&image_path)).await;
            return Err(e);
        }
    };

    let (kind, live_video_path, live_video_mime) = if let Some((vbytes, vext, vmime)) = resolved_video
    {
        total_size_bytes += vbytes.len() as i64;
        let vname = format!("{media_id}.{vext}");
        match put_file(&state, "media", &vname, vbytes, vmime).await {
            Ok(vp) => ("live_photo".to_string(), Some(vp), Some(vmime.to_string())),
            Err(e) => {
                remove_file(&state, Some(&image_path)).await;
                remove_file(&state, Some(&thumb_path)).await;
                return Err(e);
            }
        }
    } else {
        ("image".to_string(), None, None)
    };

    let created_at = now_sec();
    let item = MediaAssetItem {
        id: media_id.clone(),
        kind: kind.clone(),
        image_path: image_path.clone(),
        thumb_path: thumb_path.clone(),
        live_video_path: live_video_path.clone(),
        live_video_mime: live_video_mime.clone(),
        live_duration_ms,
        width: Some(processed.width as i64),
        height: Some(processed.height as i64),
        size_bytes: Some(total_size_bytes),
        uploaded_by: Some(me.id.clone()),
        created_at,
        can_delete: true,
    };
    let body_str = serde_json::to_string(&serde_json::json!({ "media": item }))?;

    let insert_res: AppResult<()> = (|| {
        let conn = state.db.get()?;
        conn.execute(
            "INSERT INTO media_assets
             (id, kind, image_path, thumb_path, live_video_path, live_video_mime, live_duration_ms,
              width, height, size_bytes, uploaded_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                media_id,
                kind,
                image_path,
                thumb_path,
                live_video_path,
                live_video_mime,
                live_duration_ms,
                processed.width as i64,
                processed.height as i64,
                total_size_bytes,
                me.id,
                created_at
            ],
        )?;
        record_audit_log(
            &conn,
            &principal,
            "media.upload",
            "media",
            Some(&media_id),
            if kind == "live_photo" {
                "上传实况照片媒体"
            } else {
                "上传静态图片媒体"
            },
        );
        if let Some(ref key) = idem_key {
            save_idempotency(
                &conn,
                key,
                &principal,
                "POST",
                "/api/v1/media",
                201,
                &body_str,
            )?;
        }
        Ok(())
    })();

    if let Err(e) = insert_res {
        remove_file(&state, Some(&image_path)).await;
        remove_file(&state, Some(&thumb_path)).await;
        remove_file(&state, live_video_path.as_deref()).await;
        return Err(e);
    }

    Ok(idempotent_json_response(201, body_str, false))
}

pub async fn get_media(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    principal.require_any_read()?;
    let conn = state.db.get()?;
    let media = load_media_asset(&conn, &id, &principal.user.id, principal.user.is_admin)?
        .ok_or_else(|| AppError::not_found("MEDIA_NOT_FOUND", "Media asset not found"))?;
    Ok(Json(serde_json::json!({ "media": media })))
}

pub async fn delete_media(
    State(state): State<Arc<AppState>>,
    ScopedAuth(principal): ScopedAuth,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let (img_path, thumb_path, vid_path) = {
        let conn = state.db.get()?;
        let row: Option<(Option<String>, String, String, Option<String>, i64)> = conn
            .query_row(
                "SELECT uploaded_by, image_path, thumb_path, live_video_path, created_at
                 FROM media_assets WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((owner, img, thumb, vid, created_at)) = row else {
            return Err(AppError::not_found(
                "MEDIA_NOT_FOUND",
                "Media asset not found",
            ));
        };
        principal.require_delete_permission(owner.as_deref(), created_at, "media asset")?;
        conn.execute("DELETE FROM media_assets WHERE id = ?1", params![id])?;
        record_audit_log(
            &conn,
            &principal,
            "media.delete",
            "media",
            Some(&id),
            "删除媒体资产",
        );
        (img, thumb, vid)
    };

    remove_file(&state, Some(&img_path)).await;
    remove_file(&state, Some(&thumb_path)).await;
    remove_file(&state, vid_path.as_deref()).await;

    Ok(Json(serde_json::json!({ "ok": true })))
}
