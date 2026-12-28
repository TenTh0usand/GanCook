use crate::error::CliError;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedConfig {
    pub url: String,
    pub token: String,
}

/// Normalize a GanCook server base URL:
/// - trims surrounding whitespace
/// - requires `http://` or `https://` scheme
/// - strips trailing slashes and accidental `/api/v1` or `/api/mcp` suffixes
pub fn normalize_url(raw: &str) -> Result<String, CliError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CliError::Config(
            "Server URL cannot be empty. Pass --url <URL> or set GANCOOK_URL.".to_string(),
        ));
    }

    let (scheme, rest) = if let Some(r) = trimmed
        .strip_prefix("https://")
        .or_else(|| strip_ascii_prefix_ignore_case(trimmed, "https://"))
    {
        ("https://", r)
    } else if let Some(r) = trimmed
        .strip_prefix("http://")
        .or_else(|| strip_ascii_prefix_ignore_case(trimmed, "http://"))
    {
        ("http://", r)
    } else {
        return Err(CliError::Config(format!(
            "Invalid server URL '{trimmed}': must start with http:// or https://"
        )));
    };

    let clean_rest = rest.trim_end_matches('/');
    if clean_rest.is_empty() || clean_rest.starts_with('/') {
        return Err(CliError::Config(format!(
            "Invalid server URL '{trimmed}': missing host"
        )));
    }
    if clean_rest.contains(char::is_whitespace) {
        return Err(CliError::Config(format!(
            "Invalid server URL '{trimmed}': contains whitespace"
        )));
    }

    let mut normalized = format!("{scheme}{clean_rest}");
    for suffix in ["/api/v1", "/api/mcp"] {
        if let Some(stripped) = normalized.strip_suffix(suffix) {
            normalized = stripped.trim_end_matches('/').to_string();
            break;
        }
    }

    Ok(normalized)
}

fn strip_ascii_prefix_ignore_case<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    if s.len() < prefix.len() {
        return None;
    }
    let (head, tail) = s.split_at(prefix.len());
    if head.eq_ignore_ascii_case(prefix) {
        Some(tail)
    } else {
        None
    }
}

pub fn mask_token(token: &str) -> String {
    let chars: Vec<char> = token.chars().collect();
    if chars.len() <= 8 {
        return "***".to_string();
    }
    let head: String = chars[..7].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}...{tail}")
}

/// Returns `~/.gancook/config.json` (or `$GANCOOK_CONFIG` if explicitly set).
pub fn default_config_path() -> Result<PathBuf, CliError> {
    if let Some(custom) = env::var_os("GANCOOK_CONFIG") {
        let path = PathBuf::from(custom);
        if !path.as_os_str().is_empty() {
            return Ok(path);
        }
    }

    let home = home_dir().ok_or_else(|| {
        CliError::Config(
            "Unable to determine home directory (HOME / USERPROFILE not set).".to_string(),
        )
    })?;
    Ok(home.join(".gancook").join("config.json"))
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("USERPROFILE")
            .filter(|v| !v.is_empty())
            .or_else(|| env::var_os("HOME").filter(|v| !v.is_empty()))
            .map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .or_else(|| env::var_os("USERPROFILE").filter(|v| !v.is_empty()))
            .map(PathBuf::from)
    }
}

pub fn parse_stored_config(raw: &str) -> Result<StoredConfig, CliError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(StoredConfig::default());
    }
    serde_json::from_str::<StoredConfig>(trimmed)
        .map_err(|e| CliError::Config(format!("Failed to parse config JSON: {e}")))
}

pub fn load_stored_config(path: &Path) -> Result<StoredConfig, CliError> {
    if !path.exists() {
        return Ok(StoredConfig::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| {
        CliError::Config(format!("Failed to read config file {}: {e}", path.display()))
    })?;
    parse_stored_config(&raw)
}

pub fn save_stored_config(path: &Path, cfg: &StoredConfig) -> Result<(), CliError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                CliError::Io(format!(
                    "Failed to create config directory {}: {e}",
                    parent.display()
                ))
            })?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
            }
        }
    }

    let mut content = serde_json::to_string_pretty(cfg)
        .map_err(|e| CliError::Config(format!("Failed to serialize config: {e}")))?;
    content.push('\n');

    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| {
                CliError::Io(format!("Failed to write config {}: {e}", path.display()))
            })?;
        file.write_all(content.as_bytes())?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }

    #[cfg(not(unix))]
    {
        fs::write(path, content)
            .map_err(|e| CliError::Io(format!("Failed to write config {}: {e}", path.display())))?;
    }

    Ok(())
}

/// Resolve URL and token with precedence:
/// CLI flags / env vars (`GANCOOK_URL`, `GANCOOK_TOKEN`) > `~/.gancook/config.json`.
pub fn resolve_config(
    flag_or_env_url: Option<&str>,
    flag_or_env_token: Option<&str>,
    stored: &StoredConfig,
) -> Result<ResolvedConfig, CliError> {
    let raw_url = flag_or_env_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.url.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .ok_or_else(|| {
            CliError::Config(
                "Missing GanCook URL. Pass --url <URL>, set GANCOOK_URL, or run `gancook auth login --url <URL> --token <TOKEN>`."
                    .to_string(),
            )
        })?;

    let raw_token = flag_or_env_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            stored
                .token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| {
            CliError::Config(
                "Missing GanCook API token. Pass --token <TOKEN>, set GANCOOK_TOKEN, or run `gancook auth login --url <URL> --token <TOKEN>`."
                    .to_string(),
            )
        })?;

    Ok(ResolvedConfig {
        url: normalize_url(raw_url)?,
        token: raw_token.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_url_handles_slashes_and_suffixes() {
        assert_eq!(
            normalize_url("https://gancook.10k.ren/").unwrap(),
            "https://gancook.10k.ren"
        );
        assert_eq!(
            normalize_url("  https://gancook.10k.ren///  ").unwrap(),
            "https://gancook.10k.ren"
        );
        assert_eq!(
            normalize_url("http://127.0.0.1:3552/api/v1/").unwrap(),
            "http://127.0.0.1:3552"
        );
        assert_eq!(
            normalize_url("HTTPS://gancook.10k.ren/api/mcp").unwrap(),
            "https://gancook.10k.ren"
        );
        assert_eq!(
            normalize_url("https://host.example/gancook/").unwrap(),
            "https://host.example/gancook"
        );
    }

    #[test]
    fn normalize_url_rejects_invalid_inputs() {
        assert!(normalize_url("").is_err());
        assert!(normalize_url("gancook.10k.ren").is_err());
        assert!(normalize_url("ftp://gancook.10k.ren").is_err());
        assert!(normalize_url("https://").is_err());
        assert!(normalize_url("https://bad host.example").is_err());
    }

    #[test]
    fn config_parsing_and_precedence() {
        let stored =
            parse_stored_config(r#"{"url":"https://stored.example/","token":"gc_stored123"}"#)
                .unwrap();
        assert_eq!(stored.url.as_deref(), Some("https://stored.example/"));
        assert_eq!(stored.token.as_deref(), Some("gc_stored123"));

        // Fallback to stored config when flags/env omitted
        let resolved = resolve_config(None, None, &stored).unwrap();
        assert_eq!(resolved.url, "https://stored.example");
        assert_eq!(resolved.token, "gc_stored123");

        // CLI / env overrides stored config
        let overridden = resolve_config(
            Some("https://override.example/api/v1"),
            Some("gc_override999"),
            &stored,
        )
        .unwrap();
        assert_eq!(overridden.url, "https://override.example");
        assert_eq!(overridden.token, "gc_override999");

        // Missing fields produce Config error
        let empty = parse_stored_config("").unwrap();
        assert!(resolve_config(None, None, &empty).is_err());
        assert!(resolve_config(Some("https://a.example"), None, &empty).is_err());
    }

    #[test]
    fn config_roundtrip_write_and_read() {
        let unique = format!(
            "gancook_cli_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = env::temp_dir().join(unique);
        let path = dir.join(".gancook").join("config.json");

        let cfg = StoredConfig {
            url: Some("https://gancook.10k.ren".to_string()),
            token: Some("gc_secret_token_12345".to_string()),
        };
        save_stored_config(&path, &cfg).unwrap();

        let loaded = load_stored_config(&path).unwrap();
        assert_eq!(loaded, cfg);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mask_token_hides_middle() {
        assert_eq!(mask_token("gc_1234567890abcdef"), "gc_1234...cdef");
        assert_eq!(mask_token("short"), "***");
    }
}
