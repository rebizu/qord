# qord self-host image: self-contained SFU + the built web client.
# Build context is the REPO ROOT (deploy/docker-compose.yml sets it).

# --- server: single-file linux-x64 publish ---------------------------------
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS server-build
WORKDIR /src
COPY server/ ./server/
RUN dotnet publish server/Qord.Sfu -c Release -r linux-x64 \
    --self-contained -p:PublishSingleFile=true -o /out

# --- web client: pnpm workspace build --------------------------------------
FROM node:24-bookworm AS web-build
WORKDIR /web
RUN npm i -g pnpm@12
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
# the self-host welcome pages + docs ride the web dist (tools/landing/dist-copy.mjs)
COPY landing ./landing
COPY docs ./docs
COPY README.md ./README.md
RUN pnpm install --filter @qord/web...
RUN pnpm --filter @qord/web build

# --- runtime ----------------------------------------------------------------
FROM debian:bookworm-slim
# curl = healthcheck; libicu72 = .NET globalization (self-contained builds
# segfault in CultureInfo without it).
RUN apt-get update && apt-get install -y --no-install-recommends curl libicu72 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=server-build /out .
COPY --from=web-build /web/apps/web/dist ./webdist
ENV QORD_URLS=http://0.0.0.0:8080 \
    QORD_DB=/data/qord.db \
    QORD_RECORDINGS=/data/recordings \
    QORD_CLIPS=/data/clips \
    QORD_UPLOADS=/data/uploads
# QORD_CLIPS must be pinned: the server default is CWD-relative "clips"
# (/app/clips), which sits OUTSIDE the /data volume — uploads died on
# container recreate while their db rows survived (dead share links).
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -sf http://127.0.0.1:8080/auth/methods || exit 1
ENTRYPOINT ["/app/Qord.Sfu"]
