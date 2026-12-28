use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;
use tracing::{debug, warn};

const MAX_TG_TEXT_CHARS: usize = 3950;

#[derive(Debug, Clone, Deserialize)]
pub struct TgUpdate {
    pub update_id: i64,
    pub message: Option<TgMessage>,
    pub callback_query: Option<TgCallbackQuery>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgMessage {
    pub message_id: i64,
    pub chat: TgChat,
    pub from: Option<TgUser>,
    pub date: i64,
    pub text: Option<String>,
    pub caption: Option<String>,
    pub photo: Option<Vec<TgPhotoSize>>,
    pub document: Option<TgDocument>,
    pub voice: Option<TgVoice>,
}

impl TgMessage {
    pub fn content_text(&self) -> Option<String> {
        self.text
            .as_deref()
            .or(self.caption.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    }

    pub fn best_photo_file_id(&self) -> Option<&str> {
        if let Some(photos) = &self.photo {
            if let Some(best) = photos.iter().max_by_key(|p| {
                (
                    p.file_size.unwrap_or(0),
                    (p.width.max(0) as u64).saturating_mul(p.height.max(0) as u64),
                )
            }) {
                return Some(best.file_id.as_str());
            }
        }
        if let Some(doc) = &self.document {
            if let Some(mime) = &doc.mime_type {
                if mime.to_ascii_lowercase().starts_with("image/") {
                    return Some(doc.file_id.as_str());
                }
            }
        }
        None
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgChat {
    pub id: i64,
    #[serde(rename = "type")]
    pub chat_type: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgUser {
    pub id: i64,
    pub first_name: Option<String>,
    pub username: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgPhotoSize {
    pub file_id: String,
    pub width: i64,
    pub height: i64,
    pub file_size: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgDocument {
    pub file_id: String,
    pub mime_type: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgVoice {
    pub file_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TgCallbackQuery {
    pub id: String,
    pub from: TgUser,
    pub message: Option<TgMessage>,
    pub data: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InlineKeyboardMarkup {
    pub inline_keyboard: Vec<Vec<InlineKeyboardButton>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InlineKeyboardButton {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callback_data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

impl InlineKeyboardButton {
    pub fn callback(text: impl Into<String>, data: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            callback_data: Some(data.into()),
            url: None,
        }
    }

    pub fn url(text: impl Into<String>, url: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            callback_data: None,
            url: Some(url.into()),
        }
    }
}

#[derive(Debug, Deserialize)]
struct TgResponse<T> {
    ok: bool,
    result: Option<T>,
    description: Option<String>,
    error_code: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct TgFile {
    file_path: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SentMessage {
    message_id: i64,
}

#[derive(Clone)]
pub struct TelegramClient {
    http: Client,
    token: String,
}

impl TelegramClient {
    pub fn new(token: String) -> Result<Self, String> {
        let http = Client::builder()
            .use_rustls_tls()
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| format!("Failed to build Telegram HTTP client: {e}"))?;
        Ok(Self { http, token })
    }

    fn api_url(&self, method: &str) -> String {
        format!("https://api.telegram.org/bot{}/{method}", self.token)
    }

    fn file_url(&self, file_path: &str) -> String {
        format!(
            "https://api.telegram.org/file/bot{}/{file_path}",
            self.token
        )
    }

    pub async fn get_updates(
        &self,
        offset: Option<i64>,
        timeout_secs: u64,
    ) -> Result<Vec<TgUpdate>, String> {
        let mut body = json!({
            "timeout": timeout_secs,
            "allowed_updates": ["message", "callback_query"]
        });
        if let Some(off) = offset {
            body["offset"] = json!(off);
        }

        let resp = self
            .http
            .post(self.api_url("getUpdates"))
            .timeout(Duration::from_secs(timeout_secs + 15))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Telegram getUpdates request failed: {e}"))?;

        let status = resp.status();
        let parsed: TgResponse<Vec<TgUpdate>> = resp
            .json()
            .await
            .map_err(|e| format!("Telegram getUpdates decode failed (HTTP {status}): {e}"))?;

        if !parsed.ok {
            return Err(format!(
                "Telegram getUpdates API error ({:?}): {}",
                parsed.error_code,
                parsed.description.unwrap_or_default()
            ));
        }

        Ok(parsed.result.unwrap_or_default())
    }

    pub async fn download_file(&self, file_id: &str) -> Result<Vec<u8>, String> {
        let resp = self
            .http
            .post(self.api_url("getFile"))
            .timeout(Duration::from_secs(20))
            .json(&json!({ "file_id": file_id }))
            .send()
            .await
            .map_err(|e| format!("Telegram getFile failed: {e}"))?;

        let parsed: TgResponse<TgFile> = resp
            .json()
            .await
            .map_err(|e| format!("Telegram getFile decode failed: {e}"))?;

        if !parsed.ok {
            return Err(format!(
                "Telegram getFile error: {}",
                parsed.description.unwrap_or_default()
            ));
        }

        let file_path = parsed
            .result
            .and_then(|f| f.file_path)
            .ok_or_else(|| "Telegram getFile returned empty file_path".to_string())?;

        let file_resp = self
            .http
            .get(self.file_url(&file_path))
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(|e| format!("Telegram file download failed: {e}"))?;

        if !file_resp.status().is_success() {
            return Err(format!(
                "Telegram file download returned HTTP {}",
                file_resp.status()
            ));
        }

        let bytes = file_resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading Telegram file bytes: {e}"))?;
        Ok(bytes.to_vec())
    }

    /// Best-effort emoji reaction (`👀` on receive, `✅` on commit). Never fails the caller.
    pub async fn set_reaction(&self, chat_id: i64, message_id: i64, emoji: &str) {
        let body = json!({
            "chat_id": chat_id,
            "message_id": message_id,
            "reaction": [{
                "type": "emoji",
                "emoji": emoji
            }]
        });

        match self
            .http
            .post(self.api_url("setMessageReaction"))
            .timeout(Duration::from_secs(10))
            .json(&body)
            .send()
            .await
        {
            Ok(resp) => {
                if !resp.status().is_success() {
                    let status = resp.status();
                    let txt = resp.text().await.unwrap_or_default();
                    debug!(%status, body = %txt, chat_id, message_id, emoji, "setMessageReaction rejected");
                }
            }
            Err(e) => {
                debug!(error = %e, chat_id, message_id, emoji, "setMessageReaction request failed");
            }
        }
    }

    pub async fn send_message(
        &self,
        chat_id: i64,
        text: &str,
        reply_markup: Option<&InlineKeyboardMarkup>,
    ) -> Result<i64, String> {
        let safe_text = truncate_tg_text(text);
        let mut body = json!({
            "chat_id": chat_id,
            "text": safe_text,
            "disable_web_page_preview": true
        });
        if let Some(markup) = reply_markup {
            body["reply_markup"] = json!(markup);
        }

        let resp = self
            .http
            .post(self.api_url("sendMessage"))
            .timeout(Duration::from_secs(20))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Telegram sendMessage failed: {e}"))?;

        let status = resp.status();
        let parsed: TgResponse<SentMessage> = resp
            .json()
            .await
            .map_err(|e| format!("Telegram sendMessage decode failed (HTTP {status}): {e}"))?;

        if !parsed.ok {
            return Err(format!(
                "Telegram sendMessage error ({:?}): {}",
                parsed.error_code,
                parsed.description.unwrap_or_default()
            ));
        }

        parsed
            .result
            .map(|m| m.message_id)
            .ok_or_else(|| "Telegram sendMessage missing result".to_string())
    }

    pub async fn edit_message_text(
        &self,
        chat_id: i64,
        message_id: i64,
        text: &str,
        reply_markup: Option<&InlineKeyboardMarkup>,
    ) -> Result<(), String> {
        let safe_text = truncate_tg_text(text);
        let mut body = json!({
            "chat_id": chat_id,
            "message_id": message_id,
            "text": safe_text,
            "disable_web_page_preview": true
        });
        if let Some(markup) = reply_markup {
            body["reply_markup"] = json!(markup);
        }

        let resp = self
            .http
            .post(self.api_url("editMessageText"))
            .timeout(Duration::from_secs(20))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Telegram editMessageText failed: {e}"))?;

        let status = resp.status();
        let parsed: TgResponse<serde_json::Value> = resp
            .json()
            .await
            .map_err(|e| format!("Telegram editMessageText decode failed (HTTP {status}): {e}"))?;

        if !parsed.ok {
            let desc = parsed.description.unwrap_or_default();
            if desc
                .to_ascii_lowercase()
                .contains("message is not modified")
            {
                return Ok(());
            }
            return Err(format!(
                "Telegram editMessageText error ({:?}): {desc}",
                parsed.error_code
            ));
        }

        Ok(())
    }

    pub async fn answer_callback_query(&self, callback_query_id: &str, text: Option<&str>) {
        let mut body = json!({
            "callback_query_id": callback_query_id
        });
        if let Some(t) = text {
            body["text"] = json!(t);
        }

        if let Err(e) = self
            .http
            .post(self.api_url("answerCallbackQuery"))
            .timeout(Duration::from_secs(10))
            .json(&body)
            .send()
            .await
        {
            warn!(error = %e, "answerCallbackQuery failed");
        }
    }

    pub async fn set_my_commands(&self) {
        let body = json!({
            "commands": [
                { "command": "status", "description": "查看当前待结算草稿箱状态" },
                { "command": "now", "description": "立刻整理并录入当前批次" },
                { "command": "drop", "description": "清空当前未结算的草稿消息" },
                { "command": "help", "description": "查看使用说明" }
            ]
        });

        if let Err(e) = self
            .http
            .post(self.api_url("setMyCommands"))
            .timeout(Duration::from_secs(15))
            .json(&body)
            .send()
            .await
        {
            debug!(error = %e, "setMyCommands failed (non-fatal)");
        }
    }
}

fn truncate_tg_text(text: &str) -> String {
    if text.chars().count() <= MAX_TG_TEXT_CHARS {
        return text.to_string();
    }
    let mut out: String = text.chars().take(MAX_TG_TEXT_CHARS).collect();
    out.push_str("\n…（内容过长已截断）");
    out
}
