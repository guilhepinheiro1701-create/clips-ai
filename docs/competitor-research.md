# Competitor research: OpusClip and other clipping apps

October 2026. This is what OpusClip, Vizard, Klap, Submagic, Descript,
Riverside, Captions.ai, CapCut, StreamLadder, Eklipse, Medal, Streamlabs and
Overwolf say they do, compared with ClipForge.

**How it was gathered**

- **REA.** `rea-agents` 6.7.0 passively inspected 14 public opus.pro pages
  (`inspect-web-page --include-accessibility-text`). The pages were opened in
  headless Chromium over CDP.
- **Three research agents.** They read public help centers, API references,
  app-store listings and reviews.

**What was not done**

- No login, paid account or private API.
- No bot protection was solved or bypassed. A Cloudflare Turnstile widget sat
  on the OpusClip pages and was left untouched.
- No code, text, fonts or assets were copied.

Every feature below is described in our own words and was built from scratch.
The method is in `.claude/skills/competitor-research`.

**Caveats on the claims.** Most of them are vendor marketing. Third-party
claims are marked (3P). Many "reviews" of stream tools are published by
Eklipse, which is itself a competitor.

## What the market does

### Finding the moments

- **OpusClip** has two clip-finding models:
  - **ClipBasic** works from the transcript only.
  - **ClipAnything** is multimodal: it uses objects, actions, on-screen text,
    laughter, cheering, sentiment and per-genre "narrative templates". It
    takes a **prompt in natural language** ("Just type your prompt. We will
    clip the right moments for you", from opus.pro/clipanything via REA).

  Sources: help.opus.pro clipanything-qa-2 and clipanything-qa-10.
- **OpusClip submission options.**
  - Genre: Auto, Podcast, Gaming, Comedy, and so on.
  - Clip length buckets: 0–30, 30–60, 60–90 and 90–180 s.
  - A **processing timeframe** (start and end).
  - Topic keywords.
  - Credits are charged per minute of the timeframe.

  Sources: help.opus.pro select-timeframe and select-clip-length.
- **Virality score**, 0–99, built from Hook, Flow, Value and Trend. Clips are
  sorted by score or by time and can be filtered by tag. Source:
  help.opus.pro virality-score.
- **Vizard** cuts about 13 clips per hour, each built as setup → insight →
  payoff. It scores hook, takeaway and flow. Source: Vizard Model v2 blog.
- **Klap** scores 0–100 on hook, emotional peak, clarity and pacing, and says
  to post clips scoring 80+ first. Source: klap.app viral-clip-generator.
- **Descript** asks for "topic, goal or criteria" in free text, plus a clip
  count and a length. Source: help.descript.com create-clips.
- **Stream clippers**
  - **Eklipse** fuses game-HUD recognition, voice-volume spikes and chat
    velocity, and offers per-category models. Source: eklipse.gg help.
  - **StreamLadder** ranks by chat and also takes "clip that" callouts.
  - **Twitch** launched first-party Auto Clips in May 2026, keyed on chat and
    emotion spikes (3P).

### Polishing

- **Speech cleanup** (OpusClip):
  - Fillers ("um", "uh", "you know") and stutters, with a checkbox per type.
  - Pauses, with a 0.5 s default threshold.
  - "Bad takes".

  Nothing is applied until the user approves, and filler detection is
  English-only. Submagic Smart Trim and Riverside "remove filler words" are
  similar. Source: help.opus.pro speech-cleanup.
- **Auto headline** (OpusClip) and **hook title** (Submagic): one line of hook
  text on screen over the first seconds of a clip. Source: help.opus.pro
  auto-headline.
- **Brand vocabulary** (OpusClip): proper nouns that correct the transcript.
  Source: help.opus.pro brand-vocabulary.
- **Other polishing features**
  - Animated caption templates.
  - Keyword highlight colour.
  - AI emojis.
  - Layouts: fill, fit, split, screenshare, and gameplay with the facecam on
    top.
  - B-roll.
  - Transitions.
  - Auto SFX.
  - Music.
  - Auto-censor.
  - XML export to Premiere and Resolve.
  - Scheduling and auto-posting.

## ClipForge before this round

These features already existed, under ClipForge's own names:

- Score with factor bars and a reason.
- Moment kinds (funny, fail, clutch…).
- Listwise AI ranking of the finalists.
- Per-user taste learned from kept and deleted clips.
- Karaoke captions with keyword highlight, matching between preview and export.
- Facecam, split and gameplay layouts.
- Auto zoom.
- Pause removal.
- A lead-in trim and breath-aligned edges.
- Chat reactions (laugh, hype, "clipa"/"clip it"), unique-chatter velocity and
  crowd consensus.
- Streamer callouts heard in the transcript.
- AI watching the stream.
- Titles, hooks and hashtags.

## Gaps, ranked for one creator running everything locally

| # | Gap | Seen at | Status |
|---|-----|---------|--------|
| 1 | Find moments from a request in your own words | OpusClip ClipAnything, Descript | **Built**: "What to look for" |
| 2 | Process only part of a long video | OpusClip timeframe | **Built**: "Timeframe" (only that part is transcribed) |
| 3 | Brand vocabulary for transcription and titles | OpusClip | **Built**: "Names and terms" → whisper `--prompt` |
| 4 | Cut hesitations and stutters | OpusClip, Submagic, Riverside | **Built**: editor → Remove pauses → hesitations / stutters (PT + EN) |
| 5 | Hook headline over the first seconds | OpusClip, Submagic | **Built**: "Headline" (an editable text overlay) |
| 6 | Sort by score or time, filter by kind | OpusClip, Eklipse | **Built**: clip grid toolbar |
| 7 | Strong model only for the last word | (our plan; Vizard's v1/v2 split is similar) | **Built**: `OLLAMA_FINAL_MODEL` |
| 8 | Taste per streamer | Eklipse per-category models | **Built**: per-channel feedback weight |
| 9 | Montage / compilation of the best clips | StreamLadder, Eklipse, Streamlabs | **Built**: "Montage" above the clip grid |
| 10 | HUD / kill-feed OCR for shooters | Eklipse, Streamlabs, Athenascope | Not yet: needs OCR and per-game regions; a generic kill-feed motion signal would count everyone's kills. The AI watch already reads victory/death screens |
| 11 | Music bed with ducking, auto SFX | OpusClip, Submagic | **Music built** (library, ducked under the words, same in preview and export); auto SFX not yet |
| 12 | XML/FCPXML export for Resolve/Premiere | OpusClip | **Built**: FCP7 XML timeline + matching SRT |
| 13 | B-roll from a local folder | Submagic, OpusClip | Not yet |
| 14 | The streamer's body as a signal | (our plan) | **Built**: facecam movement joins the voice channel |
| 15 | Less waiting on long VODs | (our plan) | **Built**: sections transcribed while the rest download |

Not planned:

- Dubbing and voice clones.
- Eye-contact correction.
- Auto-posting to social accounts. That needs each platform's OAuth app, and
  this is a personal, local tool.
