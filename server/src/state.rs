use crate::auth::{LoginRateLimiter, TokenRateLimiter};
use crate::config::AppConfig;
use crate::db::DbPool;
use std::time::Instant;

pub struct AppState {
    pub config: AppConfig,
    pub db: DbPool,
    pub http: reqwest::Client,
    pub rate_limiter: LoginRateLimiter,
    pub token_rate_limiter: TokenRateLimiter,
    pub started_at: Instant,
}

impl AppState {
    pub fn new(config: AppConfig, db: DbPool) -> Self {
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("failed to build reqwest client");
        Self {
            config,
            db,
            http,
            rate_limiter: LoginRateLimiter::new(),
            token_rate_limiter: TokenRateLimiter::new(),
            started_at: Instant::now(),
        }
    }
}
