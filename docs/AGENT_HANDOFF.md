# ClipForge: handoff for the next agent

This file is for any agent (or person) who picks up ClipForge without the
conversation it was built in. It holds what the code cannot tell you: the
owner's constraints, the decisions behind the design, the rules that keep
things working, and what is still open. Read it once before changing
anything, then read `README.md` for the user-facing detail.

## The project and its owner

ClipForge is a **personal** OpusClip alternative. It turns long videos and
Twitch or Kick VODs into vertical clips, with captions, reframing, zoom,
music, montages and an editor. Nothing is sold, and plans and plan limits
were removed on purpose.

**The owner**
- Writes in Portuguese (Brazil).
- Runs everything locally: Windows PC with an RTX 4060 (8 GB VRAM), Ollama
  and whisper.cpp.
- Has now also ported the app to an **UmbrelOS** home server (Docker).

**Chat replies use caveman style** (see `CLAUDE.md` and
`.claude/skills/caveman`):
- Portuguese, answer first, no ceremony, every technical fact kept.
- Code, comments, commits and docs stay in normal, complete English.

**Standing rules from the owner (non-negotiable)**
- Secrets live only on the backend. Never put an API key in client code;
  `src/lib/env.ts` is `server-only`.
- No plans, quotas or upsells. Limits exist only as host safety valves
  (`UPLOAD_LIMIT_BYTES`, `SOURCE_LIMIT_SEC`; 0 = no limit).
- Competitor research uses public pages only.
  - No login, and no bypassing of bot protection (Turnstile, CAPTCHAs), DRM
    or auth.
  - No copying code or assets.
  - No spoofing certificates or editing hosts files.
  - Method: `.claude/skills/competitor-research`. Findings:
    `docs/competitor-research.md`.

**What the owner keeps asking for**
- Better clip choice: fewer missed good moments, fewer bad clips.
- Less waiting.
- The editor preview identical to the exported file.
- A UI that never hangs or breaks.

## Stack

- Next.js 15 (App Router), React 19, TypeScript, Tailwind + shadcn/ui
  (dark glass over one coloured light; history item 30).
- Prisma 6 + PostgreSQL. The schema is applied with `prisma db push`, and
  there are no migration files. `update.bat`/`update.sh` push the schema
  when `prisma/` changes, never with `--accept-data-loss`.
- ffmpeg + ffprobe (libass for captions, drawtext with the bundled Inter for
  overlays), yt-dlp for VODs and URLs.
- AI providers sit behind one interface (`src/ai/providers/`):
  - Anthropic (official SDK, structured outputs).
  - OpenAI.
  - Ollama (local; streamed, with a stall timeout and sticky `num_ctx`).
  - A heuristic fallback.
- Transcription: local whisper.cpp (VAD, flash attention, `--prompt` for
  vocabulary), OpenAI, Deepgram, or demo.
- Worker: in-process (`WORKER_MODE=inline`, started from
  `src/instrumentation.ts`) or standalone (`npm run worker`). Jobs are
  claimed with `FOR UPDATE SKIP LOCKED` and kept alive by a heartbeat.
- Tests: Vitest. Real ffmpeg is used where it matters. The database
  integration tests run only when Postgres is up.

## Map of the code

| Area | Where |
|---|---|
| Upload/URL pipeline (validate → audio → transcribe ∥ preview ∥ scenes → analyze → clips → reframe → captions → thumbnails) | `src/workers/pipeline.ts`, `src/workers/clip-finish.ts` |
| VOD steps (chat ∥ scan → moments → download sections, transcribing each as it lands) | `src/workers/vod.ts`, `src/vod/*` |
| Stream algorithm: thermometers → hype curve → moments, judged and scored | `src/vod/timeline.ts`, `src/vod/moments.ts`, `src/vod/periods.ts`, `src/vod/analyze.ts`, `src/ai/stream-judge.ts` |
| Video analysis (candidates, discovery, judge, listwise ranking, taste, selection, titles) | `src/services/highlight.ts`, `src/ai/*` |
| Prompts, schemas | `src/ai/providers/prompts.ts`, `src/ai/providers/schema.ts` |
| User request, vocabulary, timeframe | `src/ai/instructions.ts` |
| Learning from the user (kept, deleted, trimmed; per family and per channel) | `src/services/feedback.ts`, `src/ai/taste.ts`, `src/ai/scoreboard.ts` |
| Render (crop/reframe, zoom, layout, captions, overlays, audio chain, music and hand-placed sounds) | `src/video/render.ts`, `src/video/audio-chain.ts` |
| Shared preview/export rules (client-safe) | `src/lib/captions/*`, `src/lib/overlay-text.ts`, `src/lib/music.ts`, `src/lib/zoom-curve.ts`, `src/lib/pauses.ts`, `src/lib/layout.ts` |
| Editor | `src/features/editor/*` |
| Design engine: title, layers, b-roll, looks, effects, sounds, speed | `src/lib/design/*` (shared), `src/video/compose.ts` + `layer-art.ts` (export), `src/features/editor/design-stage.tsx` (preview), `design-panel.tsx` |
| Media library, editor over MCP | `src/services/media.ts`, `clip-edit.ts`, `frames.ts`, `mcp-editor.ts`; `src/app/api/media/*`, `/api/clips/[id]/edit`, `/api/clips/[id]/frames` |
| Project page (clip grid, sort/filter, montages) | `src/features/projects/*` |
| Montage, timeline XML | `src/video/montage.ts`, `src/services/montage.ts`, `src/lib/xmeml.ts` |
| Setup and update scripts (Windows `.bat` + `.mjs`) | `scripts/`, `setup*.bat`, `update.*` |
| Social posting (YouTube, TikTok, Instagram; Postar page, Settings card, MCP tools) | `src/social/*`, `src/app/api/social/*`, `src/features/post/*`, `src/features/settings/social.tsx`, `docs/SOCIAL_POSTING.md` |
| Viewx championships scraper (account, leaderboards, forecasts; Ranking tab, MCP `viewx_*`) | `src/viewx/*`, `src/lib/viewx/*`, `src/app/api/viewx/*`, `src/app/api/settings/viewx`, `android/.../ui/Ranking.kt` |
| Lumi, the assistant (local model, study, tools, cards, requests to Claude) | `src/agent/*`, `src/lib/agent/cards.ts`, `src/app/api/agent/*`, `src/services/mcp-requests.ts`, `src/components/lumi/*`, `android/.../ui/Lumi*.kt` |
| Android app (Kotlin, Compose) | `android/` (its own README) |

## Rules that keep it working

1. **The preview equals the export.** Every visual or audible effect has one
   rule in a client-safe module, used by both the editor and the render.
   Never re-implement one side.
   - **Caption size:** `fontSize / emRatio` per bundled font, because libass
     sizes differently from the browser.
   - **Karaoke:** `activeWord` and `cueWords`; ASS `\k` uses the gaps between
     words.
   - **Overlays:** Inter at the overlay's weight, (x, y) is the centre, one
     drawtext per line. Uses `y_align=font` on ffmpeg ≥ 6.1, with a fallback.
   - **Zoom:** `zoom-curve.ts`.
   - **Design:** `buildScene` + `poseAt` say what is where at output time;
     text and shapes are SVG (`layerArt`), drawn by the browser and by sharp.
     Text is measured with `font-metrics.json`: after adding a font to
     `public/fonts/captions`, run `scripts/make-font-metrics.mjs`.
   - **Pauses:** removed ranges in source seconds.
   - **Music:** ducking from the word timings. The same curve is played by
     an `<audio>` in the editor and compiled to an ffmpeg `volume`
     expression in the render; a test compares them.
   - If you change one side, change the shared module and keep the parity
     tests green.
2. **No server code in client components.** Anything that imports `env`,
   `prisma` or `child_process` must not reach a `'use client'` file. Put
   the pure maths in `src/lib/*`.
3. **`editorState` is a JSON column with several writers:**
   - the editor (zoom, overlays, audio, layout, pauses, captions off, auto
     zoom off);
   - the pipeline (the auto-zoom plan, the headline overlay).
   Always merge into it (`mergeEditorState`, spread the existing value);
   never replace it.
4. **Keep the event loop free.**
   - Face detection is time-sliced (`detectFacesAsync`).
   - Child processes run at lower priority.
   - File streaming uses `webStreamFrom`.
   - A request that blocks for seconds makes the whole UI feel broken,
     which the owner reported before.
5. **Selection quality guards.**
   - Never pad the clip count with moments the AI rejected.
   - Keep `MIN_JUDGE_SCORE` and `RELATIVE_FLOOR`, and always keep at least
     one clip.
   - Channel champions let each thermometer nominate moments.
6. **The AI is cheap where it can be.**
   - The judge returns scores only; titles are written once, for the picks.
   - A brief (one read of the whole video) travels as shared context.
   - Optional two-level judge: `OLLAMA_FINAL_MODEL` ranks the finalists
     and writes their titles, and falls back to `OLLAMA_MODEL` if it fails.
   - The AI meter records calls, tokens and time per job.
7. **Local GPU (8 GB).**
   - Unload the Ollama model before whisper runs.
   - `OLLAMA_MAX_CTX` defaults to 16k, because 32k spills a 7B model onto
     the CPU.
   - `setup-ai.bat --auto` picks `qwen2.5vl:3b`, plus `qwen2.5:7b` for the
     finals.
8. **Schema changes stay nullable or additive**, so `db push` on the
   owner's machine never needs data loss. After `prisma generate`, a
   running dev server keeps the old client: restart it.

## How the stream algorithm thinks (short)

**Per-second thermometers, each a robust z-score against the stream's own
recent normal:**
- **Chat:** volume, unique chatters, reaction kinds (laugh, hype, shock,
  fail, clip requests…), consensus, shouting. Alerts, bits and raids are
  counted apart as noise.
- **Voice:** loudness, onsets, brightness for screams, bursts for laughter.
- **Picture:** keyframe change.
- **Facecam movement.**
- **The AI watching contact sheets.**
- **Viewer clips.**

**From thermometers to moments**
1. Chat is shifted back by the measured chat lag.
2. The channels are fused, with a bonus when several agree. That gives the
   hype curve.
3. Peaks become moments.
4. Only the moments' sections are downloaded at full quality.

**From moments to clips**
- Each moment is placed on speech and judged by the AI, with frames when
  the model has vision.
- It is scored by `streamScore` (the audience leads), then ranked
  listwise.
- Edges are settled on breaths: `src/ai/edges.ts` (`settleEdges`,
  `skipLeadIn`).

**Long mode: the map of the live** (`src/vod/activities.ts`)
- Edges: Twitch chapters, lasting changes of look or loudness
  (`activityCuts`, at least `minActivityMin`), and dead air of 2 min or
  more (a break). The first stretch, if it ends within 15 min, is the
  opening; the last, the closing.
- Names: chapter title, else the AI's watch tags, else one contact sheet
  per stretch shown to a vision model (`nameActivities`, kept scan copy).
- Periods are cut at activity edges, skip opening/closing/breaks by
  default, and each activity gets its best period before any gets a
  second (`perActivity` caps it).

## Running and testing

```bash
npm install
service postgresql start           # in a cloud sandbox; locally use your Postgres or docker compose
npx prisma db push
npm run dev                        # http://localhost:3000 (worker runs inline)
npm test                           # ~650 tests; real-ffmpeg and DB tests skip when the tool is missing
npx tsc --noEmit -p . && npx next lint && npx next build
```

**QA tips that saved time**
- **Ollama without a GPU:** use a tiny stub HTTP server answering
  `/api/chat` and `/api/tags`, with `OLLAMA_MODEL=stub-model`.
- **Headless Chromium has no H.264:** set `PREVIEW_CODEC=vp9` for UI checks.
- **Clip list API:** `/api/clips?projectId=…` returns `{ items, pagination }`.
- **Verify behaviour end to end:**
  - Check the job log lines (`jobLog`) for what actually ran.
  - Compare an export frame with an editor screenshot.
  - Measure audio with `astats`.
- **Assert the code path ran, not only the outcome:** a passing outcome
  once hid that the pipelined transcription never ran.

## Deploying (Docker, UmbrelOS)

**What `docker-compose.yml` brings up**
- Postgres 16 plus the app image, with ffmpeg included.
- Uploads and renders persist on the `storage-data` volume.
- The worker runs inline.

**What to set**
- **`AUTH_SECRET`:** set a real value; the fallback is only for local use.
- **Local AI from inside the container:** point `OLLAMA_BASE_URL` at
  wherever Ollama runs, such as the host or another Umbrel app, not
  `127.0.0.1`. Do the same for a mounted whisper.cpp with
  `LOCAL_WHISPER_PATH` and `LOCAL_WHISPER_MODEL`.
- **Code updates:** rebuild the image, then run `prisma db push` (the
  entrypoint already does `db push` on start).

**The owner's Umbrel (app `juntos-clips`, package in `umbrel/`)**
Everything runs on the Umbrel: site, database, files, whisper and Ollama.
`umbrel/README.md` (Portuguese, for the owner) has the commands and the
measurements; this is what an agent needs on top of it.
- **Image:** `docker build --target umbrel` adds whisper.cpp (CUDA, compute
  8.6, `GGML_CUDA_NO_VMM` so it falls back to the CPU without a card), the
  whisper models and yt-dlp. It is pushed through an SSH tunnel to a registry
  on the Umbrel (`127.0.0.1:5000`, Portainer stack `registro`), and the
  compose file pins it by digest. The store is the separate repo
  `juntos-umbrel-store`; copy `umbrel/juntos-clips` there to publish.
- **Image from GHCR (since 1.12.0):** `.github/workflows/umbrel-image.yml`
  builds the same `--target umbrel` image on GitHub Actions and pushes
  `ghcr.io/guilhepinheiro1701-create/clipforge:<version>`, the version read
  from `umbrel/juntos-clips/umbrel-app.yml`. It runs when that file changes
  on the branch, or by hand. The owner approved making this package public
  (anyone can pull the compiled app; it holds no keys), so the Umbrel pulls
  it with no login and no PC. Copy the digest from the run summary into
  both image lines of the compose file. The localhost:5000 registry path
  still works when the PC is home.
- **No sign-in:** `SINGLE_USER=true`. Every request is one owner
  (`owner@clipforge.local`, created on first use, no usable password) and the
  sign-out controls are hidden. Umbrel's own login is the only door; never
  turn this on for a host without one.
- **GPU:** `permissions: [GPU]` in `umbrel-app.yml` makes umbrelOS pass the
  NVIDIA card in. One RTX 3050 with 4 GB is shared by whisper, NVENC
  (`RENDER_ENCODER=auto`), Ollama, Murmur and juntosVRAM.
  `OLLAMA_UNLOAD_FOR_WHISPER` frees the card before whisper.
  `OLLAMA_NUM_GPU=99` puts the whole `qwen3.5:4b-q4_K_M` on the card: Ollama's
  own estimate leaves a third on the CPU and writes 3 times slower. A 16k
  context still fits (3.1 GB); a bigger `OLLAMA_MAX_CTX` would not.
- **When the card is full:** whisper retries with `-ng` and
  `CUDA_VISIBLE_DEVICES=""` (with `-ng` alone whisper.cpp 1.9.6 still
  registers the card and puts its KV cache there: same out-of-memory) when its
  stderr shows a GPU failure, and Ollama retries without `num_gpu` when the
  forced layers do not fit. Both were seen while juntosVRAM held the card.
- **Second AI server:** `OLLAMA_ALT_*` names another Ollama-style server
  (juntosVRAM: Qwen3-14B over the Umbrel's and the PC's cards). Settings >
  AI server switches to it; the choice is the `AppSetting` row `aiEngine`,
  read by `src/ai/engine.ts`. It ignores `num_ctx`, so prompts are sized to
  `OLLAMA_ALT_MAX_CTX`, and it takes no images.
- **YouTube bot check:** from the owner's home IP YouTube answers
  "Sign in to confirm you're not a bot" (often with HTTP 429) for public
  videos. `explain()` in `src/video/ytdlp.ts` reads only yt-dlp's ERROR lines
  and calls this `blocked`, not `private`. The fix is cookies: Settings >
  YouTube cookies saves a cookies.txt at `YTDLP_COOKIES_FILE` (mode 600,
  never sent back to the browser) and every yt-dlp run gets `--cookies`.
  The real cause on the Umbrel is IPv4: YouTube blocks the home's IPv4 but
  not its IPv6, and app containers have no IPv6. The `youtube-ipv6` service
  (`scripts/youtube-ipv6-proxy.mjs`, `network_mode: host`, bound to the
  apps' bridge 10.21.0.1) is a CONNECT-only proxy for YouTube's domains;
  `YTDLP_YOUTUBE_PROXY` makes yt-dlp use it for YouTube links only.
- **NVENC on a 4 GB card:** with Ollama's model loaded (3 GB) the NVENC
  probe failed and `pickEncoder` kept libx264 for the whole process. Renders
  now unload Ollama first (`services/rendering.ts`), probe failures are logged
  as `[encoder] ... is not usable here`, and a CPU answer or a failed encode
  is retried after 10 minutes.
- **Learning presets (Aprendizado, 1.7.0):** `LearningProfile` and
  `LearningExample` tables; `services/learning.ts` downloads a link's audio
  (first 20 min), transcribes it, has the AI rate it 0-1 on the score
  factors, and turns want/avoid ratings into per-factor multipliers
  ("neurons", 0.25-2.5, hand overrides win). `options.learningPreset` makes
  the pipeline apply them and show the examples and summary to the judge.
  It is a linear model drawn as a network (`features/learning/network-view`,
  a canvas with its own projection, no 3D library). Examples are analysed in
  an in-process queue; `resumeLearning()` at start picks up leftovers.
- **Hosted AI by key (1.9.0):** Settings > AI server stores Claude / ChatGPT
  keys sealed with AES-256-GCM (key from AUTH_SECRET) in `AppSetting`
  (`apiKey:anthropic`, `apiModel:anthropic`, ...); `ai/keys.ts` caches them
  and the providers read `apiKey()` / `apiModel()`, falling back to the env.
  Engine `anthropic` / `openai` only takes over while a key exists.
- **Learning uploads (1.9.0):** `examples/file` streams the request body to
  storage (`users/<id>/learning/<preset>/<example>.<ext>`); deleting the
  example or preset removes it. Analysis waits for running jobs and renders
  (`waitForIdleWorker`, up to 6 h).
- **MCP (1.7.0):** `/api/mcp`, stateless Streamable HTTP with JSON answers,
  bearer token from Settings (sha256 in `AppSetting` `mcpTokenHash`). Tools
  call the app's own API on 127.0.0.1, so it needs SINGLE_USER. Umbrel's
  app_proxy lets `/api/mcp` past its login (`PROXY_AUTH_WHITELIST`).
  `create_clip` makes a clean clip (`src/services/new-clip.ts`) since 1.14.
- **Editor package:** `timeline?format=package` (services/editor-package.ts)
  is a ZIP with the XML, SRT, the clip's stretch of source re-encoded with
  2 s handles (a stream copy would start on a keyframe and shift every time)
  and the latest render. The XML's pathurl is relative (`media/...`);
  absolute paths still become file URLs. `lib/zip.ts` stores without
  compression and refuses packages over 4 GB.
- **whisper language:** whisper.cpp defaults to English, not detection;
  "auto" must be passed as `-l auto` (fixed in 1.5.0; before, Portuguese
  came out as an English transcript).
- **CUDA after suspend (host fix, 03/12):** Energia suspends with rtcwake,
  bypassing systemd, so NVIDIA's suspend services never ran.
  `/etc/modprobe.d/nvidia-suspend.conf` sets
  `NVreg_PreserveVideoMemoryAllocations=1 NVreg_TemporaryFilePath=/var/tmp`
  and Energia 1.0.3 writes suspend/resume to `/proc/driver/nvidia/suspend`.
  Old symptom and manual fix, kept for reference:
- **CUDA after suspend:** after the Umbrel sleeps, CUDA fails until
  `nvidia_uvm` is reloaded (stop the GPU apps,
  `sudo rmmod nvidia_uvm && sudo modprobe nvidia_uvm`). Ollama then logs
  "GPU discovery watchdog timed out" and runs on the CPU, quietly.
- **Big lives:** one job at a time (`WORKER_EXCLUSIVE`), 6 CPU threads at a
  low share and 6 GB of memory, so juntos on the same box stays responsive.
- **Umbrel gotchas:** a volume mounted as `data/storage` is rewritten by
  umbrelOS to a root-owned folder, so the app mounts all of `data/`.
  `COPY --chmod=644` into a folder that COPY creates makes the folder
  unreadable; create it first. The `umbrel` SSH user has no Docker and sudo
  needs the owner's password.

## History (what each round added)

1. VOD foundation (URL, metadata, chat, scan) and the stream algorithm for
   Shorts and long videos, with its UI.
2. More signals; clips beyond the downloaded sections; a clip from any
   point of the stream.
3. Provider fixes, vision in the stream judge, listwise ranking, learning
   from feedback, scoring features, a shadcn redesign.
4. Plans removed; speed (chat ∥ scan, GPU encoder, watch budget); source
   and render quality.
5. Measurement: time breakdown per job, quality scoreboard, whisper VAD,
   judge-only scoring, titles for the picks.
6. Personal judge (few-shot kept/deleted examples), rubric anchors, hook
   score, lead-in trim.
7. Karaoke fix, captions identical on export, a UI that stays responsive,
   per-clip captions/auto-zoom switches, selection floors, channel
   champions.
8. From the competitor research:
   - "What to look for" request and vocabulary.
   - Timeframe.
   - Speech cleanup (hesitations, stutters).
   - Headline overlay.
   - Sort and filter.
   - Two-level judge.
   - Taste per streamer.
   - REA skill vendored.
9. Music with ducking, montages, timeline XML + SRT for Premiere/Resolve,
   facecam reaction signal, VOD sections transcribed while downloading.
10. UmbrelOS package with everything local (whisper.cpp, Ollama), single
    user behind Umbrel's login, and the GPU for whisper, NVENC and Ollama.
11. 1.10: Favourites page (Clip.favoritedAt, star on each card, MCP
    favorite_clip / list_favorites). Layered editor package: V1 source, V2
    framed video with the auto-zoom as Scale keyframes, V3 captions as a
    QuickTime Animation layer with alpha (renderCaptionLayer), plus the SRT.
    Reframing now works per shot (scene cuts) on person tracks: at a wide
    table it holds the most prominent person instead of drifting onto the
    empty table, and it snaps at cuts. Auto-zoom needs 0.5 s of sustained
    loudness and closes in on the face line (ZOOM_ANCHOR_Y = 0.4), and
    UserSettings.autoZoom switches it off for every clip. Speed: an H.264/AAC
    MP4 source (YouTube, yt-dlp now prefers avc1) is its own preview, scene
    detection runs on 320 px frames at 5 fps, ffmpeg decodes with -hwaccel
    auto, and a stalled ffmpeg (no progress for 3 min) is stopped and retried
    on libx264. MCP get_project / get_transcript paging fixed.
12. 1.11: "Edit in Premiere Pro" button (Pr mark) on every clip card and in
    the editor, with an import button beside it: the sequence exported from
    Premiere as Final Cut Pro XML (POST /api/clips/:id/timeline) updates the
    clip's edges, its cuts (as pauses) and its zoom (Scale keyframes on the
    framed layer become the zoom plan), and is recorded as a trim and a keep
    for learning (lib/xmeml-import.ts, services/premiere-import.ts; the
    package's source offset is kept in editorState.premiere). Learning
    presets have generation params (LearningProfile.params,
    lib/preset-params.ts: clip lengths, count, min score, zoom strength,
    intensity, captions, and for long videos minutes, per-activity cap,
    minimum activity length, skip opening/closing/breaks), and the stream
    score factors are neurons too (streamNeurons). Long mode maps the live
    into activities (vod/activities.ts): opening > react > each game >
    breaks > closing, from chapters, activity edges, dead air and what the
    AI saw, with a vision model naming unnamed stretches from a contact
    sheet; periods never span two activities, are named after theirs, and
    the map is drawn above the chart.
13. Native social posting (replaces the Hermoso posting service): tables
    `SocialAccount` and `SocialPost`; connectors in `src/social/` for
    YouTube Data API v3 (resumable `videos.insert`), TikTok Content Posting
    (Direct Post, FILE_UPLOAD in chunks, `creator_info` before each post)
    and Instagram Reels (Facebook Login for Business, resumable upload to
    `rupload.facebook.com`). OAuth never needs a public URL: the redirect URI
    is a loopback address nothing answers, and the owner pastes the address
    the browser landed on (`/api/social/oauth/finish`). Client secrets, tokens
    and PKCE verifiers are sealed with `sealKey` (ai/keys.ts) in `AppSetting`
    / `SocialAccount.tokens`, never returned or logged; platform errors are
    built without the request URL (Graph API tokens ride in the query).
    A post moves scheduled > posting > processing > published | failed |
    cancelled; `startSocialTicker()` (instrumentation, every 30 s) runs due
    posts one at a time and follows processing ones; a post left `posting` by
    a restart is failed, not resent. Championship rule: a clip, or a file with
    the same sha256, gets at most one live post per platform (server-side, in
    `createPosts` and on retry). MCP: `list_social_accounts`, `post_clip`,
    `get_post_status`. Unaudited apps: YouTube uploads are locked private,
    TikTok only SELF_ONLY; Instagram dev mode is fine for the owner. Setup
    guide: `docs/SOCIAL_POSTING.md`. Not yet tried against the live APIs: no
    developer apps existed when it was built.
    Revisão (`/review`, `src/social/review.ts`, tables `ReviewItem` (one per
    clip) and `ReviewNote`): Claude submits a rendered clip with per-platform
    texts (`submit_for_review`); the owner edits the texts, adds notes (at the
    player's current time or general) and asks for a fix (status
    `fix_requested`). Claude lists them (`list_review_items`), fixes with
    `update_clip` / `reframe_clip` / `edit_clip_captions` / `render_clip`, and
    `resolve_review_notes` hands the item back (`pending`) once no note is
    open. Posting is the owner's click (per platform or "Postar em todas" =
    connected platforms without a live post), blocked while fixes are pending
    or the render is unfinished. The owner's rule: Claude never posts unless
    the owner clicks or explicitly says so in chat.

14. Viewx scraper and the phone's Ranking tab. The Android app now lives in
    `android/` (merged from the `android-backup` branch with its history),
    and the web code is the `pc-backup-viagem` state.
    - **How Viewx is read.** viewx.com.br is a SPA over its own API:
      oRPC at `https://api.viewx.com.br/rpc` (`POST /rpc/<group>/<proc>`,
      body `{"json": input}`, answer `{"json": output}`, errors
      `{"json": {code, status, message}}`), better-auth at `/api/auth`
      (cookie prefix `viral`, so `__Secure-viral.session_token`). Public
      without login: `campaigns.list` (prizes, CPM `payoutModel.cpm.payRate`,
      `activePeriod.id`), `campaigns.getBySlug`,
      `campaigns.listCompletedWithWinners` and
      `leaderboard.getPeriodRankingsOptimized {periodId, limit}`. With the
      owner's session: `users.getCurrentUser`, `payments.getMyBalance`,
      `payments.listMyEarnings`, `withdrawals.*`, `submissions.getUserViewsByDay`
      (`{date, views, posts, <platform>}`), `leaderboard.getMyPositions
      {campaignIds}`, `leaderboard.getUserRank`, `submissions.listMy`,
      `connectedAccounts.listMy` and a few extras kept raw. Procedure names
      came from the site's public JS bundle; the account answers were never
      seen live (no credentials in the sandbox), so `src/viewx/normalize.ts`
      reads them with fallbacks. When the owner first connects, check
      `ViewxSnapshot.errors` and the snapshot's `data.extra` to fix any
      field name that differs.
    - **Rules.** Only read procedures (`get*`/`list*`/`count*`); payment
      details (`users.getMyPaymentProfile`, CPF, PIX) are never read, and
      MCP `viewx_query` refuses them. Calls go one at a time, 250 ms apart.
      No bot protection was found on login; if Viewx adds one, use the
      pasted browser cookie, never bypass it.
    - **Login.** Viewx has NO passwords (`/api/auth/sign-in/email` answers
      404): its site signs in with an e-mailed one-time code (better-auth
      email-OTP). `POST /api/settings/viewx {email}` asks Viewx to send it
      (`/api/auth/email-otp/send-verification-otp`, type sign-in); `PUT
      {email, code}` signs in (`/api/auth/sign-in/email-otp`) or `PUT
      {cookie}` takes a pasted cookie. Nothing can sign in again by itself,
      so each sync first calls `/api/auth/get-session`, which renews the
      session and may set fresh cookies (merged and resealed). The session
      is sealed with `sealKey` in AppSetting `viewx:cookie`; state in
      `viewx:state`. `viewx:login` is legacy and only ever deleted.
    - **Sync.** `startViewxTicker()` (instrumentation) syncs every
      `intervalHours` (default 3, 1-24) once connected; `POST /api/viewx/sync`
      and MCP `viewx_sync` on demand. Each pass is a `ViewxSnapshot` with a
      small `point` (views per clipper per campaign) for paces; 14 days kept
      whole, then one per day.
    - **Forecast** (`src/lib/viewx/forecast.ts`, client-safe, one source for
      phone, MCP and any future web page): Holt damped trend on daily views
      with an ~80 % band; each clipper's pace from snapshot history, else
      Viewx's `viewsGained`; final position and prize per scenario; revenue
      counts a prize on the day its campaign ends, so a short window can
      show zero; profit = revenue − monthly cost × days / 30.
    - **Phone.** Tab "Ranking" (`ui/Ranking.kt`): balance, window 7-90 days,
      profit range, earnings and daily-views charts (Canvas: observed line,
      dashed forecast inside its band), a card per joined campaign
      (position, pace, projected position/prize, views needed for the next
      paid place) with its leaderboard in a sheet, open campaigns not
      joined, and a sheet to connect, set the interval and monthly costs.
      `tools/mock-server.mjs` serves a sample report.
    - No web page for Viewx yet beyond the API; the old Plano page still has
      hand-typed campaign facts (`features/plan/plan-data.ts`) that the
      snapshots could replace.

15. Editing lessons from VibeClipper (a Claude Code skill the owner shared
    because posted clips were not taking off; studied from its zip, no code
    copied). What it does that ClipForge lacked, and what was taken:
    - **A zoom beat on talk.** Talking-head profiles punched only on
      loudness, 10-15 s apart at least, so a calm 60 s podcast clip barely
      moved. `ZoomStyle.maxQuietSec` (per niche, 5.5-7 s) now fills any
      longer still stretch with a punch on a sentence end (else a comma or
      breath), nearest the middle, ≥ 3 s from other punches, never across a
      scene cut (`beatPunches` in `src/ai/zoom.ts`). `frameClip` gets the
      clip's `words`. Same keyframes, so preview = export holds.
    - **Captions:** numbers are always emphasised, and a keyword phrase
      marks each of its words (`applyKeywordEmphasis`).
    - **MCP:** `get_editing_guide` (EDITING_GUIDE in `src/services/mcp.ts`):
      stand-alone for a stranger, start ON the hook (surprising fact, bold
      claim, start of a story), end on the conclusion, 30-75 s, no ads,
      5-8 per long video, emphasis words. `create_clip`/`update_clip` take
      `emphasis_words` (stored as the clip's keywords; update rebuilds the
      captions).
    - **Built-in judge prompt:** the three hook types as the 0.8+ anchor;
      ads/sponsor/intro score ≤ 0.2; talk that points at the screen is not
      selfContained.
    - **Sound effects:** the automatic whoosh and pop of this release are gone
      since 1.26.0 (the owner disliked them, entry 42). Do not add automatic
      sounds back. Sounds the owner or an AI places by hand (`add_sound`)
      still work.

16. Phone player (APK 1.2.2, `android/.../ui/Player.kt`). The owner reported
    Revisão videos spinning forever on Android over Tailscale. Not reproduced
    here: the server (1.12.3, production build) answers `/api/files` with
    Range/206, and the review page plays in an emulated Android Chrome; the
    review items on the real server all have a COMPLETED render. The app now
    streams through the same OkHttp client as the API (`OkHttpDataSource` over
    `http`: the web view's live cookies, no redirects followed) instead of
    `DefaultHttpDataSource` with a cookie copied once, and a load that brings
    no new byte for 20 s turns into a message with a retry. Errors name the
    cause (HTTP code, sign-in redirect, missing file, timeout). If it still
    spins or shows a message, that message is the next clue.

17. Review on the phone, fast (server 1.12.4, APK 1.3.0). After 1.2.2 the
    video loaded but stalled halfway: a full render (1080×1920, often
    6–10 Mbit/s) is more than Tailscale on mobile data carries.
    - **Light copies** (`src/services/review-copy.ts`): `clip-9x16.mp4` →
      `clip-9x16.light.mp4` next to it (720 px short side, x264 veryfast
      crf 27, maxrate 1200k, AAC 96k, faststart). `listReview` asks for every
      open item's copy (pending first) and returns it as `render.lightKey`
      once made; copies are made one at a time in the background, a failure
      waits 10 min before another try. Deleting the render folder deletes it.
      The web review still plays the full render.
    - **Phone player** (`ui/Media.kt`, `ui/Player.kt`): reads go through an
      800 MB on-disk cache (SimpleCache, LRU) over the API's OkHttp client;
      the load control fetches the whole clip ahead and waits for 8 s in
      hand after a stall. `Render.watch` = light copy else render, fixed per
      render so a copy appearing mid-watch does not restart the video.
      `Media.prefetch` fetches the next two waiting clips once the one on
      screen has fully arrived (never competing with it).
    - **Quick review** (`ui/QuickReview.kt`, route `quick-review`, button on
      the Review tab): vertical pager over the pending queue as it was on
      opening; plays on arrival; Approve is one tap and moves on, with Undo
      in the notice (PATCH status back to pending); Skip; note; Ask for
      fixes. TikTok privacy, when a clip has none, is asked once per quick
      review (`AppModel.quickPrivacy`). Notices can carry one action button.
    - Not run on a phone at the time: compile, unit tests and the server
      path (copy made, served, listed) were checked. Entry 37 says how to
      run an emulator.

18. Viewx tab, doubled (server 1.12.5, APK 1.4.0). The owner asked for a
    simulator, goals, the system's own maths for views gained over a chosen
    time, and which campaigns are worth joining or leaving, organised with
    search and quick categories.
    - **Maths** (`src/lib/viewx/insights.ts`, client-safe, tested in
      `tests/viewx.test.ts`): `myStats` (views a day 7/30 d, posts a day,
      views a post, per platform); `gains(data, history, days)` (per
      campaign, every clipper's views gained since the reading nearest
      `days` ago, else Viewx's `viewsGained` × days); `runCampaign` (a pace
      run to the campaign's end against everyone else's measured pace, with
      the views a day each paid place needs: the "ladder"); `advise` (join /
      stay / leave / skip, BRL expected, BRL per 1000 views, reasons; an
      unjoined campaign assumes the owner's daily views split over what
      they are in plus it); `simulate` (N views a day over D days spread on
      chosen campaigns; prizes of campaigns ending after D counted apart as
      `later`); `goalProgress` (BRL this month with prizes expected before
      month end, views a day, target positions).
    - **Server**: `GET /api/viewx?gain=N` adds `insights`; `POST
      /api/viewx/simulate`; `GET/PUT /api/viewx/goals` (AppSetting
      `viewx:goals`). MCP: `viewx_advice`, `viewx_gains`, `viewx_simulate`,
      `viewx_goals` (writes only when the owner asks).
    - **App**: the tab is labelled "Viewx" (route still `ranking`), five
      parts (Overview, Campaigns, Rankings, Simulate, Goals), a search field
      on Campaigns/Rankings, category chips (Mine, Worth joining, Worth
      leaving, Ending soon, Leaderboard, Per view). A campaign sheet can
      jump to Simulate or Goals with it picked (`ViewxPicks`).
    - Checked: unit tests; the routes against a seeded snapshot on a local
      production build. Not seen on a phone.

19. The app updates itself (server 1.12.5, APK 1.4.0, versionCode 7).
    - CI (`umbrel-image.yml`): job `apk` builds the debug APK, writes
      `android.json` (versionCode, versionName, sha256 from
      `app/build.gradle.kts`) and the image job copies both into `apk/`
      → `/app/apk` (Dockerfile `COPY apk/`; locally only `apk/README.md`).
    - Server: `src/services/android-app.ts`, `GET /api/app/android`
      (`available`, version, sha256, size, url) and `/api/app/android/apk`.
    - App: `data/Updater.kt` (check, download with progress to cache, SHA-256
      check, PackageInstaller session with USER_ACTION_NOT_REQUIRED,
      `InstallReceiver` opens Android's confirm page when needed),
      `ui/Updates.kt` (`AutoUpdate` in `Main`: on start and every 3 h;
      Settings › App updates card with "Install on its own / Ask first").
      Permissions REQUEST_INSTALL_PACKAGES and
      UPDATE_PACKAGES_WITHOUT_USER_ACTION.
    - **Signing**: the APKs sent so far (1.2.x–1.4.0) are signed with one
      debug key (certificate SHA-256 415f9d99…6473). It is kept out of git:
      CI decodes the repository secret `ANDROID_DEBUG_KEYSTORE` (base64 of
      the keystore) into `android/debug.keystore`, and Gradle uses that file
      when present. Without the secret the image ships without the app
      (`/api/app/android` answers `available: false`). An agent building
      locally needs the same file there, or its APK will not install over
      the phone's. An install signed otherwise cannot be updated: the app
      says to uninstall once. **Every release must raise `versionCode`**,
      or phones will not see it.
    - Not run on a phone: build, signature, manifest and the server routes
      (download byte-identical, checksum matches) were checked.

20. Faster app, pictures in Viewx (server 1.12.6, APK 1.5.0, versionCode 8).
    - **Optimised build**: the `debug` build type (the one phones get and CI
      bundles) is now `isDebuggable = false` with R8 (`isMinifyEnabled`,
      same rules as release). Same package (`app.clipforge.android.debug`)
      and key, so it installs over 1.4.0. A debuggable build ran Compose
      several times slower and skipped the baseline profiles; the APK went
      from 37 MB to 5.4 MB. Not run on a phone: if a screen crashes on
      parsing, suspect R8 and check the keep rules first.
    - **Cold start**: `data/Store.kt` keeps the last `Overview` and the last
      Viewx report on disk per server (written only when changed, deleted on
      sign-out); `AppModel` and the Viewx tab draw them at once and refresh
      underneath. `ViewxMemory` keeps the report across tab switches.
    - **Server**: `viewxReport` caches the computed report in memory by
      (latest snapshot id, options, goals) for 10 min; it reads only the
      newest snapshot's id first (106 ms → 8 ms locally).
    - **Pictures**: Viewx rankings carry `profilePicture` (seen on the public
      `leaderboard.getPeriodRankingsOptimized` answer); it is kept as
      `ViewxRankRow.avatar` and `GainRow.avatar`. Older snapshots have none
      until the next reading. Campaign pictures were already in
      `ViewxCampaign.image`. App: `CampaignThumb`, `Avatar`, `CampaignHead`
      in `ui/ViewxParts.kt`, used by every campaign card, the leaderboard
      rows and the rankings.
    - Overview order: balance and profit, what to do next, goals, your
      campaigns, then the charts.
21. Portuguese app, Métricas tab, more MCP tools (server 1.12.7, APK 1.6.0,
    versionCode 9).
    - **The phone app is in Portuguese** (pt-BR), strings inline in the
      Kotlin files as before. Dates use `ptBr(pattern)` (was `english`),
      `dayAndTime()` says Hoje/Amanhã/Ontem, `count(n, "clipe")` adds an
      "s" (pass the plural when it differs). New UI text goes in Portuguese.
      Server text the app shows is Portuguese too: Viewx advice reasons, goal
      labels and notes (`src/lib/viewx/insights.ts`) and forecast notes
      (`src/lib/viewx/forecast.ts`). MCP tool descriptions stay English.
    - **Tabs**: Início, Revisão, Métricas, Agenda, Viewx. Projects left the
      dock (route `projects`, opened from Home's buttons and tile, with a
      back button) to keep five tabs on a 360 dp phone.
    - **Métricas** (`ui/Metrics.kt`, `GET /api/metrics?days=30`, 0 = all,
      pure logic in `src/lib/metrics.ts`): total views for 7/30/90 days or
      everything, change against the period before, per day chart, per
      channel (TikTok, Instagram, YouTube, Kwai, Facebook, X) with share and
      posts, and the videos with the most views (tap opens the link, or the
      clip). Data: the latest Viewx snapshot (`account.viewsByDay` with
      `byPlatform`, and `submissions` with views) merged with ClipForge's
      published `SocialPost`s by `linkKey(url)` (TikTok/YouTube/Instagram
      ids), so a video both sent to Viewx and posted by ClipForge counts once
      and keeps ClipForge's title. Without Viewx, totals come from
      ClipForge's posts (YouTube views only). `PostDto` now carries `views`.
    - **MCP**: `get_metrics`, `list_top_videos` (platform filter),
      `get_dashboard` (stats, jobs, review queue and post counts),
      `list_posts` (status/platform filter), `list_clips`.
    - **Cut-off text**: `Figure` is now `RowScope.Figure` (equal weights,
      value shrinks with `TextAutoSize`), `Segments` gives longer labels
      more room and shrinks them, `Status` shows up to 3 lines, names and
      titles take 2 lines, the dock's idle tabs are narrower.
    - **Screenshots on the JVM**: `ScreensTest` (Robolectric, native
      graphics) draws parts of the app at 360 dp into
      `android/build/screens/*.png`. Off by default (it downloads a whole
      Android): `./gradlew testDebugUnitTest -Pscreens`. When Maven Central
      answers 429, use Google's mirror: an init script putting
      `https://maven-central.storage-download.googleapis.com/maven2/`
      first, plus `-ProbolectricRepo=<same url>`. Look at the PNGs after
      any layout change.
22. First release with the phone app inside (server 1.12.8, APK 1.6.1,
    versionCode 10). The owner added the `ANDROID_DEBUG_KEYSTORE` secret on
    2026-12-22, so CI now signs the APK with the same key as the phones and
    bundles it: from here on phones update themselves from the server. The
    owner keeps a copy of the keystore; never commit it.
    `android/gradle.properties` sets `-Djavax.net.ssl.trustStoreType=Windows-ROOT`
    for the owner's Windows PC; on Linux it breaks every download ("Could not
    initialize SSL context", plugin not found). CI overrides
    `org.gradle.jvmargs` on the command line; do the same on any Linux box.
23. Quick responses (released in server 1.13.0 / APK 1.8.0; 1.12.9 was built but never published), asked by the
    owner. Ajustes › Respostas rápidas (`ui/QuickNotes.kt`, `QuickNotesCard`)
    keeps the owner's ready-made fix notes: a balloon title (≤ 40) and the
    note (≤ 2000), at most 40, add / edit / move up / delete, saved at once.
    `NoteSheet` (Revisão and Revisão rápida) shows them as balloons above
    the field; one tap adds that note (pinned to the player's time if that
    chip is on) and calls `requestFix`, so the clip goes back to Claude;
    Revisão rápida then moves to the next clip. Server:
    `src/social/quick-notes.ts`, AppSetting `review:quickNotes:<userId>`,
    `GET/PUT /api/review/quick-notes` (PUT replaces the list; blanks and
    repeated ids are dropped). MCP `list_quick_responses` lets Claude read
    them and avoid those problems before `submit_for_review`. The app keeps
    the last list on disk (`Store`, kind `quick-notes`).
24. Facebook posting (server 1.13.0, APK 1.8.0, versionCode 12), asked by the
    owner. `src/social/facebook.ts`: Reels on a Facebook Page through the
    Graph API (`/{page}/video_reels` start → bytes to
    `rupload.facebook.com/video-upload` → finish with
    `video_state=PUBLISHED`, then `check()` follows `status` until
    `publishing_phase` is complete; link from `permalink_url`). 3 to 90 s.
    Meta does not publish to personal profiles, only Pages: the Page linked
    to the Instagram account is chosen, else the first with a token. The
    stored token is the Page token from a long-lived user token, which does
    not expire (`refresh` returns null). Scopes: pages_show_list,
    pages_read_engagement, pages_manage_posts, business_management.
    `appConfig('facebook')` falls back to Instagram's Meta app when Facebook
    has none of its own (`configView().sharedApp = 'instagram'`), so the
    owner only adds the Pages permissions to that app and connects. Like
    Instagram: caption only, no title, no privacy. `PLATFORMS` gained
    `facebook` on the server, the web (review, compose, post, settings) and
    the app (`hasTitle()` in `data/Models.kt`). Handle search on Facebook
    is not possible for apps; `suggest.ts` says so. Not tried against Meta
    for real (no account here): the first real post is the test, watch
    `lastError` / the post error if it fails.
25. Copying scheduled posts to another platform (server 1.13.1), asked by
    the owner once Facebook was connected ("agenda os vídeos lá também").
    `copyScheduled()` in `src/social/service.ts`, `POST
    /api/social/posts/copy {from, to, includePublished?, dryRun?}`, MCP
    `copy_scheduled_posts`: every clip scheduled on `from` and not live on
    `to` gets a `to` post with the same caption, hashtags and time; clips
    over the target's limit (Facebook 90 s) are skipped with a reason.
    Scheduled posts made from Revisão are not reachable through
    `list_review_items` once posted, which is why the copy reads the posts.
    `postFromReview` falls back to the Instagram text for Facebook.

26. Design engine and the editor for AIs (server 1.14.0, MCP 2.0.0), asked by
    the owner after studying a competitor (Rick, @RICK_P10): speaker on top,
    the player's best plays below, hard cuts, a two-line title on the seam.
    - **`editorState.design`** (`designSchema`): `layers` (text, image,
      video, shape, svg), `broll`, `look`, `brollLook`, `effects`, `sounds`,
      `voice` (volume, mutes), `speed`, `progress`. Times are **clip
      seconds** (0 = the clip's start in the source, before cuts and speed).
      A trim shifts them (`shiftDesign`, in `mergeEditorState`), unless the
      same save carries a `design`: the editor has shifted it already.
    - **Title:** layer id `headline`, presets in `src/lib/design/text.ts`,
      default `placa`. `clipDesign()` turns the old yellow overlay into it on
      reading; stored clips are not rewritten. `*word*` highlights.
    - **Layout `react`:** speaker panel follows the reframe plan, the other
      shows `broll`. Where there is none, the talk shows blurred and dark.
    - **Media library:** `MediaAsset`; by link (yt-dlp, with from/to, or a
      direct file), file, base64, or a signed upload link that expires in 2 h
      (`/api/mcp/upload/<token>`, past Umbrel's login through
      `PROXY_AUTH_WHITELIST` `/api/mcp/*`). Private addresses are refused.
      Shots of a video are found once, for `auto_broll`.
    - **MCP:** `get_edit_reference` lists every operation (generated from
      `OPERATIONS` in `src/lib/design/ops.ts`, so a new one documents
      itself). `edit_clip` takes a list, all or nothing, keeps the state for
      `undo_edit`, and returns a contact sheet; `view_clip` returns finished
      frames through the export's own graph; `view_media` the library's.
      Tool results can carry images.
    - Needs sharp and `fonts-noto-color-emoji` in the image.
    - The preview does not draw sharpening nor the green-screen key. The
      Premiere package leaves the design out of the baked parts and ships
      the media.
    - Not tried for real here (no network): yt-dlp link import into the
      library and `search_videos`. Watch the first ones on the Umbrel.

27. Instagram upload retries (built as 1.14.1, never published: the APK build hit
    Maven Central's 429; released in 1.15.0). A container whose upload
    failed refuses every later byte, so the old retry always ended in "not in
    the status to upload a video". `start()` now makes a new container per
    attempt. `PATCH /api/social/posts/:id` takes `scheduleAt` with `retry`;
    MCP `retry_post`.

28. The phone app as a whole ClipForge (server 1.15.0, APK 1.9.0, versionCode
    13), asked by the owner: nearly every site function on the phone,
    notifications from our own app, review by dragging cards, landscape.
    - **All native** since entry 36. The only web page left in the app is
      Umbrel's own login (`ui/Connect.kt`). `routeFor()` maps a site path to
      the app's screen and falls back to Home.
    - **Notifications** poll unless Google's push is set up (entry 34). `Notification`
      has `kind` and `data`; `GET /api/notifications?after=&seen=&wait=`
      long-polls. `data/Notifier.kt`: no foreground
      service, because the owner rejected its permanent notice (APK 1.9.1).
      The open app long-polls; closed, an exact alarm (`WakeReceiver`) asks
      every 1 min with the screen on, 3 min off, but only when the app is out of
      battery saving; else a JobScheduler job every 15 min. Do not hold the
      line in jobs: Android's quota is about 4 h a day.
      They arrive only while the phone reaches the server (home or
      Tailscale); what was missed comes on reconnecting. All grouping rules
      are pure, in `data/Notes.kt` (`NotesTest`). `data.waiting` names the
      networks still going, so one notice can speak for all.
      A new `kind` needs an entry in the app's `Kind`.
    - **Review** is `ui/ReviewFlow.kt` over `ui/Deck.kt`: ids are fixed on
      opening, so approving never shifts the cards. Left is next, right is
      previous. One player, held by the flow, for the front card. Upright:
      `ReviewPage` or `QuickCard`; on its side both are `ReviewDesk`, where a
      quick correction notes, sends to Claude and moves on in one tap.
    - **Landscape**: `isWide()`, a `Rail` in place of the dock, and `Board`
      (`ui/Wide.kt`), which spreads panels over columns. A new page should
      put its panels in a `Board`; `DetailFrame(media=)` puts the video left.
      The activity is not recreated on rotation.
    - `PATCH /api/clips/:id` keeps the render when only texts, favourite or
      cover change.
    - Tests: `PagesTest` draws whole pages both ways, `DeckTest` drags the
      cards (both with `-Pscreens`), `ServerTest` runs the app's calls
      against a live ClipForge (`-Pscreens -Pserver=http://127.0.0.1:3000`).
      Not tried on a real phone: the alarms over days, and the
      WebView studio behind Umbrel's login.
    - CI builds with `tools/mirror.init.gradle` (Google's Maven Central
      mirror) and a Gradle cache, after 429s failed four attempts.
29. Analytics of every platform over MCP (server 1.15.1, MCP 2.1.0), asked by
    the owner: "todas as informações que sejam possíveis de conseguir a partir
    das APIs".
    - **Readers:** `src/social/insights/{youtube,tiktok,meta}.ts`, one
      `InsightReader` per platform. `VideoStats` has the same words for all;
      null means not known, never zero. A part that fails is a `missing` entry
      with the reason, and the rest of the report still comes.
    - **Meta** renames metrics often and refuses a whole request over one
      unknown name: `insights()` asks together, then one by one, and remembers
      what was refused until a restart. Insights use Graph v25.0; posting
      stays on v21.0. Metric names came from Meta's Python SDK and from
      developers' reports, because Meta's, Google's and TikTok's docs could
      not be opened from the sandbox. **Not yet tried on the real accounts.**
    - **Kept numbers:** `refreshPostStats` (`src/services/analytics.ts`, run by
      the progress ticker): posts under 3 days every 2 h, under 14 days every
      6 h, up to 180 days daily. `SocialPost.stats` is the latest reading and
      `SocialPostDay` one row a day, the only way to see growth on TikTok and
      Meta. Goals and the daily summary still count YouTube only.
    - **TikTok drafts** have a publish id, not a video id. `matchDraft` links
      one to the only video of the same length posted since, else leaves it.
    - **Permissions:** `INSIGHTS[p].scopes`; asked by `metrics: true` on
      `/api/social/oauth/start` (always on YouTube). See SOCIAL_POSTING.md.
    - **MCP** (`src/services/mcp-analytics.ts`): `get_analytics_guide`,
      `get_analytics_access`, `list_video_analytics`, `get_video_analytics`,
      `get_channel_analytics`, `compare_video_groups`, `get_video_comments`,
      `query_youtube_analytics`. They call `/api/analytics/*`.
    - `next.config.mjs` ignores every module `instrumentation.ts` imports in
      the non-Node bundles; one left out makes `next dev` answer 500.

30. The website rewritten in the phone app's design (server 1.16.0), asked by
    the owner: "porte esse mesmo estilo de UI/UX do app Mobile para o site da
    Web". Pages, features, components and CSS were written again; API routes,
    services, workers, `src/lib`, `src/video` and MCP were kept. Umbrel's
    Murmur is the visual inspiration only: no code of it and no characters.
    - **The look:** night `#0B0B0C`, one coloured light from the top, dark
      only, Portuguese only. Each place has its hue (`src/components/glass/
      hues.ts`); colours come from `--hue` in OKLCH, so `text-tint`,
      `bg-primary` and `Gem` follow it. Tokens are in `globals.css` and
      `tailwind.config.ts`. Panes: `glass`, `glass-float` (what floats),
      `well` (a pane inside one). Group names stand outside the pane.
    - **Pieces:** `src/components/glass` (`Panel`, `Segments`, `Chip`, `Row`,
      `Cell`, `Gem`, `Pip`, `Ring`, `Status`, `Poster`…), `glass/controls`
      (`Slide`, `Toggle`, `Choice`, `Colour`, `Tile`), `glass/charts`. Use
      them before writing new markup. `src/components/ui` keeps only the
      Radix wrappers still in use; magicui and smoothui are gone.
    - **Words:** `src/lib/words.ts` turns the scorer's, playbook's and
      steps' English names into Portuguese. Shared code keeps the English.
    - **Shell:** sidebar from `lg` up, the app's dock and a sheet below it,
      and nothing at all inside the phone app (user agent `ClipForgeApp/`),
      which brings its own bar and Back.
    - **Editor:** stage and timeline on the left, one inspector with seven
      tabs on the right; from `xl` up the height is the window's and only
      the inspector scrolls (`--stage-height` sets the preview). All state
      and logic were kept, and so was the drawing in `caption-overlay.tsx`,
      `design-stage.tsx` and `clip-preview.tsx` (preview equals export).
      `.stage-type` undoes the site's type settings around a preview.
    - Building with `SINGLE_USER=true` in the environment prerenders `/` and
      `/login` as redirects; run without it, that build loops. The Docker
      build does not set it. Look at `/` without it too: a server page must
      import `Gem` from `glass/pip` (the index is a client module and icons
      cannot be passed into one).

31. Lumi, the assistant inside ClipForge (server 1.17.0, APK 1.10.0), asked
    by the owner: a chat with a mascot on the site and in the app, fully
    local, that knows short-form work deeply, reaches every function, draws
    cards and can pass work to Claude.
    - **Why not Hermes:** Hermes Agent wants 64K of context and the owner's
      4 GB card holds 16K; training from zero is out of reach on it. Lumi is
      our own loop over the Qwen 3.5 4B the clips already use, so nothing new
      is downloaded and the two never fight for the card. While a
      transcription or render holds the card, Lumi answers on the CPU.
    - **`src/agent/`:** `lumi.ts` (the turn; it runs on the server, so closing
      the page loses nothing), `ahead.ts` (reads what a question needs and
      hears plain orders before the model starts: a 4B model forgets to do
      either), `tools.ts` (few MCP tools at a time, picked by words;
      `needsYes`), `present.ts` (tool result to cards and to short text;
      `unsupported*` mark numbers and shares nobody read), `draw.ts` (cards
      the model asks for), `study.ts` (lessons from the owner's own videos),
      `knowledge/*` (the study, 129 notes with how sure each is; update them
      when platforms change), `claude.ts`, `suggest.ts`.
    - **Whatever changes something asks first.** Every tool not in the free
      list becomes a confirm card and runs only on the owner's tap; `claim`
      stops a double tap from posting twice. New MCP tools ask by default.
    - **Cards** (`src/lib/agent/cards.ts`) are drawn by
      `components/lumi/cards.tsx` and by `ui/LumiCards.kt`. The Android
      model is one flat shape; an unknown card type is skipped, so add new
      ones to both.
    - **Claude:** a request the owner sends is a `ClaudeRequest`. Claude reads
      it with `list_owner_requests` and replies with `answer_owner_request`
      (message in the chat plus a `claude` notification). With a Claude Code
      routine (address and token saved sealed in Ajustes > Claude), sending
      also starts a session; without one the request waits for the next.
    - **The mascot** is ours, drawn twice from the same numbers:
      `components/lumi/lumi.tsx` (SVG) and `ui/Lumi.kt` (Canvas).
      The owner wants a soft 3D look like a toy: no outlines, not realistic.
      Moods (thinking, reading a book, looking around) are in both files.
    - **Learning:** a correction becomes an `AgentMemory` of kind `taught`
      (`aprender`; `lessonFrom` when the model forgets). The wrong answer is
      taken out of the history, or the 4B model copies it. Lessons are rules,
      never the owner's scolding: raw words get repeated back at them.
    - **No numbers without reading:** `readAhead` must catch the question
      (`THEIRS` covers "melhores videos do mes"); if it misses and the answer
      still claims data (`claimsData`), it reads and answers again. Keep both
      when changing the prompt. "Training" here means the study, readings
      ahead and lessons, not weights.
    - `scripts` for a real model check are not in the repo: ask
      `POST /api/agent/ask` and read `/api/agent/messages/:id/stream`.
    - Checked with the real model on a CPU, not on the owner's card.
32. Posting modes, Viewx people and money, Portuguese errors (server 1.17.0,
    APK 1.10.0).
    - **Modes** (`src/social/autopost.ts`): Manual, Regrado (approved clips
      take the next free time) and Sem leis (every finished clip, except what
      was sent back, archived or cancelled). Off until the owner picks one;
      never switch it for them. TikTok needs a privacy chosen in advance.
    - **Viewx** has seven parts on the site and in the app: Resumo, Campanhas,
      Rankings, Posts, Ganhos, Simular, Metas. `src/lib/viewx/clippers.ts`
      adds everyone up over all boards, compares one clipper with the owner
      and finds the split of daily views that pays most (`bestSplit`, a
      greedy forecast). Followed clippers are kept in the owner's settings.
      Tapping a clipper opens `ClipperDialog` / `ClipperSheet`. There is no
      link to a Viewx profile: any path there answers the same page, so a
      guess can't be checked.
    - **Errors in Portuguese:** the code throws and logs in English, and MCP
      gets that. `errorResponse` passes messages through
      `src/lib/errors-pt.ts` for the site and the app. A new owner-facing
      error needs a line there; unknown ones pass through in English.
    - **Umbrel icon** is the phone app's (`umbrel/juntos-clips/icon.svg`, also
      copied to the store).
    - `android/tools/make-icons.mjs` does not know the icons added by hand to
      `Icons.kt`; running it as is would drop them.
33. TikTok's cap and liking our own posts (server 1.17.1, APK 1.10.1).
    - **TikTok inbox uploads: 5 per rolling 24 h** (posts the app sends before
      TikTok audits it). The sixth used to fail with
      `spam_risk_too_many_pending_share`. `tick()` now holds it until the
      oldest is a day old (`tiktokFreeAt`, `hold`; reason in `error` while
      still `scheduled`), and gives up after 4 days. Never tell the owner to
      empty their drafts: these videos come as a notice in TikTok's inbox,
      not in the profile's Drafts folder, so UI says "Falta publicar" and
      "Na caixa do TikTok".
    - **Self-like** (`src/social/like.ts`, `likeNew` in the ticker): YouTube
      (`youtube.force-ssl`), Instagram (`instagram_manage_engagement`) and
      Facebook (`pages_manage_engagement`). Off until the owner switches it on
      per network in Settings, Redes sociais; that switch is the consent
      YouTube's policies ask for, so never turn it on for them. TikTok has no
      like for apps; do not drive its site instead. The endpoints come from
      search summaries of the official docs (the sites are blocked here) and
      were never called for real: check the first live like. Facebook's docs
      name Video, not Reel.
    - **Another account of the owner** may like too (`src/services/self-like.ts`,
      1.21.0): connected with its own OAuth, kept apart from the posting
      accounts, off until switched on, and it waits 2 minutes after the post
      is live (retries later when the video cannot be found yet). YouTube,
      Instagram and Facebook; TikTok has no such API.
34. Google's push for the phone app (server 1.18.0, APK 1.11.0).
    - `src/services/fcm.ts`, routes `/api/settings/fcm` (the owner's two
      Firebase files) and `/api/push` (the phone signs up); on the phone
      `data/Push.kt`. The service account key is a secret: sealed in
      `appSetting` (`fcm:config`), never returned, never asked for in chat.
    - The APK has no google-services.json or plugin. It reads the project from
      the server and calls `FirebaseApp.initializeApp` itself. The Firebase app
      must be registered as **`app.clipforge.android.debug`** (the build phones
      get has the `.debug` suffix), or the upload is refused.
    - Data-only, high priority. The news is AES-256-GCM with a key the phone
      makes, so Google cannot read it. `PushTest.kt` holds a message sealed by
      `encryptFor`: change one side, regenerate it.
    - The server sends only kinds the phone wants, and with "Esperar todas as
      redes" one message per clip after the last network answered: Android
      slows down high-priority messages that show nothing.
    - With the push on, the minute alarm stops; the 15-minute job and the open
      app still ask the server, and `seen` drops what was already shown.
    - firebase-messaging stays on 25.x: 26 deprecates `getToken()` for a new
      registration.
    - Checked against Google only up to the sign-in, with a made-up account.
      The first real message needs the owner's project: check it.
    - 1.17.1 was never published by itself; 1.18.0 contains it.
35. Lumi's chat rewritten: answers, cards, formatting, its own tab (server
    1.19.0, APK 1.12.0).
    - **Nothing shown is ever taken back.** `src/agent/writer.ts` (`Answer`) is
      the only thing that writes an answer: text and placed cards only grow.
      What tools read are *offers* (`[[c1]]`); the model places the ones it
      wants, and `cut`/`bestOffer` place one when it places none. Never go back
      to showing every card as it is read, or to rewriting a finished answer.
    - `card.at` is the letter of the text a card stands after. Older messages
      have none: their cards come first.
    - `message.doing` is what it does now ("Lendo as views"), null while it
      writes. Steps are only what was really done; duplicates are not steps.
    - The model copies whatever its history looks like. Card contents therefore
      go into the history as a note before the owner's next message, never as
      Lumi's own words, and `unfake` turns a `[cartão: …]` written as text into
      a real card. `orderIn` makes requests for a script, hooks, titles or a
      plan call `desenhar`; without it the 4B model writes a code block.
    - **Formatting:** `src/lib/agent/markdown.ts` and the app's
      `data/LumiWords.kt` are the same parser written twice; change both, and
      their tests. `settled` hides half-written marks while text arrives.
    - **Cards:** contract in `src/lib/agent/cards.ts`. An installed older app
      decodes the same JSON: a new card may add fields, but never reuse a name
      with another shape (`rows` is a list of lists; `lines` uses `items`).
    - **Writing pace:** `use-reveal.ts` on the site, `rememberWriting` in
      `ui/LumiWritten.kt`. Cards draw themselves once (`.canvas` in
      `globals.css`; `LocalDrawn` in the app). Reduced motion is respected.
    - The floating button is gone on both: Lumi is a tab (route `talk` in the
      app; `lumi?chat=` only redirects there, for links and notifications).

36. Everything native on the phone, and a bug review (server 1.20.0, APK
    1.13.0, versionCode 19), asked by the owner.
    - **Editor.** The phone holds a draft shaped like the clip's PATCH
      (`ui/Editing.kt`). What needs the timing rules, the transcript or the
      source is an operation run by `src/services/clip-draft.ts` with the
      site's own functions; it answers the new draft and the `Scene` to draw.
      Curves are sampled the same way in `data/Scene.kt`. Never re-implement
      a rule in Kotlin when an operation can answer it.
    - **Loose JSON.** Editing pages keep whole answers (`data/Loose.kt`), so a
      field the app does not know survives a save.
    - **A post's words**: `data/PostWords.kt` mirrors
      `src/features/review/compose.tsx` and `quick-text.ts`. Change both.
    - **Portuguese from the server**: job steps, logs (`src/lib/log-pt.ts`) and
      errors (`src/lib/errors-pt.ts`) are translated on the way out, so the
      database keeps English. A new message needs a line there.
    - **Two copies of a module.** `instrumentation.ts` (worker, tickers) and the
      API routes are separate bundles: a `let` in a module exists twice. A lock
      or a running promise shared by both must live on `globalThis`
      (`social/service.ts`, `autopost.ts`, `viewx/service.ts`).
    - **Lost work.** `closeLostWork()` ends jobs and renders no worker will
      claim (died on the last attempt, or being cancelled). The worker runs it
      once a minute.
    - **Checking a post** never fails it for a network error, 429 or 5xx while
      the platform is processing: a false failure leads to a double post.
    - **A clip edited while it renders** goes back to READY, not RENDERED
      (`renderingService.isCurrent`).
    - Reviewed closely: posting, the job queue, the worker, rendering, media,
      montage, clip editing, the review queue, and the app's API client,
      transfers, updater, draft and scene. Not read line by line: the clip
      picking algorithm, ffmpeg graph building, analytics, most site screens.

37. Crashes, live surfaces and rest mode (server 1.21.0, APK 1.14.0).
    - **The crash.** A glass pane inside the area it blurs made the graphics
      card draw a layer holding itself: a native crash with no Kotlin trace,
      sometimes with no touch at all. `LocalBackdrop` is now null inside
      `Blurred()` (`ui/Glass.kt`) and such a pane is drawn solid. Never put
      `hazeEffect` under its own `hazeSource`. Also: 32 MB ceiling for the
      player's buffer, `largeHeap`, wide `configChanges`.
    - **Crash reports.** `data/Crashes.kt` writes down exceptions and
      Android's own exit reasons and sends them at the next start to
      `POST /api/app/crashes`; read them with MCP `list_app_crashes`. Start
      there when the owner says the app fell.
    - **Emulator.** Android 17 runs here without KVM: `emulator -accel off
      -gpu swiftshader_indirect -no-window -cores 4 -memory 4096`, animations
      off, then `cmd package compile -m speed -f <package>` after each
      install or the app takes a minute to open. `am start … --es route X`
      opens a screen. With `-feature -ReadColorBufferDma` the system itself
      aborts when leaving an app (`GoldfishMapper`); that is not ours.
      Robolectric does not catch what only the graphics card does: try new
      screens on the emulator.
    - **Lumi** left the dock: `LumiPill()` in the header of every tab, route
      `talk`. The website has the same pill.
    - **Outside the app** (`live/`): `Pulse` is one snapshot of everything,
      cached; `Face` is a card drawn on a canvas by `Pen`, used by widgets,
      gallery and rest mode alike (add a card there and it shows in all);
      `Widgets` has 22 widgets (21 faces and the turning one), pictures in
      `drawable-nodpi/widget_*.webp` made from the `preview-*` test shots.
      RemoteViews take only allowed classes: no plain `View`.
      A last day still at zero views is not counted yet and is left out.
    - **Live notification** (`LiveNote.kt`): off by default, the owner turns
      it on (they once asked for no permanent notification). ProgressStyle on
      API 36, MetricStyle on 37 by reflection, promoted through the extra
      `android.requestPromotedOngoing`. Checked on Android 17: promoted, chip
      with countdown, buttons. On One UI it needed
      one more extra: see entry 38.
    - **Rest mode** (`ui/Rest.kt`): on its side and untouched for a minute, or
      by the moon button. Settings › Modo descanso.
    - **Lumi's cards** (`src/agent/lift.ts`): a call or JSON the model typed
      as words becomes its card, and a list of hooks, a script, steps or a
      plan the owner asked for becomes `texts`, `script`, `steps`, `plan`, as
      it streams. `plain()` turns HTML, LaTeX and broken marks into the
      Markdown both apps draw. The shape no longer depends on the model.
      A caption with its hashtags is one `post` card (`postParts` in `draw.ts`
      reads the five ways the model packs one). `forPeople()` takes out calls
      shown as examples, `rightDays()` corrects the weekday beside a date, and
      `get_metrics` tells it the best and the worst day by name, without the
      last days the networks have not counted. How to do things in the app
      is in `knowledge/app.ts`: update it when a button moves.
    - **Movement** (`ui/Moves.kt`): `counted` (numbers), `grown` (bars),
      `drawnTo` (charts), `arrival` (panes of `Board` in turn), `Skeleton`.
      Each runs once and stops.

38. Now Bar, glass, the champions' style (server 1.22.0, APK 1.15.0).
    - **Now Bar** (`LiveNote.build`; changed by entry 47): Samsung promotes only its own list of
      apps unless the note has the extra `android.ongoingActivityNoti.automation`
      = true. Never set `android.ongoingActivityNoti.style`, `setColorized`
      or a custom view with it. On Samsung the note uses ProgressStyle or
      BigText, never MetricStyle. Learnt from public pull requests of
      open-source apps (tafra #364, tigerduck-app-android #126, vlr-gg #418),
      whose authors saw it work on One UI 8.5 and 9; not seen by us on the
      owner's phone yet. The phone also has a switch: Configurações ›
      Notificações › Configurações avançadas › Notificações ao vivo.
    - **Glass** (`Pen.glass` in `Faces.kt`): no launcher blurs behind a
      widget, so the frost is painted. Any ground between 0 and 1 is glass.
      `FacesTest.glass` writes `build/screens/glass-*.png` over a wallpaper.
    - **Lumi says "você"**: the prompt, the study and the tool descriptions
      no longer call the reader "o dono" (the small model repeated it).
      `toYou()` in `lift.ts` fixes what still slips through and old messages;
      "o dono do vídeo / da página" stays. `lessonNow()` rewrites old lessons
      when read. Write "você" in anything Lumi reads.
    - **The champions' style** (`src/ai/champions.ts`): one text for finding,
      one for titles, one for editing, used by discovery, stream judge, rank,
      titles, the vision prompts, the MCP editing guide and Lumi's study.
      From the most seen clips of the owner's seven campaigns on 2026-12-24
      (only two authors were confirmed first places): median about 31 s, 14
      of 20 up to 45 s, a fixed headline in 19 of 23, two panels in about two
      thirds. New projects start at `15-45` with the headline on; a saved
      default of `30-60` moved once (AppSetting `defaultDuration:15-45`). A
      learning preset's own seconds now reach a live too (`vodBounds`).
    - **Join and leave** (`setViewxCampaign`, MCP `viewx_join`/`viewx_leave`):
      the only Viewx writes. They need the owner's yes. Joining enters every
      approved account on the campaign's networks. It does not accept a
      campaign's rules: that stays with the owner on the site.
    - **Podcast 3 Irmãos**: 22/12/2026 to 31/01/2027, `#podcast3irmaos` on
      every video, `@podcast3irmaos` on Instagram, episodes of 2026 only, no
      repeats on a network, no cuts that harm a guest, WhatsApp group
      required. The clips were cut by hand through the MCP (score 0), so the
      "Sem leis" mode sends them only once approved.

39. Trying a self-like (server 1.23.0, APK 1.16.0).
    - `POST /api/social/likes` (`tryLike`) likes the newest post at once and
      returns the network's own reason; the button is in Settings, Redes
      sociais, on the site and the phone. MCP: `get_self_likes`,
      `set_self_like`, `test_self_like` (Lumi asks first for the last two).
    - Facebook: Meta's reference says a video's own likes cannot be created,
      so the like goes to the Page post (`post_id` of the Reel, read with the
      posting account, as `page_post`). Instagram's `/{ig-user}/likes` with
      `media_id` matches a third-party SDK's docs. Still no live like seen.
    - The owner asked on 2026-12-24 for the likes to work: switching them on
      for the posting account is authorised. The other account needs the
      owner's own login.
    - Regrado was chosen the same day, and leaving Luquet4, Brabox, Canal Tri,
      Aculturados, Sardinha and Cris Guedes (Lumo and 3 Irmãos stay).

40. The likes panel (server 1.24.0, APK 1.17.0).
    - Settings, Curtidas (`src/features/settings/likes.tsx`, `Likes()` in
      Settings.kt): per network, the posting account and up to three other
      accounts (`FANS_MOST`), each with switch, count, problem and test. The
      limit is on purpose: many accounts liking the same videos is fake
      engagement to the networks. Do not raise it without telling the owner.
    - Kept sealed as `socialFan:<user>:<platform>:<account id>`. The old key
      without the id moves on first read (`readFans`). Likes given are in
      `post.options.fans[<account id>]`; the posting account's stay in `like`.
    - Adding an account switches it on (it is added for nothing else).
      Connecting one again passes its id as `fan` and keeps its switch.
    - A Meta sign-in brings every Page the owner ticked: `exchange` takes the
      first one not here yet (`not`), or the one asked for (`want`).
    - Phone fix: "Conectar de novo" sent `metrics: false`, which dropped the
      analytics permissions on YouTube. It now leaves the server to decide.

41. Step by step for the likes (server 1.25.0, APK 1.18.0).
    - `src/social/like-guides.ts` holds the text for each network. The API
      sends it as `guide`, the site and the phone draw it, and the MCP tools
      take it out (`noGuides`). Change the words there only.

42. No TikTok question, no automatic sounds, a music library, better cuts
    (server 1.26.0, APK 1.19.0).
    - **TikTok:** posts are public without asking (`TIKTOK_PUBLIC`), on the
      site, the phone and in both posting modes.
    - **Music:** `src/data/music-catalog.json` lists 147 tracks by Kevin
      MacLeod (incompetech.com, CC BY 4.0, licence read on the site), each
      downloaded and measured before it went in. `src/services/music-library.ts`
      has the owner's server fetch each once at start (retry every 30 min, six
      times), level it to -16 LUFS and keep 150 s. Moods and the choice by
      topic: `src/lib/music-moods.ts`. New clips get a bed when the "Música de
      fundo" option is on; the last 12 clips' tracks are avoided. Measured mix:
      about 14 dB under the voice in pauses, 18 dB while someone speaks.
      CC BY needs the credit: `queuePosts` adds it to the caption. Do not
      remove it. Never add a track whose licence was not read at its source
      (many "public domain" uploads on archive.org are not).
    - **What competitors use:** the 10.9M-view 3 Irmãos Short has no music and
      no effects, and of 20 winners watched almost none had music. The owner
      asked for music anyway; keep it low.
    - **Scheduled posts keep the render they were approved with.** After an
      edit the owner asked for, `use_latest_render` (MCP,
      `POST /api/social/posts/refresh`) points them at the newest one.
    - **Choosing clips:** scoring v5 (15-40 s peak, greetings and show talk
      trimmed or penalised), real views teach the judge (`audienceExamples`),
      and a re-cut clip gets its own words, hook and transcript
      (`src/services/clip-words.ts`).
    - **Viewx:** the earnings and withdrawals lists now refuse large limits
      (100 and 50 work); the unread count changed its input and was dropped.

43. Renders no longer wait for a long analysis, and four smaller fixes
    (server 1.26.1, same app).
    - **Queue:** the Umbrel install runs one job at a time
      (`WORKER_EXCLUSIVE`), so 45 clips waited hours behind one podcast. An
      analysis now steps aside before each AI call (`AiMeter.gate`,
      `stepAside` in `src/workers/runner.ts`) until no render is left. Still
      one at a time.
    - **Framing:** `dropDetours` ignores a target that jumps away and back
      within 2.5 s (a microphone or a hand taken for a face). Clips made
      before it can be fixed with `reframe_clip`; `manual` holds the frame.
    - **Songs with cover art** were imported as videos: `probeMedia` skips
      `attached_pic` streams.
    - **`create_project_from_link`** used to lose a failed download: the
      project now becomes FAILED and `get_job_status` returns `project_error`.
    - `use_latest_render` only shows up in a Claude session opened, or
      reconnected, after the server is updated.

44. The owner's Claude connector goes through a bridge on the Umbrel: the
    `mcp-ponte` container (Caddy, `/home/umbrel/mcp-Caddyfile`) answers on a
    secret path behind Tailscale Funnel and adds the bearer token. A new token
    in Settings > MCP breaks it until the file changes too.
    `umbrel/reconectar-claude.sh` does both and prints the address for Claude.
    That address works like a password: never write it here. The connector
    never uses the `http://100.x` address the phone app shows in Settings.

45. Footage and music licences are read one by one, at the source. On Mixkit a
    video is free only if its own page (`mixkit.co/free-stock-video/video-<id>/`)
    says "Free License"; "Restricted License" ones look the same in a search.
    If the site answers with a bot check, stop. Restricted footage had reached
    ten clips on 25 December 2026 and was replaced.

46. Concorrentes (1.27.0): what vidIQ does for following other channels, built
    here because its credits are the owner's and run out.
    - `src/lib/rivals/math.ts` is all the arithmetic (pure). A video is always
      measured against the median of its own channel (`outlier`), so channels of
      any size compare. Null means not known, never zero.
    - `src/rivals/read.ts` reads the networks: YouTube Data API with the owner's
      login (about 3 units a channel; a keyword search costs 100 of the 10,000 a
      day), Instagram Business Discovery (Business or Creator accounts only),
      TikTok through yt-dlp's public listing (no follower count, and TikTok may
      refuse). Facebook Pages of others need Meta's app review: left out.
    - `src/rivals/service.ts` keeps and reports. The ticker reads each channel
      every 6 h and sends one `rival` notification per video that takes off; a
      channel's first reading is silent. A refusal keeps the last numbers and
      shows its reason.
    - `src/rivals/study.ts` is for Claude: transcript, comments, covers, heatmap
      of any public video, and `rivalBrief`, which joins what is winning with the
      passages of the owner's own transcripts on the same subject.
    - 20 MCP tools in `src/services/mcp-rivals.ts`; `get_rivals_guide` explains
      the order. Lumi has them too; following or leaving asks the owner first.
    - Screens: `src/features/rivals` (`/rivals?rival=ID` opens one) and
      `ui/Rivals.kt` in the app (1.20.0), from Ferramentas.
    - Demand, competition and opportunity in `research` are our estimates from
      public videos. Never present them as search volume.
    - The networks themselves were not reachable when this was written: the
      readers were tested on recorded shapes. Check the first live reading.

47. The Now Bar under our own name (app 1.21.0). On the owner's S26 Ultra
    (Android 17) the extra `android.ongoingActivityNoti.automation` did open
    the Now Bar, signed "Gemini Intelligence" with Gemini's logo: it is the
    lane for Gemini acting in an app. It is gone; do not bring it back. An app
    outside Samsung's list gets there as itself only with Developer options ›
    "Live notifications for all apps"; settings explain it (gymlog #39,
    ridelink #4, badasugi #83 and tafra #367 found the same). Not yet seen on
    the owner's phone. `ic_note` is the app's face with the eyes as holes.

57. **Lessons of the clipping course the owner sent (1.34.0, app 1.24.0).** Six
    recorded lessons, about 12 hours, by the person who runs the Viewx
    championships. They were transcribed and read whole, and watched as one
    picture every two seconds, looking closely at those where the screen
    changed. The course is not ours: only ideas in our own words are here, no
    transcript. What went into the product:
    - Posting pace. `paceOf` in `src/lib/autopost.ts`: when most of the last 12
      judged videos of a network (a day old or more, at least 6 of them) have
      under 60 views, the mode gives that network 2 posts a day; 3 once one of
      them passed 1,000, 4 with two. Networks that report no views are left
      alone. `spread` then uses times across the whole day. Shown in the mode
      panel, in the app and in `get_posting_mode` (`pace`). Why: his rule is
      "zero views is an account posting more than the network accepts", and our
      YouTube channel fits it. Its first three days (8 to 10 December) had 5, 9
      and 11 videos, ten of them above 1,000 views; from the sixth day on
      nearly every video stopped under 40, at 5 to 7 a day. It fits, it does
      not prove: the clips changed too. Posts scheduled by hand (`post_clip`)
      are not limited; the guide tells whoever schedules to respect it.
      On 2026-12-27 the owner set YouTube to 3 a day: `DAILY_MOST` holds it, and
      the weakest of each day among the scheduled Shorts were cancelled. YouTube was taken out of
      the mode's networks while the Umbrel still ran the older version, which
      would have filled the gaps up to 6: put it back once it runs 1.34.0.
    - The same clean-up on Instagram, Facebook and TikTok (27 December, the
      owner's yes): 24 posts of old football and Lumo clips were cancelled and
      13 new Podcast 3 Irmãos clips took their times. When swapping a post
      while Regrado is on, `post_clip` the new one at that time first and
      `cancel_post` the old one after: an empty time is refilled within two
      minutes with an old approved clip. A clip quoting "73% of children are
      sad" (IBGE) was left unrendered, the number is doubtful.
      Then, again with the owner's yes, the other 54 posts that were not
      Podcast 3 Irmãos (19 Instagram, 22 Facebook, 13 TikTok) gave their times
      to 22 clips never posted before. Those three queues now hold only that
      campaign; YouTube was not part of it.
    - `stopped_at` on every video of the analytics (`src/lib/analytics.ts`):
      not_shown, opening, middle, spread. His reading of a view count; the
      analytics guide says it is a rule of thumb.
    - Editing guide, prompts and Lumi: question then answer; name the feeling;
      strongest line first even if it was said last; nothing after the payoff;
      one subject and one look per account; retention targets by length; mark
      the possible openings before choosing clips; clean the middle, never cut
      from A to B untouched; a clip someone would send to a friend beats one
      that gets likes.
    - His numbers are his own, from accounts he saw. Where ours can be read,
      trust ours.

58. **A quiet suspense bed under every clip (1.35.0, the owner's rule, 27
    December 2026).** "The classic tension every Short has, not too loud", on
    the clips in Revisão and on every new one, free music only.
    - `TENSION_BEDS` in `src/lib/music-moods.ts`: eight Kevin MacLeod tracks
      (CC BY 4.0, credit added by `queuePosts`), chosen by measuring the
      suspense tracks. `autoMusic` always takes one; `set_music
      {mood:"suspense"}` too. Volume 0.3, duck 0.65. The choice by topic
      (`moodFor`) is gone.
    - The reference he sent names "Hell N Back", "GONE, GONE / THANK YOU" and
      "Echo Sax End": commercial recordings, no free licence found. Not for use.
    - A clip waiting in Revisão can already have scheduled posts, which keep
      the old render: after a fix, `use_latest_render`.
    - 28 December: the owner had every scheduled post changed too. 79 clips
      re-rendered (four of them from other campaigns) and their posts moved to
      the new render; every scheduled post now credits one of the eight beds.

59. **Three posts a day on every network (the owner's rule, 28 December
    2026).** It replaces the 7 a day of entry 56 and the older pace notes.
    Do not propose fewer on YouTube again.
    - The mode's times are 12:00, 18:00 and 20:00. 133 posts moved to later
      days, none cancelled: Instagram runs to 25 January, Facebook to the
      27th, TikTok to the 24th. YouTube got 33 clips it never had and runs to
      the 20th. Eighteen clips cancelled there on the 27th (the weakest of each
      day) were not put back.
    - `paceOf` can still hold the mode to 2 a day on a network with few views.
      It does not touch posts scheduled by hand.
    - TikTok uploads go to the owner's inbox (the app is not audited) and are
      marked `published` with `url: null`. They are not public until the owner
      publishes them in TikTok: never count them as posted.
    - The likes from the owner's other accounts stay as the owner set them.
    - 31 December: the owner said to schedule everything waiting in Revisão
      without reviewing it. Every one of those 20 clips now has a post, out or
      scheduled, on all four networks; they still show as pending, because no
      tool approves for the owner. The clips cancelled on YouTube on the 27th
      went back too. YouTube runs to 29 January; Instagram, Facebook and
      TikTok to the 27th. Five posts that failed on the 30th (the Umbrel lost
      its connection at 12:00, and one Instagram upload) were put at the end.
    - Approved 3 Irmãos clips left out on purpose, with no tension track yet:
      the 666 on the air conditioner, the question to the sheik (ends without
      the answer), Léo Santana, "ficou cega" and the presépio.

## Open items (in rough order of value)

- **HUD / kill-feed reading for shooters.** Needs OCR and per-game regions.
  A generic kill-feed motion signal would count everyone's kills, so it was
  deliberately not built.
- **Caption translation.**
- **Animated framing in the timeline XML.** Today it carries only the
  scale; tracking is in the rendered MP4.
- **Durable montages.** They run in-process. A restart marks them failed;
  move them to the job queue if that becomes a problem.
- **Facecam signal at scale.** Verified on fixtures, not yet on many real
  streams. Watch the job log ("…and the streamer on their facecam").

## Gotchas already paid for

- `pkill -f <pattern>` can kill your own shell when the pattern matches the
  command line. Kill by pid or `fuser -k <port>/tcp`.
- In a sandbox behind a TLS-intercepting proxy, Chromium needs the proxy CA
  in its NSS store. Never disable TLS verification.
- ffmpeg `drawbox` does not animate `x`/`y` by expression. Use
  `enable='between(t,a,b)'` with two boxes.
- `drawtext` box height follows each line's glyphs unless `y_align=font`.
- Older tests may encode old behaviour on purpose. Update them only when
  the behaviour change is intended, and say so in the commit.

48. Scheduled posts can be changed (1.28.0 / app 1.21.0).
    - `editPost` (service.ts): PATCH `/api/social/posts/[id]` with action
      `edit`; MCP `update_post` and `cancel_post`; the post dialog on the site;
      PostSheet in the app. An edited post loses `options.auto`, so changing
      the posting mode no longer deletes or replans it.
    - `listPosts` returns every post still to go out plus the newest `limit` of
      the finished ones. Totals come from `countPosts`, never from the list.
    - Instagram and Facebook posts carry `options.private` until the call that
      publishes (`PostInput.beforePublic`). A restart before that re-queues the
      post once (`options.again`); YouTube and TikTok still fail and wait for
      the owner, since a second copy could come out.
    - Steps for the metric permissions: `src/social/metric-guides.ts`, served
      by `/api/analytics/access` as `how`. Reading other Instagram accounts
      (competitors) needs `instagram_manage_insights` too.
    - `findMoments` matches whole words and weighs rare ones and phrases above
      everyday ones; `rivalBrief` asks for a weight of 20.
    - The YouTube channel's low median is real, not a bug: most Shorts posted
      since 2026-12-16 have under 10 views, against over 400 the week before.
    - YouTube likes: `videos.rate` answers 204 even for likes it drops, so
      `like()` asks `videos.getRating` before calling one done. Read live on
      2026-12-25: 4 accounts reported as liked, public count 1 (0 on one
      video). YouTube leaves the extra accounts out; do not try to get around
      that (artificial engagement).

49. The text of the posts and the beats (1.29.0 / app 1.22.0; 1.28.0 was never
    published, its work ships here).
    - Source: Viewx's public landing data (`design/landing`, no login) lists
      154 top clips. 33 Shorts, 18 Reels and 2 TikToks were read with their
      text. Facebook and X texts were not.
    - Pattern: titles of 3 to 12 words in a friend's voice; on YouTube 1 to 4
      hashtags inside the title, the campaign's first; about 20 of 33
      descriptions empty; Instagram 2 to 8 words plus 1 to 5 tags. For 3
      Irmãos cuts over 60 s also win (41.5 million views at 97 s).
    - `src/lib/post-style.ts` (`winningPost`) applies it to texts proposed
      through `submit_for_review` and to clips nobody wrote a text for. What
      the owner types in Revisão is never touched. A campaign's @ is added on
      Instagram and Facebook only, when it has a single one.
    - `CHAMPION_POSTS` (champions.ts) carries it to every AI prompt; the
      editing guide has it per network, plus what pictures to show.
    - Music: mood `beat` (Trap e rap). 33 beats by Kontext (CC BY 4.0, read on
      the archive.org item page, uploaded by the artist) and 4 by Kevin
      MacLeod. `pickTrack` takes a beat three times in four when the mood has
      any. Moods and start points came from measurements (tempo, key, bass,
      loudness over time), not from listening: fix the ones that sound wrong.
      Whether any of them is claimed by Content ID could not be checked.
    - Left out: "Stranger Things", a remix and "Mini Mouse Disco" (names or
      melodies of others), and every phonk found (third-party copies).

50. Samsung's Modes and Routines, live metrics, Now Bar (1.30.0 / app 1.23.0).
    - The owner wants the "If" and "Then" inside Samsung's own Routines app,
      not an automation engine in ours. An engine was written and thrown away:
      do not bring it back.
    - `live/Routines.kt` speaks the private protocol of Samsung's routine
      plugins. Samsung documents none of it. The names, keys and result
      numbers were read in Samsung's own decompiled Settings app and in one
      published third-party app that uses it (all rights reserved: nothing was
      copied). It can change with any One UI update.
    - Lists: `res/xml/routine_conditions.xml` and `routine_actions.xml`, whose
      tags match `Cause` and `RoutineDoor`. The provider's class name and the
      `<package>.provider.routines.v3` authority are fixed by Samsung. Only
      Samsung's app may call it (permission in the manifest).
    - A condition is a state. We call `notifyChange` on
      `content://<authority>/<tag>` and Routines asks `isSatisfied` again.
      Things that happen (a post went out) stay true for 2 minutes.
    - Choices are made in `RoutineActivity`, one activity-alias per tag; it
      returns `intent_params`. On/off uses Samsung's `@template/TOGGLE`.
    - NOT tested on a phone. The page Ajustes > Rotinas da Samsung shows when
      Samsung's app last called us: ask the owner for that line first.
    - 1.22.0 stopped answering (ANR) because a receiver waited for the network:
      `Live.tick` draws from what is kept, and the job asks the server.
    - Metrics: `/api/metrics?live=1&stamp=` answers `metrics: null` when nothing
      changed. While a panel is open, YouTube's counters are read each minute
      (at most 600 times a day) and Viewx every 15 minutes.
    - `like_latest_posts` (MCP only; the owner asked for no button) likes the
      newest posts with every switched-on account, 8 to 25 s apart. Follow it
      in `get_self_likes` under `round`. YouTube may still drop such likes.
    - `plainWords` takes hooks and titles out of raw JSON a model answered with.

51. Framing by stretch (1.31.0; the app stays at 1.23.0).
    - `reframe_clip` takes `shots`: [{from, to, view: wide|closed, center_x,
      center_y}], in clip seconds. Most notes in Revisão were "open the camera
      while the card is on screen, then close it": `auto` cannot know that and
      `manual` held one centre for the whole clip.
    - `applyShots` (src/video/reframe.ts) lays them over the plan and marks it
      `manual`, so neither a trim nor a VOD extension plans over them. Mode
      `keep` leaves the rest as it is; `auto` with shots tracks again first.
    - `plan.wide` was in the renderer already, with nothing to set it. The web
      editor's preview now draws it too (`WideShot`), so preview = export.
      At most 12 wide stretches; the react layout ignores them (render.ts).
    - Luquet4's stream needs the webcam given by hand in the split layout:
      cam {x: 0, y: 302, w: 470, h: 272} on the 1920x1080 source.
    - `edit_clip`'s `preview_times` are clip seconds; `view_clip`'s are seconds
      of the finished video.

52. The camera cuts where the picture does (1.31.1; the app stays at 1.23.0).
    - The owner kept writing "a câmera tá bugada". Three faults added up:
      1. render.ts sampled the crop path every 0.5 to 0.8 s and eased between
         samples, so every jump of the crop became a slide across the cut. The
         editor's preview uses `windowAt` and never showed it. Now `cropKnots`
         (render-expr.ts) hands ffmpeg the plan's own keyframes.
      2. `detectSceneCuts` reads 5 frames a second: its times are up to 0.2 s
         off. `pictureJumps` + `snapToJumps` (ffmpeg.ts) bring them to the frame.
      3. `fps=2` looks up to a quarter of a second ahead (round=near), so the
         last face sample of a shot was already the next shot's. Any sampling
         whose times matter needs `round=up`.
    - Hand-framed `shots` snap to a camera cut within 0.15 s of either end.
    - The end of a wide stretch is exclusive, in the preview and the export.
    - Clips framed before this keep coarse cut times in their plan: run
      `reframe_clip` mode auto before rendering one again.
    - `shots` are clip seconds: a clip with a pause or stretch cut out is longer
      in clip seconds than in `view_clip`. Use `clip_time: true` to read them.

53. Polls and more rivals (1.32.0; the app stays at 1.23.0).
    - `poll` (2 to 4 options, 25 characters each) lives in the review texts per
      network and in `SocialPost.options.poll`; no schema change. Rules in
      `src/lib/poll.ts`.
    - Instagram: `poll_attachment` on the Reel's container, Graph v25.0. The
      caption is the question and it cannot change once out. If Meta refuses it
      the post goes out without it; `poll_live` in list_posts says whether the
      poll is really there. The format comes from search extracts of Meta's
      "Caption Add-ons" page (the page itself is blocked from the sandbox) and
      had not run against the real API when this was written: check the first
      post that carries one.
    - TikTok's posting API shows no poll field and we use none on Facebook:
      `withPollLine` adds "Comenta aí: A ou B?" when the post goes out.
    - The Android app does not show polls yet. Saving texts there keeps them
      (`mergeTexts`); only an empty list takes one off.
    - The review schema dropped Facebook's texts on save. Fixed.
    - Rivals followed since 2026-12-26: the clippers of each campaign on YouTube
      (3 Irmãos, Sardinha, Aculturados, Luquet4, Lumo, Canal Tri).

54. Turned heads (1.32.1; the app stays at 1.23.0).
    - The crop kept following hands and shelves at podcast tables. The cause
      was not the planner: the frontal cascade saw no face at all in 68 of 72
      sampled frames of guests who look at the person beside them, so the whole
      clip went to saliency, which follows what moves.
    - `detectProfilesAsync` (faces.ts) adds OpenCV's profile cascade, on the
      frame and on its mirror. `fillProfiles` (face-detector.ts) runs it only
      where no frontal face was found, after trying one empty frame in four, so
      gameplay costs little. On the same frames it finds the head in about two
      thirds of them, in the right place, with no false hit
      (`minSizeRatio: 0.25` is what keeps microphones out).
    - Podcast frames are not committed as fixtures: they are someone's face.
    - Still do by hand: wide table shots (heads too small for either cascade)
      and tables or cards the speaker is reading from. `view_clip` always.
    - `set_title` puts the headline over the face in the full layout at the
      default height; y 0.10 clears it on a close-up.
    - What the followed rivals' winners looked like in December 2026: two
      panels, a red tag on the seam with one yellow word, 15 to 40 seconds, a
      subject people take sides on (religion, Neymar, the country). Hashtags
      that beat their own average: debate, treta, guerra; fyp does nothing.

55. Long overlay lines (1.32.2; the app stays at 1.23.0).
    - Text overlays from the web editor were drawn at the size typed, so a line
      wider than the frame lost both ends. `overlayFontSize` (overlay-text.ts)
      now shrinks the letters until the longest line fits, in the preview and
      in the export. Clips rendered before it need a new render.
    - Those overlays are not layers: the MCP can neither change nor remove
      them; `get_clip_timeline` only counts them in `warnings`.
    - The camera of the scheduled clips was redone by hand where the tracker
      missed. In the split layout the "webcam" found can be a sticker face on a
      scoreboard: `set_layout full` plus one wide shot fixes it.

56. The mother and the stranger (1.33.0; the app stays at 1.23.0).
    - Advice the owner got on 2026-12-27 from a clipper with millions of views
      in the same championships. Two questions throw out most weak clips:
      "would my mother watch this?" and "would someone who does not know him
      watch at least half?". It is now the first rule for choosing clips, for
      the built-in AI and for whoever cuts through the MCP.
    - `src/ai/stranger.ts` holds the text and the rules. Discovery drops a
      proposal with two noes (both marks under 4) and caps its retention by
      the second mark; the scoring pass multiplies the total by 0.88 or 0.65;
      the stream judge is capped at 0.64 or 0.44 (under its own floor); the
      side-by-side ranking puts clips that pass both first. A missing answer is
      never a no. Long videos are not asked. A run never ends with no clip.
    - Titles are written for the same stranger: the subject, or "o padre",
      "o eletricista"; a name only when the whole country knows it. This
      narrows the older "known name" rule in `champions.ts`.
    - What our numbers say. Only the YouTube videos of 9 to 12 December are
      comparable (reach fell to nothing on the 16th, cause unknown). Sorted by
      title into "anyone follows it" and "needs to know the people", the first
      group kept about 67% of the video watched (12 videos) and the second
      about 57% (8), and the three worst are all in the second. Views did not
      differ. Small sample, sorted by hand: a hint, not proof. Rivals agree:
      the biggest recent clips of the Raul Sena channel are about an
      electrician's bill and Brazil's wealth, not about Raul.
    - Podcast 3 Irmãos, same days: 36 new clips and 27 fixed ones scheduled,
      7 a day on Instagram and Facebook until 8 January (3 a day since the
      28th, entry 59). `DAILY_MOST` held YouTube at 6 then, TikTok at 5. The mode's times are now 06, 09, 12, 15,
      18, 20 and 22 h; it fills what is left with approved clips, many of them
      old football and Lumo clips that fail the two questions.
    - Three cuts were made and dropped because what is said is wrong or
      doubtful (28 days of February, Gabriel, who came first). Check facts
      stated as trivia before rendering.
    - Music set at the default 0.15 / duck 0.35 is close to inaudible on a
      phone; those clips use 0.36 to 0.42 with duck 0.65.
    - `post_clip` takes no poll: post first, then `update_post` with `poll` on
      the Instagram post. It refuses a clip whose render has not finished.
    - The first five seconds, advice from a second clipper the same day: is the
      video understood in them, and do they make one want the rest?
      `OPENING_TEST` in the same file. The first pair of questions decides
      whether there is a clip; this one decides where it starts, so a no lowers
      the hook (0.35 at most) and the score, and never drops the clip.
      `create_clip` and `update_clip` (when the start changes) answer with
      `first_5_seconds`, the words heard until then. Two retention curves were
      read, the best and the worst of the 20: in both, the biggest falls sit
      around seconds 4 to 6 (104% to 64% on "Lumo ... de cueca", 142% to 126%
      on the debit card one).
    - Nine of those 20 opened on the tail of an earlier sentence ("bacanas.",
      "de juros."). `trimShowTalk` (1.26.0) already dropped most of these; it
      now also checks whether the line before was finished, knows accented
      letters, and runs on Shorts cut from lives.
