use crate::client::{ApiClient, McpHttpResponse};
use crate::error::CliError;
use serde_json::{json, Value};
use std::future::Future;
use std::pin::Pin;
use tokio::io::{self, AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};

pub trait McpTransport: Send + Sync {
    fn send<'a>(
        &'a self,
        payload: &'a str,
        session_id: Option<&'a str>,
    ) -> Pin<Box<dyn Future<Output = Result<McpHttpResponse, CliError>> + Send + 'a>>;
}

impl McpTransport for ApiClient {
    fn send<'a>(
        &'a self,
        payload: &'a str,
        session_id: Option<&'a str>,
    ) -> Pin<Box<dyn Future<Output = Result<McpHttpResponse, CliError>> + Send + 'a>> {
        Box::pin(async move { self.post_mcp_raw(payload, session_id).await })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedIncomingMessage {
    pub compact_json: String,
    pub id: Option<Value>,
}

/// Validates an incoming newline-delimited JSON-RPC message from stdio and extracts its `id` (if any).
pub fn parse_incoming_message(line: &str) -> Result<ParsedIncomingMessage, String> {
    let value: Value = serde_json::from_str(line.trim()).map_err(|e| e.to_string())?;
    let id = match &value {
        Value::Object(map) => map.get("id").cloned(),
        _ => None,
    };
    let compact_json = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    Ok(ParsedIncomingMessage { compact_json, id })
}

pub fn format_jsonrpc_error(id: Option<&Value>, code: i64, message: &str) -> String {
    let id_val = id.cloned().unwrap_or(Value::Null);
    serde_json::to_string(&json!({
        "jsonrpc": "2.0",
        "id": id_val,
        "error": {
            "code": code,
            "message": message,
        }
    }))
    .unwrap_or_else(|_| {
        r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"Internal bridge serialization error"}}"#.to_string()
    })
}

/// Extracts JSON event payloads from an SSE (`text/event-stream`) HTTP response body.
pub fn extract_sse_data_events(body: &str) -> Vec<String> {
    let mut events = Vec::new();
    let mut current_data: Vec<&str> = Vec::new();

    for raw_line in body.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.is_empty() {
            if !current_data.is_empty() {
                let joined = current_data.join("\n");
                let trimmed = joined.trim();
                if !trimmed.is_empty() {
                    events.push(trimmed.to_string());
                }
                current_data.clear();
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("data:") {
            let data_part = rest.strip_prefix(' ').unwrap_or(rest);
            current_data.push(data_part);
        }
    }

    if !current_data.is_empty() {
        let joined = current_data.join("\n");
        let trimmed = joined.trim();
        if !trimmed.is_empty() {
            events.push(trimmed.to_string());
        }
    }

    events
}

fn compact_json_line(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        serde_json::to_string(&val).ok()
    } else {
        Some(trimmed.replace(['\r', '\n'], " "))
    }
}

/// Converts an HTTP response from `/api/mcp` into zero or more single-line JSON-RPC frames
/// ready to write to stdout.
pub fn extract_reply_lines(
    resp: &McpHttpResponse,
    request_id: Option<&Value>,
) -> Vec<String> {
    // 202 Accepted / 204 No Content / empty 2xx bodies (e.g. notifications/initialized) produce no stdout frame.
    if resp.status == 202 || resp.status == 204 {
        return Vec::new();
    }

    let trimmed = resp.body.trim();
    if (200..300).contains(&resp.status) {
        if trimmed.is_empty() {
            return Vec::new();
        }
        let is_sse = resp
            .content_type
            .as_deref()
            .map(|ct| ct.to_ascii_lowercase().contains("text/event-stream"))
            .unwrap_or(false);

        if is_sse {
            return extract_sse_data_events(trimmed)
                .into_iter()
                .filter_map(|ev| compact_json_line(&ev))
                .collect();
        }

        return compact_json_line(trimmed).into_iter().collect();
    }

    // Non-2xx HTTP error: if this was a notification (no id), emit nothing to stdout.
    let Some(req_id) = request_id else {
        return Vec::new();
    };

    // If the server already returned a valid JSON-RPC error envelope, forward it directly.
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        let is_jsonrpc = val.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
            && (val.get("error").is_some() || val.get("result").is_some());
        if is_jsonrpc {
            if let Ok(line) = serde_json::to_string(&val) {
                return vec![line];
            }
        }

        // Map GanCook REST error envelope `{ "error": { "code", "message" } }` cleanly.
        if let Some(err_obj) = val.get("error").and_then(Value::as_object) {
            let code = err_obj
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("HTTP_ERROR");
            let msg = err_obj
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Request failed");
            return vec![format_jsonrpc_error(
                Some(req_id),
                -32000,
                &format!("HTTP {} [{code}]: {msg}", resp.status),
            )];
        }
    }

    let detail = if trimmed.is_empty() {
        format!("Remote MCP endpoint returned HTTP {}", resp.status)
    } else {
        let snippet: String = trimmed.chars().take(200).collect();
        format!("Remote MCP endpoint returned HTTP {}: {snippet}", resp.status)
    };

    vec![format_jsonrpc_error(Some(req_id), -32000, &detail)]
}

pub async fn run_bridge_with_io<R, W, T>(
    mut reader: R,
    mut writer: W,
    transport: &T,
) -> Result<(), CliError>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin,
    T: McpTransport,
{
    let mut line = String::new();
    let mut session_id: Option<String> = None;

    loop {
        line.clear();
        let bytes_read = reader.read_line(&mut line).await?;
        if bytes_read == 0 {
            break; // EOF
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let parsed = match parse_incoming_message(trimmed) {
            Ok(msg) => msg,
            Err(err) => {
                eprintln!("[gancook mcp-bridge] invalid JSON on stdin: {err}");
                let reply = format_jsonrpc_error(None, -32700, &format!("Parse error: {err}"));
                writer.write_all(reply.as_bytes()).await?;
                writer.write_all(b"\n").await?;
                writer.flush().await?;
                continue;
            }
        };

        let resp = match transport
            .send(&parsed.compact_json, session_id.as_deref())
            .await
        {
            Ok(r) => r,
            Err(err) => {
                eprintln!("[gancook mcp-bridge] upstream transport error: {err}");
                if let Some(ref req_id) = parsed.id {
                    let reply = format_jsonrpc_error(
                        Some(req_id),
                        -32000,
                        &format!("Upstream MCP transport error: {err}"),
                    );
                    writer.write_all(reply.as_bytes()).await?;
                    writer.write_all(b"\n").await?;
                    writer.flush().await?;
                }
                continue;
            }
        };

        if let Some(ref sid) = resp.session_id {
            if !sid.trim().is_empty() {
                session_id = Some(sid.clone());
            }
        }

        if resp.status >= 400 {
            eprintln!(
                "[gancook mcp-bridge] upstream /api/mcp returned HTTP {}",
                resp.status
            );
        }

        let out_lines = extract_reply_lines(&resp, parsed.id.as_ref());
        for out in out_lines {
            writer.write_all(out.as_bytes()).await?;
            writer.write_all(b"\n").await?;
        }
        writer.flush().await?;
    }

    Ok(())
}

pub async fn run_mcp_bridge(client: &ApiClient) -> Result<(), CliError> {
    let reader = BufReader::new(io::stdin());
    let writer = io::stdout();
    run_bridge_with_io(reader, writer, client).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    struct MockTransport {
        responses: Mutex<VecDeque<Result<McpHttpResponse, CliError>>>,
        captured: Mutex<Vec<(String, Option<String>)>>,
    }

    impl MockTransport {
        fn new(responses: Vec<Result<McpHttpResponse, CliError>>) -> Self {
            Self {
                responses: Mutex::new(VecDeque::from(responses)),
                captured: Mutex::new(Vec::new()),
            }
        }
    }

    impl McpTransport for MockTransport {
        fn send<'a>(
            &'a self,
            payload: &'a str,
            session_id: Option<&'a str>,
        ) -> Pin<Box<dyn Future<Output = Result<McpHttpResponse, CliError>> + Send + 'a>> {
            let p = payload.to_string();
            let sid = session_id.map(ToString::to_string);
            Box::pin(async move {
                self.captured.lock().unwrap().push((p, sid));
                self.responses
                    .lock()
                    .unwrap()
                    .pop_front()
                    .expect("mock response queue exhausted")
            })
        }
    }

    #[tokio::test]
    async fn bridge_forwards_requests_ignores_202_notifications_and_propagates_session() {
        let input = concat!(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n",
            "\n",
            "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}\n"
        );

        let transport = MockTransport::new(vec![
            Ok(McpHttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                session_id: Some("sess-42".to_string()),
                body: "{\n  \"jsonrpc\": \"2.0\",\n  \"id\": 1,\n  \"result\": {\"protocolVersion\":\"2025-03-26\"}\n}".to_string(),
            }),
            Ok(McpHttpResponse {
                status: 202,
                content_type: None,
                session_id: None,
                body: String::new(),
            }),
            Ok(McpHttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                session_id: None,
                body: r#"{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}"#.to_string(),
            }),
        ]);

        let reader = BufReader::new(input.as_bytes());
        let mut output: Vec<u8> = Vec::new();
        run_bridge_with_io(reader, &mut output, &transport)
            .await
            .unwrap();

        let out_str = String::from_utf8(output).unwrap();
        let out_lines: Vec<&str> = out_str.lines().collect();
        assert_eq!(out_lines.len(), 2);

        let first: Value = serde_json::from_str(out_lines[0]).unwrap();
        assert_eq!(first["id"], 1);
        assert_eq!(first["result"]["protocolVersion"], "2025-03-26");

        let second: Value = serde_json::from_str(out_lines[1]).unwrap();
        assert_eq!(second["id"], 2);
        assert_eq!(second["result"]["tools"], json!([]));

        let captured = transport.captured.lock().unwrap();
        assert_eq!(captured.len(), 3);
        assert_eq!(captured[0].1, None);
        assert_eq!(captured[1].1.as_deref(), Some("sess-42"));
        assert_eq!(captured[2].1.as_deref(), Some("sess-42"));
    }

    #[tokio::test]
    async fn bridge_handles_parse_error_and_http_403_gracefully() {
        let input = concat!(
            "{not valid json}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":\"req-9\",\"method\":\"tools/call\",\"params\":{\"name\":\"log_prep\"}}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"ping\"}\n"
        );

        let transport = MockTransport::new(vec![
            Ok(McpHttpResponse {
                status: 403,
                content_type: Some("application/json".to_string()),
                session_id: None,
                body: r#"{"error":{"code":"TOKEN_SCOPE_DENIED","message":"Missing write:prep"}}"#
                    .to_string(),
            }),
            Err(CliError::Network("connection refused".to_string())),
        ]);

        let reader = BufReader::new(input.as_bytes());
        let mut output: Vec<u8> = Vec::new();
        run_bridge_with_io(reader, &mut output, &transport)
            .await
            .unwrap();

        let out_str = String::from_utf8(output).unwrap();
        let out_lines: Vec<&str> = out_str.lines().collect();
        assert_eq!(out_lines.len(), 3);

        let parse_err: Value = serde_json::from_str(out_lines[0]).unwrap();
        assert_eq!(parse_err["error"]["code"], -32700);
        assert!(parse_err["id"].is_null());

        let auth_err: Value = serde_json::from_str(out_lines[1]).unwrap();
        assert_eq!(auth_err["id"], "req-9");
        assert_eq!(auth_err["error"]["code"], -32000);
        assert!(auth_err["error"]["message"]
            .as_str()
            .unwrap()
            .contains("TOKEN_SCOPE_DENIED"));

        let net_err: Value = serde_json::from_str(out_lines[2]).unwrap();
        assert_eq!(net_err["id"], 10);
        assert_eq!(net_err["error"]["code"], -32000);
        assert!(net_err["error"]["message"]
            .as_str()
            .unwrap()
            .contains("connection refused"));
    }

    #[test]
    fn extracts_sse_events_into_single_line_json_frames() {
        let resp = McpHttpResponse {
            status: 200,
            content_type: Some("text/event-stream; charset=utf-8".to_string()),
            session_id: None,
            body: "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\ndata: \"result\":{\"ok\":true}}\n\n"
                .to_string(),
        };
        let lines = extract_reply_lines(&resp, Some(&json!(1)));
        assert_eq!(lines.len(), 1);
        let parsed: Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["id"], 1);
        assert_eq!(parsed["result"]["ok"], true);
    }
}
