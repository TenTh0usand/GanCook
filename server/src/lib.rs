pub mod auth;
pub mod backup;
pub mod config;
pub mod db;
pub mod error;
pub mod media;
pub mod routes;
pub mod scheduler;
pub mod seed;
pub mod state;
pub mod static_files;
pub mod storage;
pub mod time_util;

use axum::Router;
use state::AppState;
use std::sync::Arc;

pub fn build_app(state: Arc<AppState>) -> Router {
    routes::build_router(state)
}
