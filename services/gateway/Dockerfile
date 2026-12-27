# syntax=docker.io/docker/dockerfile:1
# =============================================================================
# MEESHY GATEWAY - Fastify Service (Optimized Multi-Stage Build)
# Build context: monorepo root (../../)
# Dockerfile: services/gateway/Dockerfile
# Supports: bun (default) or pnpm via PACKAGE_MANAGER build arg
# =============================================================================

# ===== BASE STAGE =====
# ===== BUN DIST =====
# Binaire bun copié depuis l'image officielle (Docker Hub, variante alpine —
# la base est node:22-alpine/musl) plutôt que téléchargé via bun.sh/install :
# l'installateur tire GitHub Releases, dont le transport meurt par
# intermittence (release v1.25.9 échouée le 2026-08-12 malgré 3 tentatives ×
# 5 essais curl). Docker Hub est déjà l'origine authentifiée des images de
# base — plus aucun téléchargement GitHub dans le chemin de build.
ARG BUN_VERSION=1.3.14
FROM docker.io/oven/bun:${BUN_VERSION}-alpine AS bun-dist

FROM node:22-alpine AS base

LABEL maintainer="Meeshy Development Team <dev@meeshy.me>" \
      description="Meeshy Gateway - Fastify API Service with WebSocket support" \
      version="1.0.0" \
      org.opencontainers.image.source="https://github.com/isopen-io/meeshy" \
      org.opencontainers.image.documentation="https://docs.meeshy.me/gateway" \
      org.opencontainers.image.vendor="Meeshy" \
      org.opencontainers.image.licenses="MIT AND AGPL-3.0-only" \
      org.opencontainers.image.title="Meeshy Gateway" \
      org.opencontainers.image.description="Fastify API gateway for Meeshy platform"

# === BUILD METADATA ===
ARG BUILD_DATE
ARG VCS_REF
ARG VERSION=1.0.0

LABEL org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.version="${VERSION}"

ARG PACKAGE_MANAGER=bun
ARG PNPM_VERSION=9.15.0
ARG BUN_VERSION=1.3.14

ENV PNPM_HOME="/pnpm" \
    BUN_INSTALL="/bun" \
    PATH="/pnpm:/bun/bin:$PATH"

# ===== MANIFESTS STAGE (le graphe que le lockfile décrit) =====
# L'image s'installe DEPUIS LE LOCKFILE DE LA RACINE, figé (#11546). Le gel ne
# passe que si l'image porte exactement le graphe que `bun.lock` décrit : le
# manifeste de la racine et celui de CHAQUE workspace — un manifeste seul
# suffit, aucune source des autres applications n'entre. `--filter` borne
# ensuite l'installation au gateway et à ce dont il dépend.
# `scripts/check-gateway-docker-frozen-lockfile.mjs` (job `quality`) garde la
# liste ci-dessous alignée sur les workspaces de la racine.
FROM base AS manifests

ARG PACKAGE_MANAGER=bun

# Build tools for native modules (bcrypt, sharp, zeromq)
RUN apk add --no-cache \
    python3 \
    make \
    g++ \
    cmake \
    bash \
    curl

WORKDIR /app

COPY package.json bun.lock pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
COPY packages/design-tokens/package.json ./packages/design-tokens/
COPY packages/shared/package.json ./packages/shared/
COPY services/agent/package.json ./services/agent/
COPY services/gateway/package.json ./services/gateway/
COPY services/translator/package.json ./services/translator/

# Les scripts de la RACINE (`prepare`, `postinstall` : turbo, hooks git) n'ont
# rien à faire dans une image ; le lockfile ne les enregistre pas, les retirer
# ne touche pas au gel. Les scripts des DÉPENDANCES (bcrypt, zeromq) tournent
# comme avant. Le `pnpm-workspace.yaml` de l'image ne déclare que les
# workspaces : celui du dépôt restreint les builds natifs (`onlyBuiltDependencies`)
# et priverait l'image de bcrypt.
RUN node -e "const fs = require('fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); delete p.scripts; fs.writeFileSync('package.json', JSON.stringify(p, null, 2));" && \
    printf 'packages:\n  - "apps/*"\n  - "services/*"\n  - "packages/*"\n' > pnpm-workspace.yaml

COPY --from=bun-dist /usr/local/bin/bun /usr/local/bin/bun

# ===== DEPS STAGE (with build tools) =====
FROM manifests AS deps

ARG PACKAGE_MANAGER=bun
ARG PNPM_VERSION=9.15.0

COPY packages/shared/ ./packages/shared/

# `--linker hoisted` / `node-linker=hoisted` : un `node_modules` à plat à la
# racine, la forme que les étapes suivantes et l'image finale lisent.
RUN if [ "$PACKAGE_MANAGER" = "bun" ]; then \
      echo "=== Installing deps with bun (frozen lockfile) ===" && \
      bun install --frozen-lockfile --filter @meeshy/gateway --linker hoisted; \
    else \
      echo "=== Installing deps with pnpm (frozen lockfile) ===" && \
      corepack enable pnpm && \
      corepack prepare pnpm@${PNPM_VERSION} --activate && \
      pnpm install --frozen-lockfile --filter '@meeshy/gateway...' --config.node-linker=hoisted && \
      pnpm store prune; \
    fi

# ===== BUILDER STAGE =====
FROM deps AS builder

ARG PACKAGE_MANAGER=bun

WORKDIR /app

# Build shared package
RUN echo "=== Building shared package ===" && \
    cd packages/shared && \
    if [ "$PACKAGE_MANAGER" = "bun" ]; then \
      bun run tsc --project tsconfig.json; \
    else \
      pnpm exec tsc --project tsconfig.json; \
    fi

# Copy gateway source code
COPY services/gateway/src/ ./services/gateway/src/
COPY services/gateway/tsconfig.json ./services/gateway/
COPY services/gateway/docker-entrypoint.sh ./services/gateway/

WORKDIR /app/services/gateway

# Build gateway
RUN echo "=== Generating Prisma client ===" && \
    npx prisma generate --generator client --schema=../../packages/shared/prisma/schema.prisma && \
    echo "=== Building TypeScript ===" && \
    if [ "$PACKAGE_MANAGER" = "bun" ]; then \
      bun run tsc; \
    else \
      pnpm exec tsc; \
    fi && \
    echo "=== Copying Prisma client to dist ===" && \
    mkdir -p dist/packages/shared/prisma && \
    cp -ar ../../packages/shared/prisma/client dist/packages/shared/prisma/ && \
    cp ../../packages/shared/prisma/schema.prisma dist/packages/shared/prisma/ && \
    echo "=== Build completed ==="

# ===== PROD-DEPS STAGE (production dependencies only) =====
FROM manifests AS prod-deps

ARG PACKAGE_MANAGER=bun
ARG PNPM_VERSION=9.15.0

# L'image finale ne prend que le `node_modules` de la RACINE : une dépendance
# que l'installation aurait nichée sous `services/gateway/node_modules` (deux
# versions incompatibles d'un même paquet) y manquerait, et une dépendance de
# shared nichée sous `packages/shared/node_modules` arriverait par la copie du
# builder, donc depuis l'installation de DÉVELOPPEMENT. La construction
# échoue plutôt que de livrer une image à qui il manque un module.
RUN if [ "$PACKAGE_MANAGER" = "bun" ]; then \
      echo "=== Installing production deps with bun (frozen lockfile) ===" && \
      bun install --frozen-lockfile --production --filter @meeshy/gateway --linker hoisted; \
    else \
      echo "=== Installing production deps with pnpm (frozen lockfile) ===" && \
      corepack enable pnpm && \
      corepack prepare pnpm@${PNPM_VERSION} --activate && \
      pnpm install --frozen-lockfile --prod --filter '@meeshy/gateway...' --config.node-linker=hoisted && \
      pnpm store prune; \
    fi && \
    for nested in services/gateway/node_modules packages/shared/node_modules; do \
      if [ -n "$(ls -A "$nested" 2>/dev/null | grep -v '^\.bin$')" ]; then \
        echo "$nested n'est pas vide : l'image finale prendrait ce module d'ailleurs que l'installation de production" && \
        ls -A "$nested" && exit 1; \
      fi; \
    done

# ===== RUNNER STAGE (minimal runtime - NO build tools) =====
# Using Debian-slim instead of Alpine for glibc compatibility with @signalapp/libsignal-client
FROM node:22-slim AS runner

ARG FASTIFY_PORT=3000
ARG FASTIFY_HOST=0.0.0.0
ARG LOG_LEVEL=info

# VCS_REF / BUILD_DATE sont RE-DÉCLARÉS ici : un ARG n'est visible que dans le
# stage qui le déclare, et ceux du stage `base` (l.24) ne franchissent pas ce
# `FROM`. Sans cette redéclaration, les ENV ci-dessous seraient vides et
# `/health` annoncerait un commit `null` sur toutes les images.
ARG VCS_REF
ARG BUILD_DATE

# Le label OCI grave déjà la révision, mais un label n'est lisible que par
# `docker inspect` sur l'hôte. En variable d'environnement, `resolveBuildInfo`
# la remonte dans `/health` et `/info` : identifier le code en production
# devient un `curl`, plus une corrélation entre l'uptime du container et
# l'horodatage des tags `sha-<short>` du registre.
ENV NODE_ENV=production \
    FASTIFY_PORT=${FASTIFY_PORT} \
    FASTIFY_HOST=${FASTIFY_HOST} \
    LOG_LEVEL=${LOG_LEVEL} \
    PORT=${FASTIFY_PORT} \
    GIT_COMMIT=${VCS_REF} \
    BUILD_DATE=${BUILD_DATE}

# Runtime dependencies only (no build tools!)
# fonts-dejavu-core : police du watermark serveur (#3600, drawtext ffmpeg +
# overlay SVG sharp) — sans elle, drawtext échoue faute de `fontfile` et sharp
# rend le texte de l'overlay avec la police de substitution de fontconfig
# (jamais celle attendue par `WATERMARK_FONT_FILE`, `services/media/mediaWatermark.ts`).
# libheif-examples : `heif-convert` (libheif + libde265), qui décode un HEIC
# d'iPhone pour le servir en JPEG (#11263, `services/attachments/heif-conversion.ts`)
# — les binaires de sharp ne portent aucun décodeur HEVC. Sans lui, un HEIC est
# refusé à l'envoi (415), jamais servi tel quel. Il vient des BACKPORTS (#13412) :
# la libheif 1.15 de bookworm refuse les photos d'iPhone récent (« Too many
# auxiliary image references » : profondeur, carte de gain, mattes), la 1.19 les
# décode. Depuis la 1.17, le décodeur HEVC est un greffon à part
# (`libheif-plugin-libde265`) : sans lui, aucun HEIC ne se décode.
# libjpeg-turbo-progs : `jpegtran`, la rotation JPEG SANS PERTE d'une photo
# orientée (#11841, `services/attachments/metadata-strip/jpegtran.ts`) — sans
# lui, la photo est réencodée une fois, droite et sans GPS quand même.
# libavif-bin : `avifenc`, qui écrit la variante AVIF HDR (10 bits, BT.2100 PQ)
# d'une photo à carte de gain (#12290, `services/attachments/hdr-avif.ts`) —
# sharp n'écrit pas l'étiquette CICP. Sans lui, une photo HDR n'a aucun AVIF.
# fonts-noto-color-emoji : l'émoji de la pastille d'humeur de l'image d'aperçu
# d'un contenu (#22628, `services/linkUnfurl/ogImage/compose.ts`) — Pango ne voit
# que les polices de fontconfig ; sans elle, l'humeur serait un carré vide.
RUN . /etc/os-release \
    && echo "deb http://deb.debian.org/debian ${VERSION_CODENAME}-backports main" > /etc/apt/sources.list.d/backports.list \
    && apt-get update && apt-get install -y --no-install-recommends \
    tini \
    curl \
    ffmpeg \
    fonts-dejavu-core \
    fonts-noto-color-emoji \
    libjpeg-turbo-progs \
    libavif-bin \
    && apt-get install -y --no-install-recommends -t "${VERSION_CODENAME}-backports" \
    libheif-examples \
    libheif-plugin-libde265 \
    && heif-convert --list-decoders | grep -q libde265 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1001 nodejs \
    && useradd -u 1001 -g nodejs -m gateway \
    && mkdir -p /app/logs /app/uploads \
    && chown -R gateway:nodejs /app

WORKDIR /app

# Le magasin adressé par contenu des packs officiels (#10157, L5) — servi par
# `GET /api/v1/pack-assets/:file` depuis `/app/assets/packs`. Couche DÉDIÉE et
# PRÉCOCE : ces fichiers changent rarement, leur couche se réutilise d'une
# construction à l'autre. Les fichiers des jeux d'essai d'EXEMPLE y sont aussi :
# aucun registre lu ne les nomme, donc aucun n'est servi (#26352).
COPY --chown=gateway:nodejs services/gateway/assets/ ./assets/

# Copy production node_modules from prod-deps
COPY --from=prod-deps --chown=gateway:nodejs /app/node_modules ./node_modules

# Copy built artifacts from builder
COPY --from=builder --chown=gateway:nodejs /app/services/gateway/dist ./dist
COPY --from=builder --chown=gateway:nodejs /app/packages/shared ./packages/shared

# Fix @meeshy/shared symlink: Docker COPY resolves symlinks to copies,
# so we need to recreate the symlink to point to the built packages/shared
# which contains the generated Prisma client
RUN rm -rf node_modules/@meeshy/shared node_modules/@meeshy/gateway && \
    ln -s ../../packages/shared node_modules/@meeshy/shared

# Copy entrypoint and set permissions
COPY --from=builder --chown=gateway:nodejs /app/services/gateway/docker-entrypoint.sh ./
RUN chmod +x /app/docker-entrypoint.sh || true

# Copy package.json for runtime metadata
COPY --chown=gateway:nodejs services/gateway/package.json ./

# Témoin des migrations embarquées (#10865) : les migrations nommées
# (`dist/src/migrations/named/`, pilote `mongodb` en dépendance de production)
# et les scripts mongosh (`packages/shared/prisma/migrations/*.mongodb.js`)
# doivent être exécutables DEPUIS cette image. La construction échoue si l'un
# manque — le 2026-10-16, il avait fallu les porter à la main en mongosh.
# Mode d'emploi : `node dist/src/migrations/named/cli.js list`.
RUN node dist/src/migrations/named/cli.js verify-image

# Témoin de la mesure de l'immortalisation (#10176) : la requête d'administration
# en lecture seule se lance DEPUIS cette image (`dist/`, dépendances de
# production). La construction échoue si son point d'entrée, la loi partagée de
# la clé ou le client Prisma manquent.
# Mode d'emploi : `node dist/src/services/game/photoMomentsMeasureCli.js --week AAAA-Www`.
RUN node dist/src/services/game/photoMomentsMeasureCli.js verify-image

USER gateway

EXPOSE ${FASTIFY_PORT}

ENTRYPOINT ["/usr/bin/tini", "--"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -f http://localhost:${FASTIFY_PORT}/health || exit 1

CMD ["/app/docker-entrypoint.sh"]
