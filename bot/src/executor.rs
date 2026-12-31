use crate::bridge::{detect_live_photo_pairs, label_to_slug};
use crate::db::InboxMessage;
use crate::gancook::{
    BatchDishRequest, CreateDrinkOrderRequest, CreateJournalRequest, CreateMealRequest,
    CreatePrepDishRequest, CreatePrepRequest, GanCookClient, KitchenContext, PrepItemPayload,
    SaveOutingRequest, SubmitReviewRequest,
};
use crate::llm::{slot_label_zh, ActionPlan, PlannedAction};
use crate::telegram::{InlineKeyboardButton, InlineKeyboardMarkup};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tracing::warn;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreatedResource {
    /// One of: "prep", "photo", "meal", "dish", "order"
    pub resource_type: String,
    pub resource_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra_id: Option<String>,
    pub label: String,
}

#[derive(Debug, Clone, Default)]
pub struct ExecutionReport {
    pub lines: Vec<String>,
    pub replies: Vec<String>,
    pub errors: Vec<String>,
    pub created_resources: Vec<CreatedResource>,
}

#[derive(Debug, Clone, Default)]
pub struct UndoReport {
    pub undone: Vec<String>,
    pub failed: Vec<(String, String)>,
    pub remaining: Vec<CreatedResource>,
}

/// Deterministic Idempotency-Key builder (`tg-<chat_id>-<batch_id>-<idx>[-<sub>]`).
pub fn make_idempotency_key(
    chat_id: i64,
    batch_id: &str,
    action_idx: usize,
    sub_idx: Option<usize>,
) -> String {
    match sub_idx {
        Some(sub) => format!("tg-{chat_id}-{batch_id}-{action_idx}-{sub}"),
        None => format!("tg-{chat_id}-{batch_id}-{action_idx}"),
    }
}

/// Returns `true` if the batch should pause for explicit user confirmation before writing to GanCook.
pub fn needs_confirmation(plan: &ActionPlan, threshold: f32) -> bool {
    if !plan.uncertain.is_empty() {
        return true;
    }
    plan.actions
        .iter()
        .any(|a| !a.is_reply_only() && a.confidence() < threshold)
}

pub fn build_confirm_keyboard(batch_id: &str) -> InlineKeyboardMarkup {
    InlineKeyboardMarkup {
        inline_keyboard: vec![vec![
            InlineKeyboardButton::callback("✅ 确认录入", format!("confirm:{batch_id}")),
            InlineKeyboardButton::callback("❌ 忽略", format!("cancel:{batch_id}")),
        ]],
    }
}

pub fn build_undo_keyboard(batch_id: &str, gancook_url: &str) -> InlineKeyboardMarkup {
    let mut row = Vec::new();
    if gancook_url.starts_with("https://") {
        row.push(InlineKeyboardButton::url("🌐 打开 GanCook", gancook_url));
    }
    row.push(InlineKeyboardButton::callback(
        "↩️ 撤销本批",
        format!("undo:{batch_id}"),
    ));
    InlineKeyboardMarkup {
        inline_keyboard: vec![row],
    }
}

pub fn format_confirmation_card(plan: &ActionPlan, msg_count: usize, image_count: usize) -> String {
    let mut lines = Vec::new();
    lines.push(format!(
        "🤔 请确认本批整理结果（共 {msg_count} 条消息 / {image_count} 张图）"
    ));
    if !plan.summary.trim().is_empty() {
        lines.push(format!("摘要：{}", plan.summary.trim()));
    }

    if !plan.actions.is_empty() {
        lines.push(String::new());
        lines.push("拟执行操作：".to_string());
        for (idx, act) in plan.actions.iter().enumerate() {
            let pct = (act.confidence().clamp(0.0, 1.0) * 100.0).round() as i32;
            lines.push(format!(
                "{}. {}（置信度 {}%）",
                idx + 1,
                act.describe_zh(),
                pct
            ));
        }
    }

    if !plan.uncertain.is_empty() {
        lines.push(String::new());
        lines.push("需要确认的点：".to_string());
        for item in &plan.uncertain {
            match &item.hint {
                Some(h) if !h.trim().is_empty() => {
                    lines.push(format!("• {}（{}）", item.question, h.trim()));
                }
                _ => lines.push(format!("• {}", item.question)),
            }
        }
    }

    lines.push(String::new());
    lines.push("确认无误请点下方按钮，或点击「忽略」放弃本批草稿。".to_string());
    lines.join("\n")
}

pub fn format_execution_receipt(plan: &ActionPlan, report: &ExecutionReport) -> String {
    let mut lines = Vec::new();

    if report.lines.is_empty() && report.errors.is_empty() && !report.replies.is_empty() {
        return report.replies.join("\n\n");
    }

    let header = if report.errors.is_empty() {
        "✅ 本批已整理入库"
    } else if !report.lines.is_empty() {
        "⚠️ 本批已部分录入"
    } else {
        "❌ 本批录入失败"
    };
    lines.push(header.to_string());

    if !plan.summary.trim().is_empty() {
        lines.push(format!("摘要：{}", plan.summary.trim()));
    }

    if !report.lines.is_empty() {
        lines.push(String::new());
        for line in &report.lines {
            lines.push(format!("• {line}"));
        }
    }

    if !report.replies.is_empty() {
        lines.push(String::new());
        for r in &report.replies {
            lines.push(format!("💬 {r}"));
        }
    }

    if !report.errors.is_empty() {
        lines.push(String::new());
        lines.push("未完成项：".to_string());
        for err in &report.errors {
            lines.push(format!("• {err}"));
        }
    }

    lines.join("\n")
}

pub async fn execute_plan(
    gancook: &GanCookClient,
    ctx: &KitchenContext,
    chat_id: i64,
    batch_id: &str,
    messages: &[InboxMessage],
    plan: &ActionPlan,
) -> ExecutionReport {
    let mut report = ExecutionReport::default();
    let img_map = build_image_lookup(messages);
    let live_pairs = detect_live_photo_pairs(messages);
    let mut slot_meal_cache: HashMap<(String, String), String> = HashMap::new();

    if plan.actions.is_empty() {
        if !plan.summary.trim().is_empty() {
            report.replies.push(plan.summary.trim().to_string());
        } else {
            report
                .replies
                .push("已整理本批消息，暂无需要写入 GanCook 的记录。".to_string());
        }
        return report;
    }

    for (idx, action) in plan.actions.iter().enumerate() {
        match action {
            PlannedAction::CreatePrep {
                date,
                slot,
                note,
                image_ref,
                items,
                ..
            } => {
                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let slot_str = valid_or_default_slot(slot.as_deref(), &ctx.guessed_slot);
                let payload_items: Vec<PrepItemPayload> = items
                    .iter()
                    .filter(|i| !i.name.trim().is_empty())
                    .map(|i| PrepItemPayload {
                        name: i.name.trim().to_string(),
                        source: normalize_prep_source(i.source.as_deref()),
                        qty: i
                            .qty
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(ToString::to_string),
                        price_cents: i.resolved_price_cents(),
                    })
                    .collect();

                if payload_items.is_empty() {
                    report
                        .errors
                        .push("备菜记录缺少有效食材项，已跳过".to_string());
                    continue;
                }

                let image_bytes = image_ref
                    .as_deref()
                    .and_then(|r| read_orig_image_bytes(&img_map, r));

                let req = CreatePrepRequest {
                    date: date_str.clone(),
                    slot: slot_str.clone(),
                    note: note.clone(),
                    items: payload_items,
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);

                match gancook.create_prep(&req, image_bytes, &idem).await {
                    Ok(prep_id) => {
                        let total_cents: i64 = req.items.iter().filter_map(|i| i.price_cents).sum();
                        let cost_str = if total_cents > 0 {
                            format!("，¥{:.2}", total_cents as f64 / 100.0)
                        } else {
                            String::new()
                        };
                        let label = format!(
                            "备菜记录 [{} {}]（{} 项{}）",
                            date_str,
                            slot_label_zh(&slot_str),
                            req.items.len(),
                            cost_str
                        );
                        report.created_resources.push(CreatedResource {
                            resource_type: "prep".to_string(),
                            resource_id: prep_id,
                            extra_id: None,
                            label: label.clone(),
                        });
                        report.lines.push(format!("🥬 {label}"));
                    }
                    Err(e) => {
                        report.errors.push(format!("备菜录入失败：{e}"));
                    }
                }
            }

            PlannedAction::UploadMealPhotos {
                meal_id,
                date,
                slot,
                title,
                source,
                image_refs,
                ..
            } => {
                if image_refs.is_empty() {
                    report
                        .errors
                        .push("照片上传动作未指定图片编号，已跳过".to_string());
                    continue;
                }

                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let slot_str = valid_or_default_slot(slot.as_deref(), &ctx.guessed_slot);
                let meal_res = resolve_or_create_meal(
                    gancook,
                    ctx,
                    &mut slot_meal_cache,
                    &mut report,
                    meal_id.as_deref(),
                    &date_str,
                    &slot_str,
                    title.as_deref(),
                    chat_id,
                    batch_id,
                    idx,
                )
                .await;

                let target_meal_id = match meal_res {
                    Ok(id) => id,
                    Err(e) => {
                        report.errors.push(format!("无法定位/创建目标饭局：{e}"));
                        continue;
                    }
                };

                let photo_source = if source.as_deref() == Some("review") {
                    "review"
                } else {
                    "meal"
                };

                let mut uploaded = 0usize;
                let mut live_count = 0usize;
                for (sub_idx, img_ref) in image_refs.iter().enumerate() {
                    let key = normalize_img_ref(img_ref);
                    let Some(msg) = img_map.get(&key) else {
                        report
                            .errors
                            .push(format!("找不到缓存原图 {img_ref}，已跳过"));
                        continue;
                    };

                    // Prefer un-reencoded raw_media_path (preserves Android Motion Photo MP4 tail!)
                    let paired_video = resolve_paired_video(messages, &live_pairs, &key);
                    let use_media_base = msg.raw_media_path.is_some() || paired_video.is_some();

                    if use_media_base {
                        let img_path = msg
                            .raw_media_path
                            .as_deref()
                            .or(msg.orig_image_path.as_deref())
                            .or(msg.vision_image_path.as_deref());
                        let Some(img_bytes) = img_path.and_then(|p| std::fs::read(p).ok()) else {
                            report
                                .errors
                                .push(format!("找不到缓存原图 {img_ref}，已跳过"));
                            continue;
                        };
                        let idem_media = format!(
                            "{}-media",
                            make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx))
                        );
                        match gancook
                            .upload_media(
                                img_bytes,
                                "photo.jpg",
                                "image/jpeg",
                                paired_video,
                                &idem_media,
                            )
                            .await
                        {
                            Ok(asset) => {
                                if asset.kind == "live_photo" {
                                    live_count += 1;
                                }
                                report.created_resources.push(CreatedResource {
                                    resource_type: "media".to_string(),
                                    resource_id: asset.id.clone(),
                                    extra_id: None,
                                    label: format!("本餐媒体 {img_ref}"),
                                });
                                let idem_photo =
                                    make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx));
                                match gancook
                                    .attach_meal_photo_media(
                                        &target_meal_id,
                                        photo_source,
                                        &asset.id,
                                        &idem_photo,
                                    )
                                    .await
                                {
                                    Ok(photo_id) => {
                                        uploaded += 1;
                                        report.created_resources.push(CreatedResource {
                                            resource_type: "photo".to_string(),
                                            resource_id: photo_id,
                                            extra_id: Some(target_meal_id.clone()),
                                            label: format!(
                                                "本餐照片 {img_ref} [{} {}]",
                                                date_str,
                                                slot_label_zh(&slot_str)
                                            ),
                                        });
                                    }
                                    Err(e) => {
                                        report
                                            .errors
                                            .push(format!("挂载照片 {img_ref} 到饭局失败：{e}"));
                                    }
                                }
                            }
                            Err(e) => {
                                report
                                    .errors
                                    .push(format!("上传实况/原图 {img_ref} 失败：{e}"));
                            }
                        }
                    } else {
                        let Some(bytes) = read_orig_image_bytes(&img_map, img_ref) else {
                            report
                                .errors
                                .push(format!("找不到缓存原图 {img_ref}，已跳过"));
                            continue;
                        };
                        let idem = make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx));
                        match gancook
                            .upload_meal_photo(&target_meal_id, photo_source, bytes, &idem)
                            .await
                        {
                            Ok(photo_id) => {
                                uploaded += 1;
                                report.created_resources.push(CreatedResource {
                                    resource_type: "photo".to_string(),
                                    resource_id: photo_id,
                                    extra_id: Some(target_meal_id.clone()),
                                    label: format!(
                                        "本餐照片 {img_ref} [{} {}]",
                                        date_str,
                                        slot_label_zh(&slot_str)
                                    ),
                                });
                            }
                            Err(e) => {
                                report.errors.push(format!("上传照片 {img_ref} 失败：{e}"));
                            }
                        }
                    }
                }

                if uploaded > 0 {
                    let live_note = if live_count > 0 {
                        format!("（含 {live_count} 张实况）")
                    } else {
                        String::new()
                    };
                    report.lines.push(format!(
                        "📸 已上传 {uploaded} 张高清照片{live_note}到 [{} {}]",
                        date_str,
                        slot_label_zh(&slot_str)
                    ));
                }
            }

            PlannedAction::RecordOuting {
                meal_id,
                date,
                slot,
                venue_name,
                category,
                total_yuan,
                total_cents,
                headcount,
                paid_yuan,
                paid_cents,
                image_refs,
                ..
            } => {
                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let slot_str = valid_or_default_slot(slot.as_deref(), &ctx.guessed_slot);
                let meal_res = resolve_or_create_meal(
                    gancook,
                    ctx,
                    &mut slot_meal_cache,
                    &mut report,
                    meal_id.as_deref(),
                    &date_str,
                    &slot_str,
                    venue_name.as_deref(),
                    chat_id,
                    batch_id,
                    idx,
                )
                .await;

                let target_meal_id = match meal_res {
                    Ok(id) => id,
                    Err(e) => {
                        report.errors.push(format!("无法定位/创建外食饭局：{e}"));
                        continue;
                    }
                };

                let total_str = resolve_yuan_string(*total_yuan, *total_cents);
                let paid_str = resolve_yuan_string(*paid_yuan, *paid_cents);

                let req = SaveOutingRequest {
                    venue_name: venue_name.clone(),
                    category: category.clone(),
                    total: total_str.clone(),
                    headcount: *headcount,
                    paid: paid_str,
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);

                match gancook.save_outing(&target_meal_id, &req, &idem).await {
                    Ok(()) => {
                        let cost = total_str
                            .as_deref()
                            .map(|t| format!(" ¥{t}"))
                            .unwrap_or_default();
                        report.lines.push(format!(
                            "🍽️ 已记录外出就餐 [{} {}]：{}{}",
                            date_str,
                            slot_label_zh(&slot_str),
                            venue_name.as_deref().unwrap_or("外食"),
                            cost
                        ));
                    }
                    Err(e) => {
                        report.errors.push(format!("外食记录失败：{e}"));
                    }
                }

                // Upload any accompanying photos attached to the outing action (supports Live Photos too)
                for (sub_idx, img_ref) in image_refs.iter().enumerate() {
                    let key = normalize_img_ref(img_ref);
                    let Some(msg) = img_map.get(&key) else {
                        continue;
                    };
                    let paired_video = resolve_paired_video(messages, &live_pairs, &key);
                    let use_media_base = msg.raw_media_path.is_some() || paired_video.is_some();
                    let idem_photo =
                        make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx + 1));

                    if use_media_base {
                        let img_path = msg
                            .raw_media_path
                            .as_deref()
                            .or(msg.orig_image_path.as_deref())
                            .or(msg.vision_image_path.as_deref());
                        let Some(img_bytes) = img_path.and_then(|p| std::fs::read(p).ok()) else {
                            continue;
                        };
                        let idem_media = format!("{idem_photo}-media");
                        match gancook
                            .upload_media(
                                img_bytes,
                                "photo.jpg",
                                "image/jpeg",
                                paired_video,
                                &idem_media,
                            )
                            .await
                        {
                            Ok(asset) => {
                                report.created_resources.push(CreatedResource {
                                    resource_type: "media".to_string(),
                                    resource_id: asset.id.clone(),
                                    extra_id: None,
                                    label: format!("外食媒体 {img_ref}"),
                                });
                                match gancook
                                    .attach_meal_photo_media(
                                        &target_meal_id,
                                        "meal",
                                        &asset.id,
                                        &idem_photo,
                                    )
                                    .await
                                {
                                    Ok(photo_id) => {
                                        report.created_resources.push(CreatedResource {
                                            resource_type: "photo".to_string(),
                                            resource_id: photo_id,
                                            extra_id: Some(target_meal_id.clone()),
                                            label: format!("外食照片 {img_ref}"),
                                        });
                                    }
                                    Err(e) => {
                                        report
                                            .errors
                                            .push(format!("挂载外食照片 {img_ref} 失败：{e}"));
                                    }
                                }
                            }
                            Err(e) => {
                                report
                                    .errors
                                    .push(format!("上传外食实况/原图 {img_ref} 失败：{e}"));
                            }
                        }
                    } else {
                        let Some(bytes) = read_orig_image_bytes(&img_map, img_ref) else {
                            continue;
                        };
                        match gancook
                            .upload_meal_photo(&target_meal_id, "meal", bytes, &idem_photo)
                            .await
                        {
                            Ok(photo_id) => {
                                report.created_resources.push(CreatedResource {
                                    resource_type: "photo".to_string(),
                                    resource_id: photo_id,
                                    extra_id: Some(target_meal_id.clone()),
                                    label: format!("外食照片 {img_ref}"),
                                });
                            }
                            Err(e) => {
                                report
                                    .errors
                                    .push(format!("上传外食照片 {img_ref} 失败：{e}"));
                            }
                        }
                    }
                }
            }

            PlannedAction::CreateDishes { dishes, .. } => {
                let batch_req: Vec<BatchDishRequest> = dishes
                    .iter()
                    .filter(|d| !d.name.trim().is_empty())
                    .map(|d| BatchDishRequest {
                        name: d.name.trim().to_string(),
                        description: d.description.clone(),
                        tags: d.tags.clone(),
                        category: d.category.clone(),
                        subcategory: d.subcategory.clone(),
                        pinned: d.pinned,
                    })
                    .collect();

                if batch_req.is_empty() {
                    report
                        .errors
                        .push("菜谱录入缺少有效菜名，已跳过".to_string());
                    continue;
                }

                let idem = make_idempotency_key(chat_id, batch_id, idx, None);
                match gancook.batch_create_dishes(&batch_req, &idem).await {
                    Ok(resp) => {
                        for (i, dish_id) in resp.ids.into_iter().enumerate() {
                            let dname = batch_req.get(i).map(|d| d.name.as_str()).unwrap_or("新菜");
                            report.created_resources.push(CreatedResource {
                                resource_type: "dish".to_string(),
                                resource_id: dish_id,
                                extra_id: None,
                                label: format!("菜谱：{dname}"),
                            });
                        }
                        let skip_note = if resp.skipped > 0 {
                            format!("（跳过 {} 道已存在）", resp.skipped)
                        } else {
                            String::new()
                        };
                        report
                            .lines
                            .push(format!("📖 新录入 {} 道菜谱{}", resp.created, skip_note));
                    }
                    Err(e) => {
                        report.errors.push(format!("菜谱录入失败：{e}"));
                    }
                }
            }

            PlannedAction::ToggleOrders {
                meal_id,
                date,
                slot,
                dish_ids,
                dish_names,
                ..
            } => {
                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let slot_str = valid_or_default_slot(slot.as_deref(), &ctx.guessed_slot);
                let Some(target_meal_id) = find_existing_meal(
                    ctx,
                    &slot_meal_cache,
                    meal_id.as_deref(),
                    &date_str,
                    &slot_str,
                ) else {
                    report.errors.push(format!(
                        "未找到 [{} {}] 的可点菜饭局",
                        date_str,
                        slot_label_zh(&slot_str)
                    ));
                    continue;
                };

                let resolved = resolve_dish_targets(ctx, dish_ids, dish_names);
                if resolved.is_empty() {
                    report
                        .errors
                        .push("未在家庭菜单中匹配到要点选的菜品".to_string());
                    continue;
                }

                let mut toggled_names = Vec::new();
                for (sub_idx, (did, dname)) in resolved.into_iter().enumerate() {
                    let idem = make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx));
                    match gancook
                        .toggle_order(&target_meal_id, &did, Some(&idem))
                        .await
                    {
                        Ok(res) => {
                            let verb = if res.ordered { "已点" } else { "已取消" };
                            toggled_names.push(format!("{verb}{dname}"));
                            report.created_resources.push(CreatedResource {
                                resource_type: "order".to_string(),
                                resource_id: did,
                                extra_id: Some(target_meal_id.clone()),
                                label: format!("点菜：{dname}"),
                            });
                        }
                        Err(e) => {
                            report.errors.push(format!("点菜「{dname}」失败：{e}"));
                        }
                    }
                }

                if !toggled_names.is_empty() {
                    report.lines.push(format!(
                        "📝 [{} {}] {}",
                        date_str,
                        slot_label_zh(&slot_str),
                        toggled_names.join("、")
                    ));
                }
            }

            PlannedAction::SubmitReview {
                meal_id,
                date,
                slot,
                score_x10,
                score,
                mode,
                dims,
                comment,
                ..
            } => {
                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let slot_str = valid_or_default_slot(slot.as_deref(), &ctx.guessed_slot);
                let Some(target_meal_id) = find_existing_meal(
                    ctx,
                    &slot_meal_cache,
                    meal_id.as_deref(),
                    &date_str,
                    &slot_str,
                ) else {
                    report.errors.push(format!(
                        "未找到 [{} {}] 对应的饭局，无法提交评价",
                        date_str,
                        slot_label_zh(&slot_str)
                    ));
                    continue;
                };

                let resolved_score_x10 = score_x10.or_else(|| {
                    score.and_then(|s| {
                        if !s.is_finite() || s <= 0.0 {
                            return None;
                        }
                        let scaled = if s <= 5.0 { s * 10.0 } else { s };
                        Some((scaled.round() as i64).clamp(10, 50))
                    })
                });
                let review_mode = mode
                    .as_deref()
                    .filter(|m| *m == "sci" || *m == "simple")
                    .unwrap_or_else(|| {
                        if dims.as_ref().is_some_and(|d| !d.is_empty()) {
                            "sci"
                        } else {
                            "simple"
                        }
                    })
                    .to_string();

                let req = SubmitReviewRequest {
                    mode: review_mode,
                    score_x10: resolved_score_x10,
                    dims: dims.clone(),
                    comment: comment.clone(),
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);

                match gancook.submit_review(&target_meal_id, &req, &idem).await {
                    Ok(()) => {
                        let s_str = resolved_score_x10
                            .map(|x| format!("{:.1} 分", x as f64 / 10.0))
                            .unwrap_or_default();
                        report.lines.push(format!(
                            "⭐ 已评价 [{} {}] {}",
                            date_str,
                            slot_label_zh(&slot_str),
                            s_str
                        ));
                    }
                    Err(e) => {
                        report.errors.push(format!("提交饭局评价失败：{e}"));
                    }
                }
            }

            PlannedAction::CreatePrepDish {
                name,
                prep_kind,
                description,
                recipe_md,
                source_url,
                tags,
                category,
                subcategory,
                svg_image,
                ..
            } => {
                let clean_name = name.trim();
                if clean_name.is_empty() {
                    report.errors.push("预备菜品缺少菜名，已跳过".to_string());
                    continue;
                }
                let req = CreatePrepDishRequest {
                    name: clean_name.to_string(),
                    menu_stage: "prep".to_string(),
                    prep_kind: Some(
                        if prep_kind.as_deref() == Some("learning") {
                            "learning".to_string()
                        } else {
                            "wishlist".to_string()
                        },
                    ),
                    description: description.clone(),
                    recipe_md: recipe_md.clone(),
                    source_url: source_url.clone(),
                    tags: tags.clone(),
                    category: category.clone(),
                    subcategory: subcategory.clone(),
                    svg_image: svg_image.clone(),
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);
                match gancook.create_prep_dish(&req, &idem).await {
                    Ok(dish_id) => {
                        let label = format!("预备菜：{clean_name}");
                        report.created_resources.push(CreatedResource {
                            resource_type: "dish".to_string(),
                            resource_id: dish_id,
                            extra_id: None,
                            label: label.clone(),
                        });
                        report.lines.push(format!("📝 已收入预备菜单：{clean_name}"));
                    }
                    Err(e) => {
                        report
                            .errors
                            .push(format!("录入预备菜「{clean_name}」失败：{e}"));
                    }
                }
            }

            PlannedAction::CreateDrinkOrder {
                drink_id,
                drink_name,
                date,
                temp,
                sugar,
                note,
                ..
            } => {
                let resolved_id = drink_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .or_else(|| {
                        let target = drink_name.as_deref()?.trim().to_lowercase();
                        ctx.drinks
                            .iter()
                            .find(|d| d.name.trim().to_lowercase() == target)
                            .or_else(|| {
                                ctx.drinks
                                    .iter()
                                    .find(|d| d.name.trim().to_lowercase().contains(&target))
                            })
                            .map(|d| d.id.clone())
                    });
                let Some(did) = resolved_id else {
                    report.errors.push(format!(
                        "未在饮品库中匹配到「{}」",
                        drink_name.as_deref().unwrap_or("饮品")
                    ));
                    continue;
                };
                let date_str = valid_or_default_date(date.as_deref(), &ctx.today);
                let req = CreateDrinkOrderRequest {
                    drink_id: did,
                    meal_id: None,
                    date: Some(date_str),
                    temp: temp.clone(),
                    sugar: sugar.clone(),
                    note: note.clone(),
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);
                match gancook.create_drink_order(&req, &idem).await {
                    Ok(oid) => {
                        let dlabel = drink_name.as_deref().unwrap_or("饮品");
                        report.created_resources.push(CreatedResource {
                            resource_type: "drink_order".to_string(),
                            resource_id: oid,
                            extra_id: None,
                            label: format!("饮品点单：{dlabel}"),
                        });
                        report.lines.push(format!("🧋 已记录饮品：{dlabel}"));
                    }
                    Err(e) => report.errors.push(format!("饮品点单失败：{e}")),
                }
            }

            PlannedAction::CreateJournal {
                section,
                title,
                subtitle,
                body_md,
                visited_at,
                venue_name,
                city,
                district,
                cuisine_category,
                tags,
                score_x10,
                score,
                cost_yuan,
                headcount,
                image_refs,
                dish_ids,
                ..
            } => {
                let mut uploaded_media_ids = Vec::new();
                let mut live_count = 0usize;

                for (sub_idx, img_ref) in image_refs.iter().enumerate() {
                    let key = normalize_img_ref(img_ref);
                    let Some(msg) = img_map.get(&key) else {
                        continue;
                    };
                    // Prefer un-reencoded raw_media_path (preserves Android Motion Photo MP4 tail!)
                    let img_path = msg
                        .raw_media_path
                        .as_deref()
                        .or(msg.orig_image_path.as_deref())
                        .or(msg.vision_image_path.as_deref());
                    let Some(img_path) = img_path else { continue };
                    let Ok(img_bytes) = std::fs::read(img_path) else {
                        continue;
                    };

                    // Check if a paired MOV/MP4 clip exists in this batch for this image
                    let paired_video = live_pairs
                        .get(&label_to_slug(&key))
                        .and_then(|vslug| {
                            messages.iter().find(|m| {
                                m.img_label
                                    .as_deref()
                                    .is_some_and(|l| label_to_slug(l) == *vslug)
                            })
                        })
                        .and_then(|vmsg| vmsg.video_path.as_deref())
                        .and_then(|vpath| {
                            let bytes = std::fs::read(vpath).ok()?;
                            let lower = vpath.to_ascii_lowercase();
                            let (vname, vmime) = if lower.ends_with(".mov") {
                                ("live.mov", "video/quicktime")
                            } else {
                                ("live.mp4", "video/mp4")
                            };
                            Some((bytes, vname, vmime))
                        });

                    let idem_media = make_idempotency_key(chat_id, batch_id, idx, Some(sub_idx + 1));
                    match gancook
                        .upload_media(img_bytes, "photo.jpg", "image/jpeg", paired_video, &idem_media)
                        .await
                    {
                        Ok(asset) => {
                            if asset.kind == "live_photo" {
                                live_count += 1;
                            }
                            report.created_resources.push(CreatedResource {
                                resource_type: "media".to_string(),
                                resource_id: asset.id.clone(),
                                extra_id: None,
                                label: format!("食记媒体 {img_ref}"),
                            });
                            uploaded_media_ids.push(asset.id);
                        }
                        Err(e) => {
                            report
                                .errors
                                .push(format!("上传食记媒体 {img_ref} 失败：{e}"));
                        }
                    }
                }

                let resolved_score = score_x10.or_else(|| {
                    score.and_then(|s| {
                        if !s.is_finite() || s <= 0.0 {
                            return None;
                        }
                        let scaled = if s <= 5.0 { s * 10.0 } else { s };
                        Some((scaled.round() as i64).clamp(10, 50))
                    })
                });
                let sec = if section.as_deref() == Some("shouza") {
                    "shouza".to_string()
                } else {
                    "shijing".to_string()
                };
                let req = CreateJournalRequest {
                    section: sec.clone(),
                    title: title.trim().to_string(),
                    subtitle: subtitle.clone(),
                    body_md: body_md.clone(),
                    visited_at: Some(valid_or_default_date(visited_at.as_deref(), &ctx.today)),
                    venue_name: venue_name.clone(),
                    city: city.clone(),
                    district: district.clone(),
                    cuisine_category: cuisine_category.clone(),
                    tags: tags.clone(),
                    score_x10: resolved_score,
                    cost: resolve_yuan_string(*cost_yuan, None),
                    headcount: *headcount,
                    media_ids: uploaded_media_ids.clone(),
                    dish_ids: dish_ids.clone(),
                };
                let idem = make_idempotency_key(chat_id, batch_id, idx, None);
                match gancook.create_journal(&req, &idem).await {
                    Ok(jid) => {
                        let sec_zh = if sec == "shouza" {
                            "尚膳司手札"
                        } else {
                            "天子食经"
                        };
                        let live_note = if live_count > 0 {
                            format!("（含 {live_count} 张实况）")
                        } else {
                            String::new()
                        };
                        report.created_resources.push(CreatedResource {
                            resource_type: "journal".to_string(),
                            resource_id: jid,
                            extra_id: None,
                            label: format!("{sec_zh}《{}》", req.title),
                        });
                        report.lines.push(format!(
                            "📜 已收入{sec_zh}《{}》{live_note}",
                            req.title
                        ));
                    }
                    Err(e) => report.errors.push(format!("写入食记失败：{e}")),
                }
            }

            PlannedAction::ReplyOnly { reply, .. } => {
                if !reply.trim().is_empty() {
                    report.replies.push(reply.trim().to_string());
                }
            }
        }
    }

    report
}

pub async fn undo_resources(gancook: &GanCookClient, resources: &[CreatedResource]) -> UndoReport {
    let mut report = UndoReport::default();

    // Delete in reverse creation order (e.g. photos before an auto-created meal).
    for res in resources.iter().rev() {
        let result = match res.resource_type.as_str() {
            "prep" => gancook.delete_prep(&res.resource_id).await,
            "photo" => gancook.delete_photo(&res.resource_id).await,
            "meal" => gancook.delete_meal(&res.resource_id).await,
            "dish" => gancook.delete_dish(&res.resource_id).await,
            "media" => gancook.delete_media(&res.resource_id).await,
            "drink_order" => gancook.delete_drink_order(&res.resource_id).await,
            "journal" => gancook.delete_journal(&res.resource_id).await,
            "order" => match &res.extra_id {
                Some(meal_id) => gancook
                    .toggle_order(meal_id, &res.resource_id, None)
                    .await
                    .map(|_| ()),
                None => Err("Missing meal_id for order rollback".to_string()),
            },
            other => Err(format!("Unsupported resource type '{other}'")),
        };

        match result {
            Ok(()) => report.undone.push(res.label.clone()),
            Err(e) => {
                report.failed.push((res.label.clone(), e));
                report.remaining.push(res.clone());
            }
        }
    }

    // Restore original order on remaining items so a subsequent undo retries in reverse order cleanly.
    report.remaining.reverse();
    report
}

fn build_image_lookup(messages: &[InboxMessage]) -> HashMap<String, &InboxMessage> {
    let mut map = HashMap::new();
    for msg in messages {
        if let Some(label) = &msg.img_label {
            let norm = label.trim().to_ascii_lowercase();
            map.insert(norm, msg);
        }
    }
    map
}

fn resolve_paired_video(
    messages: &[InboxMessage],
    live_pairs: &HashMap<String, String>,
    img_key: &str,
) -> Option<(Vec<u8>, &'static str, &'static str)> {
    live_pairs
        .get(&label_to_slug(img_key))
        .and_then(|vslug| {
            messages.iter().find(|m| {
                m.img_label
                    .as_deref()
                    .is_some_and(|l| label_to_slug(l) == *vslug)
            })
        })
        .and_then(|vmsg| vmsg.video_path.as_deref())
        .and_then(|vpath| {
            let bytes = std::fs::read(vpath).ok()?;
            let lower = vpath.to_ascii_lowercase();
            let (vname, vmime) = if lower.ends_with(".mov") {
                ("live.mov", "video/quicktime")
            } else {
                ("live.mp4", "video/mp4")
            };
            Some((bytes, vname, vmime))
        })
}

fn read_orig_image_bytes(
    img_map: &HashMap<String, &InboxMessage>,
    raw_ref: &str,
) -> Option<Vec<u8>> {
    let key = normalize_img_ref(raw_ref);
    let msg = img_map.get(&key)?;
    let path = msg
        .orig_image_path
        .as_deref()
        .or(msg.vision_image_path.as_deref())?;
    match std::fs::read(path) {
        Ok(b) => Some(b),
        Err(e) => {
            warn!(path = %path, img_ref = %raw_ref, error = %e, "Failed reading orig image for upload");
            None
        }
    }
}

fn normalize_img_ref(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_matches(|c| c == '[' || c == ']')
        .to_ascii_lowercase();
    if trimmed.starts_with("img#") {
        trimmed
    } else if let Some(rest) = trimmed.strip_prefix('#') {
        format!("img#{rest}")
    } else if trimmed.chars().all(|c| c.is_ascii_digit()) && !trimmed.is_empty() {
        format!("img#{trimmed}")
    } else {
        trimmed
    }
}

fn valid_or_default_date(candidate: Option<&str>, fallback_today: &str) -> String {
    if let Some(c) = candidate.map(str::trim) {
        if is_valid_iso_date(c) {
            return c.to_string();
        }
    }
    if is_valid_iso_date(fallback_today) {
        fallback_today.to_string()
    } else {
        chrono::Utc::now().format("%Y-%m-%d").to_string()
    }
}

fn is_valid_iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

fn valid_or_default_slot(candidate: Option<&str>, guessed: &str) -> String {
    for opt in [candidate, Some(guessed)] {
        if let Some(s) = opt.map(str::trim) {
            if matches!(s, "breakfast" | "lunch" | "dinner" | "snack" | "late") {
                return s.to_string();
            }
        }
    }
    "dinner".to_string()
}

fn normalize_prep_source(src: Option<&str>) -> String {
    match src.map(str::trim) {
        Some("fridge") => "fridge".to_string(),
        Some("other") => "other".to_string(),
        _ => "bought".to_string(),
    }
}

fn resolve_yuan_string(yuan: Option<f64>, cents: Option<i64>) -> Option<String> {
    if let Some(y) = yuan {
        if y.is_finite() && y >= 0.0 {
            return Some(format!("{y:.2}"));
        }
    }
    if let Some(c) = cents {
        if c >= 0 {
            return Some(format!("{:.2}", c as f64 / 100.0));
        }
    }
    None
}

fn default_slot_times(slot: &str) -> (&'static str, &'static str) {
    match slot {
        "breakfast" => ("08:30", "08:00"),
        "lunch" => ("12:30", "11:30"),
        "dinner" => ("18:30", "17:30"),
        "snack" => ("15:30", "15:00"),
        "late" => ("22:00", "21:30"),
        _ => ("18:30", "17:30"),
    }
}

fn find_existing_meal(
    ctx: &KitchenContext,
    slot_cache: &HashMap<(String, String), String>,
    explicit_meal_id: Option<&str>,
    date: &str,
    slot: &str,
) -> Option<String> {
    if let Some(mid) = explicit_meal_id.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(mid.to_string());
    }
    if let Some(cached) = slot_cache.get(&(date.to_string(), slot.to_string())) {
        return Some(cached.clone());
    }
    ctx.meals
        .iter()
        .find(|m| m.date == date && m.meal_type == slot && m.status != "cancelled")
        .map(|m| m.id.clone())
}

#[allow(clippy::too_many_arguments)]
async fn resolve_or_create_meal(
    gancook: &GanCookClient,
    ctx: &KitchenContext,
    slot_cache: &mut HashMap<(String, String), String>,
    report: &mut ExecutionReport,
    explicit_meal_id: Option<&str>,
    date: &str,
    slot: &str,
    title: Option<&str>,
    chat_id: i64,
    batch_id: &str,
    action_idx: usize,
) -> Result<String, String> {
    if let Some(existing) = find_existing_meal(ctx, slot_cache, explicit_meal_id, date, slot) {
        return Ok(existing);
    }

    let (dining_time, deadline) = default_slot_times(slot);
    let req = CreateMealRequest {
        meal_type: slot.to_string(),
        date: date.to_string(),
        dining_time: dining_time.to_string(),
        deadline: deadline.to_string(),
        title: title
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
    };
    let idem = format!(
        "{}-meal",
        make_idempotency_key(chat_id, batch_id, action_idx, None)
    );

    let meal_id = gancook.create_meal(&req, &idem).await?;
    slot_cache.insert((date.to_string(), slot.to_string()), meal_id.clone());
    report.created_resources.push(CreatedResource {
        resource_type: "meal".to_string(),
        resource_id: meal_id.clone(),
        extra_id: None,
        label: format!("自动新建饭局 [{} {}]", date, slot_label_zh(slot)),
    });
    Ok(meal_id)
}

fn resolve_dish_targets(
    ctx: &KitchenContext,
    dish_ids: &[String],
    dish_names: &[String],
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for raw_id in dish_ids {
        let id = raw_id.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        let name = ctx
            .dishes
            .iter()
            .find(|d| d.id == id)
            .map(|d| d.name.clone())
            .unwrap_or_else(|| id.to_string());
        out.push((id.to_string(), name));
    }

    for raw_name in dish_names {
        let target = raw_name.trim().to_lowercase();
        if target.is_empty() {
            continue;
        }
        if let Some(found) = ctx
            .dishes
            .iter()
            .find(|d| d.name.trim().to_lowercase() == target)
        {
            if seen.insert(found.id.clone()) {
                out.push((found.id.clone(), found.name.clone()));
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm::{PlannedPrepItem, UncertainItem};

    #[test]
    fn idempotency_key_is_deterministic_and_scoped() {
        let k1 = make_idempotency_key(123456, "batch99", 0, None);
        let k2 = make_idempotency_key(123456, "batch99", 0, None);
        assert_eq!(k1, "tg-123456-batch99-0");
        assert_eq!(k1, k2);

        let k_sub0 = make_idempotency_key(123456, "batch99", 1, Some(0));
        let k_sub1 = make_idempotency_key(123456, "batch99", 1, Some(1));
        assert_eq!(k_sub0, "tg-123456-batch99-1-0");
        assert_eq!(k_sub1, "tg-123456-batch99-1-1");
        assert_ne!(k_sub0, k_sub1);
    }

    #[test]
    fn confirmation_gate_respects_confidence_threshold_and_uncertain_items() {
        let high_plan = ActionPlan {
            summary: "晚餐备菜".to_string(),
            actions: vec![PlannedAction::CreatePrep {
                confidence: 0.92,
                reason: "清晰".to_string(),
                date: Some("2026-12-28".to_string()),
                slot: Some("dinner".to_string()),
                note: None,
                image_ref: Some("img#1".to_string()),
                items: vec![PlannedPrepItem {
                    name: "五花肉".to_string(),
                    source: Some("bought".to_string()),
                    qty: Some("1斤".to_string()),
                    price_cents: Some(2500),
                    price_yuan: None,
                }],
            }],
            uncertain: vec![],
        };
        assert!(!needs_confirmation(&high_plan, 0.75));

        let low_plan = ActionPlan {
            summary: "可能是午饭".to_string(),
            actions: vec![PlannedAction::UploadMealPhotos {
                confidence: 0.62,
                reason: "不确定时段".to_string(),
                meal_id: None,
                date: None,
                slot: Some("lunch".to_string()),
                title: None,
                source: None,
                image_refs: vec!["img#1".to_string()],
            }],
            uncertain: vec![],
        };
        assert!(needs_confirmation(&low_plan, 0.75));

        let uncertain_plan = ActionPlan {
            summary: "有歧义".to_string(),
            actions: high_plan.actions.clone(),
            uncertain: vec![UncertainItem {
                question: "请问是午饭还是晚饭？".to_string(),
                hint: None,
            }],
        };
        assert!(needs_confirmation(&uncertain_plan, 0.75));

        // Pure reply_only doesn't write to DB -> no confirm needed even if low confidence
        let reply_plan = ActionPlan {
            summary: "回复".to_string(),
            actions: vec![PlannedAction::ReplyOnly {
                confidence: 0.5,
                reason: "查询".to_string(),
                reply: "今天还没买菜哦".to_string(),
            }],
            uncertain: vec![],
        };
        assert!(!needs_confirmation(&reply_plan, 0.75));
    }

    #[test]
    fn normalizes_image_refs_and_yuan_conversion() {
        assert_eq!(normalize_img_ref("img#1"), "img#1");
        assert_eq!(normalize_img_ref("[img#2]"), "img#2");
        assert_eq!(normalize_img_ref("#3"), "img#3");
        assert_eq!(normalize_img_ref("4"), "img#4");

        assert_eq!(
            resolve_yuan_string(Some(168.5), None).as_deref(),
            Some("168.50")
        );
        assert_eq!(
            resolve_yuan_string(None, Some(2850)).as_deref(),
            Some("28.50")
        );
        assert_eq!(resolve_yuan_string(None, None), None);
    }

    #[test]
    fn undo_keyboard_omits_non_https_url_button() {
        let kb_https = build_undo_keyboard("b1", "https://gancook.10k.ren");
        assert_eq!(kb_https.inline_keyboard[0].len(), 2);

        let kb_http = build_undo_keyboard("b1", "http://127.0.0.1:3552");
        assert_eq!(kb_http.inline_keyboard[0].len(), 1);
        assert_eq!(
            kb_http.inline_keyboard[0][0].callback_data.as_deref(),
            Some("undo:b1")
        );
    }
}
