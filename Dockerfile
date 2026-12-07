# PRIME MONIR • Maya v1.0.0 ULTRA — Railway Docker build.
#
# WHY A DOCKERFILE (2026-12-01): Railway builds this service with
# Railpack v0.44.0, NOT Nixpacks — the build log shows "using build driver
# railpack-v0.44.0" and zero mentions of ffmpeg/nixpacks/apt-get, so the
# repo's nixpacks.toml ([phases.setup] aptPkgs = ["ffmpeg"]) is NEVER read
# and the image ships without ffmpeg. Railway always uses a Dockerfile
# found at the repo root, so THIS file is what guarantees the binary.
# nixpacks.toml stays in place (harmless; documents intent if the builder
# ever switches back). No railway.json was added: Railway's config-as-code
# is deprecated (existing files stop working 2026-12-01) and the Dockerfile
# alone is sufficient.
#
# Base image pins Node 22.23.5 to match package.json engines >=22.23.5
# (the version Railway already runs) — tag 22.23.5-bookworm-slim verified
# on Docker Hub (official node image, supported-tags list).
# ffmpeg comes from Debian bookworm apt (system binary on PATH — the bot
# shells out to bare `ffmpeg`, see lib/media/ffmpeg.js getFfmpegVersion).
# Single-stage, minimal: no extra tooling, no EXPOSE (the bot serves no
# HTTP; it connects out to WhatsApp).

FROM node:22.23.5-bookworm-slim

# ca-certificates is REQUIRED (not optional): curl needs the CA bundle
# for the HTTPS yt-dlp download — without it the build fails at the
# curl step with `curl: (77) error setting certificate file`
# (Unit 1 deploy 9a58bca3, Dockerfile step [3/7], 2026-12-02).
# v8.0 U16 .apk git LAW (§11.4) — `git` is REQUIRED: `.sg`/`.sgit`
# delivers a REAL `git clone` + zip (working tree + full .git), and
# bookworm-slim ships NO git by default. Without it the clone path
# falls back to the codeload zip (`direct zip (git clone নয়)` label).
# AINCRAD APEX (payload 94, audit C §4-§5) — `fonts-noto-core` is
# REQUIRED: bookworm-slim ships NO fonts, so sharp SVG <text> renders
# as tofu boxes without it (even English). One package gives Noto Sans
# (Latin) + Noto Sans Bengali Regular/Bold, ~42.5 MB installed.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip curl ca-certificates git fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

# v5.5-A §1 — header-overflow guard (Node http/llhttp default is 16KB;
# WhatsApp + yt-dlp responses have overflowed it): 128KB ceiling.
# Railway env NODE_OPTIONS is set separately by the operator (parent
# step) — this ENV is the in-image fallback for any host that runs the
# image without it.
ENV NODE_OPTIONS="--max-http-header-size=131072"

# v6.0 Unit 2 — yt-dlp BAKED at build time (single source: this RUN).
# Asset MUST be `yt-dlp_linux` (PyInstaller one-file ELF), NOT the plain
# `yt-dlp` asset: that one is a Python zipapp (#!/usr/bin/env python3 +
# PK zip) and lib/ytdlp.js rejects it in the ELF-magic check — every
# genuine download failed the check on Railway (v6.0 audit root cause).
# Same asset in lib/ytdlp.js YTDLP_RELEASE_URL (runtime-download
# fallback). Runtime-download stays only as fallback when the baked
# binary is missing/broken — never both in the same deploy. YTDLP_PATH
# pins the baked location. A failed bake fails the BUILD (fail-closed)
# instead of shipping a silently yt-dlp-less image.
ENV YTDLP_PATH=/usr/local/bin/yt-dlp
RUN curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
    && chmod +x /usr/local/bin/yt-dlp \
    && /usr/local/bin/yt-dlp --version

# v7.5 U2 — PO-token (bgutil) provider, baked at build time.
# (a) yt-dlp PLUGIN (pip): `bgutil-ytdlp-pot-provider==2.0.2` with
# --target into /opt/yt-dlp-plugins/bgutil — the NESTED layout is
# mandatory: yt-dlp's --plugin-dirs expects each CHILD dir to contain
# a yt_dlp_plugins/ package (VM-proven 2026-12-02: flat --target layout
# prints "Plugin directories: none"; nested layout prints
# "PO Token Providers: bgutil:http-2.0.2 (external)" under the standalone
# yt-dlp_linux 2026.11.23 binary). No runtime deps (Requires-Dist empty),
# so --no-deps is safe. A failed bake fails the BUILD (fail-closed).
# (b) HTTP SERVER: the provider's server/ (TypeScript) is fetched as a
# pinned tarball (tag 2.0.2 = plugin 2.0.2), npm ci + npx tsc build →
# /opt/pot-server (build/ + prod node_modules only; devDeps pruned).
# scripts/start-with-pot-server.sh runs `node build/main.js
# --host 127.0.0.1 --port 4416` (loopback ONLY — the server is
# unauthenticated) before the bot starts. ENV below are the in-image
# defaults lib/ytdlp.js reads (Railway env can override both).
ENV YTDLP_PLUGIN_DIRS=/opt/yt-dlp-plugins
ENV PO_TOKEN_SERVER_URL=http://127.0.0.1:4416
RUN pip install --no-deps --target /opt/yt-dlp-plugins/bgutil 'bgutil-ytdlp-pot-provider==2.0.2' \
    && /usr/local/bin/yt-dlp --plugin-dirs /opt/yt-dlp-plugins -v 2>&1 | grep -q "yt_dlp_plugins"
RUN curl -fsSL https://codeload.github.com/Brainicism/bgutil-ytdlp-pot-provider/tar.gz/refs/tags/2.0.2 -o /tmp/bgutil.tar.gz \
    && mkdir -p /opt/pot-server-src \
    && tar -xzf /tmp/bgutil.tar.gz -C /opt/pot-server-src --strip-components=1 \
    && rm -f /tmp/bgutil.tar.gz \
    && cd /opt/pot-server-src/server \
    && npm ci --no-audit --no-fund \
    && npx tsc \
    && npm prune --omit=dev \
    && mkdir -p /opt/pot-server \
    && cp -r build node_modules package.json /opt/pot-server/ \
    && rm -rf /opt/pot-server-src \
    && test -f /opt/pot-server/build/main.js

WORKDIR /app

# Deps first (layer cache): package-lock.json is in sync with package.json
# (52 deps, lockfileVersion 3 — verified by tests/A8_ffmpeg_docker.test.js),
# so npm ci is exact and reproducible. --omit=dev: the repo has 0 devDeps,
# so this changes nothing today but keeps dev tooling out of the image
# if any are ever added.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# v7.5 U2 — start wrapper: bgutil PO-token server (loopback) first, then
# the bot (npm run start). The wrapper never blocks the boot: if the
# server is missing or fails to answer /ping, the bot still starts
# (yt-dlp runs without a PO token, as before).
CMD ["/bin/sh", "scripts/start-with-pot-server.sh"]
