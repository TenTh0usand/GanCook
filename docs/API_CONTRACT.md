# GanCook v2 Shared REST API Contract (`/api/v1/*`)

> **Conventions**:
> - All JSON request/response keys use **`camelCase`** (`#[serde(rename_all = "camelCase")]` in Rust).
> - All errors return `{ "error": { "code": "<MACHINE_CODE>", "message": "<human readable>" } }` with semantic HTTP status (`400`, `401`, `403`, `404`, `409`, `413`, `429`, `500`).
> - All timestamps are Unix seconds (`number`), dates are `YYYY-MM-DD`, times are `HH:MM`, amounts are integer `cents`, scores are integer `scoreX10` (`10..=50`).
> - Image paths stored in DB (e.g. `dishes/<uuid>.webp` or `s3/photos/<id>.webp`) are served at relative URL `/api/uploads/<path>`.
> - Auth: HttpOnly cookie `gancook_session` (HS256 JWT, 30d, `SameSite=Lax`, `Secure` auto-detected from `COOKIE_SECURE`, `X-Forwarded-Proto`, `Forwarded`, or `CF-Visitor`) **OR** `Authorization: Bearer <api_token>` (for external AI Agents).
> - SPA fallback: Any non-`/api/*` GET request without a matching embedded static file serves `index.html`.

---

## 1. Health & Bootstrap
- `GET /api/v1/health` (Public)
  - Response `200`: `{ ok: true, version: "2.0.0", engine: "rust-axum", dbOk: true, uptimeSec: number }`
- `GET /api/v1/bootstrap` (Public; returns auth state + initial family data if logged in)
  - Response `200`:
    ```ts
    {
      version: string;
      setupNeeded: boolean;
      familyName: string;
      registrationOpen: boolean;
      hasJoinCode: boolean;
      timezone: string;
      today: string; // YYYY-MM-DD (02:00 business day)
      user: UserSummary | null;
      members: UserSummary[]; // only populated if user != null, OR login picker list (id, name, avatarPath, isAdmin) always returned when !setupNeeded!
      upcomingCount: number;
      todayPrepCount: number;
    }
    ```
    *Note*: Return `members` (id, name, avatarPath, isAdmin — never `passwordHash`!) whenever `!setupNeeded` so `/login` avatar grid renders in 1 round-trip!

---

## 2. Authentication & Profile
- `POST /api/v1/auth/setup` (Public, only when `users` is empty)
  - Body: `{ familyName?: string, name: string, pin: string }`
  - Response `200`: `{ user: UserSummary }` + `Set-Cookie: gancook_session=...`
- `POST /api/v1/auth/login` (Public, rate-limited 20 fails / 5 min per name+IP)
  - Body: `{ name: string, pin: string }`
  - Response `200`: `{ user: UserSummary }` + `Set-Cookie`
- `POST /api/v1/auth/register` (Public, requires `registrationOpen == true`)
  - Body: `{ name: string, pin: string, joinCode?: string }`
  - Response `200`: `{ user: UserSummary }` + `Set-Cookie`
- `POST /api/v1/auth/logout` (Auth)
  - Response `200`: `{ ok: true }` + clear cookie
- `POST /api/v1/auth/change-password` (Auth)
  - Body: `{ oldPin: string, newPin: string }`
  - Response `200`: `{ ok: true }`
- `PATCH /api/v1/me` (Auth, `multipart/form-data`: `name`, optional `avatar` file)
  - Response `200`: `{ user: UserSummary }` + refreshed `Set-Cookie`

---

## 3. Meals, Orders, Outing & Duties
- `GET /api/v1/meals` (Auth)
  - Query: `scope?: "home" | "all"` (`home` returns today+3d upcoming & today done; `all` returns paginated/full list), `kind?: "all" | "home" | "out"`, `q?: string`, `date?: string`
  - Response `200`:
    ```ts
    {
      today: string;
      meals: MealListItem[];
    }
    ```
    where `MealListItem`:
    ```ts
    {
      id: string;
      title: string | null;
      mealType: "breakfast" | "lunch" | "dinner" | "snack" | "late";
      date: string;
      diningTime: number;
      orderDeadline: number;
      status: "ordering" | "cooking" | "done" | "cancelled";
      kind: "home" | "out";
      isAuto: boolean;
      cooks: UserSummary[];
      orderCount: number;
      dishNames: string[];
      avgScoreX10: number | null;
      reviewCount: number;
      photoCount: number;
      coverThumbPath: string | null;
      outCategory: "meal" | "drink" | "dessert" | "snack" | null;
      venueName: string | null;
      totalCents: number | null;
      headcount: number | null;
      paidCents: number | null;
      companions: UserSummary[];
    }
    ```
- `POST /api/v1/meals` (Auth)
  - Body: `{ mealType: string, date: string, diningTime: string, deadline: string, title?: string }` (`diningTime`/`deadline` in `HH:MM`)
  - Response `201`: `{ id: string, meal: MealListItem }`
- `GET /api/v1/meals/:id` (Auth)
  - Response `200`: `MealDetail`:
    ```ts
    {
      meal: MealListItem & { createdBy: string | null; createdAt: number };
      canManage: boolean;
      canDelete: boolean;
      canOrder: boolean;
      orders: Array<{
        dishId: string;
        dishName: string;
        dishImagePath: string | null;
        dishCategory: string | null;
        users: UserSummary[];
        orderedByMe: boolean;
      }>;
      myOrderDishIds: string[];
      roles: {
        prep: UserSummary[];
        cook: UserSummary[];
        clean: UserSummary[];
      };
      myRoles: { prep: boolean; cook: boolean; clean: boolean };
      photos: Array<{
        id: string;
        userId: string | null;
        userName: string | null;
        userAvatarPath: string | null;
        source: "meal" | "review";
        path: string;
        thumbPath: string;
        width: number | null;
        height: number | null;
        createdAt: number;
        votes: number;
        voters: UserSummary[];
        votedByMe: boolean;
        canDelete: boolean;
      }>;
      coverPhotoId: string | null;
      myVotePhotoId: string | null;
      reviews: Array<{
        id: string;
        userId: string;
        userName: string;
        userAvatarPath: string | null;
        rating: number;
        scoreX10: number;
        mode: "simple" | "sci";
        dims: Record<string, number> | null;
        comment: string | null;
        createdAt: number;
      }>;
      myReview: ReviewItem | null;
      avgDims: Record<string, number> | null;
      venues: string[]; // recent venue names for autocomplete
    }
    ```
- `DELETE /api/v1/meals/:id` (CreatorOrAdmin) -> `{ ok: true }` (MUST delete associated `meal_photos` storage files too!)
- `PATCH /api/v1/meals/:id/status` (Auth for `cooking`/`done`; CreatorOrAdminOrCook for `cancelled`/`ordering`)
  - Body: `{ status: "ordering" | "cooking" | "done" | "cancelled" }`
  - Response `200`: `{ status: string }`
- `PATCH /api/v1/meals/:id/kind` (Auth)
  - Body: `{ kind: "home" | "out" }`
  - Response `200`: `{ kind: string }`
- `PUT /api/v1/meals/:id/outing` (Auth)
  - Body: `{ venueName?: string, category?: string, total?: string | number, headcount?: string | number, paid?: string | number, companions?: string[] }`
  - Response `200`: `{ ok: true }`
- `POST /api/v1/meals/:id/cook-toggle` (Auth) -> `{ isCook: boolean }`
- `POST /api/v1/meals/:id/orders/toggle` (Auth)
  - Body: `{ dishId: string }`
  - Response `200`: `{ ordered: boolean, dishId: string }`

---

## 4. Photos, Voting & Reviews
- `POST /api/v1/meals/:id/photos` (Auth, `multipart/form-data`: `file`, optional `source` = `"meal" | "review"`)
  - Validates magic bytes (accepts empty MIME with valid image extension!). Generates main WebP (max 1600px, q82) + thumb WebP (max 480px, q76). Limits: 15MB/file, 60 photos/meal, 6 review photos/user/meal.
  - Response `201`: `{ photo: PhotoItem }`
- `DELETE /api/v1/photos/:id` (OwnerOrAdmin) -> `{ ok: true }`
- `POST /api/v1/meals/:id/photo-vote` (Auth)
  - Body: `{ photoId: string }`
  - Response `200`: `{ myVotePhotoId: string | null, coverPhotoId: string | null }`
- `PUT /api/v1/meals/:id/review` (Auth, requires `meal.status == "done"`)
  - Body: `{ mode?: "simple" | "sci", scoreX10?: number, dims?: Record<string, number>, comment?: string }`
  - Response `200`: `{ ok: true }`

---

## 5. Dishes, Categories, Menus & Cook Logs
- `GET /api/v1/menu` (Auth)
  - Query: `includeArchived?: "1"`
  - Response `200`:
    ```ts
    {
      categories: CategoryItem[]; // sorted parents + children
      dishes: DishItem[]; // with cookTotal, cookRecent90, isNew (<=14d), canEdit, recentLogs
      posters: Array<{
        id: string;
        dishId: string;
        dishName: string;
        title: string | null;
        posterPath: string | null;
        dishImagePath: string | null;
        cookCount: number;
        isAuto: boolean;
      }>;
      topDishes: DishItem[]; // top 6 by cookTotal > 0
      everydayFallbackAll: boolean;
    }
    ```
- `POST /api/v1/dishes` (Auth, `multipart/form-data` OR `application/json`)
  - Fields: `name`, `description?`, `tags?`, `category?`, `subcategory?`, `pinned?`, `image?`
  - Response `201`: `{ dish: DishItem }`
- `POST /api/v1/dishes/batch` (Auth — **Agent-First endpoint!**)
  - Body: `{ dishes: Array<{ name, description?, tags?, category?, subcategory?, pinned? }> }`
  - Response `200`: `{ created: number, skipped: number, ids: string[] }`
- `PUT /api/v1/dishes/:id` (OwnerOrAdmin, `multipart/form-data` OR JSON; supports `removeImage=1`) -> `{ dish: DishItem }`
- `PATCH /api/v1/dishes/:id/status` (OwnerOrAdmin)
  - Body: `{ status: "active" | "archived" }` -> `{ ok: true }`
- `DELETE /api/v1/dishes/:id` (OwnerOrAdmin) -> `{ ok: true }`
- `POST /api/v1/dishes/:id/cook-logs` (Auth)
  - Body: `{ date?: string }` -> `{ id: string, date: string }`
- `DELETE /api/v1/cook-logs/:id` (OwnerOrAdmin) -> `{ ok: true }`

---

## 6. Prep Ledger, Duties & Stats
- `GET /api/v1/prep` (Auth)
  - Query: `date?: string` (defaults to `today`)
  - Response `200`:
    ```ts
    {
      date: string;
      today: string;
      daySpentCents: number;
      weekSpentCents: number;
      prepMembers: UserSummary[];
      logs: PrepLogItem[]; // each with items[], user, slot, note, imagePath, canEdit
      suggestions: string[]; // recent ingredient names
    }
    ```
- `POST /api/v1/prep` (Auth, `multipart/form-data`: `date`, `slot`, `note?`, `items` JSON string, `image?`) -> `{ id: string }`
- `PUT /api/v1/prep/:id` (OwnerOrAdmin, `multipart/form-data`: same + `removeImage?`) -> `{ ok: true }`
- `DELETE /api/v1/prep/:id` (OwnerOrAdmin) -> `{ ok: true }`
- `GET /api/v1/duties` (Auth)
  - Query: `date?: string` (returns requested date + yesterday summary for Me page)
  - Response `200`: `{ today: string, yesterday: string, todaySlots: Record<Slot, {prep,cook,clean}>, yesterdaySlots: Record<Slot, {prep,cook,clean}>, counts: {prep,cook,order,clean} }`
- `POST /api/v1/duties/toggle` (Auth, strictly self)
  - Body: `{ date: string, slot: string, kind: "prep" | "cook" | "clean" }` -> `{ active: boolean }`
- `GET /api/v1/stats` (Auth)
  - Response `200`:
    ```ts
    {
      today: string;
      weeks: number; // 18
      members: Array<{
        user: UserSummary;
        streak: number;
        totals: { prep: number; cook: number; order: number; clean: number; all: number };
        days: Record<string, { prep: number; prepRaw: number; cook: number; order: number; clean: number; cleanRaw: number }>;
      }>;
    }
    ```

---

## 7. Admin, Storage, Backup & Media
- `GET /api/v1/admin/overview` (Admin)
  - Returns `{ settings, schedules, categories, features, members, storage, apiTokens, version }`
- `PUT /api/v1/admin/settings` (Admin) -> `{ ok: true }`
- `POST /api/v1/admin/schedules` / `PUT /api/v1/admin/schedules/:id` / `DELETE /api/v1/admin/schedules/:id` (Admin)
- `POST /api/v1/admin/schedules/run` (Admin) & `GET /api/cron/tick` (CronSecret or Admin) -> `{ created, started, finished, purged }`
- `PATCH /api/v1/admin/members/:id` (`{ isAdmin: boolean }`) & `DELETE /api/v1/admin/members/:id` (Admin)
- `POST /api/v1/admin/categories` / `PUT /api/v1/admin/categories/:id` / `POST /api/v1/admin/categories/:id/move` (`{ dir: "up"|"down" }`) / `DELETE /api/v1/admin/categories/:id` (Admin)
- `POST /api/v1/admin/features` / `PUT /api/v1/admin/features/:id` / `POST /api/v1/admin/features/:id/move` / `DELETE /api/v1/admin/features/:id` (Admin, multipart for `poster`)
- `POST /api/v1/admin/storage/test` (Admin) -> `{ ok: boolean, step?: string, message?: string, latencyMs?: number }`
- `PUT /api/v1/admin/storage` (Admin) -> `{ ok: true }`
- `POST /api/v1/admin/tokens` / `DELETE /api/v1/admin/tokens/:id` (Admin — create/revoke AI Agent Bearer tokens!)
- `GET /api/admin/export?kind=full|dishes` (Admin, also aliased at `/api/v1/admin/export`) -> `application/json` download (`gancook-backup` v1 compatible)
- `POST /api/admin/import` (Admin, also aliased at `/api/v1/admin/import`, multipart `file` up to 100MB) -> `{ ok: true, summary: {...} }`
- `GET /api/uploads/*path` (Public or Auth-compatible; serves local file with immutable cache, or S3 302 / signed proxy)

---

## 8. Fridge / Cold Storage Inventory (`/api/v1/fridge/*` & MCP)
- `GET /api/v1/fridge/items` (Auth; Token requires `read:prep` or `read:meals` — satisfied by `read:all`)
  - Query: `status?: "all" | "in_stock" | "consumed" | "discarded"` (default `"in_stock"`), `zone?: "freezer" | "chilled" | "crisper" | "door" | "pantry"`, `category?: "vegetable" | "meat" | "seafood" | "fruit" | "dairy_egg" | "drink" | "condiment" | "cooked" | "other"`, `expiringSoon?: "1" | "true"`, `q?: string`
  - Response `200`: `{ items: FridgeItem[], summary: FridgeSummary }`
    - Each `FridgeItem` includes `stickerKey: string | null`, `daysRemaining: number | null`, `expiryState: "expired" | "soon" | "fresh" | "none"`, `canDelete: boolean`.
    - `FridgeSummary`: `{ totalInStock, expiringSoonCount, expiredCount, consumedTodayCount, byZone: { freezer, chilled, crisper, door, pantry } }` (always computed across the entire current family).
- `POST /api/v1/fridge/items` (Auth; Token requires `write:prep`, `write:prep_menu`, or `write:meals:manage`; 40MB body limit; supports `Idempotency-Key`)
  - Accepts `application/json` (bare single `{ name, ... }`, wrapped `{ item: {...} }`, or batch `{ items: [...] }` up to 50 items — `>50` returns `400 TOO_MANY_ITEMS`) OR `multipart/form-data` (form fields + optional `file`/`image` WebP+thumb pipeline).
  - Supports `stickerKey` (optional, <= 40 chars), `mediaAssetId`, `imageBase64`, and automatic shelf-life estimation when `expiresAt` is omitted and `autoEstimateExpiry !== false`.
  - Response `201`: `{ items: FridgeItem[], item: FridgeItem, summary: FridgeSummary }`
- `PATCH /api/v1/fridge/items/:id` (Auth; Token requires `write:prep`, `write:prep_menu`, or `write:meals:manage`; 40MB body limit; supports JSON or `multipart/form-data`)
  - Partial update of `name`, `category`, `zone`, `quantity`, `boughtAt`, `expiresAt` (`""` or `clearExpiresAt: true` clears), `extendDays` (extends from `max(today, expiresAt)`), `note`, `status` (maintains `consumedAt`), `stickerKey` (`""`/`null` clears), `mediaAssetId`, `imageBase64`, `removeImage`, or multipart `file`/`image`.
  - Response `200`: `{ item: FridgeItem, summary: FridgeSummary }`
- `DELETE /api/v1/fridge/items/:id` (Auth; Session owner/admin or Token `delete:own_recent` within 24h; protects shared `media_assets` & other references)
  - Response `200`: `{ ok: true, summary: FridgeSummary }`
- **MCP Tools (`/api/mcp`)**: `list_fridge_items`, `batch_add_fridge_items`, `update_fridge_item` (24 tools total).
