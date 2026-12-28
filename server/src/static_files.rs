use axum::body::Body;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "../web/dist"]
struct WebAssets;

pub async fn serve_spa(method: Method, uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');

    // Never hijack /api/* paths into index.html (any HTTP method returns JSON 404)
    if path.starts_with("api/") || path == "api" {
        return (
            StatusCode::NOT_FOUND,
            [(CONTENT_TYPE, HeaderValue::from_static("application/json"))],
            r#"{"error":{"code":"NOT_FOUND","message":"API route not found"}}"#,
        )
            .into_response();
    }

    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }

    if !path.is_empty() {
        if let Some(file) = WebAssets::get(path) {
            return build_asset_response(path, file.data.into_owned());
        }
    }

    // SPA fallback to index.html
    match WebAssets::get("index.html") {
        Some(index) => build_asset_response("index.html", index.data.into_owned()),
        None => (
            StatusCode::OK,
            [(
                CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            )],
            "<!doctype html><html><body><h1>GanCook v2 Server</h1></body></html>",
        )
            .into_response(),
    }
}

fn build_asset_response(path: &str, bytes: Vec<u8>) -> Response {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let content_type = if mime.type_() == "text" && mime.subtype() == "html" {
        "text/html; charset=utf-8".to_string()
    } else {
        mime.to_string()
    };

    let is_no_cache = matches!(
        path,
        "index.html" | "sw.js" | "manifest.webmanifest" | "manifest.json"
    );
    let cache_control = if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else if is_no_cache {
        "private, no-cache, no-store, must-revalidate"
    } else {
        "public, max-age=3600"
    };

    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    if let Ok(ct) = HeaderValue::from_str(&content_type) {
        resp.headers_mut().insert(CONTENT_TYPE, ct);
    }
    resp.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static(cache_control));
    if is_no_cache {
        resp.headers_mut().insert(
            axum::http::HeaderName::from_static("cdn-cache-control"),
            HeaderValue::from_static("no-store"),
        );
    }
    resp
}
