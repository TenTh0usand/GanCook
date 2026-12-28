use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader};
use std::io::Cursor;

pub const MAX_DOWNLOAD_BYTES: usize = 20 * 1024 * 1024;
pub const ORIG_MAX_SIDE: u32 = 1920;
pub const ORIG_TARGET_BYTES: usize = 2 * 1024 * 1024;
pub const VISION_HIGH_MAX_SIDE: u32 = 1280;
pub const VISION_COMPACT_MAX_SIDE: u32 = 768;
pub const COMPACT_VISION_THRESHOLD: usize = 6;

#[derive(Debug, Clone)]
pub struct DualTrackImage {
    /// Clean upload copy (<= 2MB JPEG, EXIF stripped, max 1920px).
    pub orig_jpeg: Vec<u8>,
    /// Compact LLM vision copy (<= 1280px or <= 768px JPEG).
    pub vision_jpeg: Vec<u8>,
    pub orig_width: u32,
    pub orig_height: u32,
    pub vision_width: u32,
    pub vision_height: u32,
}

/// Uses 1280px for small batches (crisp receipt text) and 768px when a batch already has >= 6 images
/// to keep multi-image vision token consumption low.
pub fn choose_vision_max_side(existing_image_count: usize) -> u32 {
    if existing_image_count >= COMPACT_VISION_THRESHOLD {
        VISION_COMPACT_MAX_SIDE
    } else {
        VISION_HIGH_MAX_SIDE
    }
}

/// Decodes raw Telegram image bytes, applies EXIF orientation, strips metadata, and builds:
/// - `orig_jpeg`: high-res <= 2MB JPEG for GanCook upload
/// - `vision_jpeg`: token-efficient <= `vision_max_side` JPEG for multimodal LLM planning
pub fn process_dual_track_image(
    raw_bytes: &[u8],
    vision_max_side: u32,
) -> Result<DualTrackImage, String> {
    if raw_bytes.is_empty() {
        return Err("Downloaded image is empty".to_string());
    }
    if raw_bytes.len() > MAX_DOWNLOAD_BYTES {
        return Err(format!(
            "Downloaded image exceeds {} bytes limit",
            MAX_DOWNLOAD_BYTES
        ));
    }

    let reader = ImageReader::new(Cursor::new(raw_bytes))
        .with_guessed_format()
        .map_err(|e| format!("Failed to read image header: {e}"))?;

    if reader.format().is_none() {
        return Err("Unrecognized image format".to_string());
    }

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to create image decoder: {e}"))?;

    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || w > 24000 || h > 24000 {
        return Err(format!("Image dimensions out of range: {w}x{h}"));
    }

    let mut img =
        DynamicImage::from_decoder(decoder).map_err(|e| format!("Corrupt image payload: {e}"))?;
    img.apply_orientation(orientation);

    let orig_img = resize_down_if_needed(&img, ORIG_MAX_SIDE);
    let (orig_width, orig_height) = orig_img.dimensions();
    let orig_jpeg = encode_jpeg_within_limit(&orig_img, ORIG_TARGET_BYTES)?;

    let vision_img = resize_down_if_needed(&orig_img, vision_max_side.max(256));
    let (vision_width, vision_height) = vision_img.dimensions();
    let vision_quality = if vision_max_side <= VISION_COMPACT_MAX_SIDE {
        74
    } else {
        80
    };
    let vision_jpeg = encode_jpeg(&vision_img, vision_quality)?;

    Ok(DualTrackImage {
        orig_jpeg,
        vision_jpeg,
        orig_width,
        orig_height,
        vision_width,
        vision_height,
    })
}

fn resize_down_if_needed(img: &DynamicImage, max_side: u32) -> DynamicImage {
    let (w, h) = img.dimensions();
    if w <= max_side && h <= max_side {
        return img.clone();
    }
    img.resize(max_side, max_side, FilterType::CatmullRom)
}

fn encode_jpeg(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let mut out = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut out, quality);
    encoder
        .encode_image(&rgb)
        .map_err(|e| format!("JPEG encoding failed: {e}"))?;
    Ok(out)
}

fn encode_jpeg_within_limit(img: &DynamicImage, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut best = Vec::new();
    for quality in [88u8, 80, 72, 62, 52, 42] {
        best = encode_jpeg(img, quality)?;
        if best.len() <= max_bytes {
            return Ok(best);
        }
    }
    Ok(best)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};

    fn make_synthetic_png(w: u32, h: u32) -> Vec<u8> {
        let mut img = RgbImage::new(w, h);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = Rgb([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8]);
        }
        let dyn_img = DynamicImage::ImageRgb8(img);
        let mut buf = Cursor::new(Vec::new());
        dyn_img.write_to(&mut buf, ImageFormat::Png).unwrap();
        buf.into_inner()
    }

    #[test]
    fn dual_track_resizes_and_outputs_valid_jpegs() {
        let png = make_synthetic_png(2400, 1200);
        let res = process_dual_track_image(&png, VISION_HIGH_MAX_SIDE).unwrap();

        assert_eq!(res.orig_width, 1920);
        assert_eq!(res.orig_height, 960);
        assert!(res.orig_jpeg.len() <= ORIG_TARGET_BYTES);
        assert_eq!(&res.orig_jpeg[..3], &[0xFF, 0xD8, 0xFF]);

        assert_eq!(res.vision_width, 1280);
        assert_eq!(res.vision_height, 640);
        assert_eq!(&res.vision_jpeg[..3], &[0xFF, 0xD8, 0xFF]);
        assert!(res.vision_jpeg.len() < res.orig_jpeg.len());
    }

    #[test]
    fn choose_vision_side_scales_down_for_large_batches() {
        assert_eq!(choose_vision_max_side(0), 1280);
        assert_eq!(choose_vision_max_side(5), 1280);
        assert_eq!(choose_vision_max_side(6), 768);
        assert_eq!(choose_vision_max_side(11), 768);
    }
}
