use chrono::Utc;
use gancook_bot::bridge::{
    build_batch_payload, build_bridge_router, dispatch_webhook_batch, BridgeState,
    WebhookDispatchPayload,
};
use gancook_bot::config::{AgentMode, Config};
use gancook_bot::db::{delete_batch_cache_files, Db};
use gancook_bot::executor::{
    build_confirm_keyboard, build_undo_keyboard, execute_plan, format_confirmation_card,
    format_execution_receipt, needs_confirmation, undo_resources, CreatedResource,
};
use gancook_bot::gancook::GanCookClient;
use gancook_bot::llm::{ActionPlan, LlmClient};
use gancook_bot::media::{choose_vision_max_side, process_dual_track_image};
use gancook_bot::scheduler::{flush_reason, seconds_until_flush, FlushReason};
use gancook_bot::telegram::{
    TelegramClient, TgCallbackQuery, TgMediaAttachment, TgMessage, TgUpdate,
};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;
use tracing::{error, info, warn};
use uuid::Uuid;

const POLL_TIMEOUT_SECS: u64 = 25;
const MAX_AUTO_FLUSH_RETRIES: u32 = 3;

struct AppContext {
    config: Config,
    db: Db,
    tg: TelegramClient,
    gancook: GanCookClient,
    llm: Option<LlmClient>,
    /// Serializes batch flushes so `/now`, max-image trigger, and scheduler ticks never race.
    flush_lock: Mutex<()>,
    /// Tracks `(attempts, retry_after_unix_sec)` for transient LLM/webhook/GanCook errors to prevent hot loops.
    retry_backoff: Mutex<HashMap<String, (u32, i64)>>,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("gancook_bot=info")),
        )
        .init();

    let config = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            error!(error = %e, "Invalid configuration");
            std::process::exit(1);
        }
    };

    if let Err(e) = std::fs::create_dir_all(config.cache_dir()) {
        error!(error = %e, dir = %config.cache_dir().display(), "Failed creating cache directory");
        std::process::exit(1);
    }

    let db = match Db::open(&config.db_path()) {
        Ok(d) => d,
        Err(e) => {
            error!(error = %e, "Failed initializing SQLite database");
            std::process::exit(1);
        }
    };

    match db.recover_stuck_flushing_batches(now_sec()) {
        Ok(0) => {}
        Ok(n) => warn!(
            recovered = n,
            "Recovered stuck flushing batch(es) from prior crash"
        ),
        Err(e) => warn!(error = %e, "Failed checking stuck flushing batches"),
    }

    let tg = match TelegramClient::new(config.telegram_bot_token.clone()) {
        Ok(c) => c,
        Err(e) => {
            error!(error = %e, "Failed creating Telegram client");
            std::process::exit(1);
        }
    };

    let gancook = match GanCookClient::new(config.gancook_url.clone(), config.gancook_token.clone())
    {
        Ok(c) => c,
        Err(e) => {
            error!(error = %e, "Failed creating GanCook client");
            std::process::exit(1);
        }
    };

    let llm = if config.agent_mode == AgentMode::DirectLlm {
        let api_key = config.llm_api_key.clone().unwrap_or_default();
        match LlmClient::new(
            config.llm_base_url.clone(),
            api_key,
            config.llm_model.clone(),
            config.llm_temperature,
        ) {
            Ok(c) => Some(c),
            Err(e) => {
                error!(error = %e, "Failed creating LLM client");
                std::process::exit(1);
            }
        }
    } else {
        None
    };

    tg.set_my_commands().await;

    info!(
        agent_mode = config.agent_mode.as_str(),
        bridge_bind = config.agent_bridge_bind.as_deref().unwrap_or("disabled"),
        allowed_user_id = config.telegram_allowed_user_id,
        gancook_url = %config.gancook_url,
        llm_model = %config.llm_model,
        batch_window_secs = config.batch_window_secs,
        quiet_grace_secs = config.quiet_grace_secs,
        max_wait_secs = config.max_wait_secs,
        max_batch_images = config.max_batch_images,
        confidence_threshold = config.confidence_threshold,
        poll_tick_secs = config.poll_tick_secs,
        tz = %config.tz,
        "gancook-bot Agent Base started (single-user private chat mode)"
    );

    let bridge_task = if let Some(bind_addr) = config.agent_bridge_bind.clone() {
        let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
            Ok(l) => l,
            Err(e) => {
                error!(bind = %bind_addr, error = %e, "Failed binding AGENT_BRIDGE_BIND");
                std::process::exit(1);
            }
        };
        let bridge_state = Arc::new(BridgeState {
            db: db.clone(),
            tg: tg.clone(),
            gancook_url: config.gancook_url.clone(),
            agent_mode: config.agent_mode,
            bridge_secret: config.agent_bridge_secret.clone(),
            tz: config.tz,
        });
        let router = build_bridge_router(bridge_state);
        info!(bind = %bind_addr, "Agent Bridge HTTP server listening");
        Some(tokio::spawn(async move {
            if let Err(e) = axum::serve(listener, router).await {
                error!(error = %e, "Agent Bridge HTTP server exited with error");
            }
        }))
    } else {
        None
    };

    let ctx = Arc::new(AppContext {
        config,
        db,
        tg,
        gancook,
        llm,
        flush_lock: Mutex::new(()),
        retry_backoff: Mutex::new(HashMap::new()),
    });

    let poll_ctx = Arc::clone(&ctx);
    let poll_task = tokio::spawn(async move {
        telegram_poll_loop(poll_ctx).await;
    });

    let tick_ctx = Arc::clone(&ctx);
    let tick_task = tokio::spawn(async move {
        scheduler_tick_loop(tick_ctx).await;
    });

    shutdown_signal().await;
    info!("Shutdown signal received, stopping gancook-bot...");
    poll_task.abort();
    tick_task.abort();
    if let Some(bt) = bridge_task {
        bt.abort();
    }
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).expect("install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

fn now_sec() -> i64 {
    Utc::now().timestamp()
}

async fn telegram_poll_loop(ctx: Arc<AppContext>) {
    let mut backoff_secs = 3u64;
    loop {
        let offset = match ctx.db.get_last_update_id() {
            Ok(Some(id)) => Some(id + 1),
            Ok(None) => None,
            Err(e) => {
                warn!(error = %e, "Failed reading last_update_id from SQLite");
                None
            }
        };

        match ctx.tg.get_updates(offset, POLL_TIMEOUT_SECS).await {
            Ok(updates) => {
                backoff_secs = 3;
                for upd in updates {
                    let upd_id = upd.update_id;
                    handle_update(&ctx, upd).await;
                    if let Err(e) = ctx.db.set_last_update_id(upd_id) {
                        warn!(update_id = upd_id, error = %e, "Failed persisting last_update_id");
                    }
                }
            }
            Err(e) => {
                warn!(error = %e, retry_in_secs = backoff_secs, "Telegram getUpdates error");
                tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                backoff_secs = (backoff_secs * 2).min(30);
            }
        }
    }
}

async fn scheduler_tick_loop(ctx: Arc<AppContext>) {
    let mut interval = tokio::time::interval(Duration::from_secs(ctx.config.poll_tick_secs));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        interval.tick().await;

        let collecting = match ctx.db.list_collecting_batches() {
            Ok(list) => list,
            Err(e) => {
                warn!(error = %e, "Failed listing collecting batches");
                continue;
            }
        };

        // Zero-cost idle guarantee: when no collecting batches exist -> 0 LLM calls, 0 GanCook calls.
        if collecting.is_empty() {
            continue;
        }

        let now = now_sec();
        let timing = ctx.config.timing();

        for item in collecting {
            if item.msg_count == 0 {
                let _ = ctx.db.mark_batch_cancelled(&item.batch.id, now);
                continue;
            }

            let Some(reason) = flush_reason(
                item.batch.started_at,
                item.batch.last_msg_at,
                item.image_count,
                now,
                &timing,
            ) else {
                continue;
            };

            // Respect transient failure backoff so we never spam LLM/webhook on outage.
            {
                let guard = ctx.retry_backoff.lock().await;
                if let Some(&(_, retry_after)) = guard.get(&item.batch.id) {
                    if now < retry_after {
                        continue;
                    }
                }
            }

            info!(
                batch_id = %item.batch.id,
                mode = ctx.config.agent_mode.as_str(),
                reason = reason.as_str(),
                msgs = item.msg_count,
                images = item.image_count,
                "Triggering scheduled batch flush"
            );
            flush_batch(&ctx, &item.batch.id, reason).await;
        }
    }
}

async fn handle_update(ctx: &Arc<AppContext>, update: TgUpdate) {
    if let Some(cb) = update.callback_query {
        handle_callback_query(ctx, cb).await;
        return;
    }

    if let Some(msg) = update.message {
        handle_message(ctx, msg).await;
    }
}

async fn handle_message(ctx: &Arc<AppContext>, msg: TgMessage) {
    let from_id = msg.from.as_ref().map(|u| u.id);
    if !ctx
        .config
        .is_authorized_private_message(&msg.chat.chat_type, from_id)
    {
        // Strict single-user private chat security gate: silently ignore everything else!
        return;
    }

    let chat_id = msg.chat.id;
    let user_id = from_id.unwrap_or(ctx.config.telegram_allowed_user_id);

    if let Some(text) = msg.content_text() {
        if let Some(cmd) = parse_command(&text) {
            handle_command(ctx, chat_id, user_id, cmd).await;
            return;
        }
    }

    // Deduplicate against Telegram retries after restart
    match ctx.db.has_message(chat_id, msg.message_id) {
        Ok(true) => return,
        Ok(false) => {}
        Err(e) => warn!(error = %e, "Message dedup check failed"),
    }

    let text = msg.content_text();
    let media_att = msg.media_attachment();

    if text.is_none() && media_att.is_none() {
        if msg.voice.is_some() {
            let _ = ctx
                .tg
                .send_message(chat_id, "🎙️ 当前暂不支持语音消息，请发送文字或图片。", None)
                .await;
        }
        return;
    }

    let now = now_sec();
    let received_at = if msg.date > 0 && msg.date <= now + 60 {
        msg.date
    } else {
        now
    };
    let batch = match ctx.db.get_or_create_collecting_batch(chat_id, user_id, now) {
        Ok(b) => b,
        Err(e) => {
            error!(error = %e, "Failed getting/creating collecting batch");
            return;
        }
    };

    let (orig_path, vision_path, raw_media_path, video_path, media_kind) = match media_att {
        Some(TgMediaAttachment::Photo { file_id }) => {
            let existing_imgs = ctx.db.count_batch_images(&batch.id).unwrap_or(0);
            let vision_side = choose_vision_max_side(existing_imgs);
            match download_and_cache_photo(ctx, &batch.id, &file_id, vision_side, false).await {
                Ok((orig, vis, raw)) => (Some(orig), Some(vis), raw, None, Some("image")),
                Err(e) => {
                    warn!(error = %e, file_id = %file_id, "Failed downloading/processing photo");
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 图片下载或压缩失败：{e}"), None)
                        .await;
                    return;
                }
            }
        }
        Some(TgMediaAttachment::RawImageDocument { file_id, .. }) => {
            // Preserve raw original file (keeps Android Motion Photo trailing MP4 intact!)
            let existing_imgs = ctx.db.count_batch_images(&batch.id).unwrap_or(0);
            let vision_side = choose_vision_max_side(existing_imgs);
            match download_and_cache_photo(ctx, &batch.id, &file_id, vision_side, true).await {
                Ok((orig, vis, raw)) => (Some(orig), Some(vis), raw, None, Some("motion_photo")),
                Err(e) => {
                    warn!(error = %e, file_id = %file_id, "Failed downloading raw image document");
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 原图下载或处理失败：{e}"), None)
                        .await;
                    return;
                }
            }
        }
        Some(TgMediaAttachment::Video { file_id, mime, .. }) => {
            match download_and_cache_video(ctx, &batch.id, &file_id, &mime).await {
                Ok(vpath) => (None, None, Some(vpath.clone()), Some(vpath), Some("video")),
                Err(e) => {
                    warn!(error = %e, file_id = %file_id, "Failed downloading video");
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 视频下载失败：{e}"), None)
                        .await;
                    return;
                }
            }
        }
        None => (None, None, None, None, None),
    };

    let (_saved, total_images) = match ctx.db.append_message_with_media(
        &batch.id,
        chat_id,
        user_id,
        msg.message_id,
        text.as_deref(),
        orig_path.as_deref(),
        vision_path.as_deref(),
        raw_media_path.as_deref(),
        video_path.as_deref(),
        media_kind,
        msg.media_group_id.as_deref(),
        received_at,
    ) {
        Ok(res) => res,
        Err(e) => {
            error!(error = %e, "Failed persisting inbox message to SQLite");
            return;
        }
    };

    // Quietly acknowledge receipt via 👀 emoji reaction (no chat spam!)
    ctx.tg.set_reaction(chat_id, msg.message_id, "👀").await;

    // Immediately flush if batch hit MAX_BATCH_IMAGES to protect multimodal context quality
    if ctx.config.max_batch_images > 0 && total_images >= ctx.config.max_batch_images {
        info!(
            batch_id = %batch.id,
            total_images,
            "Batch reached MAX_BATCH_IMAGES, flushing immediately"
        );
        flush_batch(ctx, &batch.id, FlushReason::MaxImages).await;
    }
}

fn parse_command(text: &str) -> Option<&str> {
    let first = text.split_whitespace().next()?;
    if !first.starts_with('/') {
        return None;
    }
    let cmd = first.split('@').next().unwrap_or(first);
    match cmd {
        "/start" | "/help" | "/status" | "/now" | "/drop" => Some(cmd),
        _ => None,
    }
}

async fn handle_command(ctx: &Arc<AppContext>, chat_id: i64, user_id: i64, cmd: &str) {
    match cmd {
        "/start" | "/help" => {
            let win_m = ctx.config.batch_window_secs / 60;
            let quiet_m = ctx.config.quiet_grace_secs / 60;
            let mode_desc = match ctx.config.agent_mode {
                AgentMode::DirectLlm => format!("直连多模态 LLM ({})", ctx.config.llm_model),
                AgentMode::Webhook => "Webhook 推送外部 Agent (Hermes / OpenClaw)".to_string(),
                AgentMode::Pull => "Pull 拉取队列 (WorkBuddy / 桌面 Agent)".to_string(),
            };
            let help = format!(
                "🍳 GanCook 随手拍批处理底座已就绪！\n\
                 当前运行模式：{mode_desc}\n\n\
                 直接发文字或照片给我即可：\n\
                 • 买菜小票 / 生鲜照 → 自动记备菜账本\n\
                 • 成品菜照 → 自动上传本餐照片墙\n\
                 • 餐厅账单 / 外食照 → 自动记录外出就餐\n\
                 • 菜谱截图 → 批量录入家庭菜单\n\
                 • 点菜 / 评分文字 → 自动点菜或评价\n\n\
                 ⏱ 智能防撕裂合批规则：\n\
                 • 收到消息先轻点 👀 落盘暂存，不刷屏\n\
                 • 距首条 ≥ {win_m} 分钟 且 距末条安静 ≥ {quiet_m} 分钟 自动触发结算（或满 {} 张图自动触发）\n\
                 • 没消息时 0 LLM 调用、0 Token 开销\n\n\
                 常用命令：\n\
                 /status — 查看当前待整理草稿箱与倒计时\n\
                 /now — 立刻整理/投递当前草稿箱\n\
                 /drop — 清空当前未结算草稿箱\n\
                 /help — 查看本帮助",
                ctx.config.max_batch_images
            );
            let _ = ctx.tg.send_message(chat_id, &help, None).await;
        }

        "/status" => {
            let active = match ctx.db.get_active_collecting_batch(chat_id, user_id) {
                Ok(b) => b,
                Err(e) => {
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 查询状态失败：{e}"), None)
                        .await;
                    return;
                }
            };
            let ready_batches = ctx.db.count_ready_batches().unwrap_or(0);
            let ready_note = if ready_batches > 0 {
                format!("\n📤 另有 {ready_batches} 个已就绪批次正在等待外部 Agent 处理。")
            } else {
                String::new()
            };

            let Some(batch) = active else {
                let _ = ctx
                    .tg
                    .send_message(
                        chat_id,
                        &format!(
                            "📭 当前收件箱为空，没有待整理的草稿消息。（模式：{}）{ready_note}",
                            ctx.config.agent_mode.as_str()
                        ),
                        None,
                    )
                    .await;
                return;
            };

            let msgs = ctx.db.get_batch_messages(&batch.id).unwrap_or_default();
            let img_count = msgs.iter().filter(|m| m.img_label.is_some()).count();
            let now = now_sec();
            let timing = ctx.config.timing();
            let rem =
                seconds_until_flush(batch.started_at, batch.last_msg_at, img_count, now, &timing);
            let elapsed_first = now.saturating_sub(batch.started_at);
            let quiet_last = now.saturating_sub(batch.last_msg_at);

            let body = format!(
                "📥 当前待整理草稿箱（模式：{}）\n\
                 • 已暂存：{} 条消息 / {} 张图片\n\
                 • 距首条消息：{}\n\
                 • 距末条消息：{}\n\
                 • 预计自动触发：{}{}\n\n\
                 发送 /now 可立刻触发，发送 /drop 可清空草稿。",
                ctx.config.agent_mode.as_str(),
                msgs.len(),
                img_count,
                format_duration_zh(elapsed_first),
                format_duration_zh(quiet_last),
                if rem == 0 {
                    "即将触发".to_string()
                } else {
                    format!("约 {} 后", format_duration_zh(rem))
                },
                ready_note
            );
            let _ = ctx.tg.send_message(chat_id, &body, None).await;
        }

        "/now" => {
            let active = match ctx.db.get_active_collecting_batch(chat_id, user_id) {
                Ok(b) => b,
                Err(e) => {
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 读取草稿箱失败：{e}"), None)
                        .await;
                    return;
                }
            };

            let Some(batch) = active else {
                let _ = ctx
                    .tg
                    .send_message(chat_id, "📭 当前没有待整理的草稿消息。", None)
                    .await;
                return;
            };

            let _ = ctx
                .tg
                .send_message(chat_id, "⚡ 正在立刻结算当前批次，请稍候…", None)
                .await;
            flush_batch(ctx, &batch.id, FlushReason::ManualNow).await;
        }

        "/drop" => {
            let _guard = ctx.flush_lock.lock().await;
            let active = match ctx.db.get_active_collecting_batch(chat_id, user_id) {
                Ok(b) => b,
                Err(e) => {
                    let _ = ctx
                        .tg
                        .send_message(chat_id, &format!("⚠️ 读取草稿箱失败：{e}"), None)
                        .await;
                    return;
                }
            };

            let Some(batch) = active else {
                let _ = ctx
                    .tg
                    .send_message(chat_id, "📭 当前草稿箱本来就是空的。", None)
                    .await;
                return;
            };

            let msgs = ctx.db.get_batch_messages(&batch.id).unwrap_or_default();
            let img_count = msgs.iter().filter(|m| m.img_label.is_some()).count();
            if let Err(e) = ctx.db.mark_batch_cancelled(&batch.id, now_sec()) {
                let _ = ctx
                    .tg
                    .send_message(chat_id, &format!("⚠️ 清空失败：{e}"), None)
                    .await;
                return;
            }
            delete_batch_cache_files(&msgs);
            ctx.retry_backoff.lock().await.remove(&batch.id);

            let _ = ctx
                .tg
                .send_message(
                    chat_id,
                    &format!(
                        "🗑️ 已清空当前草稿箱（共丢弃 {} 条消息 / {} 张图片）。",
                        msgs.len(),
                        img_count
                    ),
                    None,
                )
                .await;
        }

        _ => {}
    }
}

async fn download_and_cache_photo(
    ctx: &Arc<AppContext>,
    batch_id: &str,
    file_id: &str,
    vision_max_side: u32,
    preserve_raw: bool,
) -> Result<(String, String, Option<String>), String> {
    let raw_bytes = ctx.tg.download_file(file_id).await?;
    let raw_for_disk = if preserve_raw {
        Some(raw_bytes.clone())
    } else {
        None
    };
    let processed =
        tokio::task::spawn_blocking(move || process_dual_track_image(&raw_bytes, vision_max_side))
            .await
            .map_err(|e| format!("Image worker panicked: {e}"))??;

    let cache_dir = ctx.config.cache_dir();
    std::fs::create_dir_all(&cache_dir).map_err(|e| format!("Failed creating cache dir: {e}"))?;

    let token = Uuid::new_v4().simple().to_string();
    let orig_path = cache_dir.join(format!("{batch_id}_{token}_orig.jpg"));
    let vision_path = cache_dir.join(format!("{batch_id}_{token}_vision.jpg"));

    std::fs::write(&orig_path, &processed.orig_jpeg)
        .map_err(|e| format!("Failed writing orig cache image: {e}"))?;
    if let Err(e) = std::fs::write(&vision_path, &processed.vision_jpeg) {
        let _ = std::fs::remove_file(&orig_path);
        return Err(format!("Failed writing vision cache image: {e}"));
    }

    let raw_path_str = if let Some(bytes) = raw_for_disk {
        let rp = cache_dir.join(format!("{batch_id}_{token}_raw.jpg"));
        if std::fs::write(&rp, &bytes).is_ok() {
            Some(rp.to_string_lossy().to_string())
        } else {
            None
        }
    } else {
        None
    };

    Ok((
        orig_path.to_string_lossy().to_string(),
        vision_path.to_string_lossy().to_string(),
        raw_path_str,
    ))
}

async fn download_and_cache_video(
    ctx: &Arc<AppContext>,
    batch_id: &str,
    file_id: &str,
    mime: &str,
) -> Result<String, String> {
    let bytes = ctx.tg.download_file(file_id).await?;
    if bytes.is_empty() {
        return Err("Downloaded video is empty".to_string());
    }
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("Video exceeds 25MB limit".to_string());
    }
    let cache_dir = ctx.config.cache_dir();
    std::fs::create_dir_all(&cache_dir).map_err(|e| format!("Failed creating cache dir: {e}"))?;
    let ext = if mime.eq_ignore_ascii_case("video/quicktime") {
        "mov"
    } else {
        "mp4"
    };
    let token = Uuid::new_v4().simple().to_string();
    let path = cache_dir.join(format!("{batch_id}_{token}_video.{ext}"));
    std::fs::write(&path, &bytes).map_err(|e| format!("Failed writing video cache file: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

async fn flush_batch(ctx: &Arc<AppContext>, batch_id: &str, reason: FlushReason) {
    let _guard = ctx.flush_lock.lock().await;
    let now = now_sec();

    let won = match ctx.db.mark_batch_flushing(batch_id, now) {
        Ok(b) => b,
        Err(e) => {
            warn!(batch_id, error = %e, "mark_batch_flushing failed");
            return;
        }
    };
    if !won {
        return;
    }

    let Some(batch) = ctx.db.get_batch(batch_id).ok().flatten() else {
        return;
    };
    let messages = match ctx.db.get_batch_messages(batch_id) {
        Ok(m) if !m.is_empty() => m,
        _ => {
            let _ = ctx.db.mark_batch_cancelled(batch_id, now);
            return;
        }
    };

    match ctx.config.agent_mode {
        AgentMode::Pull => {
            if let Err(e) = ctx.db.mark_batch_ready_for_agent(batch_id, now_sec()) {
                error!(batch_id, error = %e, "Failed marking batch ready_for_agent");
                let _ = ctx.db.restore_batch_collecting(batch_id, now_sec());
                return;
            }
            ctx.retry_backoff.lock().await.remove(batch_id);
            info!(
                batch_id,
                reason = reason.as_str(),
                msgs = messages.len(),
                "Batch queued as ready_for_agent (pull mode)"
            );
            if reason == FlushReason::ManualNow {
                let _ = ctx
                    .tg
                    .send_message(
                        batch.chat_id,
                        "📥 已将本批标记为就绪，等待外部 Agent 拉取处理并回传结果。",
                        None,
                    )
                    .await;
            }
            return;
        }

        AgentMode::Webhook => {
            let kitchen_ctx = match ctx.gancook.get_agent_context().await {
                Ok(c) => Some(c),
                Err(e) => {
                    handle_flush_transient_error(
                        ctx,
                        &batch.id,
                        batch.chat_id,
                        reason,
                        &format!("拉取 GanCook 上下文失败：{e}"),
                    )
                    .await;
                    return;
                }
            };

            let Some(webhook_url) = ctx.config.agent_webhook_url.as_deref() else {
                error!("AGENT_WEBHOOK_URL missing in webhook mode");
                return;
            };
            let Some(secret) = ctx.config.agent_bridge_secret.as_deref() else {
                error!("AGENT_BRIDGE_SECRET missing in webhook mode");
                return;
            };

            let mut dispatched_view = batch.clone();
            dispatched_view.status = "dispatched".to_string();
            let payload = WebhookDispatchPayload {
                batch: build_batch_payload(&dispatched_view, &messages, ctx.config.tz),
                reason: reason.as_str().to_string(),
                kitchen_context: kitchen_ctx,
            };

            if let Err(e) = dispatch_webhook_batch(webhook_url, secret, &payload).await {
                handle_flush_transient_error(
                    ctx,
                    &batch.id,
                    batch.chat_id,
                    reason,
                    &format!("推送外部 Agent Webhook 失败：{e}"),
                )
                .await;
                return;
            }

            ctx.retry_backoff.lock().await.remove(batch_id);
            if let Err(e) = ctx.db.mark_batch_dispatched(batch_id, now_sec()) {
                error!(batch_id, error = %e, "Failed marking batch dispatched");
            }
            info!(
                batch_id,
                reason = reason.as_str(),
                msgs = messages.len(),
                "Batch dispatched to external Agent webhook"
            );
            if reason == FlushReason::ManualNow {
                let _ = ctx
                    .tg
                    .send_message(
                        batch.chat_id,
                        "📤 已推送本批给外部 Agent 处理，完成后将自动回传摘要。",
                        None,
                    )
                    .await;
            }
            return;
        }

        AgentMode::DirectLlm => {}
    }

    // ── DirectLlm Mode (default) ──
    let kitchen_ctx = match ctx.gancook.get_agent_context().await {
        Ok(c) => c,
        Err(e) => {
            handle_flush_transient_error(
                ctx,
                &batch.id,
                batch.chat_id,
                reason,
                &format!("拉取 GanCook 上下文失败：{e}"),
            )
            .await;
            return;
        }
    };

    let Some(llm) = ctx.llm.as_ref() else {
        error!("LLM client missing in direct_llm mode");
        return;
    };

    let plan = match llm.plan_batch(&kitchen_ctx, &messages, ctx.config.tz).await {
        Ok(p) => p,
        Err(e) => {
            handle_flush_transient_error(
                ctx,
                &batch.id,
                batch.chat_id,
                reason,
                &format!("多模态规划失败：{e}"),
            )
            .await;
            return;
        }
    };

    // Planning succeeded — clear any prior transient retry state
    ctx.retry_backoff.lock().await.remove(batch_id);

    let plan_json = serde_json::to_string(&plan).unwrap_or_else(|_| "{}".to_string());
    let img_count = messages.iter().filter(|m| m.img_label.is_some()).count();

    if needs_confirmation(&plan, ctx.config.confidence_threshold) {
        let card = format_confirmation_card(&plan, messages.len(), img_count);
        let kb = build_confirm_keyboard(batch_id);
        let receipt_msg_id = match ctx.tg.send_message(batch.chat_id, &card, Some(&kb)).await {
            Ok(id) => Some(id),
            Err(e) => {
                error!(batch_id, error = %e, "Failed sending confirmation card");
                let _ = ctx.db.restore_batch_collecting(batch_id, now_sec());
                return;
            }
        };
        if let Err(e) =
            ctx.db
                .mark_batch_awaiting_confirm(batch_id, &plan_json, receipt_msg_id, now_sec())
        {
            error!(batch_id, error = %e, "Failed saving awaiting_confirm status");
        }
        return;
    }

    // High-confidence auto-execution path
    let report = execute_plan(
        &ctx.gancook,
        &kitchen_ctx,
        batch.chat_id,
        batch_id,
        &messages,
        &plan,
    )
    .await;

    let receipt_text = format_execution_receipt(&plan, &report);
    let keyboard = if !report.created_resources.is_empty() {
        Some(build_undo_keyboard(batch_id, ctx.gancook.base_url()))
    } else {
        None
    };

    let receipt_msg_id = match ctx
        .tg
        .send_message(batch.chat_id, &receipt_text, keyboard.as_ref())
        .await
    {
        Ok(id) => Some(id),
        Err(e) => {
            warn!(batch_id, error = %e, "Failed sending execution receipt");
            None
        }
    };

    let created_json =
        serde_json::to_string(&report.created_resources).unwrap_or_else(|_| "[]".to_string());
    let _ = ctx.db.mark_batch_committed(
        batch_id,
        &plan_json,
        receipt_msg_id,
        &created_json,
        now_sec(),
    );

    // Update all batch message reactions 👀 -> ✅
    for msg in &messages {
        ctx.tg
            .set_reaction(batch.chat_id, msg.tg_message_id, "✅")
            .await;
    }

    delete_batch_cache_files(&messages);
    info!(
        batch_id,
        reason = reason.as_str(),
        created = report.created_resources.len(),
        errors = report.errors.len(),
        "Batch committed cleanly"
    );
}

async fn handle_flush_transient_error(
    ctx: &Arc<AppContext>,
    batch_id: &str,
    chat_id: i64,
    reason: FlushReason,
    err_msg: &str,
) {
    warn!(batch_id, reason = reason.as_str(), error = %err_msg, "Batch flush failed");

    if reason == FlushReason::ManualNow {
        let _ = ctx.db.restore_batch_collecting(batch_id, now_sec());
        let _ = ctx
            .tg
            .send_message(
                chat_id,
                &format!("⚠️ 整理失败（草稿已安全保留，稍后可重试 /now）：\n{err_msg}"),
                None,
            )
            .await;
        return;
    }

    let attempts = {
        let mut guard = ctx.retry_backoff.lock().await;
        let entry = guard.entry(batch_id.to_string()).or_insert((0, 0));
        entry.0 += 1;
        let delay = 120 * (entry.0 as i64);
        entry.1 = now_sec() + delay;
        entry.0
    };

    if attempts >= MAX_AUTO_FLUSH_RETRIES {
        let _ = ctx.db.mark_batch_failed(batch_id, now_sec());
        ctx.retry_backoff.lock().await.remove(batch_id);
        let _ = ctx
            .tg
            .send_message(
                chat_id,
                &format!(
                    "❌ 本批消息连续重试 {attempts} 次均失败，已暂停自动重试：\n{err_msg}\n请检查服务/API 配置后重新发送。"
                ),
                None,
            )
            .await;
    } else {
        let _ = ctx.db.restore_batch_collecting(batch_id, now_sec());
    }
}

async fn handle_callback_query(ctx: &Arc<AppContext>, cb: TgCallbackQuery) {
    let chat_type = cb.message.as_ref().map(|m| m.chat.chat_type.as_str());
    if !ctx.config.is_authorized_callback(chat_type, cb.from.id) {
        // Silently ignore unauthorized / non-private callbacks
        return;
    }

    let Some(data) = cb.data.as_deref() else {
        ctx.tg.answer_callback_query(&cb.id, None).await;
        return;
    };

    let Some((action, batch_id)) = data.split_once(':') else {
        ctx.tg.answer_callback_query(&cb.id, Some("无效操作")).await;
        return;
    };

    let msg_chat_id = cb.message.as_ref().map(|m| m.chat.id);
    let msg_id = cb.message.as_ref().map(|m| m.message_id);

    match action {
        "confirm" => {
            let _guard = ctx.flush_lock.lock().await;
            let Some(batch) = ctx.db.get_batch(batch_id).ok().flatten() else {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("批次不存在"))
                    .await;
                return;
            };
            if batch.status != "awaiting_confirm" {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("该批次已处理过"))
                    .await;
                return;
            }
            let Some(plan_json) = batch.plan_json.as_deref() else {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("缺少规划数据"))
                    .await;
                return;
            };
            let plan: ActionPlan = match serde_json::from_str(plan_json) {
                Ok(p) => p,
                Err(e) => {
                    ctx.tg
                        .answer_callback_query(&cb.id, Some("解析规划失败"))
                        .await;
                    warn!(batch_id, error = %e, "Failed decoding stored plan_json");
                    return;
                }
            };

            ctx.tg
                .answer_callback_query(&cb.id, Some("正在录入 GanCook…"))
                .await;

            let messages = ctx.db.get_batch_messages(batch_id).unwrap_or_default();
            let kitchen_ctx = match ctx.gancook.get_agent_context().await {
                Ok(c) => c,
                Err(e) => {
                    if let (Some(cid), Some(mid)) = (msg_chat_id, msg_id) {
                        let _ = ctx
                            .tg
                            .edit_message_text(
                                cid,
                                mid,
                                &format!("⚠️ 无法连接 GanCook，请稍后再试点击确认：\n{e}"),
                                Some(&build_confirm_keyboard(batch_id)),
                            )
                            .await;
                    }
                    return;
                }
            };

            let report = execute_plan(
                &ctx.gancook,
                &kitchen_ctx,
                batch.chat_id,
                batch_id,
                &messages,
                &plan,
            )
            .await;

            let receipt_text = format_execution_receipt(&plan, &report);
            let keyboard = if !report.created_resources.is_empty() {
                Some(build_undo_keyboard(batch_id, ctx.gancook.base_url()))
            } else {
                None
            };

            let created_json = serde_json::to_string(&report.created_resources)
                .unwrap_or_else(|_| "[]".to_string());
            let _ = ctx.db.mark_batch_committed(
                batch_id,
                plan_json,
                msg_id.or(batch.receipt_msg_id),
                &created_json,
                now_sec(),
            );

            if let (Some(cid), Some(mid)) = (msg_chat_id, msg_id) {
                let _ = ctx
                    .tg
                    .edit_message_text(cid, mid, &receipt_text, keyboard.as_ref())
                    .await;
            }

            for msg in &messages {
                ctx.tg
                    .set_reaction(batch.chat_id, msg.tg_message_id, "✅")
                    .await;
            }
            delete_batch_cache_files(&messages);
        }

        "cancel" => {
            let _guard = ctx.flush_lock.lock().await;
            let Some(batch) = ctx.db.get_batch(batch_id).ok().flatten() else {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("批次不存在"))
                    .await;
                return;
            };
            if batch.status != "awaiting_confirm" {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("该批次已处理过"))
                    .await;
                return;
            }

            let messages = ctx.db.get_batch_messages(batch_id).unwrap_or_default();
            let _ = ctx.db.mark_batch_cancelled(batch_id, now_sec());
            delete_batch_cache_files(&messages);

            ctx.tg
                .answer_callback_query(&cb.id, Some("已忽略本批草稿"))
                .await;
            if let (Some(cid), Some(mid)) = (msg_chat_id, msg_id) {
                let _ = ctx
                    .tg
                    .edit_message_text(cid, mid, "❌ 已忽略本批草稿，未写入 GanCook。", None)
                    .await;
            }
        }

        "undo" => {
            let _guard = ctx.flush_lock.lock().await;
            let Some(batch) = ctx.db.get_batch(batch_id).ok().flatten() else {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("批次不存在"))
                    .await;
                return;
            };
            if !matches!(batch.status.as_str(), "committed" | "done") {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("该批次已撤销或不可撤销"))
                    .await;
                return;
            }

            let resources: Vec<CreatedResource> = batch
                .created_resources_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();

            if resources.is_empty() {
                ctx.tg
                    .answer_callback_query(&cb.id, Some("没有可撤销的记录"))
                    .await;
                return;
            }

            ctx.tg
                .answer_callback_query(&cb.id, Some("正在撤销本批录入…"))
                .await;

            let undo_res = undo_resources(&ctx.gancook, &resources).await;

            if undo_res.failed.is_empty() {
                let _ = ctx.db.mark_batch_undone(batch_id, now_sec());
                let summary = format!(
                    "↩️ 已撤销本批录入\n\n已移除 {} 项：\n{}",
                    undo_res.undone.len(),
                    undo_res
                        .undone
                        .iter()
                        .map(|s| format!("• {s}"))
                        .collect::<Vec<_>>()
                        .join("\n")
                );
                if let (Some(cid), Some(mid)) = (msg_chat_id, msg_id) {
                    let _ = ctx.tg.edit_message_text(cid, mid, &summary, None).await;
                }
            } else {
                let remaining_json =
                    serde_json::to_string(&undo_res.remaining).unwrap_or_else(|_| "[]".to_string());
                if batch.status == "done" {
                    let _ = ctx.db.mark_batch_done(
                        batch_id,
                        msg_id.or(batch.receipt_msg_id),
                        &remaining_json,
                        now_sec(),
                    );
                } else {
                    let plan_json = batch.plan_json.as_deref().unwrap_or("{}");
                    let _ = ctx.db.mark_batch_committed(
                        batch_id,
                        plan_json,
                        msg_id.or(batch.receipt_msg_id),
                        &remaining_json,
                        now_sec(),
                    );
                }

                let mut text = String::from("⚠️ 部分撤销未完成（请确认 Token 具备 delete:own_recent 权限且记录在 24 小时内）：\n");
                if !undo_res.undone.is_empty() {
                    text.push_str("\n已撤销：\n");
                    for u in &undo_res.undone {
                        text.push_str(&format!("• {u}\n"));
                    }
                }
                text.push_str("\n撤销失败：\n");
                for (label, err) in &undo_res.failed {
                    text.push_str(&format!("• {label}：{err}\n"));
                }

                if let (Some(cid), Some(mid)) = (msg_chat_id, msg_id) {
                    let kb = build_undo_keyboard(batch_id, ctx.gancook.base_url());
                    let _ = ctx.tg.edit_message_text(cid, mid, &text, Some(&kb)).await;
                }
            }
        }

        _ => {
            ctx.tg.answer_callback_query(&cb.id, Some("未知操作")).await;
        }
    }
}

fn format_duration_zh(secs: i64) -> String {
    let s = secs.max(0);
    let h = s / 3600;
    let m = (s % 3600) / 60;
    let rem_s = s % 60;
    if h > 0 {
        format!("{h} 小时 {m} 分")
    } else if m > 0 {
        if rem_s > 0 {
            format!("{m} 分 {rem_s} 秒")
        } else {
            format!("{m} 分钟")
        }
    } else {
        format!("{rem_s} 秒")
    }
}
