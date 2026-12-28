# `gancook` — GanCook v2 CLI & MCP Bridge

A standalone, zero-OpenSSL Rust CLI (`gancook-cli`, binary `gancook`) for interacting with a [GanCook v2](../README.md) family kitchen server from terminals, shell pipelines, and Coding Agents (Claude Code, Antigravity, Codex, OpenClaw), plus a built-in **Stdio-to-HTTP MCP Bridge** for stdio-only MCP hosts.

## Features

- **Single static-friendly binary**: pure Rust with `reqwest` (`rustls-tls`), zero OpenSSL dependency.
- **Agent-first ergonomics**: `--json` on every command for clean machine-readable JSON output + `--idempotency-key` for safe retries.
- **1-shot kitchen context**: `gancook context` fetches `/api/v1/agent/context` (~1.5 KB snapshot of today's meals, menu categories, dishes, recent ingredients, and venues).
- **Local file workflows**: multipart photo uploads (`meals upload-photo`), prep receipt uploads (`prep create --image`), `@file` JSON inputs (`--items-json @items.json`), and batch recipe imports (`dishes batch-import recipes.json` or `-` for stdin).
- **Stdio-to-HTTP MCP Bridge**: `gancook mcp-bridge` connects stdio-only MCP clients (such as Claude Desktop) directly to your GanCook server's remote `/api/mcp` endpoint.

---

## Build & Install

### Local Cargo Build (Rust 2021)

```bash
cd cli
cargo build --release
# Binary is at: target/release/gancook
```

Install into `$CARGO_HOME/bin`:

```bash
cargo install --path cli
```

### Build Inside Docker (`rust:1-bookworm`)

```bash
docker run --rm -v "$(pwd)/cli:/src" -w /src rust:1-bookworm \
  sh -c "cargo test && cargo build --release"
```

---

## Configuration & Authentication

First, create a personal scoped API token (`gc_...`) on your GanCook web app under **`/me` → API 与 Agent 接入** (for example, the `recorder` or `manager` preset).

### Interactive Login (Recommended)

`auth login` verifies your token via `GET /api/v1/agent/context` and saves `~/.gancook/config.json` (with `0600` file permissions and `0700` directory permissions on Unix):

```bash
gancook auth login --url https://gancook.10k.ren --token gc_your_personal_token
gancook auth whoami
```

### Configuration Precedence

1. Global CLI flags: `--url <URL>` and `--token <TOKEN>`
2. Environment variables: `GANCOOK_URL` and `GANCOOK_TOKEN`
3. Fallback config file: `~/.gancook/config.json` (override path with `GANCOOK_CONFIG`)

Example `~/.gancook/config.json`:

```json
{
  "url": "https://gancook.10k.ren",
  "token": "gc_your_personal_token"
}
```

---

## Global Flags

Global flags can appear before or after any subcommand:

| Flag | Env Var | Description |
| :--- | :--- | :--- |
| `--url <URL>` | `GANCOOK_URL` | GanCook server base URL (trailing slashes and `/api/v1` or `/api/mcp` are normalized automatically) |
| `--token <TOKEN>` | `GANCOOK_TOKEN` | Personal Bearer API token (`gc_...`) |
| `--json` | — | Output raw machine-readable JSON on `stdout` (and structured JSON errors on `stderr`) |
| `--idempotency-key <KEY>` | — | Attaches `Idempotency-Key: <KEY>` header on mutating requests (`POST`, `PUT`, `DELETE`) |

---

## Command Reference & Examples

### Auth & Kitchen Context

```bash
# Verify identity & save credentials
gancook auth login --url https://gancook.10k.ren --token gc_...

# Check current authenticated user and family
gancook auth whoami
gancook auth whoami --json

# 1-shot compact kitchen snapshot (~1.5KB JSON)
gancook context
gancook context --json
```

### Meals, Orders, Photos, Outings & Reviews

```bash
# List meals
gancook meals list
gancook meals list --scope all --kind out --date 2026-12-28 --json
gancook meals list --scope all --q 火锅

# Inspect full meal details
gancook meals show <meal_id>

# Create a meal (idempotent)
gancook meals create \
  --meal-type dinner \
  --date 2026-12-28 \
  --dining-time 18:30 \
  --deadline 17:30 \
  --title "周末家宴" \
  --idempotency-key meal-20261228-dinner

# Toggle a dish order for a meal
gancook meals order <meal_id> <dish_id>

# Upload a meal or review photo (multipart)
gancook meals upload-photo <meal_id> ./dinner.jpg
gancook meals upload-photo <meal_id> ./plate.png --source review --idempotency-key photo-1

# Record dining-out details
gancook meals outing <meal_id> \
  --venue "老街砂锅粥" \
  --category meal \
  --total 168.50 \
  --headcount 3 \
  --paid 158.00

# Submit a review for a completed meal (scoreX10: 10..=50)
gancook meals review <meal_id> --score-x10 48 --comment "红烧肉软糯入味！"

# Submit a 6-axis scientific review (--dims-json supports inline JSON or @file)
gancook meals review <meal_id> \
  --score-x10 47 \
  --dims-json '{"taste":49,"aroma":48,"presentation":45,"heat":47,"portion":46,"value":47}' \
  --comment "火候刚刚好"
```

### Prep Ledger & Receipts

```bash
# List prep logs (defaults to today)
gancook prep list
gancook prep list --date 2026-12-28 --json

# Create a prep log with inline JSON items + receipt image
gancook prep create \
  --date 2026-12-28 \
  --slot dinner \
  --items-json '[{"name":"五花肉","source":"bought","qty":"1.2斤","priceCents":2850},{"name":"娃娃菜","source":"bought","qty":"1颗","priceCents":420}]' \
  --note "菜市场采购" \
  --image ./receipt.jpg \
  --idempotency-key prep-20261228-01

# Load items from a local file (@path) or stdin (@-)
gancook prep create --date 2026-12-28 --slot lunch --items-json @./items.json

# Delete a prep log (API tokens require delete:own_recent and <24h age)
gancook prep delete <prep_id>
```

### Dishes & Batch Recipe Import

```bash
# List active dishes (or include archived)
gancook dishes list
gancook dishes list --include-archived --json

# Batch-import dishes from a JSON array OR {"dishes": [...]} file
gancook dishes batch-import ./recipes.json --json --idempotency-key import-20261228

# Or stream directly from stdin
cat recipes.json | gancook dishes batch-import - --json
```

Accepted `recipes.json` formats:

```json
[
  {
    "name": "番茄炒蛋",
    "description": "酸甜下饭，蛋嫩汁浓，10分钟快手菜",
    "tags": ["快手", "下饭"],
    "category": "stirfry",
    "pinned": true
  }
]
```

or wrapped in `{ "dishes": [ ... ] }`.

### Duties & Kitchen Stats

```bash
# Toggle personal duty (prep | cook | clean)
gancook duties toggle --date 2026-12-28 --slot dinner --kind cook

# 18-week 4-role family kitchen stats
gancook stats
gancook stats --json
```

---

## Stdio-to-HTTP MCP Bridge (`gancook mcp-bridge`)

GanCook v2 natively exposes a Streamable HTTP MCP endpoint at `<url>/api/mcp`. If your MCP host only supports **stdio** MCP servers (for example Claude Desktop or older CLI hosts), `gancook mcp-bridge` bridges newline-delimited JSON-RPC 2.0 on `stdin`/`stdout` directly to `<url>/api/mcp`:

- Forwards every JSON-RPC request with `Authorization: Bearer <token>`.
- Propagates `Mcp-Session-Id` headers when returned by the server.
- Silently ignores `202 Accepted` / empty notification replies (such as `notifications/initialized`).
- Emits structured JSON-RPC error frames instead of crashing on upstream HTTP or transport errors.
- Keeps `stdout` strictly pure JSON-RPC (diagnostics go to `stderr` only).

### Example: Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "gancook": {
      "command": "/usr/local/bin/gancook",
      "args": ["mcp-bridge"],
      "env": {
        "GANCOOK_URL": "https://gancook.10k.ren",
        "GANCOOK_TOKEN": "gc_your_personal_token"
      }
    }
  }
}
```

If you already ran `gancook auth login`, you can omit the `env` block and `gancook mcp-bridge` will automatically read `~/.gancook/config.json`.

---

## Exit Codes

| Exit Code | Meaning |
| :--- | :--- |
| `0` | Success |
| `1` | Generic API (`5xx` / `400`) or I/O error |
| `2` | Invalid CLI arguments or malformed local JSON input |
| `3` | Missing or invalid configuration (`--url` / `--token` / `config.json`) |
| `4` | Network / TLS / timeout error |
| `5` | `401 Unauthorized` (invalid or expired token) |
| `6` | `403 Forbidden` (missing token scope or session-only endpoint) |
| `7` | `404 Not Found` |
| `8` | `429 Too Many Requests` (per-token rate limit exceeded) |
