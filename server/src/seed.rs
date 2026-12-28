use crate::auth::hash_pin;
use crate::db::{get_family_settings, seed_default_schedules, set_setting};
use crate::error::AppResult;
use crate::media::{process_meal_photo, process_standard_image};
use crate::routes::meals::sync_meal_cooks;
use crate::state::AppState;
use crate::storage::put_file;
use crate::time_util::{add_days, local_datetime_to_sec, now_sec, today_local};
use rusqlite::params;
use std::collections::HashMap;
use std::path::Path;
use uuid::Uuid;

struct DishSeed {
    name: &'static str,
    desc: &'static str,
    category: &'static str,
    subcategory: Option<&'static str>,
    tags: &'static [&'static str],
    pinned: bool,
    asset_prefix: Option<&'static str>,
}

const DEMO_DISHES: &[DishSeed] = &[
    DishSeed {
        name: "红烧肉",
        desc: "五花肉焯水煸油，冰糖炒糖色小火慢炖一小时，肥而不腻入口即化。",
        category: "meat",
        subcategory: Some("pork"),
        tags: &["硬菜", "下饭", "招牌"],
        pinned: true,
        asset_prefix: Some("braised_pork"),
    },
    DishSeed {
        name: "番茄炖牛腩",
        desc: "牛腩炖至软烂，番茄炒出浓郁红汤，配米饭能吃两大碗。",
        category: "meat",
        subcategory: Some("beef"),
        tags: &["硬菜", "酸甜", "冬日暖胃"],
        pinned: true,
        asset_prefix: Some("tomato_beef"),
    },
    DishSeed {
        name: "可乐鸡翅",
        desc: "鸡中翅划刀煎至金黄，姜片料酒去腥，可乐大火收汁。",
        category: "meat",
        subcategory: Some("poultry"),
        tags: &["快手", "孩子爱吃"],
        pinned: true,
        asset_prefix: Some("cola_chicken_wings"),
    },
    DishSeed {
        name: "清蒸鲈鱼",
        desc: "鲜活鲈鱼葱姜蒸 8 分钟，倒掉腥水淋热油与蒸鱼豉油。",
        category: "meat",
        subcategory: Some("seafood"),
        tags: &["清淡", "海鲜", "低脂"],
        pinned: true,
        asset_prefix: Some("steamed_sea_bass"),
    },
    DishSeed {
        name: "蒜蓉西兰花虾仁",
        desc: "鲜虾仁滑炒配焯水西兰花，蒜香浓郁清爽不油腻。",
        category: "meat",
        subcategory: Some("seafood"),
        tags: &["低脂", "快手", "健身"],
        pinned: true,
        asset_prefix: Some("garlic_broccoli_shrimp"),
    },
    DishSeed {
        name: "番茄炒蛋",
        desc: "蛋液加少许清水炒嫩，沙瓤番茄炒出汁水合炒。",
        category: "veg",
        subcategory: Some("egg"),
        tags: &["家常", "快手", "百搭"],
        pinned: true,
        asset_prefix: Some("tomato_scrambled_eggs"),
    },
    DishSeed {
        name: "麻婆豆腐",
        desc: "嫩豆腐盐水焯烫防碎，郫县豆瓣与花椒粉炒香勾薄芡。",
        category: "veg",
        subcategory: Some("tofu"),
        tags: &["麻辣", "下饭"],
        pinned: true,
        asset_prefix: Some("mapo_tofu"),
    },
    DishSeed {
        name: "香菇油菜",
        desc: "鲜香菇切片爆香，小油菜大火快炒保持翠绿脆嫩。",
        category: "veg",
        subcategory: Some("leafy"),
        tags: &["清淡", "快手", "时蔬"],
        pinned: true,
        asset_prefix: Some("shiitake_baby_bok_choy"),
    },
    DishSeed {
        name: "玉米胡萝卜排骨汤",
        desc: "肋排冷水焯净，甜玉米与胡萝卜慢煲 1.5 小时，清甜鲜美。",
        category: "soup",
        subcategory: None,
        tags: &["汤羹", "清甜", "养生"],
        pinned: true,
        asset_prefix: Some("corn_carrot_pork_rib_soup"),
    },
    DishSeed {
        name: "葱油拌面",
        desc: "小葱慢熬至焦香酥脆，老抽生抽白糖调汁拌碱水面。",
        category: "staple",
        subcategory: Some("noodle"),
        tags: &["主食", "宵夜", "快手"],
        pinned: true,
        asset_prefix: Some("shanghai_scallion_oil_noodles"),
    },
    DishSeed {
        name: "拍黄瓜",
        desc: "黄瓜拍碎腌出水，拌蒜末陈醋香油小米辣。",
        category: "cold",
        subcategory: None,
        tags: &["凉菜", "解腻", "快手"],
        pinned: true,
        asset_prefix: Some("smashed_cucumber_salad"),
    },
    DishSeed {
        name: "杨枝甘露",
        desc: "台农芒果打泥，配西米、红柚粒与冰镇椰浆淡奶。",
        category: "sweet",
        subcategory: None,
        tags: &["甜品", "解暑", "周末限定"],
        pinned: true,
        asset_prefix: Some("mango_pomelo_sago"),
    },
    DishSeed {
        name: "酸辣土豆丝",
        desc: "土豆切细丝泡去淀粉，干辣椒花椒呛锅猛火脆炒。",
        category: "veg",
        subcategory: Some("root"),
        tags: &["家常", "酸辣", "快手"],
        pinned: false,
        asset_prefix: None,
    },
    DishSeed {
        name: "黄金蛋炒饭",
        desc: "隔夜米饭裹蛋液，配火腿丁玉米青豆粒粒分明。",
        category: "staple",
        subcategory: Some("rice"),
        tags: &["主食", "清冰箱"],
        pinned: false,
        asset_prefix: None,
    },
    DishSeed {
        name: "鲜肉小馄饨",
        desc: "手工包制猪肉虾皮紫菜汤底，早餐夜宵皆宜。",
        category: "staple",
        subcategory: Some("pastry"),
        tags: &["早餐", "暖胃"],
        pinned: false,
        asset_prefix: None,
    },
    DishSeed {
        name: "菌菇老母鸡汤",
        desc: "茶树菇松茸配土鸡文火慢炖，金黄鲜香。",
        category: "soup",
        subcategory: None,
        tags: &["滋补", "周末"],
        pinned: false,
        asset_prefix: None,
    },
];

fn find_asset_file(dir: &Path, prefix: &str) -> Option<std::path::PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with(prefix)
            && (name.ends_with(".jpg") || name.ends_with(".jpeg") || name.ends_with(".png"))
        {
            return Some(e.path());
        }
    }
    None
}

/// Seed rich family demo data ONLY when `users` table is completely empty.
pub async fn seed_demo_if_empty(state: &AppState) -> AppResult<bool> {
    {
        let conn = state.db.get()?;
        let user_count: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?;
        if user_count > 0 {
            return Ok(false);
        }
    }

    tracing::info!("Seeding GanCook v2 demo family dataset (empty database detected)...");

    let pin_hash = hash_pin("123456")?;
    let now = now_sec();

    let dad_id = Uuid::new_v4().to_string();
    let mom_id = Uuid::new_v4().to_string();
    let kid_id = Uuid::new_v4().to_string();

    // Process real gourmet seed assets if present
    let mut dish_image_paths: HashMap<&'static str, String> = HashMap::new();
    let mut meal_photo_assets: Vec<(&'static str, Vec<u8>)> = Vec::new();
    if let Some(ref assets_dir) = state.config.seed_assets_dir {
        for d in DEMO_DISHES {
            if let Some(prefix) = d.asset_prefix {
                if let Some(file_path) = find_asset_file(assets_dir, prefix) {
                    if let Ok(raw) = std::fs::read(&file_path) {
                        if let Ok(webp) = process_standard_image(&raw) {
                            let fname = format!("{}.webp", Uuid::new_v4());
                            if let Ok(saved) =
                                put_file(state, "dishes", &fname, webp, "image/webp").await
                            {
                                dish_image_paths.insert(d.name, saved);
                            }
                        }
                        if meal_photo_assets.len() < 8 {
                            meal_photo_assets.push((d.name, raw));
                        }
                    }
                }
            }
        }
    }

    // Prepare meal photos through real meal photo pipeline (main + thumb WebP)
    let mut stored_meal_photos: Vec<(String, String, String, u32, u32)> = Vec::new();
    for (_label, raw) in &meal_photo_assets {
        if let Ok(proc_photo) = process_meal_photo(raw) {
            let pid = Uuid::new_v4().to_string();
            let main_name = format!("{pid}.webp");
            let thumb_name = format!("{pid}_t.webp");
            if let Ok(path) = put_file(state, "photos", &main_name, proc_photo.main_webp, "image/webp").await {
                if let Ok(thumb_path) =
                    put_file(state, "photos", &thumb_name, proc_photo.thumb_webp, "image/webp").await
                {
                    stored_meal_photos.push((
                        pid,
                        path,
                        thumb_path,
                        proc_photo.width,
                        proc_photo.height,
                    ));
                }
            }
        }
    }

    let mut conn = state.db.get()?;
    let settings = get_family_settings(&conn, &state.config.default_tz)?;
    let tz = settings.timezone;
    let today = today_local(&tz);
    let tomorrow = add_days(&today, 1).unwrap_or_else(|| today.clone());
    let yesterday = add_days(&today, -1).unwrap_or_else(|| today.clone());

    let tx = conn.transaction()?;

    // 1. Settings & Schedules
    set_setting(&tx, "familyName", "幸福干饭家")?;
    set_setting(&tx, "registrationOpen", "1")?;
    set_setting(&tx, "joinCode", "")?;
    seed_default_schedules(&tx)?;

    // 2. Members
    tx.execute(
        "INSERT INTO users (id, name, password_hash, avatar_path, is_admin, created_at)
         VALUES (?1, '老爸', ?2, NULL, 1, ?3)",
        params![dad_id, pin_hash, now - 35 * 86400],
    )?;
    tx.execute(
        "INSERT INTO users (id, name, password_hash, avatar_path, is_admin, created_at)
         VALUES (?1, '妈妈', ?2, NULL, 0, ?3)",
        params![mom_id, pin_hash, now - 34 * 86400],
    )?;
    tx.execute(
        "INSERT INTO users (id, name, password_hash, avatar_path, is_admin, created_at)
         VALUES (?1, '小明', ?2, NULL, 0, ?3)",
        params![kid_id, pin_hash, now - 33 * 86400],
    )?;

    // 3. Dishes
    let mut dish_ids: Vec<String> = Vec::new();
    for (idx, d) in DEMO_DISHES.iter().enumerate() {
        let did = Uuid::new_v4().to_string();
        let owner = match idx % 3 {
            0 => &dad_id,
            1 => &mom_id,
            _ => &kid_id,
        };
        let created_offset = if idx < 3 {
            // Recent dishes show "新" badge (<= 14 days)
            (idx as i64 + 2) * 86400
        } else {
            (20 + idx as i64) * 86400
        };
        let tags_json = serde_json::to_string(d.tags)?;
        let img = dish_image_paths.get(d.name).cloned();
        tx.execute(
            "INSERT INTO dishes (id, name, description, image_path, tags, status, category, subcategory, pinned, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9, ?10)",
            params![
                did,
                d.name,
                d.desc,
                img,
                tags_json,
                d.category,
                d.subcategory,
                i64::from(d.pinned),
                owner,
                now - created_offset
            ],
        )?;
        dish_ids.push(did);
    }

    // 4. Seasonal Features (2 posters)
    if dish_ids.len() >= 12 {
        tx.execute(
            "INSERT INTO menu_features (id, dish_id, title, poster_path, start_date, end_date, sort, created_at)
             VALUES (?1, ?2, '招牌硬菜', NULL, NULL, NULL, 1, ?3)",
            params![Uuid::new_v4().to_string(), dish_ids[0], now - 10 * 86400],
        )?;
        tx.execute(
            "INSERT INTO menu_features (id, dish_id, title, poster_path, start_date, end_date, sort, created_at)
             VALUES (?1, ?2, '暖胃靓汤', NULL, NULL, NULL, 2, ?3)",
            params![Uuid::new_v4().to_string(), dish_ids[8], now - 9 * 86400],
        )?;
    }

    // 5. Venues for Outings
    let v_hotpot = Uuid::new_v4().to_string();
    let v_bistro = Uuid::new_v4().to_string();
    let v_tea = Uuid::new_v4().to_string();
    let v_beef = Uuid::new_v4().to_string();
    for (vid, vname, days_ago) in [
        (&v_hotpot, "海底捞火锅", 18),
        (&v_bistro, "外婆家", 12),
        (&v_tea, "喜茶", 7),
        (&v_beef, "潮汕鲜牛肉火锅", 3),
    ] {
        tx.execute(
            "INSERT INTO venues (id, name, created_at) VALUES (?1, ?2, ?3)",
            params![vid, vname, now - days_ago * 86400],
        )?;
    }

    // 6. Upcoming Meals (Tomorrow Lunch & Dinner in `ordering`, safe from scheduler auto-done!)
    let tmr_lunch_id = Uuid::new_v4().to_string();
    let tmr_lunch_dining = local_datetime_to_sec(&tomorrow, "12:00", &tz)?;
    let tmr_lunch_deadline = local_datetime_to_sec(&tomorrow, "14:30", &tz)?;
    tx.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_by, created_at)
         VALUES (?1, '明日午餐', 'lunch', ?2, ?3, ?4, 'ordering', 0, 'home', ?5, ?6)",
        params![tmr_lunch_id, tomorrow, tmr_lunch_dining, tmr_lunch_deadline, dad_id, now - 1800],
    )?;
    // Pre-order 3 dishes & claim cook
    for (d_idx, uid) in [(3, &mom_id), (5, &kid_id), (7, &dad_id)] {
        tx.execute(
            "INSERT OR IGNORE INTO orders (id, meal_id, dish_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), tmr_lunch_id, dish_ids[d_idx], uid, now - 900],
        )?;
    }
    tx.execute(
        "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
         VALUES (?1, ?2, ?3, 'lunch', 'cook', ?4, 'meal', ?5)",
        params![Uuid::new_v4().to_string(), mom_id, tomorrow, tmr_lunch_id, now - 900],
    )?;
    sync_meal_cooks(&tx, &tomorrow, "lunch")?;

    let tmr_dinner_id = Uuid::new_v4().to_string();
    let tmr_dinner_dining = local_datetime_to_sec(&tomorrow, "18:30", &tz)?;
    let tmr_dinner_deadline = local_datetime_to_sec(&tomorrow, "21:30", &tz)?;
    tx.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_by, created_at)
         VALUES (?1, '周末家宴', 'dinner', ?2, ?3, ?4, 'ordering', 0, 'home', ?5, ?6)",
        params![tmr_dinner_id, tomorrow, tmr_dinner_dining, tmr_dinner_deadline, mom_id, now - 1200],
    )?;
    for (d_idx, uid) in [(0, &dad_id), (1, &kid_id), (8, &mom_id), (11, &kid_id)] {
        tx.execute(
            "INSERT OR IGNORE INTO orders (id, meal_id, dish_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), tmr_dinner_id, dish_ids[d_idx], uid, now - 600],
        )?;
    }
    for uid in [&dad_id, &mom_id] {
        tx.execute(
            "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
             VALUES (?1, ?2, ?3, 'dinner', 'cook', ?4, 'meal', ?5)",
            params![Uuid::new_v4().to_string(), uid, tomorrow, tmr_dinner_id, now - 600],
        )?;
    }
    sync_meal_cooks(&tx, &tomorrow, "dinner")?;

    // 7. Today Lunch (`done` home meal with multi-cook, 3 photos, cover voting, dual simple + 6-axis sci reviews!)
    let today_lunch_id = Uuid::new_v4().to_string();
    let today_lunch_dining = local_datetime_to_sec(&today, "12:00", &tz)?;
    let today_lunch_deadline = local_datetime_to_sec(&today, "14:30", &tz)?;
    tx.execute(
        "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_by, created_at)
         VALUES (?1, '今日家常午饭', 'lunch', ?2, ?3, ?4, 'done', 0, 'home', ?5, ?6)",
        params![today_lunch_id, today, today_lunch_dining, today_lunch_deadline, dad_id, now - 14400],
    )?;
    for (d_idx, uid) in [(0, &kid_id), (4, &mom_id), (5, &dad_id), (8, &mom_id)] {
        tx.execute(
            "INSERT OR IGNORE INTO orders (id, meal_id, dish_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), today_lunch_id, dish_ids[d_idx], uid, now - 12000],
        )?;
    }
    // Multi-role duties today
    for (uid, kind) in [
        (&mom_id, "prep"),
        (&dad_id, "cook"),
        (&mom_id, "cook"),
        (&kid_id, "clean"),
    ] {
        tx.execute(
            "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
             VALUES (?1, ?2, ?3, 'lunch', ?4, ?5, 'meal', ?6)",
            params![Uuid::new_v4().to_string(), uid, today, kind, today_lunch_id, now - 10800],
        )?;
    }
    sync_meal_cooks(&tx, &today, "lunch")?;

    // Attach first 3 stored gourmet photos to today's lunch + cast cover votes!
    if stored_meal_photos.len() >= 3 {
        let p0 = &stored_meal_photos[0];
        let p1 = &stored_meal_photos[1];
        let p2 = &stored_meal_photos[2];
        for (i, (pid, path, thumb, w, h)) in [p0, p1, p2].iter().enumerate() {
            let uploader = match i {
                0 => &dad_id,
                1 => &mom_id,
                _ => &kid_id,
            };
            tx.execute(
                "INSERT INTO meal_photos (id, meal_id, user_id, source, path, thumb_path, width, height, created_at)
                 VALUES (?1, ?2, ?3, 'meal', ?4, ?5, ?6, ?7, ?8)",
                params![pid, today_lunch_id, uploader, path, thumb, *w as i64, *h as i64, now - 7200 + (i as i64) * 60],
            )?;
        }
        // Dad & Kid vote for p0, Mom votes for p1 -> p0 wins cover with 2 votes
        tx.execute(
            "INSERT INTO meal_photo_votes (meal_id, user_id, photo_id, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![today_lunch_id, dad_id, p0.0, now - 6000],
        )?;
        tx.execute(
            "INSERT INTO meal_photo_votes (meal_id, user_id, photo_id, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![today_lunch_id, kid_id, p0.0, now - 5900],
        )?;
        tx.execute(
            "INSERT INTO meal_photo_votes (meal_id, user_id, photo_id, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![today_lunch_id, mom_id, p1.0, now - 5800],
        )?;
    }

    // Dual reviews on today's lunch: Dad (sci 6-axis) + Mom (simple 4.5) + Kid (sci 6-axis)
    tx.execute(
        "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
         VALUES (?1, ?2, ?3, 5, '红烧肉火候太绝了，排骨汤也清甜！', 48, 'sci', '{\"taste\":50,\"texture\":48,\"look\":47,\"portion\":48,\"value\":48,\"experience\":48}', ?4)",
        params![Uuid::new_v4().to_string(), today_lunch_id, dad_id, now - 5400],
    )?;
    tx.execute(
        "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
         VALUES (?1, ?2, ?3, 5, '一家人合作做饭最香～', 45, 'simple', NULL, ?4)",
        params![Uuid::new_v4().to_string(), today_lunch_id, mom_id, now - 5300],
    )?;
    tx.execute(
        "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
         VALUES (?1, ?2, ?3, 5, '光盘行动满分！', 47, 'sci', '{\"taste\":48,\"texture\":46,\"look\":45,\"portion\":50,\"value\":45,\"experience\":48}', ?4)",
        params![Uuid::new_v4().to_string(), today_lunch_id, kid_id, now - 5200],
    )?;

    // 8. Historical Meals spanning past 28 days (11 home + 4 outings = 18 total meals!)
    let home_history: &[(i64, &str, &str, &[usize], i64)] = &[
        (-1, "dinner", "周中快手晚餐", &[2, 6, 7], 46),
        (-2, "lunch", "番茄牛腩大餐", &[1, 5, 10], 49),
        (-4, "dinner", "清蒸鲈鱼晚餐", &[3, 7, 12], 45),
        (-5, "lunch", "周日家常菜", &[0, 4, 8], 48),
        (-6, "dinner", "面条之夜", &[9, 10, 5], 44),
        (-9, "dinner", "麻辣下饭局", &[6, 2, 12], 47),
        (-11, "lunch", "周末煲汤日", &[8, 0, 7], 46),
        (-14, "dinner", "清冰箱炒饭", &[13, 5, 10], 42),
        (-17, "dinner", "海鲜大餐", &[3, 4, 15], 49),
        (-21, "lunch", "经典三菜一汤", &[0, 1, 5, 8], 48),
        (-25, "dinner", "暖胃小馄饨", &[14, 10, 6], 45),
    ];

    let mut photo_cursor = 3usize;
    for (idx, (day_off, slot, title, d_indices, avg_score)) in home_history.iter().enumerate() {
        let mdate = add_days(&today, *day_off).unwrap_or_else(|| today.clone());
        let hhmm = if *slot == "lunch" { "12:00" } else { "18:30" };
        let dl = if *slot == "lunch" { "14:30" } else { "21:30" };
        let d_sec = local_datetime_to_sec(&mdate, hhmm, &tz)?;
        let dl_sec = local_datetime_to_sec(&mdate, dl, &tz)?;
        let mid = Uuid::new_v4().to_string();
        let creator = if idx % 2 == 0 { &dad_id } else { &mom_id };
        tx.execute(
            "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'done', 0, 'home', ?7, ?8)",
            params![mid, title, slot, mdate, d_sec, dl_sec, creator, d_sec - 7200],
        )?;

        for (oi, &d_idx) in d_indices.iter().enumerate() {
            let uid = match (idx + oi) % 3 {
                0 => &dad_id,
                1 => &mom_id,
                _ => &kid_id,
            };
            tx.execute(
                "INSERT OR IGNORE INTO orders (id, meal_id, dish_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![Uuid::new_v4().to_string(), mid, dish_ids[d_idx], uid, d_sec - 3600],
            )?;
        }

        let cook = if idx % 2 == 0 { &dad_id } else { &mom_id };
        let prep = if idx % 2 == 0 { &mom_id } else { &dad_id };
        let clean = match idx % 3 {
            0 => &kid_id,
            1 => &dad_id,
            _ => &mom_id,
        };
        for (uid, kind) in [(cook, "cook"), (prep, "prep"), (clean, "clean")] {
            tx.execute(
                "INSERT OR IGNORE INTO meal_roles (id, user_id, date, slot, kind, meal_id, source, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'meal', ?7)",
                params![Uuid::new_v4().to_string(), uid, mdate, slot, kind, mid, d_sec - 1800],
            )?;
        }
        sync_meal_cooks(&tx, &mdate, slot)?;

        // Add review
        let rating = ((*avg_score as f64) / 10.0).round().clamp(1.0, 5.0) as i64;
        tx.execute(
            "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
             VALUES (?1, ?2, ?3, ?4, '好吃，下次还点！', ?5, 'simple', NULL, ?6)",
            params![Uuid::new_v4().to_string(), mid, kid_id, rating, avg_score, d_sec + 3600],
        )?;

        // Attach a gourmet photo to the first few historical meals too
        if photo_cursor < stored_meal_photos.len() {
            let (pid, path, thumb, w, h) = &stored_meal_photos[photo_cursor];
            photo_cursor += 1;
            tx.execute(
                "INSERT INTO meal_photos (id, meal_id, user_id, source, path, thumb_path, width, height, created_at)
                 VALUES (?1, ?2, ?3, 'meal', ?4, ?5, ?6, ?7, ?8)",
                params![pid, mid, cook, path, thumb, *w as i64, *h as i64, d_sec + 1800],
            )?;
        }
    }

    // 4 Outing Meals (with venues, spend, headcount, paid, companions!)
    let outings: &[(i64, &str, &str, &str, &str, i64, i64, i64)] = &[
        (-3, "dinner", "潮汕牛肉火锅聚餐", "meal", &v_beef, 36800, 3, 36800),
        (-7, "snack", "周末下午茶", "drink", &v_tea, 8600, 3, 8600),
        (-12, "lunch", "逛街吃外婆家", "meal", &v_bistro, 21500, 3, 21500),
        (-18, "dinner", "庆祝小考海底捞", "meal", &v_hotpot, 45600, 4, 34000),
    ];
    for (day_off, slot, title, out_cat, vid, total_c, headcount, paid_c) in outings {
        let mdate = add_days(&today, *day_off).unwrap_or_else(|| today.clone());
        let hhmm = if *slot == "lunch" {
            "12:30"
        } else if *slot == "snack" {
            "15:30"
        } else {
            "18:30"
        };
        let d_sec = local_datetime_to_sec(&mdate, hhmm, &tz)?;
        let mid = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO meals (id, title, meal_type, date, dining_time, order_deadline, status, is_auto, kind, out_category, venue_id, total_cents, headcount, paid_cents, created_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'done', 0, 'out', ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                mid, title, slot, mdate, d_sec, d_sec, out_cat, vid, total_c, headcount, paid_c,
                mom_id, d_sec - 3600
            ],
        )?;
        for uid in [&dad_id, &mom_id, &kid_id] {
            tx.execute(
                "INSERT OR IGNORE INTO meal_companions (meal_id, user_id) VALUES (?1, ?2)",
                params![mid, uid],
            )?;
        }
        tx.execute(
            "INSERT INTO reviews (id, meal_id, user_id, rating, comment, score_x10, mode, dims, created_at)
             VALUES (?1, ?2, ?3, 5, '外出改善伙食超开心！', 46, 'simple', NULL, ?4)",
            params![Uuid::new_v4().to_string(), mid, dad_id, d_sec + 5400],
        )?;
    }

    // 9. Prep Logs (Today & Yesterday)
    let prep_today_id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO prep_logs (id, user_id, date, slot, meal_id, note, image_path, created_at)
         VALUES (?1, ?2, ?3, 'lunch', ?4, '早市买的新鲜五花肉和肋排，排骨已冷水泡出血水。', NULL, ?5)",
        params![prep_today_id, mom_id, today, today_lunch_id, now - 18000],
    )?;
    for (idx, (iname, src, qty, cents)) in [
        ("五花肉", "bought", "1.2斤", Some(2850_i64)),
        ("猪肋排", "bought", "1.5斤", Some(4200)),
        ("鲜虾仁", "bought", "250g", Some(3200)),
        ("甜玉米", "bought", "2根", Some(800)),
        ("番茄", "fridge", "3个", None),
    ]
    .iter()
    .enumerate()
    {
        tx.execute(
            "INSERT INTO prep_items (id, log_id, name, source, qty, price_cents, sort)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![Uuid::new_v4().to_string(), prep_today_id, iname, src, qty, cents, idx as i64],
        )?;
    }

    let prep_yest_id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO prep_logs (id, user_id, date, slot, meal_id, note, image_path, created_at)
         VALUES (?1, ?2, ?3, 'dinner', NULL, '鸡翅提前划刀加姜片腌制半小时。', NULL, ?4)",
        params![prep_yest_id, dad_id, yesterday, now - 86400],
    )?;
    for (idx, (iname, src, qty, cents)) in [
        ("鸡中翅", "bought", "12个", Some(3400_i64)),
        ("嫩豆腐", "bought", "1盒", Some(450)),
        ("小油菜", "bought", "1把", Some(500)),
    ]
    .iter()
    .enumerate()
    {
        tx.execute(
            "INSERT INTO prep_items (id, log_id, name, source, qty, price_cents, sort)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![Uuid::new_v4().to_string(), prep_yest_id, iname, src, qty, cents, idx as i64],
        )?;
    }

    // 10. Manual Cook Logs so dishes have rich history
    for (i, d_idx) in [0usize, 1, 2, 5, 8, 9].iter().enumerate() {
        let ldate = add_days(&today, -(i as i64 * 4 + 3)).unwrap_or_else(|| today.clone());
        tx.execute(
            "INSERT INTO dish_cook_logs (id, dish_id, user_id, date, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                Uuid::new_v4().to_string(),
                dish_ids[*d_idx],
                dad_id,
                ldate,
                now - (i as i64 * 4 + 3) * 86400
            ],
        )?;
    }

    tx.commit()?;
    tracing::info!(
        dishes = dish_ids.len(),
        photos = stored_meal_photos.len(),
        "Demo family dataset seeded (users: 老爸/妈妈/小明, PIN: 123456)"
    );
    Ok(true)
}
