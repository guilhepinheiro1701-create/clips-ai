# ClipForge

Turn long-form video into short-form clips — automatically, and for real.

ClipForge transcribes a video, scores every possible moment on eighteen
signals, keeps the ones that stand on their own, crops them vertically around
whoever is speaking, burns in styled captions, and renders an MP4 you can post.

It runs end to end with **no API keys at all**. Configure providers when you
want better quality; the architecture is the same either way.

---

## What it actually does

| Stage | What happens | Real or simulated |
|---|---|---|
| Media validation | `ffprobe` reads the real container, codecs, duration and streams | Real |
| Audio extraction | 16 kHz mono PCM via ffmpeg | Real |
| Preview proxy | Small faststart H.264 (or VP9) file so the editor can scrub | Real |
| Transcription | Deepgram / OpenAI Whisper / local whisper.cpp | Real when configured |
| Speaker turns | Native diarisation (Deepgram) or pause-based turn inference | Real |
| Scene detection | ffmpeg scene-score analysis | Real |
| Content analysis | 13-factor deterministic scorer, optionally refined by an LLM | Real |
| Clip selection | Maximal marginal relevance over time and content overlap | Real |
| Auto-reframe | Detail + motion saliency tracking → smoothed crop keyframes | Real |
| Captions | Word-level cues compiled to ASS and burned in by ffmpeg | Real |
| Render / export | H.264 + AAC MP4 at 1080×1920, 1080×1080 or 1920×1080 | Real |

Nothing advances on a timer. Every progress bar reads persisted job state, so
if a worker stops, the bar stops where the work actually stopped.

Also, per project and per clip:

- **Timeframe** — only that part of the video is transcribed and clipped,
  which is quicker on a long recording.
- **Title** — the clip's hook on screen, in one of nine styles (tags, stickers,
  outlined, marker…), with a word highlighted. Edit it under Layers.
- **Speaker + footage** — whoever talks in one panel, matching footage in the
  other: import videos, pictures and sounds by link or file, and fill the clip
  with their shots.
- **Layers and effects** — text, pictures, picture in picture, shapes, flashes,
  shakes, sound effects, colour looks, speed and a progress bar. The preview
  draws them with the same code as the export.
- **An editor for AI** — over MCP, Claude can do every edit above by itself and
  look at the finished frames (`edit_clip`, `view_clip`). See Settings → MCP.
- **Text overlays** — older clips' plain text boxes. They are drawn by the same
  rules in the editor and the export (bundled Inter, centred on their point,
  one box per line).
- **Speech cleanup** — besides the pauses, the editor can cut hesitations
  ("um", "uh", "éé", "hã") and stutters ("eu eu acho") the same way. Filler
  words that carry meaning ("tipo", "então", "like") are never cut by rule.
- **Sort and filter** — the clip grid sorts best-first, by score or in video
  order, and narrows to one kind of moment.
- **Music** — upload tracks to your library and put one under a clip (editor →
  Audio). It dips while words are spoken and comes back between them; the
  dips come from the word timings, so the preview plays exactly what the
  export mixes. Use music you have the rights to.
- **Montage** — join rendered clips into one video (crossfades or straight
  cuts), in the order you pick: a highlight reel or a "best of the stream".
- **Timeline for Premiere / Resolve** — each clip's menu downloads an FCP7
  XML timeline that points at the source file on your disk (pull either edge
  out as far as you like; cut pauses arrive as cuts) and an SRT that lines up
  with it.

`docs/competitor-research.md` compares ClipForge with OpusClip and other
clipping apps, from their public pages.

### What DEMO MODE changes

With no keys configured the app still runs the entire pipeline. Two stages fall
back to built-in engines, and the UI says so plainly rather than pretending:

- **Transcription** → derived from the audio's real silence map (so segment
  boundaries are genuine) with a scripted transcript laid over it.
- **Content analysis** → the built-in deterministic scorer, with no LLM pass.
  Titles, hooks and hashtags are still generated from the clip's own text.

Everything else — validation, audio, scenes, reframing, captions, rendering,
export — is real in demo mode too.

---

## Install

Pick whichever line describes your machine. Each one ends with ClipForge running
on http://localhost:3000 — no manual database setup, no secret to generate, no
config file to edit.

### Windows

Double-click **`setup.bat`**.

### macOS / Linux

```bash
./setup.sh
```

### Already have a terminal open anywhere

```bash
npm run setup
```

The installer checks Node, installs dependencies, finds or starts a PostgreSQL,
writes a `.env` with a freshly generated `AUTH_SECRET`, creates the schema, and
verifies ffmpeg. It asks before doing anything it cannot undo, and prints the
exact command to run for anything it cannot fix itself. Run it again any time —
it is idempotent and will not overwrite an existing `.env`.

Afterwards, start the app with **`start.bat`** (Windows), **`./start.sh`**
(macOS/Linux) or `npm run dev`. Create an account at `/signup` and upload a
video.

#### Options

```bash
npm run setup -- --yes        # never prompt; take the default at every step
npm run setup -- --start      # start the app as soon as setup finishes
npm run setup -- --no-start   # set up only, never start
npm run setup -- --docker     # use Docker, and fail if it does not work
npm run setup -- --native     # use a local install, even if Docker is present
```

If Docker is installed but unusable — the daemon stopped, Compose missing, or a
network that blocks the image registry — setup says so and continues with the
local install rather than stopping. `--docker` is treated as an instruction, so
that one fails instead of quietly doing something else.

### Docker

If you have Docker, this needs nothing else installed at all — not Node, not
PostgreSQL, not ffmpeg:

```bash
docker compose up
```

The image bundles ffmpeg with `libx264`, `aac` and `libass`, brings up
PostgreSQL alongside it, applies the schema on boot, and keeps uploads and
renders on a named volume so they survive a rebuild. To use real AI providers
instead of demo mode, put the keys in a `.env` next to `docker-compose.yml`:

```bash
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
DEEPGRAM_API_KEY=...
```

> For anything beyond local use, set `AUTH_SECRET` in that `.env` as well.
> Compose falls back to a well-known development value so a bare checkout still
> boots, and sessions signed with a known secret are forgeable.

### Umbrel

[`umbrel/`](umbrel/README.md) has the Umbrel package (instructions in Portuguese):
the app, the database, transcription and the language model all run on the
Umbrel. Its image lives in a registry on the Umbrel itself, not online.

### What the installer needs

Only Node.js 20+. It handles the rest.

When it gets to the database it tries the usual local credentials first, and if
none of them work it asks rather than giving up — offering to start PostgreSQL
in Docker, to take connection details for a server you already have (the
Windows and macOS installers make you choose a password, so this is the normal
case), or to wait while you install one. A wrong password just asks again.

- **PostgreSQL 14+** — setup will start or connect one for you
- **ffmpeg 5+**, with `libx264`, `aac` and `libass`

```bash
# Debian / Ubuntu
sudo apt-get install -y ffmpeg postgresql

# macOS
brew install ffmpeg postgresql

# Windows
winget install Gyan.FFmpeg PostgreSQL.PostgreSQL
```

`npm run doctor` re-checks all of it at any time and names what is missing.

<details>
<summary>Setting it up by hand</summary>

The installer does exactly this, and nothing else:

```bash
npm install
cp .env.example .env
# Set DATABASE_URL, and put `openssl rand -base64 48` into AUTH_SECRET.
npx prisma db push      # create the schema
npm run doctor          # check ffmpeg, database and providers
npm run dev             # http://localhost:3000
```

</details>

---

## Updating

```bash
npm run update
```

Or double-click **`update.bat`** (Windows) / run **`./update.sh`**. There is no
need to re-clone: `.env`, your videos and your clips are untracked and are
never touched.

It pulls, then runs only what the pull actually needs — dependencies when
`package.json` changed, a schema update when `prisma/` did, and nothing at all
when neither did. If you have uncommitted local edits it stops and shows you
them rather than deciding for you.

---

## Importing from YouTube

Paste a link on the **New project** screen. YouTube, Vimeo, TikTok, Twitch and
the other sites [yt-dlp](https://github.com/yt-dlp/yt-dlp) handles all work, as
does a link straight to a video file.

Platform links need yt-dlp on the machine:

```bash
pip install -U yt-dlp          # any platform
brew install yt-dlp            # macOS
winget install yt-dlp.yt-dlp   # Windows
```

Without it those links are refused with an explanation, and uploading a file
still works. `npm run doctor` says which you have.

The metadata is read before anything downloads, so a video longer than
`SOURCE_LIMIT_SEC` (when you set one) is refused in a second rather than after a gigabyte. Playlist links
import the one video, not the list, and the download is capped at 1080p —
the output is a vertical short, so 4K costs bandwidth for detail no viewer
sees. Import content you own or have the rights to use.

### Live-stream VODs (Twitch, Kick)

The **Live VOD** tab takes a past broadcast — `twitch.tv/videos/…` or
`kick.com/<channel>/videos/…` — and cuts it into either:

- **Shorts** (9:16, 15–90 s): the moments the audience reacted to. Chat surges,
  what chat typed (laughter, hype, "CLIP IT", in English, Portuguese and Spanish
  slang) and the streamer's loudness, each judged against the stream's own
  rolling normal. Chat's delay behind the stream is measured per VOD and taken
  out, so a clip opens on the setup, not on chat's reaction to it.
- **Long videos** (16:9, 5–60 min): whole stretches — a match, a react, a story.
  The stream is first cut into its *activities* (a react, a Minecraft session,
  a CS2 block, chatting): Twitch's chapters when there are any, and otherwise
  where the picture's look or the loudness changes for good over several
  minutes — which is how a Kick VOD, which has no chapters, gets them. Every
  activity gets its best stretch first, then the rest fill by score; "starting
  soon" and "ending" screens (a still picture, even with music) are never a
  video. "Auto" asks for about one per hour of stream. Without chat, stretches
  are ranked against each other by how often the streamer gets loud, rather
  than against a bar calibrated for chat.

Only the chat and a low-quality scan cover the whole broadcast; the moments are
then downloaded at full quality and joined, so an eight-hour VOD costs minutes
of download. With an AI model configured, each moment is judged (keep or drop,
where to cut, a title) with chat's own messages as evidence.

What a moment is found from, each against the stream's own normal and
weighted by what is on (a game leans on voice and picture, Just Chatting on
the room):

- chat volume and distinct chatters; what chat typed (laughter, hype, shock,
  fails, "clip it"); everyone typing the same thing; typed shouting (CAPS, "!!!");
- the streamer's loudness, and sudden shouts out of a quiet patch;
- the picture changing (a fight, a death screen, a switch to a browser);
- clips viewers made of the broadcast, when the platform lists them;
- after download, the streamer's own words around it ("clip that", "no way",
  "meu deus", "chat, did you see that");
- and against: alerts, bits, sub and raid trains, giveaway entries and
  commands, which are counted apart so a donation train is not a moment.

The project page lists every moment found and why, and any of them — or any
point you click on the chart — can be made into a clip. In the editor, a stream
clip is trimmed freely within the part of the broadcast downloaded around it
(90 s before, 60 s after), and the **Extend** buttons reach past that: the
missing part of the stream is fetched, transcribed and added, and the clip moves
onto it. Nothing else in the project shifts.

**Kick VODs since the 2026 id change.** Kick changed how VOD ids are made,
and yt-dlp's Kick extractor still calls the endpoint Kick retired — it answers
`HTTP Error 404` for new VODs (yt-dlp issues #17284/#17428; a fix is pending in
PR #17322). ClipForge ships that fix as a yt-dlp plugin
(`vendor/yt-dlp-plugins`, passed with `--plugin-dirs` for kick.com links only,
to a yt-dlp that has the option): it asks Kick's playback API, falls back to
the channel's video list, and goes through yt-dlp's browser impersonation —
so it works with the pip install and with the standalone `yt-dlp.exe` alike.
If even that fails, ClipForge reads Kick's current API itself — `POST web.kick.com/api/v1/stream/{id}/playback` for the HLS
playlist, the channel's video list for title, length and start time — and
downloads straight from the playlist with ffmpeg: whole segments for each
section, the scan copy in parallel pieces, and any ad segments spliced into
the playlist dropped before anything is timed, so chat stays in sync. Once a
yt-dlp with the fix is installed, it is used again first.

Kick sits behind Cloudflare and needs yt-dlp's browser impersonation:
`pip install -U "yt-dlp[default,curl-cffi]"`, or the standalone `yt-dlp.exe`,
which includes it. Settings → Server capabilities shows whether you have it.

---

## Running the AI locally

```bash
npm run setup:ai
```

On Windows, double-click **`setup-ai.bat`** instead: it does everything with
no questions (`--auto`). It reads the graphics card with `nvidia-smi`, and for
an NVIDIA card it fetches the CUDA build of whisper.cpp (falling back to the
CPU build if the driver is too old), picks the vision model and context
window that fit the card's memory whole — `qwen2.5vl:3b` with a 16k window on
an 8 GB card, `qwen2.5vl:7b` from 10 GB up — turns on Ollama's flash attention
and 8-bit context cache and restarts it, pulls the model, loads it and checks
that it sits 100% on the GPU (dropping to the smaller model if not), confirms
ffmpeg can encode with NVENC, and writes it all into `.env`. Safe to re-run.

Nothing leaves the machine, there are no API keys, and there is no per-clip
cost. Two independent halves — set up either, or both:

| Stage | Local backend | Download |
|---|---|---|
| Transcription, word timings | whisper.cpp + ggml weights | ~150–580 MB |
| Titles, hooks, hashtags, clip judgement | Ollama | several GB |

**Transcription** uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
with OpenAI's Whisper weights — the same model family behind most paid
transcription APIs, so this is not a downgrade. The setup script downloads a
prebuilt binary (Windows and Linux; on macOS use `brew install whisper-cpp`)
and lets you pick the model. `large-v3-turbo` is the default: near
best-in-class, quantised to under 600 MB, and fast enough on CPU.

**Titles, hooks and clip judgement** go through
[Ollama](https://ollama.com), which installs in one click and manages its own
model files. The provider constrains generation to a JSON schema, so a 7B
model returns the exact structure the pipeline parses instead of prose with
JSON somewhere inside it — that constraint is what makes a small local model
dependable enough to sit in a pipeline at all.

Both are optional and independently skippable. Anything not set up falls back
to the built-in engine, and `npm run doctor` says exactly which stage is
running on what — including whether Ollama is actually answering, since a
model named in `.env` is not the same as a model that is running.

To force local even when API keys are present:

```bash
AI_PROVIDER="ollama"
TRANSCRIPTION_PROVIDER="local"
```

### What this does not do

The clip-picking itself is not a trained model, locally or otherwise. Ranking
comes from the scoring engine in `src/ai/scoring.ts` — hook strength, emotion,
completeness, pacing and the rest, with configurable weights — and the LLM
refines and explains those scores rather than replacing them. Matching a
commercial tool's ranking exactly would take a labelled dataset of clips and
their real-world performance, which is the part no open model ships with.

---

## Architecture

```
Browser ──► Next.js route handlers ──► Services ──► Postgres
                                          │
                                          ├──► Storage   (local disk | S3)
                                          └──► Job queue (Postgres)
                                                   │
                                                   ▼
                                            Worker process
                                                   │
                              ┌────────────────────┼────────────────────┐
                              ▼                    ▼                    ▼
                        AI providers          ffmpeg              Storage
                    (LLM, transcription)   (probe, crop,
                                            captions, render)
```

```
src/
  app/                 Next.js routes — pages and API handlers only
    (auth)/            Sign in / sign up
    (app)/             The authenticated application shell
    api/               REST handlers; every one is thin
  components/          Design system primitives and layout chrome
  features/            Screen-level composition, grouped by domain
  services/            Business logic: jobs, video, transcription, highlight,
                       caption, rendering, notifications, usage
  ai/                  Scoring, segmentation, selection, metadata, providers
  video/               ffmpeg, saliency detection, reframe planning, rendering
  storage/             Storage contract + local and S3 drivers
  workers/             Queue runner and the processing pipeline
  lib/                 Auth, database, errors, validation, captions, utils
  types/               Shared domain types
```

Two rules keep this navigable:

1. **Route handlers contain no business logic.** They validate, authorise, call
   a service, and shape a response.
2. **Anything worth testing is pure.** Scoring, selection, caption operations
   and reframe planning take data and return data — no database, no ffmpeg, no
   React. That is why they have real tests.

### Swapping a provider

Every model-backed capability sits behind an interface in
`src/ai/providers/types.ts`. Adding a provider means writing one file and
registering it in `src/ai/registry.ts`. Nothing else changes — the pipeline,
the UI and the database are all unaware of which provider ran.

```ts
export interface AIProvider {
  readonly id: string;
  isConfigured(): boolean;
  analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]>;
  generateMetadata(req: MetadataRequest): Promise<MetadataResponse>;
}
```

The same applies to `TranscriptionProvider`, `StorageService` and
`SubjectDetector` — the last of which is where you would drop in a real face
detection model.

---

## Speed

Where the waiting goes, and what keeps it short:

- **A stream VOD's chat and scan copy download at the same time**, and the
  scan's sound and picture are read while the chat is still arriving.
- **The browser preview and the scene/loudness pass run alongside
  transcription** instead of before and after it.
- **The graphics card encodes** clips and the preview when it can
  (`RENDER_ENCODER=auto`: NVENC, AMF, Quick Sync or VideoToolbox, each tested
  on a few frames first; libx264 otherwise, and after any GPU failure).
  Settings → Media processing says which one is in use.
- **Ollama replies are streamed and only silence times out.** A slow machine
  used to lose every answer that took past `OLLAMA_TIMEOUT_MS`; now a call
  runs as long as words keep coming. The job log and Settings say where the
  model runs ("all on the GPU", "50% on the GPU") and how fast it writes —
  a model that does not fit in video memory is the usual cause of a slow run.
  `OLLAMA_MAX_CTX` (16384) caps the window so a 7B model stays on an 8 GB card.
- **The model steps aside for whisper.** Before a local whisper.cpp run the
  Ollama model is unloaded (`keep_alive: 0`), so a GPU build of whisper.cpp
  has the video memory; the model reloads in seconds afterwards.
- **Ollama keeps one context window and keeps the model loaded.** A change of
  `num_ctx` makes Ollama reload the model, so the window only grows
  (`OLLAMA_NUM_CTX` is the floor), and `OLLAMA_KEEP_ALIVE=30m` stops it
  unloading while a run transcribes.
- **whisper.cpp gets flash attention** (`-fa`) when its build has the flag and
  does not already default to it. `LOCAL_WHISPER_BEAM_SIZE=1` roughly halves
  CPU transcription time for a small accuracy cost; a `large-v3-turbo` model
  is several times faster than `large-v3` at nearly the same accuracy.
- **The AI watch has a time budget** (above).
- **The site stays responsive while a job runs.** The worker runs inside the
  web server by default, so the face detection is done in slices that let
  requests through, and ffmpeg, whisper and yt-dlp run below normal priority
  (whisper leaves one core free).
- **whisper.cpp skips what nobody says.** With a 1.7.6+ build and the Silero
  VAD model `setup:ai` downloads (`LOCAL_WHISPER_VAD_MODEL`), only the parts
  with speech are decoded; game audio, music and silence are skipped.
  Timestamps stay those of the original audio.
- **The judge scores, the picks get titles.** Judging the ~18 candidates asks
  for kind, factors and a reason only; the clips finally chosen get their
  title, hook, description and tags in one call afterwards — about half the
  output tokens, which is what a local model is slowest at. A stream moment
  the judge rejects is not given a title at all.
- **The shared brief goes first in every local prompt**, so Ollama reuses the
  work of reading it instead of reading it on every call.

On the judging side: the AI is shown three clips you kept and three you
deleted (most recent, with their titles and text) as examples of your taste,
it scores against anchored scales (what 0.2, 0.5 and 0.8 mean for hook,
payoff, self-containment and retention; score bands for stream moments) so a
small model spreads its scores instead of calling everything 0.8, and a clip
that opens on "so, um, então, tipo" starts at the sentence that matters — the
hook is scored on that sentence too.

Every job ends with a line saying where its time went — the biggest steps
(marked when they ran in parallel), and the AI's calls, time and tokens per
second. Analytics → *How good the suggestions are* measures the clips: of
those you rendered or deleted, the share you kept; the same for each
project's first five picks; and how far you usually move an edge, by month —
the numbers to watch after any change to the algorithm or the AI.

And on quality: VOD moments are fetched at the best rendition up to 1080p
(no size budget); clips are encoded at CRF 20 (or the GPU's equivalent) with
Lanczos scaling, 192 kb/s audio, and at 60 fps when the source is 60 fps
(`RENDER_FPS`); each clip's edges are set on the breath before its first word
and after its last (`src/ai/edges.ts`).

## How the interesting parts work

### Look

Black and white, on shadcn/ui's neutral theme (Geist type), in dark and light.
The only colour on screen is your video — and destructive red, so a delete
never depends on reading the label.

### Virality scoring

Every candidate window is scored on eighteen independent signals — hook,
clarity, context, emotion, surprise, information, storytelling, topic shift,
speech intensity, retention, payoff, self-containment, cleanliness, the
loudness of the action, **a quotable line** (one short sentence built like a
claim), **the back-and-forth** (speaker turns and answered questions;
neutral for a monologue), **a strong opinion**, and **visual pace** (cuts
per minute from scene detection). Each returns 0–1 and is combined with
configurable weights, which the detected format shifts (a podcast leans on
the back-and-forth, gameplay on visual pace).

The scorer is **fully deterministic**: the same input always produces the same
score, which is what makes it testable and what lets you see the effect of a
weight change. When an LLM is configured its judgement is *blended* with the
heuristic rather than replacing it, so a hallucinated 1.0 cannot override what
the text plainly says.

Every clip reports why it was picked ("Strong hook", "Clear payoff",
"Self-contained context"), derived from the same numbers.

### The AI's part

With a model configured, the AI does more than grade clips one at a time:

- **It reads the whole thing first.** Before any clip is cut, the model reads
  the whole transcript (as much as its context holds; a small local model gets
  the opening, the end and a sample of the middle) and writes a brief: what
  this is, who speaks, the topics, the tone, running jokes a clip may refer
  to, and the stretches not worth clipping (sponsor reads, intros). The brief —
  plus what it learned from your edits — travels with every later request, and
  is shown on the project page under **AI brief**. With Claude it sits behind a
  prompt-cache breakpoint, so twenty requests pay for it once.
- **It reads more at once when it can.** A 1M-token model reads half an hour
  of transcript per discovery request and proposes up to twelve clips; a 128k
  model fifteen minutes; a local model seven. The stream judge likewise reads
  four minutes around a moment instead of two and a half.

- **It sees.** For stream moments, models that take images (Claude, GPT-4o and
  later, Ollama vision models such as `qwen2.5vl` or `llava`) get three small
  frames — the build-up, the instant chat reacted, the reaction — so a death
  screen or a victory banner counts as evidence, not only the transcript.
  Text-only models get the same request without them.
- **It compares.** After the per-clip pass, the top twelve finalists are shown
  side by side and ordered. Ranking against each other is far more consistent
  than absolute marks; the order moves a quarter of the score, and the top
  pick says so ("Top AI pick").
- **It learns from you.** Rendering a clip, deleting one, or moving its edges
  is recorded. Once there are three of each, new projects lean toward the
  factor profile of what you keep (a few points of score, never more) and
  start/end where you tend to put them, on sentence edges. Videos, stream
  Shorts and stream long videos are learned separately. Settings → *Learned
  from your edits* shows what was learned and resets it.

- **It looks for what you ask.** "What to look for" in the project settings
  ("the moments he talks about his father", "every clutch round") is in the
  context of every AI pass — the brief, discovery, the judge, the ranking and
  the titles. Without a model, windows that use its words rank higher. "Names
  and terms" ("Gaules, CBLOL") is whisper's initial prompt, so transcription
  spells them that way, and titles use them.
- **Two levels, if you want.** `OLLAMA_FINAL_MODEL` names a stronger local
  model that only ranks the finalists and writes their titles; `OLLAMA_MODEL`
  stays the fast one that screens every candidate. If the strong one fails,
  the fast one takes over.
- **Per streamer.** On a stream, once a channel has eight verdicts of its own
  (kept or deleted clips), they count double next to everything else you
  decided — clipping several streamers, each gets their own lean.

- **The streamer's body.** When the stream has a facecam, how much it moves
  (jumping up, leaning in, hands on the head) is one more thermometer beside
  chat, voice and picture — full weight when the voice rises with it.
- **Less waiting on VODs.** Each downloaded section is transcribed while the
  others are still downloading.

Chat reactions also include **wholesome** (aww, <3, "que fofo") and
**rage** (malding, "surtou"), and a moment carries how long chat kept going
after its peak — a minute of chat is the moment of the stream, a two-second
blip is a notification sound.

Stream Shorts without the AI's boundaries end when the streamer's reaction
does: while their voice stays well above its normal level after the moment,
the end follows it (up to 25 s past the peak), then lands on a sentence end.

### Stream thermometers and the verdict line

Chat is one thermometer. A stream moment is read from all of these, per second:

- **Chat**: volume, distinct chatters, what they typed (laughter, hype, shock,
  fails, rage, wholesome, "clip it"), typing in unison, shouting in capitals —
  with alerts, raids and bot spam held apart.
- **Voice** (from the same scan audio, one pass): loudness against the
  streamer's own normal, sudden shouts, **brightness** (energy at 2–4 kHz: a
  scream) and **bursts** (loudness pulsing 3–8 times a second: laughter,
  cheering), plus how much is speech at all.
- **Screen**: how much the picture changes, and when the layout changes for
  good (a new game, a react).
- **The AI watching** (option "Let the AI watch the stream", on by default
  with a model that can see): it scrubs the whole VOD like a clipper, on
  contact sheets of 12 frames, told for each frame what the voice and chat
  were doing — and rates 0-10 how much it would stop there, with a tag ("death
  screen", "triple kill in kill feed", "streamer laughing"). One frame every
  15 s on a hosted model (≤1200 frames), every 30–45 s on a local one. It
  watches the stretches the other thermometers find lively first and stops
  at `AI_WATCH_BUDGET_MIN` (10 by default); what it did not watch counts as
  neutral, not dull.
- **Viewers**: clips viewers already made of the broadcast.

They are fused into one **verdict line**: each feeds a channel (crowd, voice,
screen, AI, viewers), a missing channel hands its weight to the others, and
where several rise at once the line is boosted (a laugh chat also laughs at,
that the AI also flags). Moments are the peaks of that line. Each moment keeps
what carried it ("chat 45%, voice 30%, AI watch 25%"), and the AI judge gets
every reading before its verdict. The project chart shows the verdict line,
chat alone, or what the AI saw.

### Ideal moments

Every good clip is one of a handful of shapes: a funny moment, a fail, a
clutch play, a rage, a shock, a wholesome beat, a hot take, a story with a
punchline, an insight, a debate, a reaction, a celebration. `src/ai/moment-kinds.ts`
writes each one down — what makes it work, how to spot it, how to frame it,
and what only looks like it (chat hype for a raid is not a clip).

- **The AI** gets that playbook in every prompt that finds, judges or ranks
  clips, and answers with the kind it saw; a moment that fits none scores low.
- **The stream algorithm** names each moment from its signals (what chat typed,
  how the streamer's voice moved, what was said) and frames a Short the way
  its kind needs — a story keeps its setup, a rage its aftermath — before the
  AI sees it. A clear kind nudges the score up; none nudges it down.
- **The editor** shows the kind on each clip, why it works and how it was
  framed, and *Ideal moments* on the project page explains all of them.

### Clip selection

Hundreds of high-scoring windows overlap each other. Selection uses maximal
marginal relevance: repeatedly take the best remaining candidate, penalised by
how much it overlaps in *time* and how similar it is in *content* to what is
already chosen. Candidates are rejected with a reason, not silently dropped.

### Auto-reframe

Turning 16:9 into 9:16 is not a centre crop. ClipForge samples small grayscale
frames straight out of ffmpeg (no image decoding library), builds a combined
detail-plus-motion energy map, finds the dominant region per frame, then:

1. resolves a target centre per frame (biased toward whoever is speaking, and
   toward the group centroid when everyone still fits),
2. smooths the path with a dead zone so the crop glides instead of twitching,
3. reduces it to keyframes,
4. compiles those into an animated ffmpeg `crop` expression.

There is an integration test that proves this works on rendered pixels: a
subject that moves across the source stays in frame, where a static crop loses
it entirely.

### Captions

Word-level timings drive everything. Cues are wrapped on word boundaries within
a character budget, then compiled to ASS — the only format that supports
per-word colour, karaoke timing, outlines and precise positioning. The browser
preview compiles the *same* config to CSS, so what the editor shows is what
ffmpeg burns in.

What keeps the two identical, measured pixel for pixel against libass:

- **The same font files.** The caption fonts (Inter, Montserrat, Anton; OFL)
  ship in `public/fonts/captions`: the browser loads them with `@font-face`
  and ffmpeg gets the same folder as `fontsdir`.
- **The same size.** libass sizes a font by its full height (winAscent +
  winDescent), the browser by its em: the same number drew Inter at 83% and
  Montserrat at 64% on export. The ASS size is divided by each font's ratio
  (`CAPTION_FONTS.emRatio`), the real weight (800, 900) is passed, and the
  preview spaces lines by that height as libass does.
- **The same wrapping** (`WrapStyle: 1`, end-of-line like the browser) and
  the same box (square, padded alike, no stroke inside it).
- **Karaoke by one rule** (`activeWord`): a word lights when it is spoken and
  stays lit through the pause after it. On export the pauses are counted as
  empty `\k` syllables, so the highlight does not run ahead of the voice, and
  the colours are set the way libass reads them (spoken = `\1c`). A cue
  without word timings — typed in the editor — gets them estimated, and
  editing a cue's text keeps its timings.

Captions and the auto zoom can be switched off for a whole project (the
processing options) and for each clip (the editor's Style and Frame tabs);
the editor preview draws the auto zoom exactly as the render does.

### The job system

Jobs live in Postgres and are claimed with `FOR UPDATE SKIP LOCKED`, so
multiple workers never collide. Each job:

- reports weighted progress computed from persisted step state,
- writes a heartbeat, so a crashed worker's job is reclaimed rather than stuck,
- checks for cancellation every two seconds, so Cancel feels immediate,
- keeps completed steps on retry, so a failure at rendering does not
  re-transcribe,
- is protected by a unique dedupe key, so double-clicking Start cannot queue
  two pipelines.

---

## Configuration

Only `DATABASE_URL` and `AUTH_SECRET` are required. See `.env.example` for the
full annotated list.

### Database

```bash
DATABASE_URL="postgresql://user:pass@localhost:5432/clipforge?schema=public"
npx prisma db push          # development
npx prisma migrate deploy   # production
```

### Storage

```bash
STORAGE_DRIVER="local"          # or "s3"
STORAGE_LOCAL_DIR="./storage"
```

For any S3-compatible service (AWS, Cloudflare R2, MinIO, Backblaze):

```bash
STORAGE_DRIVER="s3"
S3_ENDPOINT="https://<account>.r2.cloudflarestorage.com"
S3_BUCKET="clipforge"
S3_ACCESS_KEY_ID="..."
S3_SECRET_ACCESS_KEY="..."
```

Layout: `users/{userId}/projects/{projectId}/{videos,clips,renders,thumbnails}`.
Large files never touch the database. Browser access is via short-lived signed
URLs (HMAC for local, presigned for S3).

### AI providers

All optional. Leave blank for demo mode.

```bash
# Analysis — "auto" prefers Anthropic, then OpenAI, then the built-in engine
AI_PROVIDER="auto"
ANTHROPIC_API_KEY="sk-ant-..."
ANTHROPIC_TEXT_MODEL="claude-opus-5-5"   # any current Claude model
OPENAI_API_KEY="sk-..."

# Transcription — "auto" prefers Deepgram (it diarises natively)
TRANSCRIPTION_PROVIDER="auto"
DEEPGRAM_API_KEY="..."

# Or fully offline:
TRANSCRIPTION_PROVIDER="local"
LOCAL_WHISPER_PATH="/usr/local/bin/whisper-cli"
LOCAL_WHISPER_MODEL="/models/ggml-base.en.bin"
```

Keys are read only in `src/lib/env.ts`, which is `server-only` — importing it
from a client component is a build error.

The Anthropic provider uses the official SDK with structured outputs (the reply
is held to a JSON schema), low effort, and room for the model's thinking. On
`claude-opus-5-5`, `claude-opus-5`, `claude-sonnet-5-5` and `claude-fable-5-1`
against api.anthropic.com it also turns on **server-side fallbacks**: when the
model is overloaded, Anthropic answers from its fallback chain instead of
failing, so a busy hour does not drop a run to the built-in engine.

### ffmpeg and rendering

```bash
FFMPEG_PATH="ffmpeg"
FFPROBE_PATH="ffprobe"
RENDER_CONCURRENCY="2"        # keep <= CPU cores
RENDER_ENCODER="auto"         # GPU H.264 (nvenc / amf / qsv / videotoolbox) when it works, else libx264
RENDER_FPS="auto"             # 60 fps out for a 60 fps source, else 30
PREVIEW_CODEC="h264"          # or "vp9" for royalty-free WebM
UPLOAD_LIMIT_BYTES="0"        # optional guards; 0 = no limit (there are no plans)
SOURCE_LIMIT_SEC="0"
```

### Workers

```bash
WORKER_MODE="inline"     # runs inside the Next.js server — one command to run
WORKER_CONCURRENCY="2"
JOB_STALE_MS="120000"
```

For production, run the ffmpeg tier separately so it scales independently:

```bash
WORKER_MODE="external"
npm run build && npm start   # web
npm run worker               # worker, one or many
```

---

## Commands

```bash
npm run dev          # development server (worker included)
npm run build        # production build
npm start            # production server
npm run worker       # standalone worker (WORKER_MODE=external)
npm run update       # pull the latest version, keeping .env and your videos
npm run setup:ai     # run transcription and text generation locally, offline
npm run doctor       # check ffmpeg, database, storage and providers
npm run restart      # rebuild-safe restart of the production server (dev helper)
npm test             # full test suite
npm run typecheck    # TypeScript, no emit
npm run db:push      # sync the schema
npm run db:studio    # browse the database
```

---

## Testing

```bash
npm test
```

The suite covers the parts where being wrong is expensive:

- **Scoring** — determinism, factor bounds, ranking, weight handling, and that
  LLM hints blend rather than override.
- **Selection and segmentation** — duration contracts, boundary snapping,
  overlap and duplicate rejection, even timeline coverage on long sources.
- **Captions** — line wrapping, cue splitting, clip-relative rebasing,
  non-overlap, and the ASS colour/time encoding (where `&HAABBGGRR` with
  inverted alpha is easy to get backwards).
- **Timeline operations** — split, merge, move, insert and normalise, including
  that a split lands on a word boundary and never produces an empty half.
- **Reframe** — crop geometry, even dimensions, dead-zone smoothing, keyframe
  reduction, and interpolation.
- **ffmpeg integration** — real renders at every aspect ratio, burned-in
  captions, zoom, cancellation, and a **content assertion** that a moving
  subject stays in frame under auto-reframe where a static crop loses it.

- **Storage** — the destructive cases, on both drivers: a prefix can only match
  at a path boundary (so deleting project `p1` cannot take `p1extra`), a key
  cannot address or escape the storage root, a reader never observes a
  half-written object, and abandoned partial uploads are reclaimed.
- **API integration** — real HTTP against a running server: auth flows, session
  lifecycle, cross-account authorisation, upload rejection by magic bytes, SSRF
  refusal, pagination bounds, and that a new account gets an honest empty state
  rather than fabricated numbers.

Both integration suites skip themselves cleanly when their dependency is
absent — ffmpeg for rendering, a listening server for the API — so `npm test`
passes on a bare checkout. To run the API suite:

```bash
npm run build && npm start &   # or: npm run dev
npm test
```

---

## Deployment notes

- **Run the worker separately** (`WORKER_MODE=external`). Video encoding will
  otherwise compete with request handling for CPU.
- **Use object storage.** Local disk does not survive a container restart.
- **`RENDER_CONCURRENCY` ≤ CPU cores.** ffmpeg saturates whatever it is given.
- **Serverless platforms are a poor fit for the worker.** Renders routinely
  exceed function time limits; run it on a machine or container.
- **Back up Postgres.** It holds transcripts, scores and every edit — the
  expensive parts to recompute.

### Limits

ClipForge is a personal tool: there are no plans, monthly quotas or storage
caps. `UPLOAD_LIMIT_BYTES` and `SOURCE_LIMIT_SEC` are optional guards for a
small disk (0 = no limit, the default; `src/lib/limits.ts`). The
`MAX_UPLOAD_BYTES` / `MAX_VIDEO_DURATION_SEC` of older versions are ignored.

---

## Security

- Sessions are opaque random tokens; only a SHA-256 hash is stored, so a
  database leak does not hand out live sessions.
- Passwords use bcrypt at cost 12. Login runs a hash comparison even for
  unknown emails, so response timing does not reveal which emails exist.
- Uploads are validated by extension, declared type, **and magic bytes**, then
  by ffprobe — a `.mp4` that is not a video is rejected mid-transfer.
- URL import resolves the hostname and refuses private, loopback, link-local
  and carrier-grade-NAT addresses, re-checking on **every redirect hop**. This
  is what stops the feature becoming an SSRF pivot into cloud metadata.
- Storage keys are validated to stay inside the storage root; traversal is
  rejected.
- Cross-user access returns 404, never 403, so resource existence does not leak.
- Rate limits apply to auth, upload, job, render and AI endpoints.
- Every external binary call passes arguments as an array — never through a
  shell — so a filename cannot become a command.

---

## Known limitations

Stated plainly, because a README that oversells is worse than no README:

- **Speaker diarisation** is real only with Deepgram. With other providers,
  turns are inferred from pauses, and the UI labels them as inferred.
- **Subject detection** is saliency-based, not a face-detection model. It
  tracks the dominant moving, detailed region — which is the speaker in most
  talking-head footage, but it is not identity-aware. `SubjectDetector` is the
  interface to drop a real model into.
- **Platform URLs** (YouTube, TikTok, Instagram) are rejected by design. They
  do not serve direct files, and downloading from them would require breaching
  their terms.
- **Email notifications** have a setting but no transport wired up; in-app
  notifications are fully functional.
