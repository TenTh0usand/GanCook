pub mod admin;
pub mod agent;
pub mod auth;
pub mod health;
pub mod mcp;
pub mod meals;
pub mod menu;
pub mod photos;
pub mod prep_stats;

use crate::state::AppState;
use crate::static_files::serve_spa;
use axum::extract::DefaultBodyLimit;
use axum::routing::{delete, get, patch, post, put};
use axum::Router;
use std::sync::Arc;
use tower_http::compression::CompressionLayer;
use tower_http::trace::TraceLayer;

const UPLOAD_BODY_LIMIT: usize = 18 * 1024 * 1024;
const IMPORT_BODY_LIMIT: usize = 105 * 1024 * 1024;

pub fn build_router(state: Arc<AppState>) -> Router {
    let upload_routes = Router::new()
        .route("/api/v1/me", patch(auth::update_me))
        .route("/api/v1/meals/{id}/photos", post(photos::upload_meal_photo))
        .route("/api/v1/dishes", post(menu::create_dish))
        .route("/api/v1/dishes/{id}", put(menu::update_dish))
        .route("/api/v1/prep", post(prep_stats::create_prep))
        .route("/api/v1/prep/{id}", put(prep_stats::update_prep))
        .route("/api/v1/admin/features", post(admin::create_feature))
        .route("/api/v1/admin/features/{id}", put(admin::update_feature))
        .layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT));

    let import_routes = Router::new()
        .route("/api/admin/import", post(admin::import_backup_handler))
        .route("/api/v1/admin/import", post(admin::import_backup_handler))
        .layer(DefaultBodyLimit::max(IMPORT_BODY_LIMIT));

    Router::new()
        // Health & Bootstrap
        .route("/api/v1/health", get(health::health))
        .route("/api/v1/bootstrap", get(health::bootstrap))
        // Auth & Personal Agent Tokens / Context
        .route("/api/v1/auth/setup", post(auth::setup))
        .route("/api/v1/auth/login", post(auth::login))
        .route("/api/v1/auth/register", post(auth::register))
        .route("/api/v1/auth/logout", post(auth::logout))
        .route("/api/v1/auth/change-password", post(auth::change_password))
        .route(
            "/api/v1/me/tokens",
            get(agent::list_my_tokens).post(agent::create_my_token),
        )
        .route("/api/v1/me/tokens/{id}", delete(agent::delete_my_token))
        .route("/api/v1/agent/context", get(agent::get_agent_context))
        // Native Streamable HTTP MCP Server
        .route("/api/mcp", post(mcp::handle_mcp_post).get(mcp::handle_mcp_get))
        // Meals, Orders, Outing & Duties
        .route(
            "/api/v1/meals",
            get(meals::list_meals).post(meals::create_meal),
        )
        .route(
            "/api/v1/meals/{id}",
            get(meals::get_meal_detail).delete(meals::delete_meal),
        )
        .route("/api/v1/meals/{id}/status", patch(meals::set_meal_status))
        .route("/api/v1/meals/{id}/kind", patch(meals::set_meal_kind))
        .route("/api/v1/meals/{id}/outing", put(meals::save_outing))
        .route("/api/v1/meals/{id}/cook-toggle", post(meals::toggle_cook))
        .route("/api/v1/meals/{id}/orders/toggle", post(meals::toggle_order))
        // Photos, Voting & Reviews
        .route("/api/v1/photos/{id}", delete(photos::delete_photo))
        .route(
            "/api/v1/meals/{id}/photo-vote",
            post(photos::toggle_photo_vote),
        )
        .route("/api/v1/meals/{id}/review", put(photos::submit_review))
        // Menu, Dishes & Cook Logs
        .route("/api/v1/menu", get(menu::get_menu))
        .route("/api/v1/dishes/batch", post(menu::batch_create_dishes))
        .route("/api/v1/dishes/{id}", delete(menu::delete_dish))
        .route(
            "/api/v1/dishes/{id}/status",
            patch(menu::set_dish_status),
        )
        .route(
            "/api/v1/dishes/{id}/cook-logs",
            post(menu::create_cook_log),
        )
        .route("/api/v1/cook-logs/{id}", delete(menu::delete_cook_log))
        // Prep, Duties & Stats
        .route("/api/v1/prep", get(prep_stats::get_prep))
        .route("/api/v1/prep/{id}", delete(prep_stats::delete_prep))
        .route("/api/v1/duties", get(prep_stats::get_duties))
        .route("/api/v1/duties/toggle", post(prep_stats::toggle_duty))
        .route("/api/v1/stats", get(prep_stats::get_stats))
        // Admin, Schedules, Storage, Tokens, Backup & Media
        .route("/api/v1/admin/overview", get(admin::overview))
        .route("/api/v1/admin/settings", put(admin::update_settings))
        .route("/api/v1/admin/schedules", post(admin::create_schedule))
        .route(
            "/api/v1/admin/schedules/{id}",
            put(admin::update_schedule).delete(admin::delete_schedule),
        )
        .route("/api/v1/admin/schedules/run", post(admin::run_schedules_now))
        .route("/api/cron/tick", get(admin::cron_tick))
        .route(
            "/api/v1/admin/members/{id}",
            patch(admin::patch_member).delete(admin::delete_member),
        )
        .route("/api/v1/admin/venues/{id}", delete(admin::delete_venue))
        .route("/api/v1/admin/categories", post(admin::create_category))
        .route(
            "/api/v1/admin/categories/{id}",
            put(admin::update_category).delete(admin::delete_category),
        )
        .route(
            "/api/v1/admin/categories/{id}/move",
            post(admin::move_category),
        )
        .route("/api/v1/admin/features/{id}", delete(admin::delete_feature))
        .route(
            "/api/v1/admin/features/{id}/move",
            post(admin::move_feature),
        )
        .route("/api/v1/admin/storage/test", post(admin::test_storage))
        .route("/api/v1/admin/storage", put(admin::save_storage))
        .route("/api/v1/admin/tokens", post(admin::create_token))
        .route("/api/v1/admin/tokens/{id}", delete(admin::delete_token))
        .route("/api/admin/export", get(admin::export_backup))
        .route("/api/v1/admin/export", get(admin::export_backup))
        .route("/api/uploads/{*path}", get(admin::serve_upload))
        .merge(upload_routes)
        .merge(import_routes)
        .fallback(serve_spa)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
