# ClipForge
#
# Bundles ffmpeg with the app, which is the point: ffmpeg (with libx264, aac
# and libass) is the prerequisite people most often lack or get wrong, and a
# build without libass silently produces clips with no captions.

# --- Dependencies ----------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app

COPY package.json package-lock.json* ./
# The Prisma CLI's own install hook looks for a schema and generates the client
# when it finds one, so this stage produces a node_modules that already works.
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund

# --- Build -----------------------------------------------------------------
FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# The build only reads these to satisfy the env schema; the real values are
# injected at runtime.
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"
ENV AUTH_SECRET="build-time-placeholder-secret-not-used-at-runtime"

RUN npx prisma generate && npm run build

# --- Runtime ---------------------------------------------------------------
FROM node:22-bookworm-slim AS runner
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg \
      ca-certificates \
      fonts-dejavu-core \
      fontconfig \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV STORAGE_LOCAL_DIR=/data/storage

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# /data/storage holds uploads and renders and is mounted as a volume, so they
# survive a rebuild. .next needs chowning too: everything above was copied as
# root, and `next start` runs as `node` and writes its cache under it.
RUN mkdir -p /data/storage \
 && chown -R node:node /data /app/.next \
 && chmod +x /usr/local/bin/entrypoint.sh

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["npm", "run", "start"]
