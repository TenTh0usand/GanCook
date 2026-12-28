# syntax=docker/dockerfile:1.7
# Multi-stage build for standalone GanCook v2 Telegram Batch-Window Bot & Agent Base (~10-15MB RAM)

FROM rust:1-bookworm AS builder
WORKDIR /app
ENV CARGO_BUILD_JOBS=4
COPY Cargo.toml Cargo.lock* ./
COPY src ./src
RUN --mount=type=cache,id=gancook-bot-cargo-reg,target=/usr/local/cargo/registry \
    --mount=type=cache,id=gancook-bot-cargo-git,target=/usr/local/cargo/git \
    --mount=type=cache,id=gancook-bot-target,target=/app/target \
    cargo build --release && \
    cp /app/target/release/gancook-bot /usr/local/bin/gancook-bot && \
    strip /usr/local/bin/gancook-bot

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata curl && \
    rm -rf /var/lib/apt/lists/*
ENV TZ=Asia/Shanghai \
    DATA_DIR=/data \
    AGENT_MODE=direct_llm \
    AGENT_BRIDGE_BIND=0.0.0.0:3553 \
    RUST_LOG=gancook_bot=info
WORKDIR /app
COPY --from=builder /usr/local/bin/gancook-bot /usr/local/bin/gancook-bot
VOLUME ["/data"]
EXPOSE 3553
HEALTHCHECK --interval=20s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3553/health || exit 1
ENTRYPOINT ["/usr/local/bin/gancook-bot"]
