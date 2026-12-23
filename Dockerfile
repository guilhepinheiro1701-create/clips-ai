# ClipForge
#
# Bundles ffmpeg with the app, which is the point: ffmpeg (with libx264, aac
# and libass) is the prerequisite people most often lack or get wrong, and a
# build without libass silently produces clips with no captions.
#
# Two images come out of this file: the default one (`docker compose up`), and
# `--target umbrel`, which adds local transcription and yt-dlp.

# --- Dependencies ----------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app

# Prisma picks its engine by the OpenSSL it finds. Without one here it has to
# guess, and the runtime image has OpenSSL 3.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
# The Prisma CLI's own install hook looks for a schema and generates the client
# when it finds one, so this stage produces a node_modules that already works.
COPY prisma ./prisma
# extra_ca is optional: the root certificate of something on the build
# machine that inspects HTTPS (an antivirus), passed with
#   --secret id=extra_ca,src=<file.pem>
# It is trusted only while downloading and never ends up in the image.
RUN --mount=type=secret,id=extra_ca,required=false \
    NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca npm ci --no-audit --no-fund

# --- Build -----------------------------------------------------------------
# On top of deps, so Prisma sees the same OpenSSL here as it did there.
FROM deps AS builder

COPY . .

# The build only reads these to satisfy the env schema; the real values are
# injected at runtime.
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"
ENV AUTH_SECRET="build-time-placeholder-secret-not-used-at-runtime"

RUN npx prisma generate && npm run build

# --- Runtime ---------------------------------------------------------------
FROM node:22-bookworm-slim AS app
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg \
      openssl \
      ca-certificates \
      fonts-dejavu-core fonts-noto-color-emoji \
      fontconfig \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The Prisma CLI and npm run on every start and otherwise look online for
# newer versions of themselves.
ENV CHECKPOINT_DISABLE=1
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
ENV PORT=3000
ENV STORAGE_LOCAL_DIR=/data/storage

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
# The phone app CI builds beside the image (apk/README.md); only the README locally.
COPY apk/ ./apk/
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

# --- whisper.cpp (Umbrel image only) ---------------------------------------
# Built from a pinned commit (v1.9.6) with the CPU and NVIDIA (CUDA) backends.
# ggml is linked in; the three CUDA libraries it needs are copied next to it
# below, and the driver comes from the host through the NVIDIA runtime.
# Without a usable card (none, or CUDA failing after a suspend) whisper runs on
# the CPU. GGML_NATIVE is off because the machine that builds is not the one
# that runs it; the CPU flags need AVX2. CUDA code is built for compute 8.6
# (RTX 30), which also runs on later cards (RTX 40); CUDA 12.4 works with the
# 550 driver the Umbrel has. NO_VMM keeps the binary from linking the driver
# itself (libcuda), which exists only where a card is passed in; the CUDA
# runtime then looks for it at start and whisper stays on the CPU without it.
# NCCL (for several cards) is off: the build image has it, the runtime has not.
FROM nvidia/cuda:12.4.1-devel-ubuntu22.04@sha256:da6791294b0b04d7e65d87b7451d6f2390b4d36225ab0701ee7dfec5769829f5 AS whisper
RUN apt-get update \
 && apt-get install -y --no-install-recommends cmake \
 && rm -rf /var/lib/apt/lists/*
ADD https://github.com/ggml-org/whisper.cpp.git#96ec4d9823e9d0211944172da35f9f29134af990 /src
RUN cmake -S /src -B /build \
      -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
      -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON \
      -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=86 -DGGML_CUDA_NO_VMM=ON -DGGML_CUDA_NCCL=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /build --target whisper-cli -j "$(nproc)" \
 && mkdir /cuda-libs \
 && cp -L /usr/local/cuda/lib64/libcudart.so.12 /usr/local/cuda/lib64/libcublas.so.12 \
          /usr/local/cuda/lib64/libcublasLt.so.12 /cuda-libs/

# The speech models `npm run setup:ai` downloads, pinned by checksum. To reuse
# the copies it already put on this machine instead of downloading them again:
#   docker build --target umbrel --build-context models=.local-ai/models .
FROM scratch AS models
ADD --checksum=sha256:394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2 \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin /
ADD --checksum=sha256:29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf \
    https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin /

# --- Umbrel ----------------------------------------------------------------
# The app plus what it needs to run with no cloud service. The language model
# is not in here: it is Umbrel's own Ollama app. See umbrel/README.md.
FROM app AS umbrel
USER root

# yt-dlp is the one part that uses the internet, and only for a link the user
# pastes. Deno runs YouTube's player code; curl-cffi is what Kick needs.
# extra_ca: see the deps stage.
RUN --mount=type=secret,id=extra_ca,required=false \
    apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv libgomp1 \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/yt-dlp \
 && { cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/ca.pem 2>/dev/null || true; } \
 && PIP_CERT=/tmp/ca.pem /opt/yt-dlp/bin/pip install --no-cache-dir "yt-dlp[default,curl-cffi,deno]==2026.11.23" \
 && rm -f /tmp/ca.pem \
 && mkdir /models
ENV PATH="/opt/yt-dlp/bin:${PATH}"

COPY vendor ./vendor
# Run as its own service on the host's network (umbrel/juntos-clips).
COPY scripts/youtube-ipv6-proxy.mjs ./scripts/youtube-ipv6-proxy.mjs
COPY --from=whisper /build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=whisper /cuda-libs/ /usr/local/lib/whisper-cuda/
RUN echo /usr/local/lib/whisper-cuda > /etc/ld.so.conf.d/whisper-cuda.conf && ldconfig \
 && ! ldd /usr/local/bin/whisper-cli | grep "not found"
# /models has to exist already (above): --chmod=644 also applies to a
# directory COPY creates, and then nobody can open the files in it.
COPY --from=models --chmod=644 /ggml-large-v3-turbo-q5_0.bin /ggml-silero-v5.1.2.bin /models/

# Named outright, never "auto": a stray API key cannot move the work to a cloud
# provider. If Ollama is down, analysis falls back to the built-in engine.
ENV AI_PROVIDER=ollama
ENV TRANSCRIPTION_PROVIDER=local
ENV LOCAL_WHISPER_PATH=/usr/local/bin/whisper-cli
ENV LOCAL_WHISPER_MODEL=/models/ggml-large-v3-turbo-q5_0.bin
ENV LOCAL_WHISPER_VAD_MODEL=/models/ggml-silero-v5.1.2.bin

USER node
# Fail the build, not the first video, if this user cannot read the models.
RUN head -c 4 "$LOCAL_WHISPER_MODEL" > /dev/null && head -c 4 "$LOCAL_WHISPER_VAD_MODEL" > /dev/null

# --- Default image ---------------------------------------------------------
# Last on purpose: `docker compose up` and a plain `docker build` use this one.
FROM app AS runner
