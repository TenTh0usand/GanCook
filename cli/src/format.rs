use serde_json::Value;

fn s<'a>(val: &'a Value, key: &str) -> &'a str {
    val.get(key).and_then(Value::as_str).unwrap_or("")
}

fn s_opt<'a>(val: &'a Value, key: &str) -> Option<&'a str> {
    val.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
}

fn i64_opt(val: &Value, key: &str) -> Option<i64> {
    val.get(key).and_then(Value::as_i64)
}

fn u64_or(val: &Value, key: &str, default: u64) -> u64 {
    val.get(key).and_then(Value::as_u64).unwrap_or(default)
}

fn b_or(val: &Value, key: &str, default: bool) -> bool {
    val.get(key).and_then(Value::as_bool).unwrap_or(default)
}

pub fn format_cents(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}¥{}.{:02}", abs / 100, abs % 100)
}

pub fn format_score_x10(score_x10: i64) -> String {
    format!("{:.1}", (score_x10 as f64) / 10.0)
}

pub fn format_login(ctx: &Value, url: &str, masked_token: &str, config_path: &str) -> String {
    let user_name = ctx
        .get("user")
        .and_then(|u| s_opt(u, "name"))
        .unwrap_or("unknown");
    let is_admin = ctx
        .get("user")
        .map(|u| b_or(u, "isAdmin", false))
        .unwrap_or(false);
    let role = if is_admin { "admin" } else { "member" };
    let family = s_opt(ctx, "familyName").unwrap_or("GanCook");

    format!(
        "Logged in as {user_name} ({role}) @ {family}\nURL:    {url}\nToken:  {masked_token}\nSaved:  {config_path}"
    )
}

pub fn format_whoami(ctx: &Value, url: &str, masked_token: &str) -> String {
    let user = ctx.get("user").unwrap_or(&Value::Null);
    let name = s_opt(user, "name").unwrap_or("unknown");
    let uid = s_opt(user, "id").unwrap_or("-");
    let role = if b_or(user, "isAdmin", false) {
        "admin"
    } else {
        "member"
    };
    let family = s_opt(ctx, "familyName").unwrap_or("-");
    let tz = s_opt(ctx, "timezone").unwrap_or("-");
    let today = s_opt(ctx, "today").unwrap_or("-");
    let version = s_opt(ctx, "version").unwrap_or("-");

    format!(
        "User:     {name} ({role}, id: {uid})\nFamily:   {family}\nServer:   {url} (v{version})\nToken:    {masked_token}\nToday:    {today} ({tz})"
    )
}

pub fn format_context(ctx: &Value) -> String {
    let mut lines = Vec::new();
    let family = s_opt(ctx, "familyName").unwrap_or("GanCook");
    let today = s_opt(ctx, "today").unwrap_or("-");
    let tz = s_opt(ctx, "timezone").unwrap_or("-");
    let slot = s_opt(ctx, "guessedSlot").unwrap_or("-");
    let user_name = ctx
        .get("user")
        .and_then(|u| s_opt(u, "name"))
        .unwrap_or("-");

    lines.push(format!(
        "{family}  |  today: {today} ({tz})  |  slot: {slot}  |  user: {user_name}"
    ));

    let meals = ctx
        .get("meals")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    lines.push(format!("\nMeals ({}):", meals.len()));
    if meals.is_empty() {
        lines.push("  (none)".to_string());
    } else {
        for m in meals {
            let date = s(m, "date");
            let mtype = s(m, "mealType");
            let status = s(m, "status");
            let kind = s(m, "kind");
            let id = s(m, "id");
            let title = s_opt(m, "title").unwrap_or("-");
            let ordered: Vec<&str> = m
                .get("orderedDishNames")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let dishes_str = if ordered.is_empty() {
                String::new()
            } else {
                format!("  dishes=[{}]", ordered.join(", "))
            };
            lines.push(format!(
                "  {date} {mtype:<9} [{status}/{kind}] {title}  id={id}{dishes_str}"
            ));
        }
    }

    let cats = ctx
        .get("categories")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let dishes = ctx
        .get("dishes")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let pinned_names: Vec<&str> = dishes
        .iter()
        .filter(|d| b_or(d, "pinned", false))
        .filter_map(|d| s_opt(d, "name"))
        .take(8)
        .collect();
    lines.push(format!("\nMenu: {} categories, {} dishes", cats, dishes.len()));
    if !pinned_names.is_empty() {
        lines.push(format!("  Pinned: {}", pinned_names.join(", ")));
    }

    if let Some(ingredients) = ctx.get("recentIngredients").and_then(Value::as_array) {
        let names: Vec<&str> = ingredients.iter().filter_map(Value::as_str).take(15).collect();
        if !names.is_empty() {
            lines.push(format!("\nRecent ingredients: {}", names.join(", ")));
        }
    }

    if let Some(venues) = ctx.get("recentVenues").and_then(Value::as_array) {
        let names: Vec<&str> = venues.iter().filter_map(Value::as_str).take(10).collect();
        if !names.is_empty() {
            lines.push(format!("Recent venues: {}", names.join(", ")));
        }
    }

    lines.join("\n")
}

pub fn format_meals_list(val: &Value) -> String {
    let today = s_opt(val, "today").unwrap_or("-");
    let meals = val
        .get("meals")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let mut lines = vec![format!("Meals (today: {today}, count: {}):", meals.len())];
    if meals.is_empty() {
        lines.push("  (no meals matched)".to_string());
        return lines.join("\n");
    }

    for m in meals {
        let id = s(m, "id");
        let date = s(m, "date");
        let mtype = s(m, "mealType");
        let status = s(m, "status");
        let kind = s(m, "kind");
        let label = s_opt(m, "title")
            .or_else(|| s_opt(m, "venueName"))
            .unwrap_or("-");
        let orders = u64_or(m, "orderCount", 0);
        let photos = u64_or(m, "photoCount", 0);
        let score = i64_opt(m, "avgScoreX10")
            .map(|x| format!("  ★{}", format_score_x10(x)))
            .unwrap_or_default();
        let cost = i64_opt(m, "totalCents")
            .map(|c| format!("  {}", format_cents(c)))
            .unwrap_or_default();
        lines.push(format!(
            "  {date} {mtype:<9} [{status:<9}/{kind:<4}] {label}  orders={orders} photos={photos}{score}{cost}  id={id}"
        ));
    }

    lines.join("\n")
}

pub fn format_meal_detail(val: &Value) -> String {
    let meal = val.get("meal").unwrap_or(&Value::Null);
    let mut lines = Vec::new();
    let id = s(meal, "id");
    let date = s(meal, "date");
    let mtype = s(meal, "mealType");
    let status = s(meal, "status");
    let kind = s(meal, "kind");
    let title = s_opt(meal, "title").unwrap_or("(untitled)");

    lines.push(format!("Meal {id}"));
    lines.push(format!("  {date} {mtype} | {title} | status={status} kind={kind}"));

    if kind == "out" {
        let venue = s_opt(meal, "venueName").unwrap_or("-");
        let cat = s_opt(meal, "outCategory").unwrap_or("-");
        let total = i64_opt(meal, "totalCents")
            .map(format_cents)
            .unwrap_or_else(|| "-".to_string());
        let paid = i64_opt(meal, "paidCents")
            .map(format_cents)
            .unwrap_or_else(|| "-".to_string());
        let hc = i64_opt(meal, "headcount")
            .map(|n| n.to_string())
            .unwrap_or_else(|| "-".to_string());
        lines.push(format!(
            "  Outing: venue={venue} category={cat} total={total} paid={paid} headcount={hc}"
        ));
    }

    if let Some(orders) = val.get("orders").and_then(Value::as_array) {
        lines.push(format!("\nOrders ({}):", orders.len()));
        if orders.is_empty() {
            lines.push("  (none)".to_string());
        } else {
            for o in orders {
                let dname = s(o, "dishName");
                let did = s(o, "dishId");
                let users: Vec<&str> = o
                    .get("users")
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(|u| s_opt(u, "name")).collect())
                    .unwrap_or_default();
                lines.push(format!("  - {dname} ({})  dishId={did}", users.join(", ")));
            }
        }
    }

    if let Some(roles) = val.get("roles") {
        let role_names = |k: &str| -> String {
            let names: Vec<&str> = roles
                .get(k)
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(|u| s_opt(u, "name")).collect())
                .unwrap_or_default();
            if names.is_empty() {
                "-".to_string()
            } else {
                names.join(", ")
            }
        };
        lines.push(format!(
            "\nRoles: prep=[{}]  cook=[{}]  clean=[{}]",
            role_names("prep"),
            role_names("cook"),
            role_names("clean")
        ));
    }

    let photo_count = val
        .get("photos")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let review_count = val
        .get("reviews")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let avg = i64_opt(meal, "avgScoreX10")
        .map(|x| format!(" (avg ★{})", format_score_x10(x)))
        .unwrap_or_default();
    lines.push(format!("Photos: {photo_count}  |  Reviews: {review_count}{avg}"));

    if let Some(reviews) = val.get("reviews").and_then(Value::as_array) {
        for r in reviews {
            let uname = s_opt(r, "userName").unwrap_or("?");
            let score = i64_opt(r, "scoreX10")
                .map(format_score_x10)
                .unwrap_or_else(|| "-".to_string());
            let comment = s_opt(r, "comment").unwrap_or("");
            if comment.is_empty() {
                lines.push(format!("  - {uname}: ★{score}"));
            } else {
                lines.push(format!("  - {uname}: ★{score} — {comment}"));
            }
        }
    }

    lines.join("\n")
}

pub fn format_meal_created(val: &Value) -> String {
    let id = s(val, "id");
    let meal = val.get("meal").unwrap_or(&Value::Null);
    let date = s(meal, "date");
    let mtype = s(meal, "mealType");
    let title = s_opt(meal, "title").unwrap_or("(untitled)");
    format!("Created meal {id} ({date} {mtype} — {title})")
}

pub fn format_order_toggled(val: &Value, meal_id: &str) -> String {
    let ordered = b_or(val, "ordered", false);
    let dish_id = s(val, "dishId");
    if ordered {
        format!("Ordered dish {dish_id} in meal {meal_id}")
    } else {
        format!("Removed dish {dish_id} from meal {meal_id}")
    }
}

pub fn format_photo_uploaded(val: &Value, meal_id: &str) -> String {
    let photo = val.get("photo").unwrap_or(&Value::Null);
    let pid = s(photo, "id");
    let source = s_opt(photo, "source").unwrap_or("meal");
    let path = s(photo, "path");
    let w = i64_opt(photo, "width").unwrap_or(0);
    let h = i64_opt(photo, "height").unwrap_or(0);
    format!("Uploaded photo {pid} to meal {meal_id} (source={source}, {w}x{h}, path={path})")
}

pub fn format_prep_list(val: &Value) -> String {
    let date = s_opt(val, "date").unwrap_or("-");
    let day_spent = format_cents(i64_opt(val, "daySpentCents").unwrap_or(0));
    let week_spent = format_cents(i64_opt(val, "weekSpentCents").unwrap_or(0));
    let logs = val
        .get("logs")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut lines = vec![format!(
        "Prep ledger for {date}  |  day: {day_spent}  |  week: {week_spent}  |  logs: {}",
        logs.len()
    )];

    if logs.is_empty() {
        lines.push("  (no prep logs)".to_string());
        return lines.join("\n");
    }

    for log in logs {
        let id = s(log, "id");
        let slot = s(log, "slot");
        let who = log
            .get("user")
            .and_then(|u| s_opt(u, "name"))
            .unwrap_or("-");
        let note = s_opt(log, "note")
            .map(|n| format!(" — {n}"))
            .unwrap_or_default();
        lines.push(format!("  [{slot}] by {who} (id={id}){note}"));
        if let Some(items) = log.get("items").and_then(Value::as_array) {
            for item in items {
                let name = s(item, "name");
                let src = s_opt(item, "source").unwrap_or("bought");
                let qty = s_opt(item, "qty")
                    .map(|q| format!(" {q}"))
                    .unwrap_or_default();
                let price = i64_opt(item, "priceCents")
                    .map(|c| format!(" {}", format_cents(c)))
                    .unwrap_or_default();
                lines.push(format!("    - {name}{qty}{price} ({src})"));
            }
        }
    }

    lines.join("\n")
}

pub fn format_dishes_list(val: &Value) -> String {
    let categories = val
        .get("categories")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let dishes = val
        .get("dishes")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut lines = vec![format!(
        "Dishes (count: {}, categories: {categories}):",
        dishes.len()
    )];
    if dishes.is_empty() {
        lines.push("  (no dishes)".to_string());
        return lines.join("\n");
    }

    for d in dishes {
        let id = s(d, "id");
        let name = s(d, "name");
        let cat = s_opt(d, "category").unwrap_or("other");
        let status = s_opt(d, "status").unwrap_or("active");
        let cooks = u64_or(d, "cookTotal", 0);
        let pin = if b_or(d, "pinned", false) { "★ " } else { "" };
        let tags: Vec<&str> = d
            .get("tags")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let tags_str = if tags.is_empty() {
            String::new()
        } else {
            format!("  [{}]", tags.join(", "))
        };
        lines.push(format!(
            "  {pin}{name}  cat={cat} status={status} cooked={cooks}{tags_str}  id={id}"
        ));
    }

    lines.join("\n")
}

pub fn format_batch_import(val: &Value) -> String {
    let created = u64_or(val, "created", 0);
    let skipped = u64_or(val, "skipped", 0);
    format!("Batch import complete: created={created}, skipped={skipped}")
}

pub fn format_duty_toggled(val: &Value, date: &str, slot: &str, kind: &str) -> String {
    let active = b_or(val, "active", false);
    let state = if active { "active" } else { "cleared" };
    format!("Duty {kind} on {date} ({slot}): {state}")
}

pub fn format_stats(val: &Value) -> String {
    let today = s_opt(val, "today").unwrap_or("-");
    let weeks = u64_or(val, "weeks", 18);
    let members = val
        .get("members")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut lines = vec![format!(
        "Kitchen Stats (today: {today}, window: {weeks} weeks):"
    )];
    if members.is_empty() {
        lines.push("  (no members)".to_string());
        return lines.join("\n");
    }

    for m in members {
        let name = m
            .get("user")
            .and_then(|u| s_opt(u, "name"))
            .unwrap_or("-");
        let streak = u64_or(m, "streak", 0);
        let totals = m.get("totals").unwrap_or(&Value::Null);
        let prep = u64_or(totals, "prep", 0);
        let cook = u64_or(totals, "cook", 0);
        let order = u64_or(totals, "order", 0);
        let clean = u64_or(totals, "clean", 0);
        let all = u64_or(totals, "all", 0);
        lines.push(format!(
            "  {name}: total={all} (prep={prep}, cook={cook}, order={order}, clean={clean})  streak={streak}d"
        ));
    }

    lines.join("\n")
}
