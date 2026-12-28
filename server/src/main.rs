use gancook_server::config::{AppConfig, APP_VERSION};
use gancook_server::db::init_db;
use gancook_server::scheduler::spawn_scheduler;
use gancook_server::seed::seed_demo_if_empty;
use gancook_server::state::AppState;
use gancook_server::build_app;
use std::env;
use std::sync::Arc;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("gancook_server=info,tower_http=info")),
        )
        .init();

    let args: Vec<String> = env::args().collect();
    let config = AppConfig::from_env_and_args(&args)?;
    let bind_addr = config.bind_addr.clone();
    let should_seed = config.seed_demo;

    tracing::info!(
        version = APP_VERSION,
        bind = %bind_addr,
        data_dir = %config.data_dir.display(),
        "starting gancook-server"
    );

    let pool = init_db(&config.db_path).map_err(|e| format!("DB init failed: {}", e.message))?;
    let state = Arc::new(AppState::new(config, pool));

    if should_seed {
        if let Err(e) = seed_demo_if_empty(&state).await {
            tracing::error!(error = %e.message, "demo seed failed");
        }
    }

    spawn_scheduler(state.clone());

    let app = build_app(state);
    let listener = TcpListener::bind(&bind_addr).await?;
    tracing::info!("listening on http://{bind_addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received, stopping server");
}
