<div align="center">

# 🍳 GanCook v2 (Rust + Mobile PWA Full Rewrite)

**Lightweight · Effortless · Reliable** — A private, self-hosted family meal planner, collaborative ordering menu, photo voting wall, and Agent-ready kitchen hub.

[![Version](https://img.shields.io/badge/version-v2.0.0-ffd230?style=flat-square&labelColor=101828)](https://github.com/TenTh0usand/GanCook/releases/tag/v2.0.0)
[![Rust](https://img.shields.io/badge/backend-Rust%20Axum%200.8-101828?style=flat-square)](server/)
[![PWA](https://img.shields.io/badge/frontend-Installable%20Mobile%20PWA-007a55?style=flat-square)](web/)
[![MCP](https://img.shields.io/badge/agent-Native%20MCP%20%2B%20CLI%20%2B%20Bot-7f22fe?style=flat-square)](docs/AGENT_SETUP_GUIDE.md)
[![Legacy v1](https://img.shields.io/badge/v1%20Next.js%20archive-legacy--v1--nextjs-6a7282?style=flat-square)](https://github.com/TenTh0usand/GanCook/tree/legacy-v1-nextjs)

[中文 README](README.md) · [First-Principles Architecture](docs/ARCHITECTURE_FIRST_PRINCIPLES.md) · [Legacy v0.8.2 Audit](docs/LEGACY_AUDIT_AND_PARITY.md) · [Dual-Docker Agent Guide](docs/AGENT_SETUP_GUIDE.md)

</div>

---

> **Legacy Notice**: The previous Next.js edition (`v0.1.0`–`v0.8.2`) is archived intact on branch [`legacy-v1-nextjs`](https://github.com/TenTh0usand/GanCook/tree/legacy-v1-nextjs) and tag [`v0.8.2`](https://github.com/TenTh0usand/GanCook/releases/tag/v0.8.2). `v2.0.0` is a complete **Rust + embedded Mobile PWA** rewrite with **100% backward compatibility for existing `app.db` files** (auto-backed up prior to additive migration).

## Highlights

- **Single `17 MB` Rust Binary (`4–25 MiB` RAM, `~4–6 ms` API)**: Axum 0.8 + bundled SQLite WAL + pure-Rust AWS SigV4 (Cloudflare R2 explicit `Content-Length`) + WebP image pipeline + `rust-embed` static PWA delivery. Zero Node.js runtime in production.
- **Installable Mobile PWA + Modern Motion Craft**: Workbox Service Worker + Web App Manifest, Hugging Face `DESIGN.md` light/dark tokens, Panelo UI hairline components, 36 bespoke animated SVG icons, Calends/Jakub Krehel spring choreography, and direct-overlay mobile camera/album file triggers.
- **100% Family Feature Parity**: Home ⇄ Dining Out non-destructive icon toggle with money-burst/save-money particle effects, dual Everyday/Full menus + seasonal posters, full-screen optimistic ordering, grocery prep ledger, meal photo wall + democratic cover voting, half-star + 6-axis flavor radar reviews, and 4-role 18-week heatmaps.
- **Agent-First Ecosystem (Least-Privilege by Design)**:
  - Personal scoped API keys in `/me` (`readonly` / `recorder` / `manager` / custom 12-scope whitelist + expiry + rate limits + audit logs + `Idempotency-Key` dedup).
  - Hard red-line security: passwords, members, R2 storage secrets, full backup imports, and token management strictly require an interactive browser session cookie (`403 SESSION_REQUIRED` for any Bearer token).
  - One-click **copy-ready Agent Handoff Prompt** generated immediately with each key (just swap in your Model API Key / Telegram Bot Token and paste directly into Hermes, OpenClaw, WorkBuddy, Antigravity, or Claude).
  - Built-in Streamable HTTP **`/api/mcp`** (10 high-cohesion tools), standalone **`gancook` CLI** (`cli/`), and companion **`gancook-agent` Docker base** (`bot/`) with private-chat **15m window + 10m quiet grace** anti-tear batching across `direct_llm`, `webhook`, and `pull` modes.

## Quick Start (Docker)

```bash
# Main app only (drop-in upgrade for existing v0.8.2 /data directory)
docker run -d --name gancook --restart unless-stopped \
  -p 4258:3552 -v /path/to/data:/data \
  -e TZ=Asia/Shanghai -e COOKIE_SECURE=auto \
  ghcr.io/tenth0usand/gancook:v2.0.0

# Or Dual-Container Self-Host (Main App + Telegram/Agent Base)
docker compose --profile agent up -d
```

MIT License — built upon [Gloridust/GanCook](https://github.com/Gloridust/GanCook).
