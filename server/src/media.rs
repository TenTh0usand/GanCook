use crate::error::{AppError, AppResult};
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader};
use std::io::Cursor;

pub const MAX_IMAGE_UPLOAD_BYTES: usize = 15 * 1024 * 1024;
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
