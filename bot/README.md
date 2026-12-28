# `gancook-bot` — GanCook v2 常驻 Telegram 随手拍批处理底座（Agent Base）

极致轻量的独立 Rust 单二进制容器（纯 `rustls` 零 OpenSSL，运行时仅占约 **10–15 MB 内存**），作为与 GanCook 主服务彻底解耦的**第 2 个常驻 Docker 容器（Agent 底座）**运行。

你可以按自己的习惯插拔任意 Agent 平台：
- **`AGENT_MODE=direct_llm`**（默认，开箱即用）：直连 DeepSeek V4.1 Flash（或任意 OpenAI-Compatible 多模态模型）单次规划并录入 GanCook；
- **`AGENT_MODE=webhook`**（服务端 Agent）：批窗口结算后自动 POST 推送给 **Hermes / OpenClaw** 等常驻 Agent，由其通过 `/api/mcp` 或 `gancook` CLI 处理后回传回执；
- **`AGENT_MODE=pull`**（桌面 / 休眠电脑 Agent）：批窗口结算后 7×24h 持久化在服务端 SQLite 队列中，即使你的 **Windows WorkBuddy / Antigravity** 关机休眠也不会丢消息，开机后拉取处理即可！

---

## 核心特性

- **严格单用户私聊白名单**：仅响应 `chat.type == "private"` 且 `from.id == TELEGRAM_ALLOWED_USER_ID` 的私聊消息，群聊及任何其他用户的消息一律静默忽略。
- **防撕裂批窗口调度（15m + 10m）**：
  - 收到消息后落盘至本地 SQLite WAL（容器重启不丢草稿），仅在原消息轻点 `👀` 表情确认，不刷屏回复。
  - 满足 **`距首条消息 ≥ 15 分钟` 且 `距末条消息安静 ≥ 10 分钟`** 时统一结算（单批满 `12` 张图、连续发送超 `2` 小时兜底上限、或手动发送 `/now` 时立刻触发）。
  - **空闲绝对零开销**：无待处理草稿时 **0 LLM 调用、0 GanCook 请求、0 Token 消耗**。
- **双轨图片压缩**：
  - **上传轨 (`orig`)**：EXIF 纠正并剥离元数据，≤ 2MB 高清 JPEG 专供上传 GanCook 照片墙 / 备菜小票。
  - **识别轨 (`vision`)**：长边 1280px（批次 ≥ 6 张图时自动降至 768px）紧凑 JPEG 专供多模态识别，省 60–75% 视觉 Token 且价格数字依然清晰。
- **置信度分级 + 幂等防重 + 全模式一键撤销**：
  - 所有写请求携带确定性 `Idempotency-Key`，网络重试绝不重复记账或重复传图。
  - 无论 `direct_llm` 自动入库还是 `webhook`/`pull` 外部 Agent 回传 `createdResources`，均支持点击 Telegram 按钮 **`[↩️ 撤销本批]`** 一键回滚（24h 内，基于 Token 的 `delete:own_recent` 权限）。

---

## 三种 `AGENT_MODE` 接入模式详解

### 模式一：`direct_llm`（默认 · 开箱即用）
适合希望零额外编排、仅配置一个多模态 API Key（如 `deepseek-v4.1-flash-1214`）就全自动运行的自托管用户：
```env
AGENT_MODE=direct_llm
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_API_KEY=sk-...
LLM_MODEL=deepseek-v4.1-flash-1214
```
- 置信度 `≥ 0.75` 且无歧义：自动调用 GanCook API 入库，原消息表情 `👀 → ✅`，发送 1 条摘要回执 + `[↩️ 撤销本批]`。
- 置信度 `< 0.75` 或存在歧义：发送确认卡片 + `[✅ 确认录入]` / `[❌ 忽略]` 按钮，点确认后才写入。

### 模式二：`webhook`（对接 Hermes / OpenClaw 等服务端 Agent）
适合已在服务器上部署 Hermes、OpenClaw 或自定义 Agent 编排引擎的用户（无需填写 `LLM_API_KEY`）：
```env
AGENT_MODE=webhook
AGENT_WEBHOOK_URL=http://hermes:8080/hooks/gancook-batch
AGENT_BRIDGE_BIND=0.0.0.0:3553
AGENT_BRIDGE_SECRET=your-strong-bridge-secret
```
流程：
1. 批窗口触发后，`gancook-bot` 拉取最新的 `GET /api/v1/agent/context`，并将结构化批次 JSON（含 `batchId`、`timeline`、`messages`、`images` 下载路径、`completePath`、`kitchenContext`）以 `Authorization: Bearer <AGENT_BRIDGE_SECRET>` `POST` 到 `AGENT_WEBHOOK_URL`，标记批次为 `dispatched`。
2. 外部 Agent 按需从 `GET /api/batches/{id}/images/{slug}?track=vision|orig` 下载图片，并通过 GanCook `/api/mcp` 或 `gancook` CLI 完成录入。
3. 处理完毕后，外部 Agent 调用 `POST /api/batches/{id}/complete` 传回 `receiptText`（及可选 `createdResources`），`gancook-bot` 立刻把摘要（带 `[↩️ 撤销本批]` 按钮）发给你的 Telegram，并将原消息表情由 `👀` 更新为 `✅`、清理临时图片缓存。

### 模式三：`pull`（对接 Windows WorkBuddy / Antigravity 等桌面 Agent）
适合主力 Agent 运行在个人电脑（可能随时休眠/关机），但希望手机在外面随时拍图发 Telegram 永不丢失的用户（无需填写 `LLM_API_KEY`）：
```env
AGENT_MODE=pull
AGENT_BRIDGE_BIND=0.0.0.0:3553
AGENT_BRIDGE_SECRET=your-strong-bridge-secret
```
流程：
1. 批窗口触发后，`gancook-bot` 将批次标记为 `ready_for_agent` 持久化在 SQLite 中，7×24h 安心暂存（含原图与识别图双轨缓存）。
2. 桌面端 WorkBuddy / 定时任务上线后，调用 `GET /api/batches/ready` 拉取全部待处理批次，下载图片并通过 `/api/mcp` 或 `gancook` CLI 写入 GanCook。
3. 最后调用 `POST /api/batches/{id}/complete` 发送 Telegram 摘要回执并更新 `👀 → ✅`。

---

## Bridge HTTP API 参考（默认 `:3553`）

除 `GET /health` 公开用于容器探活外，所有 `/api/*` 接口均强制校验请求头 `Authorization: Bearer <AGENT_BRIDGE_SECRET>`：

| 方法与路径 | 鉴权 | 说明 |
| :--- | :--- | :--- |
| `GET /health` | 公开 | 返回 `{ ok, mode, pendingMessages, readyBatches }` |
| `GET /api/batches/ready` | Bearer | 返回全部 `ready_for_agent` / `dispatched` 批次（含时间线、消息数组与双轨图片路径） |
| `GET /api/batches/{id}/images/{label}?track=orig\|vision` | Bearer | 下载缓存 JPEG 图片（`label` 支持 `img1` / `img#1`；`track` 默认 `vision`） |
| `POST /api/batches/{id}/complete` | Bearer | 提交最终摘要回执并标记批次 `done`；Body：`{ "receiptText": "...", "createdResources": [{ "resourceType": "prep", "resourceId": "...", "label": "..." }] }` |

---

## 快速部署指南

### 第一步：创建 Telegram Bot 并获取个人 User ID

1. 在 Telegram 搜索 **`@BotFather`**，发送 `/newbot`，复制生成的 **`TELEGRAM_BOT_TOKEN`**。
2. 在 Telegram 搜索 **`@userinfobot`**，发送任意消息，复制你的纯数字 **`Id`** 作为 **`TELEGRAM_ALLOWED_USER_ID`**。

### 第二步：在 GanCook `/me` 生成个人专属 API Token

1. 浏览器登录你的 GanCook v2（如 `https://gancook.10k.ren`）。
2. 进入 **「我的 (`/me`)」 → 「API 与 Agent 接入」**，创建个人令牌，推荐选择 **「随手拍记录助手 (`recorder`)」** 预设（含 `delete:own_recent`，支持 24 小时内一键撤销；绝无法改密码、改存储或删历史数据）。
3. 复制仅展示一次的 **`gc_...`** 令牌作为 **`GANCOOK_TOKEN`**。

### 第三步：配置 `.env` 并用 Docker Compose 启动

```bash
cd bot
cp .env.example .env
cp docker-compose.example.yml docker-compose.yml
# 编辑 .env，按需选择 AGENT_MODE（direct_llm / webhook / pull）并填入密钥
docker compose up -d --build
docker compose logs -f gancook-bot
```

> 容器内置 `mem_limit: 128m` 限制与 `/health` 健康检查，实际常驻内存约 10–15 MB；SQLite 数据与缓存存放在 `./bot-data`（容器内 `/data`）。

---

## 内置斜杠命令

| 命令 | 说明 |
| :--- | :--- |
| `/status` | 查看当前待结算草稿箱的消息数、图片数、预计自动触发时间及外部 Agent 待处理批次数 |
| `/now` | 不等批窗口，立刻结算/投递当前草稿箱 |
| `/drop` | 清空当前未结算的草稿消息与缓存图片 |
| `/help` | 查看使用说明与当前运行模式 |

---

## 本地编译与单元测试

```bash
cd bot
cargo test
```
