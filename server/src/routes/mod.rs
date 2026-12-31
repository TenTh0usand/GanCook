pub mod admin;
pub mod agent;
pub mod auth;
pub mod drinks;
pub mod fridge;
pub mod health;
pub mod journals;
pub mod mcp;
pub mod meals;
pub mod media;
pub mod menu;
pub mod photos;
pub mod prep_stats;

use crate::state::AppState;
use crate::static_files::serve_spa;
use axum::extract::DefaultBodyLimit;
use axum::http::header::{CONTENT_RANGE, CONTENT_TYPE};
use axum::http::{Response, StatusCode};
use axum::routing::{delete, get, patch, post, put};
use axum::Router;
use std::sync::Arc;
use tower_http::compression::predicate::{DefaultPredicate, Predicate};
use tower_http::compression::CompressionLayer;
use tower_http::trace::TraceLayer;

const UPLOAD_BODY_LIMIT: usize = 18 * 1024 * 1024;
const MEDIA_UPLOAD_BODY_LIMIT: usize = 40 * 1024 * 1024;
const IMPORT_BODY_LIMIT: usize = 105 * 1024 * 1024;

#[derive(Clone, Default)]
struct SkipMediaAndRangePredicate {
    default: DefaultPredicate,
}

impl Predicate for SkipMediaAndRangePredicate {
    fn should_compress<B>(&self, response: &Response<B>) -> bool
    where
        B: axum::body::HttpBody,
    {
        if response.status() == StatusCode::PARTIAL_CONTENT
            || response.headers().contains_key(CONTENT_RANGE)
        {
            return false;
        }
        if let Some(ct) = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
        {
            let lower = ct.to_ascii_lowercase();
            if lower.starts_with("video/") || lower.starts_with("image/") {
                return false;
            }
        }
        self.default.should_compress(response)
    }
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let upload_routes = Router::new()
        .route("/api/v1/me", patch(auth::update_me))
        .route("/api/v1/drinks", post(drinks::create_drink))
        .route("/api/v1/drinks/{id}", put(drinks::update_drink))
        .route("/api/v1/prep", post(prep_stats::create_prep))
        .route("/api/v1/prep/{id}", put(prep_stats::update_prep))
        .route("/api/v1/admin/features", post(admin::create_feature))
        .route("/api/v1/admin/features/{id}", put(admin::update_feature))
        .layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT));

    let media_upload_routes = Router::new()
        .route("/api/v1/media", post(media::upload_media))
        .route("/api/v1/meals/{id}/photos", post(photos::upload_meal_photo))
        .route("/api/v1/dishes", post(menu::create_dish))
        .route("/api/v1/dishes/{id}", put(menu::update_dish))
        .route("/api/v1/dishes/{id}/photos", post(menu::add_dish_photo))
        .route("/api/v1/fridge/items", post(fridge::create_fridge_items))
        .route("/api/v1/fridge/items/{id}", patch(fridge::update_fridge_item))
        .layer(DefaultBodyLimit::max(MEDIA_UPLOAD_BODY_LIMIT));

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
        // Universal Media Assets (Images & Live Photos)
        .route(
            "/api/v1/media/{id}",
            get(media::get_media).delete(media::delete_media),
        )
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
        // Menu, Dishes, Prep Menu & Cook Logs
        .route("/api/v1/menu", get(menu::get_menu))
        .route("/api/v1/dishes/batch", post(menu::batch_create_dishes))
        .route("/api/v1/dishes/{id}", delete(menu::delete_dish))
        .route("/api/v1/dishes/{id}/promote", post(menu::promote_dish))
        .route(
            "/api/v1/dishes/{id}/photos/{photo_id}/cover",
            patch(menu::set_dish_photo_cover),
        )
        .route(
            "/api/v1/dishes/{id}/photos/{photo_id}",
            delete(menu::delete_dish_photo),
        )
        .route(
            "/api/v1/dishes/{id}/status",
            patch(menu::set_dish_status),
        )
        .route(
            "/api/v1/dishes/{id}/cook-logs",
            post(menu::create_cook_log),
        )
        .route("/api/v1/cook-logs/{id}", delete(menu::delete_cook_log))
        // Independent Drinks & Drink Orders
        .route("/api/v1/drinks", get(drinks::list_drinks))
        .route("/api/v1/drinks/{id}", delete(drinks::delete_drink))
        .route("/api/v1/drinks/{id}/status", patch(drinks::set_drink_status))
        .route(
            "/api/v1/drink-orders",
            get(drinks::list_drink_orders).post(drinks::create_drink_order),
        )
        .route(
            "/api/v1/drink-orders/{id}",
            put(drinks::update_drink_order).delete(drinks::delete_drink_order),
        )
        .route(
            "/api/v1/drink-orders/{id}/status",
            patch(drinks::set_drink_order_status),
        )
        // Food Journals (天子食经 & 尚膳司手札)
        .route(
            "/api/v1/journals",
            get(journals::list_journals).post(journals::create_journal),
        )
        .route(
            "/api/v1/journals/{id}",
            get(journals::get_journal_detail)
                .put(journals::update_journal)
                .delete(journals::delete_journal),
        )
        // Prep, Duties & Stats
        .route("/api/v1/prep", get(prep_stats::get_prep))
        .route("/api/v1/prep/{id}", delete(prep_stats::delete_prep))
        // Fridge / Cold Storage Inventory
        .route("/api/v1/fridge/items", get(fridge::list_fridge_items))
        .route(
            "/api/v1/fridge/items/{id}",
            delete(fridge::delete_fridge_item),
        )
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
        .merge(media_upload_routes)
        .merge(import_routes)
        .fallback(serve_spa)
        .layer(CompressionLayer::new().compress_when(SkipMediaAndRangePredicate::default()))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
