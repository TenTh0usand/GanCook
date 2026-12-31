use crate::db::InboxMessage;
use crate::gancook::KitchenContext;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tracing::warn;

fn default_confidence() -> f32 {
    0.5
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionPlan {
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub actions: Vec<PlannedAction>,
    #[serde(default)]
    pub uncertain: Vec<UncertainItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UncertainItem {
    pub question: String,
    #[serde(default)]
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedPrepItem {
    pub name: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub qty: Option<String>,
    #[serde(default, alias = "price_cents")]
    pub price_cents: Option<i64>,
    #[serde(default, alias = "price_yuan")]
    pub price_yuan: Option<f64>,
}

impl PlannedPrepItem {
    pub fn resolved_price_cents(&self) -> Option<i64> {
        if let Some(c) = self.price_cents {
            if (0..=100_000_000).contains(&c) {
                return Some(c);
            }
        }
        if let Some(y) = self.price_yuan {
            if y.is_finite() && y >= 0.0 {
                let c = (y * 100.0).round() as i64;
                if (0..=100_000_000).contains(&c) {
                    return Some(c);
                }
            }
        }
        None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedDish {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub subcategory: Option<String>,
    #[serde(default)]
    pub pinned: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PlannedAction {
    #[serde(rename_all = "camelCase")]
    CreatePrep {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        slot: Option<String>,
        #[serde(default)]
        note: Option<String>,
        #[serde(default, alias = "image_ref")]
        image_ref: Option<String>,
        #[serde(default)]
        items: Vec<PlannedPrepItem>,
    },
    #[serde(rename_all = "camelCase")]
    UploadMealPhotos {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default, alias = "meal_id")]
        meal_id: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        slot: Option<String>,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        source: Option<String>,
        #[serde(default, alias = "image_refs")]
        image_refs: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    RecordOuting {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default, alias = "meal_id")]
        meal_id: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        slot: Option<String>,
        #[serde(default, alias = "venue_name")]
        venue_name: Option<String>,
        #[serde(default)]
        category: Option<String>,
        #[serde(default, alias = "total_yuan")]
        total_yuan: Option<f64>,
        #[serde(default, alias = "total_cents")]
        total_cents: Option<i64>,
        #[serde(default)]
        headcount: Option<i64>,
        #[serde(default, alias = "paid_yuan")]
        paid_yuan: Option<f64>,
        #[serde(default, alias = "paid_cents")]
        paid_cents: Option<i64>,
        #[serde(default, alias = "image_refs")]
        image_refs: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    CreateDishes {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default)]
        dishes: Vec<PlannedDish>,
    },
    #[serde(rename_all = "camelCase")]
    ToggleOrders {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default, alias = "meal_id")]
        meal_id: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        slot: Option<String>,
        #[serde(default, alias = "dish_ids")]
        dish_ids: Vec<String>,
        #[serde(default, alias = "dish_names")]
        dish_names: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    SubmitReview {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default, alias = "meal_id")]
        meal_id: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        slot: Option<String>,
        #[serde(default, alias = "score_x10")]
        score_x10: Option<i64>,
        #[serde(default)]
        score: Option<f64>,
        #[serde(default)]
        mode: Option<String>,
        #[serde(default)]
        dims: Option<HashMap<String, i64>>,
        #[serde(default)]
        comment: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    CreatePrepDish {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        name: String,
        #[serde(default, alias = "prep_kind")]
        prep_kind: Option<String>,
        #[serde(default)]
        description: Option<String>,
        #[serde(default, alias = "recipe_md")]
        recipe_md: Option<String>,
        #[serde(default, alias = "source_url")]
        source_url: Option<String>,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default)]
        category: Option<String>,
        #[serde(default)]
        subcategory: Option<String>,
        #[serde(default, alias = "svg_image")]
        svg_image: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    CreateDrinkOrder {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default, alias = "drink_id")]
        drink_id: Option<String>,
        #[serde(default, alias = "drink_name")]
        drink_name: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        temp: Option<String>,
        #[serde(default)]
        sugar: Option<String>,
        #[serde(default)]
        note: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    CreateJournal {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default)]
        section: Option<String>,
        title: String,
        #[serde(default)]
        subtitle: Option<String>,
        #[serde(default, alias = "body_md")]
        body_md: String,
        #[serde(default, alias = "visited_at")]
        visited_at: Option<String>,
        #[serde(default, alias = "venue_name")]
        venue_name: Option<String>,
        #[serde(default)]
        city: Option<String>,
        #[serde(default)]
        district: Option<String>,
        #[serde(default, alias = "cuisine_category")]
        cuisine_category: Option<String>,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default, alias = "score_x10")]
        score_x10: Option<i64>,
        #[serde(default)]
        score: Option<f64>,
        #[serde(default, alias = "cost_yuan")]
        cost_yuan: Option<f64>,
        #[serde(default)]
        headcount: Option<i64>,
        #[serde(default, alias = "image_refs")]
        image_refs: Vec<String>,
        #[serde(default, alias = "dish_ids")]
        dish_ids: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    ReplyOnly {
        #[serde(default = "default_confidence")]
        confidence: f32,
        #[serde(default)]
        reason: String,
        #[serde(default)]
        reply: String,
    },
}

impl PlannedAction {
    pub fn confidence(&self) -> f32 {
        match self {
            Self::CreatePrep { confidence, .. }
            | Self::UploadMealPhotos { confidence, .. }
            | Self::RecordOuting { confidence, .. }
            | Self::CreateDishes { confidence, .. }
            | Self::ToggleOrders { confidence, .. }
            | Self::SubmitReview { confidence, .. }
            | Self::CreatePrepDish { confidence, .. }
            | Self::CreateDrinkOrder { confidence, .. }
            | Self::CreateJournal { confidence, .. }
            | Self::ReplyOnly { confidence, .. } => *confidence,
        }
    }

    pub fn is_reply_only(&self) -> bool {
        matches!(self, Self::ReplyOnly { .. })
    }

    pub fn describe_zh(&self) -> String {
        match self {
            Self::CreatePrep {
                date,
                slot,
                items,
                image_ref,
                ..
            } => {
                let names: Vec<&str> = items.iter().take(5).map(|i| i.name.as_str()).collect();
                let total_cents: i64 = items
                    .iter()
                    .filter_map(PlannedPrepItem::resolved_price_cents)
                    .sum();
                let cost = if total_cents > 0 {
                    format!("，合计 ¥{:.2}", total_cents as f64 / 100.0)
                } else {
                    String::new()
                };
                let img = image_ref
                    .as_deref()
                    .map(|r| format!("（附图 {r}）"))
                    .unwrap_or_default();
                let more = if items.len() > 5 {
                    format!(" 等 {} 项", items.len())
                } else {
                    String::new()
                };
                format!(
                    "🥬 备菜记录 [{} {}]：{}{} {}{}",
                    date.as_deref().unwrap_or("今日"),
                    slot_label_zh(slot.as_deref().unwrap_or("dinner")),
                    names.join("、"),
                    more,
                    cost,
                    img
                )
            }
            Self::UploadMealPhotos {
                date,
                slot,
                image_refs,
                ..
            } => format!(
                "📸 上传本餐照片 [{} {}]：{} 张 ({})",
                date.as_deref().unwrap_or("今日"),
                slot_label_zh(slot.as_deref().unwrap_or("dinner")),
                image_refs.len(),
                image_refs.join(", ")
            ),
            Self::RecordOuting {
                date,
                slot,
                venue_name,
                total_yuan,
                total_cents,
                ..
            } => {
                let yuan = total_yuan
                    .or_else(|| total_cents.map(|c| c as f64 / 100.0))
                    .map(|y| format!(" ¥{y:.2}"))
                    .unwrap_or_default();
                format!(
                    "🍽️ 外出就餐 [{} {}]：{}{}",
                    date.as_deref().unwrap_or("今日"),
                    slot_label_zh(slot.as_deref().unwrap_or("dinner")),
                    venue_name.as_deref().unwrap_or("外食"),
                    yuan
                )
            }
            Self::CreateDishes { dishes, .. } => {
                let names: Vec<&str> = dishes.iter().take(5).map(|d| d.name.as_str()).collect();
                format!("📖 录入新菜谱（{} 道）：{}", dishes.len(), names.join("、"))
            }
            Self::ToggleOrders {
                date,
                slot,
                dish_names,
                dish_ids,
                ..
            } => {
                let count = dish_names.len().max(dish_ids.len());
                let list = if !dish_names.is_empty() {
                    dish_names.join("、")
                } else {
                    format!("{count} 道菜")
                };
                format!(
                    "📝 点菜 [{} {}]：{}",
                    date.as_deref().unwrap_or("今日"),
                    slot_label_zh(slot.as_deref().unwrap_or("dinner")),
                    list
                )
            }
            Self::SubmitReview {
                date,
                slot,
                score_x10,
                score,
                comment,
                ..
            } => {
                let s = score_x10
                    .map(|x| x as f64 / 10.0)
                    .or(*score)
                    .map(|v| format!("{v:.1} 分"))
                    .unwrap_or_else(|| "评分".to_string());
                let c = comment
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| format!("「{s}」"))
                    .unwrap_or_default();
                format!(
                    "⭐ 饭局评价 [{} {}]：{}{}",
                    date.as_deref().unwrap_or("今日"),
                    slot_label_zh(slot.as_deref().unwrap_or("dinner")),
                    s,
                    c
                )
            }
            Self::CreatePrepDish {
                name, prep_kind, ..
            } => {
                let kind_zh = if prep_kind.as_deref() == Some("learning") {
                    "待学"
                } else {
                    "想吃"
                };
                format!("📝 录入预备菜单（{kind_zh}）：{name}")
            }
            Self::CreateDrinkOrder {
                drink_name,
                temp,
                sugar,
                ..
            } => {
                let mut opts = Vec::new();
                if let Some(t) = temp.as_deref().filter(|s| !s.is_empty()) {
                    opts.push(t);
                }
                if let Some(s) = sugar.as_deref().filter(|s| !s.is_empty()) {
                    opts.push(s);
                }
                let suffix = if opts.is_empty() {
                    String::new()
                } else {
                    format!("（{}）", opts.join("/"))
                };
                format!(
                    "🧋 点饮品：{}{}",
                    drink_name.as_deref().unwrap_or("饮品"),
                    suffix
                )
            }
            Self::CreateJournal {
                section,
                title,
                venue_name,
                city,
                image_refs,
                ..
            } => {
                let sec = if section.as_deref() == Some("shouza") {
                    "尚膳司手札"
                } else {
                    "天子食经"
                };
                let loc: Vec<&str> = [city.as_deref(), venue_name.as_deref()]
                    .into_iter()
                    .flatten()
                    .filter(|s| !s.trim().is_empty())
                    .collect();
                let loc_s = if loc.is_empty() {
                    String::new()
                } else {
                    format!(" [{}]", loc.join(" · "))
                };
                format!("📜 写入{sec}：《{title}》{loc_s}（{} 媒体）", image_refs.len())
            }
            Self::ReplyOnly { reply, .. } => format!("💬 回复：{reply}"),
        }
    }
}

pub fn slot_label_zh(slot: &str) -> &'static str {
    match slot {
        "breakfast" => "早餐",
        "lunch" => "午餐",
        "dinner" => "晚餐",
        "snack" => "下午茶/加餐",
        "late" => "夜宵",
        _ => "正餐",
    }
}

const SYSTEM_PROMPT: &str = r####"你是 GanCook 家庭厨房随手拍批处理规划器。
你会收到：
1. 当前家庭厨房快照 JSON（今日营业日 `today`、推荐时段 `guessedSlot`、今明饭局 `meals`、菜品分类 `categories`、已有菜谱 `dishes`、常用食材 `recentIngredients`、常去店铺 `recentVenues`）。
2. 用户在一段时间内连续发送的 Telegram 私聊消息时间线（含文字与图片索引 `[img#1]`、`[img#2]`...）及对应的图片内容。

请综合交叉比对小票、生鲜食材图、成品菜照片、餐厅账单、菜谱截图与消息时间戳，**仅输出严格 JSON**（不要输出多余解释），结构如下：
{
  "summary": "一句简洁中文总摘要",
  "actions": [
    // 支持以下 7 种动作类型（同一批可按语义/时间拆出多个动作）：
    // 1) create_prep: 小票 / 买菜 / 备菜食材（source: "bought"|"fridge"|"other", priceCents 为整型分）
    {
      "type": "create_prep",
      "confidence": 0.94,
      "reason": "小票与食材照清晰对应今日晚餐备菜",
      "date": "YYYY-MM-DD",
      "slot": "breakfast|lunch|dinner|snack|late",
      "note": "可选备注",
      "imageRef": "img#1",
      "items": [
        { "name": "五花肉", "source": "bought", "qty": "1.2斤", "priceCents": 2850 }
      ]
    },
    // 2) upload_meal_photos: 成品菜照片/实况照片上传到本餐「这顿的照片」墙（尽量填匹配到的 mealId，自动保留 Android 实况原图与配对 MOV/MP4）
    {
      "type": "upload_meal_photos",
      "confidence": 0.92,
      "reason": "成品菜照片对应今日晚餐",
      "mealId": "匹配到的饭局ID，若无匹配可省略",
      "date": "YYYY-MM-DD",
      "slot": "dinner",
      "source": "meal",
      "imageRefs": ["img#2", "img#3"]
    },
    // 3) record_outing: 餐厅账单 / 菜单 / 外食记录（category: "meal"|"drink"|"dessert"|"snack", totalYuan/paidYuan 为元）
    {
      "type": "record_outing",
      "confidence": 0.90,
      "reason": "餐厅结账单",
      "mealId": "匹配到的饭局ID，可省略",
      "date": "YYYY-MM-DD",
      "slot": "lunch",
      "venueName": "店名",
      "category": "meal",
      "totalYuan": 168.5,
      "headcount": 3,
      "paidYuan": 168.5,
      "imageRefs": ["img#1"]
    },
    // 4) create_dishes: 菜谱截图 / 新菜录入（category/subcategory 尽量使用 categories 中的 id）
    {
      "type": "create_dishes",
      "confidence": 0.88,
      "reason": "菜谱截图",
      "dishes": [
        { "name": "可乐鸡翅", "description": "简短做法或风味", "tags": ["家常"], "category": "meat", "subcategory": null, "pinned": false }
      ]
    },
    // 5) toggle_orders: 明确点菜意图（优先填 dishes 中已有的 dishIds，也可附 dishNames）
    {
      "type": "toggle_orders",
      "confidence": 0.90,
      "reason": "用户明确想吃这些菜",
      "mealId": "饭局ID",
      "date": "YYYY-MM-DD",
      "slot": "dinner",
      "dishIds": ["..."],
      "dishNames": ["红烧肉"]
    },
    // 6) submit_review: 对已结束饭局打分评价（scoreX10 为 10..50，如 4.8 分填 48）
    {
      "type": "submit_review",
      "confidence": 0.90,
      "reason": "用户对今日午饭给出评分",
      "mealId": "饭局ID",
      "date": "YYYY-MM-DD",
      "slot": "lunch",
      "scoreX10": 48,
      "mode": "simple",
      "comment": "红烧肉太香了"
    },
    // 7) create_prep_dish: 录入预备菜单（想吃 wishlist / 待学 learning）；Agent 拥有预备菜单完整 CRUD 权限！
    // 若用户未提供实拍图，请务必绘制一张温暖、简洁、食欲感强的自包含手绘 SVG 插画（viewBox="0 0 400 250"，禁止 script/外链/on*=）填入 svgImage
    {
      "type": "create_prep_dish",
      "confidence": 0.90,
      "reason": "用户想吃或待学的新菜品",
      "name": "椒麻口水鸡",
      "prepKind": "wishlist",
      "description": "嫩滑鸡腿肉配红油花椒芝麻凉拌",
      "recipeMd": "### 食材\n- 鸡腿 2 只\n### 步骤\n1. 冷水下锅煮熟冰镇",
      "tags": ["凉菜", "川味"],
      "category": "cold",
      "svgImage": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 250'>...</svg>"
    },
    // 8) create_drink_order: 记录独立饮品点单（优先匹配 drinks 中的 drinkId/drinkName）
    {
      "type": "create_drink_order",
      "confidence": 0.90,
      "reason": "用户点了一杯饮品",
      "drinkId": "匹配到的饮品ID，可省略",
      "drinkName": "冰美式",
      "date": "YYYY-MM-DD",
      "temp": "ice",
      "sugar": "none",
      "note": "少冰"
    },
    // 9) create_journal: 长文食记/手札（section: "shijing" 天子食经=外食探店志, "shouza" 尚膳司手札=居家做菜心得与食谱笔记）
    // 支持自动挂载 imageRefs（含 Android Motion Photo 或配对 MOV 实况照片，会自动走 /api/v1/media 上传）
    {
      "type": "create_journal",
      "confidence": 0.90,
      "reason": "用户分享了探店长评与实况照片",
      "section": "shijing",
      "title": "再访老吉士：冬夜里的那一锅蟹粉粉皮",
      "subtitle": "三刷依然稳居本帮菜心头好",
      "bodyMd": "## 菜品点评\n外婆红烧肉肥而不腻...",
      "visitedAt": "YYYY-MM-DD",
      "venueName": "老吉士",
      "city": "上海",
      "cuisineCategory": "本帮菜",
      "tags": ["本帮菜", "二刷"],
      "scoreX10": 48,
      "costYuan": 320.0,
      "headcount": 2,
      "imageRefs": ["img#1", "img#2"],
      "dishIds": []
    },
    // 10) reply_only: 纯提问或闲聊，无需写入数据库
    {
      "type": "reply_only",
      "confidence": 0.95,
      "reason": "纯查询问题",
      "reply": "结合上下文给出的简短回答"
    }
  ],
  "uncertain": [
    // 仅当确实存在歧义（例如看不清时段、金额模糊、目标饭局冲突）时填写
    { "question": "这张照片是午餐还是晚餐？", "hint": "确认后将录入对应时段" }
  ]
}

关键原则：
- 食材名优先复用 `recentIngredients`，店名优先复用 `recentVenues`，菜名/分类优先复用 `dishes`、`prepDishes`、`drinks` 与 `categories`。
- 录入预备菜单（想吃 `wishlist` / 待学 `learning`）时，若用户没有提供菜品照片，请在 `svgImage` 中生成一张暖米色调、干净通透的手绘风 SVG 菜品插画（仅使用基础矢量形状与渐变，绝不包含脚本或外部链接）。
- **饭局照片 vs 食记/手札分流铁律**：
  - 用户发来今天/某天做的饭成品照或聚餐照（例如「这是我做的饭 12.29 的」）而没有写长篇食谱心得/探店点评时，**必须默认使用 `upload_meal_photos` 归入对应饭局的「这顿的照片」（支持实况照片），严禁擅自创建《尚膳司手札》长文**；仅当用户明确要求同步归档进手札时，才额外创建 `create_journal(section="shouza", cuisineCategory="每日做饭")`；
  - 用户发来外出探店点评/私房馆子记录和感想时使用 `create_journal`（`section: "shijing"` 天子食经）；
  - 用户明确写居家做菜复盘、火候心得、改良食谱笔记时使用 `create_journal`（`section: "shouza"` 尚膳司手札并尽量关联 `dishIds`，分类如 `每日做饭`/`食谱心得`/`练菜复盘`/`厨房技巧`）。
- **Telegram 实况照片防压缩提醒**：Telegram 普通发图（即使开启 HD 高清）都会重编码并剥离实况视频轨。若用户在文字中提到发的是「实况照片/Live Photo」，但本批仅收到普通压缩静图（未以文件原图发送且无配对短视频），请在 `summary` 或附加 `reply_only` 中提醒用户下次在 Telegram 改用「文件（不压缩原图）」或「封面图 + MOV/MP4 短视频」发送。
- 同一批次若既买了菜（小票+生鲜）又拍了做好的成品菜，请拆分为 `create_prep` + `upload_meal_photos` 两个动作，分别绑定正确的 `imageRef` / `imageRefs`。
- 严禁凭空编造价格或菜品；如果小票数字模糊或无法确定归属哪顿饭，请如实降低 `confidence`（< 0.75）并在 `uncertain` 中给出简短确认问题。
- 所有 `imageRef` / `imageRefs` 必须严格使用时间线中出现的 `[img#N]` 编号（写成 `"img#1"` 格式）。"####;

#[derive(Clone)]
pub struct LlmClient {
    http: Client,
    base_url: String,
    api_key: String,
    model: String,
    temperature: f32,
}

impl LlmClient {
    pub fn new(
        base_url: String,
        api_key: String,
        model: String,
        temperature: f32,
    ) -> Result<Self, String> {
        let http = Client::builder()
            .use_rustls_tls()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| format!("Failed to build LLM HTTP client: {e}"))?;
        Ok(Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key,
            model,
            temperature,
        })
    }

    pub async fn plan_batch(
        &self,
        ctx: &KitchenContext,
        messages: &[InboxMessage],
        tz: Tz,
    ) -> Result<ActionPlan, String> {
        let timeline = format_batch_timeline(messages, tz);
        let context_json = serde_json::to_string(ctx)
            .map_err(|e| format!("Failed serializing KitchenContext: {e}"))?;

        let mut content_parts: Vec<Value> = Vec::new();
        content_parts.push(json!({
            "type": "text",
            "text": format!(
                "【厨房上下文 JSON】\n{context_json}\n\n【本批消息时间线】\n{timeline}\n\n请根据上下文、时间线和下方图片，输出严格 JSON ActionPlan。"
            )
        }));

        for msg in messages {
            let Some(label) = msg.img_label.as_deref() else {
                continue;
            };
            let path = msg
                .vision_image_path
                .as_deref()
                .or(msg.orig_image_path.as_deref());
            let Some(path) = path else {
                continue;
            };

            match std::fs::read(path) {
                Ok(bytes) => {
                    let b64 = BASE64_STANDARD.encode(&bytes);
                    content_parts.push(json!({
                        "type": "text",
                        "text": format!("图片 [{label}]:")
                    }));
                    content_parts.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:image/jpeg;base64,{b64}")
                        }
                    }));
                }
                Err(e) => {
                    warn!(path = %path, label = %label, error = %e, "Failed reading cached vision image");
                    content_parts.push(json!({
                        "type": "text",
                        "text": format!("图片 [{label}] 读取失败，已跳过。")
                    }));
                }
            }
        }

        let raw_content = self.call_chat_completions(&content_parts).await?;
        parse_action_plan(&raw_content)
    }

    async fn call_chat_completions(&self, user_content: &[Value]) -> Result<String, String> {
        let endpoint = format!("{}/chat/completions", self.base_url);
        let mut last_err = String::new();

        for use_json_format in [true, false] {
            let mut payload = json!({
                "model": self.model,
                "temperature": self.temperature,
                "messages": [
                    { "role": "system", "content": SYSTEM_PROMPT },
                    { "role": "user", "content": user_content }
                ]
            });
            if use_json_format {
                payload["response_format"] = json!({ "type": "json_object" });
            }

            let resp = self
                .http
                .post(&endpoint)
                .header("Authorization", format!("Bearer {}", self.api_key))
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("LLM request failed: {e}"))?;

            let status = resp.status();
            let body = resp
                .text()
                .await
                .map_err(|e| format!("Failed reading LLM response body: {e}"))?;

            if !status.is_success() {
                // Some OpenAI-compatible gateways reject response_format on multimodal inputs; retry once without it.
                if use_json_format && status.as_u16() == 400 {
                    warn!(status = %status, "LLM rejected response_format=json_object; retrying without it");
                    continue;
                }
                let snippet: String = body.trim().chars().take(240).collect();
                last_err = format!("LLM HTTP {}: {snippet}", status.as_u16());
                return Err(last_err);
            }

            let v: Value = serde_json::from_str(&body)
                .map_err(|e| format!("Invalid LLM response JSON: {e}"))?;

            return extract_assistant_content(&v)
                .ok_or_else(|| "LLM response missing choices[0].message.content".to_string());
        }

        Err(if last_err.is_empty() {
            "LLM request failed".to_string()
        } else {
            last_err
        })
    }
}

fn extract_assistant_content(v: &Value) -> Option<String> {
    let content = v.pointer("/choices/0/message/content")?;
    if let Some(s) = content.as_str() {
        return Some(s.to_string());
    }
    if let Some(arr) = content.as_array() {
        let mut joined = String::new();
        for part in arr {
            if let Some(t) = part.get("text").and_then(Value::as_str) {
                if !joined.is_empty() {
                    joined.push('\n');
                }
                joined.push_str(t);
            }
        }
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    None
}

pub fn format_batch_timeline(messages: &[InboxMessage], tz: Tz) -> String {
    let mut lines = Vec::with_capacity(messages.len());
    for msg in messages {
        let hm = format_local_hm(msg.received_at, tz);
        match (&msg.img_label, &msg.text) {
            (Some(label), Some(text)) => {
                lines.push(format!("[{hm}] 图片 [{label}] 附文字：{text}"));
            }
            (Some(label), None) => {
                lines.push(format!("[{hm}] 图片 [{label}]"));
            }
            (None, Some(text)) => {
                lines.push(format!("[{hm}] 文字：{text}"));
            }
            (None, None) => {
                lines.push(format!("[{hm}] （空消息）"));
            }
        }
    }
    lines.join("\n")
}

fn format_local_hm(ts: i64, tz: Tz) -> String {
    DateTime::<Utc>::from_timestamp(ts, 0)
        .map(|dt| dt.with_timezone(&tz).format("%H:%M").to_string())
        .unwrap_or_else(|| "??:??".to_string())
}

/// Extracts a balanced JSON object from raw or markdown-fenced LLM output.
pub fn extract_json_object(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Empty LLM output".to_string());
    }

    // Prefer content inside a markdown code fence if present.
    let candidate = if let Some(fenced) = strip_markdown_fence(trimmed) {
        fenced
    } else {
        trimmed
    };

    if let Some(obj) = find_balanced_json_object(candidate) {
        return Ok(obj.to_string());
    }
    if candidate != trimmed {
        if let Some(obj) = find_balanced_json_object(trimmed) {
            return Ok(obj.to_string());
        }
    }

    Err("No valid JSON object found in LLM output".to_string())
}

fn strip_markdown_fence(input: &str) -> Option<&str> {
    let start_fence = input.find("```")?;
    let after_fence = &input[start_fence + 3..];
    let body_start_rel = after_fence.find('\n')? + 1;
    let body = &after_fence[body_start_rel..];
    let end_fence = body.rfind("```")?;
    Some(body[..end_fence].trim())
}

fn find_balanced_json_object(input: &str) -> Option<&str> {
    let mut start_idx: Option<usize> = None;
    let mut depth: usize = 0;
    let mut in_string = false;
    let mut escaped = false;

    for (idx, ch) in input.char_indices() {
        if start_idx.is_none() {
            if ch == '{' {
                start_idx = Some(idx);
                depth = 1;
            }
            continue;
        }

        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }

        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    let s = start_idx?;
                    return Some(&input[s..=idx]);
                }
            }
            _ => {}
        }
    }

    None
}

pub fn parse_action_plan(raw: &str) -> Result<ActionPlan, String> {
    let json_str = extract_json_object(raw)?;
    serde_json::from_str::<ActionPlan>(&json_str)
        .map_err(|e| format!("Failed parsing ActionPlan JSON: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_raw_action_plan_with_multiple_action_types() {
        let raw = r#"{
          "summary": "录入今日晚餐备菜清单与成品菜照",
          "actions": [
            {
              "type": "create_prep",
              "confidence": 0.94,
              "reason": "小票清晰",
              "date": "2026-12-28",
              "slot": "dinner",
              "note": "永辉买菜",
              "imageRef": "img#1",
              "items": [
                { "name": "五花肉", "source": "bought", "qty": "1.2斤", "priceCents": 2850 },
                { "name": "娃娃菜", "source": "bought", "qty": "1颗", "priceCents": 420 }
              ]
            },
            {
              "type": "upload_meal_photos",
              "confidence": 0.91,
              "reason": "晚餐成品照",
              "mealId": "meal-123",
              "date": "2026-12-28",
              "slot": "dinner",
              "source": "meal",
              "imageRefs": ["img#2", "img#3"]
            }
          ],
          "uncertain": []
        }"#;

        let plan = parse_action_plan(raw).unwrap();
        assert_eq!(plan.summary, "录入今日晚餐备菜清单与成品菜照");
        assert_eq!(plan.actions.len(), 2);
        assert!(plan.uncertain.is_empty());

        match &plan.actions[0] {
            PlannedAction::CreatePrep {
                confidence,
                image_ref,
                items,
                ..
            } => {
                assert!((*confidence - 0.94).abs() < 1e-5);
                assert_eq!(image_ref.as_deref(), Some("img#1"));
                assert_eq!(items.len(), 2);
                assert_eq!(items[0].resolved_price_cents(), Some(2850));
            }
            other => panic!("expected CreatePrep, got {other:?}"),
        }

        match &plan.actions[1] {
            PlannedAction::UploadMealPhotos {
                meal_id,
                image_refs,
                ..
            } => {
                assert_eq!(meal_id.as_deref(), Some("meal-123"));
                assert_eq!(image_refs, &vec!["img#2".to_string(), "img#3".to_string()]);
            }
            other => panic!("expected UploadMealPhotos, got {other:?}"),
        }
    }

    #[test]
    fn parses_fenced_and_prose_wrapped_action_plan_with_braces_in_strings() {
        let raw = r#"好的，我已整理完成，以下是规划 JSON：
```json
{
  "summary": "记录外食账单并回复查询",
  "actions": [
    {
      "type": "record_outing",
      "confidence": 0.88,
      "reason": "账单写着 {外婆家} 总价 168 元",
      "date": "2026-12-28",
      "slot": "lunch",
      "venue_name": "外婆家",
      "category": "meal",
      "total_yuan": 168.0,
      "headcount": 3
    },
    {
      "type": "reply_only",
      "confidence": 0.95,
      "reason": "回答提问",
      "reply": "已记录外婆家午餐 ¥168.00。"
    }
  ],
  "uncertain": [
    { "question": "这顿人均按 3 人算对吗？", "hint": "账单显示 3 套餐具" }
  ]
}
```
祝用餐愉快！"#;

        let plan = parse_action_plan(raw).unwrap();
        assert_eq!(plan.actions.len(), 2);
        assert_eq!(plan.uncertain.len(), 1);
        match &plan.actions[0] {
            PlannedAction::RecordOuting {
                venue_name,
                total_yuan,
                headcount,
                ..
            } => {
                assert_eq!(venue_name.as_deref(), Some("外婆家"));
                assert_eq!(*total_yuan, Some(168.0));
                assert_eq!(*headcount, Some(3));
            }
            other => panic!("expected RecordOuting, got {other:?}"),
        }
    }

    #[test]
    fn rejects_invalid_json_output() {
        assert!(parse_action_plan("这里没有 JSON").is_err());
        assert!(parse_action_plan("{\"actions\": [{\"type\": \"unknown_kind\"}]}").is_err());
    }

    #[test]
    fn formats_chronological_timeline_in_shanghai_tz() {
        // 2026-12-28 09:15:00 UTC == 17:15 Asia/Shanghai
        let ts = chrono::DateTime::parse_from_rfc3339("2026-12-28T09:15:00Z")
            .unwrap()
            .timestamp();
        let msgs = vec![
            InboxMessage {
                id: "1".to_string(),
                batch_id: "b1".to_string(),
                chat_id: 1,
                tg_user_id: 1,
                tg_message_id: 10,
                text: Some("买菜小票".to_string()),
                orig_image_path: Some("/tmp/o1.jpg".to_string()),
                vision_image_path: Some("/tmp/v1.jpg".to_string()),
                img_label: Some("img#1".to_string()),
                raw_media_path: None,
                video_path: None,
                media_kind: Some("image".to_string()),
                media_group_id: None,
                received_at: ts,
            },
            InboxMessage {
                id: "2".to_string(),
                batch_id: "b1".to_string(),
                chat_id: 1,
                tg_user_id: 1,
                tg_message_id: 11,
                text: Some("晚上吃红烧肉".to_string()),
                orig_image_path: None,
                vision_image_path: None,
                img_label: None,
                raw_media_path: None,
                video_path: None,
                media_kind: None,
                media_group_id: None,
                received_at: ts + 120,
            },
        ];

        let timeline = format_batch_timeline(&msgs, chrono_tz::Asia::Shanghai);
        assert!(timeline.contains("[17:15] 图片 [img#1] 附文字：买菜小票"));
        assert!(timeline.contains("[17:17] 文字：晚上吃红烧肉"));
    }
}
