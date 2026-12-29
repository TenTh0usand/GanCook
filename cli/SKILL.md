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

## Workflow A2: Manage Prep Menu (`预备菜单` · Agent Full CRUD Authority)

Your personal token (`recorder` / `manager` preset) includes **`write:prep_menu`**, giving you **full create, read, update, and delete authority** over prep-menu dishes (`menuStage = "prep"`, `prepKind = "wishlist" | "learning"`). Only an interactive admin session can promote a prep dish to the formal menu (`POST /api/v1/dishes/{id}/promote`); never attempt to overwrite `menuStage` to `"formal"`.

**Illustration / Hand-drawn SVG rule (REQUIRED when no real photo is provided):**
- Whenever creating or updating a prep dish without a real dish photo, you **MUST** provide a visual cover: either upload a generated dish illustration, or craft a clean, warm-toned minimalist hand-drawn **SVG** (`svgContent` in MCP or `--svg` / `.svg` file in CLI, viewBox `0 0 320 240`, warm cream/terracotta/amber palette, **no `<script>`, no `on*=` handlers, no `<foreignObject>`, no external URLs**).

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
     --svg ./truffle_pasta.svg \
     --json \
     --idempotency-key "prep-dish-truffle-pasta"
   ```
3. **Add extra gallery photos to any dish (multi-photo support)**:
   ```bash
   gancook dishes add-photo <dish_id> ./plating.jpg --set-cover --json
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

## Workflow E: Live Photos (`实况照片`) & Dual-Section Journals (`天子食经` / `尚膳司手札`)

GanCook supports two long-form culinary journal sections sharing one unified framework:
- **`shijing`（天子食经）**：外出探店、私房馆子与餐厅食记（支持同一店铺多次探访沉淀 `sameVenueHistory`、城市/菜系/评分/人均与多图/实况照片）。
- **`shouza`（尚膳司手札）**：居家做菜笔记、研发实验与食谱心得（支持长文 Markdown、过程实拍/实况照片及关联菜谱 `dishIds`）。

1. **Upload static or Live Photo to the universal media base** (`POST /api/v1/media`):
   - **Android Motion Photo** (Pixel/Xiaomi/Samsung raw JPEG): pass `--image` alone; GanCook splits the cover WebP + embedded MP4 automatically in pure Rust (zero FFmpeg).
   - **iPhone / Paired Live Photo**: pass `--image` + `--video` (`.mov` / `.mp4`).
   ```bash
   gancook media upload --image ./cover.jpg --video ./live.mov --json \
     --idempotency-key "media-20261229-01"
   ```
2. **Create a journal entry referencing uploaded `mediaId`(s)**:
   ```bash
   gancook journals create \
     --section shijing \
     --title "冬夜再访潮汕牛肉火锅" \
     --venue "八合里牛肉火锅" \
     --city "深圳" \
     --category "火锅" \
     --score-x10 48 \
     --cost 268.00 \
     --headcount 3 \
     --media-ids "<media_id_1>,<media_id_2>" \
     --body-md "匙柄和吊龙都很嫩，沙茶酱微甜不腻。" \
     --json \
     --idempotency-key "journal-20261229-01"
   ```
   For home cooking notes (`--section shouza`), also pass `--dish-ids "<dish_id_1>,<dish_id_2>"` to link dishes.
3. **Query journals with multi-dimensional filters & facets**:
   ```bash
   gancook journals list --section shijing --city "深圳" --min-score 4.5 --json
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
2. **Upload photos safely** (server handles WebP conversion & thumbnail generation automatically):
   ```bash
   gancook meals upload-photo <meal_id> ./dish_photo.jpg \
     --source meal \
     --json \
     --idempotency-key "photo-<meal_id>-01"
   ```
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
