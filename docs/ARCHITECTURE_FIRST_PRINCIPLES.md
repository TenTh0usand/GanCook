# GanCook v2 第一性原理架构设计（未审阅旧代码前）

> [!NOTE]
> 本文档在**不查阅任何现有代码**的前提下，完全从产品物理场景、用户约束与系统第一性原理推导出 GanCook 的理想架构。随后将以此为基准，对现有 `TenTh0usand/GanCook`（Next.js + SQLite）代码库进行逐项对照审计。

---

## 1. 产品本质与第一性原理公理

GanCook 的本质是一个**家庭/亲友私有自托管的饮食协作与生活记忆应用**（核心终端为手机 PWA），覆盖「家庭菜谱库 → 饭局点餐与在家/外出切换 → 采购备菜 → 厨房分工 → 照片墙/代表菜投票/双模式评价 → 长期饮食统计」。

从真实物理使用场景出发，存在 6 条不可违背的第一性原理公理：

| # | 公理 | 物理现实 | 架构推导结论 |
|---|---|---|---|
| **A1** | **极低并发、极致单机** | 家庭规模 2–12 人，日写入 10–200 次，峰值并发 < 10 | 放弃外部数据库/Redis/消息队列；**单进程 Rust 二进制 + 内嵌 SQLite (WAL)** 即可提供 < 1ms P99 与 ~20MB 内存占用 |
| **A2** | **手机网络弱网与感知延迟** | 家庭成员在厨房、菜市场、餐厅、电梯间或通过 Tailscale/反代访问，RTT 常在 40–250ms | 放弃 SSR/RSC 每次切换往返服务端；采用 **Rust JSON API + 内嵌离线优先 PWA SPA + 乐观更新（<16ms 响应）** |
| **A3** | **多层反代与零域名依赖** | 用户可能通过 LAN IP (`http://192.168.x.x:4257`)、Tailscale、Cloudflare Tunnel、Nginx/Caddy 多层反代访问 | 服务端**永不拼接绝对 URL**，全站使用相对路径；Cookie 的 `Secure` 标志按请求协议动态决定；客户端**永不依赖 Secure Context 专属 API**（如 `crypto.randomUUID()`） |
| **A4** | **移动端媒体与存储确定性** | 手机直出照片 5–12MB，对象存储以 Cloudflare R2（S3 兼容）和本机磁盘为主 | 客户端先压缩至 ≤2MB；服务端 Rust 纯内存校验 Magic Bytes、剥离 EXIF 隐私、生成缩略图；通过统一 `StorageBackend` trait 落盘或**定长 `Content-Length` + AWS SigV4** 上传 R2 |
| **A5** | **动效与设计系统匹配** | 目标交互对标 Calends / Jakub Krehel 弹簧物理、Panelo UI、animateicons、HuggingFace `design-md` 与 Claude 文档微交互 | 前端采用现代 Web/CSS/Motion 弹簧引擎构建为静态产物，**编译期通过 `rust-embed` 打入 Rust 单二进制**；运行时零 Node.js 依赖 |
| **A6** | **Agent-First 可扩展性** | 未来需要 AI 生成高端/接地气菜谱、从 MD/HTML 导入菜谱、生成分享卡片/视频，而非在核心里写死各种脆弱解析器 | 核心只维护**规范、强类型、版本化的 REST JSON API (`/api/v1/*`) + Bearer Token + 完整/增量 JSON 导入导出**，把格式解析与创意生成留给外部 AI Agent |

---

## 2. 技术栈选型与关键权衡（为什么不是纯 Rust WASM？）

我们对比了两种纯 Rust / Rust 核心方案：

| 维度 | 方案 A：全栈 Rust WASM (Axum + Leptos/Dioxus) | 方案 B：Rust 单二进制核心 (Axum + `rust-embed`) + 编译期 Vite/React 19 PWA (**选定**) |
|---|---|---|
| **运行时形态** | 单一 Rust 二进制，无 Node.js | **同样是单一 Rust 二进制，运行时完全无 Node.js** |
| **手机首次加载体积** | WASM 体积通常 500KB–2MB+ (gzip)，手机端编译与 Hydration 延迟高 | 极简按需分包 JS/CSS（核心首屏 ~80–130KB gzip），Service Worker 预缓存后冷启动 < 50ms |
| **动效与 UI 生态** | 缺少成熟的 FLIP 布局动画 (`layoutId`)、手势速度投影、animateicons/Panelo 原生组件 | 原生拥抱 **Motion 弹簧物理 + Tailwind v4 + HuggingFace Design Tokens + Panelo UI + animateicons + View Transitions** |
| **后端性能与安全** | Axum + SQLite WAL，~15–25MB 内存，亚毫秒 API | 完全一致：Axum 0.8 + Tokio + SQLite WAL + Rust `image` + AWS SigV4 |
| **维护复杂度** | 双端借用检查 + WASM 绑定调试成本高 | 边界极简：Rust 专注数据/业务/安全/媒体/调度，TypeScript 专注交互与视觉 |

**架构结论**：采用 **单二进制 Rust 服务（Axum 0.8 + SQLite WAL + Tokio + `rust-embed`）+ 内嵌现代 Mobile PWA（Vite + React 19 + TypeScript + Tailwind v4 + Motion + Workbox PWA）**。部署物是**单个自包含可执行文件**（以及极简 ~25MB Scratch/Debian-slim 容器镜像），彻底告别 Next.js 庞大的 `node_modules`、SSR 内存泄漏、Server Action 反代报错和 `sharp`/libvips 编译地狱。

---

## 3. 核心系统分层设计

```mermaid
flowchart TB
  subgraph Client["Mobile-First Installable PWA (Embedded in Binary)"]
    UI["HuggingFace Design Tokens + Panelo UI + animateicons"]
    Motion["Jakub Krehel / Calends Spring Engine + Haptic / Money-Burst"]
    Cache["SWR Store + Optimistic Mutations + Client Image Compressor (<=2MB)"]
    SW["Service Worker (Pre-cache Shell, Runtime Image Cache, Offline Ready)"]
  end

  subgraph Binary["Single Rust Binary (gancook-server)"]
    HTTP["Axum 0.8 Router + Compression (Brotli/Gzip) + Static rust-embed"]
    Auth["Auth Layer (HttpOnly JWT Cookie + Bearer API Token + Argon2id/Bcrypt Compat)"]
    API["Versioned REST API /api/v1/* (Typed JSON + Uniform Error Envelope)"]
    Domain["Domain Services: Meals, Menu, Orders, Roles, Prep, Photos, Reviews, Stats, Import/Export"]
    Media["Media Pipeline: Magic-Byte Sniff + EXIF Strip + WebP Thumb + StorageBackend Trait"]
    Cron["Tokio Scheduler: Daily Meal Auto-Open & Cutoff Management"]
    DB["SQLite WAL Pool (Foreign Keys, Busy Timeout, Zero-Downtime Auto-Migration)"]
  end

  subgraph Storage["Pluggable Persistence"]
    SQLiteFile[("data/app.db (WAL)")]
    LocalFS["Local Disk (data/uploads/)"]
    R2["Cloudflare R2 / S3 (Explicit Content-Length + SigV4)"]
  end

  Client <-->|"Relative /api/v1/* & /media/*"| HTTP
  HTTP --> Auth --> API --> Domain
  Domain --> DB --> SQLiteFile
  Domain --> Media
  Media --> LocalFS
  Media --> R2
  Cron --> DB
```

---

## 4. 领域模型与状态机设计

### 4.1 实体清晰分域
1. **身份与配置域 (Identity & Config)**
   - `users`：家庭成员（支持管理员/成员角色、头像、偏好、兼容旧 bcrypt 与新 Argon2id 密码哈希平滑升级）。
   - `settings`：强类型配置键值表（站点名、语言、默认截止时间、存储配置、加密后的 R2 密钥）。
   - `api_tokens`（新增扩展点）：供外部 AI Agent / 快捷指令调用的只读或读写 Bearer Token。
2. **菜谱与场所域 (Catalog)**
   - `dish_categories`：菜品分类（排序、图标、颜色）。
   - `dishes`：菜品主表（名称、分类、日常/完整标签、图片 Key、食材、步骤、备注、做菜次数缓存、软删除/归档）。
   - `menu_features`：时令/推荐海报与精选栏目。
   - `venues`：外出聚餐常去餐厅与地点记忆。
3. **饭局协作域 (Meal Operations)**
   - `meal_schedules`：每日餐次定时模板（早餐 10:30、午餐 14:30、晚餐 21:30 截止，可自由编辑/开关）。
   - `meals`：饭局实例，拥有两个正交状态：
     - **生命周期状态**：`ordering`（点餐中）⇄ `closed`（已截止/开吃记录中）
     - **就餐模式**：`home`（在家做饭）⇄ `dining_out`（外出/外卖）—— **非破坏性切换**，切换模式不清空已有订单或分工，随时可切回。
   - `meal_orders` / `orders`：成员点菜记录（菜品、下单人、备注/忌口）。
   - `meal_roles`：四维厨房分工（掌勺/备菜/洗碗/采购），支持多选、认领与统计。
   - `meal_companions`：外出/聚餐同行人标签。
   - `prep_logs` & `prep_items`：采购/备菜清单与勾选状态。
4. **记忆、照片与评价域 (Memories & Reviews)**
   - `meal_photos`：本餐照片墙（关联饭局、可选关联具体菜品、上传者、原图与缩略图 Key、拍摄/上传时间）。
   - `meal_photo_votes`：「哪道菜最能代表这顿饭？」每人可投票，最高票或指定照片自动成为该餐封面。
   - `reviews`：双模式评价（快速半星 0.5–5.0 + 6 维雷达图评分 + 评语 + 评论附带图片列表）。
   - `dish_cook_logs`：历史做菜记录（用于热力图与「最近做过/很久没吃」智能推荐）。

### 4.2 向后兼容的数据迁移原则
- 服务端启动时，对现有 `app.db` 自动检查 schema 版本：
  - 若为全新数据库：一次性建表、建索引并初始化默认分类、餐次日程与初始化引导状态。
  - 若为旧版 GanCook 数据库：先自动落盘一份时间戳备份 (`app.db.pre-v2-<ts>.bak`)，再以**纯增量、幂等 DDL** 补齐新索引与可选列，**绝不破坏旧表数据**，实现生产数据无缝平滑迁移。

---

## 5. API 契约与性能预算

### 5.1 统一 REST 规范 (`/api/v1/*`)
- **无状态、可组合、强语义**：所有读写统一走 `/api/v1/...`，返回稳定 JSON 结构；错误统一返回 `{ "error": { "code": "...", "message": "..." } }` 与标准 HTTP 状态码。
- **单次聚合接口消除瀑布请求**：
  - `GET /api/v1/bootstrap`：一次返回当前用户、家庭成员列表、站点配置、今日饭局概览与未完成备菜计数，让手机端打开即渲染，彻底告别 6–8 次串行请求瀑布。
  - `GET /api/v1/meals/:id`：单次返回饭局完整聚合视图（菜品、分工、照片、投票、评价、同行人、餐厅信息），配合 SQLite 本地 JOIN/批查询耗时 < 2ms。
- **原生导入导出与 Agent 接口**：
  - `GET/POST /api/v1/admin/export` & `/api/v1/admin/import`：完整 JSON 导出与幂等合并导入。
  - `POST /api/v1/dishes/batch`：供 AI Agent 批量导入结构化菜谱（无需在服务端写死 Markdown/HTML 解析器）。

### 5.2 性能与体验硬性预算
- Rust API 本地 P95 响应时间：**≤ 5 ms**（SQLite 读写）。
- 二进制体积：**≤ 30 MB**（含内嵌压缩前端与图标），空闲内存 **≤ 35 MB**。
- 首屏互动（Mobile 4G / PWA 缓存）：**≤ 300 ms**；Tab 切换与高频点菜/切换交互：**≤ 16 ms（乐观更新 + 弹簧动效）**。
- 图片上传：客户端自动压缩至 **≤ 2 MB**，支持手机 Chrome/Safari 原生相机直拍（`opacity-0` 覆盖式 `<input type="file">`，杜绝弹窗内 `ref.click()` 被浏览器拦截的经典 Bug）。

---

## 6. 视觉、动效与 PWA 体验第一性原理

- **配色与质感**：以 **HuggingFace `design-md`** 为核心设计令牌（温暖明亮的轻编辑感 + 极简高对比度暗色模式 + 精致的细边框与柔和层次）。
- **组件美学**：借鉴 **Panelo UI** 的干净清爽卡片、标签、列表与抽屉结构，去重度阴影与杂乱装饰。
- **动态图标**：引入 **animateicons** 风格的轻量交互 SVG 动效（导航激活微弹、相机快门、切菜/锅铲、撒钱/省钱切换、星星/投票微反馈）。
- **动效哲学**：遵循 **Jakub Krehel 动效规范 + Calends 质感 + Claude 文档站微巧思**：
  - 动效服务于空间连续性与物理反馈，克制且有目的（`prefers-reduced-motion` 自动降级）。
  - 优先使用 `transform` / `opacity` / `clip-path`（GPU 合成层），避免触发 Layout Thrashing。
  - 交互反馈有弹性与收束感（如：在家 ⇄ 外出图标点击触发物理粒子「撒钱 / 省钱」动效、Tab 共享 `layoutId` 弹性指示器、卡片进入的轻量交错缓动、长按/点击微缩触感）。
- **PWA 原生感**：完整 Web App Manifest（独立窗口 `display: standalone`、安全区 `viewport-fit=cover` 适配刘海屏与底部手势条、多尺寸 Maskable Icons）、离线壳缓存与自动更新提示。
