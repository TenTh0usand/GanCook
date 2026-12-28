use crate::error::{AppError, AppResult};
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;

/// Midnight rollover boundary: 00:00–01:59 still belong to the previous business day.
pub const DAY_ROLLOVER_HOUR: u32 = 2;

pub const MEAL_TYPES: [&str; 5] = ["breakfast", "lunch", "snack", "dinner", "late"];
pub const DUTY_KINDS: [&str; 3] = ["prep", "cook", "clean"];
pub const CONTRIB_KINDS: [&str; 4] = ["prep", "cook", "order", "clean"];
pub const OUT_CATEGORIES: [&str; 4] = ["meal", "drink", "dessert", "snack"];
pub const SCORE_DIMS: [&str; 6] = [
    "taste",
    "texture",
    "look",
    "portion",
    "value",
    "experience",
];

pub fn is_valid_meal_type(s: &str) -> bool {
    MEAL_TYPES.contains(&s)
}

pub fn is_valid_duty_kind(s: &str) -> bool {
    DUTY_KINDS.contains(&s)
}

pub fn meal_type_order(s: &str) -> usize {
    MEAL_TYPES.iter().position(|&x| x == s).unwrap_or(99)
}

pub fn parse_tz(tz_str: &str) -> Tz {
    tz_str
        .trim()
        .parse::<Tz>()
        .unwrap_or(chrono_tz::Asia::Shanghai)
}

pub fn now_sec() -> i64 {
    Utc::now().timestamp()
}

/// Current business date (`YYYY-MM-DD`) in family timezone, rolling over at 02:00 AM.
pub fn today_local(tz_str: &str) -> String {
    today_local_at(now_sec(), tz_str)
}

pub fn today_local_at(unix_sec: i64, tz_str: &str) -> String {
    let tz = parse_tz(tz_str);
    let dt = chrono::DateTime::from_timestamp(unix_sec, 0)
        .unwrap_or_else(Utc::now)
        .with_timezone(&tz)
        - Duration::hours(DAY_ROLLOVER_HOUR as i64);
    dt.format("%Y-%m-%d").to_string()
}

/// Natural calendar date (`YYYY-MM-DD`) for a Unix timestamp in family timezone.
pub fn unix_to_local_date(unix_sec: i64, tz_str: &str) -> String {
    let tz = parse_tz(tz_str);
    let dt = chrono::DateTime::from_timestamp(unix_sec, 0)
        .unwrap_or_else(Utc::now)
        .with_timezone(&tz);
    dt.format("%Y-%m-%d").to_string()
}

pub fn is_valid_date(s: &str) -> bool {
    s.len() == 10 && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

pub fn parse_hhmm(s: &str) -> Option<(u32, u32)> {
    let bytes = s.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return None;
    }
    let h: u32 = s[0..2].parse().ok()?;
    let m: u32 = s[3..5].parse().ok()?;
    if h < 24 && m < 60 {
        Some((h, m))
    } else {
        None
    }
}

/// Convert family-timezone `(YYYY-MM-DD, HH:MM)` to Unix seconds.
/// Hours `00:00..=01:59` are treated as the following calendar morning of that business day.
pub fn local_datetime_to_sec(date: &str, hhmm: &str, tz_str: &str) -> AppResult<i64> {
    let base_date = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| AppError::bad_request("INVALID_DATE", "Date must be YYYY-MM-DD"))?;
    let (h, m) = parse_hhmm(hhmm)
        .ok_or_else(|| AppError::bad_request("INVALID_TIME", "Time must be HH:MM"))?;
    let adj_date = if h < DAY_ROLLOVER_HOUR {
        base_date + Duration::days(1)
    } else {
        base_date
    };
    let time = NaiveTime::from_hms_opt(h, m, 0)
        .ok_or_else(|| AppError::bad_request("INVALID_TIME", "Invalid time"))?;
    let naive = NaiveDateTime::new(adj_date, time);
    let tz = parse_tz(tz_str);
    let dt = tz
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| tz.from_local_datetime(&naive).latest())
        .ok_or_else(|| AppError::bad_request("INVALID_TIME", "Ambiguous local time"))?;
    Ok(dt.timestamp())
}

pub fn add_days(date: &str, delta: i64) -> Option<String> {
    let d = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some((d + Duration::days(delta)).format("%Y-%m-%d").to_string())
}

/// Day of week matching JS `Date.getDay()`: 0 = Sunday, 1 = Monday, ..., 6 = Saturday.
pub fn weekday_sunday0(date: &str) -> Option<u32> {
    let d = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some(d.weekday().num_days_from_sunday())
}

/// Monday (`YYYY-MM-DD`) of the ISO week containing `date`.
pub fn monday_of_week(date: &str) -> Option<String> {
    let d = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    let offset = d.weekday().num_days_from_monday() as i64;
    Some((d - Duration::days(offset)).format("%Y-%m-%d").to_string())
}

pub fn default_deadline_for_meal_type(meal_type: &str) -> &'static str {
    match meal_type {
        "breakfast" => "10:30",
        "lunch" => "14:30",
        "snack" => "17:30",
        "dinner" => "21:30",
        "late" => "01:30",
        _ => "21:30",
    }
}

pub fn meal_type_search_labels(meal_type: &str) -> &'static [&'static str] {
    match meal_type {
        "breakfast" => &["breakfast", "早餐", "早饭"],
        "lunch" => &["lunch", "午餐", "午饭", "中饭"],
        "snack" => &["snack", "加餐", "下午茶", "点心"],
        "dinner" => &["dinner", "晚餐", "晚饭"],
        "late" => &["late", "夜宵", "宵夜"],
        _ => &[],
    }
}

/// Guess the most likely meal slot for a given Unix timestamp in family timezone.
pub fn guess_meal_slot(unix_sec: i64, tz_str: &str) -> &'static str {
    let tz = parse_tz(tz_str);
    let dt = chrono::DateTime::from_timestamp(unix_sec, 0)
        .unwrap_or_else(Utc::now)
        .with_timezone(&tz);
    let mins = dt.hour() * 60 + dt.minute();
    if (5 * 60..10 * 60 + 30).contains(&mins) {
        "breakfast"
    } else if (10 * 60 + 30..14 * 60 + 30).contains(&mins) {
        "lunch"
    } else if (14 * 60 + 30..17 * 60).contains(&mins) {
        "snack"
    } else if (17 * 60..21 * 60 + 30).contains(&mins) {
        "dinner"
    } else {
        "late"
    }
}
