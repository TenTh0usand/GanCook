# GanCook v0.8.2 遗留代码深度审计与 v2 Rust + PWA 完整兼容蓝图

> **审计对象**：`d:\AI\antigravity\GanCook`（`GanCook-10k v0.8.2`，Next.js 16.1.6 + React 19 + Drizzle ORM + `better-sqlite3` + `sharp`，共 **138 个 TS/TSX 文件 / 13,351 LOC**，迁移 `0000`–`0006`）  
> **对照基线**：[architecture_first_principles.md](file:///C:/Users/Administrator/.gemini/antigravity/brain/2d7ec9a2-e1f4-4739-940a-cf488e699c82/architecture_first_principles.md)（6 条第一性原理公理 A1–A6）  
> **文档目标**：
> - **Part A**：以第一性原理为标尺，直白、带源码证据地解剖现有代码库的复杂度、架构误判、伪聪明补丁与真正值得保留升华的产品工艺。
> - **Part B**：为 Rust 后端与前端 PWA 构建者提供 100% 精确、无歧义的 SQLite 表结构、认证/加密/存储协议、路由与全量业务逻辑兼容蓝图，确保**直接打开生产环境 `app.db` 零数据丢失迁移**。

---

# Part A：基于第一性原理的遗留代码深度审计

## A.1 不必要的复杂度（Unnecessary Complexity）

### 1. 「`revalidatePath` × 102 + `router.refresh()` × 30」双重全树刷新风暴
- **源码证据**：全库 14 个 `lib/actions/*.ts` 与 2 个 API Route 共调用 **`revalidatePath()` 102 次**（如 [admin.ts](file:///d:/AI/antigravity/GanCook/lib/actions/admin.ts#L169-L176) `removeMember` 一次 8 连刷、[profile.ts](file:///d:/AI/antigravity/GanCook/lib/actions/profile.ts#L44-L51) `updateProfile` 一次 8 连刷、[meals.ts](file:///d:/AI/antigravity/GanCook/lib/actions/meals.ts#L170-L175) `toggleOrder` 一次 6 连刷），而客户端组件在 Action 返回后又额外调用 **`router.refresh()` 30 次**（见 [meal-controls.tsx](file:///d:/AI/antigravity/GanCook/components/meals/meal-controls.tsx#L32-L35)、[meal-mode-card.tsx](file:///d:/AI/antigravity/GanCook/components/meals/meal-mode-card.tsx#L61-L65)、[today-duties.tsx](file:///d:/AI/antigravity/GanCook/components/me/today-duties.tsx#L73-L77)、[photo-vote.tsx](file:///d:/AI/antigravity/GanCook/components/photos/photo-vote.tsx#L53-L57)、[review-section.tsx](file:///d:/AI/antigravity/GanCook/components/meals/review-section.tsx#L87-L90)）。
- **后果**：一次简单点击（如投票、打卡、切换状态）触发服务端全页 RSC 重渲染 + 二次客户端强制刷新，浪费 NAS CPU 并在弱网手机上制造 UI 闪烁/延迟。

### 2. 重复造轮子的双份客户端图片压缩器
- **源码证据**：仓库同时存在两个功能几乎相同、但参数和收敛算法不同的客户端压缩器：
  - [lib/client/compress-image.ts](file:///d:/AI/antigravity/GanCook/lib/client/compress-image.ts)（默认 `maxSide = 1600`, `quality = 0.85`, 步减 `0.15` 再缩尺寸 `0.82`）——被 `dish-form.tsx`、`prep-form.tsx`、`edit-profile.tsx`、`feature-manager.tsx` 使用。
  - [lib/compress-image.ts](file:///d:/AI/antigravity/GanCook/lib/compress-image.ts)（默认 `CLIENT_MAX_SIDE = 2560`, 固定尝试 `[0.86, 0.78, 0.7, 0.6]` × 6 轮缩 `0.8`）——仅被 `photo-uploader.tsx` 使用。
- **后果**：两份相似逻辑独立演进，维护成本翻倍且压缩行为不统一。

### 3. 「大炮打蚊子」的单点重依赖
- **`zod` (`^3.24.1`)**：全库仅在 [lib/actions/admin.ts](file:///d:/AI/antigravity/GanCook/lib/actions/admin.ts#L4) 导入 1 次，用于校验单个 8 字段 `scheduleSchema`；其余 13 个 Action 文件全靠手工 `String(form.get(...))` 与正则。
- **`framer-motion` (`^12.0.0`)**：仅在 4 个文件（[bottom-nav.tsx](file:///d:/AI/antigravity/GanCook/components/bottom-nav.tsx#L5)、[segmented.tsx](file:///d:/AI/antigravity/GanCook/components/ui/segmented.tsx#L4)、[menu-browser.tsx](file:///d:/AI/antigravity/GanCook/components/menu/menu-browser.tsx#L4)、[pin-pad.tsx](file:///d:/AI/antigravity/GanCook/components/auth/pin-pad.tsx#L4)）用于 4 个 `layoutId` 指示条和 1 个抖动动画；其余弹窗动画、3D 翻转、撒钱粒子全用原生 CSS `@keyframes` 和 Web Animations API 手写。
- **`class-variance-authority`**：仅在 `badge.tsx`、`button.tsx` 2 个文件使用；**`react-easy-crop`**：仅在 `image-cropper.tsx` 1 处头像裁剪使用。

### 4. 代码重复与过度挂载
- **菜品页 N 倍 Dialog 树过度挂载**：[components/menu/dishes-menu.tsx](file:///d:/AI/antigravity/GanCook/components/menu/dishes-menu.tsx#L29-L41) 把**每一张菜品卡与每一张时令海报**都各自包进独立的 `<DishForm>`（含完整 `<Dialog>` + 12 个 `useState`）。若菜谱有 80 道菜，加上「常做 TOP」与「时令海报」重复出现，会在 DOM 内存里同时实例化 **100+ 个完整表单与弹窗状态机**，而不是提升为单个受控编辑弹窗。
- **重复鉴权与重复读 Cookie**：
  - [app/(app)/layout.tsx](file:///d:/AI/antigravity/GanCook/app/(app)/layout.tsx#L11) 调用 `requireUser()`，其下所有 9 个子页面又全部再次调用 `requireUser()` / `requireAdmin()`——每次页面导航执行 2 次 JWT 验签 + 2 次 `SELECT count(*) FROM users` + 2 次 `SELECT * FROM users WHERE id = ?`。
  - [components/meals/meal-card.tsx](file:///d:/AI/antigravity/GanCook/components/meals/meal-card.tsx#L30-L53) 是 `async` 服务端组件，列表里**每一张卡片**都单独 `await getT()`（内部重复调 `await cookies()`）。
- **逻辑与工具重复**：
  - [lib/storage.ts](file:///d:/AI/antigravity/GanCook/lib/storage.ts#L111-L120) 中 `activeS3()` 与 `anyS3()` 实现**逐字完全一致**；且 `putFile()` 先调 `getStorageSettings()`（查 3 次 SQLite + 解密 1 次 AES），再调 `activeS3()`（再查 3 次 SQLite + 再解密 2 次 AES），单次上传查询 6 次配置表、解密 3 次 Secret。
  - `export type ActionResult` 在 8 个 `lib/actions/*.ts` 文件里重复定义；管理员鉴权助手在 `admin.ts`、`menu-admin.ts`、`storage.ts` 各自重写 3 遍；金额格式化 `fmtYuan`/`yuan`/`fmtCents` 在 `lib/outing.ts`、`app/(app)/prep/page.tsx`、`components/prep/prep-form.tsx`、`components/meals/outing-form.tsx` 重复写了 4 遍。
- **小卫生缺陷**：[components/bottom-nav.tsx](file:///d:/AI/antigravity/GanCook/components/bottom-nav.tsx#L17-L31) 中文注释出现 UTF-8/GBK 乱码（`GanCook-10k锛氭柊澧...`）；[Dockerfile](file:///d:/AI/antigravity/GanCook/Dockerfile#L31)、[Dockerfile.prebuilt](file:///d:/AI/antigravity/GanCook/Dockerfile.prebuilt#L23)、[docker-compose.yml](file:///d:/AI/antigravity/GanCook/docker-compose.yml#L6) 的默认 `ARG APP_VERSION` 仍停留在过时的 `v0.5.1`（实际代码已是 `v0.8.2`）。

---

## A.2 错误的架构决策（Wrong Architectural Decisions）

### 1. 用 Next.js SSR / RSC (`force-dynamic`) 承载家庭局域网手机应用（直接违背公理 A1、A2）
- **证据**：全部 11 个页面全部标注 `export const dynamic = 'force-dynamic'`。
- **全表无界扫描 + 服务端内存过滤**：
  - [app/(app)/home/page.tsx](file:///d:/AI/antigravity/GanCook/app/(app)/home/page.tsx#L28)：为了展示未来 3 天的临近饭局，调用 `listMeals()`（`SELECT * FROM meals ORDER BY dining_time DESC` 无 `WHERE`/无 `LIMIT`），把**历年全部饭局**读入 Node.js 内存后再 `.filter()`。
  - [app/(app)/meals/page.tsx](file:///d:/AI/antigravity/GanCook/app/(app)/meals/page.tsx#L30-L57) + [components/meals/meal-search.tsx](file:///d:/AI/antigravity/GanCook/components/meals/meal-search.tsx#L22-L36)：每次搜索停顿 300ms 或切换「全部/在家/外出」胶囊，都通过 `router.replace('/meals?...')` 触发**完整 SSR 请求**，重新把全库所有饭局、点菜人、菜名、评分、封面图、外出信息全量查出并在服务端 JS 过滤。
  - [lib/photos.ts](file:///d:/AI/antigravity/GanCook/lib/photos.ts#L64-L98) `getMealCovers()` 在循环内反复 `.filter()` 且每次用 `[...(byMeal.get(id) ?? []), p]` 复制整个数组，时间复杂度退化为 $O(M \cdot P \cdot V)$。
- **名不副实的 PWA**：[public/manifest.json](file:///d:/AI/antigravity/GanCook/public/manifest.json) 已存在，[proxy.ts](file:///d:/AI/antigravity/GanCook/proxy.ts#L54) 也排除了 `sw.js`，但**仓库根本没有 `public/sw.js`**——既无离线壳缓存，也无静态资源预缓存，手机电梯间/地下车库打开直接白屏报错。

### 2. 分裂的「Server Actions + 零散 REST Route」混合接口层（违背公理 A6）
- **证据**：36 个写操作藏在 14 个 `'use server'` Next.js Server Action 文件中（走不透明的 React Flight RPC POST），同时因为 Server Action 无法做流式二进制下载、无法回报多图上传进度、不适合 100MB 导入，被迫又旁路开了 5 个 REST 端点（`/api/meals/[id]/photos`、`/api/admin/export`、`/api/admin/import`、`/api/cron/tick`、`/api/uploads/[...path]`）。
- **后果**：
  - 外部 AI Agent、iOS 快捷指令、自动化脚本**完全无法调用**点菜/加菜/备菜等核心能力（必须逆向 Next-Action hash）。
  - 错误处理和校验逻辑分裂：例如 v0.8.2 在 [lib/images.ts](file:///d:/AI/antigravity/GanCook/lib/images.ts#L67-L75) 修复了手机 Chrome 空 `file.type` 问题（按后缀放行），却**漏改了 REST 端点 [app/api/meals/[id]/photos/route.ts](file:///d:/AI/antigravity/GanCook/app/api/meals/[id]/photos/route.ts#L32)**（仍强校验 `!file.type.startsWith('image/')`，导致无 MIME 图片在饭局拍照上传直接报 `BAD_FILE`！）。

### 3. Node.js + 原生 C++ 插件 (`better-sqlite3` + `sharp`) 的部署与构建地狱（违背公理 A1、A4）
- **证据**：[Dockerfile](file:///d:/AI/antigravity/GanCook/Dockerfile#L5-L9) 必须拉取 `node:22-bookworm-slim` 并安装 `python3 make g++` 编译原生模块；[Dockerfile.prebuilt](file:///d:/AI/antigravity/GanCook/Dockerfile.prebuilt#L3-L7) 明确自述「NAS 上 `npm ci / next build` 要 20~30 分钟且可能因内存失败」，被迫把构建挪到宿主机并强绑定 Debian 12 + Node 22 glibc ABI。
- **运行时开销**：单家庭低并发应用却常驻 Node.js V8 + Next.js standalone server + `libvips` 原生内存池（常驻内存往往 150–300MB+），而 Rust 单二进制仅需 ~20–35MB 且零外部运行时。

### 4. `next/image` 回环二次压缩已优化的 WebP 图片（违背公理 A4）
- **证据**：[next.config.ts](file:///d:/AI/antigravity/GanCook/next.config.ts) 未设置 `images: { unoptimized: true }`，而 5 个文件（[prep/page.tsx](file:///d:/AI/antigravity/GanCook/app/(app)/prep/page.tsx#L151)、[menu-dish-card.tsx](file:///d:/AI/antigravity/GanCook/components/menu/menu-dish-card.tsx#L49)、[poster-card.tsx](file:///d:/AI/antigravity/GanCook/components/menu/poster-card.tsx#L44)、[feature-manager.tsx](file:///d:/AI/antigravity/GanCook/components/admin/feature-manager.tsx#L80)、[login-form.tsx](file:///d:/AI/antigravity/GanCook/app/login/login-form.tsx#L67)）用 `<Image src="/api/uploads/..." />`。
- **后果**：图片上传时已由客户端 Canvas 压缩 + 服务端 `sharp` 转为 WebP，结果浏览时 `/_next/image` 又发起内部 HTTP 回环请求打向 `/api/uploads/...`（开启 R2 时甚至会跟随 302 去外网拉图！），再调 `sharp` 二次解码重编码并落盘到 `.next/cache/images/`；与此同时另外 8 个组件（`meal-card.tsx`、`meal-photos.tsx` 等）直接用原生 `<img>`，全站极不统一。

### 5. 鉴权、代理、存储一致性与调度器的真实 Bug
1. **未鉴权的家庭相册暴露**：[proxy.ts](file:///d:/AI/antigravity/GanCook/proxy.ts#L11) 将 `/api/uploads` 设为 `PUBLIC_API`，且 `matcher` 正则直接放行所有 `.webp/.jpg/.png` 后缀。虽然路径含 UUIDv4，但若暴露在公网反代下，所有家庭成员头像、饭局照片、菜品图均**不校验登录会话**。
2. **反代绝对 URL 跳转隐患**：[proxy.ts](file:///d:/AI/antigravity/GanCook/proxy.ts#L46) 使用 `NextResponse.redirect(new URL('/login', req.url))`；在 `HOSTNAME=0.0.0.0` + 多层反代未对齐 Host 时会跳向错误主机/端口（违背公理 A3）。
3. **删除饭局漏删照片文件（存储泄漏）**：[lib/actions/meals.ts](file:///d:/AI/antigravity/GanCook/lib/actions/meals.ts#L66-L83) `deleteMeal()` 直接 `DELETE FROM meals`，SQLite 外键级联清除了 `meal_photos` 记录，但**完全没有调用 `deleteImage()` 清理本机或 R2 里的原图与缩略图**！
4. **调度器误改外出饭局 & 误删带照片空饭局**：
   - [lib/scheduler.ts](file:///d:/AI/antigravity/GanCook/lib/scheduler.ts#L86-L100) 步骤 2（转 `cooking`）与步骤 3（转 `done`）**遗漏了 `eq(meals.kind, 'home')`**，与 `docs/HANDOFF.md` 声称的「调度器不碰外出」矛盾。
   - 步骤 4（3 天自动清理空自动饭局，[scheduler.ts](file:///d:/AI/antigravity/GanCook/lib/scheduler.ts#L103-L115)）只检查了 `orders`、`reviews`、`meal_roles`、`prep_logs`，**漏检 `meal_photos`**——若一顿自动饭局只传了照片，3 天后会被连带级联删除并留下孤立文件！
5. **100MB 备份全量塞进 V8 内存且遗漏 R2 图片**：[lib/backup.ts](file:///d:/AI/antigravity/GanCook/lib/backup.ts#L103-L106) `createBackup('full')` 只扫描本地 `UPLOAD_DIR`，无法打包 S3/R2 对象；导入时在 [app/api/admin/import/route.ts](file:///d:/AI/antigravity/GanCook/app/api/admin/import/route.ts#L20) 一次性 `JSON.parse(await file.text())` 解析高达 100MB 的 JSON（V8 峰值内存可达 400MB+）。
6. **迁移 DDL 与 Drizzle Schema 不一致**：[drizzle/0005_outing.sql](file:///d:/AI/antigravity/GanCook/drizzle/0005_outing.sql#L18) 中 `ALTER TABLE meals ADD venue_id text REFERENCES venues(id);` **缺少 `ON DELETE SET NULL`**（默认 `NO ACTION`），与 [lib/db/schema.ts](file:///d:/AI/antigravity/GanCook/lib/db/schema.ts#L104) 声明不符。
7. **PIN 登录限流缺陷**：[lib/actions/auth.ts](file:///d:/AI/antigravity/GanCook/lib/actions/auth.ts#L19-L35) 仅存于进程内存 `globalThis.__gancookLoginAttempts`（重启清零），且仅按昵称计数（不区分 IP，恶意请求可把家人账号锁死 5 分钟）。

---

## A.3 本不该存在的问题的“聪明解法”（"Clever Fixes" for Problems That Shouldn't Exist）

| 现存“聪明解法” | 源码位置 | 原本为何被迫发明它 | v2 Rust + PWA 第一性原理消除方式 |
|---|---|---|---|
| **宿主机 `next build` + `Dockerfile.prebuilt` + 离线底座 + 专用 `.dockerignore` 剔除开发库** | [Dockerfile.prebuilt](file:///d:/AI/antigravity/GanCook/Dockerfile.prebuilt)、[HANDOFF.md §11](file:///d:/AI/antigravity/GanCook/docs/HANDOFF.md#L156) | Next.js + `sharp` + `better-sqlite3` 在 NAS 容器内构建耗时 30 分钟且 OOM；`.next/standalone/data` 还会意外夹带开发库 | 编译为单个静态/极简 Rust 二进制（内嵌前端产物），镜像 ~25MB，无需宿主机 Node 22 环境与预构建黑魔法 |
| **`experimental.serverActions.bodySizeLimit: '16mb'` & `proxyClientMaxBodySize: '100mb'`** | [next.config.ts](file:///d:/AI/antigravity/GanCook/next.config.ts#L8-L13) | 强行用 Server Action 传表单图片，以及用 Next.js 16 `proxy.ts` 代理 100MB 备份上传 | Axum 路由按端点精细设置 `DefaultBodyLimit`（如图片 16MB、流式导入导出无固定内存膨胀） |
| **`proxy.ts` 放行 `/login` `/setup` 以防「有效 Cookie + 空库重定向死循环」** | [proxy.ts](file:///d:/AI/antigravity/GanCook/proxy.ts#L37-L40)、[app/login/page.tsx](file:///d:/AI/antigravity/GanCook/app/login/page.tsx#L9-L11) | Next.js 中间件层不直接访问 SQLite，无法同时验证 Cookie 与用户表存在性，只好把认证拆成 proxy + page 两层 | Axum 单一认证提取器直接查内存/SQLite（<0.1ms），搭配 `/api/v1/bootstrap` 一次返回 `setupNeeded` + `user` |
| **主题切换先手改 DOM + `<meta>` 再异步调 Server Action 刷全站 Layout** | [theme-switch.tsx](file:///d:/AI/antigravity/GanCook/components/theme-switch.tsx#L17-L40)、[lib/actions/theme.ts](file:///d:/AI/antigravity/GanCook/lib/actions/theme.ts#L1-L16) | SSR 应用需要服务端感知主题防首屏闪烁，导致切个配色都要跑一次 `revalidatePath('/', 'layout')` | 客户端 PWA 直接在 `index.html` 同步内联 `<script>` 读 `localStorage`/`theme` cookie 零闪烁生效，切主题/切语言 **0 次网络请求** |
| **手写 60 行 `useSyncExternalStore` + 模块缓存只为读 `localStorage`** | [role-filter.tsx](file:///d:/AI/antigravity/GanCook/components/stats/role-filter.tsx#L21-L65)、[image-cropper.tsx](file:///d:/AI/antigravity/GanCook/components/ui/image-cropper.tsx#L12) | 规避 Next.js SSR 水合不一致（Hydration Mismatch）报错 | 纯客户端 SPA 根本不存在 SSR 水合不匹配 |
| **`aws4fetch` 先 `client.sign()` 再手工 `fetch(signed.url, { body: bytes })`** | [lib/storage.ts](file:///d:/AI/antigravity/GanCook/lib/storage.ts#L127-L139) | `aws4fetch` 的 `client.fetch()` 包装 `Request` 后在 Node/Undici 下对大 body 走 `Transfer-Encoding: chunked`，缺 `Content-Length` 触发 R2 411 | Rust `reqwest` 发送定长 `Bytes` + 显式 `Content-Length` header 与 AWS SigV4 签名，从根源杜绝分块传输（但**必须保留**定长约束与 300KB 四步测试） |
| **用 `.split('·').pop()?.trim()` 截断翻译文案** | [app/(app)/home/page.tsx](file:///d:/AI/antigravity/GanCook/app/(app)/home/page.tsx#L73) | 复用老 i18n key `home.sub` (`{family} · 今天想吃点什么？`) 但又不想显示前面家庭名 | 定义干净语义的独立 i18n key，不解析本地化字符串 |
| **每次角色变更反向同步 `meals.cook_id` & 每次评分反向同步 `reviews.rating`** | [lib/duties.ts](file:///d:/AI/antigravity/GanCook/lib/duties.ts#L186-L199)、[lib/actions/reviews.ts](file:///d:/AI/antigravity/GanCook/lib/actions/reviews.ts#L56) | 历史单厨师/整数星 schema 演化遗留的双向镜像补丁 | **注意**：v2 在读写旧库时仍建议维持该两字段回写（成本极低），以保证万一回滚旧版也能无损打开 `app.db` |

---

## A.4 真正有价值的改进点与产品工艺（MUST Preserve & Elevate in v2）

尽管底层技术栈（Next.js SSR + 原生 Node 插件）与家庭自托管手机场景严重错配，但 `GanCook-10k v0.8.2` 经过真实家庭长期打磨，沉淀出大量**极具含金量的产品细节与工程防踩坑经验**，v2 必须 100% 继承并升华：

1. **最高产品哲学：「轻量 · 自由 · 少报错」**
   - 表单几乎只有名称必填，能不填就不填；非法输入（如超范围评分、反序日期 `startDate > endDate`、带 `¥/元/逗号` 的金额、失效分类）静默修正而非弹窗阻断。
2. **手机 Chrome 弹窗直触选图 `<FileTrigger>`**（[file-trigger.tsx](file:///d:/AI/antigravity/GanCook/components/ui/file-trigger.tsx)）
   - 用透明 `opacity-0` 的 `<input type="file">` 直接铺满 `<label>` 按钮，绝不使用 `display:none` + `ref.click()`（Android/iOS Chrome 在模态框内会拦截程序触发）。
   - **关键细节**：`onChange` 内必须先 `Array.from(e.target.files)` 拷贝，再清空 `e.target.value = ''`（Chromium 清空 `value` 会同步清空 live `FileList`）。
   - 明确提供 **「拍照（`capture="environment"`）」+「相册（`multiple`）」**双入口，且客户端与服务端都对空 MIME 文件按扩展名放行并交由解码器验魔数（v2 需补齐饭局照片上传端点）。
3. **非 HTTPS 局域网安全上下文免疫**（[photo-uploader.tsx](file:///d:/AI/antigravity/GanCook/components/photos/photo-uploader.tsx#L66)）
   - 家庭 NAS 常以 `http://192.168.x.x` 访问，客户端严禁依赖 `crypto.randomUUID()` 等 Secure Context 专属 API；Cookie `Secure` 动态按请求协议决定。
4. **Cloudflare R2 专项优化 + `s3/` 前缀无缝混存 + 300KB 四步测试**（[lib/storage.ts](file:///d:/AI/antigravity/GanCook/lib/storage.ts)）
   - R2 表单只需 Account ID + Bucket + Key Pair（自动拼 `https://<id>.r2.cloudflarestorage.com`、`region=auto`）。
   - 数据库存路径以 `s3/` 区分云端与本地，切换存储驱动后**旧图原地继续可读**，无需迁移历史文件。
   - 有公开域名返回 `302` 直连 CDN，无公开域名由服务端透明签名中转（桶可保持完全私有）。
   - 保存前强制执行 **300KB 测试文件四步闭环（PUT 定长 → GET 校验字节数 → Public URL 校验 → DELETE 清理）**，任何一步失败精准定位原因且不覆盖旧配置。
5. **凌晨 `02:00` 营业日分界规则**（[lib/time.ts](file:///d:/AI/antigravity/GanCook/lib/time.ts#L19-L44)）
   - 凌晨 `00:00–01:59` 仍归入前一天营业日；夜宵点选 `00:30` 用餐、`23:30` 截止时，`00:30` 自动算作次日凌晨，绝不倒挂。
6. **放宽后的默认点菜截止时刻与全员可手动截止**（[0006_photos.sql](file:///d:/AI/antigravity/GanCook/drizzle/0006_photos.sql#L29-L44)、[create-meal-dialog.tsx](file:///d:/AI/antigravity/GanCook/components/meals/create-meal-dialog.tsx#L19-L26)）
   - 默认截止时间晚于开饭时间（早 `10:30` / 午 `14:30` / 晚 `21:30` / 加餐 `17:30` / 夜宵次日 `01:30`），吃完也能补记；全家任意成员都可手动点「截止并开做 / 这顿吃完了」；若截止时刻已过用餐时间，调度器直接转为 `done`。
7. **「在家 ⇄ 出去吃」非破坏性切换 + 撒钱/省钱粒子动效**（[meal-mode-card.tsx](file:///d:/AI/antigravity/GanCook/components/meals/meal-mode-card.tsx)、[money-burst.ts](file:///d:/AI/antigravity/GanCook/components/meals/money-burst.ts)）
   - 切外出保留已点的在家菜品（隐藏不删，切回即恢复）；3D 翻转图标 + 莓果粉底色渐显 + 30 粒子重力炸开撒钱 / 10 金币收回 +「省钱了 👛」；外出表单全部选填，支持店名联想、总价/人数自动算人均、实付默认等于总价、同行家人勾选；外出不计入做菜/点菜贡献且不被 3 天空局清理。
8. **奈雪式双菜单 + 时令海报 + 全屏沉浸点菜**（[menu-browser.tsx](file:///d:/AI/antigravity/GanCook/components/menu/menu-browser.tsx)、[order-menu.tsx](file:///d:/AI/antigravity/GanCook/components/menu/order-menu.tsx)）
   - 家常菜单（精选或近 90 天做过 ≥2 次，空时自动兜底全部并提示）vs 完整菜单（大类→细类二级分组）+ 顶部「常做 TOP 6」+ 时令海报（管理员优先，无则自动取近 90 天最常做 Top 5）+ 左侧吸顶联动导航（带点击跳转防抖锁）+ 底部深色悬浮已点栏 + 乐观即时点菜。
9. **本餐照片墙 + 评价图兜底 + 封面民主投票**（[lib/photos.ts](file:///d:/AI/antigravity/GanCook/lib/photos.ts)、[photo-vote.tsx](file:///d:/AI/antigravity/GanCook/components/photos/photo-vote.tsx)）
   - 无本餐照时自动回退展示评价配图；每人每顿一票可改可撤，平票按**最先达到该票数的时间**胜出，无人投票按饭局 ID 的 FNV-1a 哈希固定随机选一张，胜出者戴皇冠成为列表封面。
10. **简易半星 + 六维科学评分 SVG 雷达图**（[lib/scoring.ts](file:///d:/AI/antigravity/GanCook/lib/scoring.ts)、[half-stars.tsx](file:///d:/AI/antigravity/GanCook/components/ui/half-stars.tsx)、[radar-chart.tsx](file:///d:/AI/antigravity/GanCook/components/ui/radar-chart.tsx)）
    - 分数统一 `×10` 存整数（`10–50`）；点星左/右半边或直输小数；六维（味道/口感/卖相/份量/性价比/体验）手写轻量 SVG 雷达图并虚线叠加全家平均，综合分自动取平均且允许手动覆盖。
11. **四色角色分工 + 按天防刷统计 + 备菜联动**（[lib/roles.ts](file:///d:/AI/antigravity/GanCook/lib/roles.ts)、[lib/duties.ts](file:///d:/AI/antigravity/GanCook/lib/duties.ts)、[lib/contributions.ts](file:///d:/AI/antigravity/GanCook/lib/contributions.ts)）
    - 四角色独立色语义（备菜橙/做菜绿/点菜紫/善后蓝）；一餐可多人掌勺；打卡按「日期+时段」解耦于饭局；备菜/善后按「每人每天」去重计热力图（保留原始次数给 tooltip）；写备菜自动打卡 `prep_log`、删记自动撤销；统计页默认隐藏备菜/善后并本地记忆；家务打卡严格只改本人。
12. **中英 1:1 双语（475 条完整词典）+ 零配置开箱自生成密钥 + 全站/菜品库 JSON 导入导出（含导入前保留 5 份自动快照）**。

---

# Part B：完整技术对等与旧版 `app.db` 兼容蓝图（Rust & Frontend 施工规范）

## B.1 精确 SQLite Schema（迁移 `0000`–`0006` 与 `lib/db/schema.ts` 逐项核对）

现有生产库 `app.db` 使用 SQLite **WAL 模式**、`PRAGMA foreign_keys = ON`、`PRAGMA busy_timeout = 5000`，包含 **17 张业务表** + 1 张 Drizzle 迁移元表 `__drizzle_migrations`。所有时间戳为 **Unix 秒（`INTEGER`）**，所有日期为家庭时区 **`YYYY-MM-DD`（`TEXT`）**，布尔值存 **`0`/`1`（`INTEGER`）**，金额存 **分（`INTEGER`）**，评分存 **`×10` 整数（`INTEGER`）**，ID 为 UUIDv4 字符串（`TEXT`，预置分类除外）。

### 1. `users`（家庭成员）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `name` | `text` | `NOT NULL` | 昵称（1–12 字） |
| `password_hash` | `text` | `NOT NULL` | bcryptjs cost=10 哈希（`$2b$10$...` / `$2a$10$...`） |
| `avatar_path` | `text` | nullable | 如 `avatars/<uuid>.webp` 或 `s3/avatars/<uuid>.webp` |
| `is_admin` | `integer` | `DEFAULT false NOT NULL` | `0` / `1`，首启创建者为 `1` |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`UNIQUE INDEX users_name_unique ON users (name)`

### 2. `settings`（单家庭键值配置）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `key` | `text` | `PRIMARY KEY NOT NULL` | 见 B.2 完整 Key 列表 |
| `value` | `text` | nullable | 字符串或 JSON 字符串 |

### 3. `dish_categories`（菜品大类 / 细类）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | 预置为语义短 ID（如 `meat`、`other`），新增为 UUIDv4 |
| `name` | `text` | `NOT NULL` | 分类名（≤10 字） |
| `parent_id` | `text` | nullable | 空 = 大类；非空 = 指向父大类 `id`（**无外键约束**） |
| `badge` | `text` | nullable | 左侧导航小角标（≤6 字，如 `新`、`秋冬上新`） |
| `sort` | `integer` | `DEFAULT 0 NOT NULL` | 排序权重（`other` 为 `99` 固定在末尾且不可删） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |

### 4. `dishes`（菜品库）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `name` | `text` | `NOT NULL` | 菜名（1–30 字） |
| `description` | `text` | nullable | 备注/做法（≤200 字） |
| `image_path` | `text` | nullable | `dishes/<uuid>.webp` 或 `s3/dishes/<uuid>.webp` |
| `tags` | `text` | `DEFAULT '[]'` | JSON 数组字符串（`string[]`，最多 6 个） |
| `status` | `text` | `DEFAULT 'active' NOT NULL` | `'active'` \| `'archived'` |
| `category` | `text` | nullable | 指向 `dish_categories.id`（大类，无 FK；空或无效归入 `other`） |
| `subcategory` | `text` | nullable | 指向 `dish_categories.id`（细类，无 FK） |
| `pinned` | `integer` | `DEFAULT false NOT NULL` | `0`/`1`，是否「家常精选」 |
| `created_by` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 创建者 |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`INDEX idx_dishes_status ON dishes (status)`

### 5. `dish_cook_logs`（手动「我做过」记录）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `dish_id` | `text` | `NOT NULL, FK -> dishes(id) ON DELETE CASCADE` | 菜品 |
| `user_id` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 记录人 |
| `date` | `text` | `NOT NULL` | `YYYY-MM-DD` |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`INDEX idx_cook_logs_dish ON dish_cook_logs (dish_id)`

### 6. `menu_features`（本季推荐 / 时令海报）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `dish_id` | `text` | `NOT NULL, FK -> dishes(id) ON DELETE CASCADE` | 推荐菜品 |
| `title` | `text` | nullable | 海报标题（≤12 字） |
| `poster_path` | `text` | nullable | `posters/<uuid>.webp` 或 `s3/posters/...` |
| `start_date` | `text` | nullable | `YYYY-MM-DD`（空 = 立即生效） |
| `end_date` | `text` | nullable | `YYYY-MM-DD`（空 = 永久有效） |
| `sort` | `integer` | `DEFAULT 0 NOT NULL` | 排序 |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |

### 7. `meal_schedules`（自动饭局规则）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `name` | `text` | `DEFAULT '饭局' NOT NULL` | 规则名称（1–20 字） |
| `meal_type` | `text` | `NOT NULL` | `'breakfast'\|'lunch'\|'dinner'\|'snack'\|'late'` |
| `enabled` | `integer` | `DEFAULT true NOT NULL` | `0` / `1` |
| `dining_time` | `text` | `NOT NULL` | `HH:MM`（家庭时区） |
| `create_lead_hours` | `integer` | `DEFAULT 16 NOT NULL` | 提前几小时自动开局（0–72） |
| `deadline_lead_minutes` | `integer` | `DEFAULT 120 NOT NULL` | 兼容老字段：用餐前多少分钟截止（0–1440） |
| `deadline_time` | `text` | nullable | `HH:MM`（优先使用，可晚于用餐；`<02:00` 算次日） |
| `weekdays` | `text` | `DEFAULT '[0,1,2,3,4,5,6]' NOT NULL` | JSON 数组（`0`=周日 .. `6`=周六） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |

### 8. `venues`（外出探店店铺）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `name` | `text` | `NOT NULL` | 店名（≤30 字，唯一） |
| `area` | `text` | nullable | 区域（预留字段，当前 UI 未填写） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`UNIQUE INDEX venues_name_unique ON venues (name)`

### 9. `meals`（饭局主表）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `title` | `text` | nullable | 自定义标题（≤30 字） |
| `meal_type` | `text` | `NOT NULL` | `'breakfast'\|'lunch'\|'dinner'\|'snack'\|'late'` |
| `date` | `text` | `NOT NULL` | 营业日 `YYYY-MM-DD` |
| `dining_time` | `integer` | `NOT NULL` | 用餐 Unix 秒 |
| `order_deadline` | `integer` | `NOT NULL` | 点菜截止 Unix 秒 |
| `cook_id` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 兼容老字段：同步为该餐次第一个 `meal_roles(kind='cook')` |
| `status` | `text` | `DEFAULT 'ordering' NOT NULL` | `'ordering'\|'cooking'\|'done'\|'cancelled'` |
| `is_auto` | `integer` | `DEFAULT false NOT NULL` | `0` / `1`，是否调度器自动创建 |
| `schedule_id` | `text` | nullable, `FK -> meal_schedules(id) ON DELETE SET NULL` | 来源规则 ID（幂等键） |
| `created_by` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 创建者 |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
| `kind` | `text` | `DEFAULT 'home' NOT NULL` | `'home'` \| `'out'` |
| `out_category` | `text` | nullable | `'meal'\|'drink'\|'dessert'\|'snack'` |
| `venue_id` | `text` | nullable, `FK -> venues(id)` | ⚠️ `0005_outing.sql` 实际 DDL 未带 `ON DELETE SET NULL`（为默认 `NO ACTION`），删店前需先置空 |
| `total_cents` | `integer` | nullable | 外出总价（分，最大 `100_000_000`） |
| `headcount` | `integer` | nullable | 外出人数（1–999） |
| `paid_cents` | `integer` | nullable | 我家实付（分；未填时保存逻辑默认填为 `total_cents`） |
- **索引**：`idx_meals_status(status)`, `idx_meals_date(date)`, `idx_meals_schedule(schedule_id)`, `idx_meals_kind(kind)`

### 10. `orders`（点菜记录）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `meal_id` | `text` | `NOT NULL, FK -> meals(id) ON DELETE CASCADE` | 饭局 |
| `dish_id` | `text` | `NOT NULL, FK -> dishes(id) ON DELETE CASCADE` | 菜品 |
| `user_id` | `text` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | 点菜人 |
| `note` | `text` | nullable | 备注（预留） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`idx_orders_meal(meal_id)`, `idx_orders_user(user_id)`, `UNIQUE INDEX uniq_order ON orders (meal_id, dish_id, user_id)`

### 11. `reviews`（餐后评分）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `meal_id` | `text` | `NOT NULL, FK -> meals(id) ON DELETE CASCADE` | 饭局 |
| `user_id` | `text` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | 评价人 |
| `rating` | `integer` | `NOT NULL` | 兼容老整数星 `1–5`（自动同步 `clamp(1, 5, round(score_x10/10))`） |
| `comment` | `text` | nullable | 评语（≤200 字） |
| `score_x10` | `integer` | nullable | `×10` 整数分（`10–50`，如 `4.5` → `45`）；读取时若空则回退 `rating * 10` |
| `mode` | `text` | `DEFAULT 'simple' NOT NULL` | `'simple'` \| `'sci'` |
| `dims` | `text` | nullable | JSON 对象：`{"taste":45,"texture":40,"look":45,"portion":50,"value":45,"experience":50}`（各项可缺省） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`idx_reviews_meal(meal_id)`, `UNIQUE INDEX uniq_review ON reviews (meal_id, user_id)`

### 12. `meal_roles`（按餐次家务分工）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `user_id` | `text` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | 成员 |
| `date` | `text` | `NOT NULL` | 营业日 `YYYY-MM-DD` |
| `slot` | `text` | `NOT NULL` | `'breakfast'\|'lunch'\|'dinner'\|'snack'\|'late'` |
| `kind` | `text` | `NOT NULL` | `'prep'` \| `'cook'` \| `'clean'` |
| `meal_id` | `text` | nullable, `FK -> meals(id) ON DELETE SET NULL` | 自动关联的同餐次未取消饭局 |
| `source` | `text` | `DEFAULT 'manual' NOT NULL` | `'manual'` \| `'meal'` \| `'prep_log'` |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`idx_meal_roles_date(date, slot)`, `idx_meal_roles_meal(meal_id)`, `UNIQUE INDEX uniq_meal_role ON meal_roles (user_id, date, slot, kind)`

### 13. `prep_logs`（备菜记录主表）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `user_id` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 记录人 |
| `date` | `text` | `NOT NULL` | 营业日 `YYYY-MM-DD` |
| `slot` | `text` | `NOT NULL` | `'breakfast'\|'lunch'\|'dinner'\|'snack'\|'late'` |
| `meal_id` | `text` | nullable, `FK -> meals(id) ON DELETE SET NULL` | 自动关联同餐次饭局 |
| `note` | `text` | nullable | 处理方式（≤300 字） |
| `image_path` | `text` | nullable | `prep/<uuid>.webp` 或 `s3/prep/...` |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`idx_prep_logs_date(date)`

### 14. `prep_items`（备菜食材明细）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4 |
| `log_id` | `text` | `NOT NULL, FK -> prep_logs(id) ON DELETE CASCADE` | 所属备菜记录 |
| `name` | `text` | `NOT NULL` | 食材名（1–30 字，最多 40 项/条） |
| `source` | `text` | `DEFAULT 'bought' NOT NULL` | `'bought'` \| `'fridge'` \| `'other'` |
| `qty` | `text` | nullable | 数量自由文字（≤20 字，如 `1.2斤`、`3个`） |
| `price_cents` | `integer` | nullable | 价格（分） |
| `sort` | `integer` | `DEFAULT 0 NOT NULL` | 排序 |
- **索引**：`idx_prep_items_log(log_id)`

### 15. `meal_companions`（外出同行家人）⚠️ **无 `id` 主键列**
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `meal_id` | `text` | `NOT NULL, FK -> meals(id) ON DELETE CASCADE` | 饭局 |
| `user_id` | `text` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | 成员 |
- **索引**：`idx_meal_companions_meal(meal_id)`, `UNIQUE INDEX uniq_meal_companion ON meal_companions (meal_id, user_id)`

### 16. `meal_photos`（本餐照片 & 评价晒图）
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `id` | `text` | `PRIMARY KEY NOT NULL` | UUIDv4（同时作为文件名基础） |
| `meal_id` | `text` | `NOT NULL, FK -> meals(id) ON DELETE CASCADE` | 饭局 |
| `user_id` | `text` | nullable, `FK -> users(id) ON DELETE SET NULL` | 上传人 |
| `source` | `text` | `DEFAULT 'meal' NOT NULL` | `'meal'`（本餐照片墙）\| `'review'`（评价附带图） |
| `path` | `text` | `NOT NULL` | 原图路径：`photos/<id>.webp` 或 `s3/photos/<id>.webp` |
| `thumb_path` | `text` | `NOT NULL` | 缩略图路径：`photos/<id>_t.webp` 或 `s3/photos/<id>_t.webp` |
| `width` | `integer` | nullable | 大图宽（px） |
| `height` | `integer` | nullable | 大图高（px） |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒 |
- **索引**：`idx_meal_photos_meal(meal_id)`

### 17. `meal_photo_votes`（代表菜封面投票）⚠️ **无 `id` 主键列**
| 列名 | SQLite 类型 | 约束与默认值 | 说明 |
|---|---|---|---|
| `meal_id` | `text` | `NOT NULL, FK -> meals(id) ON DELETE CASCADE` | 饭局 |
| `user_id` | `text` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | 投票人 |
| `photo_id` | `text` | `NOT NULL, FK -> meal_photos(id) ON DELETE CASCADE` | 投给哪张图 |
| `created_at` | `integer` | `DEFAULT (unixepoch()) NOT NULL` | Unix 秒（用于平票判定先后！） |
- **索引**：`idx_photo_votes_photo(photo_id)`, `UNIQUE INDEX uniq_photo_vote ON meal_photo_votes (meal_id, user_id)`

### 18. Drizzle 迁移元表与 Rust 平滑升级规范
- 旧库存在 `__drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)`，执行完 `0000`–`0006` 后共 **7 行**（`lib/backup.ts` 用 `SELECT count(*) FROM "__drizzle_migrations"` 作为导出的 `schemaVersion`，当前值为 **`7`**）。
- **Rust 迁移器强制约束**：
  1. 启动打开已有 `app.db` 时，若未记录过 v2 迁移表（如 `_gancook_v2_migrations`），先自动拷贝文件备份 `app.db.pre-v2-<UTC时间戳>.bak`（含安全 checkpoint）。
  2. 对已有旧库，必须能检测旧表已处于 `0000`–`0006` 哪个阶段并**幂等补齐缺失的旧表/列**（例如从 `0000`–`0005` 跨版本升级也能成功），再仅追加 v2 新增表（如 `api_tokens`）与补充索引，**严禁 `DROP TABLE` 或破坏旧列**。
  3. 导出/导入 `gancook-backup` JSON 时，兼容 `schemaVersion <= 7`（以及 v2 编号），且过滤掉内部元表（`sqlite_%`、`__%`、`_gancook_%`）。

---

## B.2 精确认证、加密、Cookie 与存储兼容协议

### 1. 密码哈希 (`users.password_hash`)
- **遗留实现**（[lib/auth/password.ts](file:///d:/AI/antigravity/GanCook/lib/auth/password.ts)）：`bcryptjs`（`ROUNDS = 10`），输出标准 bcrypt 字符串（`$2b$10$...` 或 `$2a$10$...`，60 字符）。
- **PIN 规则**：6 位纯数字 `/^\d{6}$/`。
- **Rust 兼容要求**：
  - 使用 Rust `bcrypt` crate 校验所有以 `$2a$` / `$2b$` / `$2y$` 开头的现有哈希（**100% 兼容既有家庭成员无感登录**）。
  - 新建/修改密码可使用 `bcrypt` cost=10（与导出 JSON 反向兼容旧版）或 Argon2id（前缀 `$argon2id$`），登录校验按前缀分派。
- **登录防爆破**：同一账号连续失败 **20 次** 锁定 **5 分钟**（v2 建议同时兼顾账号与源 IP 限流）。

### 2. JWT 会话与 Cookie
- **Cookie 名称**：`gancook_session`
- **JWT 算法**：`HS256`（`jsonwebtoken` crate）
- **签名密钥来源优先级**（与 [docker-entrypoint.sh](file:///d:/AI/antigravity/GanCook/docker-entrypoint.sh) 和 [lib/env.ts](file:///d:/AI/antigravity/GanCook/lib/env.ts) 完全一致）：
  1. 环境变量 `AUTH_SECRET`（非空）
  2. 持久化文件 `$DATA_DIR/auth.secret`（若不存在则首次启动自动生成 32 字节 random base64url 写入；注意 `trim()` 去除末尾换行！）
  3. 本地开发兜底（仅当不持久化时）：`'insecure-dev-secret-change-me'`（Rust 推荐统一走 `$DATA_DIR/auth.secret` 自动生成，同时允许通过 `AUTH_SECRET` 显式覆写以解码旧会话和旧 R2 密钥！）
- **JWT Claims 结构**：
  ```json
  {
    "userId": "<users.id>",
    "name": "<users.name>",
    "isAdmin": true,
    "iat": 1730000000,
    "exp": 1732592000
  }
  ```
- **Cookie 属性**：
  - `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=2592000`（30 天）
  - `Secure` 动态判定（与 [lib/auth/session.ts](file:///d:/AI/antigravity/GanCook/lib/auth/session.ts#L59-L69) 保持一致）：
    1. 若环境变量 `COOKIE_SECURE` 为 `1/true/yes/on` → `true`；为 `0/false/no/off` → `false`
    2. 否则查请求头 `X-Forwarded-Proto` 首值是否等于 `https`（忽略大小写）
    3. 否则查请求头 `Forwarded` 中 `proto=https`
    4. 否则 `false`（保障纯 HTTP 内网 IP 直接登录！）
- **其他客户端偏好 Cookie / Storage**：
  - Cookie `lang`：`zh` \| `en`（默认 `zh`，Max-Age 1 年，`SameSite=Lax`）
  - Cookie `theme`：`lobe` \| `green` \| `sky`（默认 `lobe`，旧值 `milk` 映射为 `sky`，Max-Age 1 年，`SameSite=Lax`）
  - `localStorage['gancook.stats.visibleKinds']`：JSON 数组，如 `["cook","order"]`（默认显示 `cook` + `order`）
- **定时任务密钥**：环境变量 `CRON_SECRET` 或 `$DATA_DIR/cron.secret`（与 `auth.secret` 同理自动生成）。

### 3. `settings` 表全量 Key 与 AES-256-GCM 密钥解密规范
| Key | 存储格式 | 默认值 | 说明 |
|---|---|---|---|
| `familyName` | 纯文本（≤20 字） | `'我家'` | 家庭名称 |
| `joinCode` | 纯文本 | `''` | 注册口令（空 = 无需口令） |
| `registrationOpen` | `'1'` \| `'0'` | `'1'` | 是否允许新成员注册 |
| `timezone` | IANA 时区字符串 | `TZ` env 或 `'Asia/Shanghai'` | 家庭时区 |
| `storage.driver` | `'local'` \| `'s3'` | `'local'` | 当前新建上传使用的存储驱动 |
| `storage.s3` | JSON 字符串 | 见下 | S3 / R2 非敏感配置 |
| `storage.s3.secret` | AES-256-GCM 密文 | 空 | 加密后的 `Secret Access Key` |

**`storage.s3` JSON 结构**（[lib/storage-types.ts](file:///d:/AI/antigravity/GanCook/lib/storage-types.ts)）：
```json
{
  "provider": "r2",
  "accountId": "",
  "endpoint": "",
  "region": "",
  "bucket": "",
  "accessKeyId": "",
  "publicBase": "",
  "prefix": ""
}
```
- 规范化规则（`normalizeS3`）：
  - `provider` 仅 `'r2'` 或 `'s3'`（非 `'s3'` 一律 `'r2'`）
  - `endpoint` 去掉尾部 `/`；R2 实际 Endpoint = `https://{accountId}.r2.cloudflarestorage.com`，`region = "auto"`；其他 S3 `region` 空时默认 `"us-east-1"`
  - `publicBase` 去掉尾部 `/`，非空且不以 `http://` / `https://` 开头时自动补 `https://`
  - `prefix` 去掉开头所有 `/`，非空且不以 `/` 结尾时自动补 `/`

**`storage.s3.secret` 加解密精确规范（Rust 必须逐字节兼容 [lib/storage.ts](file:///d:/AI/antigravity/GanCook/lib/storage.ts#L45-L61)！）**：
- **派生密钥**：`key = SHA-256("gancook-storage:" + AUTH_SECRET)`（UTF-8 拼接，32 字节）
- **算法**：`AES-256-GCM`，无 AAD（Associated Data 为空）
- **IV（Nonce）**：12 字节随机
- **Tag**：16 字节认证标签
- **存储编码**：`base64(iv) + "." + base64(tag) + "." + base64(ciphertext)`（标准 Base64 含 `=` 填充，用 `.` 拼成 3 段）
- **Rust `aes-gcm` 解密要点**：将字符串按 `.` 拆为 3 段并标准 Base64 解码得 `iv(12B)`, `tag(16B)`, `ciphertext`；因为 Rust `aes_gcm` 期望 `ciphertext || tag` 连在一起，将 `ciphertext` 与 `tag` 拼接后传入 `cipher.decrypt(Nonce::from_slice(&iv), payload)` 即可 100% 兼容 Node.js `createCipheriv('aes-256-gcm')` 产生的旧密文！

### 4. 上传路径、URL 路由与图片规格
- **数据目录**：`DATA_DIR`（容器 `/data`，本地 `./data`）
  - SQLite：`{DATA_DIR}/app.db`
  - 本地上传目录：`{DATA_DIR}/uploads/`
  - 自动导入前快照：`{DATA_DIR}/backups/before-import-YYYYMMDD-HHMMSS.json`（保留最新 5 份）
  - 持久化密钥：`{DATA_DIR}/auth.secret`、`{DATA_DIR}/cron.secret`
- **数据库存储路径格式 & URL 访问约定**：
  - 浏览器统一访问：**`GET /api/uploads/<db_path>`**（v2 必须保留此路径前缀以完全兼容旧数据与缓存！）
  - 本地路径格式：
    - 菜品图：`dishes/<uuid>.webp`
    - 头像：`avatars/<uuid>.webp`
    - 海报：`posters/<uuid>.webp`
    - 备菜图：`prep/<uuid>.webp`
    - 饭局/评价原图：`photos/<id>.webp`
    - 饭局/评价缩略图：`photos/<id>_t.webp`
  - S3 / R2 路径格式：在上述路径前加 **`s3/`**（如 `s3/photos/<id>.webp`）；实际对象 Key = `{prefix}{path_without_s3_prefix}`，URL 路径每段分别 `encodeURIComponent`。
  - 访问策略：
    - 非 `s3/`：解析 `{UPLOAD_DIR}/{rel}`（严格防 `..` 和 `\` 目录穿越），返回文件内容 + `Cache-Control: public, max-age=31536000, immutable`。
    - `s3/` 且配置了 `publicBase`：返回 **`302 Found`** 至 `{publicBase}/{encodeKey(prefix + key)}` + `Cache-Control: public, max-age=86400`。
    - `s3/` 且未配置 `publicBase`：服务端 AWS SigV4 GET 中转返回字节流 + `immutable` 缓存头。
    - *(安全建议)*：v2 可在 Cookie 同源可读下默认要求登录态访问 `/api/uploads/*`（登录页头像除外或对成员列表头像放行），避免私有相册裸奔。
- **服务端图片处理规格**（[lib/images.ts](file:///d:/AI/antigravity/GanCook/lib/images.ts)）：
  - **普通图**（`dishes` / `avatars` / `posters` / `prep`）：最大收 15MB → 按 EXIF 旋转转正 → 剥离 EXIF → 等比缩放长边 ≤ `1280px`（不放大）→ WebP q80。
  - **饭局/评价照片**（`photos`）：最大收 15MB → EXIF 转正并剥离 → 长边 ≤ `2560px`（不放大）→ 质量阶梯 `[82, 72, 62, 52, 42]` 直到体积 `≤ 2MB`（极端全景图再降级 `1920px` q60）→ 生成 `480px` 长边 WebP q70 缩略图。
  - **S3/R2 PUT 强制头**：`Content-Type: image/webp`、`Cache-Control: public, max-age=31536000, immutable`、**显式定长 `Content-Length`**（绝不 chunked！）。

### 5. 全站备份 / 菜品库导入导出 JSON 协议（[lib/backup.ts](file:///d:/AI/antigravity/GanCook/lib/backup.ts)）
```json
{
  "format": "gancook-backup",
  "formatVersion": 1,
  "kind": "full",
  "appVersion": "v0.8.2",
  "schemaVersion": 7,
  "exportedAt": "2026-11-17T08:00:00.000Z",
  "tables": { "users": [...], "dishes": [...], ... },
  "files": { "dishes/abc.webp": "<base64>", "photos/xyz.webp": "<base64>" }
}
```
- `kind = "full"`：导出全部用户表（排除 `sqlite_%`、`__%`）；从 `settings` 剔除 `storage.s3.secret`；打包本地 `UPLOAD_DIR` 下匹配 `^(dishes|avatars|posters|prep|photos)\/[A-Za-z0-9_-]+\.(webp|png|jpe?g)$` 的文件。导入前自动保存当前全量快照至 `data/backups/before-import-*.json`（保留 5 份）；单事务内 `PRAGMA foreign_keys = OFF` → 清表 → 按交集列写入 → 恢复本机原有的 `storage.%` 设置 → `PRAGMA foreign_key_check` 校验（非空则回滚报 `FK_CHECK_FAILED`）→ 写入图片文件（单文件上限 8MB）。
- `kind = "dishes"`：仅导出 `dish_categories` + `dishes`（`created_by` 置 `null`）+ 关联菜品图。导入时先大类后细类按 `id` 或同父同名映射到现有分类（无匹配则新建 UUID），菜品按 `trim().toLowerCase()` 同名跳过，新菜归属当前管理员并生成新图片 UUID。
- 单文件请求体上限：`100MB`。

---

## B.3 全量页面路由、功能交互、接口契约与业务规则清单

### 1. 页面与导航结构（6 底部 Tab + 辅助页）
| 路由 | 导航归属 | 核心展示与交互 |
|---|---|---|
| `/` | 入口重定向 | 无用户 → `/setup`；未登录 → `/login`；已登录 → `/home` |
| `/setup` | 首启引导 | 两步引导：Step 1 家庭名 + 管理员昵称 → Step 2 6 位 `PinPad` 数字键盘；底部语言切换 |
| `/login` | 登录/注册 | 3 列成员头像网格点选 → 6 位 `PinPad`；若 `registrationOpen=1` 显示「登录 / 注册」分段（含可选口令输入）；底部语言切换 |
| `/home` | **Tab 1 首页** | 家庭问候 Hero 卡 +「临近的饭局」列表（今天起未来 3 天未取消的 `ordering`/`cooking` + 今天 `done`，未完成在前按 `diningTime` 升序）+「开饭局」弹窗 +「查看全部饭局」入口 |
| `/meals` | **Tab 2 饭局** | 「全部 / 在家 / 外出」分段筛选 + 关键词搜索（匹配标题/餐次名/外出店名/点过的菜名）+ 日期筛选 + 即将到来列表 + 历史饭局列表（带封面缩略图、多人掌勺、全家平均星、菜名摘要、外出人均）+ 3 天自动清理提示 |
| `/meals/[id]` | 饭局详情 | ① 顶部状态徽章 + 信息卡（在家显示截止倒计时 & 多人掌勺头像；外出显示店名/分类/总价/人均/实付/同行头像）② 操控按钮（「我来做这顿/我也来做/我不做了」、「截止并开做 / 这顿吃完了」、「取消饭局」、「删除饭局」）③ **在家⇄外出切换卡**（点左侧图标弹窗确认 + 翻转 + 撒钱/省钱特效；在家显示「去点菜/改一改」；外出显示「记一笔」弹窗）④ **本餐照片墙**（拍照/相册上传 + 3 列网格 + 评价图兜底 + 全屏 Lightbox）⑤ 「大家点了什么」（按菜聚合点菜人数与头像，外出隐藏）⑥ 「这顿的分工」（备菜/做菜/善后展示与自我打卡，外出隐藏）⑦ **封面投票**（照片 ≥2 张显示，横滑投票、皇冠、头像栈）⑧ **餐后评价**（仅 `status='done'` 显示：简易半星 / 六维科学雷达图 + 评价晒图 + 全家平均雷达 + 他人评价） |
| `/meals/[id]/order` | 全屏点菜 | 隐藏底部 Tab Bar；奈雪式 `MenuBrowser`（点菜模式，单点即乐观 toggle 点菜）+ 底部深色悬浮栏（「已点 N 道」+ 菜名列表 +「选好了」返回详情）；非 `ordering` 或已过截止时间自动跳回 `/meals/[id]` |
| `/prep` | **Tab 3 备菜** | 日期切换器（今天/昨天/日历，≤今天）+ 备菜概览卡（当天备菜人头像 + 当日花费 + 本周一至今花费）+ 按餐次排列的备菜日志卡（来源徽章、食材/数量/价格、处理方式、照片）+「记一笔/编辑」弹窗（食材联想、自动勾选 `prep` 分工） |
| `/dishes` | **Tab 4 菜品** | 奈雪式双菜单浏览（搜索 + 时令海报横滑 + 家常/完整吸顶切换 + 左侧吸顶联动分类导航 + 两列卡片，含「常做 TOP 6」与「已下架」管理分区）+ 菜品创建/编辑/只读弹窗（拍照/相册、分类二级选择、家常精选开关、「我做过」补记与删除、上架/下架/删除） |
| `/stats` (`/wall`→`/stats`) | **Tab 5 统计** | 4 角色显隐过滤胶囊（备菜/做菜/点菜/善后，默认仅显示做菜+点菜，设备 `localStorage` 记忆）+ 按总贡献降序的成员卡片（连续活跃天数 `streak`、四色计数徽章、18 周独立彩色热力图） |
| `/me` | **Tab 6 我的** | 个人资料 Hero（点击编辑昵称 + 1:1 圆形裁剪头像）+「今天的家务」卡片（今天/昨天 × 5 餐次 × 备菜/做菜/善后三开关 + 4 色点汇总）+ 主题配色 3 预览卡（Lobe/青菜绿/浅蓝）+ 语言切换 + 修改 6 位密码 + 家庭管理入口（仅管理员）+ 退出登录 |
| `/admin` | 家庭管理（仅管理员） | ① 家庭设置（家庭名/开放注册/注册口令）② 本季推荐管理（增删改/排序/日期区间/自定义海报）③ 菜品分类管理（大类/细类增删改/排序/角标，`other` 保护）④ 自动饭局规则编辑 +「立即检查一次」⑤ 家庭成员管理（设/撤管理员、移除成员）⑥ 图片存储配置（本机 / Cloudflare R2 / S3 + 四步测试）⑦ 数据导入导出（全量 / 菜品库）⑧ 关于系统 |

### 2. 全量遗留 Server Actions（36 个）与 REST 端点（5 个）→ v2 API 映射总表

> **通用权限约定**：除首启/登录/注册/带 `CRON_SECRET` 的调度心跳外，均需登录；`Admin` 需 `is_admin = 1`；`OwnerOrAdmin` 需 `record.user_id/created_by == me.id || me.is_admin`。

| 模块 | 遗留 Action / Route | 输入与校验 / 副作用 | 权限 | 建议 v2 REST 端点 |
|---|---|---|---|---|
| **Auth** | `setupAdmin({familyName, name, pin})` | 仅 `count(users)==0`；昵称 1–12 字，PIN 6 位数字；写管理员、`familyName`(≤20 默认`我家`)、`registrationOpen='1'`、调用 `seedDefaultSchedules()`、签发 Cookie | Public (空库) | `POST /api/v1/auth/setup` |
| Auth | `register({name, pin, joinCode?})` | 检查 `registrationOpen` 与 `joinCode`；昵称唯一 1–12 字，PIN 6 位；签发 Cookie | Public | `POST /api/v1/auth/register` |
| Auth | `login({name, pin})` | 连续失败 20 次锁 5 分钟；校验密码；签发 Cookie | Public | `POST /api/v1/auth/login` |
| Auth | `logout()` | 删除 `gancook_session` Cookie | Auth | `POST /api/v1/auth/logout` |
| Auth | `changePassword({oldPin, newPin})` | 校验旧 PIN，新 PIN 6 位数字，更新 `password_hash` | Auth | `POST /api/v1/auth/change-password` |
| **Profile** | `updateProfile(FormData: name, avatar?)` | 昵称 1–12 字且唯一；可选头像压缩存 `avatars/` 并删旧图；重签 JWT 更新 `name` | Auth | `PATCH /api/v1/me` (multipart/JSON) |
| Prefs | `setLocale(locale)` / `setTheme(theme)` | 写 `lang` / `theme` Cookie（v2 纯客户端即可，可选同步） | Public | 客户端本地持久化 |
| **Meals** | `createMeal({mealType, date, diningTime, deadline, title?})` | `mealType ∈ MEAL_TYPES`、`date` YYYY-MM-DD、时间 HH:MM（`<02:00` 算次日）；插 `meals` 后调 `linkSlotToMeal()` 关联同餐次已有分工与备菜 | Auth | `POST /api/v1/meals` |
| Meals | `deleteMeal(id)` | 清理 `source='meal'` 的 `meal_roles` 并同步 `cook_id`；删饭局；**v2 务必补删关联的 `meal_photos` 物理/R2 文件！** | CreatorOrAdmin | `DELETE /api/v1/meals/:id` |
| Meals | `toggleCook(id)` | 切换本人在该餐次的 `meal_roles(kind='cook', source='meal')` 并同步 `meals.cook_id` | Auth | `POST /api/v1/meals/:id/cook-toggle` |
| Meals | `setMealStatus(id, status)` | 任意登录用户可设 `cooking`/`done`；设 `cancelled`/`ordering` 仅限 Admin/Creator/Cook | 条件鉴权 | `PATCH /api/v1/meals/:id/status` |
| Meals | `toggleOrder(mealId, dishId)` | 仅 `status=='ordering' && now < order_deadline` 允许；存在则删，不存在则插 `(meal_id, dish_id, me.id)` | Auth | `POST /api/v1/meals/:id/orders/toggle` |
| **Outing** | `setMealKind(id, kind)` | 切换 `'home'` \| `'out'`（保留 `orders` 不删） | Auth | `PATCH /api/v1/meals/:id/kind` |
| Outing | `saveOuting(id, {venueName?, category?, total?, headcount?, paid?, companions?})` | 全字段选填；宽松解析金额（`<=100_000_000` 分）和人数（`1..999`）；`paid` 空则等于 `total`；按店名 upsert `venues`；设 `kind='out'`；全量替换 `meal_companions`（校验有效 userId，≤50） | Auth | `PUT /api/v1/meals/:id/outing` |
| **Duties** | `toggleMyRole({date, slot, kind})` | **仅改当前登录用户**；`kind ∈ ['prep','cook','clean']`；自动关联同餐次未取消饭局；`cook` 变更同步 `meals.cook_id` | Auth (Self) | `POST /api/v1/duties/toggle` |
| **Photos** | `POST /api/meals/:id/photos` (multipart: `file`, `source=meal\|review`) | 单图 ≤15MB；每顿总上限 **60 张**，评价每人上限 **6 张**；保存大图+缩略图写 `meal_photos`（**v2 需兼容无 MIME 图片后缀**） | Auth | `POST /api/v1/meals/:id/photos` |
| Photos | `deletePhoto(id)` | 删 DB 记录（级联删投票）+ 删 `path` 与 `thumb_path` 文件 | OwnerOrAdmin | `DELETE /api/v1/photos/:id` |
| Photos | `togglePhotoVote(mealId, photoId)` | 校验照片属于该饭局；单事务删旧票，若新 `photoId != 旧` 则插新票（实现投票/改票/撤票） | Auth | `POST /api/v1/meals/:id/photo-vote` |
| **Reviews** | `submitReview(mealId, {mode?, score?, dims?, comment?, rating?})` | 仅 `meal.status == 'done'`；`score` 夹到 `10..50`（科学模式缺省则取已填 `dims` 均值）；`rating = clamp(1,5,round(score/10))`；评语 ≤200 字；按 `(meal_id, user_id)` upsert | Auth | `PUT /api/v1/meals/:id/review` |
| **Dishes** | `createDish(FormData)` | `name` 1–30 字（必填），`description` ≤200，`tags` 空白/逗号切分 ≤6，`category`/`subcategory` 校验归属（非法静默置空），`pinned` `1`/`0`，可选图片存 `dishes/` | Auth | `POST /api/v1/dishes` |
| Dishes | `updateDish(id, FormData)` | 同上；换图时删旧图 | OwnerOrAdmin | `PUT /api/v1/dishes/:id` |
| Dishes | `setDishStatus(id, 'active'\|'archived')` | 上架/下架 | OwnerOrAdmin | `PATCH /api/v1/dishes/:id/status` |
| Dishes | `deleteDish(id)` | 先查并清理关联 `menu_features.poster_path`，再删菜品与菜品图 | OwnerOrAdmin | `DELETE /api/v1/dishes/:id` |
| Dishes | `logCooked(dishId, date?)` | 日期缺省或非法取 `todayLocal()`；插 `dish_cook_logs` | Auth | `POST /api/v1/dishes/:id/cook-logs` |
| Dishes | `deleteCookLog(logId)` | 删除手动「我做过」记录 | OwnerOrAdmin | `DELETE /api/v1/cook-logs/:id` |
| **Prep** | `savePrepLog(FormData: id?, date, slot, note, items JSON, image?, removeImage?)` | 至少 1 项非空食材（≤40 项，名≤30，量≤20，来源非法→`bought`，价格宽松转分）；新建/换餐次自动打 `meal_roles(prep, source='prep_log')`；编辑换餐次且旧餐次无其他记录时自动撤销 `source='prep_log'` 打卡；替换/移除图片删旧图 | Auth / OwnerOrAdmin | `POST /api/v1/prep` & `PUT /api/v1/prep/:id` |
| Prep | `deletePrepLog(id)` | 删记录 + 删图；若该人该餐次无其他 `prep_logs`，自动撤销 `source='prep_log'` 的 `prep` 打卡 | OwnerOrAdmin | `DELETE /api/v1/prep/:id` |
| **Admin** | `updateFamilySettings({familyName, registrationOpen, joinCode})` | `familyName` 1–20 字；事务写 3 个 `settings` key | Admin | `PUT /api/v1/admin/settings` |
| Admin | `createSchedule()` / `updateSchedule(id, input)` / `deleteSchedule(id)` | 增删改自动饭局规则（新建默认：`新饭局` / `dinner` / `18:00` / lead `10h` / deadline `21:30` / 全周） | Admin | `CRUD /api/v1/admin/schedules` |
| Admin | `runScheduleNow()` / `GET /api/cron/tick` | 执行 `tick()` 返回 `{created, started, finished, purged}`；`/api/cron/tick` 有 `CRON_SECRET` 时校验 `?secret=` 或 `Authorization: Bearer`，否则仅限已登录管理员 | Admin / CronSecret | `POST /api/v1/admin/schedules/run` & `GET /api/cron/tick` |
| Admin | `setMemberAdmin(userId, isAdmin)` | 禁止取消自己的管理员身份 | Admin | `PATCH /api/v1/admin/members/:id` |
| Admin | `removeMember(userId)` | 禁止删自己；事务删用户后对受影响餐次 `syncMealCooks()`；删头像文件 | Admin | `DELETE /api/v1/admin/members/:id` |
| Admin | `createCategory` / `updateCategory` / `moveCategory` / `deleteCategory` | 名≤10、角标≤6；`other` 不可移动不可删；删大类将其菜品 `category=null, subcategory=null` 并删其细类；删细类仅置 `subcategory=null` | Admin | `CRUD /api/v1/admin/categories` |
| Admin | `createFeature` / `updateFeature` / `deleteFeature` / `moveFeature` | 标题≤12；`startDate > endDate` 自动对调；支持上传/移除海报图（`posters/`）；删除清海报图 | Admin | `CRUD /api/v1/admin/features` |
| Admin | `testStorage(input)` / `saveStorage(input)` | 测试 300KB 四步闭环；`driver=='s3'` 保存前必先测通；空 `secret` 保留旧密文 | Admin | `POST /api/v1/admin/storage/test` & `PUT /api/v1/admin/storage` |
| Admin | `GET /api/admin/export?kind=full\|dishes` & `POST /api/admin/import` | JSON 备份导出下载 & 100MB multipart 导入 | Admin | 保留兼容路径 + `/api/v1/admin/export\|import` |
| **Media** | `GET /api/uploads/[...path]` | 读取本地图片或 S3/R2（302 或中转） | 兼容路径 | 保留 `/api/uploads/*path` |

### 3. 核心默认种子、常量与算法精确口径

#### (1) 预置菜品分类（19 条，来自 `0002_menu.sql`，`INSERT OR IGNORE`）
- **7 大类（`parent_id = NULL`）**：`('meat','荤菜',10)`, `('veg','素菜',20)`, `('soup','汤羹',30)`, `('staple','主食',40)`, `('cold','凉菜小吃',50)`, `('sweet','甜品饮品',60)`, `('other','其他',99)`（`other` 不可删/固定最后）。
- **12 细类**：
  - `meat` 下：`('pork','猪肉',11)`, `('beef','牛羊肉',12)`, `('poultry','禽肉',13)`, `('seafood','鱼虾海鲜',14)`
  - `veg` 下：`('leafy','叶菜',21)`, `('root','根茎瓜果',22)`, `('mushroom','菌菇',23)`, `('tofu','豆制品',24)`, `('egg','蛋类',25)`
  - `staple` 下：`('rice','米饭粥',41)`, `('noodle','面条粉',42)`, `('pastry','面点包饺',43)`

#### (2) 默认自动饭局种子（`lib/seed.ts`，仅首次建家表为空时插入）
1. `每日午餐`：`meal_type='lunch'`, `enabled=1`, `dining_time='12:00'`, `create_lead_hours=16`, `deadline_lead_minutes=120`, `deadline_time='14:30'`, `weekdays=[0,1,2,3,4,5,6]`
2. `每日晚餐`：`meal_type='dinner'`, `enabled=1`, `dining_time='18:30'`, `create_lead_hours=10`, `deadline_lead_minutes=150`, `deadline_time='21:30'`, `weekdays=[0,1,2,3,4,5,6]`

#### (3) 五餐次默认时间与自动猜测规则（`lib/roles.ts`, `create-meal-dialog.tsx`, `0006_photos.sql`）
| `meal_type` | Emoji | 默认开饭 | 默认截止 | `guessMealType(hour, min)` 区间 |
|---|---|---|---|---|
| `breakfast` | 🌅 | `07:30` | `10:30` | `02:00 – 09:59` |
| `lunch` | 🍱 | `12:00` | `14:30` | `10:00 – 14:29` |
| `snack` | 🧁 | `15:30` | `17:30` | `14:30 – 16:59` |
| `dinner` | 🍲 | `18:30` | `21:30` | `17:00 – 20:59` |
| `late` | 🌙 | `22:00` | `01:30` (次日) | `21:00 – 23:59` 及 `00:00 – 01:59` |

#### (4) 调度器 (`tick()`) 精确规则（每 5 分钟 + 启动立即执行一次）
1. **自动建局**：以 `todayLocal(tz)`（`now - 2h`）为 `baseDay`，遍历 `offset = 0, 1, 2` 三天；匹配 `weekdays`；当 `now >= diningSec - createLeadHours*3600 && now < diningSec` 且 `(schedule_id, date)` 尚不存在时创建 `is_auto=1, status='ordering'` 饭局并执行 `linkSlotToMeal()`。截止时间优先 `localDateTimeToSec(date, deadline_time, tz)`，空则 `diningSec - deadlineLeadMinutes*60`。
2. **状态流转**：
   - `ordering → cooking`：`order_deadline <= now && dining_time > now`（**v2 修正：限定 `kind = 'home'`**）
   - `ordering → done`：`order_deadline <= now && dining_time <= now`（截止晚于用餐时直接完成；**v2 限定 `kind = 'home'`**）
   - `cooking → done`：`dining_time <= now - 4*3600`（开饭 4 小时后自动完成；**v2 限定 `kind = 'home'`**）
3. **空自动饭局清理**：`is_auto = 1 AND kind = 'home' AND status IN ('done','cancelled') AND cook_id IS NULL AND dining_time <= now - 3*86400`，且不存在任何 `orders`、`reviews`、`meal_roles`（按 `meal_id` 或同 `date+slot`）、`prep_logs`（按 `meal_id` 或同 `date+slot`）——**v2 新增同时校验 `NOT EXISTS (SELECT 1 FROM meal_photos WHERE meal_id = meals.id)`**。

#### (5) 菜单、统计与封面投票算法精确口径
- **做过次数 (`getCookStats`)**：`COUNT(DISTINCT (meal_id, dish_id))` 来自 `orders JOIN meals WHERE meals.status='done' AND meals.kind='home'`（同餐多人点同菜只算 1 次）**＋** `dish_cook_logs` 条数。近 90 天按 `date >= today - 90d` 统计。
- **家常菜单**：`pinned == true || cook.recent >= 2`；若为空则自动回退展示全部在售菜并置 `fallbackAll = true`。
- **菜单分组与排序**：先放「常做 TOP 6」（`cook.total > 0` 前 6 道），再按 `dish_categories` 顺序放各大类（完整菜单内按细类分子标题），每组内按 `cook.total DESC, name ASC (zh-CN)`；创建 ≤14 天标「新」。
- **时令海报**：管理员配置的 `menu_features` 且 `(start_date IS NULL || start_date <= today) && (end_date IS NULL || end_date >= today)`；若无生效项，自动取近 90 天做得最多的 Top 5（再无则历史 Top 5）。
- **四角色热力图统计 (`getContributions`)**：
  - `prep` / `clean`：来自 `meal_roles`，热力图值按「每人每天」二值去重（有即 `1`，`totals` 计天数），`raw` 保留当天实际餐次数。
  - `cook`：来自 `meal_roles(kind='cook')`，若关联了 `meal_id`，仅当 `meals.status IN ('cooking','done')` 计入（未关联饭局的手动打卡直接计入）。
  - `order`：来自 `orders JOIN meals WHERE meals.kind = 'home'`，按下单时间 `orders.created_at` 换算家庭时区自然日，按不重复 `meal_id` 计数。
  - `streak`：任意角色有活跃的日期集合，从 `today`（今日未活跃则从 `yesterday`）向前连续计数。
- **饭局封面选举 (`getMealCovers`)**：
  1. 统计该餐所有照片（含 `source='meal'` 和 `source='review'`）得票数；
  2. 得票最多者胜；**平票时比较各照片拿到该最高票数的最后一票 `created_at`，更早达到者胜**；
  3. 无人投票时，按 `meal_id` 计算 32 位 FNV-1a 哈希（初值 `2166136261`，乘数 `16777619`）取模 `photos.length`，选定固定的一张缩略图。

#### (6) 双语词典与测试数据种子
- **双语词典**：[lib/i18n/dictionaries.ts](file:///d:/AI/antigravity/GanCook/lib/i18n/dictionaries.ts) 共 **475 个 `zh` key 与 475 个 `en` key**（100% 1:1 完整对齐，插值语法 `{var}`），v2 前端可直接复用并扩展此词典结构。
- **测试环境种子说明**：
  - `d:\AI\antigravity\GanCook` 仓库内**不含** `data/` 或 `scripts-dev/seed-test.cjs`（据 [docs/HANDOFF.md §4](file:///d:/AI/antigravity/GanCook/docs/HANDOFF.md#L58-L62)，测试种子脚本只存在于 NAS 的 `.git/info/exclude`）。
  - 据 `HANDOFF.md` §4 & §9，v2 测试种子脚本（可由 Rust CLI `--seed-demo` 或独立脚本实现）应对齐其测试画像：**3 个家庭成员**（`老爸` 管理员 / `妈妈` / `小明`，统一 6 位 PIN `123456`）、**19+ 道跨分类菜品**（含家常精选与实拍图占位）、**40 天历史饭局**（含在家、外出、多人掌勺、四角色打卡、简易+六维科学评分、本餐照片与封面投票）、**备菜记录**，以及放在**明天**的 `ordering` 饭局（避免启动时调度器因超时 4 小时将其自动标为 `done`）。
