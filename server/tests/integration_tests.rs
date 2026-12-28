use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use gancook_server::auth::should_set_secure_cookie;
use gancook_server::build_app;
use gancook_server::config::{AppConfig, CookieSecureMode};
use gancook_server::db::init_db;
use gancook_server::routes::meals::elect_cover;
use gancook_server::scheduler::tick_at;
use gancook_server::seed::seed_demo_if_empty;
use gancook_server::state::AppState;
use gancook_server::storage::{decrypt_secret, encrypt_secret, sign_s3_request};
use gancook_server::time_util::now_sec;
use http_body_util::BodyExt;
use image::{ImageBuffer, Rgb};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::io::Cursor;
use std::sync::Arc;
use tempfile::TempDir;
use tower::ServiceExt;

fn test_state() -> (TempDir, Arc<AppState>) {
    let tmp = TempDir::new().expect("tempdir");
    let cfg = AppConfig::for_test(tmp.path().to_path_buf()).expect("config");
    let pool = init_db(&cfg.db_path).expect("init_db");
    let state = Arc::new(AppState::new(cfg, pool));
    (tmp, state)
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, HeaderMap, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(COOKIE, c);
    }
    if let Some(b) = bearer {
        builder = builder.header(AUTHORIZATION, format!("Bearer {b}"));
    }
    let req = if let Some(v) = body {
        builder
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&v).unwrap()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or_else(|_| {
        json!({ "_raw": String::from_utf8_lossy(&bytes).to_string() })
    });
    (status, headers, json)
}

fn extract_session_cookie(headers: &HeaderMap) -> String {
    let sc = headers
        .get(SET_COOKIE)
        .expect("Set-Cookie header present")
        .to_str()
        .unwrap();
    sc.split(';').next().unwrap().to_string()
}

fn make_tiny_png() -> Vec<u8> {
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(24, 16, |x, y| Rgb([(x * 10) as u8, (y * 12) as u8, 180]));
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
    buf.into_inner()
}

fn build_multipart_body(
    boundary: &str,
    text_fields: &[(&str, &str)],
    file_field: Option<(&str, &str, Option<&str>, &[u8])>,
) -> Vec<u8> {
    let mut body = Vec::new();
    for (k, v) in text_fields {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes(),
        );
    }
    if let Some((field_name, filename, content_type, data)) = file_field {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!(
                "Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\n"
            )
            .as_bytes(),
        );
        if let Some(ct) = content_type {
            body.extend_from_slice(format!("Content-Type: {ct}\r\n").as_bytes());
        }
        body.extend_from_slice(b"\r\n");
        body.extend_from_slice(data);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

// ── Test 1: Legacy v0.8.2 DB auto-backup & additive migration ──

#[test]
fn legacy_db_migration_and_autobackup() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("app.db");

    // Create a minimal legacy 0000 database (pre-0006 columns missing!)
    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC);
            INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES ('h0', 1), ('h1', 2);
            CREATE TABLE users (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                avatar_path TEXT,
                is_admin INTEGER DEFAULT 0 NOT NULL,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT);
            CREATE TABLE dishes (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                description TEXT,
                image_path TEXT,
                tags TEXT DEFAULT '[]',
                status TEXT DEFAULT 'active' NOT NULL,
                created_by TEXT,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE meal_schedules (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT DEFAULT '饭局' NOT NULL,
                meal_type TEXT NOT NULL,
                enabled INTEGER DEFAULT 1 NOT NULL,
                dining_time TEXT NOT NULL,
                create_lead_hours INTEGER DEFAULT 16 NOT NULL,
                deadline_lead_minutes INTEGER DEFAULT 120 NOT NULL,
                weekdays TEXT DEFAULT '[0,1,2,3,4,5,6]' NOT NULL,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE meals (
                id TEXT PRIMARY KEY NOT NULL,
                title TEXT,
                meal_type TEXT NOT NULL,
                date TEXT NOT NULL,
                dining_time INTEGER NOT NULL,
                order_deadline INTEGER NOT NULL,
                cook_id TEXT,
                status TEXT DEFAULT 'ordering' NOT NULL,
                is_auto INTEGER DEFAULT 0 NOT NULL,
                schedule_id TEXT,
                created_by TEXT,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE orders (
                id TEXT PRIMARY KEY NOT NULL,
                meal_id TEXT NOT NULL,
                dish_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                note TEXT,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE reviews (
                id TEXT PRIMARY KEY NOT NULL,
                meal_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                rating INTEGER NOT NULL,
                comment TEXT,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            INSERT INTO users (id, name, password_hash, is_admin) VALUES ('u1', '老爸', '$2b$10$legacyhashplaceholder000000000000000000000000000000000', 1);
            INSERT INTO dishes (id, name, tags) VALUES ('d1', '番茄鸡蛋汤', '["汤"]');
            INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, cook_id, status)
                VALUES ('m1', '旧饭局', 'dinner', '2026-01-01', 1767263400, 1767274200, 'u1', 'done');
            INSERT INTO reviews (id, meal_id, user_id, rating, comment) VALUES ('r1', 'm1', 'u1', 4, '不错');
            INSERT INTO meal_schedules (id, name, meal_type, dining_time) VALUES ('s1', '晚餐', 'dinner', '18:30');
            "#,
        )
        .unwrap();
    }

    let pool = init_db(&db_path).expect("migrate legacy db");
    let conn = pool.get().unwrap();

    // 1. Backup file `.pre-v2-*.bak` must exist
    let has_bak = std::fs::read_dir(tmp.path())
        .unwrap()
        .flatten()
        .any(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            n.starts_with("app.db.pre-v2-") && n.ends_with(".bak")
        });
    assert!(has_bak, "expected pre-v2 legacy backup file");

    // 2. Backfilled columns & default 19 categories & cook_id->meal_roles & score_x10
    let cat_count: i64 = conn
        .query_row("SELECT count(*) FROM dish_categories", [], |r| r.get(0))
        .unwrap();
    assert_eq!(cat_count, 19);

    let dish_cat: Option<String> = conn
        .query_row("SELECT category FROM dishes WHERE id = 'd1'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(dish_cat.as_deref(), Some("soup"));

    let score_x10: i64 = conn
        .query_row("SELECT score_x10 FROM reviews WHERE id = 'r1'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(score_x10, 40);

    let meal_kind: String = conn
        .query_row("SELECT kind FROM meals WHERE id = 'm1'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(meal_kind, "home");

    let role_cnt: i64 = conn
        .query_row(
            "SELECT count(*) FROM meal_roles WHERE user_id = 'u1' AND kind = 'cook' AND meal_id = 'm1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(role_cnt, 1);

    let dl_time: Option<String> = conn
        .query_row(
            "SELECT deadline_time FROM meal_schedules WHERE id = 's1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(dl_time.as_deref(), Some("21:30"));

    // 3. Additive Phase 1 tables & api_tokens columns exist
    let mut stmt = conn.prepare("PRAGMA table_info(api_tokens)").unwrap();
    let tok_cols: std::collections::HashSet<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(tok_cols.contains("scopes"));
    assert!(tok_cols.contains("preset"));
    assert!(tok_cols.contains("expires_at"));
    let idem_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='idempotency_keys')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let audit_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_audit_logs')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(idem_exists && audit_exists);
    drop(stmt);

    // 4. Re-opening does NOT create a second backup
    drop(conn);
    drop(pool);
    let _pool2 = init_db(&db_path).expect("idempotent re-open");
    let bak_count = std::fs::read_dir(tmp.path())
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("app.db.pre-v2-"))
        .count();
    assert_eq!(bak_count, 1);
}

// ── Test 2: Dynamic Secure Cookie Detection & AES-256-GCM + AWS SigV4 ──

#[test]
fn cookie_secure_crypto_and_sigv4() {
    // Plain HTTP -> false
    let plain = HeaderMap::new();
    assert!(!should_set_secure_cookie(CookieSecureMode::Auto, &plain));
    assert!(should_set_secure_cookie(CookieSecureMode::Always, &plain));
    assert!(!should_set_secure_cookie(CookieSecureMode::Never, &plain));

    // X-Forwarded-Proto: https -> true
    let mut xfp = HeaderMap::new();
    xfp.insert("x-forwarded-proto", HeaderValue::from_static("https, http"));
    assert!(should_set_secure_cookie(CookieSecureMode::Auto, &xfp));

    // OpenResty + Cloudflare Flexible SSL: X-Forwarded-Proto: http + CF-Visitor: {"scheme":"https"} -> true!
    let mut cf = HeaderMap::new();
    cf.insert("x-forwarded-proto", HeaderValue::from_static("http"));
    cf.insert(
        "cf-visitor",
        HeaderValue::from_static(r#"{"scheme":"https"}"#),
    );
    assert!(should_set_secure_cookie(CookieSecureMode::Auto, &cf));

    // Forwarded: proto=https -> true
    let mut fwd = HeaderMap::new();
    fwd.insert(
        "forwarded",
        HeaderValue::from_static("for=1.2.3.4;proto=https;host=gancook.10k.ren"),
    );
    assert!(should_set_secure_cookie(CookieSecureMode::Auto, &fwd));

    // AES-256-GCM Node-compatible 3-part format: b64(iv_12B).b64(tag_16B).b64(ciphertext)
    let auth_secret = "my-super-secret-auth-key";
    let plain_s3_secret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
    let enc = encrypt_secret(plain_s3_secret, auth_secret).unwrap();
    let parts: Vec<&str> = enc.split('.').collect();
    assert_eq!(parts.len(), 3);
    assert_eq!(BASE64_STD.decode(parts[0]).unwrap().len(), 12);
    assert_eq!(BASE64_STD.decode(parts[1]).unwrap().len(), 16);
    assert_eq!(decrypt_secret(Some(&enc), auth_secret), plain_s3_secret);
    assert_eq!(decrypt_secret(Some(&enc), "wrong-secret"), "");

    // AWS SigV4 canonical request & Authorization format
    let sig = sign_s3_request(
        "PUT",
        "https://acct123.r2.cloudflarestorage.com/my-bucket/photos/test.webp",
        b"hello-webp",
        "AKIAIOSFODNN7EXAMPLE",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        "auto",
        "20261228T120000Z",
    )
    .unwrap();
    assert_eq!(sig.host, "acct123.r2.cloudflarestorage.com");
    assert!(sig.canonical_request.starts_with("PUT\n/my-bucket/photos/test.webp\n\nhost:acct123.r2.cloudflarestorage.com\n"));
    assert!(sig.authorization.starts_with(
        "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261228/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
    ));
}

// ── Test 3: Full End-to-End REST API Integration Suite ──

#[tokio::test]
async fn full_rest_api_integration_flow() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    // 1. Health & Bootstrap before setup
    let (st, _, health) = send_json(&app, Method::GET, "/api/v1/health", None, None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(health["ok"], true);
    assert_eq!(health["engine"], "rust-axum");

    let (st, _, boot) = send_json(&app, Method::GET, "/api/v1/bootstrap", None, None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(boot["setupNeeded"], true);

    // SPA fallback works for non-API routes, returns JSON 404 for unknown /api/*
    let spa_resp = app
        .clone()
        .oneshot(Request::builder().uri("/dishes").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(spa_resp.status(), StatusCode::OK);
    let (api404_st, _, api404) =
        send_json(&app, Method::GET, "/api/v1/does-not-exist", None, None, None).await;
    assert_eq!(api404_st, StatusCode::NOT_FOUND);
    assert_eq!(api404["error"]["code"], "NOT_FOUND");
    let (post404_st, _, post404) =
        send_json(&app, Method::POST, "/api/v1/does-not-exist", None, None, Some(json!({}))).await;
    assert_eq!(post404_st, StatusCode::NOT_FOUND);
    assert_eq!(post404["error"]["code"], "NOT_FOUND");

    // 2. Setup Admin + verify CF-Visitor sets Secure cookie
    let setup_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/setup")
        .header(CONTENT_TYPE, "application/json")
        .header("x-forwarded-proto", "http")
        .header("cf-visitor", r#"{"scheme":"https"}"#)
        .body(Body::from(
            serde_json::to_vec(&json!({
                "familyName": "测试小家",
                "name": "老爸",
                "pin": "123456"
            }))
            .unwrap(),
        ))
        .unwrap();
    let setup_resp = app.clone().oneshot(setup_req).await.unwrap();
    assert_eq!(setup_resp.status(), StatusCode::OK);
    let sc_str = setup_resp
        .headers()
        .get(SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(sc_str.contains("Secure"), "CF-Visitor https must set Secure cookie: {sc_str}");
    assert!(sc_str.contains("HttpOnly"));
    let dad_cookie = extract_session_cookie(setup_resp.headers());

    // Register second member (妈妈)
    let (st, mom_headers, mom_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        None,
        Some(json!({ "name": "妈妈", "pin": "654321" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mom_id = mom_res["user"]["id"].as_str().unwrap().to_string();
    let mom_cookie = extract_session_cookie(&mom_headers);

    // Rate limiter test: 20 bad attempts from IP-A locks IP-A, NOT IP-B!
    for _ in 0..20 {
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/auth/login")
            .header(CONTENT_TYPE, "application/json")
            .header("x-real-ip", "10.0.0.1")
            .body(Body::from(
                serde_json::to_vec(&json!({ "name": "老爸", "pin": "000000" })).unwrap(),
            ))
            .unwrap();
        let r = app.clone().oneshot(req).await.unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    let locked_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header(CONTENT_TYPE, "application/json")
        .header("x-real-ip", "10.0.0.1")
        .body(Body::from(
            serde_json::to_vec(&json!({ "name": "老爸", "pin": "123456" })).unwrap(),
        ))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(locked_req).await.unwrap().status(),
        StatusCode::TOO_MANY_REQUESTS
    );
    let ip_b_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header(CONTENT_TYPE, "application/json")
        .header("x-real-ip", "10.0.0.2")
        .body(Body::from(
            serde_json::to_vec(&json!({ "name": "老爸", "pin": "123456" })).unwrap(),
        ))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(ip_b_req).await.unwrap().status(),
        StatusCode::OK
    );

    // 3. Create Agent Bearer Token (read_write + read) & Batch Import Dishes
    let (st, _, tok_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/admin/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "AI Chef Agent", "scope": "read_write" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rw_token = tok_res["token"].as_str().unwrap().to_string();
    assert!(rw_token.starts_with("gc_"));

    let (st, _, ro_tok_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/admin/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "ReadOnly Agent", "scope": "read" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let ro_token = ro_tok_res["token"].as_str().unwrap().to_string();

    // Read-only token rejected on POST
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes/batch",
        None,
        Some(&ro_token),
        Some(json!({ "dishes": [{ "name": "不可写" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Read-write token batch imports dishes with dedup
    let (st, _, batch_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes/batch",
        None,
        Some(&rw_token),
        Some(json!({
            "dishes": [
                { "name": "红烧肉", "category": "meat", "subcategory": "pork", "pinned": true, "tags": ["硬菜", "下饭"] },
                { "name": "番茄炒蛋", "category": "veg", "subcategory": "egg", "pinned": true },
                { "name": "红烧肉", "category": "meat" }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(batch_res["created"], 2);
    assert_eq!(batch_res["skipped"], 1);
    let dish1_id = batch_res["ids"][0].as_str().unwrap().to_string();
    let dish2_id = batch_res["ids"][1].as_str().unwrap().to_string();

    // 4. Create Meal + Order + Home⇄Outing Toggle Preserving Orders + Outing Save + Cook Toggle
    let tomorrow = gancook_server::time_util::add_days(
        &gancook_server::time_util::today_local("Asia/Shanghai"),
        1,
    )
    .unwrap();
    let (st, _, meal_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/meals",
        Some(&dad_cookie),
        None,
        Some(json!({
            "mealType": "dinner",
            "date": tomorrow,
            "diningTime": "18:30",
            "deadline": "21:30",
            "title": "集成测试晚宴"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let meal_id = meal_res["id"].as_str().unwrap().to_string();

    // Order dish1 & dish2 by dad, and dish2 by mom -> 3 order rows, 2 distinct people!
    let (st, _, o1) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/orders/toggle"),
        Some(&dad_cookie),
        None,
        Some(json!({ "dishId": dish1_id })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(o1["ordered"], true);

    let (st, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/orders/toggle"),
        Some(&dad_cookie),
        None,
        Some(json!({ "dishId": dish2_id })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/orders/toggle"),
        Some(&mom_cookie),
        None,
        Some(json!({ "dishId": dish2_id })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Switch Home -> Out -> Save Outing -> Switch back to Home -> Orders MUST still be intact!
    let (st, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/meals/{meal_id}/kind"),
        Some(&dad_cookie),
        None,
        Some(json!({ "kind": "out" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/meals/{meal_id}/outing"),
        Some(&dad_cookie),
        None,
        Some(json!({
            "venueName": "潮汕牛肉火锅",
            "category": "meal",
            "total": "¥268.5元",
            "headcount": 3,
            "companions": [mom_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, detail_out) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/meals/{meal_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail_out["meal"]["kind"], "out");
    assert_eq!(detail_out["meal"]["venueName"], "潮汕牛肉火锅");
    assert_eq!(detail_out["meal"]["totalCents"], 26850);
    assert_eq!(detail_out["meal"]["paidCents"], 26850); // defaulted to totalCents!
    assert_eq!(detail_out["meal"]["orderCount"], 2); // 2 distinct people, not 3 order rows!
    assert_eq!(detail_out["orders"].as_array().unwrap().len(), 2);

    // Schedule deadlineTime clear with explicit JSON null -> becomes SQL NULL!
    let (st, _, sched_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/admin/schedules",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "夜宵测试", "mealType": "late", "diningTime": "22:00", "deadlineTime": "01:30" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let sched_id = sched_res["id"].as_str().unwrap().to_string();
    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/admin/schedules/{sched_id}"),
        Some(&dad_cookie),
        None,
        Some(json!({ "deadlineTime": null })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _, ov) = send_json(
        &app,
        Method::GET,
        "/api/v1/admin/overview",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let found_sched = ov["schedules"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == sched_id)
        .unwrap();
    assert!(found_sched["deadlineTime"].is_null(), "explicit null must clear deadlineTime");

    // Toggle back to home
    let (st, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/meals/{meal_id}/kind"),
        Some(&dad_cookie),
        None,
        Some(json!({ "kind": "home" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Multi-cook toggle
    let (st, _, c1) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/cook-toggle"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(c1["isCook"], true);

    // 5. Photo upload with EMPTY MIME (Mobile Chrome compat!) + Cover Vote + Tiebreak + Auth check on /api/uploads
    let png_bytes = make_tiny_png();
    let boundary = "----GanCookBoundary123";
    let mp1 = build_multipart_body(
        boundary,
        &[("source", "meal")],
        Some(("file", "photo1.png", None, &png_bytes)), // NO Content-Type header!
    );
    let req1 = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/meals/{meal_id}/photos"))
        .header(COOKIE, &dad_cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(mp1))
        .unwrap();
    let resp1 = app.clone().oneshot(req1).await.unwrap();
    assert_eq!(resp1.status(), StatusCode::CREATED);
    let p1_json: Value =
        serde_json::from_slice(&resp1.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let _p1_id = p1_json["photo"]["id"].as_str().unwrap().to_string();
    let p1_path = p1_json["photo"]["path"].as_str().unwrap().to_string();
    let p1_thumb = p1_json["photo"]["thumbPath"].as_str().unwrap().to_string();
    assert!(p1_path.starts_with("photos/") && p1_path.ends_with(".webp"));

    // Verify /api/uploads/photos/... requires auth (401 without cookie, 200 with cookie)
    let unauth_img = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/uploads/{p1_path}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth_img.status(), StatusCode::UNAUTHORIZED);

    let auth_img = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/uploads/{p1_path}"))
                .header(COOKIE, &dad_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(auth_img.status(), StatusCode::OK);

    // Upload second photo
    let mp2 = build_multipart_body(
        boundary,
        &[("source", "meal")],
        Some(("file", "photo2.png", Some("application/octet-stream"), &png_bytes)),
    );
    let req2 = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/meals/{meal_id}/photos"))
        .header(COOKIE, &mom_cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(mp2))
        .unwrap();
    let resp2 = app.clone().oneshot(req2).await.unwrap();
    assert_eq!(resp2.status(), StatusCode::CREATED);
    let p2_json: Value =
        serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let p2_id = p2_json["photo"]["id"].as_str().unwrap().to_string();

    // Vote p2 first, then p1 -> tiebreak unit check + API vote check
    let (st, _, v1) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/photo-vote"),
        Some(&dad_cookie),
        None,
        Some(json!({ "photoId": p2_id })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v1["coverPhotoId"], p2_id);

    // Direct cover tiebreak check: photo B reached 2 votes at t=100, photo A reached 2 votes at t=200 -> B wins!
    let elected = elect_cover(
        "meal-tie",
        &[
            ("A".to_string(), "tA".to_string()),
            ("B".to_string(), "tB".to_string()),
        ],
        &[
            ("B".to_string(), 50),
            ("B".to_string(), 100),
            ("A".to_string(), 120),
            ("A".to_string(), 200),
        ],
    );
    assert_eq!(elected.unwrap().0, "B");

    // 6. Mark Meal Done + Dual Simple & 6-Axis Scientific Reviews
    let (st, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/meals/{meal_id}/status"),
        Some(&dad_cookie),
        None,
        Some(json!({ "status": "done" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Dad submits 6-axis sci review without explicit scoreX10 -> auto-averaged!
    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/meals/{meal_id}/review"),
        Some(&dad_cookie),
        None,
        Some(json!({
            "mode": "sci",
            "dims": { "taste": 50, "texture": 40, "look": 45, "portion": 45, "value": 40, "experience": 50 },
            "comment": "六维测试满分体验"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Mom submits simple 4.5 star review
    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/meals/{meal_id}/review"),
        Some(&mom_cookie),
        None,
        Some(json!({ "mode": "simple", "scoreX10": 45, "comment": "香！" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, detail_done) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/meals/{meal_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail_done["reviews"].as_array().unwrap().len(), 2);
    assert_eq!(detail_done["myReview"]["scoreX10"], 45); // (50+40+45+45+40+50)/6 = 45
    assert_eq!(detail_done["avgDims"]["taste"], 50);

    // 7. Prep Ledger Auto-Role Link & Unlink
    let today = gancook_server::time_util::today_local("Asia/Shanghai");
    let (st, _, prep_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/prep",
        Some(&dad_cookie),
        None,
        Some(json!({
            "date": today,
            "slot": "lunch",
            "note": "早市买菜",
            "items": [
                { "name": "五花肉", "source": "bought", "qty": "1斤", "price": "26.5" },
                { "name": "番茄", "source": "fridge", "qty": "3个" }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let prep_id = prep_res["id"].as_str().unwrap().to_string();

    // Duties endpoint shows prep = true on today lunch
    let (st, _, duties) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/duties?date={today}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(duties["todaySlots"]["lunch"]["prep"], true);

    // Prep summary shows 2650 cents spent
    let (st, _, prep_page) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/prep?date={today}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(prep_page["daySpentCents"], 2650);

    // Delete prep log -> auto-removes prep_log duty!
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/prep/{prep_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, duties_after) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/duties?date={today}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(duties_after["todaySlots"]["lunch"]["prep"], false);

    // 8. Stats Endpoint (4-role totals & heatmaps)
    let (st, _, stats) = send_json(
        &app,
        Method::GET,
        "/api/v1/stats",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(stats["weeks"], 18);
    assert_eq!(stats["members"].as_array().unwrap().len(), 2);

    // 9. Backup Export (full & dishes) + Dishes Merge Import + Full Restore Round-Trip
    let exp_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/admin/export?kind=full")
                .header(COOKIE, &dad_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(exp_resp.status(), StatusCode::OK);
    let full_backup_bytes = exp_resp.into_body().collect().await.unwrap().to_bytes();
    let full_backup_json: Value = serde_json::from_slice(&full_backup_bytes).unwrap();
    assert_eq!(full_backup_json["format"], "gancook-backup");
    assert_eq!(full_backup_json["kind"], "full");
    assert!(full_backup_json["files"].get(&p1_path).is_some());

    // Dishes merge import test
    let dishes_backup = json!({
        "format": "gancook-backup",
        "formatVersion": 1,
        "kind": "dishes",
        "appVersion": "v0.8.2",
        "schemaVersion": 7,
        "exportedAt": "2026-12-28T00:00:00Z",
        "tables": {
            "dish_categories": [],
            "dishes": [
                { "name": "红烧肉", "category": "meat", "pinned": 1 },
                { "name": "清蒸多宝鱼", "category": "meat", "subcategory": "seafood", "pinned": 0 }
            ]
        },
        "files": {}
    });
    let (st, _, merge_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/admin/import",
        Some(&dad_cookie),
        None,
        Some(dishes_backup),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(merge_res["summary"]["added"], 1);
    assert_eq!(merge_res["summary"]["skipped"], 1);

    // Full restore round-trip
    let (st, _, restore_res) = send_json(
        &app,
        Method::POST,
        "/api/admin/import",
        Some(&dad_cookie),
        None,
        Some(full_backup_json),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(restore_res["summary"]["kind"], "full");

    // 10. DELETE meal MUST clean up meal_photos files on disk (v2 bug fix!)
    let abs_main = state.config.upload_dir.join(&p1_path);
    let abs_thumb = state.config.upload_dir.join(&p1_thumb);
    assert!(abs_main.exists());
    assert!(abs_thumb.exists());

    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/meals/{meal_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(!abs_main.exists(), "delete_meal must delete photo main file");
    assert!(!abs_thumb.exists(), "delete_meal must delete photo thumb file");
}

// ── Test 4: Scheduler Tick v2 Bug-Fix Verification ──

#[test]
fn scheduler_tick_fixes_outings_and_photo_meals() {
    let (_tmp, state) = test_state();
    let mut conn = state.db.get().unwrap();
    let now = now_sec();

    // 1. Outing meal past deadline & dining time MUST remain untouched by scheduler!
    conn.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_at)
         VALUES ('m-out', '外出聚餐', 'dinner', '2026-01-01', ?1, ?2, 'ordering', 0, 'out', ?3)",
        params![now - 5 * 3600, now - 6 * 3600, now - 7 * 3600],
    )
    .unwrap();

    // 2. Auto home meal > 3 days old WITH a photo MUST NOT be purged!
    conn.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_at)
         VALUES ('m-photo', '拍照空局', 'lunch', '2025-12-01', ?1, ?1, 'done', 1, 'home', ?1)",
        params![now - 5 * 86400],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO meal_photos (id, meal_id, source, path, thumb_path, created_at)
         VALUES ('p-keep', 'm-photo', 'meal', 'photos/keep.webp', 'photos/keep_t.webp', ?1)",
        params![now - 5 * 86400],
    )
    .unwrap();

    // 3. Truly empty auto home meal > 3 days old MUST be purged!
    conn.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_at)
         VALUES ('m-empty', '真正空局', 'lunch', '2025-12-02', ?1, ?1, 'done', 1, 'home', ?1)",
        params![now - 5 * 86400],
    )
    .unwrap();

    let res = tick_at(&mut conn, "Asia/Shanghai", now).unwrap();
    assert_eq!(res.purged, 1);

    let out_status: String = conn
        .query_row("SELECT status FROM meals WHERE id = 'm-out'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(out_status, "ordering", "scheduler must not touch kind='out' meals");

    let photo_meal_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM meals WHERE id = 'm-photo')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(photo_meal_exists, "scheduler must not purge auto meal that has meal_photos");

    let empty_meal_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM meals WHERE id = 'm-empty')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!empty_meal_exists, "scheduler should purge truly empty 3d+ auto meal");
}

// ── Test 5: Demo Seeder Idempotency ──

#[tokio::test]
async fn demo_seeder_populates_empty_db_only_once() {
    let (_tmp, state) = test_state();
    let seeded1 = seed_demo_if_empty(&state).await.expect("seed first");
    assert!(seeded1);
    let seeded2 = seed_demo_if_empty(&state).await.expect("seed second");
    assert!(!seeded2, "seeder must be a no-op when users already exist");

    let conn = state.db.get().unwrap();
    let users: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0)).unwrap();
    let dishes: i64 = conn.query_row("SELECT count(*) FROM dishes", [], |r| r.get(0)).unwrap();
    let meals: i64 = conn.query_row("SELECT count(*) FROM meals", [], |r| r.get(0)).unwrap();
    assert_eq!(users, 3);
    assert!(dishes >= 12);
    assert!(meals >= 15);
}

async fn send_json_headers(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    bearer: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, HeaderMap, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(COOKIE, c);
    }
    if let Some(b) = bearer {
        builder = builder.header(AUTHORIZATION, format!("Bearer {b}"));
    }
    for (k, v) in extra_headers {
        builder = builder.header(*k, *v);
    }
    let req = if let Some(v) = body {
        builder
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&v).unwrap()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or_else(|_| {
        json!({ "_raw": String::from_utf8_lossy(&bytes).to_string() })
    });
    (status, headers, json)
}

// ── Test 6: Phase 1 — User-Owned Scoped Tokens, Hard Red-Lines, 24h Delete Guard, Idempotency, Audit Logs, Rate Limit, Context ──

#[tokio::test]
async fn phase1_scoped_tokens_redlines_idempotency_audit_and_context() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    // Setup admin (老爸) and non-admin member (妈妈)
    let (st, dad_headers, dad_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "安全测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dad_cookie = extract_session_cookie(&dad_headers);
    let _dad_id = dad_res["user"]["id"].as_str().unwrap().to_string();

    let (st, mom_headers, mom_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        None,
        Some(json!({ "name": "妈妈", "pin": "654321" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mom_cookie = extract_session_cookie(&mom_headers);
    let mom_id = mom_res["user"]["id"].as_str().unwrap().to_string();

    // 1. Non-admin member creates personal scoped tokens via /api/v1/me/tokens!
    let (st, _, mom_rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&mom_cookie),
        None,
        Some(json!({ "name": "妈妈随手拍Bot", "preset": "recorder", "expiresInDays": 30 })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let mom_rec_token = mom_rec_res["token"].as_str().unwrap().to_string();
    let mom_rec_id = mom_rec_res["item"]["id"].as_str().unwrap().to_string();
    assert_eq!(mom_rec_res["item"]["preset"], "recorder");
    assert!(mom_rec_res["item"]["expiresAt"].as_i64().is_some());

    // Create readonly, manager, custom (write:prep only — no read & no delete) tokens for dad
    let (st, _, dad_mgr_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "老爸管家", "preset": "manager" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dad_mgr_token = dad_mgr_res["token"].as_str().unwrap().to_string();

    let (st, _, dad_ro_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "老爸只读", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dad_ro_token = dad_ro_res["token"].as_str().unwrap().to_string();

    let (st, _, dad_prep_only_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "仅写备菜", "preset": "custom", "scopes": ["write:prep", "admin:hack"] })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dad_prep_only_token = dad_prep_only_res["token"].as_str().unwrap().to_string();
    // Non-whitelisted scope "admin:hack" must be stripped!
    assert_eq!(dad_prep_only_res["item"]["scopes"], json!(["write:prep"]));

    // 2. Hard Red-Line SESSION_REQUIRED even for ADMIN manager token!
    let del_mom_tok_uri = format!("/api/v1/me/tokens/{mom_rec_id}");
    let redline_checks: Vec<(Method, &str, Option<Value>)> = vec![
        (
            Method::POST,
            "/api/v1/auth/change-password",
            Some(json!({ "oldPin": "123456", "newPin": "111111" })),
        ),
        (Method::GET, "/api/v1/me/tokens", None),
        (
            Method::POST,
            "/api/v1/me/tokens",
            Some(json!({ "name": "自我繁殖", "preset": "readonly" })),
        ),
        (Method::DELETE, del_mom_tok_uri.as_str(), None),
        (Method::GET, "/api/v1/admin/overview", None),
        (
            Method::PUT,
            "/api/v1/admin/settings",
            Some(json!({ "familyName": "被篡改", "registrationOpen": false })),
        ),
        (
            Method::POST,
            "/api/v1/admin/tokens",
            Some(json!({ "name": "禁止", "preset": "readonly" })),
        ),
        (Method::GET, "/api/v1/admin/export?kind=full", None),
        (
            Method::POST,
            "/api/v1/admin/import",
            Some(json!({ "format": "gancook-backup" })),
        ),
    ];
    for (method, uri, body) in redline_checks {
        let (st, _, res) =
            send_json(&app, method.clone(), uri, None, Some(&dad_mgr_token), body).await;
        assert_eq!(
            st,
            StatusCode::FORBIDDEN,
            "red-line {method} {uri} must reject admin Bearer token"
        );
        assert_eq!(
            res["error"]["code"], "SESSION_REQUIRED",
            "red-line {method} {uri} must return SESSION_REQUIRED"
        );
    }

    // Export ?kind=dishes IS allowed for admin token with read:menu / read:all, denied for prep-only token!
    let (st, _, _) = send_json(
        &app,
        Method::GET,
        "/api/v1/admin/export?kind=dishes",
        None,
        Some(&dad_ro_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, err) = send_json(
        &app,
        Method::GET,
        "/api/v1/admin/export?kind=dishes",
        None,
        Some(&dad_prep_only_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // 3. Scope Enforcement: recorder can create dishes & prep, CANNOT edit dishes (needs manager)
    let (st, _, dish_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        None,
        Some(&mom_rec_token),
        Some(json!({ "name": "妈妈的青椒肉丝", "category": "meat" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let mom_dish_id = dish_res["dish"]["id"].as_str().unwrap().to_string();
    assert_eq!(dish_res["dish"]["createdBy"], mom_id);

    let (st, _, err) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/dishes/{mom_dish_id}"),
        None,
        Some(&mom_rec_token),
        Some(json!({ "name": "改名被拒" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // Dad's manager token CAN edit the dish (dad is admin + has write:dishes:edit)
    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/dishes/{mom_dish_id}"),
        None,
        Some(&dad_mgr_token),
        Some(json!({ "name": "招牌青椒肉丝" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 4. `delete:own_recent` 24h + owner guard!
    // (a) Admin's manager token CANNOT delete mom's dish (different owner!)
    let (st, _, err) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{mom_dish_id}"),
        None,
        Some(&dad_mgr_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // (b) Backdate mom's dish to > 24h ago -> mom's own token CANNOT delete it!
    {
        let conn = state.db.get().unwrap();
        conn.execute(
            "UPDATE dishes SET created_at = ?1 WHERE id = ?2",
            params![now_sec() - 90_000, mom_dish_id],
        )
        .unwrap();
    }
    let (st, _, err) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{mom_dish_id}"),
        None,
        Some(&mom_rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // (c) Fresh prep log created by mom's token CAN be deleted by mom's token,
    //     while dad's prep-only token (lacking delete:own_recent) CANNOT delete its own prep!
    let today = gancook_server::time_util::today_local("Asia/Shanghai");
    let (st, hdr1, p1) = send_json_headers(
        &app,
        Method::POST,
        "/api/v1/prep",
        None,
        Some(&mom_rec_token),
        &[("Idempotency-Key", "idem-prep-001")],
        Some(json!({
            "date": today,
            "slot": "dinner",
            "note": "第一次买菜",
            "items": [{ "name": "五花肉", "source": "bought", "qty": "1斤", "priceCents": 2800 }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert!(hdr1.get("x-idempotency-replayed").is_none());
    let prep_id_1 = p1["id"].as_str().unwrap().to_string();

    // 5. Idempotency-Key replay returns identical status + body + X-Idempotency-Replayed: true and creates NO duplicate!
    let (st, hdr2, p2) = send_json_headers(
        &app,
        Method::POST,
        "/api/v1/prep",
        None,
        Some(&mom_rec_token),
        &[("Idempotency-Key", "idem-prep-001")],
        Some(json!({
            "date": today,
            "slot": "dinner",
            "note": "重试提交",
            "items": [{ "name": "五花肉", "source": "bought", "qty": "1斤", "priceCents": 2800 }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(
        hdr2.get("x-idempotency-replayed").and_then(|v| v.to_str().ok()),
        Some("true")
    );
    assert_eq!(p2["id"], prep_id_1);

    let prep_count: i64 = state
        .db
        .get()
        .unwrap()
        .query_row("SELECT count(*) FROM prep_logs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(prep_count, 1, "idempotency replay must not insert duplicate prep_log");

    // Mom's recorder token deletes her fresh (<24h) prep log -> 200 OK!
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/prep/{prep_id_1}"),
        None,
        Some(&mom_rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Dad's custom token without delete:own_recent creates prep then fails to delete it
    let (st, _, dad_prep) = send_json(
        &app,
        Method::POST,
        "/api/v1/prep",
        None,
        Some(&dad_prep_only_token),
        Some(json!({
            "date": today,
            "slot": "lunch",
            "items": [{ "name": "青菜", "source": "bought" }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dad_prep_id = dad_prep["id"].as_str().unwrap().to_string();

    let (st, _, err) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/prep/{dad_prep_id}"),
        None,
        Some(&dad_prep_only_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // 6. Audit logs recorded for mom's token actions (dish.create, prep.create once, prep.delete)
    let (st, _, my_toks) = send_json(
        &app,
        Method::GET,
        "/api/v1/me/tokens",
        Some(&mom_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(my_toks["tokens"].as_array().unwrap().len(), 1);
    assert_eq!(my_toks["presets"].as_array().unwrap().len(), 3);
    let mom_logs = my_toks["auditLogs"].as_array().unwrap();
    assert_eq!(mom_logs.len(), 3, "expected dish.create + prep.create (no dup) + prep.delete");
    assert_eq!(mom_logs[0]["tokenName"], "妈妈随手拍Bot");

    // 7. GET /api/v1/agent/context (compact snapshot)
    let (st, _, ctx) = send_json(
        &app,
        Method::GET,
        "/api/v1/agent/context",
        None,
        Some(&dad_ro_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ctx["version"], "2.0.0");
    assert_eq!(ctx["familyName"], "安全测试家");
    assert_eq!(ctx["user"]["name"], "老爸");
    assert!(ctx["guessedSlot"].as_str().is_some());
    assert!(ctx["categories"].as_array().unwrap().len() >= 19);
    assert!(ctx["dishes"].as_array().unwrap().len() >= 1);
    assert!(ctx["recentIngredients"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "青菜"));

    // Custom write-only token denied on /api/v1/agent/context
    let (st, _, err) = send_json(
        &app,
        Method::GET,
        "/api/v1/agent/context",
        None,
        Some(&dad_prep_only_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["code"], "TOKEN_SCOPE_DENIED");

    // 8. Admin overview sees ALL family members' tokens & can emergency-revoke mom's token
    let (st, _, ov) = send_json(
        &app,
        Method::GET,
        "/api/v1/admin/overview",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let all_tokens = ov["apiTokens"].as_array().unwrap();
    assert!(all_tokens.iter().any(|t| t["id"] == mom_rec_id && t["userName"] == "妈妈"));

    // Mom cannot revoke dad's token via /api/v1/me/tokens/:id
    let dad_ro_id = dad_ro_res["item"]["id"].as_str().unwrap().to_string();
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/me/tokens/{dad_ro_id}"),
        Some(&mom_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Admin emergency-revokes mom's token -> immediately stops working (401)
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/tokens/{mom_rec_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _, _) = send_json(
        &app,
        Method::GET,
        "/api/v1/agent/context",
        None,
        Some(&mom_rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 9. Expired token returns 401 TOKEN_EXPIRED
    {
        let conn = state.db.get().unwrap();
        conn.execute(
            "UPDATE api_tokens SET expires_at = ?1 WHERE id = ?2",
            params![now_sec() - 10, dad_ro_id],
        )
        .unwrap();
    }
    let (st, _, err) = send_json(
        &app,
        Method::GET,
        "/api/v1/agent/context",
        None,
        Some(&dad_ro_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(err["error"]["code"], "TOKEN_EXPIRED");

    // 10. Scheduler prunes idempotency_keys older than 7 days
    {
        let mut conn = state.db.get().unwrap();
        let now = now_sec();
        conn.execute(
            "INSERT INTO idempotency_keys (key, user_id, token_id, method, path, status_code, response_body, created_at)
             VALUES ('old-idem', 'u', NULL, 'POST', '/api/v1/prep', 201, '{}', ?1)",
            params![now - 8 * 86400],
        )
        .unwrap();
        tick_at(&mut conn, "Asia/Shanghai", now).unwrap();
        let old_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM idempotency_keys WHERE key = 'old-idem')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let fresh_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM idempotency_keys WHERE key = 'idem-prep-001')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!old_exists, "idempotency_keys > 7d must be pruned by tick");
        assert!(fresh_exists, "fresh idempotency_keys must be preserved");
    }

    // 11. Per-token sliding window rate limiter (60 req/min -> 61st returns 429 RATE_LIMITED)
    let (st, _, rl_tok_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "限流测试", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rl_token = rl_tok_res["token"].as_str().unwrap().to_string();
    for i in 0..60 {
        let (st, _, _) = send_json(
            &app,
            Method::GET,
            "/api/v1/agent/context",
            None,
            Some(&rl_token),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "request #{i} should pass rate limiter");
    }
    let (st, _, err) = send_json(
        &app,
        Method::GET,
        "/api/v1/agent/context",
        None,
        Some(&rl_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(err["error"]["code"], "RATE_LIMITED");
}

// ── Test 7: Phase 2 — Native Streamable HTTP MCP Endpoint (`/api/mcp`) ──

#[tokio::test]
async fn phase2_native_streamable_http_mcp_flow() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    let (st, dad_headers, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "MCP测试厨房", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dad_cookie = extract_session_cookie(&dad_headers);

    let (st, _, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "Antigravity MCP", "preset": "recorder" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_token = rec_res["token"].as_str().unwrap().to_string();

    let (st, _, ro_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "Readonly MCP", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let ro_token = ro_res["token"].as_str().unwrap().to_string();

    // Unauthenticated /api/mcp rejected with 401
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        None,
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // GET /api/mcp returns 405 Method Not Allowed with Allow: POST
    let (st, hdrs, info) = send_json(&app, Method::GET, "/api/mcp", None, Some(&rec_token), None).await;
    assert_eq!(st, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(hdrs.get("allow").and_then(|v| v.to_str().ok()), Some("POST"));
    assert_eq!(info["name"], "gancook-mcp");

    // 1. initialize
    let (st, _, init_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "test", "version": "1.0" } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(init_res["result"]["protocolVersion"], "2025-03-26");
    assert_eq!(init_res["result"]["serverInfo"]["name"], "gancook-mcp");

    // 2. notifications/initialized -> 202 Accepted
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })),
    )
    .await;
    assert_eq!(st, StatusCode::ACCEPTED);

    // 3. ping -> {}
    let (st, _, ping_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ping_res["result"], json!({}));

    // 4. tools/list -> 10 cohesive tools
    let (st, _, list_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let tools = list_res["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 10);

    // 5. tools/call: batch_create_dishes + search_dishes
    let (st, _, batch_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "batch_create_dishes",
                "arguments": {
                    "idempotencyKey": "mcp-dishes-1",
                    "dishes": [
                        { "name": "可乐鸡翅", "category": "meat", "subcategory": "poultry", "pinned": true },
                        { "name": "蒜蓉西兰花", "category": "veg" }
                    ]
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(batch_mcp["result"]["isError"], false);
    let batch_payload: Value =
        serde_json::from_str(batch_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(batch_payload["created"], 2);
    let dish_id = batch_payload["ids"][0].as_str().unwrap().to_string();

    let (st, _, search_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "search_dishes",
                "arguments": { "query": "鸡翅", "category": "荤菜" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(search_mcp["result"]["isError"], false);
    let search_payload: Value =
        serde_json::from_str(search_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(search_payload["count"], 1);
    assert_eq!(search_payload["dishes"][0]["name"], "可乐鸡翅");

    // 6. tools/call: create_meal (with idempotencyKey replay!) + toggle_meal_orders + log_prep + toggle_my_duty + record_outing
    let tomorrow = gancook_server::time_util::add_days(
        &gancook_server::time_util::today_local("Asia/Shanghai"),
        1,
    )
    .unwrap();
    let create_meal_rpc = json!({
        "jsonrpc": "2.0",
        "id": 6,
        "method": "tools/call",
        "params": {
            "name": "create_meal",
            "arguments": {
                "mealType": "dinner",
                "date": tomorrow,
                "diningTime": "18:30",
                "deadline": "21:30",
                "title": "MCP晚宴",
                "idempotencyKey": "mcp-meal-create-1"
            }
        }
    });
    let (st, _, cm1) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(create_meal_rpc.clone()),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cm1["result"]["isError"], false);
    let cm1_payload: Value =
        serde_json::from_str(cm1["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let meal_id = cm1_payload["id"].as_str().unwrap().to_string();

    // Replay create_meal with same idempotencyKey -> returns exact same meal id!
    let (st, _, cm2) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(create_meal_rpc),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cm2_payload: Value =
        serde_json::from_str(cm2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(cm2_payload["id"], meal_id);

    // toggle_meal_orders
    let (st, _, ord_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {
                "name": "toggle_meal_orders",
                "arguments": { "mealId": meal_id, "dishIds": [dish_id] }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ord_mcp["result"]["isError"], false);

    // get_kitchen_context shows our created meal + orderedDishNames!
    let (st, _, ctx_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": { "name": "get_kitchen_context", "arguments": {} }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ctx_mcp["result"]["isError"], false);
    let ctx_payload: Value =
        serde_json::from_str(ctx_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(ctx_payload["meals"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == meal_id && m["orderedDishNames"][0] == "可乐鸡翅"));

    // list_meals via MCP
    let (st, _, lm_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 81,
            "method": "tools/call",
            "params": { "name": "list_meals", "arguments": { "date": tomorrow } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(lm_mcp["result"]["isError"], false);
    let lm_payload: Value =
        serde_json::from_str(lm_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(lm_payload["meals"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == meal_id));

    // log_prep + record_outing + toggle_my_duty
    let (st, _, prep_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": {
                "name": "log_prep",
                "arguments": {
                    "date": tomorrow,
                    "slot": "dinner",
                    "note": "MCP备菜",
                    "items": [{ "name": "鸡中翅", "source": "bought", "qty": "500g", "priceCents": 2500 }],
                    "idempotencyKey": "mcp-prep-1"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(prep_mcp["result"]["isError"], false);

    let (st, _, out_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": {
                "name": "record_outing",
                "arguments": {
                    "mealId": meal_id,
                    "venueName": "粤菜茶楼",
                    "category": "meal",
                    "totalYuan": 188.5,
                    "headcount": 2,
                    "idempotencyKey": "mcp-outing-1"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(out_mcp["result"]["isError"], false);

    let (st, _, duty_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": {
                "name": "toggle_my_duty",
                "arguments": { "date": tomorrow, "slot": "dinner", "kind": "clean" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(duty_mcp["result"]["isError"], false);

    // Mark meal done with browser session, then submit_meal_review via MCP
    let (st, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/meals/{meal_id}/status"),
        Some(&dad_cookie),
        None,
        Some(json!({ "status": "done" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, rev_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "tools/call",
            "params": {
                "name": "submit_meal_review",
                "arguments": {
                    "mealId": meal_id,
                    "scoreX10": 48,
                    "comment": "MCP 打分 4.8!",
                    "idempotencyKey": "mcp-rev-1"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rev_mcp["result"]["isError"], false);

    // 7. Scope-denied call via MCP: readonly token calling log_prep -> isError: true with TOKEN_SCOPE_DENIED
    let (st, _, denied_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 13,
            "method": "tools/call",
            "params": {
                "name": "log_prep",
                "arguments": {
                    "date": tomorrow,
                    "slot": "dinner",
                    "items": [{ "name": "越权食材" }]
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(denied_mcp["result"]["isError"], true);
    let err_txt = denied_mcp["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        err_txt.contains("TOKEN_SCOPE_DENIED"),
        "expected TOKEN_SCOPE_DENIED, got: {err_txt}"
    );

    // 8. Verify MCP writes produced audit logs visible under /api/v1/me/tokens!
    let (st, _, toks) = send_json(
        &app,
        Method::GET,
        "/api/v1/me/tokens",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let actions: Vec<&str> = toks["auditLogs"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|l| l["action"].as_str())
        .collect();
    assert!(actions.contains(&"mcp.batch_create_dishes"));
    assert!(actions.contains(&"mcp.create_meal"));
    assert!(actions.contains(&"mcp.toggle_meal_orders"));
    assert!(actions.contains(&"mcp.log_prep"));
    assert!(actions.contains(&"mcp.record_outing"));
    assert!(actions.contains(&"mcp.toggle_my_duty"));
    assert!(actions.contains(&"mcp.submit_meal_review"));
}
