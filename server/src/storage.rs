use crate::db::{get_setting, set_setting};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use bytes::Bytes;
use chrono::Utc;
use hmac::{Hmac, Mac};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use rand::RngCore;
use reqwest::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE, HOST};
use reqwest::{Method, Url};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::SeekFrom;
use std::path::{Component, Path, PathBuf};
use std::time::Instant;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

type HmacSha256 = Hmac<Sha256>;

pub const K_DRIVER: &str = "storage.driver";
pub const K_S3: &str = "storage.s3";
pub const K_SECRET: &str = "storage.s3.secret";

/// RFC 3986 unreserved characters are NOT percent-encoded for AWS SigV4 path segments.
const AWS_URI_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct S3Config {
    pub provider: String,
    pub account_id: String,
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key_id: String,
    pub public_base: String,
    pub prefix: String,
    /// Optional incoming plaintext secret accepted from UI payloads; never serialized out.
    #[serde(default, skip_serializing)]
    pub secret_access_key: Option<String>,
    /// Populated on read-only overview responses for UI convenience; never persisted to `storage.s3`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_secret: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_tail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSettings {
    pub driver: String,
    pub s3: S3Config,
    pub has_secret: bool,
    pub secret_tail: String,
}

#[derive(Debug, Clone)]
pub struct LiveS3 {
    pub config: S3Config,
    pub secret: String,
    pub base_url: String,
    pub region_resolved: String,
}

#[derive(Debug)]
pub enum ServedFile {
    File {
        body: Vec<u8>,
        content_type: String,
        total_len: u64,
        /// `Some((start, end))` inclusive byte range for `206 Partial Content`.
        range: Option<(u64, u64)>,
    },
    RangeNotSatisfiable {
        total_len: u64,
    },
    Redirect {
        url: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParsedRange {
    None,
    Satisfiable(u64, u64),
    Unsatisfiable,
}

/// Parse single HTTP `Range: bytes=...` header against `total_len`.
pub fn parse_byte_range(header: Option<&str>, total_len: u64) -> ParsedRange {
    let Some(raw) = header.map(str::trim).filter(|s| !s.is_empty()) else {
        return ParsedRange::None;
    };
    let Some(spec) = raw
        .strip_prefix("bytes=")
        .or_else(|| raw.strip_prefix("BYTES="))
    else {
        return ParsedRange::None;
    };
    // Only single range; if multi-range, ignore range and serve 200.
    let first = spec.split(',').next().unwrap_or("").trim();
    if spec.contains(',') {
        return ParsedRange::None;
    }
    if total_len == 0 {
        return ParsedRange::Unsatisfiable;
    }
    let Some((start_str, end_str)) = first.split_once('-') else {
        return ParsedRange::Unsatisfiable;
    };
    let start_s = start_str.trim();
    let end_s = end_str.trim();

    if start_s.is_empty() {
        // Suffix range: bytes=-N
        let Ok(suffix) = end_s.parse::<u64>() else {
            return ParsedRange::Unsatisfiable;
        };
        if suffix == 0 {
            return ParsedRange::Unsatisfiable;
        }
        let start = total_len.saturating_sub(suffix);
        return ParsedRange::Satisfiable(start, total_len - 1);
    }

    let Ok(start) = start_s.parse::<u64>() else {
        return ParsedRange::Unsatisfiable;
    };
    if start >= total_len {
        return ParsedRange::Unsatisfiable;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        let Ok(parsed_end) = end_s.parse::<u64>() else {
            return ParsedRange::Unsatisfiable;
        };
        if parsed_end < start {
            return ParsedRange::Unsatisfiable;
        }
        parsed_end.min(total_len - 1)
    };
    ParsedRange::Satisfiable(start, end)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageTestResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub latency_ms: u64,
}

pub fn normalize_s3(mut c: S3Config) -> S3Config {
    c.provider = if c.provider.trim() == "s3" {
        "s3".to_string()
    } else {
        "r2".to_string()
    };
    c.account_id = c.account_id.trim().to_string();
    c.endpoint = c.endpoint.trim().trim_end_matches('/').to_string();
    c.region = c.region.trim().to_string();
    c.bucket = c.bucket.trim().to_string();
    c.access_key_id = c.access_key_id.trim().to_string();

    let pb = c.public_base.trim().trim_end_matches('/').to_string();
    c.public_base = if pb.is_empty() {
        String::new()
    } else if pb.starts_with("http://") || pb.starts_with("https://") {
        pb
    } else {
        format!("https://{pb}")
    };

    let mut prefix = c.prefix.trim().trim_start_matches('/').to_string();
    if !prefix.is_empty() && !prefix.ends_with('/') {
        prefix.push('/');
    }
    c.prefix = prefix;
    c.secret_access_key = None;
    c.has_secret = None;
    c.secret_tail = None;
    c
}

fn derive_storage_key(auth_secret: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(format!("gancook-storage:{auth_secret}").as_bytes());
    hasher.finalize().into()
}

/// 100% byte-compatible with legacy Node.js `lib/storage.ts`:
/// `base64(iv_12B) + "." + base64(tag_16B) + "." + base64(ciphertext)`
pub fn encrypt_secret(plain: &str, auth_secret: &str) -> AppResult<String> {
    let key = derive_storage_key(auth_secret);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| AppError::internal("Invalid AES-256-GCM key"))?;
    let mut iv = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut iv);
    let nonce = Nonce::from_slice(&iv);
    let ct_with_tag = cipher
        .encrypt(nonce, plain.as_bytes())
        .map_err(|_| AppError::internal("AES-256-GCM encryption failed"))?;
    if ct_with_tag.len() < 16 {
        return Err(AppError::internal("Unexpected ciphertext length"));
    }
    let split = ct_with_tag.len() - 16;
    let ciphertext = &ct_with_tag[..split];
    let tag = &ct_with_tag[split..];
    Ok(format!(
        "{}.{}.{}",
        BASE64_STD.encode(iv),
        BASE64_STD.encode(tag),
        BASE64_STD.encode(ciphertext),
    ))
}

pub fn decrypt_secret(blob: Option<&str>, auth_secret: &str) -> String {
    let Some(blob) = blob else {
        return String::new();
    };
    let parts: Vec<&str> = blob.split('.').collect();
    if parts.len() != 3 {
        return String::new();
    }
    let Ok(iv) = BASE64_STD.decode(parts[0]) else {
        return String::new();
    };
    let Ok(tag) = BASE64_STD.decode(parts[1]) else {
        return String::new();
    };
    let Ok(ct) = BASE64_STD.decode(parts[2]) else {
        return String::new();
    };
    if iv.len() != 12 || tag.len() != 16 {
        return String::new();
    }
    let key = derive_storage_key(auth_secret);
    let Ok(cipher) = Aes256Gcm::new_from_slice(&key) else {
        return String::new();
    };
    let mut combined = Vec::with_capacity(ct.len() + tag.len());
    combined.extend_from_slice(&ct);
    combined.extend_from_slice(&tag);
    match cipher.decrypt(Nonce::from_slice(&iv), combined.as_slice()) {
        Ok(plain) => String::from_utf8(plain).unwrap_or_default(),
        Err(_) => String::new(),
    }
}

pub fn get_storage_settings(conn: &Connection, auth_secret: &str) -> AppResult<StorageSettings> {
    let raw_s3 = get_setting(conn, K_S3)?;
    let parsed: S3Config = raw_s3
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| S3Config {
            provider: "r2".to_string(),
            ..Default::default()
        });
    let mut s3 = normalize_s3(parsed);
    let driver = match get_setting(conn, K_DRIVER)?.as_deref() {
        Some("s3") => "s3".to_string(),
        _ => "local".to_string(),
    };
    let secret = decrypt_secret(get_setting(conn, K_SECRET)?.as_deref(), auth_secret);
    let has_secret = !secret.is_empty();
    let secret_tail = if has_secret {
        let chars: Vec<char> = secret.chars().collect();
        let start = chars.len().saturating_sub(4);
        chars[start..].iter().collect()
    } else {
        String::new()
    };
    s3.has_secret = Some(has_secret);
    s3.secret_tail = if has_secret {
        Some(secret_tail.clone())
    } else {
        None
    };
    Ok(StorageSettings {
        driver,
        s3,
        has_secret,
        secret_tail,
    })
}

pub fn saved_secret(conn: &Connection, auth_secret: &str) -> AppResult<String> {
    Ok(decrypt_secret(
        get_setting(conn, K_SECRET)?.as_deref(),
        auth_secret,
    ))
}

pub fn save_storage_settings(
    conn: &Connection,
    auth_secret: &str,
    driver: &str,
    s3: S3Config,
    secret: Option<&str>,
) -> AppResult<()> {
    let driver_clean = if driver == "s3" { "s3" } else { "local" };
    let normalized = normalize_s3(s3);
    set_setting(conn, K_DRIVER, driver_clean)?;
    set_setting(conn, K_S3, &serde_json::to_string(&normalized)?)?;
    if let Some(sec) = secret {
        let trimmed = sec.trim();
        if !trimmed.is_empty() {
            set_setting(conn, K_SECRET, &encrypt_secret(trimmed, auth_secret)?)?;
        }
    }
    Ok(())
}

pub fn build_live_s3(c: S3Config, secret: String) -> Option<LiveS3> {
    let n = normalize_s3(c);
    let base_url = if n.provider == "r2" {
        if n.account_id.is_empty() {
            String::new()
        } else {
            format!("https://{}.r2.cloudflarestorage.com", n.account_id)
        }
    } else {
        n.endpoint.clone()
    };
    if base_url.is_empty() || n.bucket.is_empty() || n.access_key_id.is_empty() || secret.is_empty()
    {
        return None;
    }
    let region_resolved = if n.provider == "r2" {
        "auto".to_string()
    } else if n.region.is_empty() {
        "us-east-1".to_string()
    } else {
        n.region.clone()
    };
    Some(LiveS3 {
        config: n,
        secret,
        base_url,
        region_resolved,
    })
}

fn load_live_s3(conn: &Connection, auth_secret: &str) -> AppResult<(String, Option<LiveS3>)> {
    let driver = match get_setting(conn, K_DRIVER)?.as_deref() {
        Some("s3") => "s3".to_string(),
        _ => "local".to_string(),
    };
    let raw_s3 = get_setting(conn, K_S3)?;
    let parsed: S3Config = raw_s3
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let secret = decrypt_secret(get_setting(conn, K_SECRET)?.as_deref(), auth_secret);
    Ok((driver, build_live_s3(parsed, secret)))
}

pub fn encode_s3_path(key: &str) -> String {
    key.split('/')
        .map(|seg| utf8_percent_encode(seg, AWS_URI_ENCODE_SET).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

pub fn object_url(c: &LiveS3, key: &str) -> String {
    let bucket_enc = utf8_percent_encode(&c.config.bucket, AWS_URI_ENCODE_SET);
    let full_key = format!("{}{}", c.config.prefix, key);
    format!("{}/{}/{}", c.base_url, bucket_enc, encode_s3_path(&full_key))
}

#[derive(Debug, Clone)]
pub struct SigV4Headers {
    pub host: String,
    pub amz_date: String,
    pub payload_hash: String,
    pub authorization: String,
    pub canonical_request: String,
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("HMAC can take key of any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex_bytes(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

pub fn sign_s3_request(
    method: &str,
    url_str: &str,
    payload: &[u8],
    access_key: &str,
    secret_key: &str,
    region: &str,
    amz_date: &str,
) -> AppResult<SigV4Headers> {
    let parsed = Url::parse(url_str)
        .map_err(|e| AppError::bad_request("INVALID_S3_URL", format!("Invalid S3 URL: {e}")))?;
    let host_only = parsed
        .host_str()
        .ok_or_else(|| AppError::bad_request("INVALID_S3_URL", "Missing S3 host"))?;
    let host = match parsed.port() {
        Some(p) => format!("{host_only}:{p}"),
        None => host_only.to_string(),
    };

    let canonical_uri = if parsed.path().is_empty() {
        "/".to_string()
    } else {
        parsed.path().to_string()
    };
    let canonical_query = parsed.query().unwrap_or("");
    let payload_hash = sha256_hex_bytes(payload);
    let date_stamp = &amz_date[..8];

    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical_headers = format!(
        "host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    );
    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );

    let credential_scope = format!("{date_stamp}/{region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex_bytes(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(format!("AWS4{secret_key}").as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    Ok(SigV4Headers {
        host,
        amz_date: amz_date.to_string(),
        payload_hash,
        authorization,
        canonical_request,
    })
}

async fn s3_put(
    http: &reqwest::Client,
    live: &LiveS3,
    key: &str,
    body: Vec<u8>,
    content_type: &str,
) -> Result<(), String> {
    let url = object_url(live, key);
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let content_len = body.len();
    let sig = sign_s3_request(
        "PUT",
        &url,
        &body,
        &live.config.access_key_id,
        &live.secret,
        &live.region_resolved,
        &amz_date,
    )
    .map_err(|e| e.message)?;

    // Explicit Content-Length + Bytes body (NEVER chunked — avoids Cloudflare R2 411 MissingContentLength!).
    let resp = http
        .request(Method::PUT, &url)
        .header(HOST, sig.host)
        .header("x-amz-date", sig.amz_date)
        .header("x-amz-content-sha256", sig.payload_hash)
        .header(AUTHORIZATION, sig.authorization)
        .header(CONTENT_TYPE, content_type)
        .header(CONTENT_LENGTH, content_len.to_string())
        .header(CACHE_CONTROL, "public, max-age=31536000, immutable")
        .body(Bytes::from(body))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        let snippet: String = text.chars().take(200).collect();
        return Err(format!("S3 PUT {status}: {snippet}"));
    }
    Ok(())
}

async fn s3_get(
    http: &reqwest::Client,
    live: &LiveS3,
    key: &str,
) -> Result<(Vec<u8>, Option<String>), String> {
    let (body, ct, _, _) = s3_get_with_range(http, live, key, None).await?;
    Ok((body, ct))
}

async fn s3_get_with_range(
    http: &reqwest::Client,
    live: &LiveS3,
    key: &str,
    range_header: Option<&str>,
) -> Result<(Vec<u8>, Option<String>, Option<(u64, u64, u64)>, bool), String> {
    let url = object_url(live, key);
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let sig = sign_s3_request(
        "GET",
        &url,
        &[],
        &live.config.access_key_id,
        &live.secret,
        &live.region_resolved,
        &amz_date,
    )
    .map_err(|e| e.message)?;

    let mut req = http
        .request(Method::GET, &url)
        .header(HOST, sig.host)
        .header("x-amz-date", sig.amz_date)
        .header("x-amz-content-sha256", sig.payload_hash)
        .header(AUTHORIZATION, sig.authorization);

    if let Some(r) = range_header {
        req = req.header("Range", r);
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    if status.as_u16() == 416 {
        let total = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.rsplit('/').next())
            .and_then(|n| n.parse::<u64>().ok())
            .unwrap_or(0);
        return Ok((Vec::new(), None, Some((0, 0, total)), true));
    }
    if !status.is_success() {
        return Err(format!("HTTP {}", status));
    }
    let ct = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let content_range = if status.as_u16() == 206 {
        resp.headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_range_header)
    } else {
        None
    };
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
    Ok((bytes, ct, content_range, false))
}

fn parse_content_range_header(val: &str) -> Option<(u64, u64, u64)> {
    let rest = val.trim().strip_prefix("bytes ")?;
    let (span, total_s) = rest.split_once('/')?;
    let (start_s, end_s) = span.split_once('-')?;
    Some((
        start_s.trim().parse().ok()?,
        end_s.trim().parse().ok()?,
        total_s.trim().parse().ok()?,
    ))
}

async fn s3_delete(http: &reqwest::Client, live: &LiveS3, key: &str) -> Result<(), String> {
    let url = object_url(live, key);
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let sig = sign_s3_request(
        "DELETE",
        &url,
        &[],
        &live.config.access_key_id,
        &live.secret,
        &live.region_resolved,
        &amz_date,
    )
    .map_err(|e| e.message)?;

    let resp = http
        .request(Method::DELETE, &url)
        .header(HOST, sig.host)
        .header("x-amz-date", sig.amz_date)
        .header("x-amz-content-sha256", sig.payload_hash)
        .header(AUTHORIZATION, sig.authorization)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() && resp.status().as_u16() != 404 {
        return Err(format!("HTTP {}", resp.status()));
    }
    Ok(())
}

/// Resolve a relative upload path safely inside `upload_dir` (blocks traversal, backslashes, NUL).
pub fn resolve_upload_path(upload_dir: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.contains('\0') || rel.contains('\\') || rel.starts_with('/') {
        return None;
    }
    let rel_path = Path::new(rel);
    let mut clean = PathBuf::new();
    for comp in rel_path.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        return None;
    }
    Some(upload_dir.join(clean))
}

pub async fn put_file(
    state: &AppState,
    subdir: &str,
    filename: &str,
    body: Vec<u8>,
    content_type: &str,
) -> AppResult<String> {
    let key = format!("{subdir}/{filename}");
    let (driver, live) = {
        let conn = state.db.get()?;
        load_live_s3(&conn, &state.config.auth_secret)?
    };
    if driver == "s3" {
        if let Some(live) = live {
            s3_put(&state.http, &live, &key, body, content_type)
                .await
                .map_err(|e| AppError::internal(format!("Storage upload failed: {e}")))?;
            return Ok(format!("s3/{key}"));
        }
    }

    let dir = state.config.upload_dir.join(subdir);
    tokio::fs::create_dir_all(&dir).await?;
    tokio::fs::write(dir.join(filename), body).await?;
    Ok(key)
}

/// Fault-tolerant delete for local disk or S3/R2 object.
pub async fn remove_file(state: &AppState, rel: Option<&str>) {
    let Some(rel) = rel else { return };
    if rel.is_empty() {
        return;
    }
    if let Some(s3_key) = rel.strip_prefix("s3/") {
        let live = state
            .db
            .get()
            .ok()
            .and_then(|c| load_live_s3(&c, &state.config.auth_secret).ok())
            .and_then(|(_, l)| l);
        if let Some(live) = live {
            let _ = s3_delete(&state.http, &live, s3_key).await;
        }
        return;
    }
    if let Some(abs) = resolve_upload_path(&state.config.upload_dir, rel) {
        let _ = tokio::fs::remove_file(abs).await;
    }
}

pub async fn serve_file(
    state: &AppState,
    rel: &str,
    fallback_mime: &str,
    range_header: Option<&str>,
) -> AppResult<Option<ServedFile>> {
    if let Some(s3_key) = rel.strip_prefix("s3/") {
        // Fast path: if a public CDN/custom domain is configured (e.g. Cloudflare R2 publicBase),
        // redirect directly without requiring the S3 secret key (preserves media display immediately
        // after importing a backup before the admin re-enters the secret key for new uploads).
        let (public_redirect, live) = {
            let conn = state.db.get()?;
            let raw_s3 = get_setting(&conn, K_S3)?;
            let parsed: S3Config = raw_s3
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();
            let norm = normalize_s3(parsed.clone());
            if !norm.public_base.is_empty() {
                let full_key = format!("{}{}", norm.prefix, s3_key);
                let url = format!("{}/{}", norm.public_base, encode_s3_path(&full_key));
                (Some(url), None)
            } else {
                let secret = decrypt_secret(
                    get_setting(&conn, K_SECRET)?.as_deref(),
                    &state.config.auth_secret,
                );
                (None, build_live_s3(parsed, secret))
            }
        };
        if let Some(url) = public_redirect {
            return Ok(Some(ServedFile::Redirect { url }));
        }
        let Some(live) = live else {
            return Ok(None);
        };
        return match s3_get_with_range(&state.http, &live, s3_key, range_header).await {
            Ok((_, _, cr, true)) => {
                let total_len = cr.map(|(_, _, tot)| tot).unwrap_or(0);
                Ok(Some(ServedFile::RangeNotSatisfiable { total_len }))
            }
            Ok((body, ct, cr, false)) => {
                let (total_len, range) = match cr {
                    Some((s, e, tot)) => (tot, Some((s, e))),
                    None => (body.len() as u64, None),
                };
                Ok(Some(ServedFile::File {
                    body,
                    content_type: ct.unwrap_or_else(|| fallback_mime.to_string()),
                    total_len,
                    range,
                }))
            }
            Err(_) => Ok(None),
        };
    }

    let Some(abs) = resolve_upload_path(&state.config.upload_dir, rel) else {
        return Ok(None);
    };
    let mut file = match tokio::fs::File::open(abs).await {
        Ok(f) => f,
        Err(_) => return Ok(None),
    };
    let total_len = match file.metadata().await {
        Ok(m) => m.len(),
        Err(_) => return Ok(None),
    };

    match parse_byte_range(range_header, total_len) {
        ParsedRange::Unsatisfiable => Ok(Some(ServedFile::RangeNotSatisfiable { total_len })),
        ParsedRange::Satisfiable(start, end) => {
            let take_len = end - start + 1;
            file.seek(SeekFrom::Start(start)).await?;
            let mut body = Vec::with_capacity(take_len.min(4 * 1024 * 1024) as usize);
            file.take(take_len).read_to_end(&mut body).await?;
            Ok(Some(ServedFile::File {
                body,
                content_type: fallback_mime.to_string(),
                total_len,
                range: Some((start, end)),
            }))
        }
        ParsedRange::None => {
            let mut body = Vec::with_capacity(total_len.min(4 * 1024 * 1024) as usize);
            file.read_to_end(&mut body).await?;
            Ok(Some(ServedFile::File {
                body,
                content_type: fallback_mime.to_string(),
                total_len,
                range: None,
            }))
        }
    }
}

/// 300KB 4-step self-test: PUT (explicit Content-Length) -> GET verify exact 300KB -> Public URL check -> DELETE cleanup.
pub async fn test_s3(
    http: &reqwest::Client,
    config: S3Config,
    secret: String,
) -> StorageTestResult {
    let start = Instant::now();
    let Some(live) = build_live_s3(config, secret) else {
        return StorageTestResult {
            ok: false,
            step: Some("config"),
            message: Some("Incomplete S3/R2 configuration".to_string()),
            latency_ms: start.elapsed().as_millis() as u64,
        };
    };

    let key = format!(".gancook-test/{}.txt", Utc::now().timestamp_millis());
    let pattern = b"gancook storage test ";
    let target_len = 300 * 1024;
    let mut payload = Vec::with_capacity(target_len);
    while payload.len() < target_len {
        let take = (target_len - payload.len()).min(pattern.len());
        payload.extend_from_slice(&pattern[..take]);
    }

    if let Err(e) = s3_put(http, &live, &key, payload.clone(), "text/plain").await {
        return StorageTestResult {
            ok: false,
            step: Some("put"),
            message: Some(e),
            latency_ms: start.elapsed().as_millis() as u64,
        };
    }

    match s3_get(http, &live, &key).await {
        Ok((bytes, _)) if bytes.len() == target_len => {}
        Ok((bytes, _)) => {
            let _ = s3_delete(http, &live, &key).await;
            return StorageTestResult {
                ok: false,
                step: Some("get"),
                message: Some(format!(
                    "Expected {target_len} bytes, got {}",
                    bytes.len()
                )),
                latency_ms: start.elapsed().as_millis() as u64,
            };
        }
        Err(e) => {
            let _ = s3_delete(http, &live, &key).await;
            return StorageTestResult {
                ok: false,
                step: Some("get"),
                message: Some(e),
                latency_ms: start.elapsed().as_millis() as u64,
            };
        }
    }

    if !live.config.public_base.is_empty() {
        let full_key = format!("{}{}", live.config.prefix, key);
        let pub_url = format!("{}/{}", live.config.public_base, encode_s3_path(&full_key));
        match http.get(&pub_url).send().await {
            Ok(resp) if resp.status().is_success() => {}
            Ok(resp) => {
                let _ = s3_delete(http, &live, &key).await;
                return StorageTestResult {
                    ok: false,
                    step: Some("public"),
                    message: Some(format!("HTTP {}", resp.status())),
                    latency_ms: start.elapsed().as_millis() as u64,
                };
            }
            Err(e) => {
                let _ = s3_delete(http, &live, &key).await;
                return StorageTestResult {
                    ok: false,
                    step: Some("public"),
                    message: Some(e.to_string()),
                    latency_ms: start.elapsed().as_millis() as u64,
                };
            }
        }
    }

    if let Err(e) = s3_delete(http, &live, &key).await {
        return StorageTestResult {
            ok: false,
            step: Some("delete"),
            message: Some(e),
            latency_ms: start.elapsed().as_millis() as u64,
        };
    }

    StorageTestResult {
        ok: true,
        step: None,
        message: None,
        latency_ms: start.elapsed().as_millis() as u64,
    }
}
