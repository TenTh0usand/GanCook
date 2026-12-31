# GanCook v2 自托管双容器 + 私人 Agent 平台快速配置指南

> **设计理念**：一台 NAS 或小 VPS 同时运行 **2 个极轻量 Rust 容器**（合计 < 50MB 内存）：
> 1. **`gancook`（主应用）**：家庭 PWA + SQLite + 个人细粒度权限 API + 原生 `/api/mcp`。
> 2. **`gancook-agent`（Agent 底座）**：24×7 在线接住手机 Telegram 随手拍，按「**首条起算满 15 分钟 + 末尾安静 ≥ 10 分钟**」智能攒批落盘，并把批次无缝对接到**你自己选择的 Agent 平台**（直连 DeepSeek Flash、服务器端 **Hermes / OpenClaw**，或 Windows 电脑上的 **WorkBuddy / Antigravity / Claude Code**）。
>
> **为什么优先推荐 Telegram 作为移动端入口？**
> - **模型与 Agent 高度可替换**：现在最基础的 Agent 搭配高性价比 Flash 模型就足以胜任 95% 的日常记录与整理。
> - **真正的核心是手机端零摩擦输入**：Telegram 手机端体验极佳，随手即可丢进照片、原图文件、短视频、网页链接与文字，已原生支持保留各家手机的**实况照片（Live Photo / Motion Photo）**。

---

## 总体连接拓扑

```mermaid
flowchart LR
  Phone["📱 手机 Telegram 私聊<br/>随手拍小票 / 菜品 / 成品照"] -->|"24x7 长轮询收件<br/>落盘 SQLite + 点 👀"| Base["🐳 容器 2: gancook-agent<br/>(Agent 底座 · 15m/10m 攒批)"]

  subgraph Choice["用户自选 3 种 Agent 大脑（随时切换，零锁死）"]
    M1["模式 A: direct_llm<br/>直连 DeepSeek V4.1 Flash<br/>(零额外平台，最省心)"]
    M2["模式 B: webhook<br/>推给服务器 Hermes / OpenClaw<br/>(复用已有 Agent 记忆与 Skill)"]
    M3["模式 C: pull 队列<br/>Windows WorkBuddy / Antigravity<br/>开机/定时拉取，绝不漏单"]
  end

  Base --> M1
  Base --> M2
  Base --> M3

  M1 -->|"Scoped Token + Idempotency"| Core["🐳 容器 1: gancook<br/>(主应用 · /api/v1/* & /api/mcp)"]
  M2 -->|"原生 /api/mcp 或 gancook CLI"| Core
  M3 -->|"远程 /api/mcp 或 gancook CLI"| Core
  M2 -.->|"POST /api/batches/:id/complete"| Base
  M3 -.->|"POST /api/batches/:id/complete"| Base
  Base -->|"1 条精炼回执 + ↩️ 一键撤销"| Phone
```

---

## 第一步：30 秒创建权限受控的个人 API Token

1. 登录你的 GanCook（例如 `https://gancook.10k.ren`），进入底部 **`我的 (/me)` → `API 与 Agent 接入`**。
2. 点击 **「新建密钥」**：
   - 名称填：`我的 Telegram 助手`
   - 权限预设选：**`随手拍记录助手（推荐）`**（含查询、记备菜、传照片、点菜、外出、评价、新增菜谱，以及**仅限撤销 24h 内自己刚录的条目**；**绝对禁止**删历史数据、改密码、改 R2 配置或导入覆盖数据库！）
   - 有效期按需选 `90天` / `1年` / `永不过期`。
3. 复制只显示一次的 `gc_...` 密钥备用。

---

## 第二步：创建你的私人 Telegram Bot（2 分钟）

1. 在 Telegram 搜索 **`@BotFather`**，发送 `/newbot`，按提示取名拿到 `TELEGRAM_BOT_TOKEN`。
2. 在 Telegram 搜索 **`@userinfobot`**，发送任意消息拿到你的纯数字 `Id`（例如 `123456789`）作为 `TELEGRAM_ALLOWED_USER_ID`。
   > **隐私锁死**：底座只响应 **一对一私聊（`private`）且发送者 ID 严格等于 `TELEGRAM_ALLOWED_USER_ID`** 的消息，群聊与陌生人全部静默丢弃。

---

## 第三步：按你的习惯任选一种 Agent 接法

### 接法 A（最省心 · 零额外平台）：底座直连多模态模型（DeepSeek V4.1 Flash）

适合没有单独跑 OpenClaw / Hermes / WorkBuddy，只想最快用上「随手拍 → 自动整理录入」的用户。

在项目根目录创建 `.env`：
```env
TZ=Asia/Shanghai
GANCOOK_PORT=3552
GANCOOK_TOKEN=gc_你的个人密钥
TELEGRAM_BOT_TOKEN=123456:ABC-你的BotToken
TELEGRAM_ALLOWED_USER_ID=你的Telegram数字ID

AGENT_MODE=direct_llm
BATCH_WINDOW_SECS=900
QUIET_GRACE_SECS=600
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_API_KEY=sk-你的DeepSeek密钥
LLM_MODEL=deepseek-v4.1-flash-1214
```

一键启动双容器：
```bash
docker compose --profile agent up -d
```

现在打开手机 Telegram 私聊你的 Bot：
- 连续发 3 张图（小票 + 青菜 + 五花肉）+ 一句「今天买的菜」→ 每条消息会收到一个轻巧的 `👀`，**不刷屏**。
- 等满 15 分钟且最后一条发完安静满 10 分钟（或发 `/now` 立刻触发）→ 自动汇总录入 GanCook，表情变 `✅` 并回发 1 条摘要 + `[↩️ 撤销本批]` 按钮。
- 没发消息的时段：**0 Token 消耗、0 LLM 调用**。

---

### 接法 B（服务器极客首选）：对接服务器上的 **Hermes / OpenClaw**

如果你已经在同一台服务器或内网部署了 **Hermes** 或 **OpenClaw**，强烈推荐复用它自己的模型路由、长期记忆和高级 Skill（例如：发一份 Markdown/HTML 自动设计米其林/小馆风格菜谱、生成今日饭局分享卡片等）！

1. **先让 Hermes / OpenClaw 挂载 GanCook MCP（推荐）或 `gancook` CLI**：
   - **MCP 配置（Streamable HTTP，最简）**：
     ```json
     {
       "mcpServers": {
         "gancook": {
           "url": "http://gancook:3552/api/mcp",
           "headers": {
             "Authorization": "Bearer gc_你的个人密钥"
           }
         }
       }
     }
     ```
   - **或 CLI + Skill**：把 [cli/SKILL.md](../cli/SKILL.md) 放入你的 Hermes/OpenClaw skills 目录，并安装单文件 `gancook` CLI。
2. **让 `gancook-agent` 底座负责 24×7 Telegram 15m/10m 攒批，再 Webhook 推给 Hermes / OpenClaw**：
   ```env
   AGENT_MODE=webhook
   AGENT_BRIDGE_SECRET=换成一个随机强密钥
   AGENT_WEBHOOK_URL=http://你的hermes或openclaw地址/hooks/gancook-batch
   ```
   - 攒齐一批后，底座把 `{ batchId, messages, images, kitchenContext }` 推给你的 Hermes/OpenClaw；
   - Hermes/OpenClaw 通过 GanCook MCP 或 CLI 完成录入后，回调 `POST http://gancook-agent:3553/api/batches/{batchId}/complete`，底座自动替你给手机 Telegram 发回执并把表情更新为 `✅`！
   - *(进阶小技巧)*：如果你的 OpenClaw / Hermes 本身暴露了 OpenAI-compatible Chat Completions 入口，甚至可以直接保持 `AGENT_MODE=direct_llm`，把 `LLM_BASE_URL` 指向你的 OpenClaw 网关即可无缝接管！

---

### 接法 C（Windows 桌面玩家）：对接 Windows 上的 **WorkBuddy / Antigravity / Claude Code**

Windows 电脑最大的痛点是**会休眠、关机、没有公网 IP**，而你在菜市场或餐桌上随时会用手机拍照。双容器底座完美解决这个矛盾：

1. **服务器端**：启用 `AGENT_MODE=pull`（建议仅通过 Tailscale 或 WireGuard 暴露 `:3553`，不要裸露到公网）：
   ```env
   AGENT_MODE=pull
   AGENT_BRIDGE_PORT=100.x.x.x:3553   # 绑定你的服务器 Tailscale IP
   AGENT_BRIDGE_SECRET=换成一个随机强密钥
   ```
   手机 Telegram 随时发图，服务器上的 `gancook-agent` 24×7 接住、压缩并按 `15m + 10m` 规则打包落盘在队列里，**电脑关机也不丢一条消息**。
2. **Windows 端（WorkBuddy / Antigravity / Claude Code）**：
   - 接入 GanCook 远程 MCP：`https://你的域名/api/mcp`（Bearer `gc_你的个人密钥`），或者安装 `gancook` CLI（支持 `gancook mcp-bridge` 给仅支持 stdio 的客户端使用）。
   - 给你的 WorkBuddy 配一条定时任务（如每 15 分钟或唤醒时检查一次 `GET http://<服务器TailscaleIP>:3553/api/batches/ready`）：
     - 有待处理批次时，WorkBuddy 拉取消息和图片（`GET /api/batches/{id}/images/{label}`）→ 理解并调用 GanCook MCP/CLI 录入 → 调 `POST /api/batches/{id}/complete` 让底座给你的手机发 Telegram 完成回执！
     - 队列为空时直接跳过，**零模型开销**。

---

## 日常 Telegram 指令速查

| 指令 | 作用 |
| :--- | :--- |
| 直接发图 / 发文字 | 静默收入当前批次（落盘 SQLite，点 `👀` 确认，不发文字打扰） |
| `/status` | 查看当前批次已攒几条消息/几张图，以及距离自动结算还剩多久 |
| `/now` | 不等 15 分钟 / 10 分钟静默，立刻结算当前批次 |
| `/drop` | 丢弃当前未结算的草稿箱（发错图时反悔用） |
| 点击回执的 `↩️ 撤销本批` | 利用 `delete:own_recent` 权限安全撤回刚录入的记录（仅限 24h 内本人记录） |

---

## 实况照片（Live Photo / Motion Photo）、饭局照片墙与双栏食记完整通路（已内置）

GanCook 主应用（`gancook`）与 Telegram 底座（`gancook-agent`）已内置**零 FFmpeg 依赖**的通用实况照片底座（`POST /api/v1/media` + HTTP `206 Partial Content` Range 流式播放），全面服务于**饭局照片墙（这顿的照片）**、**《天子食经》**（外出探店食记）、**《尚膳司手札》**（居家做菜笔记）与**菜谱多图相册**：

> **⚠️ 重要提醒：Telegram 发送实况照片切勿使用普通相册发送！**
> Telegram 的默认相册发送（**即便开启了 HD 高清画质**）都会把图片重编码为渐进式 JFIF JPEG，**彻底剥离 XMP 元数据与尾部内嵌 MP4 实况视频轨**。
> - **Android 手机（小米 / Pixel / 三星 / 华为 / OPPO / vivo Motion Photo）**：请在 Telegram 选择 **「文件（File / 原图不压缩）」** 发送实况 JPEG，底座保留原始字节不经重采样；提交至 `POST /api/v1/media` 或 `POST /api/v1/meals/{id}/photos` 时，后端纯 Rust 自动无损切出 WebP 封面 + 缩略图 + 洁净 MP4（原生兼容 Ultra HDR GainMap、三星 `MotionPhoto_Data`/`SEFT`、华为 `LIVE_` 尾部等格式）。
> - **iPhone Live Photo / 通用配对实况**：请在 Telegram 同组发送（`media_group_id`）或在 10 秒内连续发送一张静态封面图 + 对应 1.5–4s `.mov` / `.mp4` 短视频，底座与 `POST /api/v1/media` / `POST /api/v1/meals/{id}/photos` 会自动合并为 `kind = "live_photo"` 素材。

1. **Agent 意图分流规则（避免发做饭图被误写成长文手札）**：
   - **发今天/某天做的饭图、一桌菜成品照**（如「这是我做的饭 12.29 的」）→ 默认调用 MCP `add_meal_photo`（或 `POST /api/v1/meals/{id}/photos` / `gancook meals upload-photo`）挂入对应饭局的 **「这顿的照片」**，按需顺手调 `toggle_my_duty` 记掌勺，**不要擅自写《尚膳司手札》长文**；若用户明确要求同步归档进手札，则归入 `每日做饭` 分类。
   - **明确写居家做菜复盘、火候心得、食谱笔记** → 写入 **《尚膳司手札》**（`section: "shouza"`，支持关联 `dishIds` 与分类筛选）。
   - **外出探店、餐厅点评与同店复访** → 写入 **《天子食经》**（`section: "shijing"`，支持同店 `sameVenueHistory` 与城市/菜系多维筛选）。
2. **默认 Agent 能力与预备菜单授权**：
   - `随手拍记录助手（recorder）` 与 `管家（manager）` 预设默认包含 `write:prep_menu`、`write:drinks`、`write:journals`、`write:media`、`write:photos`。
   - Agent 对**预备菜单（`wishlist` 想吃 / `learning` 学做）拥有完整增删改权限**；当没有实拍图时，默认提示词要求 Agent 自动生成配图或绘制干净的暖色系手绘安全 SVG（严禁 `<script>` / `on*=` / `<foreignObject>` / 外部 URL）。
   - **转正红线不变**：只有家庭管理员在网页端登录 Session 后，才可将预备菜一键转正至正式菜谱（`POST /api/v1/dishes/{id}/promote`），Agent Token 不可越权转正或修改他人正式菜。
3. **内置 MCP 工具一览（`/api/mcp`，共 24 个工具）**：
   - **饭局与照片**：`get_kitchen_context`、`list_meals`、`get_meal_detail`、`create_meal`、`add_meal_photo`（支持 `mediaAssetId` 实况挂载或 `imageBase64`）、`toggle_meal_orders`、`record_outing`、`submit_meal_review`、`toggle_my_duty`
   - **备菜与菜谱**：`log_prep`、`search_dishes`、`batch_create_dishes`
   - **冰箱 / 冷库库存**：`list_fridge_items`（按状态/温区/品类/临期/关键词检索库存并返回摘要）、`batch_add_fridge_items`（单次最多 50 项批量入库，支持独立裁切图 `imageBase64`/`mediaAssetId` 或系统贴图 `stickerKey` 与自动保质期推算）、`update_fridge_item`（改温区/数量/贴图、快捷延期 `extendDays`、标记消耗/丢弃或恢复在库）
   - **预备菜单**：`list_prep_dishes`、`create_prep_dish`（支持 `svgContent` / `imageBase64`）、`update_prep_dish`、`delete_prep_dish`
   - **饮品模块**：`list_drinks`、`create_drink_order`
   - **双栏食记**：`list_journals`（支持 `category` / `dishId` / `hasLive` 筛选与多维 facets）、`create_journal`、`update_journal`（支持 `section: "shijing" | "shouza"`、`mediaIds`、`dishIds`）
