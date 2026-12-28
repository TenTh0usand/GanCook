use crate::auth::{
    build_clear_all_session_cookies, build_session_cookie, extract_client_ip, hash_pin,
    is_valid_pin, sign_session_jwt, verify_pin, SessionUser, UserSummary,
};
use crate::db::{get_family_settings, seed_default_schedules, set_setting};
use crate::error::{AppError, AppResult};
use crate::media::process_standard_image;
use crate::state::AppState;
use crate::storage::{put_file, remove_file};
use crate::time_util::now_sec;
use axum::body::Bytes;
use axum::extract::{FromRequest, Multipart, Request, State};
use axum::http::header::{CONTENT_TYPE, SET_COOKIE};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupInput {
    pub family_name: Option<String>,
    pub name: String,
    pub pin: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginInput {
    pub name: String,
    pub pin: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterInput {
    pub name: String,
    pub pin: String,
    pub join_code: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordInput {
    pub old_pin: String,
    pub new_pin: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserResponse {
    pub user: UserSummary,
}

#[derive(Serialize)]
pub struct OkResponse {
    pub ok: bool,
}

fn validate_member_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    let len = trimmed.chars().count();
    if len == 0 || len > 12 {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Name must be between 1 and 12 characters",
        ));
    }
    Ok(trimmed.to_string())
}

pub async fn setup(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<SetupInput>,
) -> AppResult<Response> {
    let name = validate_member_name(&input.name)?;
    if !is_valid_pin(&input.pin) {
        return Err(AppError::bad_request(
            "INVALID_PIN",
            "PIN must be exactly 6 digits",
        ));
    }
    let family_name = input
        .family_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(20).collect::<String>())
        .unwrap_or_else(|| "我家".to_string());

    let pw_hash = hash_pin(&input.pin)?;
    let user_id = Uuid::new_v4().to_string();
    let now = now_sec();

    let user = {
        let mut conn = state.db.get()?;
        let existing: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?;
        if existing > 0 {
            return Err(AppError::conflict(
                "ALREADY_SETUP",
                "Family is already initialized",
            ));
        }

        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO users (id, name, password_hash, avatar_path, is_admin, created_at)
             VALUES (?1, ?2, ?3, NULL, 1, ?4)",
            params![user_id, name, pw_hash, now],
        )?;
        set_setting(&tx, "familyName", &family_name)?;
        set_setting(&tx, "registrationOpen", "1")?;
        set_setting(&tx, "joinCode", "")?;
        seed_default_schedules(&tx)?;
        tx.commit()?;

        UserSummary {
            id: user_id,
            name,
            avatar_path: None,
            is_admin: true,
        }
    };

    let jwt = sign_session_jwt(&user, &state.config.auth_secret)?;
    let cookie_val = build_session_cookie(jwt, state.config.cookie_secure, &headers);
    let mut resp = Json(UserResponse { user }).into_response();
    resp.headers_mut().append(SET_COOKIE, cookie_val);
    Ok(resp)
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<LoginInput>,
) -> AppResult<Response> {
    let name = input.name.trim();
    if name.is_empty() || input.pin.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_INPUT",
            "Name and PIN are required",
        ));
    }
    let ip = extract_client_ip(&headers);
    if state.rate_limiter.check_locked(name, &ip) {
        return Err(AppError::rate_limited(
            "RATE_LIMITED",
            "Too many failed login attempts; please try again in 5 minutes",
        ));
    }

    let row: Option<(UserSummary, String)> = {
        let conn = state.db.get()?;
        conn.query_row(
            "SELECT id, name, avatar_path, is_admin, password_hash FROM users WHERE name = ?1",
            params![name],
            |r| {
                Ok((
                    UserSummary {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        avatar_path: r.get(2)?,
                        is_admin: r.get::<_, i64>(3)? != 0,
                    },
                    r.get::<_, String>(4)?,
                ))
            },
        )
        .optional()?
    };

    let Some((user, pw_hash)) = row else {
        state.rate_limiter.record_failure(name, &ip);
        return Err(AppError::unauthorized(
            "INVALID_CREDENTIALS",
            "Invalid name or PIN",
        ));
    };

    if !verify_pin(&input.pin, &pw_hash) {
        state.rate_limiter.record_failure(name, &ip);
        return Err(AppError::unauthorized(
            "INVALID_CREDENTIALS",
            "Invalid name or PIN",
        ));
    }

    state.rate_limiter.clear(name, &ip);
    let jwt = sign_session_jwt(&user, &state.config.auth_secret)?;
    let cookie_val = build_session_cookie(jwt, state.config.cookie_secure, &headers);
    let mut resp = Json(UserResponse { user }).into_response();
    resp.headers_mut().append(SET_COOKIE, cookie_val);
    Ok(resp)
}

pub async fn register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<RegisterInput>,
) -> AppResult<Response> {
    let name = validate_member_name(&input.name)?;
    if !is_valid_pin(&input.pin) {
        return Err(AppError::bad_request(
            "INVALID_PIN",
            "PIN must be exactly 6 digits",
        ));
    }

    let pw_hash = hash_pin(&input.pin)?;
    let user_id = Uuid::new_v4().to_string();
    let now = now_sec();

    let user = {
        let conn = state.db.get()?;
        let count: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?;
        if count == 0 {
            return Err(AppError::bad_request(
                "SETUP_REQUIRED",
                "Use initial setup first",
            ));
        }
        let settings = get_family_settings(&conn, &state.config.default_tz)?;
        if !settings.registration_open {
            return Err(AppError::forbidden(
                "REGISTRATION_CLOSED",
                "Registration is currently closed",
            ));
        }
        if !settings.join_code.is_empty()
            && input.join_code.as_deref().unwrap_or("").trim() != settings.join_code
        {
            return Err(AppError::forbidden(
                "INVALID_JOIN_CODE",
                "Invalid family join code",
            ));
        }

        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE name = ?1)",
            params![name],
            |r| r.get(0),
        )?;
        if exists {
            return Err(AppError::conflict(
                "NAME_TAKEN",
                "That member name is already taken",
            ));
        }

        conn.execute(
            "INSERT INTO users (id, name, password_hash, avatar_path, is_admin, created_at)
             VALUES (?1, ?2, ?3, NULL, 0, ?4)",
            params![user_id, name, pw_hash, now],
        )?;

        UserSummary {
            id: user_id,
            name,
            avatar_path: None,
            is_admin: false,
        }
    };

    let jwt = sign_session_jwt(&user, &state.config.auth_secret)?;
    let cookie_val = build_session_cookie(jwt, state.config.cookie_secure, &headers);
    let mut resp = Json(UserResponse { user }).into_response();
    resp.headers_mut().append(SET_COOKIE, cookie_val);
    Ok(resp)
}

pub async fn logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let mut resp = Json(OkResponse { ok: true }).into_response();
    for clear in build_clear_all_session_cookies(state.config.cookie_secure, &headers) {
        resp.headers_mut().append(SET_COOKIE, clear);
    }
    resp
}

pub async fn change_password(
    State(state): State<Arc<AppState>>,
    SessionUser(me): SessionUser,
    Json(input): Json<ChangePasswordInput>,
) -> AppResult<Json<OkResponse>> {
    if !is_valid_pin(&input.new_pin) {
        return Err(AppError::bad_request(
            "INVALID_PIN",
            "New PIN must be exactly 6 digits",
        ));
    }

    let current_hash: String = {
        let conn = state.db.get()?;
        conn.query_row(
            "SELECT password_hash FROM users WHERE id = ?1",
            params![me.id],
            |r| r.get(0),
        )?
    };
    if !verify_pin(&input.old_pin, &current_hash) {
        return Err(AppError::bad_request(
            "WRONG_OLD_PIN",
            "Current PIN is incorrect",
        ));
    }

    let new_hash = hash_pin(&input.new_pin)?;
    {
        let conn = state.db.get()?;
        conn.execute(
            "UPDATE users SET password_hash = ?1 WHERE id = ?2",
            params![new_hash, me.id],
        )?;
    }

    Ok(Json(OkResponse { ok: true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateMeJson {
    name: Option<String>,
    remove_avatar: Option<bool>,
}

pub async fn update_me(
    State(state): State<Arc<AppState>>,
    SessionUser(me): SessionUser,
    req: Request,
) -> AppResult<Response> {
    let headers = req.headers().clone();
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut new_name: Option<String> = None;
    let mut avatar_bytes: Option<Vec<u8>> = None;
    let mut remove_avatar = false;

    if content_type.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, &state)
            .await
            .map_err(|_| AppError::bad_request("BAD_MULTIPART", "Invalid multipart payload"))?;
        while let Some(field) = mp.next_field().await? {
            let fname = field.name().unwrap_or("").to_string();
            match fname.as_str() {
                "name" => {
                    let t = field.text().await?;
                    if !t.trim().is_empty() {
                        new_name = Some(t);
                    }
                }
                "removeAvatar" => {
                    let t = field.text().await?;
                    remove_avatar = t == "1" || t.eq_ignore_ascii_case("true");
                }
                "avatar" | "file" => {
                    let data = field.bytes().await?;
                    if !data.is_empty() {
                        avatar_bytes = Some(data.to_vec());
                    }
                }
                _ => {}
            }
        }
    } else {
        let bytes = Bytes::from_request(req, &state)
            .await
            .map_err(|_| AppError::bad_request("INVALID_BODY", "Unable to read request body"))?;
        if !bytes.is_empty() {
            let parsed: UpdateMeJson = serde_json::from_slice(&bytes)?;
            new_name = parsed.name;
            remove_avatar = parsed.remove_avatar.unwrap_or(false);
        }
    }

    let final_name = match new_name {
        Some(n) => validate_member_name(&n)?,
        None => me.name.clone(),
    };

    let old_avatar = me.avatar_path.clone();
    let mut new_avatar_path = old_avatar.clone();
    let mut avatar_changed = false;

    if let Some(raw_img) = avatar_bytes {
        let processed = process_standard_image(&raw_img)?;
        let filename = format!("{}.webp", Uuid::new_v4());
        let saved = put_file(&state, "avatars", &filename, processed, "image/webp").await?;
        new_avatar_path = Some(saved);
        avatar_changed = true;
    } else if remove_avatar {
        new_avatar_path = None;
        avatar_changed = true;
    }

    let update_res: AppResult<UserSummary> = (|| {
        let conn = state.db.get()?;
        if final_name != me.name {
            let conflict: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE name = ?1 AND id != ?2)",
                params![final_name, me.id],
                |r| r.get(0),
            )?;
            if conflict {
                return Err(AppError::conflict(
                    "NAME_TAKEN",
                    "That member name is already taken",
                ));
            }
        }
        conn.execute(
            "UPDATE users SET name = ?1, avatar_path = ?2 WHERE id = ?3",
            params![final_name, new_avatar_path, me.id],
        )?;
        Ok(UserSummary {
            id: me.id.clone(),
            name: final_name,
            avatar_path: new_avatar_path.clone(),
            is_admin: me.is_admin,
        })
    })();

    let updated_user = match update_res {
        Ok(u) => u,
        Err(e) => {
            if avatar_changed && new_avatar_path != old_avatar {
                remove_file(&state, new_avatar_path.as_deref()).await;
            }
            return Err(e);
        }
    };

    if avatar_changed && old_avatar != new_avatar_path {
        remove_file(&state, old_avatar.as_deref()).await;
    }

    let jwt = sign_session_jwt(&updated_user, &state.config.auth_secret)?;
    let cookie_val = build_session_cookie(jwt, state.config.cookie_secure, &headers);
    let mut resp = Json(UserResponse { user: updated_user }).into_response();
    resp.headers_mut().append(SET_COOKIE, cookie_val);
    Ok(resp)
}
