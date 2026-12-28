use crate::scheduler::BatchTimingConfig;
use chrono_tz::Tz;
use std::path::PathBuf;

pub const DEFAULT_LLM_BASE_URL: &str = "https://api.deepseek.com/v1";
pub const DEFAULT_LLM_MODEL: &str = "deepseek-v4.1-flash-1214";
pub const DEFAULT_LLM_TEMPERATURE: f32 = 0.1;
pub const DEFAULT_DATA_DIR: &str = "/data";
pub const DEFAULT_TZ: &str = "Asia/Shanghai";
pub const DEFAULT_BATCH_WINDOW_SECS: i64 = 900; // 15 minutes from first message
pub const DEFAULT_QUIET_GRACE_SECS: i64 = 600; // 10 minutes quiet after last message
pub const DEFAULT_MAX_WAIT_SECS: i64 = 7200; // 2 hours absolute safety cap
pub const DEFAULT_MAX_BATCH_IMAGES: usize = 12;
pub const DEFAULT_CONFIDENCE_THRESHOLD: f32 = 0.75;
pub const DEFAULT_POLL_TICK_SECS: u64 = 15;
pub const DEFAULT_AGENT_BRIDGE_BIND: &str = "0.0.0.0:3553";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentMode {
    DirectLlm,
    Webhook,
    Pull,
}

impl AgentMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::DirectLlm => "direct_llm",
            Self::Webhook => "webhook",
            Self::Pull => "pull",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "direct_llm" | "direct" => Ok(Self::DirectLlm),
            "webhook" => Ok(Self::Webhook),
            "pull" => Ok(Self::Pull),
            other => Err(format!(
                "Invalid AGENT_MODE '{other}' (expected direct_llm, webhook, or pull)"
            )),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub telegram_bot_token: String,
    pub telegram_allowed_user_id: i64,
    pub gancook_url: String,
    pub gancook_token: String,
    pub agent_mode: AgentMode,
    pub agent_webhook_url: Option<String>,
    pub agent_bridge_bind: Option<String>,
    pub agent_bridge_secret: Option<String>,
    pub llm_base_url: String,
    pub llm_api_key: Option<String>,
    pub llm_model: String,
    pub llm_temperature: f32,
    pub data_dir: PathBuf,
    pub tz: Tz,
    pub batch_window_secs: i64,
    pub quiet_grace_secs: i64,
    pub max_wait_secs: i64,
    pub max_batch_images: usize,
    pub confidence_threshold: f32,
    pub poll_tick_secs: u64,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    pub fn from_lookup<F>(get: F) -> Result<Self, String>
    where
        F: Fn(&str) -> Option<String>,
    {
        let telegram_bot_token = require_non_empty(&get, "TELEGRAM_BOT_TOKEN")?;
        let allowed_raw = require_non_empty(&get, "TELEGRAM_ALLOWED_USER_ID")?;
        let telegram_allowed_user_id: i64 = allowed_raw.parse().map_err(|_| {
            format!(
                "TELEGRAM_ALLOWED_USER_ID must be a numeric Telegram user ID, got '{allowed_raw}'"
            )
        })?;
        if telegram_allowed_user_id <= 0 {
            return Err("TELEGRAM_ALLOWED_USER_ID must be a positive integer".to_string());
        }

        let gancook_url = normalize_base_url(&require_non_empty(&get, "GANCOOK_URL")?);
        let gancook_token = require_non_empty(&get, "GANCOOK_TOKEN")?;

        let agent_mode = match optional_non_empty(&get, "AGENT_MODE") {
            Some(v) => AgentMode::parse(&v)?,
            None => AgentMode::DirectLlm,
        };
        let agent_webhook_url = optional_non_empty(&get, "AGENT_WEBHOOK_URL");
        let agent_bridge_secret = optional_non_empty(&get, "AGENT_BRIDGE_SECRET");
        let agent_bridge_bind = match optional_non_empty(&get, "AGENT_BRIDGE_BIND") {
            Some(v)
                if matches!(
                    v.to_ascii_lowercase().as_str(),
                    "off" | "none" | "disabled" | "false"
                ) =>
            {
                None
            }
            Some(v) => Some(v),
            None => Some(DEFAULT_AGENT_BRIDGE_BIND.to_string()),
        };

        let llm_base_url = normalize_base_url(
            &optional_non_empty(&get, "LLM_BASE_URL")
                .unwrap_or_else(|| DEFAULT_LLM_BASE_URL.to_string()),
        );
        let llm_api_key = optional_non_empty(&get, "LLM_API_KEY");
        let llm_model =
            optional_non_empty(&get, "LLM_MODEL").unwrap_or_else(|| DEFAULT_LLM_MODEL.to_string());
        let llm_temperature =
            parse_f32(&get, "LLM_TEMPERATURE", DEFAULT_LLM_TEMPERATURE)?.clamp(0.0, 2.0);

        // Mode-specific required configuration validation
        match agent_mode {
            AgentMode::DirectLlm => {
                if llm_api_key.is_none() {
                    return Err(
                        "Missing required env var: LLM_API_KEY (required when AGENT_MODE=direct_llm)"
                            .to_string(),
                    );
                }
            }
            AgentMode::Webhook => {
                if agent_webhook_url.is_none() {
                    return Err(
                        "Missing required env var: AGENT_WEBHOOK_URL (required when AGENT_MODE=webhook)"
                            .to_string(),
                    );
                }
                if agent_bridge_secret.is_none() {
                    return Err(
                        "Missing required env var: AGENT_BRIDGE_SECRET (required when AGENT_MODE=webhook)"
                            .to_string(),
                    );
                }
                if agent_bridge_bind.is_none() {
                    return Err(
                        "AGENT_BRIDGE_BIND cannot be disabled when AGENT_MODE=webhook".to_string(),
                    );
                }
            }
            AgentMode::Pull => {
                if agent_bridge_secret.is_none() {
                    return Err(
                        "Missing required env var: AGENT_BRIDGE_SECRET (required when AGENT_MODE=pull)"
                            .to_string(),
                    );
                }
                if agent_bridge_bind.is_none() {
                    return Err(
                        "AGENT_BRIDGE_BIND cannot be disabled when AGENT_MODE=pull".to_string()
                    );
                }
            }
        }

        let data_dir = PathBuf::from(
            optional_non_empty(&get, "DATA_DIR").unwrap_or_else(|| DEFAULT_DATA_DIR.to_string()),
        );

        let tz_str = optional_non_empty(&get, "TZ").unwrap_or_else(|| DEFAULT_TZ.to_string());
        let tz: Tz = tz_str
            .parse()
            .map_err(|_| format!("Invalid TZ timezone '{tz_str}' (expected e.g. Asia/Shanghai)"))?;

        let batch_window_secs = parse_i64(&get, "BATCH_WINDOW_SECS", DEFAULT_BATCH_WINDOW_SECS)?;
        let quiet_grace_secs = parse_i64(&get, "QUIET_GRACE_SECS", DEFAULT_QUIET_GRACE_SECS)?;
        let max_wait_secs = parse_i64(&get, "MAX_WAIT_SECS", DEFAULT_MAX_WAIT_SECS)?;
        let max_batch_images = parse_usize(&get, "MAX_BATCH_IMAGES", DEFAULT_MAX_BATCH_IMAGES)?;
        let confidence_threshold =
            parse_f32(&get, "CONFIDENCE_THRESHOLD", DEFAULT_CONFIDENCE_THRESHOLD)?.clamp(0.0, 1.0);
        let poll_tick_secs = parse_u64(&get, "POLL_TICK_SECS", DEFAULT_POLL_TICK_SECS)?.max(1);

        if batch_window_secs < 0 {
            return Err("BATCH_WINDOW_SECS must be >= 0".to_string());
        }
        if quiet_grace_secs < 0 {
            return Err("QUIET_GRACE_SECS must be >= 0".to_string());
        }
        if max_wait_secs < 0 {
            return Err("MAX_WAIT_SECS must be >= 0".to_string());
        }

        Ok(Self {
            telegram_bot_token,
            telegram_allowed_user_id,
            gancook_url,
            gancook_token,
            agent_mode,
            agent_webhook_url,
            agent_bridge_bind,
            agent_bridge_secret,
            llm_base_url,
            llm_api_key,
            llm_model,
            llm_temperature,
            data_dir,
            tz,
            batch_window_secs,
            quiet_grace_secs,
            max_wait_secs,
            max_batch_images,
            confidence_threshold,
            poll_tick_secs,
        })
    }

    pub fn timing(&self) -> BatchTimingConfig {
        BatchTimingConfig {
            batch_window_secs: self.batch_window_secs,
            quiet_grace_secs: self.quiet_grace_secs,
            max_wait_secs: self.max_wait_secs,
            max_batch_images: self.max_batch_images,
        }
    }

    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("bot.db")
    }

    pub fn cache_dir(&self) -> PathBuf {
        self.data_dir.join("cache")
    }

    /// Strict single-user private-chat authorization gate.
    /// Silently ignores all group/supergroup/channel chats and any other user ID.
    pub fn is_authorized_private_message(
        &self,
        chat_type: &str,
        from_user_id: Option<i64>,
    ) -> bool {
        chat_type == "private" && from_user_id == Some(self.telegram_allowed_user_id)
    }

    /// Strict single-user private-chat authorization gate for inline callback queries.
    pub fn is_authorized_callback(&self, chat_type: Option<&str>, from_user_id: i64) -> bool {
        chat_type == Some("private") && from_user_id == self.telegram_allowed_user_id
    }
}

fn require_non_empty<F>(get: &F, key: &str) -> Result<String, String>
where
    F: Fn(&str) -> Option<String>,
{
    optional_non_empty(get, key).ok_or_else(|| format!("Missing required env var: {key}"))
}

fn optional_non_empty<F>(get: &F, key: &str) -> Option<String>
where
    F: Fn(&str) -> Option<String>,
{
    get(key)
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn normalize_base_url(raw: &str) -> String {
    raw.trim().trim_end_matches('/').to_string()
}

fn parse_i64<F>(get: &F, key: &str, default: i64) -> Result<i64, String>
where
    F: Fn(&str) -> Option<String>,
{
    match optional_non_empty(get, key) {
        Some(v) => v
            .parse::<i64>()
            .map_err(|_| format!("{key} must be an integer, got '{v}'")),
        None => Ok(default),
    }
}

fn parse_u64<F>(get: &F, key: &str, default: u64) -> Result<u64, String>
where
    F: Fn(&str) -> Option<String>,
{
    match optional_non_empty(get, key) {
        Some(v) => v
            .parse::<u64>()
            .map_err(|_| format!("{key} must be a non-negative integer, got '{v}'")),
        None => Ok(default),
    }
}

fn parse_usize<F>(get: &F, key: &str, default: usize) -> Result<usize, String>
where
    F: Fn(&str) -> Option<String>,
{
    match optional_non_empty(get, key) {
        Some(v) => v
            .parse::<usize>()
            .map_err(|_| format!("{key} must be a non-negative integer, got '{v}'")),
        None => Ok(default),
    }
}

fn parse_f32<F>(get: &F, key: &str, default: f32) -> Result<f32, String>
where
    F: Fn(&str) -> Option<String>,
{
    match optional_non_empty(get, key) {
        Some(v) => v
            .parse::<f32>()
            .ok()
            .filter(|f| f.is_finite())
            .ok_or_else(|| format!("{key} must be a finite float, got '{v}'")),
        None => Ok(default),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn base_env() -> HashMap<&'static str, &'static str> {
        let mut m = HashMap::new();
        m.insert("TELEGRAM_BOT_TOKEN", "123456:ABC-DEF");
        m.insert("TELEGRAM_ALLOWED_USER_ID", "987654321");
        m.insert("GANCOOK_URL", "https://gancook.10k.ren/");
        m.insert("GANCOOK_TOKEN", "gc_test_token");
        m.insert("LLM_API_KEY", "sk-test-key");
        m
    }

    #[test]
    fn defaults_and_url_normalization() {
        let env = base_env();
        let cfg = Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).unwrap();
        assert_eq!(cfg.agent_mode, AgentMode::DirectLlm);
        assert_eq!(cfg.agent_bridge_bind.as_deref(), Some("0.0.0.0:3553"));
        assert_eq!(cfg.telegram_allowed_user_id, 987654321);
        assert_eq!(cfg.gancook_url, "https://gancook.10k.ren");
        assert_eq!(cfg.llm_base_url, "https://api.deepseek.com/v1");
        assert_eq!(cfg.llm_model, "deepseek-v4.1-flash-1214");
        assert!((cfg.llm_temperature - 0.1).abs() < 1e-6);
        assert_eq!(cfg.batch_window_secs, 900);
        assert_eq!(cfg.quiet_grace_secs, 600);
        assert_eq!(cfg.max_wait_secs, 7200);
        assert_eq!(cfg.max_batch_images, 12);
        assert!((cfg.confidence_threshold - 0.75).abs() < 1e-6);
        assert_eq!(cfg.poll_tick_secs, 15);
        assert_eq!(cfg.tz, chrono_tz::Asia::Shanghai);
    }

    #[test]
    fn agent_modes_webhook_and_pull_do_not_require_llm_api_key() {
        let mut env = base_env();
        env.remove("LLM_API_KEY");
        env.insert("AGENT_MODE", "pull");
        // Pull requires AGENT_BRIDGE_SECRET
        assert!(Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).is_err());

        env.insert("AGENT_BRIDGE_SECRET", "bridge-secret-123");
        let pull_cfg = Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).unwrap();
        assert_eq!(pull_cfg.agent_mode, AgentMode::Pull);
        assert!(pull_cfg.llm_api_key.is_none());

        // Webhook requires both AGENT_WEBHOOK_URL and AGENT_BRIDGE_SECRET
        env.insert("AGENT_MODE", "webhook");
        assert!(Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).is_err());

        env.insert("AGENT_WEBHOOK_URL", "http://hermes:8080/hooks/gancook");
        let wh_cfg = Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).unwrap();
        assert_eq!(wh_cfg.agent_mode, AgentMode::Webhook);
        assert_eq!(
            wh_cfg.agent_webhook_url.as_deref(),
            Some("http://hermes:8080/hooks/gancook")
        );
    }

    #[test]
    fn strict_private_single_user_auth_filtering() {
        let env = base_env();
        let cfg = Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).unwrap();

        // Only private chat from allowed user passes
        assert!(cfg.is_authorized_private_message("private", Some(987654321)));
        assert!(cfg.is_authorized_callback(Some("private"), 987654321));

        // Any other user in private chat is silently ignored
        assert!(!cfg.is_authorized_private_message("private", Some(111111111)));
        assert!(!cfg.is_authorized_private_message("private", None));
        assert!(!cfg.is_authorized_callback(Some("private"), 111111111));

        // Group / supergroup / channel messages are ALWAYS ignored even from allowed user
        assert!(!cfg.is_authorized_private_message("group", Some(987654321)));
        assert!(!cfg.is_authorized_private_message("supergroup", Some(987654321)));
        assert!(!cfg.is_authorized_private_message("channel", Some(987654321)));
        assert!(!cfg.is_authorized_callback(Some("group"), 987654321));
        assert!(!cfg.is_authorized_callback(Some("supergroup"), 987654321));
        assert!(!cfg.is_authorized_callback(None, 987654321));
    }

    #[test]
    fn rejects_invalid_user_id_or_missing_required() {
        let mut env = base_env();
        env.insert("TELEGRAM_ALLOWED_USER_ID", "not-a-number");
        assert!(Config::from_lookup(|k| env.get(k).map(|v| (*v).to_string())).is_err());

        let mut env2 = base_env();
        env2.insert("TELEGRAM_ALLOWED_USER_ID", "0");
        assert!(Config::from_lookup(|k| env2.get(k).map(|v| (*v).to_string())).is_err());

        let mut env3 = base_env();
        env3.remove("GANCOOK_TOKEN");
        assert!(Config::from_lookup(|k| env3.get(k).map(|v| (*v).to_string())).is_err());
    }
}
