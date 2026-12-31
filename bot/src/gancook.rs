use reqwest::multipart::{Form, Part};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KitchenContext {
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub family_name: String,
    #[serde(default)]
    pub timezone: String,
    #[serde(default)]
    pub today: String,
    #[serde(default)]
    pub now_sec: i64,
    #[serde(default)]
    pub guessed_slot: String,
    #[serde(default)]
    pub user: Option<ContextUser>,
    #[serde(default)]
    pub meals: Vec<ContextMeal>,
    #[serde(default)]
    pub categories: Vec<ContextCategory>,
    #[serde(default)]
    pub dishes: Vec<ContextDish>,
    #[serde(default)]
    pub prep_dishes: Vec<ContextPrepDish>,
    #[serde(default)]
    pub drinks: Vec<ContextDrink>,
    #[serde(default)]
    pub recent_ingredients: Vec<String>,
    #[serde(default)]
    pub recent_venues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextPrepDish {
    pub id: String,
    pub name: String,
    pub prep_kind: Option<String>,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    #[serde(default)]
    pub has_image: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDrink {
    pub id: String,
    pub name: String,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextUser {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub is_admin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextMeal {
    pub id: String,
    pub title: Option<String>,
    pub date: String,
    pub meal_type: String,
    pub status: String,
    pub kind: String,
    #[serde(default)]
    pub ordered_dish_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextCategory {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDish {
    pub id: String,
    pub name: String,
    pub category: Option<String>,
    pub subcategory: Option<String>,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepItemPayload {
    pub name: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qty: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub price_cents: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct CreatePrepRequest {
    pub date: String,
    pub slot: String,
    pub note: Option<String>,
    pub items: Vec<PrepItemPayload>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMealRequest {
    pub meal_type: String,
    pub date: String,
    pub dining_time: String,
    pub deadline: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutingRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub venue_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    /// Amount in yuan (GanCook server converts yuan -> cents).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headcount: Option<i64>,
    /// Amount in yuan (GanCook server converts yuan -> cents).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paid: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDishRequest {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subcategory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pinned: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDishesResponse {
    pub created: usize,
    pub skipped: usize,
    #[serde(default)]
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleOrderResponse {
    pub ordered: bool,
    pub dish_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitReviewRequest {
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score_x10: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dims: Option<HashMap<String, i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePrepDishRequest {
    pub name: String,
    pub menu_stage: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prep_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipe_md: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subcategory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub svg_image: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDrinkOrderRequest {
    pub drink_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meal_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sugar: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateJournalRequest {
    pub section: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub body_md: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visited_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub venue_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub city: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub district: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cuisine_category: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score_x10: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headcount: Option<i64>,
    #[serde(default)]
    pub media_ids: Vec<String>,
    #[serde(default)]
    pub dish_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedMediaAsset {
    pub id: String,
    pub kind: String,
    pub image_path: String,
    pub live_video_path: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UploadMediaResponse {
    media: UploadedMediaAsset,
}

#[derive(Debug, Deserialize)]
struct DishEnvelope {
    dish: IdResponse,
}

#[derive(Debug, Deserialize)]
struct DrinkOrderEnvelope {
    order: IdResponse,
}

#[derive(Debug, Deserialize)]
struct IdResponse {
    id: String,
}

#[derive(Debug, Deserialize)]
struct UploadPhotoResponse {
    photo: IdResponse,
}

#[derive(Debug, Deserialize)]
struct ApiErrorEnvelope {
    error: ApiErrorBody,
}

#[derive(Debug, Deserialize)]
struct ApiErrorBody {
    code: String,
    message: String,
}

#[derive(Clone)]
pub struct GanCookClient {
    http: Client,
    base_url: String,
    token: String,
}

impl GanCookClient {
    pub fn new(base_url: String, token: String) -> Result<Self, String> {
        let http = Client::builder()
            .use_rustls_tls()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|e| format!("Failed to build GanCook HTTP client: {e}"))?;
        Ok(Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            token,
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn auth_header(&self) -> String {
        format!("Bearer {}", self.token)
    }

    pub async fn get_agent_context(&self) -> Result<KitchenContext, String> {
        let resp = self
            .http
            .get(self.url("/api/v1/agent/context"))
            .header("Authorization", self.auth_header())
            .send()
            .await
            .map_err(|e| format!("GET /api/v1/agent/context failed: {e}"))?;

        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("Failed reading /api/v1/agent/context body: {e}"))?;
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        serde_json::from_str(&text)
            .map_err(|e| format!("Failed decoding /api/v1/agent/context JSON: {e}"))
    }

    pub async fn create_prep(
        &self,
        req: &CreatePrepRequest,
        image_jpeg: Option<Vec<u8>>,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let items_json = serde_json::to_string(&req.items)
            .map_err(|e| format!("Serialize prep items failed: {e}"))?;

        let mut form = Form::new()
            .text("date", req.date.clone())
            .text("slot", req.slot.clone())
            .text("items", items_json);

        if let Some(note) = &req.note {
            let trimmed = note.trim();
            if !trimmed.is_empty() {
                form = form.text("note", trimmed.to_string());
            }
        }

        if let Some(bytes) = image_jpeg {
            let part = Part::bytes(bytes)
                .file_name("receipt.jpg")
                .mime_str("image/jpeg")
                .map_err(|e| format!("Invalid JPEG mime: {e}"))?;
            form = form.part("image", part);
        }

        let resp = self
            .http
            .post(self.url("/api/v1/prep"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/prep failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        let parsed: IdResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid create_prep response: {e}"))?;
        Ok(parsed.id)
    }

    pub async fn create_meal(
        &self,
        req: &CreateMealRequest,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let resp = self
            .http
            .post(self.url("/api/v1/meals"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/meals failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        let parsed: IdResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid create_meal response: {e}"))?;
        Ok(parsed.id)
    }

    pub async fn upload_meal_photo(
        &self,
        meal_id: &str,
        source: &str,
        image_jpeg: Vec<u8>,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let part = Part::bytes(image_jpeg)
            .file_name("photo.jpg")
            .mime_str("image/jpeg")
            .map_err(|e| format!("Invalid JPEG mime: {e}"))?;

        let form = Form::new()
            .text("source", source.to_string())
            .part("file", part);

        let resp = self
            .http
            .post(self.url(&format!("/api/v1/meals/{meal_id}/photos")))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/meals/{meal_id}/photos failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        let parsed: UploadPhotoResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid upload_meal_photo response: {e}"))?;
        Ok(parsed.photo.id)
    }

    pub async fn attach_meal_photo_media(
        &self,
        meal_id: &str,
        source: &str,
        media_asset_id: &str,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let resp = self
            .http
            .post(self.url(&format!("/api/v1/meals/{meal_id}/photos")))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(&serde_json::json!({
                "mediaAssetId": media_asset_id,
                "source": source,
            }))
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/meals/{meal_id}/photos (mediaAssetId) failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        let parsed: UploadPhotoResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid attach_meal_photo_media response: {e}"))?;
        Ok(parsed.photo.id)
    }

    pub async fn save_outing(
        &self,
        meal_id: &str,
        req: &SaveOutingRequest,
        idempotency_key: &str,
    ) -> Result<(), String> {
        let resp = self
            .http
            .put(self.url(&format!("/api/v1/meals/{meal_id}/outing")))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("PUT /api/v1/meals/{meal_id}/outing failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        Ok(())
    }

    pub async fn batch_create_dishes(
        &self,
        dishes: &[BatchDishRequest],
        idempotency_key: &str,
    ) -> Result<BatchDishesResponse, String> {
        let body = serde_json::json!({ "dishes": dishes });
        let resp = self
            .http
            .post(self.url("/api/v1/dishes/batch"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/dishes/batch failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        serde_json::from_str(&text)
            .map_err(|e| format!("Invalid batch_create_dishes response: {e}"))
    }

    pub async fn toggle_order(
        &self,
        meal_id: &str,
        dish_id: &str,
        idempotency_key: Option<&str>,
    ) -> Result<ToggleOrderResponse, String> {
        let mut req = self
            .http
            .post(self.url(&format!("/api/v1/meals/{meal_id}/orders/toggle")))
            .header("Authorization", self.auth_header())
            .json(&serde_json::json!({ "dishId": dish_id }));

        if let Some(key) = idempotency_key {
            req = req.header("Idempotency-Key", key);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/meals/{meal_id}/orders/toggle failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }

        serde_json::from_str(&text).map_err(|e| format!("Invalid toggle_order response: {e}"))
    }

    pub async fn submit_review(
        &self,
        meal_id: &str,
        req: &SubmitReviewRequest,
        idempotency_key: &str,
    ) -> Result<(), String> {
        let resp = self
            .http
            .put(self.url(&format!("/api/v1/meals/{meal_id}/review")))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("PUT /api/v1/meals/{meal_id}/review failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        Ok(())
    }

    pub async fn upload_media(
        &self,
        image_bytes: Vec<u8>,
        image_name: &str,
        image_mime: &str,
        video: Option<(Vec<u8>, &str, &str)>,
        idempotency_key: &str,
    ) -> Result<UploadedMediaAsset, String> {
        let img_part = Part::bytes(image_bytes)
            .file_name(image_name.to_string())
            .mime_str(image_mime)
            .map_err(|e| format!("Invalid image mime: {e}"))?;
        let mut form = Form::new().part("image", img_part);
        if let Some((vbytes, vname, vmime)) = video {
            let vid_part = Part::bytes(vbytes)
                .file_name(vname.to_string())
                .mime_str(vmime)
                .map_err(|e| format!("Invalid video mime: {e}"))?;
            form = form.part("video", vid_part);
        }

        let resp = self
            .http
            .post(self.url("/api/v1/media"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/media failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        let parsed: UploadMediaResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid upload_media response: {e}"))?;
        Ok(parsed.media)
    }

    pub async fn create_prep_dish(
        &self,
        req: &CreatePrepDishRequest,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let resp = self
            .http
            .post(self.url("/api/v1/dishes"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/dishes failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        let parsed: DishEnvelope = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid create_prep_dish response: {e}"))?;
        Ok(parsed.dish.id)
    }

    pub async fn create_drink_order(
        &self,
        req: &CreateDrinkOrderRequest,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let resp = self
            .http
            .post(self.url("/api/v1/drink-orders"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/drink-orders failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        let parsed: DrinkOrderEnvelope = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid create_drink_order response: {e}"))?;
        Ok(parsed.order.id)
    }

    pub async fn create_journal(
        &self,
        req: &CreateJournalRequest,
        idempotency_key: &str,
    ) -> Result<String, String> {
        let resp = self
            .http
            .post(self.url("/api/v1/journals"))
            .header("Authorization", self.auth_header())
            .header("Idempotency-Key", idempotency_key)
            .json(req)
            .send()
            .await
            .map_err(|e| format!("POST /api/v1/journals failed: {e}"))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        let parsed: IdResponse = serde_json::from_str(&text)
            .map_err(|e| format!("Invalid create_journal response: {e}"))?;
        Ok(parsed.id)
    }

    pub async fn delete_media(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/media/{id}")).await
    }

    pub async fn delete_drink_order(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/drink-orders/{id}")).await
    }

    pub async fn delete_journal(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/journals/{id}")).await
    }

    pub async fn delete_prep(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/prep/{id}")).await
    }

    pub async fn delete_photo(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/photos/{id}")).await
    }

    pub async fn delete_meal(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/meals/{id}")).await
    }

    pub async fn delete_dish(&self, id: &str) -> Result<(), String> {
        self.delete_resource(&format!("/api/v1/dishes/{id}")).await
    }

    async fn delete_resource(&self, path: &str) -> Result<(), String> {
        let resp = self
            .http
            .delete(self.url(path))
            .header("Authorization", self.auth_header())
            .send()
            .await
            .map_err(|e| format!("DELETE {path} failed: {e}"))?;

        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            // Already deleted; treat undo as idempotent success.
            return Ok(());
        }
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_api_error(status, &text));
        }
        Ok(())
    }
}

fn format_api_error(status: StatusCode, body: &str) -> String {
    if let Ok(env) = serde_json::from_str::<ApiErrorEnvelope>(body) {
        return format!(
            "HTTP {} [{}]: {}",
            status.as_u16(),
            env.error.code,
            env.error.message
        );
    }
    let snippet: String = body.trim().chars().take(160).collect();
    if snippet.is_empty() {
        format!("HTTP {}", status.as_u16())
    } else {
        format!("HTTP {}: {snippet}", status.as_u16())
    }
}
