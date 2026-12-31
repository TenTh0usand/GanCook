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
/// If a >15MB Android Motion Photo reaches a static-only endpoint, gracefully extract its still JPEG first.
pub fn process_standard_image(input: &[u8]) -> AppResult<Vec<u8>> {
    let still_owned;
    let effective = if input.len() > MAX_IMAGE_UPLOAD_BYTES {
        if let Some(extracted) = try_extract_android_motion_photo(input) {
            still_owned = extracted.still_bytes;
            still_owned.as_slice()
        } else {
            input
        }
    } else {
        input
    };
    let img = decode_image_bytes(effective)?;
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

/// Pure-Rust, zero-FFmpeg Android Motion Photo extractor (Xiaomi / Pixel / Samsung / Huawei / OPPO / vivo).
/// Detects embedded MP4 inside JPEG via:
/// 1) XMP (`GCamera:MicroVideoOffset` or per-item `<Container:Item>` / `<rdf:li>` with `Semantic="MotionPhoto"` or `video/` MIME + `Length`),
/// 2) Fallback scan after primary JPEG EOI (`FF D9`) for any valid ISO BMFF `[size 12..=64][ftyp][video brand]`
///    (handles Samsung `MotionPhoto_Data` + `SEFT` trailer, Huawei `LIVE_`/`hwlive` trailer, Ultra HDR GainMap, and vendor padding).
pub fn try_extract_android_motion_photo(input: &[u8]) -> Option<ExtractedMotionPhoto> {
    if input.len() < 128 || input.len() > MAX_MOTION_PHOTO_BYTES {
        return None;
    }
    // Must start with JPEG SOI
    if &input[0..2] != b"\xFF\xD8" {
        return None;
    }

    let primary_jpeg_end = find_primary_jpeg_end(input);

    // Strategy 1: Parse XMP header for MicroVideoOffset or MotionPhoto Container Item Length
    let mut candidate_starts: Vec<usize> = Vec::new();
    let header_scan_len = input.len().min(256 * 1024);
    let head_lossy = String::from_utf8_lossy(&input[..header_scan_len]);

    if let Some(offset) = extract_xmp_uint(&head_lossy, "MicroVideoOffset") {
        if offset > 12 && offset < input.len() {
            candidate_starts.push(input.len() - offset);
        }
    }
    for offset in extract_motion_photo_item_offsets(&head_lossy) {
        if offset > 12 && offset < input.len() {
            let start = input.len() - offset;
            if !candidate_starts.contains(&start) {
                candidate_starts.push(start);
            }
        }
    }

    for start in candidate_starts {
        if start >= 64 && start + 12 <= input.len() && &input[start + 4..start + 8] == b"ftyp" {
            let tail = &input[start..];
            if let Ok((ext, mime)) = validate_live_video_bytes(tail) {
                let mp4_len = measure_iso_bmff_chain(tail).unwrap_or(tail.len());
                let still_end = primary_jpeg_end
                    .filter(|&e| e >= 32 && e <= start)
                    .unwrap_or(start);
                if still_end >= 32 {
                    return Some(ExtractedMotionPhoto {
                        still_bytes: input[..still_end].to_vec(),
                        video_bytes: tail[..mp4_len].to_vec(),
                        video_ext: ext,
                        video_mime: mime,
                    });
                }
            }
        }
    }

    // Strategy 2: Fallback scan after primary JPEG EOI (`FF D9`) for valid ISO BMFF `[size 12..=64][ftyp][video brand]`.
    // Skips Ultra HDR GainMap, Samsung `MotionPhoto_Data`, Huawei/vivo/OPPO padding, and trims trailing trailers (`SEFT`, `LIVE_`).
    let scan_start = primary_jpeg_end?;
    if scan_start < 32 || scan_start + 12 > input.len() {
        return None;
    }

    let mut pos = scan_start;
    while pos + 12 <= input.len() {
        if &input[pos + 4..pos + 8] == b"ftyp" {
            let box_size =
                u32::from_be_bytes([input[pos], input[pos + 1], input[pos + 2], input[pos + 3]])
                    as usize;
            if (12..=64).contains(&box_size) && pos + box_size <= input.len() {
                let tail = &input[pos..];
                if let Ok((ext, mime)) = validate_live_video_bytes(tail) {
                    if let Some(mp4_len) = measure_iso_bmff_chain(tail) {
                        return Some(ExtractedMotionPhoto {
                            still_bytes: input[..scan_start].to_vec(),
                            video_bytes: tail[..mp4_len].to_vec(),
                            video_ext: ext,
                            video_mime: mime,
                        });
                    }
                }
            }
        }
        pos += 1;
    }

    None
}

/// Find the byte offset immediately after the primary JPEG's EOI (`FF D9`), properly skipping
/// segment payloads (including EXIF APP1 embedded thumbnails) until SOS (`FF DA`).
fn find_primary_jpeg_end(input: &[u8]) -> Option<usize> {
    if input.len() < 4 || &input[0..2] != b"\xFF\xD8" {
        return None;
    }
    let mut pos = 2usize;
    let mut saw_sos = false;

    while pos + 1 < input.len() {
        if input[pos] != 0xFF {
            // Unexpected non-marker before SOS; fall back to raw EOI scan
            break;
        }
        while pos < input.len() && input[pos] == 0xFF {
            pos += 1;
        }
        if pos >= input.len() {
            return None;
        }
        let marker = input[pos];
        pos += 1;

        if marker == 0xD9 {
            return Some(pos);
        }
        if marker == 0x00 || (0xD0..=0xD8).contains(&marker) || marker == 0x01 {
            continue;
        }
        if marker == 0xDA {
            // Start of Scan: skip SOS header then scan entropy-coded data until unescaped FF D9
            if pos + 2 > input.len() {
                return None;
            }
            let sos_len = u16::from_be_bytes([input[pos], input[pos + 1]]) as usize;
            if sos_len < 2 || pos + sos_len > input.len() {
                return None;
            }
            pos += sos_len;
            saw_sos = true;
            break;
        }
        // Standard variable-length segment (APP0..APP15, DQT, DHT, SOF*, COM, etc.)
        if pos + 2 > input.len() {
            return None;
        }
        let seg_len = u16::from_be_bytes([input[pos], input[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > input.len() {
            break;
        }
        pos += seg_len;
    }

    if saw_sos {
        while pos + 1 < input.len() {
            if input[pos] == 0xFF {
                let next = input[pos + 1];
                if next == 0xD9 {
                    return Some(pos + 2);
                }
                if next == 0x00 || (0xD0..=0xD7).contains(&next) {
                    pos += 2;
                    continue;
                }
                if next == 0xFF {
                    pos += 1;
                    continue;
                }
                // Progressive JPEG may have multiple SOS / DHT / DRI segments inside scan stream
                if matches!(next, 0xC4 | 0xDA | 0xDB | 0xDD | 0xFE) || (0xE0..=0xEF).contains(&next)
                {
                    if pos + 4 <= input.len() {
                        let seg_len =
                            u16::from_be_bytes([input[pos + 2], input[pos + 3]]) as usize;
                        if seg_len >= 2 && pos + 2 + seg_len <= input.len() {
                            pos += 2 + seg_len;
                            continue;
                        }
                    }
                }
            }
            pos += 1;
        }
    }

    // Fallback for minimal/synthetic JPEGs without standard marker structure
    let mut scan = 2usize;
    while scan + 1 < input.len() {
        if input[scan] == 0xFF && input[scan + 1] == 0xD9 {
            return Some(scan + 2);
        }
        scan += 1;
    }
    None
}

fn is_known_mp4_top_box(box_type: &[u8]) -> bool {
    matches!(
        box_type,
        b"ftyp"
            | b"moov"
            | b"mdat"
            | b"free"
            | b"skip"
            | b"wide"
            | b"meta"
            | b"uuid"
            | b"pdin"
            | b"moof"
            | b"mfra"
            | b"styp"
            | b"sidx"
            | b"ssix"
            | b"prft"
            | b"meco"
            | b"udta"
            | b"edts"
            | b"emsg"
    )
}

/// Walk consecutive top-level ISO BMFF boxes starting at `slice[0]` (`ftyp`) and return the exact
/// clean MP4 byte length, automatically trimming vendor footers such as Samsung `SEFT` or Huawei `LIVE_`.
fn measure_iso_bmff_chain(slice: &[u8]) -> Option<usize> {
    if slice.len() < 12 || &slice[4..8] != b"ftyp" {
        return None;
    }
    let mut offset = 0usize;
    let mut box_count = 0usize;

    while offset + 8 <= slice.len() {
        let size32 = u32::from_be_bytes([
            slice[offset],
            slice[offset + 1],
            slice[offset + 2],
            slice[offset + 3],
        ]) as u64;
        let btype = &slice[offset + 4..offset + 8];
        if !is_known_mp4_top_box(btype) {
            break;
        }
        let remaining = (slice.len() - offset) as u64;
        let box_len: u64 = if size32 == 1 {
            if offset + 16 > slice.len() {
                break;
            }
            let ext_size = u64::from_be_bytes([
                slice[offset + 8],
                slice[offset + 9],
                slice[offset + 10],
                slice[offset + 11],
                slice[offset + 12],
                slice[offset + 13],
                slice[offset + 14],
                slice[offset + 15],
            ]);
            if ext_size < 16 || ext_size > remaining {
                break;
            }
            ext_size
        } else if size32 == 0 {
            remaining
        } else {
            if size32 < 8 || size32 > remaining {
                break;
            }
            size32
        };

        offset += box_len as usize;
        box_count += 1;
        if size32 == 0 {
            break;
        }
    }

    if box_count > 0 && offset >= 12 {
        Some(offset)
    } else {
        None
    }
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

fn node_matches_motion_video(node: &str) -> bool {
    let lower = node.to_ascii_lowercase();
    lower.contains("semantic=\"motionphoto\"")
        || lower.contains("semantic='motionphoto'")
        || lower.contains("semantic>motionphoto<")
        || lower.contains("mime=\"video/mp4\"")
        || lower.contains("mime='video/mp4'")
        || lower.contains("mime>video/mp4<")
        || lower.contains("mime=\"video/quicktime\"")
        || lower.contains("mime='video/quicktime'")
        || lower.contains("mime>video/quicktime<")
}

fn push_node_offsets(node: &str, out: &mut Vec<usize>) {
    if !node_matches_motion_video(node) {
        return;
    }
    if let Some(len) = extract_xmp_uint(node, "Length") {
        if !out.contains(&len) {
            out.push(len);
        }
        if let Some(pad) = extract_xmp_uint(node, "Padding") {
            let sum = len.saturating_add(pad);
            if !out.contains(&sum) {
                out.push(sum);
            }
        }
    }
}

/// Extract motion-video `Length` strictly within individual `<Container:Item .../>` or `<rdf:li>...</rdf:li>`
/// nodes so preceding Ultra HDR `GainMap` items never pollute the `Length` value.
fn extract_motion_photo_item_offsets(xmp: &str) -> Vec<usize> {
    let mut out = Vec::new();

    // 1) Parse individual <rdf:li ...>...</rdf:li> blocks
    let mut from = 0usize;
    while let Some(rel) = xmp[from..].find("<rdf:li") {
        let start = from + rel;
        if let Some(end_rel) = xmp[start..].find("</rdf:li>") {
            let end = start + end_rel + "</rdf:li>".len();
            push_node_offsets(&xmp[start..end], &mut out);
            from = end;
        } else {
            break;
        }
    }

    // 2) Also parse standalone <Container:Item .../> or <Item .../> tags (outside or inside rdf:li)
    for tag in ["<Container:Item", "<Item"] {
        let mut cur = 0usize;
        while let Some(rel) = xmp[cur..].find(tag) {
            let start = cur + rel;
            let after_tag = start + tag.len();
            // Ensure tag boundary (whitespace or >)
            if xmp[after_tag..]
                .chars()
                .next()
                .is_some_and(|c| !c.is_whitespace() && c != '>' && c != '/')
            {
                cur = after_tag;
                continue;
            }
            if let Some(close_rel) = xmp[start..].find('>') {
                let end = start + close_rel + 1;
                push_node_offsets(&xmp[start..end], &mut out);
                cur = end;
            } else {
                break;
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};

    fn synth_jpeg() -> Vec<u8> {
        let mut img = RgbImage::new(16, 12);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = Rgb([(x * 15) as u8, (y * 20) as u8, 120]);
        }
        let mut buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img)
            .write_to(&mut buf, ImageFormat::Jpeg)
            .unwrap();
        buf.into_inner()
    }

    fn synth_mp4(total_len: usize) -> Vec<u8> {
        assert!(total_len >= 40);
        let mut out = Vec::with_capacity(total_len);
        // ftyp box (20B)
        out.extend_from_slice(&20u32.to_be_bytes());
        out.extend_from_slice(b"ftyp");
        out.extend_from_slice(b"mp42");
        out.extend_from_slice(&0u32.to_be_bytes());
        out.extend_from_slice(b"isom");
        // moov box (12B)
        out.extend_from_slice(&12u32.to_be_bytes());
        out.extend_from_slice(b"moov");
        out.extend_from_slice(&[0u8; 4]);
        // mdat box filling remainder
        let mdat_len = (total_len - 32) as u32;
        out.extend_from_slice(&mdat_len.to_be_bytes());
        out.extend_from_slice(b"mdat");
        out.resize(total_len, 0xAB);
        out
    }

    fn inject_xmp_app1(jpg: &[u8], xmp_xml: &str) -> Vec<u8> {
        assert_eq!(&jpg[0..2], &[0xFF, 0xD8]);
        let mut payload = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
        payload.extend_from_slice(xmp_xml.as_bytes());
        let seg_len = (payload.len() + 2) as u16;
        let mut out = Vec::new();
        out.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1]);
        out.extend_from_slice(&seg_len.to_be_bytes());
        out.extend_from_slice(&payload);
        out.extend_from_slice(&jpg[2..]);
        out
    }

    #[test]
    fn extracts_ultra_hdr_gainmap_motion_photo_without_confusing_gainmap_length() {
        let primary = synth_jpeg();
        let gainmap = synth_jpeg();
        let mp4 = synth_mp4(512);
        let xmp = format!(
            r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
            <rdf:Description xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/">
              <Container:Directory><rdf:Seq>
                <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0" Item:Padding="0"/></rdf:li>
                <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="GainMap" Item:Length="{}" Item:Padding="0"/></rdf:li>
                <rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="{}" Item:Padding="0"/></rdf:li>
              </rdf:Seq></Container:Directory>
            </rdf:Description></rdf:RDF></x:xmpmeta>"#,
            gainmap.len(),
            mp4.len()
        );
        let mut blob = inject_xmp_app1(&primary, &xmp);
        blob.extend_from_slice(&gainmap);
        blob.extend_from_slice(&mp4);

        let extracted = try_extract_android_motion_photo(&blob).expect("Ultra HDR MotionPhoto extracted");
        assert_eq!(extracted.video_bytes, mp4);
        assert_eq!(extracted.video_ext, "mp4");
        assert!(decode_image_bytes(&extracted.still_bytes).is_ok());
    }

    #[test]
    fn extracts_samsung_motionphoto_data_and_trims_seft_trailer() {
        let primary = synth_jpeg();
        let mp4 = synth_mp4(640);
        let mut blob = primary.clone();
        blob.extend_from_slice(b"MotionPhoto_Data");
        blob.extend_from_slice(&mp4);
        blob.extend_from_slice(b"\x01\x00\x00\x00SamsungSEFDataSEFT");

        let extracted = try_extract_android_motion_photo(&blob).expect("Samsung MotionPhoto extracted");
        assert_eq!(extracted.still_bytes, primary);
        assert_eq!(extracted.video_bytes, mp4, "SEFT trailer must be stripped cleanly");
        assert_eq!(extracted.video_mime, "video/mp4");
    }

    #[test]
    fn extracts_huawei_live_photo_with_padding_and_trims_live_trailer() {
        let primary = synth_jpeg();
        let mp4 = synth_mp4(480);
        let mut blob = primary.clone();
        blob.extend_from_slice(&[0u8; 24]); // vendor alignment padding between EOI and ftyp
        blob.extend_from_slice(&mp4);
        blob.extend_from_slice(b"LIVE_00000480\x00\x00\x00hwlive_footer_bytes");

        let extracted = try_extract_android_motion_photo(&blob).expect("Huawei Live Photo extracted");
        assert_eq!(extracted.still_bytes, primary);
        assert_eq!(extracted.video_bytes, mp4, "Huawei LIVE_ trailer must be stripped cleanly");
    }

    #[test]
    fn returns_none_for_plain_static_jpeg() {
        let primary = synth_jpeg();
        assert!(try_extract_android_motion_photo(&primary).is_none());
    }
}
