---
name: gancook
description: Interact with a GanCook v2 family kitchen server via the standalone `gancook` CLI. Use when inspecting today's meals/menu context, importing Markdown/HTML recipes into GanCook dishes, logging grocery prep receipts and ingredients, uploading meal photos, recording dining outings, toggling orders/duties, or checking family cooking stats.
---

# GanCook v2 Agent Skill (`gancook` CLI)

Use the `gancook` CLI to read and update a family's GanCook v2 kitchen safely, idempotently, and with minimal token usage.

## Prerequisites & Verification

Before running mutating commands, verify credentials are configured (via `~/.gancook/config.json` or `GANCOOK_URL` + `GANCOOK_TOKEN` env vars):

```bash
gancook auth whoami --json
```

- **Never print, log, or echo `GANCOOK_TOKEN`** or `~/.gancook/config.json` contents in tool output or user messages.
- Always pass **`--json`** when reading data programmatically so output is clean, structured JSON.
- Always pass a deterministic **`--idempotency-key <key>`** on every write command (`meals create`, `meals upload-photo`, `meals outing`, `meals review`, `prep create`, `dishes batch-import`) so retries never duplicate records or photos.

---

## Step 1: Always Start with 1-Shot Context (`gancook context --json`)

Instead of calling multiple list endpoints, fetch the entire ~1.5 KB kitchen snapshot in one call:

```bash
gancook context --json
```

This single response gives you:
- `today` (`YYYY-MM-DD`, respecting the family's 02:00 business-day rollover), `timezone`, and `guessedSlot` (`breakfast | lunch | dinner | snack | late`).
- `user` (`id`, `name`, `isAdmin`) — all writes are attributed strictly to this member.
- `meals` — active meals for today & tomorrow (`id`, `title`, `date`, `mealType`, `status`, `kind`, `orderedDishNames`).
- `categories` — authoritative parent and child category IDs (`id`, `name`, `parentId`). Always map imported dishes to these exact `id` values.
- `dishes` — existing formal dish IDs and names (use this to avoid creating duplicate dishes and to look up `dishId` for ordering).
- `prepDishes` — existing prep-menu dishes (`wishlist` = 想吃清单, `learning` = 学做清单).
- `drinks` — active family drinks (`id`, `name`, `category`, `defaultTemp`, `defaultSugar`).
- `recentIngredients` & `recentVenues` — canonical naming history so new prep items, outings, and journals stay consistent with the family's existing terminology.

---

## Step 1.5: Intent Routing & Telegram Live Photo Rules (MUST FOLLOW)

Before choosing a write tool or CLI subcommand, classify the user's intent cleanly:

| User Intent | Primary Target | Required Action |
| :--- | :--- | :--- |
| Shares photos of a meal they cooked or ate (e.g. 「这是我做的饭 12.29 的」) | **Meal Photo Wall (`这顿的照片`)** | First locate/confirm the target `mealId` (`meals list --date` / `get_meal_detail`), then attach the photo via MCP `add_meal_photo` or CLI `gancook meals upload-photo` (optionally toggle cook duty if requested). **Do NOT create an unrequested 《尚膳司手札》 journal article.** If the user explicitly asks to also archive daily meal photos into 《尚膳司手札》, put that journal under category **`每日做饭`**. |
| Explicitly asks to write cooking reflections, recipe notes, or practice takeaways | **《尚膳司手札》 (`section="shouza"`)** | Use `journals create --section shouza` (or MCP `create_journal`), link `dishIds`, and set an appropriate category (e.g. `每日做饭` / `食谱心得` / `练菜复盘` / `厨房技巧`). |
| Shares restaurant/dining-out long-form review or exploration log | **《天子食经》 (`section="shijing"`)** | Use `journals create --section shijing` (or MCP `create_journal`) with `venue`, `city`, `category`, `scoreX10`, `cost`, `mediaIds`. |
| Shares dish plating photos for a menu recipe | **Dish Gallery (`dish_photos`)** | Use `gancook dishes add-photo <dish_id> --file ...` or `--media-asset-id <id>`. |

> **⚠️ CRITICAL — Telegram Live Photo Anti-Compression Rule**:
> Telegram's regular photo picker (**even with HD / 高清 enabled**) re-encodes JPEGs and **permanently strips XMP metadata and embedded MP4 video tracks** from Xiaomi / Pixel / Samsung / Huawei / OPPO / vivo Motion Photos!
> - **Android Motion Photo**: User **MUST** send as **File / 文件（不压缩原图）** in Telegram so the raw JPEG + trailing MP4 bytes survive intact.
> - **iPhone / Any Phone Paired Live Photo**: User **MUST** send the cover image **together with** its `.mov` / `.mp4` short clip.
> - **Agent check**: If the user says they sent a Live Photo / 实况照片, but the received file is a single compressed static JPEG (uploading to `POST /api/v1/media` yields `kind: "image"` with no `liveVideoPath`), **proactively notify the user** that Telegram photo compression stripped the live video track and ask them to resend via **「文件 / 原图不压缩」** or **「封面图 + MOV/MP4 短视频」**.

---

## Workflow A2: Manage Prep Menu (`预备菜单` · Agent Full CRUD Authority)

Your personal token (`recorder` / `manager` preset) includes **`write:prep_menu`**, giving you **full create, read, update, and delete authority** over prep-menu dishes (`menuStage = "prep"`, `prepKind = "wishlist" | "learning"`). Only an interactive admin session can promote a prep dish to the formal menu (`POST /api/v1/dishes/{id}/promote`); never attempt to overwrite `menuStage` to `"formal"`.

**Illustration / Hand-drawn SVG rule (REQUIRED when no real photo is provided):**
- Whenever creating or updating a prep dish without a real dish photo, you **MUST** provide a visual cover: either upload a generated dish illustration, or craft a clean, warm-toned minimalist hand-drawn **SVG** (`svgContent` in MCP or `--image ./dish.svg` in CLI, viewBox `0 0 320 240`, warm cream/terracotta/amber palette, **no `<script>`, no `on*=` handlers, no `<foreignObject>`, no external URLs**).

1. **List prep dishes**:
   ```bash
   gancook dishes list --stage prep --json
   gancook dishes list --stage prep --prep-kind learning --json
   ```
2. **Create a prep dish (with recipe notes & warm hand-drawn SVG)**:
   ```bash
   gancook dishes prep-create \
     --name "黑松露奶油蘑菇意面" \
     --prep-kind learning \
     --category main \
     --description "口蘑煎香加淡奶油与黑松露酱收汁" \
     --recipe-md "1. 意面煮8分钟\n2. 煸炒口蘑与蒜片\n3. 加入奶油与黑松露酱拌匀" \
     --image ./truffle_pasta.svg \
     --json \
     --idempotency-key "prep-dish-truffle-pasta"
   ```
3. **Add extra gallery photos to any dish (multi-photo support, static or Live Photo)**:
   ```bash
   gancook dishes add-photo <dish_id> --file ./plating.jpg --is-cover --json
   gancook dishes add-photo <dish_id> --media-asset-id <media_id> --json
   ```
4. **Delete a prep dish** (allowed for any prep dish with `write:prep_menu`):
   ```bash
   gancook dishes prep-delete <dish_id> --json
   ```

---

## Workflow D: Independent Drinks (`饮品`)

```bash
# List drinks and recent drink orders
gancook drinks list --json

# Place a standalone or meal-linked drink order
gancook drinks order <drink_id> --temp 少冰 --sugar 半糖 --note "加燕麦奶" --json \
  --idempotency-key "drink-order-20261229-01"
```

---

## Workflow E: Universal Live Photos (`实况照片`) & Dual-Section Journals (`天子食经` / `尚膳司手札`)

Universal Live Photo assets (`POST /api/v1/media`) can be attached to **Meal Photo Walls (`这顿的照片`)**, **Dish Galleries**, and **Food Journals (`天子食经` / `尚膳司手札`)**:
- **`shijing`（天子食经）**：外出探店、私房馆子与餐厅食记（支持同一店铺多次探访沉淀 `sameVenueHistory`、城市/菜系/评分/人均与多图/实况照片）。
- **`shouza`（尚膳司手札）**：居家做菜笔记、研发实验与食谱心得（支持长文 Markdown、过程实拍/实况照片及关联菜谱 `dishIds`；分类如 `每日做饭`、`食谱心得`、`练菜复盘`、`厨房技巧`）。

1. **Upload static or Live Photo to the universal media base** (`POST /api/v1/media`):
   - **Android Motion Photo** (Xiaomi / Pixel / Samsung / Huawei / OPPO / vivo raw JPEG sent as File): pass the positional `<IMAGE_PATH>` alone; GanCook splits the cover WebP + clean MP4 automatically in pure Rust (zero FFmpeg).
   - **iPhone / Paired Live Photo**: pass `<IMAGE_PATH>` + `--video <VIDEO_PATH>` (`.mov` / `.mp4`).
   ```bash
   gancook media upload ./cover.jpg --video ./live.mov --json \
     --idempotency-key "media-20261229-01"
   ```
   Then attach the returned `media.id` to a meal (`gancook meals upload-photo <meal_id> --media-asset-id <media_id>` or MCP `add_meal_photo`), dish gallery, or journal.
2. **Create a journal entry referencing uploaded `mediaId`(s)** (only when creating a genuine dining chronicle or cooking note):
   ```bash
   gancook journals create \
     --section shijing \
     --title "冬夜再访潮汕牛肉火锅" \
     --venue "八合里牛肉火锅" \
     --city "深圳" \
     --category "火锅" \
     --score-x10 48 \
     --media-id "<media_id_1>" \
     --media-id "<media_id_2>" \
     --body "匙柄和吊龙都很嫩，沙茶酱微甜不腻。" \
     --json \
     --idempotency-key "journal-20261229-01"
   ```
   For home cooking notes (`--section shouza`), also pass repeatable `--dish-id "<dish_id>"` to link dishes (and `--body @./note.md` for long Markdown).
3. **Query journals with multi-dimensional filters & facets**:
   ```bash
   gancook journals list --section shijing --city "深圳" --json
   gancook journals list --section shouza --category "每日做饭" --json
   ```

---

## Workflow A: Import Recipes from Markdown / HTML / Notes into GanCook

When the user hands you Markdown files, exported HTML cookbooks, web recipes, or plain-text recipe lists:

1. **Load existing taxonomy & menu**:
   ```bash
   gancook context --json
   ```
   Collect valid parent `categories` (`parentId == null`), their child `subcategories` (`parentId == parent.id`), and existing `dishes[].name` values.

2. **Extract & normalize dishes into a JSON file** (or stream via stdin):
   Each entry supports:
   - `name` (required, string, trimmed, max 30 chars; skip duplicates already in `dishes`)
   - `description` (optional, concise summary of key ingredients/method/flavor, max 200 chars)
   - `tags` (optional, array of up to 6 short tags, max 12 chars each, e.g. `["下饭", "快手", "家常"]`)
   - `category` (optional, **must be a valid top-level category `id`** from `context.categories`, e.g. `"stirfry"`, `"stew"`, `"soup"`, `"other"`)
   - `subcategory` (optional, **must be a valid child category `id`** whose `parentId == category`)
   - `pinned` (optional boolean, default `false`)

   Example `recipes_import.json`:
   ```json
   {
     "dishes": [
       {
         "name": "外婆红烧肉",
         "description": "五花肉焯水煸油，冰糖炒糖色，料酒生抽八角桂皮小火慢炖1小时收汁",
         "tags": ["硬菜", "下饭", "炖煮"],
         "category": "stew",
         "pinned": true
       },
       {
         "name": "蒜蓉清炒油麦菜",
         "description": "大火爆香蒜末，油麦菜快速翻炒断生，少许蚝油盐调味",
         "tags": ["快手", "素菜"],
         "category": "stirfry"
       }
     ]
   }
   ```
   *(Top-level JSON arrays `[ { ... }, ... ]` are also accepted directly; max 500 dishes per batch.)*

3. **Batch import safely**:
   ```bash
   gancook dishes batch-import ./recipes_import.json \
     --json \
     --idempotency-key "import-recipes-$(date +%Y%m%d-%H%M)"
   ```
   Or pipe directly without a temp file:
   ```bash
   gancook dishes batch-import - --json --idempotency-key "import-recipes-01" <<'EOF'
   [{"name":"酸辣土豆丝","description":"切细丝洗淀粉，干辣椒花椒炝锅大火快炒淋陈醋","tags":["快手","素菜"],"category":"stirfry"}]
   EOF
   ```
   Report `created` and `skipped` counts back to the user.

---

## Workflow B: Log Grocery Receipts & Prep Ledger Entries

When the user provides a grocery receipt photo, shopping list, or prep summary:

1. Call `gancook context --json` to get `today`, `guessedSlot`, and `recentIngredients` (prefer matching existing ingredient names where equivalent).
2. Build an items array following this exact schema:
   - `name` (required, max 30 chars)
   - `source`: `"bought"` (default), `"fridge"`, or `"other"`
   - `qty` (optional, e.g. `"1.2斤"`, `"2把"`, `"500g"`, max 20 chars)
   - `priceCents` (optional integer in **cents**, e.g. `¥28.50` -> `2850`)
3. Save the items JSON (or pass inline) and submit with optional `--image`:
   ```bash
   gancook prep create \
     --date 2026-12-28 \
     --slot dinner \
     --items-json @./prep_items.json \
     --note "生鲜超市买菜" \
     --image ./receipt.jpg \
     --json \
     --idempotency-key "prep-20261228-dinner-01"
   ```
   Note: Creating a prep log automatically links the member's `prep` duty for that date and slot.

---

## Workflow C: Upload Meal Photos & Record Meals / Outings / Reviews

1. **Find the target `meal_id`** from `gancook context --json` (or `gancook meals list --date YYYY-MM-DD --json`).
   - If the target meal is ambiguous (e.g. two meals on the same date or unclear lunch vs dinner), **ask the user before writing**.
   - If no meal exists yet and the user asks to create one:
     ```bash
     gancook meals create \
       --meal-type dinner \
       --date 2026-12-28 \
       --dining-time 18:30 \
       --deadline 17:30 \
       --title "家常晚餐" \
       --json \
       --idempotency-key "meal-20261228-dinner"
     ```
2. **Upload photos or Live Photos safely** (server handles WebP conversion, thumbnail generation, Android Motion Photo auto-split, and paired MOV/MP4 Live Photos automatically):
   ```bash
   # Static photo or raw Android Motion Photo JPEG
   gancook meals upload-photo <meal_id> ./dish_photo.jpg \
     --source meal \
     --json \
     --idempotency-key "photo-<meal_id>-01"

   # Paired iPhone / universal Live Photo (cover + MOV/MP4)
   gancook meals upload-photo <meal_id> ./cover.jpg \
     --video ./live.mov \
     --source meal \
     --json \
     --idempotency-key "photo-<meal_id>-02"

   # Reuse an existing universal media asset ID from `gancook media upload`
   gancook meals upload-photo <meal_id> \
     --media-asset-id <media_id> \
     --source meal \
     --json \
     --idempotency-key "photo-<meal_id>-03"
   ```
   *(Via MCP, call `add_meal_photo` with `mealId` + `mediaAssetId` or `imageBase64`, and verify existing meal photos with `get_meal_detail`.)*
   Use `--source review` only when attaching photos specifically to a review (max 6 review photos per member per meal; max 60 total photos per meal).
3. **Toggle dish orders** (only while meal `status == "ordering"` and before deadline):
   ```bash
   gancook meals order <meal_id> <dish_id> --json
   ```
4. **Record dining-out details** (switches meal `kind` to `"out"` while preserving any home dish orders):
   ```bash
   gancook meals outing <meal_id> \
     --venue "潮汕牛肉火锅" \
     --category meal \
     --total 268.00 \
     --headcount 3 \
     --paid 248.00 \
     --json \
     --idempotency-key "outing-<meal_id>-01"
   ```
5. **Submit a meal review** (only when meal `status == "done"`):
   ```bash
   gancook meals review <meal_id> \
     --score-x10 48 \
     --comment "清蒸鱼非常鲜嫩" \
     --json \
     --idempotency-key "review-<meal_id>-01"
   ```
   Pass `--dims-json '{"taste":49,"aroma":47,"presentation":46,"heat":48,"portion":46,"value":48}'` (or `@dims.json`) to submit a 6-axis `sci` review.
6. **Toggle personal duties** (`prep | cook | clean`):
   ```bash
   gancook duties toggle --date 2026-12-28 --slot dinner --kind cook --json
   ```

---

## Safety Guardrails & Error Handling

- **Respect minimal scopes**: API tokens cannot change passwords, manage family members, edit R2/S3 storage, or import full backups (`403 SESSION_REQUIRED`).
- **Handle `403 TOKEN_SCOPE_DENIED` cleanly**: Report the exact missing scope (e.g. `write:prep`, `write:photos`, `write:dishes:create`) and instruct the user to update/reissue their personal token in GanCook **`/me` → API 与 Agent 接入**.
- **Never delete historical data**: `gancook prep delete <id>` is strictly for undoing a mistaken entry created by the same user within 24 hours (requires `delete:own_recent`). Always confirm with the user before deleting any record unless undoing an immediate error from the current turn.
- **Avoid duplicate writes on retry**: Re-use the exact same `--idempotency-key` if a network timeout occurs during a write so GanCook returns the cached response instead of duplicating data.
