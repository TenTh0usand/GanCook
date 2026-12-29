use crate::error::CliError;
use serde_json::Value;
use std::fs;
use std::io::{self, Read};
use std::path::Path;

pub fn validate_date(s: &str) -> Result<String, CliError> {
    let trimmed = s.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return Err(CliError::Input(format!(
            "Invalid date '{trimmed}': expected YYYY-MM-DD"
        )));
    }
    let year: u32 = trimmed[0..4]
        .parse()
        .map_err(|_| CliError::Input(format!("Invalid year in date '{trimmed}'")))?;
    let month: u32 = trimmed[5..7]
        .parse()
        .map_err(|_| CliError::Input(format!("Invalid month in date '{trimmed}'")))?;
    let day: u32 = trimmed[8..10]
        .parse()
        .map_err(|_| CliError::Input(format!("Invalid day in date '{trimmed}'")))?;
    if !(1970..=2100).contains(&year) || !(1..=12).contains(&month) {
        return Err(CliError::Input(format!(
            "Invalid calendar date '{trimmed}': expected YYYY-MM-DD"
        )));
    }
    let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let max_day = match month {
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap {
                29
            } else {
                28
            }
        }
        _ => 31,
    };
    if day < 1 || day > max_day {
        return Err(CliError::Input(format!(
            "Invalid calendar date '{trimmed}': expected YYYY-MM-DD"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn validate_hhmm(s: &str, field_name: &str) -> Result<String, CliError> {
    let trimmed = s.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return Err(CliError::Input(format!(
            "Invalid {field_name} '{trimmed}': expected HH:MM"
        )));
    }
    let hour: u32 = trimmed[0..2]
        .parse()
        .map_err(|_| CliError::Input(format!("Invalid hour in {field_name} '{trimmed}'")))?;
    let minute: u32 = trimmed[3..5]
        .parse()
        .map_err(|_| CliError::Input(format!("Invalid minute in {field_name} '{trimmed}'")))?;
    if hour > 23 || minute > 59 {
        return Err(CliError::Input(format!(
            "Invalid {field_name} '{trimmed}': hour must be 00..23 and minute 00..59"
        )));
    }
    Ok(trimmed.to_string())
}

/// Reads an argument that may be inline JSON, `@path/to/file.json`, or `@-` (stdin).
pub fn read_inline_or_at_file(spec: &str) -> Result<String, CliError> {
    let trimmed = spec.trim();
    if let Some(rest) = trimmed.strip_prefix('@') {
        let path_str = rest.trim();
        if path_str.is_empty() {
            return Err(CliError::Input(
                "Empty path after '@' prefix; expected @path/to/file.json or @-".to_string(),
            ));
        }
        if path_str == "-" {
            let mut buf = String::new();
            io::stdin()
                .read_to_string(&mut buf)
                .map_err(|e| CliError::Io(format!("Failed to read stdin: {e}")))?;
            return Ok(buf);
        }
        return fs::read_to_string(path_str)
            .map_err(|e| CliError::Io(format!("Failed to read file '{path_str}': {e}")));
    }
    Ok(trimmed.to_string())
}

/// Parses `--items-json <JSON_OR_@FILE>` for `gancook prep create`.
/// Accepts a JSON array `[ { "name": "...", ... } ]` or `{ "items": [ ... ] }`.
pub fn parse_prep_items_spec(spec: &str) -> Result<Vec<Value>, CliError> {
    let raw = read_inline_or_at_file(spec)?;
    parse_prep_items_json(&raw)
}

pub fn parse_prep_items_json(raw: &str) -> Result<Vec<Value>, CliError> {
    let value: Value = serde_json::from_str(raw.trim())
        .map_err(|e| CliError::Input(format!("Invalid items JSON: {e}")))?;

    let items = match value {
        Value::Array(arr) => arr,
        Value::Object(mut obj) => match obj.remove("items") {
            Some(Value::Array(arr)) => arr,
            _ => {
                return Err(CliError::Input(
                    "Prep items JSON must be an array (or an object with an \"items\" array)."
                        .to_string(),
                ))
            }
        },
        _ => {
            return Err(CliError::Input(
                "Prep items JSON must be a JSON array of ingredient objects.".to_string(),
            ))
        }
    };

    if items.is_empty() {
        return Err(CliError::Input(
            "Prep items array cannot be empty; include at least one item with a \"name\"."
                .to_string(),
        ));
    }

    for (idx, item) in items.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            return Err(CliError::Input(format!(
                "Prep item at index {idx} must be a JSON object."
            )));
        };
        let has_name = obj
            .get("name")
            .and_then(Value::as_str)
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_name {
            return Err(CliError::Input(format!(
                "Prep item at index {idx} is missing a non-empty \"name\" string."
            )));
        }
    }

    Ok(items)
}

/// Parses `--dims-json <JSON_OR_@FILE>` for `gancook meals review`.
pub fn parse_dims_spec(spec: &str) -> Result<serde_json::Map<String, Value>, CliError> {
    let raw = read_inline_or_at_file(spec)?;
    let value: Value = serde_json::from_str(raw.trim())
        .map_err(|e| CliError::Input(format!("Invalid dims JSON: {e}")))?;
    match value {
        Value::Object(map) if !map.is_empty() => Ok(map),
        Value::Object(_) => Err(CliError::Input(
            "Review dims JSON object cannot be empty.".to_string(),
        )),
        _ => Err(CliError::Input(
            "Review dims JSON must be an object (e.g. '{\"taste\":48,\"appearance\":45}')."
                .to_string(),
        )),
    }
}

/// Reads and normalizes a batch dishes payload from a file path (or `-` for stdin).
/// Accepts either `[ { "name": ... }, ... ]` or `{ "dishes": [ ... ] }`.
pub fn load_batch_dishes(file_path: &str) -> Result<Vec<Value>, CliError> {
    let raw = if file_path.trim() == "-" {
        let mut buf = String::new();
        io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::Io(format!("Failed to read stdin: {e}")))?;
        buf
    } else {
        fs::read_to_string(file_path)
            .map_err(|e| CliError::Io(format!("Failed to read file '{file_path}': {e}")))?
    };
    parse_batch_dishes_json(&raw)
}

pub fn parse_batch_dishes_json(raw: &str) -> Result<Vec<Value>, CliError> {
    let value: Value = serde_json::from_str(raw.trim())
        .map_err(|e| CliError::Input(format!("Invalid dishes JSON: {e}")))?;

    let dishes = match value {
        Value::Array(arr) => arr,
        Value::Object(mut obj) => match obj.remove("dishes") {
            Some(Value::Array(arr)) => arr,
            _ => {
                return Err(CliError::Input(
                    "Batch import JSON must be an array of dishes or an object with a \"dishes\" array."
                        .to_string(),
                ))
            }
        },
        _ => {
            return Err(CliError::Input(
                "Batch import JSON must be a JSON array or {\"dishes\": [...]}.".to_string(),
            ))
        }
    };

    if dishes.is_empty() {
        return Err(CliError::Input(
            "Dishes array is empty; nothing to import.".to_string(),
        ));
    }
    if dishes.len() > 500 {
        return Err(CliError::Input(format!(
            "Batch contains {} dishes, exceeding the 500-dish per-request limit.",
            dishes.len()
        )));
    }

    for (idx, dish) in dishes.iter().enumerate() {
        let Some(obj) = dish.as_object() else {
            return Err(CliError::Input(format!(
                "Dish entry at index {idx} must be a JSON object."
            )));
        };
        let has_name = obj
            .get("name")
            .and_then(Value::as_str)
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_name {
            return Err(CliError::Input(format!(
                "Dish entry at index {idx} is missing a non-empty \"name\" string."
            )));
        }
    }

    Ok(dishes)
}

pub fn guess_image_mime(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("svg") => "image/svg+xml",
        Some("heic") | Some("heif") => "image/heic",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_dates_and_times() {
        assert_eq!(validate_date("2026-12-28").unwrap(), "2026-12-28");
        assert_eq!(validate_date("2024-02-29").unwrap(), "2024-02-29");
        assert!(validate_date("2026-02-29").is_err());
        assert!(validate_date("2026-13-01").is_err());
        assert!(validate_date("2026/12/28").is_err());
        assert!(validate_date("not-a-date").is_err());

        assert_eq!(validate_hhmm("18:30", "dining-time").unwrap(), "18:30");
        assert_eq!(validate_hhmm("00:00", "deadline").unwrap(), "00:00");
        assert!(validate_hhmm("24:00", "dining-time").is_err());
        assert!(validate_hhmm("9:30", "dining-time").is_err());
    }

    #[test]
    fn parses_inline_and_at_file_prep_items() {
        let inline = r#"[{"name":"五花肉","source":"bought","qty":"1斤","priceCents":2850},{"name":"青菜"}]"#;
        let items = parse_prep_items_spec(inline).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["name"], "五花肉");
        assert_eq!(items[0]["priceCents"], 2850);

        // Also supports wrapped {"items": [...]}
        let wrapped = r#"{"items":[{"name":"香菇","source":"fridge"}]}"#;
        let wrapped_items = parse_prep_items_spec(wrapped).unwrap();
        assert_eq!(wrapped_items.len(), 1);

        // Rejects empty / missing name
        assert!(parse_prep_items_spec("[]").is_err());
        assert!(parse_prep_items_spec(r#"[{"qty":"1斤"}]"#).is_err());

        // Supports @file
        let tmp = std::env::temp_dir().join(format!(
            "gancook_prep_items_test_{}.json",
            std::process::id()
        ));
        fs::write(&tmp, inline).unwrap();
        let spec = format!("@{}", tmp.display());
        let from_file = parse_prep_items_spec(&spec).unwrap();
        assert_eq!(from_file.len(), 2);
        assert_eq!(from_file[1]["name"], "青菜");
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn parses_batch_dishes_array_or_object() {
        let arr_raw = r#"[{"name":"番茄炒蛋","category":"stirfry","tags":["快手"]},{"name":"红烧肉"}]"#;
        let arr = parse_batch_dishes_json(arr_raw).unwrap();
        assert_eq!(arr.len(), 2);

        let obj_raw = r#"{"dishes":[{"name":"酸菜鱼","pinned":true}]}"#;
        let obj = parse_batch_dishes_json(obj_raw).unwrap();
        assert_eq!(obj.len(), 1);
        assert_eq!(obj[0]["name"], "酸菜鱼");

        assert!(parse_batch_dishes_json("[]").is_err());
        assert!(parse_batch_dishes_json(r#"{"other":[]}"#).is_err());
        assert!(parse_batch_dishes_json(r#"[{"description":"no name"}]"#).is_err());
    }

    #[test]
    fn parses_dims_json() {
        let dims = parse_dims_spec(r#"{"taste":48,"presentation":45}"#).unwrap();
        assert_eq!(dims.get("taste").and_then(Value::as_i64), Some(48));
        assert!(parse_dims_spec("{}").is_err());
        assert!(parse_dims_spec("[]").is_err());
    }
}
