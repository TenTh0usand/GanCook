use crate::error::{AppError, AppResult};
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader};
use std::io::Cursor;

pub const MAX_IMAGE_UPLOAD_BYTES: usize = 15 * 1024 * 1024;
pub const MAX_SVG_UPLOAD_BYTES: usize = 256 * 1024;
pub const MAX_LIVE_VIDEO_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_MOTION_PHOTO_BYTES: usize = 35 * 1024 * 1024;
const STANDARD_MAX_SIDE: u32 = 1280;
const PHOTO_MAX_SIDE: u32 = 1920;
const PHOTO_THUMB_MAX_SIDE: u32 = 480;
const PHOTO_TARGET_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ProcessedPhoto {
    pub main_webp: Vec<u8>,
    pub thumb_webp: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone)]
pub struct ProcessedDishImage {
    pub bytes: Vec<u8>,
    pub ext: &'static str,
    pub content_type: &'static str,
}

#[derive(Debug, Clone)]
pub struct ExtractedMotionPhoto {
    pub still_bytes: Vec<u8>,
    pub video_bytes: Vec<u8>,
    pub video_ext: &'static str,
    pub video_mime: &'static str,
}

/// Decode any supported image by sniffing magic bytes (ignores missing/bogus MIME from Mobile Chrome),
/// apply EXIF orientation, and return a clean in-memory image (EXIF stripped upon re-encode).
pub fn decode_image_bytes(input: &[u8]) -> AppResult<DynamicImage> {
    if input.is_empty() {
        return Err(AppError::bad_request("BAD_IMAGE", "Uploaded image is empty"));
    }
    if input.len() > MAX_IMAGE_UPLOAD_BYTES {
        return Err(AppError::too_large(
            "FILE_TOO_LARGE",
            "Image exceeds 15MB limit",
        ));
    }

    let reader = ImageReader::new(Cursor::new(input))
        .with_guessed_format()
        .map_err(|_| AppError::bad_request("BAD_IMAGE", "Unsupported image format"))?;

    if reader.format().is_none() {
        return Err(AppError::bad_request(
            "BAD_IMAGE",
            "Unrecognized image magic bytes",
        ));
    }

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| AppError::bad_request("BAD_IMAGE", format!("Failed to decode image: {e}")))?;

    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || w > 24000 || h > 24000 {
        return Err(AppError::bad_request(
            "BAD_IMAGE",
            "Image dimensions out of supported range",
        ));
    }

    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|e| AppError::bad_request("BAD_IMAGE", format!("Corrupt image data: {e}")))?;
    img.apply_orientation(orientation);
    Ok(img)
}

fn resize_down_if_needed(img: &DynamicImage, max_side: u32) -> DynamicImage {
    let (w, h) = img.dimensions();
    if w <= max_side && h <= max_side {
        return img.clone();
    }
    img.resize(max_side, max_side, FilterType::CatmullRom)
}

fn encode_lossy_webp(img: &DynamicImage, quality: f32) -> AppResult<Vec<u8>> {
    let normalized = if img.color().has_alpha() {
        DynamicImage::ImageRgba8(img.to_rgba8())
    } else {
        DynamicImage::ImageRgb8(img.to_rgb8())
    };
    let encoder = webp::Encoder::from_image(&normalized)
        .map_err(|e| AppError::internal(format!("WebP encoder init failed: {e}")))?;
    Ok(encoder.encode(quality).to_vec())
}

/// Process dish / avatar / poster / prep images: max 1280px (no upscale), EXIF stripped, lossy WebP q80.
pub fn process_standard_image(input: &[u8]) -> AppResult<Vec<u8>> {
    let img = decode_image_bytes(input)?;
    let resized = resize_down_if_needed(&img, STANDARD_MAX_SIDE);
    encode_lossy_webp(&resized, 80.0)
}

/// Process meal / review photos: max 1920px (no upscale), quality ladder to keep <= 2MB,
/// plus 480px WebP thumbnail (q76).
pub fn process_meal_photo(input: &[u8]) -> AppResult<ProcessedPhoto> {
    let img = decode_image_bytes(input)?;
    let main_img = resize_down_if_needed(&img, PHOTO_MAX_SIDE);
    let (width, height) = main_img.dimensions();

    let mut main_webp = Vec::new();
    for q in [82.0_f32, 72.0, 62.0, 52.0, 42.0] {
        main_webp = encode_lossy_webp(&main_img, q)?;
        if main_webp.len() <= PHOTO_TARGET_BYTES {
            break;
        }
    }

    let thumb_img = resize_down_if_needed(&main_img, PHOTO_THUMB_MAX_SIDE);
    let thumb_webp = encode_lossy_webp(&thumb_img, 76.0)?;

    Ok(ProcessedPhoto {
        main_webp,
        thumb_webp,
        width,
        height,
    })
}

/// Detect whether raw bytes look like an SVG XML document.
pub fn looks_like_svg(input: &[u8]) -> bool {
    let Ok(s) = std::str::from_utf8(input) else {
        return false;
    };
    let trimmed = s.trim_start_matches('\u{feff}').trim_start();
    let lower_head: String = trimmed.chars().take(512).collect::<String>().to_ascii_lowercase();
    lower_head.starts_with("<svg")
        || (lower_head.starts_with("<?xml") && lower_head.contains("<svg"))
}

/// Validate and sanitize an uploaded/agent-generated SVG document (<= 256KB).
/// Strictly rejects `<script>`, event handlers (`on*=`), `javascript:`, `<foreignObject>`,
/// `<iframe>`, `<object>`, `<embed>`, and external network URLs.
pub fn validate_safe_svg(input: &[u8]) -> AppResult<Vec<u8>> {
    if input.is_empty() {
        return Err(AppError::bad_request("BAD_SVG", "SVG content is empty"));
    }
    if input.len() > MAX_SVG_UPLOAD_BYTES {
        return Err(AppError::too_large(
            "FILE_TOO_LARGE",
            "SVG exceeds 256KB limit",
        ));
    }
    let raw = std::str::from_utf8(input)
        .map_err(|_| AppError::bad_request("BAD_SVG", "SVG must be valid UTF-8"))?;
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    let lower = trimmed.to_ascii_lowercase();

    if !((lower.starts_with("<svg") || (lower.starts_with("<?xml") && lower.contains("<svg")))
        && lower.ends_with("</svg>"))
    {
        return Err(AppError::bad_request(
            "BAD_SVG",
            "Content is not a well-formed <svg> document",
        ));
    }

    const FORBIDDEN_SUBSTRINGS: &[&str] = &[
        "<script",
        "</script",
        "<foreignobject",
        "<iframe",
        "<object",
        "<embed",
        "<applet",
        "<meta",
        "<link",
        "<base",
        "<!entity",
        "javascript:",
        "vbscript:",
        "data:text/html",
        "data:application/",
        "@import",
    ];
    for bad in FORBIDDEN_SUBSTRINGS {
        if lower.contains(bad) {
            return Err(AppError::bad_request(
                "UNSAFE_SVG",
                format!("SVG contains forbidden construct '{bad}'"),
            ));
        }
    }

    // Reject inline event handler attributes such as onload=, onerror=, onclick=
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i + 3 < bytes.len() {
        if bytes[i] == b'o' && bytes[i + 1] == b'n' {
            let prev_ok = i == 0 || matches!(bytes[i - 1], b' ' | b'\t' | b'\r' | b'\n' | b'/' | b'"' | b'\'');
            if prev_ok && bytes[i + 2].is_ascii_alphabetic() {
                let mut j = i + 2;
                while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
                    j += 1;
                }
                let mut k = j;
                while k < bytes.len() && matches!(bytes[k], b' ' | b'\t' | b'\r' | b'\n') {
                    k += 1;
                }
                if k < bytes.len() && bytes[k] == b'=' {
                    return Err(AppError::bad_request(
                        "UNSAFE_SVG",
                        "SVG inline event handlers (on*=) are not allowed",
                    ));
                }
            }
        }
        i += 1;
    }

    // Reject external resource URLs in href / xlink:href / src / url(...)
    // Note: XML namespace declarations like xmlns="http://www.w3.org/2000/svg" are allowed!
    for attr in ["href=", "src="] {
        let mut search_from = 0;
        while let Some(pos) = lower[search_from..].find(attr) {
            let abs = search_from + pos + attr.len();
            let rest = lower[abs..].trim_start();
            let val_rest = rest
                .strip_prefix('"')
                .or_else(|| rest.strip_prefix('\''))
                .unwrap_or(rest)
                .trim_start();
            if val_rest.starts_with("http://")
                || val_rest.starts_with("https://")
                || val_rest.starts_with("//")
                || val_rest.starts_with("data:")
            {
                return Err(AppError::bad_request(
                    "UNSAFE_SVG",
                    "SVG external href/src references are not allowed",
                ));
            }
            search_from = abs;
        }
    }

    // Reject url(http://...) / url(https://...) / url(//...) while keeping local url(#id)
    let mut search_from = 0;
    while let Some(pos) = lower[search_from..].find("url(") {
        let abs = search_from + pos + 4;
        let rest = lower[abs..].trim_start();
        let val_rest = rest
            .strip_prefix('"')
            .or_else(|| rest.strip_prefix('\''))
            .unwrap_or(rest)
            .trim_start();
        if val_rest.starts_with("http://")
            || val_rest.starts_with("https://")
            || val_rest.starts_with("//")
            || val_rest.starts_with("data:")
        {
            return Err(AppError::bad_request(
                "UNSAFE_SVG",
                "SVG external url(...) references are not allowed",
            ));
        }
        search_from = abs;
    }

    Ok(trimmed.as_bytes().to_vec())
}

/// Process a dish or drink illustration: accepts safe hand-drawn SVG (saved as `.svg`)
/// OR any standard raster image (re-encoded as `.webp`).
pub fn process_dish_or_svg_image(input: &[u8]) -> AppResult<ProcessedDishImage> {
    if looks_like_svg(input) {
        let safe_svg = validate_safe_svg(input)?;
        return Ok(ProcessedDishImage {
            bytes: safe_svg,
            ext: "svg",
            content_type: "image/svg+xml",
        });
    }
    let webp = process_standard_image(input)?;
    Ok(ProcessedDishImage {
        bytes: webp,
        ext: "webp",
        content_type: "image/webp",
    })
}

/// Validate an MP4 / QuickTime MOV live video by ISO BMFF `ftyp` magic bytes.
/// Returns `(ext, mime)` such as `("mp4", "video/mp4")` or `("mov", "video/quicktime")`.
pub fn validate_live_video_bytes(input: &[u8]) -> AppResult<(&'static str, &'static str)> {
    if input.is_empty() {
        return Err(AppError::bad_request(
            "BAD_VIDEO",
            "Uploaded video is empty",
        ));
    }
    if input.len() > MAX_LIVE_VIDEO_BYTES {
        return Err(AppError::too_large(
            "FILE_TOO_LARGE",
            "Live video exceeds 25MB limit",
        ));
    }
    if input.len() < 12 || &input[4..8] != b"ftyp" {
        return Err(AppError::bad_request(
            "BAD_VIDEO",
            "Video must be a valid MP4 or MOV (missing ISO BMFF ftyp header)",
        ));
    }

    let box_size = u32::from_be_bytes([input[0], input[1], input[2], input[3]]) as usize;
    if box_size < 12 || box_size > input.len() {
        return Err(AppError::bad_request(
            "BAD_VIDEO",
            "Malformed ISO BMFF ftyp box size",
        ));
    }

    let major = &input[8..12];
    // Reject image-only ISO BMFF containers (HEIC/HEIF/AVIF)
    if matches!(
        major,
        b"heic" | b"heix" | b"hevc" | b"hevx" | b"mif1" | b"msf1" | b"avif" | b"avis"
    ) {
        return Err(AppError::bad_request(
            "BAD_VIDEO",
            "HEIF/AVIF image container is not a playable live video",
        ));
    }

    if major == b"qt  " {
        return Ok(("mov", "video/quicktime"));
    }

    if major.iter().all(|b| b.is_ascii_alphanumeric() || *b == b' ' || *b == b'_' || *b == b'-') {
        return Ok(("mp4", "video/mp4"));
    }

    Err(AppError::bad_request(
        "BAD_VIDEO",
        "Unrecognized ISO BMFF video brand",
    ))
}

/// Pure-Rust, zero-FFmpeg Android Motion Photo extractor (Xiaomi / Pixel / Samsung).
/// Detects embedded MP4 inside JPEG via XMP (`GCamera:MicroVideoOffset` or
/// `Item:Semantic="MotionPhoto"` + `Item:Length`), or fallback ISO BMFF `ftyp` after JPEG EOI.
pub fn try_extract_android_motion_photo(input: &[u8]) -> Option<ExtractedMotionPhoto> {
    if input.len() < 128 || input.len() > MAX_MOTION_PHOTO_BYTES {
        return None;
    }
    // Must start with JPEG SOI
    if &input[0..2] != b"\xFF\xD8" {
        return None;
    }

    // Strategy 1: Parse XMP header for MicroVideoOffset or MotionPhoto Container Item Length
    let mut candidate_starts: Vec<usize> = Vec::new();
    let header_scan_len = input.len().min(256 * 1024);
    let head_lossy = String::from_utf8_lossy(&input[..header_scan_len]);

    if let Some(offset) = extract_xmp_uint(&head_lossy, "MicroVideoOffset") {
        if offset > 12 && offset < input.len() {
            candidate_starts.push(input.len() - offset);
        }
    }
    if let Some(length) = extract_motion_photo_item_length(&head_lossy) {
        if length > 12 && length < input.len() {
            let start = input.len() - length;
            if !candidate_starts.contains(&start) {
                candidate_starts.push(start);
            }
        }
    }

    for start in candidate_starts {
        if start >= 64 && start + 12 <= input.len() && &input[start + 4..start + 8] == b"ftyp" {
            let video_slice = &input[start..];
            if let Ok((ext, mime)) = validate_live_video_bytes(video_slice) {
                let still_slice = &input[..start];
                if still_slice.len() >= 32 {
                    return Some(ExtractedMotionPhoto {
                        still_bytes: still_slice.to_vec(),
                        video_bytes: video_slice.to_vec(),
                        video_ext: ext,
                        video_mime: mime,
                    });
                }
            }
        }
    }

    // Strategy 2: Fallback scan for `\xFF\xD9` followed by `[size][ftyp]`
    let mut pos = 2usize;
    while pos + 14 <= input.len() {
        if input[pos] == 0xFF && input[pos + 1] == 0xD9 {
            let mp4_start = pos + 2;
            if mp4_start + 12 <= input.len() && &input[mp4_start + 4..mp4_start + 8] == b"ftyp" {
                let video_slice = &input[mp4_start..];
                if let Ok((ext, mime)) = validate_live_video_bytes(video_slice) {
                    return Some(ExtractedMotionPhoto {
                        still_bytes: input[..mp4_start].to_vec(),
                        video_bytes: video_slice.to_vec(),
                        video_ext: ext,
                        video_mime: mime,
                    });
                }
            }
        }
        pos += 1;
    }

    None
}

fn extract_xmp_uint(xmp: &str, key: &str) -> Option<usize> {
    // Attribute form: GCamera:MicroVideoOffset="12345" or MicroVideoOffset="12345"
    for pat in [format!("{key}=\""), format!("{key}='")] {
        if let Some(idx) = xmp.find(&pat) {
            let rest = &xmp[idx + pat.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(v) = digits.parse::<usize>() {
                if v > 0 {
                    return Some(v);
                }
            }
        }
    }
    // Element form: <GCamera:MicroVideoOffset>12345</GCamera:MicroVideoOffset>
    let tag_pat = format!("{key}>");
    if let Some(idx) = xmp.find(&tag_pat) {
        let rest = &xmp[idx + tag_pat.len()..].trim_start();
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(v) = digits.parse::<usize>() {
            if v > 0 {
                return Some(v);
            }
        }
    }
    None
}

fn extract_motion_photo_item_length(xmp: &str) -> Option<usize> {
    // Scan around `Semantic="MotionPhoto"` for sibling `Item:Length="N"`
    let marker = "MotionPhoto";
    let mut from = 0;
    while let Some(rel) = xmp[from..].find(marker) {
        let abs = from + rel;
        let win_start = abs.saturating_sub(240);
        let win_end = (abs + 320).min(xmp.len());
        let window = &xmp[win_start..win_end];
        if window.contains("Semantic") && window.contains("Length") {
            if let Some(len) = extract_xmp_uint(window, "Length") {
                return Some(len);
            }
        }
        from = abs + marker.len();
    }
    None
}
