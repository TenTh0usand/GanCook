# syntax=docker/dockerfile:1.7
# Full multi-stage production image (Vite PWA + Single-Binary Rust Server)

FROM node:22-bookworm-slim AS web-builder
WORKDIR /app/web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml* web/pnpm-workspace.yaml* ./
RUN --mount=type=cache,id=gancook-pnpm-store,target=/root/.local/share/pnpm/store \
    if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else npm install; fi
COPY web/ ./
RUN if [ -f pnpm-lock.yaml ]; then pnpm build; else npm run build; fi

FROM rust:1-bookworm AS rust-builder
WORKDIR /app
ENV CARGO_BUILD_JOBS=4
COPY server/Cargo.toml server/Cargo.lock* ./server/
COPY server/src ./server/src
COPY --from=web-builder /app/web/dist ./web/dist
WORKDIR /app/server
RUN --mount=type=cache,id=gancook-cargo-reg,target=/usr/local/cargo/registry \
    --mount=type=cache,id=gancook-cargo-git,target=/usr/local/cargo/git \
    --mount=type=cache,id=gancook-target,target=/app/server/target \
    cargo build --release && \
    cp /app/server/target/release/gancook-server /usr/local/bin/gancook-server && \
    strip /usr/local/bin/gancook-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata curl && \
    rm -rf /var/lib/apt/lists/*
ENV TZ=Asia/Shanghai \
    BIND_ADDR=0.0.0.0:3552 \
    DATA_DIR=/data \
    COOKIE_SECURE=auto
WORKDIR /app
COPY --from=rust-builder /usr/local/bin/gancook-server /usr/local/bin/gancook-server
COPY seed-assets /app/seed-assets
VOLUME ["/data"]
EXPOSE 3552
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3552/api/v1/health || exit 1
ENTRYPOINT ["/usr/local/bin/gancook-server"]
