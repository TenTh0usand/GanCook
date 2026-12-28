<div align="center">

# 🍳 GanCook v2（干饭厨子 · Rust + Mobile PWA 完全重构版）

**轻量、自由、少报错** — 为小家庭打造的私有自托管饮食协作、菜谱点餐、照片投票与 AI Agent 厨房空间。

[![Version](https://img.shields.io/badge/version-v2.0.0-ffd230?style=flat-square&labelColor=101828)](https://github.com/TenTh0usand/GanCook/releases/tag/v2.0.0)
[![Rust](https://img.shields.io/badge/backend-Rust%20Axum%200.8-101828?style=flat-square)](server/)
[![PWA](https://img.shields.io/badge/frontend-Installable%20Mobile%20PWA-007a55?style=flat-square)](web/)
[![MCP](https://img.shields.io/badge/agent-Native%20MCP%20%2B%20CLI%20%2B%20Bot-7f22fe?style=flat-square)](docs/AGENT_SETUP_GUIDE.md)
[![Legacy v1](https://img.shields.io/badge/v1%20Next.js%20archive-legacy--v1--nextjs-6a7282?style=flat-square)](https://github.com/TenTh0usand/GanCook/tree/legacy-v1-nextjs)

[English README](README.en.md) · [第一性原理架构](docs/ARCHITECTURE_FIRST_PRINCIPLES.md) · [旧版 v0.8.2 深度审计](docs/LEGACY_AUDIT_AND_PARITY.md) · [双容器 + Agent 接入指南](docs/AGENT_SETUP_GUIDE.md)

</div>

---

> **版本说明**：原 Next.js 版（`v0.1.0`–`v0.8.2`）已完整归档至 [`legacy-v1-nextjs`](https://github.com/TenTh0usand/GanCook/tree/legacy-v1-nextjs) 分支与 [`v0.8.2`](https://github.com/TenTh0usand/GanCook/releases/tag/v0.8.2) Tag。`v2.0.0` 从第一性原理使用 **Rust + 内嵌 Mobile PWA** 彻底重构，**100% 向下兼容旧版 `app.db`（启动自动备份并平滑迁移）**。

---

## ✨ 界面预览（Mobile PWA · 明/暗双模式）

<table>
  <tr>
    <td align="center"><img src="doc/img-v2/01_landing.png" width="210" alt="Landing"/><br/><sub>极简落地页</sub></td>
    <td align="center"><img src="doc/img-v2/03_home.png" width="210" alt="Home"/><br/><sub>首页与临近饭局</sub></td>
    <td align="center"><img src="doc/img-v2/05_meal_detail.png" width="210" alt="Meal Detail"/><br/><sub>饭局详情 · 在家/外出切换</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="doc/img-v2/06_dishes_menu.png" width="210" alt="Dual Menu"/><br/><sub>奈雪式双菜单与时令海报</sub></td>
    <td align="center"><img src="doc/img-v2/07_stats_dark.png" width="210" alt="Dark Stats"/><br/><sub>暗黑模式 · 四角色热力图</sub></td>
    <td align="center"><img src="doc/img-v2/08_admin.png" width="210" alt="Admin"/><br/><sub>R2 存储与全员 API 治理</sub></td>
  </tr>
</table>

---

## 🚀 为什么重构为 Rust v2？（实测对比）

| 指标 | v1（Next.js 16 + Node 22 + `sharp`） | **v2（Rust Axum 0.8 + 内嵌 PWA）** |
| :--- | :--- | :--- |
| **运行时形态** | Node.js V8 + `node_modules` + C++ 原生编译 | **单一 `17 MB` Rust 可执行文件**（零 Node 运行时） |
| **常驻内存（RSS）** | ~180 – 300 MiB | **启动 `4.4 MiB` / 运行 `13 – 25 MiB`** |
| **本地 API 延迟（平均）** | SSR 整树渲染 40 – 250 ms + 双重刷新 | **`3.9 – 6.1 ms`**（Brotli 压缩，客户端 0ms 即时筛选） |
| **PWA 离线安装** | 缺少 Service Worker（弱网报错） | **完整 Workbox `sw.js` + `manifest.webmanifest`** |
| **反代与 HTTP↔HTTPS** | Server Action 反代头冲突、Chrome 切协议锁死 | 相对路径 + 自动识别 `CF-Visitor` + **HTTP/HTTPS 双 Cookie 隔离** |
| **AI Agent 生态** | 36 个不透明 Server Actions 无法外接 | **个人细粒度 Token + 原生 `/api/mcp` + `gancook` CLI + 双容器 Agent 底座** |

---

## 🌟 核心功能全景

- **🍽️ 饭局与「在家 ⇄ 出去吃」切换**：自动定时开局（早 10:30 / 午 14:30 / 晚 21:30 默认截止，随时可手动结束），点击左侧图标 3D 翻转 + **撒钱 / 省钱了** 物理粒子特效，非破坏性保留已点菜品，外出记录店名/人均/实付/同行人。
- **📖 奈雪式双菜单与沉浸点菜**：家常菜单（精选 + 近 90 天常做）vs 完整菜单（二级分类 + 时令海报 + 常做 TOP 6），单受控编辑抽屉，支持手机 Chrome 弹窗直触拍照/相册上传（自动压缩 ≤ 2MB）。
- **📸 本餐照片墙、民主封面投票与双模式评价**：支持本地磁盘或 **Cloudflare R2 / S3 兼容存储**（显式 `Content-Length` + 300KB 四步连通测试 + `s3/` 前缀无缝混存）；每人一票选出本餐封面（戴皇冠微光）；简易半星 + 六维科学 SVG 雷达图。
- **🧺 备菜账本与四角色热力图**：买菜/冰箱食材记账并自动打卡备菜分工；备菜/做菜/点菜/善后四色 18 周热力图（按天防刷去重）。
- **🤖 Agent-First 开放底座（扩展性优先 · 权限最小化）**：
  - 每个成员在 **`我的 (/me) → API 与 Agent 接入`** 自助签发个人密钥（`只读查阅` / `随手拍记录助手` / `全功能菜谱管家` / 自定义 12 项细粒度权限 + 有效期 + 60 req/min 限流 + 操作审计日志）。
  - **硬安全红线**：密码修改、家庭成员、R2 存储配置、全库导入覆盖、密钥管理 **永远仅限浏览器 Session Cookie**，任何 API Token 均返回 `403 SESSION_REQUIRED`。
  - **一键生成「发给 Agent 的接入指令」**：生成密钥后自动产出一段完整文字，替换里面的模型 API Key 与 Telegram Bot Token 后直接发给 Hermes / OpenClaw / WorkBuddy / Antigravity / Claude 即可自动接入！
  - **内置原生 `/api/mcp`**（Streamable HTTP，10 个高内聚工具）+ **独立 `gancook` CLI**（含 stdio-to-HTTP `mcp-bridge` 与 [SKILL.md](cli/SKILL.md)）。
  - **双 Docker Agent 底座（`gancook-agent`）**：24×7 接住手机 Telegram 单人私聊随手拍，默认 **「首条满 15 分钟 + 末尾安静 ≥ 10 分钟」** 防撕裂合批（空窗口 0 Token），支持 `direct_llm`（DeepSeek V4.1 Flash 等）、`webhook`（服务器 Hermes/OpenClaw）与 `pull` 队列（Windows WorkBuddy）。

---

## 🐳 快速部署（Docker 双容器推荐）

### 方式 1：仅部署主应用（支持直接挂载旧版 v0.8.2 的 `/data` 无缝升级！）

> 从旧版升级时，v2 启动前会自动在 `/data` 生成 `app.db.pre-v2-<时间戳>.bak` 完整备份，所有成员密码、菜谱、饭局、照片与 R2 加密密钥均原样保留。

```bash
docker run -d \
  --name gancook \
  --restart unless-stopped \
  -p 4258:3552 \
  -v /path/to/your/data:/data \
  -e TZ=Asia/Shanghai \
  -e COOKIE_SECURE=auto \
  ghcr.io/tenth0usand/gancook:v2.0.0
```
*(若需本地源码构建，直接执行 `docker compose up -d gancook` 即可；首次空库想体验演示数据可加 `-e SEED_DEMO=1`。)*

### 方式 2：主应用 + Agent 底座双容器部署（手机 Telegram 随手拍）

详见完整 3 分钟手把手指南：[docs/AGENT_SETUP_GUIDE.md](docs/AGENT_SETUP_GUIDE.md) 与根目录 [docker-compose.yml](docker-compose.yml)：

```bash
# 1. 在 GanCook「我的 -> API 与 Agent 接入」创建「随手拍记录助手」个人密钥
# 2. 复制并填写 .env（填入 GANCOOK_TOKEN / TELEGRAM_BOT_TOKEN / TELEGRAM_ALLOWED_USER_ID / LLM_API_KEY）
docker compose --profile agent up -d
```

---

## 📁 仓库结构

```text
GanCook/
├── server/               # Rust Axum 0.8 单二进制后端（SQLite WAL / R2 SigV4 / WebP / /api/mcp）
├── web/                  # Vite + React 19 + Tailwind v4 + Motion + Workbox Mobile PWA
├── cli/                  # 独立 Rust CLI `gancook`（18 子命令 + stdio MCP 桥接 + SKILL.md）
├── bot/                  # 独立常驻 Agent 底座 `gancook-agent`（Telegram 15m/10m 批收件 + 三模桥接）
├── docs/                 # 第一性原理架构 / 旧版审计 / 设计与动效规范 / API 契约 / Agent 指南
├── Dockerfile            # 全量多阶段主应用镜像
├── docker-compose.yml    # 双容器自托管标准编排（gancook + gancook-agent）
└── .github/workflows/    # GitHub Actions 自动构建发布 GHCR 镜像
```

## 开源协议

基于 MIT License 开源，致敬上游项目 [Gloridust/GanCook](https://github.com/Gloridust/GanCook)。
