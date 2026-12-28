use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

pub const APP_VERSION: &str = "2.0.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CookieSecureMode {
    Auto,
    Always,
    Never,
}

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub bind_addr: String,
    pub data_dir: PathBuf,
    pub upload_dir: PathBuf,
    pub db_path: PathBuf,
    pub auth_secret: String,
    pub cron_secret: String,
    pub cookie_secure: CookieSecureMode,
    pub default_tz: String,
    pub seed_demo: bool,
    pub seed_assets_dir: Option<PathBuf>,
}

impl AppConfig {
    pub fn from_env_and_args(args: &[String]) -> Result<Self, std::io::Error> {
        let mut bind_addr = env::var("BIND_ADDR").ok().filter(|s| !s.trim().is_empty());
        if bind_addr.is_none() {
            if let Ok(port) = env::var("PORT") {
                if !port.trim().is_empty() {
                    bind_addr = Some(format!("0.0.0.0:{}", port.trim()));
                }
            }
        }
        let mut data_dir = env::var("DATA_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("./data"));

        let mut seed_demo = env::var("SEED_DEMO")
            .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
            .unwrap_or(false);

        let mut i = 1;
        while i < args.len() {
            match args[i].as_str() {
                "--seed-demo" => seed_demo = true,
                "--bind" if i + 1 < args.len() => {
                    bind_addr = Some(args[i + 1].clone());
                    i += 1;
                }
                "--data-dir" if i + 1 < args.len() => {
                    data_dir = PathBuf::from(&args[i + 1]);
                    i += 1;
                }
                _ => {}
            }
            i += 1;
        }

        let bind_addr = bind_addr.unwrap_or_else(|| "0.0.0.0:3552".to_string());
        fs::create_dir_all(&data_dir)?;
        let upload_dir = data_dir.join("uploads");
        fs::create_dir_all(&upload_dir)?;
        let db_path = data_dir.join("app.db");

        let auth_secret = load_or_create_secret("AUTH_SECRET", &data_dir.join("auth.secret"))?;
        let cron_secret = load_or_create_secret("CRON_SECRET", &data_dir.join("cron.secret"))?;

        let cookie_secure = match env::var("COOKIE_SECURE")
            .unwrap_or_else(|_| "auto".to_string())
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "1" | "true" | "yes" | "on" => CookieSecureMode::Always,
            "0" | "false" | "no" | "off" => CookieSecureMode::Never,
            _ => CookieSecureMode::Auto,
        };

        let default_tz = env::var("TZ")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Asia/Shanghai".to_string());

        let seed_assets_dir = find_seed_assets_dir();

        Ok(Self {
            bind_addr,
            data_dir,
            upload_dir,
            db_path,
            auth_secret,
            cron_secret,
            cookie_secure,
            default_tz,
            seed_demo,
            seed_assets_dir,
        })
    }

    /// Construct a deterministic test config inside a temporary directory.
    pub fn for_test(data_dir: PathBuf) -> Result<Self, std::io::Error> {
        fs::create_dir_all(&data_dir)?;
        let upload_dir = data_dir.join("uploads");
        fs::create_dir_all(&upload_dir)?;
        let db_path = data_dir.join("app.db");
        Ok(Self {
            bind_addr: "127.0.0.1:0".to_string(),
            data_dir,
            upload_dir,
            db_path,
            auth_secret: "test-auth-secret-32-bytes-long!!".to_string(),
            cron_secret: "test-cron-secret-32-bytes-long!!".to_string(),
            cookie_secure: CookieSecureMode::Auto,
            default_tz: "Asia/Shanghai".to_string(),
            seed_demo: false,
            seed_assets_dir: find_seed_assets_dir(),
        })
    }
}

fn load_or_create_secret(env_key: &str, file_path: &Path) -> Result<String, std::io::Error> {
    if let Ok(val) = env::var(env_key) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if file_path.exists() {
        let raw = fs::read_to_string(file_path)?;
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    let mut buf = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut buf);
    let secret = URL_SAFE_NO_PAD.encode(buf);
    fs::write(file_path, format!("{secret}\n"))?;
    Ok(secret)
}

fn find_seed_assets_dir() -> Option<PathBuf> {
    if let Ok(custom) = env::var("SEED_ASSETS_DIR") {
        let p = PathBuf::from(custom);
        if p.is_dir() {
            return Some(p);
        }
    }
    let candidates = [
        PathBuf::from("../seed-assets"),
        PathBuf::from("./seed-assets"),
        PathBuf::from("/app/seed-assets"),
    ];
    candidates.into_iter().find(|p| p.is_dir())
}
