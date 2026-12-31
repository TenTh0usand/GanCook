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

    // 4. tools/list -> 24 cohesive tools (10 base + 9 prep/drinks/journals + 2 meal photo/detail + 3 fridge)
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
    assert_eq!(tools.len(), 24);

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

// ── Helper builders for TASK 1–5 + Dish Multi-Photo tests ──

fn make_tiny_jpeg() -> Vec<u8> {
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(32, 24, |x, y| Rgb([(x * 7) as u8, (y * 9) as u8, 120]));
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Jpeg).unwrap();
    buf.into_inner()
}

fn make_synthetic_mp4(total_len: usize, brand: &[u8; 4]) -> Vec<u8> {
    assert!(total_len >= 32);
    let mut out = Vec::with_capacity(total_len);
    // ftyp box (20 bytes)
    out.extend_from_slice(&20u32.to_be_bytes());
    out.extend_from_slice(b"ftyp");
    out.extend_from_slice(brand);
    out.extend_from_slice(&512u32.to_be_bytes());
    out.extend_from_slice(brand);
    // mdat box filling the rest
    let mdat_len = (total_len - 20) as u32;
    out.extend_from_slice(&mdat_len.to_be_bytes());
    out.extend_from_slice(b"mdat");
    for i in 0..(total_len - 28) {
        out.push(((i * 31 + 17) & 0xff) as u8);
    }
    assert_eq!(out.len(), total_len);
    out
}

fn make_android_motion_photo_jpeg(mp4_bytes: &[u8]) -> Vec<u8> {
    let base_jpg = make_tiny_jpeg();
    assert_eq!(&base_jpg[0..2], &[0xFF, 0xD8]);
    let xmp_xml = format!(
        r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" GCamera:MicroVideo="1" GCamera:MicroVideoVersion="1" GCamera:MicroVideoOffset="{}"/></rdf:RDF></x:xmpmeta>"#,
        mp4_bytes.len()
    );
    let mut xmp_payload = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
    xmp_payload.extend_from_slice(xmp_xml.as_bytes());
    let seg_len = (xmp_payload.len() + 2) as u16;

    let mut out = Vec::with_capacity(base_jpg.len() + xmp_payload.len() + 4 + mp4_bytes.len());
    out.extend_from_slice(&[0xFF, 0xD8]);
    out.extend_from_slice(&[0xFF, 0xE1]);
    out.extend_from_slice(&seg_len.to_be_bytes());
    out.extend_from_slice(&xmp_payload);
    out.extend_from_slice(&base_jpg[2..]);
    out.extend_from_slice(mp4_bytes);
    out
}

fn build_multi_file_multipart(
    boundary: &str,
    text_fields: &[(&str, &str)],
    files: &[(&str, &str, Option<&str>, &[u8])],
) -> Vec<u8> {
    let mut body = Vec::new();
    for (k, v) in text_fields {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes(),
        );
    }
    for (field_name, filename, content_type, data) in files {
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

async fn send_raw(
    app: &axum::Router,
    req: Request<Body>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes().to_vec();
    (status, headers, bytes)
}

// ── Test 14: v2 -> v3 Lossless Migration & dish_photos Backfill ──

#[test]
fn v2_to_v3_lossless_migration_and_dish_photos_backfill() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("prod_v2.db");

    // Simulate an existing v2 production database before version 3 tables/columns existed
    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE _gancook_v2_migrations (
                version INTEGER PRIMARY KEY NOT NULL,
                applied_at INTEGER NOT NULL
            );
            INSERT INTO _gancook_v2_migrations (version, applied_at) VALUES
                (1, 1700000000),
                (2, 1700000100);
            CREATE TABLE users (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                avatar_path TEXT,
                is_admin INTEGER DEFAULT 0 NOT NULL,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE dishes (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                description TEXT,
                image_path TEXT,
                tags TEXT DEFAULT '[]',
                status TEXT DEFAULT 'active' NOT NULL,
                category TEXT,
                subcategory TEXT,
                pinned INTEGER DEFAULT 0 NOT NULL,
                created_by TEXT,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            CREATE TABLE meal_photos (
                id TEXT PRIMARY KEY NOT NULL,
                meal_id TEXT NOT NULL,
                user_id TEXT,
                source TEXT DEFAULT 'meal' NOT NULL,
                path TEXT NOT NULL,
                thumb_path TEXT NOT NULL,
                width INTEGER,
                height INTEGER,
                created_at INTEGER DEFAULT (unixepoch()) NOT NULL
            );
            INSERT INTO users (id, name, password_hash, is_admin) VALUES ('u1', '爸', 'hash', 1);
            INSERT INTO dishes (id, name, description, image_path, tags, status, category, created_by)
                VALUES ('d_with_img', '外婆红烧肉', '经典本帮', 'dishes/legacy_braised.webp', '["硬菜"]', 'active', 'stew', 'u1');
            INSERT INTO dishes (id, name, description, image_path, tags, status, category, created_by)
                VALUES ('d_no_img', '蒜蓉生菜', '快手', NULL, '["素菜"]', 'active', 'stirfry', 'u1');
            "#,
        )
        .unwrap();
    }

    let pool = init_db(&db_path).expect("v2 -> v3 migration must succeed");
    {
        let conn = pool.get().unwrap();
        let v3: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM _gancook_v2_migrations WHERE version = 3",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(v3, 1);

        // Old dishes automatically become formal with zero data loss
        let (stage1, prep1): (String, Option<String>) = conn
            .query_row(
                "SELECT menu_stage, prep_kind FROM dishes WHERE id = 'd_with_img'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(stage1, "formal");
        assert!(prep1.is_none());

        // Existing dish with image_path backfilled into dish_photos cover row
        let (photo_cnt1, img_path, is_cover): (i64, String, i64) = conn
            .query_row(
                "SELECT COUNT(*), MIN(image_path), MIN(is_cover) FROM dish_photos WHERE dish_id = 'd_with_img'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(photo_cnt1, 1);
        assert_eq!(img_path, "dishes/legacy_braised.webp");
        assert_eq!(is_cover, 1);

        // Dish without image_path gets 0 dish_photos rows
        let photo_cnt2: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM dish_photos WHERE dish_id = 'd_no_img'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(photo_cnt2, 0);

        // 6 default drink categories seeded
        let drink_cat_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM drink_categories", [], |r| r.get(0))
            .unwrap();
        assert_eq!(drink_cat_cnt, 6);

        // New tables & meal_photos.media_asset_id column exist
        for tbl in [
            "media_assets",
            "drinks",
            "drink_orders",
            "food_journals",
            "journal_media",
            "journal_dishes",
            "dish_photos",
        ] {
            let cnt: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {tbl}"), [], |r| r.get(0))
                .unwrap();
            assert!(cnt >= 0);
        }
        let mp_col: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('meal_photos') WHERE name = 'media_asset_id'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(mp_col, 1);
    }

    // Re-running init_db is strictly idempotent
    let pool2 = init_db(&db_path).expect("idempotent re-init");
    let conn2 = pool2.get().unwrap();
    let photo_cnt_again: i64 = conn2
        .query_row(
            "SELECT COUNT(*) FROM dish_photos WHERE dish_id = 'd_with_img'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(photo_cnt_again, 1);
}

// ── Test 15: Live Photo (Android Motion Photo + Paired MOV) & HTTP Range 206 ──

#[tokio::test]
async fn media_live_photo_android_motion_photo_paired_mov_and_http_range() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "实况测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // 1. Android Motion Photo single-file upload -> pure Rust splits WebP + MP4
    let mp4_bytes = make_synthetic_mp4(4096, b"isom");
    let motion_jpg = make_android_motion_photo_jpeg(&mp4_bytes);
    let boundary = "----GanCookMotionPhotoTest";
    let body = build_multi_file_multipart(
        boundary,
        &[("durationMs", "2200")],
        &[("image", "MVIMG_20261229.jpg", Some("image/jpeg"), &motion_jpg)],
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(body))
        .unwrap();
    let (st, _, raw) = send_raw(&app, req).await;
    assert_eq!(st, StatusCode::CREATED, "body: {}", String::from_utf8_lossy(&raw));
    let v: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!(v["media"]["kind"], "live_photo");
    let img_path = v["media"]["imagePath"].as_str().unwrap();
    let thumb_path = v["media"]["thumbPath"].as_str().unwrap();
    let video_path = v["media"]["liveVideoPath"].as_str().unwrap();
    assert!(img_path.ends_with(".webp"));
    assert!(thumb_path.ends_with(".webp"));
    assert!(video_path.ends_with(".mp4"));
    assert_eq!(v["media"]["liveVideoMime"], "video/mp4");
    assert_eq!(v["media"]["liveDurationMs"], 2200);

    // 2. HTTP Range: bytes=0-1023 -> 206 Partial Content with exact slice & no gzip
    let range_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/uploads/{video_path}"))
        .header(COOKIE, &cookie)
        .header("range", "bytes=0-1023")
        .header("accept-encoding", "gzip, br")
        .body(Body::empty())
        .unwrap();
    let (st, hdrs, slice) = send_raw(&app, range_req).await;
    assert_eq!(st, StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        hdrs.get("accept-ranges").and_then(|h| h.to_str().ok()),
        Some("bytes")
    );
    assert_eq!(
        hdrs.get("content-range").and_then(|h| h.to_str().ok()),
        Some("bytes 0-1023/4096")
    );
    assert_eq!(
        hdrs.get("content-length").and_then(|h| h.to_str().ok()),
        Some("1024")
    );
    assert!(
        hdrs.get("content-encoding").is_none(),
        "video/206 responses must skip CompressionLayer"
    );
    assert_eq!(slice.as_slice(), &mp4_bytes[0..1024]);

    // 3. Out-of-bounds Range -> 416 Range Not Satisfiable
    let bad_range_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/uploads/{video_path}"))
        .header(COOKIE, &cookie)
        .header("range", "bytes=99999-100500")
        .body(Body::empty())
        .unwrap();
    let (st, hdrs, _) = send_raw(&app, bad_range_req).await;
    assert_eq!(st, StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(
        hdrs.get("content-range").and_then(|h| h.to_str().ok()),
        Some("bytes */4096")
    );

    // 4. Paired image + QuickTime MOV upload
    let mov_bytes = make_synthetic_mp4(2048, b"qt  ");
    let png_bytes = make_tiny_png();
    let body2 = build_multi_file_multipart(
        boundary,
        &[],
        &[
            ("image", "IMG_001.png", Some("image/png"), &png_bytes),
            ("video", "IMG_001.mov", Some("video/quicktime"), &mov_bytes),
        ],
    );
    let req2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(body2))
        .unwrap();
    let (st, _, raw2) = send_raw(&app, req2).await;
    assert_eq!(st, StatusCode::CREATED);
    let v2: Value = serde_json::from_slice(&raw2).unwrap();
    assert_eq!(v2["media"]["kind"], "live_photo");
    assert_eq!(v2["media"]["liveVideoMime"], "video/quicktime");
    assert!(v2["media"]["liveVideoPath"].as_str().unwrap().ends_with(".mov"));

    // 5. GET & DELETE /api/v1/media/{id}
    let media_id = v2["media"]["id"].as_str().unwrap();
    let (st, _, got) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/media/{media_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(got["media"]["id"], media_id);

    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/media/{media_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}

// ── Test 16: Safe SVG Validation & Sandbox Headers ──

#[tokio::test]
async fn safe_svg_accepts_valid_and_blocks_xss() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "SVG测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    let valid_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240"><rect width="320" height="240" rx="16" fill="#FDF8F2"/><circle cx="160" cy="120" r="56" fill="#E07A5F"/></svg>"##;
    let (st, _, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({
            "name": "番茄蛋汤插画菜",
            "menuStage": "prep",
            "prepKind": "wishlist",
            "svgImage": valid_svg
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let svg_path = created["dish"]["imagePath"].as_str().unwrap();
    assert!(svg_path.ends_with(".svg"));

    // Serve SVG with strict CSP sandbox + nosniff
    let req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/uploads/{svg_path}"))
        .header(COOKIE, &cookie)
        .body(Body::empty())
        .unwrap();
    let (st, hdrs, body) = send_raw(&app, req).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        hdrs.get(CONTENT_TYPE).and_then(|h| h.to_str().ok()),
        Some("image/svg+xml")
    );
    let csp = hdrs
        .get("content-security-policy")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    assert!(csp.contains("default-src 'none'") && csp.contains("sandbox"));
    assert_eq!(
        hdrs.get("x-content-type-options").and_then(|h| h.to_str().ok()),
        Some("nosniff")
    );
    assert!(String::from_utf8_lossy(&body).contains("<circle"));

    // Malicious SVGs must be rejected with 400 UNSAFE_SVG
    let bad_svgs = [
        r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#,
        r#"<svg xmlns="http://www.w3.org/2000/svg"><rect onload="alert(1)" width="10" height="10"/></svg>"#,
        r#"<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>hi</div></foreignObject></svg>"#,
        r#"<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>"#,
        r#"<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>"#,
    ];
    for (idx, bad) in bad_svgs.iter().enumerate() {
        let (st, _, err) = send_json(
            &app,
            Method::POST,
            "/api/v1/dishes",
            Some(&cookie),
            None,
            Some(json!({
                "name": format!("恶意SVG_{idx}"),
                "menuStage": "prep",
                "svgImage": bad
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "case {idx} should fail");
        assert_eq!(err["error"]["code"], "UNSAFE_SVG", "case {idx}: {err}");
    }
}

// ── Test 17: Prep Menu Token Permission Boundaries + Admin Promote + Dish Multi-Photos ──

#[tokio::test]
async fn prep_menu_token_boundaries_admin_promote_and_dish_multi_photos() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    // Admin Dad
    let (st, dad_hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "预备菜测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dad_cookie = extract_session_cookie(&dad_hdrs);

    // Normal member Mom
    let (st, mom_hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        None,
        Some(json!({ "name": "妈妈", "pin": "654321" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mom_cookie = extract_session_cookie(&mom_hdrs);

    // Issue recorder token for Mom (includes write:prep_menu, write:media, etc.)
    let (st, _, tok_resp) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&mom_cookie),
        None,
        Some(json!({ "name": "Mom Agent", "preset": "recorder" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let mom_token = tok_resp["token"].as_str().unwrap().to_string();

    // Dad creates 1 formal dish and 1 prep dish
    let (st, _, formal_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "爸的红烧肉", "category": "stew" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let formal_id = formal_res["dish"]["id"].as_str().unwrap().to_string();
    assert_eq!(formal_res["dish"]["menuStage"], "formal");

    let (st, _, prep_dad_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&dad_cookie),
        None,
        Some(json!({
            "name": "爸想吃的松鼠桂鱼",
            "menuStage": "prep",
            "prepKind": "wishlist",
            "recipeMd": "1. 改花刀\n2. 糖醋汁"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let prep_dad_id = prep_dad_res["dish"]["id"].as_str().unwrap().to_string();
    assert_eq!(prep_dad_res["dish"]["menuStage"], "prep");
    assert_eq!(prep_dad_res["dish"]["prepKind"], "wishlist");

    // GET /api/v1/menu defaults to formal only; stage=prep returns prep only
    let (st, _, menu_default) = send_json(
        &app,
        Method::GET,
        "/api/v1/menu",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(menu_default["dishes"].as_array().unwrap().len(), 1);
    assert_eq!(menu_default["dishes"][0]["id"], formal_id);

    let (st, _, menu_prep) = send_json(
        &app,
        Method::GET,
        "/api/v1/menu?stage=prep&prepKind=wishlist",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(menu_prep["dishes"].as_array().unwrap().len(), 1);
    assert_eq!(menu_prep["dishes"][0]["id"], prep_dad_id);

    // Prep dish cannot be ordered in a meal (use a future date so ordering is open regardless of clock)
    let future_date = gancook_server::time_util::add_days(
        &gancook_server::time_util::today_local("Asia/Shanghai"),
        2,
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
            "date": future_date,
            "diningTime": "19:00",
            "deadline": "18:00"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let meal_id = meal_res["id"].as_str().unwrap().to_string();

    let (st, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/orders/toggle"),
        Some(&dad_cookie),
        None,
        Some(json!({ "dishId": prep_dad_id })),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // Mom's recorder token CAN update Dad's prep dish (full prep CRUD)
    let (st, _, upd_prep) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/dishes/{prep_dad_id}"),
        None,
        Some(&mom_token),
        Some(json!({
            "name": "松鼠桂鱼（改良）",
            "menuStage": "prep",
            "prepKind": "learning",
            "recipeMd": "糖醋比例 1:1"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd_prep["dish"]["prepKind"], "learning");

    // Mom's recorder token CANNOT silently promote prep -> formal via PUT
    let (st, _, bad_promote_put) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/dishes/{prep_dad_id}"),
        None,
        Some(&mom_token),
        Some(json!({
            "name": "松鼠桂鱼（改良）",
            "menuStage": "formal"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(bad_promote_put["error"]["code"], "PROMOTION_ADMIN_ONLY");

    // Mom's recorder token CANNOT call /promote (requires interactive admin session)
    let (st, _, bad_promote_tok) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/dishes/{prep_dad_id}/promote"),
        None,
        Some(&mom_token),
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(bad_promote_tok["error"]["code"], "SESSION_REQUIRED");

    // Mom's interactive non-admin session ALSO cannot call /promote
    let (st, _, bad_promote_mom) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/dishes/{prep_dad_id}/promote"),
        Some(&mom_cookie),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(bad_promote_mom["error"]["code"], "FORBIDDEN");

    // Mom's recorder token CANNOT edit or delete Dad's formal dish!
    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/dishes/{formal_id}"),
        None,
        Some(&mom_token),
        Some(json!({ "name": "被篡改的红烧肉" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{formal_id}"),
        None,
        Some(&mom_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Mom's recorder token CAN create a prep dish AND delete Dad's old prep dish (>48h)
    let (st, _, prep_mom_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        None,
        Some(&mom_token),
        Some(json!({
            "name": "Agent录入的麻婆豆腐",
            "menuStage": "prep",
            "prepKind": "learning",
            "svgImage": r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 150"><rect width="200" height="150" fill="#FBE9E7"/></svg>"##
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let prep_mom_id = prep_mom_res["dish"]["id"].as_str().unwrap().to_string();
    assert_eq!(prep_mom_res["dish"]["photos"].as_array().unwrap().len(), 1);

    // Backdate prep_dad_id > 48h and verify recorder token can still delete a prep dish
    {
        let conn = state.db.get().unwrap();
        conn.execute(
            "UPDATE dishes SET created_at = ?1 WHERE id = ?2",
            params![now_sec() - 200_000, prep_dad_id],
        )
        .unwrap();
    }
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{prep_dad_id}"),
        None,
        Some(&mom_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Admin Dad promotes prep_mom_id -> formal, then it becomes orderable!
    let (st, _, promoted) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/dishes/{prep_mom_id}/promote"),
        Some(&dad_cookie),
        None,
        Some(json!({ "category": "stirfry" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(promoted["dish"]["menuStage"], "formal");
    assert!(promoted["dish"]["promotedBy"].is_string());
    assert!(promoted["dish"]["promotedAt"].is_number());

    let (st, _, ord_ok) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/orders/toggle"),
        Some(&dad_cookie),
        None,
        Some(json!({ "dishId": prep_mom_id })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ord_ok["ordered"], true);

    // ── Multi-photo dish gallery (dish_photos) lifecycle ──
    // Upload a Live Photo media asset first to test linking mediaAssetId into dish_photos
    let mp4 = make_synthetic_mp4(1500, b"isom");
    let mjpg = make_android_motion_photo_jpeg(&mp4);
    let boundary = "----DishPhotoMultiTest";
    let m_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &dad_cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(build_multi_file_multipart(
            boundary,
            &[],
            &[("image", "live_dish.jpg", Some("image/jpeg"), &mjpg)],
        )))
        .unwrap();
    let (st, _, m_raw) = send_raw(&app, m_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let m_json: Value = serde_json::from_slice(&m_raw).unwrap();
    let media_id = m_json["media"]["id"].as_str().unwrap().to_string();

    // Add photo #1 (multipart PNG) to formal_id (initially had 0 photos -> auto-becomes cover)
    let png = make_tiny_png();
    let p1_req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/dishes/{formal_id}/photos"))
        .header(COOKIE, &dad_cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(build_multi_file_multipart(
            boundary,
            &[],
            &[("image", "dish1.png", Some("image/png"), &png)],
        )))
        .unwrap();
    let (st, _, p1_raw) = send_raw(&app, p1_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let p1_json: Value = serde_json::from_slice(&p1_raw).unwrap();
    let photo1_id = p1_json["photo"]["id"].as_str().unwrap().to_string();
    let photo1_path = p1_json["photo"]["imagePath"].as_str().unwrap().to_string();
    assert_eq!(p1_json["photo"]["isCover"], true);
    assert_eq!(p1_json["dish"]["imagePath"], photo1_path);

    // Add photo #2 (SVG via JSON)
    let (st, _, p2_json) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/dishes/{formal_id}/photos"),
        Some(&dad_cookie),
        None,
        Some(json!({
            "svgImage": r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#D97706"/></svg>"##
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let photo2_id = p2_json["photo"]["id"].as_str().unwrap().to_string();
    let photo2_path = p2_json["photo"]["imagePath"].as_str().unwrap().to_string();
    assert_eq!(p2_json["photo"]["isCover"], false);
    assert_eq!(p2_json["dish"]["photos"].as_array().unwrap().len(), 2);

    // Add photo #3 (linked Live Photo mediaAssetId)
    let (st, _, p3_json) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/dishes/{formal_id}/photos"),
        Some(&dad_cookie),
        None,
        Some(json!({ "mediaAssetId": media_id })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let photo3_id = p3_json["photo"]["id"].as_str().unwrap().to_string();
    assert_eq!(p3_json["dish"]["photos"].as_array().unwrap().len(), 3);
    assert!(p3_json["photo"]["liveVideoPath"].as_str().unwrap().ends_with(".mp4"));

    // Switch cover to photo #2 -> dishes.image_path syncs!
    let (st, _, sw_json) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/dishes/{formal_id}/photos/{photo2_id}/cover"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sw_json["dish"]["imagePath"], photo2_path);
    let covers: Vec<&str> = sw_json["dish"]["photos"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["isCover"] == true)
        .filter_map(|p| p["id"].as_str())
        .collect();
    assert_eq!(covers, vec![photo2_id.as_str()]);

    // Delete current cover (photo #2) -> auto-promotes next photo & updates dishes.image_path!
    let (st, _, del2) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{formal_id}/photos/{photo2_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(del2["dish"]["photos"].as_array().unwrap().len(), 2);
    assert_eq!(del2["dish"]["imagePath"], photo1_path);

    // Delete remaining photos -> dishes.image_path becomes null
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{formal_id}/photos/{photo1_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, del3) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/dishes/{formal_id}/photos/{photo3_id}"),
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(del3["dish"]["photos"].as_array().unwrap().is_empty());
    assert!(del3["dish"]["imagePath"].is_null());
}

// ── Test 18: Independent Drinks & Drink Orders Lifecycle ──

#[tokio::test]
async fn drinks_module_and_orders_lifecycle() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "饮品测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    let (st, _, list0) = send_json(
        &app,
        Method::GET,
        "/api/v1/drinks",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list0["categories"].as_array().unwrap().len(), 6);

    // Create drink with safe SVG
    let (st, _, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/drinks",
        Some(&cookie),
        None,
        Some(json!({
            "name": "生椰拿铁",
            "category": "coffee",
            "description": "厚椰乳配意式双份浓缩",
            "tempOptions": ["ice", "hot"],
            "sugarOptions": ["none", "half"],
            "defaultTemp": "ice",
            "defaultSugar": "none",
            "svgImage": r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#F5EFE6"/></svg>"##
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let drink_id = created["drink"]["id"].as_str().unwrap().to_string();
    assert!(created["drink"]["imagePath"].as_str().unwrap().ends_with(".svg"));

    // Standalone drink order
    let (st, _, o1) = send_json(
        &app,
        Method::POST,
        "/api/v1/drink-orders",
        Some(&cookie),
        None,
        Some(json!({
            "drinkId": drink_id,
            "temp": "ice",
            "sugar": "none",
            "note": "少冰"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let order1_id = o1["order"]["id"].as_str().unwrap().to_string();
    assert_eq!(o1["order"]["status"], "ordered");

    // Advance order status -> making -> done
    let (st, _, done_ord) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/drink-orders/{order1_id}/status"),
        Some(&cookie),
        None,
        Some(json!({ "status": "done" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(done_ord["order"]["status"], "done");

    let (st, _, list1) = send_json(
        &app,
        Method::GET,
        "/api/v1/drinks",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list1["drinks"][0]["orderTotal"], 1);
    assert_eq!(list1["recentOrders"].as_array().unwrap().len(), 1);

    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/drink-orders/{order1_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}

// ── Test 19: Dual-Section Journals (天子食经 & 尚膳司手札) + Facets + SameVenueHistory ──

#[tokio::test]
async fn journals_shijing_shouza_facets_and_same_venue_history() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "食经测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Upload a Live Photo asset
    let mp4 = make_synthetic_mp4(1600, b"isom");
    let mjpg = make_android_motion_photo_jpeg(&mp4);
    let boundary = "----JournalLiveTest";
    let m_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(Body::from(build_multi_file_multipart(
            boundary,
            &[],
            &[("image", "visit.jpg", Some("image/jpeg"), &mjpg)],
        )))
        .unwrap();
    let (st, _, m_raw) = send_raw(&app, m_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let m_json: Value = serde_json::from_slice(&m_raw).unwrap();
    let live_media_id = m_json["media"]["id"].as_str().unwrap().to_string();

    // Create a formal dish to link in 尚膳司手札
    let (st, _, d_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({ "name": "慢炖牛腩", "category": "stew" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dish_id = d_res["dish"]["id"].as_str().unwrap().to_string();

    // Visit 1 & Visit 2 to the SAME venue "老吉士" in Shanghai
    let (st, _, j1) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shijing",
            "title": "初访老吉士",
            "bodyMd": "红烧肉甜度正好。",
            "visitedAt": "2026-11-10",
            "venueName": "老吉士",
            "city": "上海",
            "cuisineCategory": "本帮菜",
            "tags": ["本帮菜"],
            "scoreX10": 46,
            "costYuan": 280.0,
            "headcount": 2
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let j1_id = j1["journal"]["id"].as_str().unwrap().to_string();

    let (st, _, j2) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shijing",
            "title": "冬夜二刷老吉士：蟹粉粉皮封神",
            "subtitle": "天冷就要吃浓油赤酱",
            "bodyMd": "## 二刷体验\n蟹粉粉皮趁热吃绝了！",
            "visitedAt": "2026-12-20",
            "venueName": "老吉士",
            "city": "上海",
            "cuisineCategory": "本帮菜",
            "tags": ["本帮菜", "二刷"],
            "scoreX10": 49,
            "costYuan": 340.0,
            "headcount": 2,
            "media": [{ "mediaId": live_media_id, "caption": "热气腾腾实况" }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let j2_id = j2["journal"]["id"].as_str().unwrap().to_string();

    // Visit 3 in Shenzhen
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shijing",
            "title": "深圳八合里夜宵",
            "bodyMd": "匙柄嫩滑。",
            "visitedAt": "2026-12-22",
            "venueName": "八合里牛肉火锅",
            "city": "深圳",
            "cuisineCategory": "火锅",
            "scoreX10": 42
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // Home cooking note in 尚膳司手札 linked to dish_id + Live Photo
    let (st, _, shouza) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "title": "铸铁锅慢炖牛腩火候复盘",
            "bodyMd": "小火 90 分钟后焖 20 分钟最酥烂。",
            "visitedAt": "2026-12-25",
            "cuisineCategory": "炖煮",
            "scoreX10": 48,
            "media": [{ "mediaId": live_media_id, "caption": "揭盖瞬间" }],
            "dishIds": [dish_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let shouza_id = shouza["journal"]["id"].as_str().unwrap().to_string();

    // Multi-dimensional filter + facets on shijing
    let (st, _, filtered) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shijing&city=%E4%B8%8A%E6%B5%B7&minScore=4.7",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["journals"][0]["id"], j2_id);
    assert_eq!(filtered["journals"][0]["hasLivePhoto"], true);
    // Facets span the section so UI chips stay selectable
    let cities: Vec<&str> = filtered["facets"]["cities"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|c| c["name"].as_str())
        .collect();
    assert!(cities.contains(&"上海") && cities.contains(&"深圳"));
    let laojishi_visits = filtered["facets"]["venues"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["name"] == "老吉士")
        .unwrap()["visitCount"]
        .as_u64()
        .unwrap();
    assert_eq!(laojishi_visits, 2);

    // Detail on Visit 2 returns media with liveVideoPath + sameVenueHistory pointing to Visit 1
    let (st, _, detail2) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/journals/{j2_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail2["media"][0]["media"]["kind"], "live_photo");
    assert_eq!(detail2["sameVenueHistory"].as_array().unwrap().len(), 1);
    assert_eq!(detail2["sameVenueHistory"][0]["id"], j1_id);

    // Detail on 尚膳司手札 returns linked dish + live media
    let (st, _, sz_detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/journals/{shouza_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sz_detail["journal"]["section"], "shouza");
    assert_eq!(sz_detail["dishes"][0]["id"], dish_id);
    assert_eq!(sz_detail["media"][0]["media"]["kind"], "live_photo");
}

// ── Test 20: New MCP Tools (Prep Menu + Drinks + Journals) ──

#[tokio::test]
async fn mcp_prep_drinks_journals_tools_end_to_end() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "MCP扩展测试家", "name": "老爸", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    let (st, _, tok) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "Full Recorder", "preset": "recorder" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let token = tok["token"].as_str().unwrap().to_string();

    // 1. tools/list contains all new tools
    let (st, _, list_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let tool_names: Vec<&str> = list_res["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t["name"].as_str())
        .collect();
    for expected in [
        "get_meal_detail",
        "add_meal_photo",
        "list_prep_dishes",
        "create_prep_dish",
        "update_prep_dish",
        "delete_prep_dish",
        "list_drinks",
        "create_drink_order",
        "list_journals",
        "create_journal",
        "update_journal",
        "list_fridge_items",
        "batch_add_fridge_items",
        "update_fridge_item",
    ] {
        assert!(tool_names.contains(&expected), "missing MCP tool {expected}");
    }

    // 2. create_prep_dish with safe svgContent -> list -> update -> delete
    let (st, _, cp_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "create_prep_dish",
                "arguments": {
                    "name": "MCP黑椒牛柳",
                    "prepKind": "learning",
                    "recipeMd": "腌制后大火快炒",
                    "svgContent": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 150'><rect width='200' height='150' fill='#FFF3E0'/></svg>"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cp_res["result"]["isError"], false);
    let cp_payload: Value =
        serde_json::from_str(cp_res["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let prep_id = cp_payload["dish"]["id"].as_str().unwrap().to_string();
    assert!(cp_payload["dish"]["imagePath"].as_str().unwrap().ends_with(".svg"));

    let (st, _, lp_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "list_prep_dishes", "arguments": { "prepKind": "learning" } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(lp_res["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("MCP黑椒牛柳"));

    let (st, _, up_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "update_prep_dish",
                "arguments": { "id": prep_id, "name": "MCP黑椒牛柳V2", "prepKind": "wishlist" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(up_res["result"]["isError"], false);

    let (st, _, dp_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": { "name": "delete_prep_dish", "arguments": { "id": prep_id } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dp_res["result"]["isError"], false);

    // 3. create_journal -> list_journals -> update_journal
    let (st, _, cj_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "create_journal",
                "arguments": {
                    "section": "shouza",
                    "title": "MCP做菜手札",
                    "bodyMd": "第一次尝试低温慢煮鸡胸。",
                    "scoreX10": 47
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cj_res["result"]["isError"], false);
    let cj_payload: Value =
        serde_json::from_str(cj_res["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let jid = cj_payload["journal"]["id"].as_str().unwrap().to_string();

    let (st, _, uj_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {
                "name": "update_journal",
                "arguments": { "id": jid, "title": "MCP做菜手札·修订版" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(uj_res["result"]["isError"], false);

    let (st, _, lj_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": { "name": "list_journals", "arguments": { "section": "shouza" } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(lj_res["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("MCP做菜手札·修订版"));
}

#[tokio::test]
async fn drink_order_in_place_update_preserves_owner_and_status_with_acl() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    // Setup admin (Dad) + two regular members (Mom & Kid)
    let (st, dad_hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "饮品权限家",
            "name": "老爸",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dad_cookie = extract_session_cookie(&dad_hdrs);

    let (st, mom_hdrs, mom_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        None,
        Some(json!({ "name": "老妈", "pin": "222222" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mom_cookie = extract_session_cookie(&mom_hdrs);
    let mom_id = mom_res["user"]["id"].as_str().unwrap().to_string();

    let (st, kid_hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        None,
        Some(json!({ "name": "娃", "pin": "333333" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let kid_cookie = extract_session_cookie(&kid_hdrs);

    // Two same-name drinks in different categories
    let (st, _, d_coffee) = send_json(
        &app,
        Method::POST,
        "/api/v1/drinks",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "桂花特调", "category": "coffee" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let coffee_id = d_coffee["drink"]["id"].as_str().unwrap().to_string();

    let (st, _, d_tea) = send_json(
        &app,
        Method::POST,
        "/api/v1/drinks",
        Some(&dad_cookie),
        None,
        Some(json!({ "name": "桂花特调", "category": "tea" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let tea_id = d_tea["drink"]["id"].as_str().unwrap().to_string();

    // Mom creates an order, Dad sets its status to 'making'
    let (st, _, created_ord) = send_json(
        &app,
        Method::POST,
        "/api/v1/drink-orders",
        Some(&mom_cookie),
        None,
        Some(json!({
            "drinkId": coffee_id,
            "date": "2026-12-29",
            "temp": "ice",
            "note": "少糖"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let order_id = created_ord["order"]["id"].as_str().unwrap().to_string();

    let (st, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/drink-orders/{order_id}/status"),
        Some(&dad_cookie),
        None,
        Some(json!({ "status": "making" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Kid sees canEdit=false, canDelete=false and gets 403 on PUT
    let (st, _, kid_list) = send_json(
        &app,
        Method::GET,
        "/api/v1/drink-orders?date=2026-12-29",
        Some(&kid_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(kid_list["orders"][0]["canEdit"], false);
    assert_eq!(kid_list["orders"][0]["canDelete"], false);

    let (st, _, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/drink-orders/{order_id}"),
        Some(&kid_cookie),
        None,
        Some(json!({ "drinkId": tea_id, "temp": "hot", "note": "越权改" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Admin (Dad) edits Mom's order in place -> switches to tea_id while preserving Mom as owner & 'making' status!
    let (st, _, upd_admin) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/drink-orders/{order_id}"),
        Some(&dad_cookie),
        None,
        Some(json!({ "drinkId": tea_id, "temp": "hot", "note": "改热茶版" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd_admin["order"]["id"], order_id);
    assert_eq!(upd_admin["order"]["drinkId"], tea_id);
    assert_eq!(upd_admin["order"]["userId"], mom_id);
    assert_eq!(upd_admin["order"]["status"], "making");
    assert_eq!(upd_admin["order"]["temp"], "hot");
    assert_eq!(upd_admin["order"]["note"], "改热茶版");

    // Mom (original owner) can still edit her own order in place and clear note
    let (st, _, upd_mom) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/drink-orders/{order_id}"),
        Some(&mom_cookie),
        None,
        Some(json!({ "note": "" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd_mom["order"]["id"], order_id);
    assert_eq!(upd_mom["order"]["userId"], mom_id);
    assert_eq!(upd_mom["order"]["status"], "making");
    assert!(upd_mom["order"]["note"].is_null());

    // Strict uniqueness: still only 1 order in DB
    let (st, _, all_orders) = send_json(
        &app,
        Method::GET,
        "/api/v1/drink-orders?date=2026-12-29",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(all_orders["orders"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn journals_score_half_star_null_and_offset_limit_pagination() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, dad_hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "食经分页家",
            "name": "老爸",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dad_cookie = extract_session_cookie(&dad_hdrs);

    // 1. scoreX10 = 5 (0.5 stars) MUST remain 5 (never 50!)
    let (st, _, j_half) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&dad_cookie),
        None,
        Some(json!({
            "section": "shijing",
            "title": "踩雷半星体验",
            "bodyMd": "偏咸",
            "visitedAt": "2026-12-28",
            "venueName": "雷店",
            "city": "上海",
            "cuisineCategory": "快餐",
            "scoreX10": 5
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let half_id = j_half["journal"]["id"].as_str().unwrap().to_string();
    assert_eq!(j_half["journal"]["scoreX10"], 5);

    // 2. Unrated entry MUST preserve null scoreX10
    let (st, _, j_unrated) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&dad_cookie),
        None,
        Some(json!({
            "section": "shijing",
            "title": "未评分随记",
            "bodyMd": "暂不打分",
            "visitedAt": "2026-12-27",
            "venueName": "随缘小馆",
            "city": "杭州",
            "cuisineCategory": "杭帮菜",
            "scoreX10": null
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert!(j_unrated["journal"]["scoreX10"].is_null());

    // 3. Clearing an existing rating via PUT scoreX10=null MUST persist null
    let (st, _, cleared) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{half_id}"),
        Some(&dad_cookie),
        None,
        Some(json!({ "scoreX10": null })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(cleared["journal"]["scoreX10"].is_null());

    // Restore 0.5 via `score: 0.5`
    let (st, _, restored_half) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{half_id}"),
        Some(&dad_cookie),
        None,
        Some(json!({ "score": 0.5 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(restored_half["journal"]["scoreX10"], 5);

    // 4. Bulk insert 103 more entries (total 105) to test offset/limit pagination & minScore filtering
    for i in 1..=103 {
        let day = ((i - 1) % 28) + 1;
        let month = ((i - 1) / 28) + 1;
        let visited_at = format!("2026-{month:02}-{day:02}");
        let (st, _, _) = send_json(
            &app,
            Method::POST,
            "/api/v1/journals",
            Some(&dad_cookie),
            None,
            Some(json!({
                "section": "shijing",
                "title": format!("探店记录 #{i:03}"),
                "bodyMd": "不错",
                "visitedAt": visited_at,
                "venueName": if i == 1 || i == 103 { "老字号面馆" } else { "常去小馆" },
                "city": if i == 103 { "成都" } else { "上海" },
                "cuisineCategory": "面食",
                "scoreX10": if i == 103 { 48 } else { 42 }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
    }

    // Page 1 (offset=0, limit=20)
    let (st, _, p1) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shijing&offset=0&limit=20",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p1["total"], 105);
    assert_eq!(p1["journals"].as_array().unwrap().len(), 20);

    // Page 2 (offset=20, limit=20)
    let (st, _, p2) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shijing&offset=20&limit=20",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p2["total"], 105);
    assert_eq!(p2["journals"].as_array().unwrap().len(), 20);
    assert_ne!(p1["journals"][0]["id"], p2["journals"][0]["id"]);

    // Page 6 (offset=100, limit=20) -> remaining 5 items (includes item #101..#105!)
    let (st, _, p6) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shijing&offset=100&limit=20",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p6["total"], 105);
    assert_eq!(p6["journals"].as_array().unwrap().len(), 5);

    // minScore=3 MUST exclude unrated (null) AND 0.5-star (5) -> strictly 103 matched!
    let (st, _, high_rated) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shijing&minScore=3&offset=0&limit=20",
        Some(&dad_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(high_rated["total"], 103);
}

#[tokio::test]
async fn meal_photos_live_photo_modes_and_shared_media_delete_protection() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "饭局实况测试家",
            "name": "主厨",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Create a meal
    let (st, _, meal_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/meals",
        Some(&cookie),
        None,
        Some(json!({
            "mealType": "dinner",
            "date": "2026-12-29",
            "diningTime": "18:30",
            "deadline": "17:30",
            "title": "年末实况晚餐"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let meal_id = meal_res["id"].as_str().unwrap().to_string();

    // 1. Upload Live Photo to /api/v1/media, attach to BOTH meal (via JSON mediaAssetId) AND journal
    let mp4_shared = make_synthetic_mp4(512, b"isom");
    let motion_jpg = make_android_motion_photo_jpeg(&mp4_shared);
    let b1 = "----SharedLiveMedia";
    let m_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b1}"))
        .body(Body::from(build_multi_file_multipart(
            b1,
            &[],
            &[("image", "MVIMG_001.jpg", Some("image/jpeg"), &motion_jpg)],
        )))
        .unwrap();
    let (st, _, m_raw) = send_raw(&app, m_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let m_json: Value = serde_json::from_slice(&m_raw).unwrap();
    let shared_media_id = m_json["media"]["id"].as_str().unwrap().to_string();
    let shared_live_video_path = m_json["media"]["liveVideoPath"].as_str().unwrap().to_string();
    assert_eq!(m_json["media"]["kind"], "live_photo");

    // Attach shared mediaAssetId to meal via JSON Body
    let (st, _, p1_res) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/meals/{meal_id}/photos"),
        Some(&cookie),
        None,
        Some(json!({ "mediaAssetId": shared_media_id, "source": "meal" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let p1_id = p1_res["photo"]["id"].as_str().unwrap().to_string();
    assert_eq!(p1_res["photo"]["kind"], "live_photo");
    assert_eq!(p1_res["photo"]["mediaAssetId"], shared_media_id);
    assert_eq!(p1_res["photo"]["liveVideoPath"], shared_live_video_path);

    // Also link same mediaAssetId in a 尚膳司手札 journal
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "title": "共享实况手札",
            "bodyMd": "引用同一份实况素材",
            "mediaIds": [shared_media_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // 2. Upload paired cover + QuickTime MOV directly to POST /api/v1/meals/{id}/photos
    let still_jpg = make_tiny_jpeg();
    let mov_bytes = make_synthetic_mp4(640, b"qt  ");
    let b2 = "----MealPairedLive";
    let p2_req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/meals/{meal_id}/photos"))
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b2}"))
        .body(Body::from(build_multi_file_multipart(
            b2,
            &[("source", "meal"), ("durationMs", "2800")],
            &[
                ("file", "IMG_002.jpg", Some("image/jpeg"), &still_jpg),
                ("video", "IMG_002.mov", Some("video/quicktime"), &mov_bytes),
            ],
        )))
        .unwrap();
    let (st, _, p2_raw) = send_raw(&app, p2_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let p2_json: Value = serde_json::from_slice(&p2_raw).unwrap();
    assert_eq!(p2_json["photo"]["kind"], "live_photo");
    assert_eq!(p2_json["photo"]["liveVideoMime"], "video/quicktime");
    assert_eq!(p2_json["photo"]["liveDurationMs"], 2800);
    assert!(p2_json["photo"]["mediaAssetId"].as_str().is_some());

    // 3. Upload single-file Android Motion Photo directly to POST /api/v1/meals/{id}/photos
    let b3 = "----MealDirectMotion";
    let p3_req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/meals/{meal_id}/photos"))
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b3}"))
        .body(Body::from(build_multi_file_multipart(
            b3,
            &[("source", "meal")],
            &[("file", "MVIMG_003.jpg", Some("image/jpeg"), &motion_jpg)],
        )))
        .unwrap();
    let (st, _, p3_raw) = send_raw(&app, p3_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let p3_json: Value = serde_json::from_slice(&p3_raw).unwrap();
    assert_eq!(p3_json["photo"]["kind"], "live_photo");
    assert_eq!(p3_json["photo"]["liveVideoMime"], "video/mp4");

    // 4. GET /api/v1/meals/{id} returns all 3 live photos hydrated with liveVideoPath + liveVideoMime
    let (st, _, detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/meals/{meal_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let photos = detail["photos"].as_array().unwrap();
    assert_eq!(photos.len(), 3);
    for p in photos {
        assert_eq!(p["kind"], "live_photo");
        assert!(p["mediaAssetId"].as_str().is_some());
        assert!(p["liveVideoPath"].as_str().is_some());
        assert!(p["liveVideoMime"].as_str().is_some());
    }

    // 5. Deleting meal_photo p1 MUST NOT delete the shared media_assets row or its disk files!
    let (st, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/photos/{p1_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, still_media) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/media/{shared_media_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(still_media["media"]["kind"], "live_photo");

    // Video file on disk MUST still stream cleanly
    let vid_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/uploads/{shared_live_video_path}"))
        .header(COOKIE, &cookie)
        .header("Range", "bytes=0-31")
        .body(Body::empty())
        .unwrap();
    let (st, _, range_bytes) = send_raw(&app, vid_req).await;
    assert_eq!(st, StatusCode::PARTIAL_CONTENT);
    assert_eq!(range_bytes.len(), 32);
}

#[tokio::test]
async fn mcp_add_meal_photo_and_get_meal_detail_end_to_end() {
    use base64::engine::general_purpose::STANDARD as BASE64_STD;
    use base64::Engine;

    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "MCP饭局传图家",
            "name": "主厨",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    let (st, _, rec_tok) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "记录Bot", "preset": "recorder" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_token = rec_tok["token"].as_str().unwrap().to_string();

    let (st, _, ro_tok) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "只读Bot", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let ro_token = ro_tok["token"].as_str().unwrap().to_string();

    // Create a meal via MCP
    let (st, _, cm_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "create_meal",
                "arguments": {
                    "mealType": "dinner",
                    "date": "2026-12-29",
                    "diningTime": "18:30",
                    "deadline": "17:30",
                    "title": "MCP晚餐"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cm_payload: Value =
        serde_json::from_str(cm_res["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let meal_id = cm_payload["id"].as_str().unwrap().to_string();

    // Upload a Live Photo via /api/v1/media
    let mp4 = make_synthetic_mp4(400, b"mp42");
    let motion_jpg = make_android_motion_photo_jpeg(&mp4);
    let b1 = "----McpMediaUpload";
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(AUTHORIZATION, format!("Bearer {rec_token}"))
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b1}"))
        .body(Body::from(build_multi_file_multipart(
            b1,
            &[],
            &[("image", "MVIMG.jpg", Some("image/jpeg"), &motion_jpg)],
        )))
        .unwrap();
    let (st, _, raw) = send_raw(&app, req).await;
    assert_eq!(st, StatusCode::CREATED);
    let m_json: Value = serde_json::from_slice(&raw).unwrap();
    let media_id = m_json["media"]["id"].as_str().unwrap().to_string();

    // Readonly token MUST be denied by add_meal_photo
    let (st, _, ro_err) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "add_meal_photo",
                "arguments": { "mealId": meal_id, "mediaAssetId": media_id }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ro_err["result"]["isError"], true);
    assert!(ro_err["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("TOKEN_SCOPE_DENIED"));

    // Recorder calls add_meal_photo with mediaAssetId + idempotencyKey
    let (st, _, add1) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "add_meal_photo",
                "arguments": {
                    "mealId": meal_id,
                    "mediaAssetId": media_id,
                    "source": "meal",
                    "idempotencyKey": "mcp-photo-idem-01"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(add1["result"]["isError"], false);
    let p1: Value =
        serde_json::from_str(add1["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let p1_id = p1["photo"]["id"].as_str().unwrap().to_string();
    assert_eq!(p1["photo"]["kind"], "live_photo");
    assert_eq!(p1["photo"]["mediaAssetId"], media_id);

    // Replay with same idempotencyKey returns identical photo without duplicating
    let (st, _, add1_replay) = send_json(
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
                "name": "add_meal_photo",
                "arguments": {
                    "mealId": meal_id,
                    "mediaAssetId": media_id,
                    "source": "meal",
                    "idempotencyKey": "mcp-photo-idem-01"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let p1_replay: Value =
        serde_json::from_str(add1_replay["result"]["content"][0]["text"].as_str().unwrap())
            .unwrap();
    assert_eq!(p1_replay["photo"]["id"], p1_id);

    // Also attach raw Android Motion Photo via imageBase64
    let (st, _, add2) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "add_meal_photo",
                "arguments": {
                    "mealId": meal_id,
                    "imageBase64": BASE64_STD.encode(&motion_jpg),
                    "source": "meal"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(add2["result"]["isError"], false);
    let p2: Value =
        serde_json::from_str(add2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(p2["photo"]["kind"], "live_photo");

    // Verify via MCP get_meal_detail (readonly token has read:meals -> succeeds!)
    let (st, _, gmd) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "get_meal_detail",
                "arguments": { "mealId": meal_id }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(gmd["result"]["isError"], false);
    let detail: Value =
        serde_json::from_str(gmd["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(detail["meal"]["id"], meal_id);
    assert_eq!(detail["photos"].as_array().unwrap().len(), 2);
    assert_eq!(detail["photos"][0]["id"], p1_id);
    assert_eq!(detail["photos"][0]["kind"], "live_photo");
    assert_eq!(detail["photos"][0]["mediaAssetId"], media_id);
    assert_eq!(detail["photos"][1]["kind"], "live_photo");
}

#[tokio::test]
async fn motion_photo_hardened_vendors_ultra_hdr_samsung_huawei() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "全机型实况测试家",
            "name": "测试员",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    let primary = make_tiny_jpeg();
    let gainmap = make_tiny_jpeg();
    let clean_mp4 = make_synthetic_mp4(520, b"mp42");

    // 1. Ultra HDR GainMap XMP (Primary + GainMap + MotionPhoto)
    let xmp = format!(
        r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/"><Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0" Item:Padding="0"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="GainMap" Item:Length="{}" Item:Padding="0"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="{}" Item:Padding="0"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta>"#,
        gainmap.len(),
        clean_mp4.len()
    );
    let mut xmp_payload = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
    xmp_payload.extend_from_slice(xmp.as_bytes());
    let seg_len = (xmp_payload.len() + 2) as u16;
    let mut ultra_hdr = Vec::new();
    ultra_hdr.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1]);
    ultra_hdr.extend_from_slice(&seg_len.to_be_bytes());
    ultra_hdr.extend_from_slice(&xmp_payload);
    ultra_hdr.extend_from_slice(&primary[2..]);
    ultra_hdr.extend_from_slice(&gainmap);
    ultra_hdr.extend_from_slice(&clean_mp4);

    // 2. Samsung MotionPhoto_Data + SEFT trailer
    let mut samsung = primary.clone();
    samsung.extend_from_slice(b"MotionPhoto_Data");
    samsung.extend_from_slice(&clean_mp4);
    samsung.extend_from_slice(b"\x01\x00\x00\x00SamsungMetadataSEFT");

    // 3. Huawei padding + LIVE_ trailer
    let mut huawei = primary.clone();
    huawei.extend_from_slice(&[0u8; 16]);
    huawei.extend_from_slice(&clean_mp4);
    huawei.extend_from_slice(b"LIVE_00000520\x00\x00hwlive_trailer");

    for (label, blob) in [
        ("ultrahdr.jpg", ultra_hdr),
        ("samsung.jpg", samsung),
        ("huawei.jpg", huawei),
    ] {
        let boundary = format!("----Vendor-{label}");
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/media")
            .header(COOKIE, &cookie)
            .header(
                CONTENT_TYPE,
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(Body::from(build_multi_file_multipart(
                &boundary,
                &[],
                &[("image", label, Some("image/jpeg"), &blob)],
            )))
            .unwrap();
        let (st, _, raw) = send_raw(&app, req).await;
        assert_eq!(st, StatusCode::CREATED, "{label} upload must succeed");
        let parsed: Value = serde_json::from_slice(&raw).unwrap();
        assert_eq!(parsed["media"]["kind"], "live_photo", "{label} must be live_photo");
        let vp = parsed["media"]["liveVideoPath"].as_str().unwrap();

        // Download stored video and verify it is exact clean MP4 (trailers stripped!)
        let dl_req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/uploads/{vp}"))
            .header(COOKIE, &cookie)
            .body(Body::empty())
            .unwrap();
        let (st, _, dl_bytes) = send_raw(&app, dl_req).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(
            dl_bytes.as_slice(),
            clean_mp4.as_slice(),
            "{label} extracted video must match clean MP4 without trailing vendor garbage"
        );
    }
}

#[tokio::test]
async fn journals_shouza_filters_category_dish_has_live_and_facets() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "手札分类家",
            "name": "主厨",
            "pin": "111111"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Create two dishes
    let (st, _, d1) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({ "name": "红烧肉", "category": "meat" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dish1_id = d1["dish"]["id"].as_str().unwrap().to_string();

    let (st, _, d2) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({ "name": "番茄炒蛋", "category": "veg" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dish2_id = d2["dish"]["id"].as_str().unwrap().to_string();

    // Upload 1 live photo & 1 static photo
    let mp4 = make_synthetic_mp4(320, b"isom");
    let motion_jpg = make_android_motion_photo_jpeg(&mp4);
    let static_jpg = make_tiny_jpeg();

    let b1 = "----ShouzaLive";
    let (st, _, m1_raw) = send_raw(
        &app,
        Request::builder()
            .method(Method::POST)
            .uri("/api/v1/media")
            .header(COOKIE, &cookie)
            .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b1}"))
            .body(Body::from(build_multi_file_multipart(
                b1,
                &[],
                &[("image", "live.jpg", Some("image/jpeg"), &motion_jpg)],
            )))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let live_mid = serde_json::from_slice::<Value>(&m1_raw).unwrap()["media"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let b2 = "----ShouzaStatic";
    let (st, _, m2_raw) = send_raw(
        &app,
        Request::builder()
            .method(Method::POST)
            .uri("/api/v1/media")
            .header(COOKIE, &cookie)
            .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b2}"))
            .body(Body::from(build_multi_file_multipart(
                b2,
                &[],
                &[("image", "static.jpg", Some("image/jpeg"), &static_jpg)],
            )))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let static_mid = serde_json::from_slice::<Value>(&m2_raw).unwrap()["media"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Create 3 shouza entries across 2 categories, 2 years, tags, dishes, live vs static
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "title": "年末炖红烧肉复盘",
            "bodyMd": "冰糖炒糖色火候刚刚好",
            "visitedAt": "2026-12-29",
            "cuisineCategory": "练菜复盘",
            "tags": ["炖煮", "火候"],
            "mediaIds": [live_mid],
            "dishIds": [dish1_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "title": "家常晚餐记录",
            "bodyMd": "红烧肉配番茄炒蛋",
            "visitedAt": "2026-12-28",
            "cuisineCategory": "每日做饭",
            "tags": ["家常", "炖煮"],
            "mediaIds": [static_mid],
            "dishIds": [dish1_id, dish2_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "title": "去年冬至炖锅笔记",
            "bodyMd": "去年的经验",
            "visitedAt": "2025-12-21",
            "cuisineCategory": "食谱心得",
            "tags": ["火候"],
            "dishIds": [dish2_id]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // 1. Check facets (categories, tags, dishes, years)
    let (st, _, all_sz) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(all_sz["total"], 3);
    let facets = &all_sz["facets"];
    assert_eq!(facets["categories"].as_array().unwrap().len(), 3);
    assert_eq!(facets["years"].as_array().unwrap().len(), 2);
    let tag_facets = facets["tags"].as_array().unwrap();
    assert!(tag_facets.iter().any(|t| t["name"] == "炖煮" && t["count"] == 2));
    assert!(tag_facets.iter().any(|t| t["name"] == "火候" && t["count"] == 2));
    let dish_facets = facets["dishes"].as_array().unwrap();
    assert!(dish_facets
        .iter()
        .any(|d| d["id"] == dish1_id && d["name"] == "红烧肉" && d["count"] == 2));
    assert!(dish_facets
        .iter()
        .any(|d| d["id"] == dish2_id && d["name"] == "番茄炒蛋" && d["count"] == 2));

    // 2. Filter by category
    let (st, _, by_cat) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&category=%E6%AF%8F%E6%97%A5%E5%81%9A%E9%A5%AD",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(by_cat["total"], 1);
    assert_eq!(by_cat["journals"][0]["title"], "家常晚餐记录");

    // 3. Filter by dishId
    let (st, _, by_dish) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/journals?section=shouza&dishId={dish1_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(by_dish["total"], 2);

    // 4. Filter by hasLive=1 and hasLive=0
    let (st, _, live_only) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&hasLive=1",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(live_only["total"], 1);
    assert_eq!(live_only["journals"][0]["title"], "年末炖红烧肉复盘");
    assert_eq!(live_only["journals"][0]["hasLivePhoto"], true);

    let (st, _, non_live) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&hasLive=0",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(non_live["total"], 2);
}

#[tokio::test]
async fn shouza_note_type_pagination_and_facets_server_filtering() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "手札分页家",
            "name": "主厨",
            "pin": "222222"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Create 2 dishes for dishId + tag combo filtering
    let (st, _, d1) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({ "name": "葱油拌面", "category": "staple" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dish1_id = d1["dish"]["id"].as_str().unwrap().to_string();

    let (st, _, d2) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes",
        Some(&cookie),
        None,
        Some(json!({ "name": "番茄牛腩", "category": "meat" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dish2_id = d2["dish"]["id"].as_str().unwrap().to_string();

    // Seed 26 shouza notes: 10 daily, 6 recipe, 5 practice, 3 tip, 2 unclassified
    let specs: Vec<(Option<&str>, &str, Vec<&str>, Vec<String>)> = vec![
        // 10 daily (2 match dish1 + 快手)
        (Some("daily"), "2026-12-28", vec!["快手"], vec![dish1_id.clone()]),
        (Some("daily"), "2026-12-27", vec!["快手"], vec![dish1_id.clone()]),
        (Some("daily"), "2026-12-26", vec!["家常"], vec![dish2_id.clone()]),
        (Some("daily"), "2026-12-25", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-24", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-23", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-22", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-21", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-20", vec!["家常"], vec![]),
        (Some("daily"), "2026-12-19", vec!["家常"], vec![]),
        // 6 recipe (1 matches dish1 + 快手)
        (Some("recipe"), "2026-12-18", vec!["快手", "火候"], vec![dish1_id.clone()]),
        (Some("recipe"), "2026-12-17", vec!["火候"], vec![dish2_id.clone()]),
        (Some("recipe"), "2026-12-16", vec!["火候"], vec![]),
        (Some("recipe"), "2026-12-15", vec!["火候"], vec![]),
        (Some("recipe"), "2026-12-14", vec!["火候"], vec![]),
        (Some("recipe"), "2026-12-13", vec!["火候"], vec![]),
        // 5 practice (1 matches dish1 + 快手)
        (Some("practice"), "2026-12-12", vec!["快手"], vec![dish1_id.clone()]),
        (Some("practice"), "2026-12-11", vec!["复盘"], vec![dish2_id.clone()]),
        (Some("practice"), "2026-12-10", vec!["复盘"], vec![]),
        (Some("practice"), "2026-12-09", vec!["复盘"], vec![]),
        (Some("practice"), "2026-12-08", vec!["复盘"], vec![]),
        // 3 tip
        (Some("tip"), "2026-12-07", vec!["技巧"], vec![]),
        (Some("tip"), "2026-12-06", vec!["技巧"], vec![]),
        (Some("tip"), "2026-12-05", vec!["技巧"], vec![]),
        // 2 unclassified (omitted + unknown string — never inferred!)
        (None, "2026-12-04", vec!["快手"], vec![dish1_id.clone()]),
        (Some("not_a_real_type"), "2026-12-03", vec!["旧稿"], vec![]),
    ];

    let mut created_ids = Vec::new();
    for (idx, (nt, date, tags, dishes)) in specs.into_iter().enumerate() {
        let mut payload = json!({
            "section": "shouza",
            "title": format!("手札样本 #{:02}", idx + 1),
            "bodyMd": format!("第 {} 篇测试正文", idx + 1),
            "visitedAt": date,
            "tags": tags,
            "dishIds": dishes
        });
        if let Some(t) = nt {
            payload["noteType"] = json!(t);
        }
        let (st, _, res) = send_json(
            &app,
            Method::POST,
            "/api/v1/journals",
            Some(&cookie),
            None,
            Some(payload),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        created_ids.push(res["id"].as_str().unwrap().to_string());
    }

    // 1. Paginate all 26 entries (limit=10 -> 10 + 10 + 6, zero overlap)
    let mut seen = std::collections::HashSet::new();
    for (offset, expected_len) in [(0usize, 10usize), (10, 10), (20, 6)] {
        let (st, _, page) = send_json(
            &app,
            Method::GET,
            &format!("/api/v1/journals?section=shouza&sort=visited_desc&offset={offset}&limit=10"),
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(page["total"], 26);
        let counts = &page["facets"]["noteTypeCounts"];
        assert_eq!(counts["daily"], 10);
        assert_eq!(counts["recipe"], 6);
        assert_eq!(counts["practice"], 5);
        assert_eq!(counts["tip"], 3);
        assert_eq!(counts["unclassified"], 2);
        let items = page["journals"].as_array().unwrap();
        assert_eq!(items.len(), expected_len);
        for item in items {
            let id = item["id"].as_str().unwrap().to_string();
            assert!(seen.insert(id), "duplicate id across server pages");
        }
    }
    assert_eq!(seen.len(), 26);

    // 2. noteQuick=daily -> strictly 10 daily entries
    let (st, _, daily_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&noteQuick=daily&limit=20",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(daily_res["total"], 10);
    assert!(daily_res["journals"]
        .as_array()
        .unwrap()
        .iter()
        .all(|j| j["noteType"] == "daily"));

    // 3. noteQuick=insights -> strictly 14 (6+5+3), paginates 10 + 4, NEVER leaks unclassified/daily
    let mut insight_ids = std::collections::HashSet::new();
    for (offset, expected_len) in [(0usize, 10usize), (10, 4)] {
        let (st, _, ins_res) = send_json(
            &app,
            Method::GET,
            &format!("/api/v1/journals?section=shouza&noteQuick=insights&offset={offset}&limit=10"),
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(ins_res["total"], 14);
        let items = ins_res["journals"].as_array().unwrap();
        assert_eq!(items.len(), expected_len);
        for item in items {
            let nt = item["noteType"].as_str().expect("insights must never include null");
            assert!(matches!(nt, "recipe" | "practice" | "tip"));
            assert!(insight_ids.insert(item["id"].as_str().unwrap().to_string()));
        }
    }
    assert_eq!(insight_ids.len(), 14);

    // 4. noteType=unclassified -> strictly 2 legacy entries with noteType=null
    let (st, _, unc_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&noteType=unclassified",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(unc_res["total"], 2);
    assert!(unc_res["journals"]
        .as_array()
        .unwrap()
        .iter()
        .all(|j| j["noteType"].is_null()));

    // 5. Exact noteType overrides conflicting noteQuick
    let (st, _, override_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&noteQuick=daily&noteType=recipe",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(override_res["total"], 6);
    assert!(override_res["journals"]
        .as_array()
        .unwrap()
        .iter()
        .all(|j| j["noteType"] == "recipe"));

    // 6. Combo dishId + tag: noteTypeCounts reflects dish+tag intersection (2 daily, 1 recipe, 1 practice, 0 tip, 1 unclassified)
    //    while noteQuick=insights narrows results to 2, and facets.dishes still exposes all 2 dishes!
    let (st, _, combo_res) = send_json(
        &app,
        Method::GET,
        &format!(
            "/api/v1/journals?section=shouza&dishId={dish1_id}&tag=%E5%BF%AB%E6%89%8B&noteQuick=insights"
        ),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(combo_res["total"], 2);
    let combo_counts = &combo_res["facets"]["noteTypeCounts"];
    assert_eq!(combo_counts["daily"], 2);
    assert_eq!(combo_counts["recipe"], 1);
    assert_eq!(combo_counts["practice"], 1);
    assert_eq!(combo_counts["tip"], 0);
    assert_eq!(combo_counts["unclassified"], 1);
    assert_eq!(combo_res["facets"]["dishes"].as_array().unwrap().len(), 2);

    // 7. Update persistence: omitting noteType preserves it, setting new value updates it, setting null clears it
    let target_id = &created_ids[0];
    let (st, _, u1) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{target_id}"),
        Some(&cookie),
        None,
        Some(json!({ "title": "修改标题保留类型" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(u1["journal"]["noteType"], "daily");

    let (st, _, u2) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{target_id}"),
        Some(&cookie),
        None,
        Some(json!({ "noteType": "tip" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(u2["journal"]["noteType"], "tip");

    let (st, _, u3) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{target_id}"),
        Some(&cookie),
        None,
        Some(json!({ "noteType": null })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(u3["journal"]["noteType"].is_null());
}

#[tokio::test]
async fn journals_dish_limit_50_tag_case_normalization_and_date_ordered_pagination() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "边界校验家",
            "name": "主厨",
            "pin": "333333"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Seed 51 dishes via batch endpoint
    let batch_dishes: Vec<Value> = (1..=51)
        .map(|i| json!({ "name": format!("测试菜品 #{i:02}"), "category": "meat" }))
        .collect();
    let (st, _, batch_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/dishes/batch",
        Some(&cookie),
        None,
        Some(json!({ "dishes": batch_dishes })),
    )
    .await;
    assert!(st == StatusCode::OK || st == StatusCode::CREATED);
    let all_dish_ids: Vec<String> = batch_res["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    assert_eq!(all_dish_ids.len(), 51);

    // 1. Submitting 51 dishes -> explicit 400 TOO_MANY_DISHES (never silent truncation!)
    let (st, _, too_many_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "noteType": "practice",
            "title": "超过50菜应被拒绝",
            "bodyMd": "测试边界",
            "visitedAt": "2026-12-29",
            "dishIds": all_dish_ids
        })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(too_many_res["error"]["code"], "TOO_MANY_DISHES");

    // 2. Submitting 41 dishes -> ALL 41 persisted intact (including #41!)
    let dish_ids_41: Vec<String> = all_dish_ids[..41].to_vec();
    let (st, _, saved_41) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "noteType": "practice",
            "title": "41菜完整保存手札",
            "bodyMd": "完整保留41道关联菜品",
            "visitedAt": "2026-12-28",
            "tags": ["BBQ", "bbq"],
            "dishIds": dish_ids_41
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let id_41 = saved_41["id"].as_str().unwrap().to_string();
    assert_eq!(saved_41["dishes"].as_array().unwrap().len(), 41);
    assert_eq!(saved_41["dishes"][40]["id"], dish_ids_41[40]);

    // Updating an existing journal with 51 dishes also returns 400 TOO_MANY_DISHES
    let (st, _, put_too_many) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/journals/{id_41}"),
        Some(&cookie),
        None,
        Some(json!({ "dishIds": all_dish_ids })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(put_too_many["error"]["code"], "TOO_MANY_DISHES");

    // 3. Tag case normalization: "BBQ" and "bbq" merge into a single facet with count=2 matching filter total=2
    let (st, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "noteType": "daily",
            "title": "小写bbq手札",
            "bodyMd": "验证大小写标签聚合一致",
            "visitedAt": "2026-12-27",
            "tags": ["bbq"]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // 4. Old pinned entry (2024-01-01) must NOT jump ahead of 2026 entries in shouza timeline pagination
    let (st, _, pinned_old) = send_json(
        &app,
        Method::POST,
        "/api/v1/journals",
        Some(&cookie),
        None,
        Some(json!({
            "section": "shouza",
            "noteType": "tip",
            "title": "2024旧置顶笔记",
            "bodyMd": "不应打乱按日期排序的时间线分页",
            "visitedAt": "2024-01-01",
            "pinned": true
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let old_pinned_id = pinned_old["id"].as_str().unwrap().to_string();

    let (st, _, list_all) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&sort=visited_desc&offset=0&limit=2",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let bbq_facets: Vec<&Value> = list_all["facets"]["tags"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["name"].as_str().unwrap().eq_ignore_ascii_case("bbq"))
        .collect();
    assert_eq!(bbq_facets.len(), 1, "BBQ and bbq must merge into 1 facet");
    assert_eq!(bbq_facets[0]["count"], 2);

    // Page 1 (limit=2) must contain 2026-12-28 and 2026-12-27; old pinned 2024-01-01 must appear on page 2!
    let p1 = list_all["journals"].as_array().unwrap();
    assert_eq!(p1[0]["visitedAt"], "2026-12-28");
    assert_eq!(p1[1]["visitedAt"], "2026-12-27");

    let (st, _, list_p2) = send_json(
        &app,
        Method::GET,
        "/api/v1/journals?section=shouza&sort=visited_desc&offset=2&limit=2",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let p2 = list_p2["journals"].as_array().unwrap();
    assert_eq!(p2.len(), 1);
    assert_eq!(p2[0]["id"], old_pinned_id);

    // Filtering by tag=BBQ or tag=bbq both match exact 2 entries
    for qtag in ["BBQ", "bbq"] {
        let (st, _, by_tag) = send_json(
            &app,
            Method::GET,
            &format!("/api/v1/journals?section=shouza&tag={qtag}"),
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(by_tag["total"], 2);
    }
}

#[tokio::test]
async fn dish_create_update_and_multi_photo_auto_unpack_android_motion_photo() {
    let (_tmp, state) = test_state();
    let app = build_app(state);

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({
            "familyName": "菜品实况测试家",
            "name": "主厨",
            "pin": "444444"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // 1. Create a dish with a single-file Android Motion Photo (MVIMG) -> auto-unpacks into media_assets
    let mp4_create = make_synthetic_mp4(3072, b"mp42");
    let motion_create = make_android_motion_photo_jpeg(&mp4_create);
    let b_create = "----DishCreateMotionPhoto";
    let req_create = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/dishes")
        .header(COOKIE, &cookie)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={b_create}"),
        )
        .body(Body::from(build_multi_file_multipart(
            b_create,
            &[
                ("name", "实况红烧排骨"),
                ("category", "meat"),
                ("durationMs", "1850"),
            ],
            &[("image", "MVIMG_20261231_01.jpg", Some("image/jpeg"), &motion_create)],
        )))
        .unwrap();
    let (st, _, raw_create) = send_raw(&app, req_create).await;
    assert_eq!(
        st,
        StatusCode::CREATED,
        "dish create failed: {}",
        String::from_utf8_lossy(&raw_create)
    );
    let created: Value = serde_json::from_slice(&raw_create).unwrap();
    let dish_id = created["dish"]["id"].as_str().unwrap().to_string();
    let cover_image = created["dish"]["imagePath"].as_str().unwrap();
    assert!(
        cover_image.ends_with(".webp"),
        "dishes.image_path must remain static webp cover: {cover_image}"
    );
    let created_photos = created["dish"]["photos"].as_array().unwrap();
    assert_eq!(created_photos.len(), 1);
    assert_eq!(created_photos[0]["kind"], "live_photo");
    assert!(created_photos[0]["mediaAssetId"].as_str().is_some());
    assert_eq!(created_photos[0]["liveVideoMime"], "video/mp4");
    assert_eq!(created_photos[0]["liveDurationMs"], 1850);
    let create_video_path = created_photos[0]["liveVideoPath"].as_str().unwrap().to_string();
    assert!(create_video_path.ends_with(".mp4"));

    // 2. Append a Xiaomi Ultra HDR GainMap Motion Photo via POST /api/v1/dishes/{id}/photos
    let primary_jpg = make_tiny_jpeg();
    let gainmap_jpg = make_tiny_jpeg();
    let mp4_ultra = make_synthetic_mp4(4096, b"isom");
    let xmp_ultra = format!(
        r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
        <rdf:Description xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/">
          <Container:Directory><rdf:Seq>
            <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0" Item:Padding="0"/></rdf:li>
            <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="GainMap" Item:Length="{}" Item:Padding="0"/></rdf:li>
            <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="{}" Item:Padding="0"/></rdf:li>
          </rdf:Seq></Container:Directory>
        </rdf:Description></rdf:RDF></x:xmpmeta>"#,
        gainmap_jpg.len(),
        mp4_ultra.len()
    );
    let mut xmp_payload = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
    xmp_payload.extend_from_slice(xmp_ultra.as_bytes());
    let seg_len = (xmp_payload.len() + 2) as u16;
    let mut ultra_blob = Vec::new();
    ultra_blob.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1]);
    ultra_blob.extend_from_slice(&seg_len.to_be_bytes());
    ultra_blob.extend_from_slice(&xmp_payload);
    ultra_blob.extend_from_slice(&primary_jpg[2..]);
    ultra_blob.extend_from_slice(&gainmap_jpg);
    ultra_blob.extend_from_slice(&mp4_ultra);

    let b_add_live = "----DishPhotoAddLive";
    let req_add_live = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/dishes/{dish_id}/photos"))
        .header(COOKIE, &cookie)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={b_add_live}"),
        )
        .body(Body::from(build_multi_file_multipart(
            b_add_live,
            &[("liveDurationMs", "2400")],
            &[("image", "MVIMG_XIAOMI_ULTRA.jpg", Some("image/jpeg"), &ultra_blob)],
        )))
        .unwrap();
    let (st, _, raw_add_live) = send_raw(&app, req_add_live).await;
    assert_eq!(
        st,
        StatusCode::CREATED,
        "add live dish photo failed: {}",
        String::from_utf8_lossy(&raw_add_live)
    );
    let add_live: Value = serde_json::from_slice(&raw_add_live).unwrap();
    assert_eq!(add_live["photo"]["kind"], "live_photo");
    assert!(add_live["photo"]["mediaAssetId"].as_str().is_some());
    assert_eq!(add_live["photo"]["liveVideoMime"], "video/mp4");
    assert_eq!(add_live["photo"]["liveDurationMs"], 2400);
    let ultra_video_path = add_live["photo"]["liveVideoPath"].as_str().unwrap().to_string();
    assert!(ultra_video_path.ends_with(".mp4"));

    // Verify HTTP 206 Partial Content streaming on extracted dish live photo video
    let (st, hdrs, slice) = send_raw(
        &app,
        Request::builder()
            .method(Method::GET)
            .uri(format!("/api/uploads/{ultra_video_path}"))
            .header(COOKIE, &cookie)
            .header("range", "bytes=0-511")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        hdrs.get("content-range").and_then(|v| v.to_str().ok()),
        Some("bytes 0-511/4096")
    );
    assert_eq!(slice.as_slice(), &mp4_ultra[0..512]);

    // 3. Append a pure static JPEG via POST /api/v1/dishes/{id}/photos -> kind == "image", NO live fields
    let static_jpg = make_tiny_jpeg();
    let b_add_static = "----DishPhotoAddStatic";
    let req_add_static = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/dishes/{dish_id}/photos"))
        .header(COOKIE, &cookie)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={b_add_static}"),
        )
        .body(Body::from(build_multi_file_multipart(
            b_add_static,
            &[],
            &[("image", "static_dish.jpg", Some("image/jpeg"), &static_jpg)],
        )))
        .unwrap();
    let (st, _, raw_add_static) = send_raw(&app, req_add_static).await;
    assert_eq!(st, StatusCode::CREATED);
    let add_static: Value = serde_json::from_slice(&raw_add_static).unwrap();
    assert_eq!(add_static["photo"]["kind"], "image");
    assert!(add_static["photo"]["mediaAssetId"].is_null());
    assert!(add_static["photo"]["liveVideoPath"].is_null());
    assert!(add_static["photo"]["liveVideoMime"].is_null());

    // 4. Update dish with Samsung MotionPhoto_Data + SEFT trailer -> cover dish_photos updated to new live_photo
    let mp4_samsung = make_synthetic_mp4(2560, b"mp42");
    let mut samsung_blob = make_tiny_jpeg();
    samsung_blob.extend_from_slice(b"MotionPhoto_Data");
    samsung_blob.extend_from_slice(&mp4_samsung);
    samsung_blob.extend_from_slice(b"SEFT_FOOTER_1234");
    let b_upd = "----DishUpdateMotionPhoto";
    let req_upd = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/dishes/{dish_id}"))
        .header(COOKIE, &cookie)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={b_upd}"),
        )
        .body(Body::from(build_multi_file_multipart(
            b_upd,
            &[("name", "实况红烧排骨·升级")],
            &[("image", "20261231_samsung.jpg", Some("image/jpeg"), &samsung_blob)],
        )))
        .unwrap();
    let (st, _, raw_upd) = send_raw(&app, req_upd).await;
    assert_eq!(
        st,
        StatusCode::OK,
        "dish update failed: {}",
        String::from_utf8_lossy(&raw_upd)
    );
    let updated: Value = serde_json::from_slice(&raw_upd).unwrap();
    let upd_photos = updated["dish"]["photos"].as_array().unwrap();
    assert_eq!(upd_photos.len(), 3);
    assert_eq!(upd_photos[0]["isCover"], true);
    assert_eq!(upd_photos[0]["kind"], "live_photo");
    let upd_video = upd_photos[0]["liveVideoPath"].as_str().unwrap();
    assert_ne!(upd_video, create_video_path);

    // 5. GET /api/v1/menu hydrates all 3 photos (2 live_photo + 1 static image) accurately
    let (st, _, menu_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/menu?stage=formal",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dish_entry = menu_res["dishes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == dish_id)
        .expect("dish in menu");
    let hydrated = dish_entry["photos"].as_array().unwrap();
    assert_eq!(hydrated.len(), 3);
    assert_eq!(
        hydrated.iter().filter(|p| p["kind"] == "live_photo").count(),
        2
    );
    assert_eq!(hydrated.iter().filter(|p| p["kind"] == "image").count(), 1);
}

// ── Test 28: v3 -> v4 lossless idempotent migration for fridge_items ──

#[test]
fn fridge_migration_v3_to_v4_lossless_and_idempotent() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("app.db");

    // Simulate an existing production v3 database (has _gancook_v2_migrations=1..3, no fridge_items yet)
    {
        let conn = Connection::open(&db_path).unwrap();
        gancook_server::db::run_migrations(&conn).unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS fridge_items;
             DELETE FROM _gancook_v2_migrations WHERE version >= 4;
             INSERT INTO users (id, name, password_hash, is_admin)
                 VALUES ('u-v3', '老妈', '$2b$10$legacyhashplaceholder000000000000000000000000000000000', 1);
             INSERT INTO dishes (id, name, category, created_by)
                 VALUES ('d-v3', '清蒸鲈鱼', 'meat', 'u-v3');",
        )
        .unwrap();
    }

    // Upgrade via init_db -> v4 migration creates fridge_items + index without losing v3 data
    let pool = init_db(&db_path).expect("upgrade v3 to v4");
    let conn = pool.get().unwrap();

    let v4_applied: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM _gancook_v2_migrations WHERE version = 4)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(v4_applied, "migration version 4 should be recorded");

    let has_table: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='fridge_items')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(has_table, "fridge_items table should exist");

    let has_index: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_fridge_items_family_status_expires')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(has_index, "composite fridge index should exist");

    // Verify sticker_key column exists
    let mut stmt = conn.prepare("PRAGMA table_info(fridge_items)").unwrap();
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert!(cols.contains(&"sticker_key".to_string()));
    assert!(cols.contains(&"family_id".to_string()));

    // Verify pre-existing v3 rows survived untouched
    let dish_name: String = conn
        .query_row("SELECT name FROM dishes WHERE id = 'd-v3'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(dish_name, "清蒸鲈鱼");

    // Running migrations a second time must remain completely idempotent
    gancook_server::db::run_migrations(&conn).expect("idempotent re-run");
}

// ── Test 29: Fridge REST full lifecycle (batch limit, auto-expiry, images, sorting, summary, PATCH, DELETE shared media safety) ──

#[tokio::test]
async fn fridge_rest_crud_batch_expiry_sorting_images_and_shared_media_safety() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "鲜味冰箱", "name": "大厨", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Issue readonly & recorder tokens
    let (st, _, ro_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "Readonly", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let ro_token = ro_res["token"].as_str().unwrap().to_string();

    // Readonly can list, cannot create
    let (st, _, empty_list) = send_json(
        &app,
        Method::GET,
        "/api/v1/fridge/items",
        None,
        Some(&ro_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(empty_list["items"].as_array().unwrap().len(), 0);
    assert_eq!(empty_list["summary"]["totalInStock"], 0);

    let (st, _, deny_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        None,
        Some(&ro_token),
        Some(json!({ "name": "鸡蛋" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(deny_res["error"]["code"], "TOKEN_SCOPE_DENIED");

    // 1. Batch limit: 51 items MUST fail with 400 TOO_MANY_ITEMS (never silently truncate)
    let too_many: Vec<Value> = (0..51)
        .map(|i| json!({ "name": format!("食材{i}") }))
        .collect();
    let (st, _, err_51) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        Some(json!({ "items": too_many })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err_51["error"]["code"], "TOO_MANY_ITEMS");

    // Verify invalid stickerKey (>40 chars) is rejected
    let (st, _, err_stk) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        Some(json!({ "name": "西红柿", "stickerKey": "a".repeat(41) })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err_stk["error"]["code"], "INVALID_STICKER_KEY");

    // 2. Auto-estimated default shelf life by zone & category
    let today = gancook_server::time_util::unix_to_local_date(now_sec(), "Asia/Shanghai");
    let add_d = |d: i64| gancook_server::time_util::add_days(&today, d).unwrap();

    let (st, _, auto_batch) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        Some(json!({
            "items": [
                { "name": "冻肥牛", "category": "meat", "zone": "freezer", "quantity": "500g", "stickerKey": "beef_slice" },
                { "name": "上海青", "category": "vegetable", "zone": "crisper", "quantity": "2 把" },
                { "name": "基围虾", "category": "seafood", "zone": "chilled", "quantity": "1 斤" },
                { "name": "草莓", "category": "fruit", "zone": "crisper" },
                { "name": "鲜牛奶", "category": "dairy_egg", "zone": "door" },
                { "name": "剩红烧肉", "category": "cooked", "zone": "chilled" },
                { "name": "气泡水", "category": "drink", "zone": "door" },
                { "name": "生抽", "category": "condiment", "zone": "door" },
                { "name": "干香菇", "category": "other", "zone": "pantry" },
                { "name": "神秘食材", "category": "other", "zone": "chilled", "autoEstimateExpiry": false }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let created = auto_batch["items"].as_array().unwrap();
    assert_eq!(created.len(), 10);
    assert_eq!(auto_batch["item"]["id"], created[0]["id"]);
    assert_eq!(created[0]["expiresAt"], add_d(30));
    assert_eq!(created[0]["stickerKey"], "beef_slice");
    assert_eq!(created[1]["expiresAt"], add_d(3));
    assert_eq!(created[1]["stickerKey"], Value::Null);
    assert_eq!(created[2]["expiresAt"], add_d(2));
    assert_eq!(created[3]["expiresAt"], add_d(5));
    assert_eq!(created[4]["expiresAt"], add_d(7));
    assert_eq!(created[5]["expiresAt"], add_d(2));
    assert_eq!(created[6]["expiresAt"], add_d(14));
    assert_eq!(created[7]["expiresAt"], add_d(90));
    assert_eq!(created[8]["expiresAt"], add_d(90));
    assert_eq!(created[9]["expiresAt"], Value::Null);
    assert_eq!(created[9]["daysRemaining"], Value::Null);
    assert_eq!(created[9]["expiryState"], "none");

    // 3. Idempotency-Key protection on POST /api/v1/fridge/items
    let idem_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/fridge/items")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, "application/json")
        .header("idempotency-key", "fridge-idem-batch-1")
        .body(Body::from(
            serde_json::to_vec(&json!({
                "item": {
                    "name": "过期酸奶",
                    "category": "dairy_egg",
                    "zone": "chilled",
                    "expiresAt": add_d(-2),
                    "note": "记得扔掉"
                }
            }))
            .unwrap(),
        ))
        .unwrap();
    let (st1, hdrs1, raw1) = send_raw(&app, idem_req).await;
    assert_eq!(st1, StatusCode::CREATED);
    assert!(hdrs1.get("x-idempotency-replayed").is_none());
    let body1: Value = serde_json::from_slice(&raw1).unwrap();
    let expired_id = body1["item"]["id"].as_str().unwrap().to_string();
    assert_eq!(body1["item"]["daysRemaining"], -2);
    assert_eq!(body1["item"]["expiryState"], "expired");

    let idem_req_2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/fridge/items")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, "application/json")
        .header("idempotency-key", "fridge-idem-batch-1")
        .body(Body::from(
            serde_json::to_vec(&json!({ "name": "过期酸奶" })).unwrap(),
        ))
        .unwrap();
    let (st2, hdrs2, raw2) = send_raw(&app, idem_req_2).await;
    assert_eq!(st2, StatusCode::CREATED);
    assert_eq!(
        hdrs2
            .get("x-idempotency-replayed")
            .and_then(|v| v.to_str().ok()),
        Some("true")
    );
    let body2: Value = serde_json::from_slice(&raw2).unwrap();
    assert_eq!(body2["item"]["id"], expired_id);

    // 4. Upload images via imageBase64, multipart/form-data, and shared mediaAssetId
    let png = make_tiny_png();
    let png_b64 = BASE64_STD.encode(&png);
    let (st, _, b64_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        Some(json!({
            "name": "小番茄",
            "category": "fruit",
            "zone": "crisper",
            "source": "agent_crop",
            "imageBase64": format!("data:image/png;base64,{png_b64}")
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let b64_item_id = b64_res["item"]["id"].as_str().unwrap().to_string();
    let b64_img_path = b64_res["item"]["imagePath"].as_str().unwrap().to_string();
    let b64_thumb_path = b64_res["item"]["thumbPath"].as_str().unwrap().to_string();
    assert!(b64_img_path.starts_with("fridge/"));
    assert!(b64_thumb_path.starts_with("fridge/"));
    assert!(state.config.upload_dir.join(&b64_img_path).exists());
    assert!(state.config.upload_dir.join(&b64_thumb_path).exists());

    // Multipart upload with stickerKey
    let b_mp = "----FridgeMultipartBoundary";
    let mp_body = build_multipart_body(
        b_mp,
        &[
            ("name", "西蓝花"),
            ("category", "vegetable"),
            ("zone", "crisper"),
            ("quantity", "1 颗"),
            ("stickerKey", "broccoli"),
            ("source", "photo"),
        ],
        Some(("file", "broccoli.png", Some("image/png"), &png)),
    );
    let mp_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/fridge/items")
        .header(COOKIE, &cookie)
        .header(CONTENT_TYPE, format!("multipart/form-data; boundary={b_mp}"))
        .body(Body::from(mp_body))
        .unwrap();
    let (st, _, mp_raw) = send_raw(&app, mp_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let mp_json: Value = serde_json::from_slice(&mp_raw).unwrap();
    assert_eq!(mp_json["item"]["stickerKey"], "broccoli");
    assert!(mp_json["item"]["imagePath"]
        .as_str()
        .unwrap()
        .starts_with("fridge/"));

    // Shared mediaAssetId
    let b_media = "----FridgeSharedMedia";
    let media_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/media")
        .header(COOKIE, &cookie)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={b_media}"),
        )
        .body(Body::from(build_multipart_body(
            b_media,
            &[],
            Some(("image", "shared.png", Some("image/png"), &png)),
        )))
        .unwrap();
    let (st, _, media_raw) = send_raw(&app, media_req).await;
    assert_eq!(st, StatusCode::CREATED);
    let media_json: Value = serde_json::from_slice(&media_raw).unwrap();
    let shared_media_id = media_json["media"]["id"].as_str().unwrap().to_string();
    let shared_media_path = media_json["media"]["imagePath"]
        .as_str()
        .unwrap()
        .to_string();

    let (st, _, shared_item_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        Some(json!({
            "name": "共享媒体的三文鱼",
            "category": "seafood",
            "zone": "chilled",
            "mediaAssetId": shared_media_id
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let shared_fridge_id = shared_item_res["item"]["id"].as_str().unwrap().to_string();
    assert_eq!(shared_item_res["item"]["imagePath"], shared_media_path);
    assert_eq!(shared_item_res["item"]["mediaAssetId"], shared_media_id);

    // 5. GET sorting (expired -> soon asc -> fresh asc -> none) & summary unaffected by filters
    let (st, _, list_all) = send_json(
        &app,
        Method::GET,
        "/api/v1/fridge/items",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let items = list_all["items"].as_array().unwrap();
    assert_eq!(items.len(), 14);
    assert_eq!(items[0]["expiryState"], "expired");
    assert_eq!(items[0]["id"], expired_id);
    assert_eq!(items[1]["expiryState"], "soon");
    assert_eq!(items.last().unwrap()["expiryState"], "none");

    // Verify expiringSoon=1 returns only expired + soon, while summary still counts all 14 in_stock!
    let (st, _, exp_only) = send_json(
        &app,
        Method::GET,
        "/api/v1/fridge/items?expiringSoon=1",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let exp_items = exp_only["items"].as_array().unwrap();
    assert!(exp_items
        .iter()
        .all(|i| i["expiryState"] == "expired" || i["expiryState"] == "soon"));
    assert_eq!(exp_only["summary"]["totalInStock"], 14);
    assert_eq!(exp_only["summary"]["expiredCount"], 1);
    assert_eq!(
        exp_only["summary"]["expiringSoonCount"].as_i64().unwrap() + 1,
        exp_items.len() as i64
    );

    // Keyword search matches note (case-insensitive)
    let (st, _, q_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/fridge/items?q=%E8%AE%B0%E5%BE%97%E6%89%94%E6%8E%89",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(q_res["items"].as_array().unwrap().len(), 1);
    assert_eq!(q_res["items"][0]["id"], expired_id);

    // 6. PATCH: extendDays from max(today, expiresAt), stickerKey update/clear, consumed -> restored in_stock
    let (st, _, ext_expired) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/fridge/items/{expired_id}"),
        Some(&cookie),
        None,
        Some(json!({ "extendDays": 3, "stickerKey": "yogurt" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ext_expired["item"]["expiresAt"], add_d(3));
    assert_eq!(ext_expired["item"]["expiryState"], "soon");
    assert_eq!(ext_expired["item"]["stickerKey"], "yogurt");
    assert_eq!(ext_expired["summary"]["expiredCount"], 0);

    // Extending a future item extends from its existing expiresAt (+3 -> +33)
    let (st, _, ext_future) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/fridge/items/{expired_id}"),
        Some(&cookie),
        None,
        Some(json!({ "extendDays": 30 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ext_future["item"]["expiresAt"], add_d(33));
    assert_eq!(ext_future["item"]["expiryState"], "fresh");
    assert_eq!(ext_future["item"]["stickerKey"], "yogurt"); // preserved when omitted

    // Mark consumed -> consumedAt populated, summary.consumedTodayCount == 1, totalInStock == 13
    let (st, _, consumed_res) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/fridge/items/{expired_id}"),
        Some(&cookie),
        None,
        Some(json!({ "status": "consumed", "stickerKey": null })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(consumed_res["item"]["status"], "consumed");
    assert!(consumed_res["item"]["consumedAt"].as_i64().is_some());
    assert_eq!(consumed_res["item"]["stickerKey"], Value::Null);
    assert_eq!(consumed_res["summary"]["consumedTodayCount"], 1);
    assert_eq!(consumed_res["summary"]["totalInStock"], 13);

    // Restore back to in_stock -> consumedAt cleared, totalInStock == 14, consumedTodayCount == 0
    let (st, _, restored_res) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/fridge/items/{expired_id}"),
        Some(&cookie),
        None,
        Some(json!({ "status": "in_stock", "clearExpiresAt": true })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(restored_res["item"]["status"], "in_stock");
    assert_eq!(restored_res["item"]["consumedAt"], Value::Null);
    assert_eq!(restored_res["item"]["expiresAt"], Value::Null);
    assert_eq!(restored_res["item"]["expiryState"], "none");
    assert_eq!(restored_res["summary"]["consumedTodayCount"], 0);
    assert_eq!(restored_res["summary"]["totalInStock"], 14);

    // 7. DELETE: standalone image deleted from disk, shared mediaAssetId file preserved!
    let (st, _, del_b64) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/fridge/items/{b64_item_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(del_b64["ok"], true);
    assert_eq!(del_b64["summary"]["totalInStock"], 13);
    assert!(!state.config.upload_dir.join(&b64_img_path).exists());
    assert!(!state.config.upload_dir.join(&b64_thumb_path).exists());

    let (st, _, del_shared) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/fridge/items/{shared_fridge_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(del_shared["ok"], true);
    assert_eq!(del_shared["summary"]["totalInStock"], 12);
    // Shared media_assets file MUST NOT be deleted!
    assert!(
        state.config.upload_dir.join(&shared_media_path).exists(),
        "deleting fridge item must never delete shared media_assets file"
    );
}

// ── Test 30: Fridge family isolation & 3 new MCP tools (24 tools total) ──

#[tokio::test]
async fn fridge_family_isolation_and_mcp_tools_end_to_end() {
    let (_tmp, state) = test_state();
    let app = build_app(state.clone());

    let (st, hdrs, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/setup",
        None,
        None,
        Some(json!({ "familyName": "我家冰箱", "name": "厨神", "pin": "123456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let cookie = extract_session_cookie(&hdrs);

    // Issue existing-style recorder token and readonly token (zero re-issuance compatibility)
    let (st, _, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "Existing Recorder", "preset": "recorder" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_token = rec_res["token"].as_str().unwrap().to_string();

    let (st, _, ro_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/me/tokens",
        Some(&cookie),
        None,
        Some(json!({ "name": "Existing Readonly", "preset": "readonly" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let ro_token = ro_res["token"].as_str().unwrap().to_string();

    // Seed an item belonging to ANOTHER family directly into SQLite
    let other_id = "other-family-item-1";
    {
        let conn = state.db.get().unwrap();
        let now = now_sec();
        conn.execute(
            "INSERT INTO fridge_items
             (id, family_id, name, category, zone, quantity, status, source, bought_at, expires_at, added_by, created_at, updated_at)
             VALUES (?1, 'family-beta', '别人家的和牛', 'meat', 'chilled', '2 块', 'in_stock', 'manual', '2026-12-30', '2027-01-05', 'other-user', ?2, ?2)",
            params![other_id, now],
        )
        .unwrap();
    }

    // Family isolation on REST: GET / PATCH / DELETE must not see or touch family-beta
    let (st, _, get_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/fridge/items?status=all",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(get_res["items"].as_array().unwrap().len(), 0);
    assert_eq!(get_res["summary"]["totalInStock"], 0);

    let (st, _, patch_other) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/fridge/items/{other_id}"),
        Some(&cookie),
        None,
        Some(json!({ "status": "consumed" })),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(patch_other["error"]["code"], "FRIDGE_ITEM_NOT_FOUND");

    let (st, _, del_other) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/fridge/items/{other_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(del_other["error"]["code"], "FRIDGE_ITEM_NOT_FOUND");

    // 1. MCP tools/list -> 24 tools including the 3 new fridge tools
    let (st, _, list_tools) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let tools = list_tools["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 24);
    let tool_names: Vec<&str> = tools.iter().filter_map(|t| t["name"].as_str()).collect();
    assert!(tool_names.contains(&"list_fridge_items"));
    assert!(tool_names.contains(&"batch_add_fridge_items"));
    assert!(tool_names.contains(&"update_fridge_item"));

    // 2. Readonly token denied on batch_add_fridge_items
    let (st, _, ro_deny) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "batch_add_fridge_items",
                "arguments": { "items": [{ "name": "牛奶" }] }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ro_deny["result"]["isError"], true);
    assert!(ro_deny["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("TOKEN_SCOPE_DENIED"));

    // 3. Recorder calls batch_add_fridge_items with >50 items -> TOO_MANY_ITEMS error
    let over50: Vec<Value> = (0..51).map(|i| json!({ "name": format!("菜{i}") })).collect();
    let (st, _, mcp_51) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "batch_add_fridge_items",
                "arguments": { "items": over50 }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(mcp_51["result"]["isError"], true);
    assert!(mcp_51["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("TOO_MANY_ITEMS"));

    // 4. Recorder calls batch_add_fridge_items (crop mode + sticker mode + idempotencyKey)
    let png_b64 = BASE64_STD.encode(make_tiny_png());
    let batch_call = json!({
        "jsonrpc": "2.0",
        "id": 4,
        "method": "tools/call",
        "params": {
            "name": "batch_add_fridge_items",
            "arguments": {
                "idempotencyKey": "mcp-fridge-crop-1",
                "items": [
                    {
                        "name": "大葱",
                        "category": "vegetable",
                        "zone": "crisper",
                        "quantity": "1 捆",
                        "source": "agent_crop",
                        "sourceBatchId": "tg-batch-42",
                        "imageBase64": png_b64
                    },
                    {
                        "name": "土鸡蛋",
                        "category": "dairy_egg",
                        "zone": "door",
                        "quantity": "12 枚",
                        "source": "agent_crop",
                        "sourceBatchId": "tg-batch-42",
                        "stickerKey": "egg_carton"
                    }
                ]
            }
        }
    });
    let (st, _, add_res) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(batch_call.clone()),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(add_res["result"]["isError"], false);
    let add_payload: Value =
        serde_json::from_str(add_res["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(add_payload["items"].as_array().unwrap().len(), 2);
    assert!(add_payload["items"][0]["imagePath"]
        .as_str()
        .unwrap()
        .starts_with("fridge/"));
    assert_eq!(add_payload["items"][1]["stickerKey"], "egg_carton");
    assert_eq!(add_payload["summary"]["totalInStock"], 2);
    let egg_id = add_payload["items"][1]["id"].as_str().unwrap().to_string();

    // Replay same idempotencyKey -> identical result, no duplicate rows!
    let (st, _, add_replay) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(batch_call),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let replay_payload: Value =
        serde_json::from_str(add_replay["result"]["content"][0]["text"].as_str().unwrap())
            .unwrap();
    assert_eq!(replay_payload["items"][1]["id"], egg_id);

    // 5. MCP list_fridge_items (works with readonly token too, respects family isolation)
    let (st, _, list_mcp) = send_json(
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
                "name": "list_fridge_items",
                "arguments": { "zone": "door" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list_mcp["result"]["isError"], false);
    let list_payload: Value =
        serde_json::from_str(list_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(list_payload["items"].as_array().unwrap().len(), 1);
    assert_eq!(list_payload["items"][0]["id"], egg_id);
    assert_eq!(list_payload["summary"]["totalInStock"], 2);

    // 6. MCP update_fridge_item (updates status/quantity/extendDays, rejects other family)
    let (st, _, upd_mcp) = send_json(
        &app,
        Method::POST,
        "/api/mcp",
        None,
        Some(&rec_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "update_fridge_item",
                "arguments": {
                    "id": egg_id,
                    "quantity": "6 枚",
                    "extendDays": 5,
                    "status": "consumed"
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd_mcp["result"]["isError"], false);
    let upd_payload: Value =
        serde_json::from_str(upd_mcp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(upd_payload["item"]["quantity"], "6 枚");
    assert_eq!(upd_payload["item"]["status"], "consumed");
    assert_eq!(upd_payload["summary"]["consumedTodayCount"], 1);
    assert_eq!(upd_payload["summary"]["totalInStock"], 1);

    let (st, _, upd_other_mcp) = send_json(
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
                "name": "update_fridge_item",
                "arguments": { "id": other_id, "status": "consumed" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd_other_mcp["result"]["isError"], true);
    assert!(upd_other_mcp["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("FRIDGE_ITEM_NOT_FOUND"));

    // Verify other family's item is still untouched in DB
    let conn = state.db.get().unwrap();
    let other_status: String = conn
        .query_row(
            "SELECT status FROM fridge_items WHERE id = ?1",
            params![other_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(other_status, "in_stock");
}
