use crate::error::CliError;
use crate::input::guess_image_mime;
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use reqwest::multipart::{Form, Part};
use reqwest::{Client, Method, Response, StatusCode};
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

const USER_AGENT: &str = concat!("gancook-cli/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Clone)]
pub struct ApiClient {
    http: Client,
    base_url: String,
    token: String,
    idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpHttpResponse {
    pub status: u16,
    pub content_type: Option<String>,
    pub session_id: Option<String>,
    pub body: String,
}

impl ApiClient {
    pub fn new(
        base_url: String,
        token: String,
        idempotency_key: Option<String>,
    ) -> Result<Self, CliError> {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(90))
            .build()?;

        Ok(Self {
            http,
            base_url,
            token,
            idempotency_key,
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    fn endpoint(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn apply_auth(
        &self,
        mut req: reqwest::RequestBuilder,
        include_idempotency: bool,
    ) -> reqwest::RequestBuilder {
        req = req.header(AUTHORIZATION, format!("Bearer {}", self.token));
        if include_idempotency {
            if let Some(ref key) = self.idempotency_key {
                let clean = key.trim();
                if !clean.is_empty() {
                    req = req.header("Idempotency-Key", clean);
                }
            }
        }
        req
    }

    pub async fn get_json(
        &self,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<Value, CliError> {
        let mut req = self.http.request(Method::GET, self.endpoint(path));
        if !query.is_empty() {
            req = req.query(query);
        }
        let resp = self.apply_auth(req, false).send().await?;
        parse_api_response(resp).await
    }

    pub async fn post_json(&self, path: &str, body: &Value) -> Result<Value, CliError> {
        let req = self
            .http
            .request(Method::POST, self.endpoint(path))
            .json(body);
        let resp = self.apply_auth(req, true).send().await?;
        parse_api_response(resp).await
    }

    pub async fn put_json(&self, path: &str, body: &Value) -> Result<Value, CliError> {
        let req = self
            .http
            .request(Method::PUT, self.endpoint(path))
            .json(body);
        let resp = self.apply_auth(req, true).send().await?;
        parse_api_response(resp).await
    }

    pub async fn delete_json(&self, path: &str) -> Result<Value, CliError> {
        let req = self.http.request(Method::DELETE, self.endpoint(path));
        let resp = self.apply_auth(req, true).send().await?;
        parse_api_response(resp).await
    }

    pub async fn post_multipart(&self, path: &str, form: Form) -> Result<Value, CliError> {
        let req = self
            .http
            .request(Method::POST, self.endpoint(path))
            .multipart(form);
        let resp = self.apply_auth(req, true).send().await?;
        parse_api_response(resp).await
    }

    pub async fn post_mcp_raw(
        &self,
        raw_json: &str,
        mcp_session_id: Option<&str>,
    ) -> Result<McpHttpResponse, CliError> {
        let mut req = self
            .http
            .request(Method::POST, self.endpoint("/api/mcp"))
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream")
            .body(raw_json.to_string());

        if let Some(sid) = mcp_session_id {
            if !sid.trim().is_empty() {
                req = req.header("Mcp-Session-Id", sid);
            }
        }

        let resp = self.apply_auth(req, false).send().await?;
        let status = resp.status().as_u16();
        let content_type = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string);
        let session_id = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string);
        let body = resp.text().await?;

        Ok(McpHttpResponse {
            status,
            content_type,
            session_id,
            body,
        })
    }
}

pub async fn file_to_multipart_part(path: &Path) -> Result<Part, CliError> {
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|e| CliError::Io(format!("Failed to read file '{}': {e}", path.display())))?;
    if bytes.is_empty() {
        return Err(CliError::Input(format!(
            "File '{}' is empty.",
            path.display()
        )));
    }
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("upload.bin")
        .to_string();
    let mime = guess_image_mime(path);
    Part::bytes(bytes)
        .file_name(filename)
        .mime_str(mime)
        .map_err(|e| CliError::Input(format!("Invalid MIME type '{mime}': {e}")))
}

pub fn encode_path_segment(seg: &str) -> String {
    let mut out = String::with_capacity(seg.len());
    for b in seg.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

async fn parse_api_response(resp: Response) -> Result<Value, CliError> {
    let status = resp.status();
    let text = resp.text().await?;

    if status.is_success() {
        if text.trim().is_empty() {
            return Ok(serde_json::json!({ "ok": true }));
        }
        return serde_json::from_str::<Value>(&text).map_err(|e| {
            CliError::Api {
                status: status.as_u16(),
                code: "INVALID_JSON".to_string(),
                message: format!("Server returned invalid JSON: {e}"),
            }
        });
    }

    Err(parse_error_payload(status, &text))
}

pub fn parse_error_payload(status: StatusCode, body: &str) -> CliError {
    if let Ok(val) = serde_json::from_str::<Value>(body) {
        if let Some(err_obj) = val.get("error").and_then(Value::as_object) {
            let code = err_obj
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("API_ERROR")
                .to_string();
            let message = err_obj
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Request failed")
                .to_string();
            return CliError::Api {
                status: status.as_u16(),
                code,
                message,
            };
        }
    }

    let snippet = body.trim();
    let message = if snippet.is_empty() {
        status
            .canonical_reason()
            .unwrap_or("Request failed")
            .to_string()
    } else {
        snippet.chars().take(240).collect()
    };

    CliError::Api {
        status: status.as_u16(),
        code: format!("HTTP_{}", status.as_u16()),
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_path_segments_safely() {
        assert_eq!(encode_path_segment("abc-123_45.6"), "abc-123_45.6");
        assert_eq!(encode_path_segment("a/b?c=1"), "a%2Fb%3Fc%3D1");
    }

    #[test]
    fn parses_gancook_api_error_envelope() {
        let body = r#"{"error":{"code":"TOKEN_SCOPE_DENIED","message":"Missing write:prep scope"}}"#;
        let err = parse_error_payload(StatusCode::FORBIDDEN, body);
        match err {
            CliError::Api {
                status,
                code,
                message,
            } => {
                assert_eq!(status, 403);
                assert_eq!(code, "TOKEN_SCOPE_DENIED");
                assert_eq!(message, "Missing write:prep scope");
            }
            other => panic!("expected Api error, got {other:?}"),
        }
    }
}
