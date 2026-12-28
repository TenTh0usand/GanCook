use crate::auth::{list_members, OptionalAuthUser, UserSummary};
use crate::config::APP_VERSION;
use crate::db::{db_health_ok, get_family_settings};
use crate::error::AppResult;
use crate::state::AppState;
use crate::time_util::{add_days, today_local};
use axum::extract::State;
use axum::Json;
use rusqlite::params;
use serde::Serialize;
use std::sync::Arc;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub ok: bool,
    pub version: &'static str,
    pub engine: &'static str,
    pub db_ok: bool,
    pub uptime_sec: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapResponse {
    pub version: &'static str,
    pub setup_needed: bool,
    pub family_name: String,
    pub registration_open: bool,
    pub has_join_code: bool,
    pub timezone: String,
    pub today: String,
    pub user: Option<UserSummary>,
    pub members: Vec<UserSummary>,
    pub upcoming_count: i64,
    pub today_prep_count: i64,
}

pub async fn health(State(state): State<Arc<AppState>>) -> Json<HealthResponse> {
    let db_ok = db_health_ok(&state.db);
    Json(HealthResponse {
        ok: db_ok,
        version: APP_VERSION,
        engine: "rust-axum",
        db_ok,
        uptime_sec: state.started_at.elapsed().as_secs(),
    })
}

pub async fn bootstrap(
    State(state): State<Arc<AppState>>,
    OptionalAuthUser(user): OptionalAuthUser,
) -> AppResult<Json<BootstrapResponse>> {
    let conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let today = today_local(&settings.timezone);
    let members = list_members(&conn)?;
    let setup_needed = members.is_empty();

    let (upcoming_count, today_prep_count) = if user.is_some() && !setup_needed {
        let end_day = add_days(&today, 3).unwrap_or_else(|| today.clone());
        let upcoming: i64 = conn.query_row(
            "SELECT count(*) FROM meals
             WHERE date >= ?1 AND date <= ?2
               AND status IN ('ordering', 'cooking')",
            params![today, end_day],
            |r| r.get(0),
        )?;
        let prep_cnt: i64 = conn.query_row(
            "SELECT count(*) FROM prep_logs WHERE date = ?1",
            params![today],
            |r| r.get(0),
        )?;
        (upcoming, prep_cnt)
    } else {
        (0, 0)
    };

    Ok(Json(BootstrapResponse {
        version: APP_VERSION,
        setup_needed,
        family_name: settings.family_name,
        registration_open: settings.registration_open,
        has_join_code: !settings.join_code.is_empty(),
        timezone: settings.timezone,
        today,
        user,
        members,
        upcoming_count,
        today_prep_count,
    }))
}
