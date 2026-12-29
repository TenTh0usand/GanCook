use crate::config::CookieSecureMode;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::time_util::now_sec;
use axum::body::Body;
use axum::extract::FromRequestParts;
use axum::http::header::{HeaderName, AUTHORIZATION, CONTENT_TYPE, COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use cookie::{Cookie, SameSite};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;

pub const SESSION_COOKIE_NAME: &str = "gancook_session";
pub const SESSION_HTTP_COOKIE_NAME: &str = "gancook_session_http";
pub const SESSION_MAX_AGE_SECS: i64 = 30 * 24 * 3600;
const MAX_LOGIN_FAILS: u32 = 20;
const LOCK_WINDOW_SECS: u64 = 5 * 60;

pub const TOKEN_RATE_LIMIT_MAX_REQ: usize = 60;
pub const TOKEN_RATE_LIMIT_WINDOW_SECS: u64 = 60;
pub const OWN_RECENT_WINDOW_SECS: i64 = 86400;

pub const PRESET_READONLY_SCOPES: &[&str] = &["read:all"];

pub const PRESET_RECORDER_SCOPES: &[&str] = &[
    "read:all",
    "write:prep",
    "write:photos",
    "write:media",
    "write:orders",
    "write:duties",
    "write:outing",
    "write:reviews",
    "write:dishes:create",
    "write:prep_menu",
    "write:drinks",
    "write:journals",
    "write:meals:create",
    "delete:own_recent",
];

pub const PRESET_MANAGER_SCOPES: &[&str] = &[
    "read:all",
    "write:prep",
    "write:photos",
    "write:media",
    "write:orders",
    "write:duties",
    "write:outing",
    "write:reviews",
    "write:dishes:create",
    "write:prep_menu",
    "write:drinks",
    "write:journals",
    "write:meals:create",
    "delete:own_recent",
    "write:dishes:edit",
    "write:meals:manage",
];

pub const ALL_ALLOWED_SCOPES: &[&str] = &[
    "read:all",
    "read:meals",
    "read:menu",
    "read:prep",
    "read:stats",
    "read:drinks",
    "read:journals",
    "write:prep",
    "write:photos",
    "write:media",
    "write:orders",
    "write:duties",
    "write:outing",
    "write:reviews",
    "write:dishes:create",
    "write:dishes:edit",
    "write:prep_menu",
    "write:drinks",
    "write:journals",
    "write:meals:create",
    "write:meals:manage",
    "delete:own_recent",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPresetDef {
    pub id: &'static str,
    pub scopes: Vec<&'static str>,
}

pub fn official_presets() -> Vec<TokenPresetDef> {
    vec![
        TokenPresetDef {
            id: "readonly",
            scopes: PRESET_READONLY_SCOPES.to_vec(),
        },
        TokenPresetDef {
            id: "recorder",
            scopes: PRESET_RECORDER_SCOPES.to_vec(),
        },
        TokenPresetDef {
            id: "manager",
            scopes: PRESET_MANAGER_SCOPES.to_vec(),
        },
    ]
}

/// Resolve requested `(preset, custom_scopes, legacy_scope)` into `(normalized_preset, scopes, legacy_scope_col)`.
pub fn resolve_preset_and_scopes(
    preset: Option<&str>,
    custom_scopes: Option<&[String]>,
    legacy_scope: Option<&str>,
) -> AppResult<(String, Vec<String>, String)> {
    let to_vec = |slice: &[&str]| -> Vec<String> { slice.iter().map(|s| (*s).to_string()).collect() };

    if let Some(p) = preset.map(str::trim).filter(|s| !s.is_empty()) {
        match p {
            "readonly" => return Ok(("readonly".to_string(), to_vec(PRESET_READONLY_SCOPES), "read".to_string())),
            "recorder" => return Ok(("recorder".to_string(), to_vec(PRESET_RECORDER_SCOPES), "read_write".to_string())),
            "manager" => return Ok(("manager".to_string(), to_vec(PRESET_MANAGER_SCOPES), "read_write".to_string())),
            "custom" => {
                let requested = custom_scopes.unwrap_or(&[]);
                let req_set: HashSet<&str> = requested.iter().map(|s| s.trim()).collect();
                let filtered: Vec<String> = ALL_ALLOWED_SCOPES
                    .iter()
                    .copied()
                    .filter(|s| req_set.contains(*s))
                    .map(|s| s.to_string())
                    .collect();
                if filtered.is_empty() {
                    return Err(AppError::bad_request(
                        "INVALID_SCOPES",
                        "At least one valid non-admin scope is required",
                    ));
                }
                let legacy = if filtered.iter().all(|s| s.starts_with("read:")) {
                    "read".to_string()
                } else {
                    "read_write".to_string()
                };
                return Ok(("custom".to_string(), filtered, legacy));
            }
            _ => {
                return Err(AppError::bad_request(
                    "INVALID_PRESET",
                    "Preset must be readonly, recorder, manager, or custom",
                ));
            }
        }
    }

    if let Some(requested) = custom_scopes {
        if !requested.is_empty() {
            let req_set: HashSet<&str> = requested.iter().map(|s| s.trim()).collect();
            let filtered: Vec<String> = ALL_ALLOWED_SCOPES
                .iter()
                .copied()
                .filter(|s| req_set.contains(*s))
                .map(|s| s.to_string())
                .collect();
            if filtered.is_empty() {
                return Err(AppError::bad_request(
                    "INVALID_SCOPES",
                    "At least one valid non-admin scope is required",
                ));
            }
            let legacy = if filtered.iter().all(|s| s.starts_with("read:")) {
                "read".to_string()
            } else {
                "read_write".to_string()
            };
            return Ok(("custom".to_string(), filtered, legacy));
        }
    }

    match legacy_scope.map(str::trim) {
        Some("read") => Ok(("readonly".to_string(), to_vec(PRESET_READONLY_SCOPES), "read".to_string())),
        _ => Ok(("recorder".to_string(), to_vec(PRESET_RECORDER_SCOPES), "read_write".to_string())),
    }
}

/// Parse stored `scopes` JSON with legacy fallback (`read` -> `readonly`, `read_write` -> `recorder`).
pub fn parse_token_scopes(scopes_json: Option<&str>, legacy_scope: &str) -> Vec<String> {
    if let Some(raw) = scopes_json.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(arr) = serde_json::from_str::<Vec<String>>(raw) {
            let filtered: Vec<String> = arr
                .into_iter()
                .filter(|s| ALL_ALLOWED_SCOPES.contains(&s.as_str()))
                .collect();
            if !filtered.is_empty() {
                return filtered;
            }
        }
    }
    if legacy_scope == "read" {
        PRESET_READONLY_SCOPES
            .iter()
            .map(|s| (*s).to_string())
            .collect()
    } else {
        PRESET_RECORDER_SCOPES
            .iter()
            .map(|s| (*s).to_string())
            .collect()
    }
}

pub fn infer_token_preset(
    preset_col: Option<&str>,
    scopes_json: Option<&str>,
    legacy_scope: &str,
) -> String {
    let has_scopes = scopes_json.map(str::trim).is_some_and(|s| !s.is_empty());
    if !has_scopes {
        return if legacy_scope == "read" {
            "readonly".to_string()
        } else {
            "recorder".to_string()
        };
    }
    match preset_col.map(str::trim) {
        Some(p @ ("readonly" | "recorder" | "manager" | "custom")) => p.to_string(),
        _ => "custom".to_string(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserSummary {
    pub id: String,
    pub name: String,
    pub avatar_path: Option<String>,
    pub is_admin: bool,
}

#[derive(Debug, Clone)]
pub struct AuthPrincipal {
    pub user: UserSummary,
    pub token_id: Option<String>,
    pub token_name: Option<String>,
    /// `None` means an interactive browser Web Session Cookie; `Some(...)` means an API Bearer token.
    pub scopes: Option<HashSet<String>>,
}

impl AuthPrincipal {
    pub fn is_token(&self) -> bool {
        self.scopes.is_some()
    }

    pub fn is_session(&self) -> bool {
        self.scopes.is_none()
    }

    pub fn has_scope(&self, scope: &str) -> bool {
        let Some(ref scopes) = self.scopes else {
            return true;
        };
        if scopes.contains(scope) {
            return true;
        }
        if scope.starts_with("read:") && scopes.contains("read:all") {
            return true;
        }
        false
    }

    pub fn has_any_read_scope(&self) -> bool {
        let Some(ref scopes) = self.scopes else {
            return true;
        };
        scopes.contains("read:all") || scopes.iter().any(|s| s.starts_with("read:"))
    }

    pub fn require_scope(&self, scope: &str) -> AppResult<()> {
        if self.has_scope(scope) {
            Ok(())
        } else {
            Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                format!("API token lacks required scope '{scope}'"),
            ))
        }
    }

    pub fn require_any_scope(&self, candidates: &[&str]) -> AppResult<()> {
        if self.is_session() || candidates.iter().any(|s| self.has_scope(s)) {
            Ok(())
        } else {
            Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                format!("API token lacks required scope ({})", candidates.join(" or ")),
            ))
        }
    }

    pub fn require_any_read(&self) -> AppResult<()> {
        if self.has_any_read_scope() {
            Ok(())
        } else {
            Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                "API token lacks any read scope",
            ))
        }
    }

    /// Enforce `delete:own_recent` (same owner + <= 24h) for API tokens,
    /// or normal OwnerOrAdmin rules for interactive Web Session Cookies.
    pub fn require_delete_permission(
        &self,
        owner_id: Option<&str>,
        created_at: i64,
        resource_label: &str,
    ) -> AppResult<()> {
        if self.is_session() {
            if !self.user.is_admin && owner_id != Some(self.user.id.as_str()) {
                return Err(AppError::forbidden(
                    "FORBIDDEN",
                    format!("Only owner or admin can delete this {resource_label}"),
                ));
            }
            return Ok(());
        }

        if !self.has_scope("delete:own_recent") {
            return Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                "API token lacks required scope 'delete:own_recent'",
            ));
        }
        if owner_id != Some(self.user.id.as_str()) {
            return Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                format!("API token can only delete your own {resource_label}"),
            ));
        }
        let cutoff = now_sec() - OWN_RECENT_WINDOW_SECS;
        if created_at < cutoff {
            return Err(AppError::forbidden(
                "TOKEN_SCOPE_DENIED",
                format!(
                    "API token can only delete {resource_label} created within the last 24 hours"
                ),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionClaims {
    pub user_id: String,
    pub name: String,
    pub is_admin: bool,
    pub iat: usize,
    pub exp: usize,
}

pub fn hash_pin(pin: &str) -> AppResult<String> {
    bcrypt::hash(pin, 10).map_err(|e| AppError::internal(format!("bcrypt hash failed: {e}")))
}

pub fn verify_pin(pin: &str, hash: &str) -> bool {
    bcrypt::verify(pin, hash).unwrap_or(false)
}

pub fn is_valid_pin(pin: &str) -> bool {
    pin.len() == 6 && pin.bytes().all(|b| b.is_ascii_digit())
}

pub fn sign_session_jwt(user: &UserSummary, secret: &str) -> AppResult<String> {
    let now = now_sec() as usize;
    let claims = SessionClaims {
        user_id: user.id.clone(),
        name: user.name.clone(),
        is_admin: user.is_admin,
        iat: now,
        exp: now + SESSION_MAX_AGE_SECS as usize,
    };
    encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| AppError::internal(format!("JWT sign failed: {e}")))
}

pub fn verify_session_jwt(token: &str, secret: &str) -> Option<SessionClaims> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    decode::<SessionClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .ok()
    .map(|d| d.claims)
}

/// Detect whether the incoming request arrived over HTTPS, handling:
/// - `COOKIE_SECURE=true|false|auto`
/// - `X-Forwarded-Proto: https`
/// - `Forwarded: ...;proto=https`
/// - `CF-Visitor: {"scheme":"https"}` (Cloudflare Flexible SSL behind OpenResty!)
pub fn should_set_secure_cookie(mode: CookieSecureMode, headers: &HeaderMap) -> bool {
    match mode {
        CookieSecureMode::Always => return true,
        CookieSecureMode::Never => return false,
        CookieSecureMode::Auto => {}
    }

    if let Some(xfp) = headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xfp.split(',').next() {
            if first.trim().eq_ignore_ascii_case("https") {
                return true;
            }
        }
    }

    if let Some(fwd) = headers.get("forwarded").and_then(|v| v.to_str().ok()) {
        let lower = fwd.to_ascii_lowercase();
        if lower.contains("proto=https") || lower.contains("proto=\"https\"") {
            return true;
        }
    }

    if let Some(cf) = headers.get("cf-visitor").and_then(|v| v.to_str().ok()) {
        let lower = cf.to_ascii_lowercase();
        if lower.contains("\"https\"") || lower.contains(":\"https\"") || lower.contains("https") {
            return true;
        }
    }

    false
}

pub fn build_session_cookie(
    token: String,
    mode: CookieSecureMode,
    headers: &HeaderMap,
) -> HeaderValue {
    let secure = should_set_secure_cookie(mode, headers);
    // Use a separate cookie name on plain HTTP so Chrome's RFC 6265bis
    // "Leave Secure Cookies Alone" rule never rejects login after a domain
    // switches from HTTPS back to HTTP (e.g. toggling Cloudflare proxy off).
    let cookie_name = if secure {
        SESSION_COOKIE_NAME
    } else {
        SESSION_HTTP_COOKIE_NAME
    };
    let cookie = Cookie::build((cookie_name, token))
        .http_only(true)
        .same_site(SameSite::Lax)
        .path("/")
        .max_age(cookie::time::Duration::seconds(SESSION_MAX_AGE_SECS))
        .secure(secure)
        .build();
    HeaderValue::from_str(&cookie.to_string()).expect("valid session cookie header")
}

pub fn build_clear_session_cookie(mode: CookieSecureMode, headers: &HeaderMap) -> HeaderValue {
    let secure = should_set_secure_cookie(mode, headers);
    let cookie_name = if secure {
        SESSION_COOKIE_NAME
    } else {
        SESSION_HTTP_COOKIE_NAME
    };
    let cookie = Cookie::build((cookie_name, ""))
        .http_only(true)
        .same_site(SameSite::Lax)
        .path("/")
        .max_age(cookie::time::Duration::seconds(0))
        .secure(secure)
        .build();
    HeaderValue::from_str(&cookie.to_string()).expect("valid clear cookie header")
}

pub fn build_clear_all_session_cookies(
    mode: CookieSecureMode,
    headers: &HeaderMap,
) -> Vec<HeaderValue> {
    let secure = should_set_secure_cookie(mode, headers);
    let mut out = Vec::with_capacity(2);
    if secure {
        let c1 = Cookie::build((SESSION_COOKIE_NAME, ""))
            .http_only(true)
            .same_site(SameSite::Lax)
            .path("/")
            .max_age(cookie::time::Duration::seconds(0))
            .secure(true)
            .build();
        out.push(HeaderValue::from_str(&c1.to_string()).expect("valid clear cookie"));
    }
    let c2 = Cookie::build((SESSION_HTTP_COOKIE_NAME, ""))
        .http_only(true)
        .same_site(SameSite::Lax)
        .path("/")
        .max_age(cookie::time::Duration::seconds(0))
        .secure(false)
        .build();
    out.push(HeaderValue::from_str(&c2.to_string()).expect("valid clear cookie"));
    out
}

pub fn extract_client_ip(headers: &HeaderMap) -> String {
    if let Some(v) = headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()) {
        let s = v.trim();
        if !s.is_empty() {
            return s.to_string();
        }
    }
    if let Some(v) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
        let s = v.trim();
        if !s.is_empty() {
            return s.to_string();
        }
    }
    if let Some(v) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = v.split(',').next() {
            let s = first.trim();
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    "unknown".to_string()
}

pub fn generate_api_token() -> (String, String, String) {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let raw = format!("gc_{}", URL_SAFE_NO_PAD.encode(bytes));
    let hash = sha256_hex(&raw);
    let prefix: String = raw.chars().take(12).collect();
    (raw, hash, prefix)
}

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn extract_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    for val in headers.get_all(COOKIE) {
        if let Ok(s) = val.to_str() {
            for part in s.split(';') {
                if let Ok(c) = Cookie::parse(part.trim()) {
                    if c.name() == name {
                        return Some(c.value().to_string());
                    }
                }
            }
        }
    }
    None
}

pub fn extract_bearer(headers: &HeaderMap) -> Option<String> {
    let auth = headers.get(AUTHORIZATION)?.to_str().ok()?;
    let trimmed = auth.trim();
    if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
        let tok = trimmed[7..].trim();
        if !tok.is_empty() {
            return Some(tok.to_string());
        }
    }
    None
}

pub fn load_user_by_id(conn: &Connection, id: &str) -> AppResult<Option<UserSummary>> {
    let row = conn
        .query_row(
            "SELECT id, name, avatar_path, is_admin FROM users WHERE id = ?1",
            params![id],
            |r| {
                Ok(UserSummary {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    avatar_path: r.get(2)?,
                    is_admin: r.get::<_, i64>(3)? != 0,
                })
            },
        )
        .optional()?;
    Ok(row)
}

pub fn list_members(conn: &Connection) -> AppResult<Vec<UserSummary>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, avatar_path, is_admin FROM users ORDER BY created_at ASC, name ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(UserSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                avatar_path: r.get(2)?,
                is_admin: r.get::<_, i64>(3)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn resolve_request_principal(
    state: &AppState,
    headers: &HeaderMap,
) -> AppResult<Option<AuthPrincipal>> {
    let conn = state.db.get()?;

    // 1. Bearer API token (`Authorization: Bearer gc_...`)
    if let Some(bearer) = extract_bearer(headers) {
        let hash = sha256_hex(&bearer);
        let tok = conn
            .query_row(
                "SELECT t.id, t.name, t.scope, t.scopes, t.expires_at, t.revoked_at,
                        u.id, u.name, u.avatar_path, u.is_admin
                 FROM api_tokens t
                 INNER JOIN users u ON u.id = t.user_id
                 WHERE t.token_hash = ?1",
                params![hash],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<i64>>(4)?,
                        r.get::<_, Option<i64>>(5)?,
                        UserSummary {
                            id: r.get(6)?,
                            name: r.get(7)?,
                            avatar_path: r.get(8)?,
                            is_admin: r.get::<_, i64>(9)? != 0,
                        },
                    ))
                },
            )
            .optional()?;

        if let Some((token_id, token_name, legacy_scope, scopes_json, expires_at, revoked_at, user)) =
            tok
        {
            if revoked_at.is_some() {
                return Ok(None);
            }
            let now = now_sec();
            if let Some(exp) = expires_at {
                if exp <= now {
                    return Err(AppError::unauthorized(
                        "TOKEN_EXPIRED",
                        "This API token has expired",
                    ));
                }
            }
            state.token_rate_limiter.check_and_record(&token_id)?;
            let scopes_vec = parse_token_scopes(scopes_json.as_deref(), &legacy_scope);
            let scopes_set: HashSet<String> = scopes_vec.into_iter().collect();
            let _ = conn.execute(
                "UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2",
                params![now, token_id],
            );
            return Ok(Some(AuthPrincipal {
                user,
                token_id: Some(token_id),
                token_name: Some(token_name),
                scopes: Some(scopes_set),
            }));
        }

        // Explicitly reject unknown `gc_` tokens instead of falling back to cookies.
        if bearer.starts_with("gc_") {
            return Ok(None);
        }
    }

    // 2. HttpOnly JWT session cookie (check HTTPS cookie first, then HTTP fallback cookie)
    for cookie_name in [SESSION_COOKIE_NAME, SESSION_HTTP_COOKIE_NAME] {
        if let Some(jwt) = extract_cookie(headers, cookie_name) {
            if let Some(claims) = verify_session_jwt(&jwt, &state.config.auth_secret) {
                if let Some(user) = load_user_by_id(&conn, &claims.user_id)? {
                    return Ok(Some(AuthPrincipal {
                        user,
                        token_id: None,
                        token_name: None,
                        scopes: None,
                    }));
                }
            }
        }
    }

    Ok(None)
}

pub fn resolve_request_user(
    state: &AppState,
    headers: &HeaderMap,
    method: &Method,
) -> AppResult<Option<UserSummary>> {
    match resolve_request_principal(state, headers)? {
        Some(p) => {
            if p.is_token()
                && method != Method::GET
                && method != Method::HEAD
                && p.scopes
                    .as_ref()
                    .is_some_and(|s| s.iter().all(|sc| sc.starts_with("read:")))
            {
                return Err(AppError::forbidden(
                    "TOKEN_SCOPE_DENIED",
                    "This API token has read-only scope",
                ));
            }
            Ok(Some(p.user))
        }
        None => Ok(None),
    }
}

// ── Extractors ──

#[derive(Debug, Clone)]
pub struct ScopedAuth(pub AuthPrincipal);

#[derive(Debug, Clone)]
pub struct OptionalScopedAuth(pub Option<AuthPrincipal>);

/// Hard red-line extractor: rejects ANY API Bearer token with `403 SESSION_REQUIRED`.
#[derive(Debug, Clone)]
pub struct SessionUser(pub UserSummary);

/// Hard red-line extractor: rejects ANY API Bearer token with `403 SESSION_REQUIRED`,
/// then enforces `is_admin`.
#[derive(Debug, Clone)]
pub struct SessionAdmin(pub UserSummary);

#[derive(Debug, Clone)]
pub struct AuthUser(pub UserSummary);

#[derive(Debug, Clone)]
pub struct OptionalAuthUser(pub Option<UserSummary>);

#[derive(Debug, Clone)]
pub struct AdminUser(pub UserSummary);

impl FromRequestParts<Arc<AppState>> for ScopedAuth {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_principal(state, &parts.headers)? {
            Some(principal) => Ok(ScopedAuth(principal)),
            None => Err(AppError::unauthorized("UNAUTHORIZED", "Login required")),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for OptionalScopedAuth {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_principal(state, &parts.headers) {
            Ok(opt) => Ok(OptionalScopedAuth(opt)),
            Err(_) => Ok(OptionalScopedAuth(None)),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for SessionUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_principal(state, &parts.headers)? {
            Some(p) if p.is_token() => Err(AppError::forbidden(
                "SESSION_REQUIRED",
                "This action requires an interactive browser session and cannot be called with an API token",
            )),
            Some(p) => Ok(SessionUser(p.user)),
            None => Err(AppError::unauthorized("UNAUTHORIZED", "Login required")),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for SessionAdmin {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_principal(state, &parts.headers)? {
            Some(p) if p.is_token() => Err(AppError::forbidden(
                "SESSION_REQUIRED",
                "This action requires an interactive browser session and cannot be called with an API token",
            )),
            Some(p) if p.user.is_admin => Ok(SessionAdmin(p.user)),
            Some(_) => Err(AppError::forbidden("FORBIDDEN", "Admin permission required")),
            None => Err(AppError::unauthorized("UNAUTHORIZED", "Login required")),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_user(state, &parts.headers, &parts.method)? {
            Some(user) => Ok(AuthUser(user)),
            None => Err(AppError::unauthorized("UNAUTHORIZED", "Login required")),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for OptionalAuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_user(state, &parts.headers, &parts.method) {
            Ok(opt) => Ok(OptionalAuthUser(opt)),
            Err(_) => Ok(OptionalAuthUser(None)),
        }
    }
}

impl FromRequestParts<Arc<AppState>> for AdminUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        match resolve_request_user(state, &parts.headers, &parts.method)? {
            Some(user) if user.is_admin => Ok(AdminUser(user)),
            Some(_) => Err(AppError::forbidden("FORBIDDEN", "Admin permission required")),
            None => Err(AppError::unauthorized("UNAUTHORIZED", "Login required")),
        }
    }
}

// ── Idempotency-Key & Audit Logging Helpers ──

pub fn extract_idempotency_key(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get("idempotency-key")?.to_str().ok()?;
    normalize_idempotency_key(raw)
}

pub fn normalize_idempotency_key(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(128).collect())
}

pub fn check_idempotency(
    conn: &Connection,
    key: &str,
    user_id: &str,
) -> AppResult<Option<(u16, String)>> {
    let row = conn
        .query_row(
            "SELECT status_code, response_body FROM idempotency_keys WHERE key = ?1 AND user_id = ?2",
            params![key, user_id],
            |r| Ok((r.get::<_, i64>(0)? as u16, r.get::<_, String>(1)?)),
        )
        .optional()?;
    Ok(row)
}

pub fn save_idempotency(
    conn: &Connection,
    key: &str,
    principal: &AuthPrincipal,
    method: &str,
    path: &str,
    status_code: u16,
    response_body: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO idempotency_keys (key, user_id, token_id, method, path, status_code, response_body, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            key,
            principal.user.id,
            principal.token_id,
            method,
            path,
            status_code as i64,
            response_body,
            now_sec()
        ],
    )?;
    Ok(())
}

pub fn idempotent_json_response(status_code: u16, body: String, replayed: bool) -> Response {
    let status = StatusCode::from_u16(status_code).unwrap_or(StatusCode::OK);
    let mut resp = Response::new(Body::from(body));
    *resp.status_mut() = status;
    resp.headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    if replayed {
        resp.headers_mut().insert(
            HeaderName::from_static("x-idempotency-replayed"),
            HeaderValue::from_static("true"),
        );
    }
    resp
}

pub fn record_audit_log(
    conn: &Connection,
    principal: &AuthPrincipal,
    action: &str,
    resource_type: &str,
    resource_id: Option<&str>,
    summary: &str,
) {
    if !principal.is_token() {
        return;
    }
    let clean_summary: String = summary.trim().chars().take(200).collect();
    let _ = conn.execute(
        "INSERT INTO agent_audit_logs (id, user_id, token_id, token_name, action, resource_type, resource_id, summary, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'ok', ?9)",
        params![
            Uuid::new_v4().to_string(),
            principal.user.id,
            principal.token_id,
            principal.token_name,
            action,
            resource_type,
            resource_id,
            clean_summary,
            now_sec()
        ],
    );
}

// ── Rate Limiters ──

/// In-memory rate limiter keyed by `(normalized_name, client_ip)`: 20 failures / 5 minutes.
pub struct LoginRateLimiter {
    entries: Mutex<HashMap<(String, String), (u32, Instant)>>,
}

impl LoginRateLimiter {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }

    pub fn check_locked(&self, name: &str, ip: &str) -> bool {
        let key = (name.trim().to_lowercase(), ip.to_string());
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let window = Duration::from_secs(LOCK_WINDOW_SECS);
        if let Some((count, first_at)) = map.get(&key).copied() {
            if now.duration_since(first_at) > window {
                map.remove(&key);
                false
            } else {
                count >= MAX_LOGIN_FAILS
            }
        } else {
            false
        }
    }

    pub fn record_failure(&self, name: &str, ip: &str) {
        let key = (name.trim().to_lowercase(), ip.to_string());
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let window = Duration::from_secs(LOCK_WINDOW_SECS);
        if map.len() > 2048 {
            map.retain(|_, (_, ts)| now.duration_since(*ts) <= window);
        }
        match map.get_mut(&key) {
            Some((count, first_at)) if now.duration_since(*first_at) <= window => {
                *count = count.saturating_add(1);
            }
            _ => {
                map.insert(key, (1, now));
            }
        }
    }

    pub fn clear(&self, name: &str, ip: &str) {
        let key = (name.trim().to_lowercase(), ip.to_string());
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&key);
    }
}

/// Per-`token_id` in-memory sliding window rate limiter: 60 requests / minute.
pub struct TokenRateLimiter {
    entries: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl TokenRateLimiter {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }

    pub fn check_and_record(&self, token_id: &str) -> AppResult<()> {
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let window = Duration::from_secs(TOKEN_RATE_LIMIT_WINDOW_SECS);
        if map.len() > 2048 {
            map.retain(|_, q| {
                while let Some(&front) = q.front() {
                    if now.duration_since(front) > window {
                        q.pop_front();
                    } else {
                        break;
                    }
                }
                !q.is_empty()
            });
        }
        let queue = map.entry(token_id.to_string()).or_default();
        while let Some(&front) = queue.front() {
            if now.duration_since(front) > window {
                queue.pop_front();
            } else {
                break;
            }
        }
        if queue.len() >= TOKEN_RATE_LIMIT_MAX_REQ {
            return Err(AppError::rate_limited(
                "RATE_LIMITED",
                "API token rate limit exceeded (60 requests per minute)",
            ));
        }
        queue.push_back(now);
        Ok(())
    }
}
