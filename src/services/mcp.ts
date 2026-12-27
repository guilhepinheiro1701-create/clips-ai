/**
 * ClipForge as an MCP server, for Claude (Desktop, Code) or another MCP
 * client: import a video from a link and process it, read its transcript,
 * make and render clips, teach the learning presets, and post rendered clips
 * to YouTube, TikTok and Instagram (src/social).
 *
 * Tools call the app's own HTTP API on 127.0.0.1, so they behave exactly as
 * the website does; that needs SINGLE_USER (the owner is every request).
 * Access is a bearer token made in Settings and stored only as a hash.
 */
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/db';
import { CHAMPION_EDIT } from '@/ai/champions';
import { DEFAULT_PROCESSING_OPTIONS } from '@/types';
import { ANALYTICS_TOOLS } from './mcp-analytics';
import { RIVAL_TOOLS } from './mcp-rivals';
import { REQUEST_TOOLS } from './mcp-requests';
import { EDITOR_TOOLS } from './mcp-editor';
import { call, num, obj, str, type RpcContext, type Tool } from './mcp-kit';
import { isReadProcedure } from '@/viewx/client';
import { queryViewx, setViewxGoals, simulateViewx, viewxGoals, viewxReport, viewxBestSplit, viewxClipper } from '@/viewx/service';
import type { Clipper } from '@/lib/viewx/clippers';

/** The step by step is for the owner's screen; a model only needs how things stand. */
const noGuides = (answer: unknown) => {
  const a = answer as { likes: Array<Record<string, unknown>> };
  return { ...a, likes: a.likes.map(({ guide: _, ...network }) => network) };
};

const TOKEN_KEY = 'mcpTokenHash';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function mcpEnabled(): Promise<boolean> {
  return Boolean(await prisma.appSetting.findUnique({ where: { key: TOKEN_KEY } }));
}

/** A new token, shown once; the old one stops working. */
export async function newMcpToken(): Promise<string> {
  const token = `cf_${randomBytes(32).toString('base64url')}`;
  await prisma.appSetting.upsert({ where: { key: TOKEN_KEY }, create: { key: TOKEN_KEY, value: hash(token) }, update: { value: hash(token) } });
  return token;
}

export async function revokeMcpToken(): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: TOKEN_KEY } });
}

export async function checkMcpToken(header: string | null): Promise<boolean> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return false;
  const row = await prisma.appSetting.findUnique({ where: { key: TOKEN_KEY } });
  if (!row) return false;
  const a = Buffer.from(hash(token));
  const b = Buffer.from(row.value);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Segments per get_transcript page (the route's own maximum). */
const TRANSCRIPT_PAGE = 500;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// --- Caption edits ---------------------------------------------------------

export interface CaptionCueLike {
  start: number;
  end: number;
  text: string;
  words?: Array<{ w: string; s: number; e: number; c?: number }>;
  emphasis?: number[];
}

/**
 * New text for some cues. Word timings (karaoke) survive when the word count
 * is unchanged; otherwise the cue keeps its span without per-word timing.
 */
export function applyCaptionEdits(cues: CaptionCueLike[], edits: Array<{ index: number; text: string }>): CaptionCueLike[] {
  const out = cues.map((c) => ({ ...c }));
  for (const e of edits) {
    const cue = out[Number(e.index)];
    if (!cue) throw new Error(`There is no caption ${e.index} (the clip has ${cues.length}).`);
    const text = String(e.text).trim();
    const words = text.split(/\s+/).filter(Boolean);
    if (cue.words && cue.words.length === words.length) {
      cue.words = cue.words.map((w, i) => ({ ...w, w: words[i]! }));
    } else {
      delete cue.words;
      delete cue.emphasis;
    }
    cue.text = text;
  }
  return out;
}

/**
 * How to pick and edit a clip that holds a stranger: what get_editing_guide
 * answers and the server instructions point to. Written for Claude cutting
 * through the MCP; the built-in AI follows the same ideas in its prompts.
 */
export const EDITING_GUIDE = `How to cut clips that travel (Shorts, Reels, TikTok)

Read the whole transcript first (get_transcript, every page), then pick.

Two questions come before every rule, and they throw out most weak clips. Ask them of the clip as a stranger would meet it in the feed, forgetting all you read in the transcript:
A. Would my mother watch this? She follows none of these people and does not care about the show. Money, family, food, work, faith, health, fear, a crime, a big laugh or a strange fact pass. A list of players, a price in a game, an inside joke or a channel talking about itself do not.
B. Would someone who does not know who is speaking watch at least half? If the only reason to stay is liking the person, no.
Two noes: do not make it, even to fill a quota. One no: find the version that passes (open on the subject instead of the person, choose another first line, put the missing fact in the title) or leave it. Say in one line why each clip you make passes both. A clip made for the campaign is not a reason: the campaign pays for views, and views come from strangers.
Then the first 5 seconds, because most people leave between second 4 and 6 (in our own curves, 104% watching at second 4 and 64% at second 6 on a clip that opened on "next look, guys"). Read only what is heard until second 5, about 12 to 15 words, plus the title on screen:
C. Is it understood what the clip is about? If not, move start_sec to the line that names the subject, or put the missing piece in the title.
D. Do those words make one want the next sentence? If not, open on the surprise, the accusation, the number or the question, and let the explanation follow.
create_clip and update_clip answer with first_5_seconds, the words heard until then: read them as a stranger and cut again until C and D are a yes. Only then arrange the rest: each sentence adds something, and the end closes what the opening promised.
Best openings, in this order: the speaker sums up what is coming before the details; a short question and its answer; an insult, an accusation or an order before its reason. If the clip's best line comes late, open on it and tell the story after.
Then name the feeling (anger, envy, fear, pride, desire, tenderness, second-hand shame, a belly laugh). None: leave the clip.
The title is written for that same stranger: the subject, and "the priest", "the electrician", "the detective" instead of a name the whole country does not know. "O eletricista cobrou 150 só pra olhar" (10x its channel's usual) needs nobody to know who tells it.

A clip is worth making only if all of this holds:
1. It stands alone. A stranger who never saw the rest of the video understands all of it: no "like I said", no unnamed "he", nothing that depends on what is on screen, unless the clip shows it (then show it: see the two panels below).
2. The first sentence is a hook, and the clip starts ON it. Three hooks work: a surprising fact, a bold or controversial claim, or the start of a story. If the speaker warms up first ("so, uh, as I was saying"), start after the warm-up, on the hook's first word.
3. It ends on the conclusion: the last sentence closes the thought (the punchline, the answer, the lesson). Never end mid-idea, and never run on past it.
4. 12 to 45 seconds. Try 30 or less first. Past 45 only when every sentence adds something new (money, a mystery, an explanation), up to 2 min 30.
5. Not an ad, a sponsor read, an intro, an outro or backstage talk.

One subject per account: a post is shown first to the people earlier videos brought, so a clip about something else dies there however good it is. Look at the account's best videos (list_video_analytics, sort views) and prefer their subject. Never post a moment that is already all over the network: duplicates are cut.

How many: 5 to 8 from a long video (2 to 4 under 20 minutes), each on a different subject. Score each 0-10 (hook strength + makes sense alone + would someone share it) and make the best first. Fewer good clips beat more weak ones: skip what fails a rule above.

For each clip:
- create_clip with start_sec on the hook's first word and end_sec just after the conclusion's last word (the transcript gives word times).
- title: 5 to 12 words, a headline: who (a name only if everybody knows it) or the subject + strong verb + what set it off, the best words held back, no lies. It stays on screen the whole clip.
- emphasis_words: 4 to 10 words or short phrases exactly as spoken that carry the point (the number, the name, the word that turns the argument). The captions paint them in the accent colour; numbers are always painted.
- Read the captions back (get_clip_captions). Fix only what the transcription misheard and the viewer will read: proper names, broken numbers, obvious mistakes (edit_clip_captions). When unsure, leave it.
- Edit it: get_edit_reference has the recipes. A talking head alone loses people after a few seconds; when the clip talks about something that can be shown (a player, a match, a place, a game), show it.
- render_clip, then submit_for_review with a title, a one-line caption and 2 to 5 hashtags per platform, written the way the top posts are (Post text, below).

The render already keeps the picture moving (a punch-in on sentence ends every few seconds, around the face) and loud for phones (-14 LUFS): you do not need to ask for that. Look at the clip before rendering (view_clip) and once more after changes: what reads well in a list of layers can cover a face on screen.

${CHAMPION_EDIT}`;

// --- Tools -----------------------------------------------------------------

const POLL_HELP =
  'poll: 2 to 4 options of at most 25 characters, about what the clip shows. The caption is the question, so it must ask one a stranger can answer after watching. Instagram puts a real poll on the Reel (it cannot be changed once out); TikTok and Facebook have none for apps, so ClipForge writes "Comenta aí: A ou B?" in the caption. An empty list takes it off.';

const EMPHASIS_SCHEMA = {
  type: 'array',
  items: { type: 'string' },
  description: '4 to 10 words or short phrases, exactly as spoken, that the captions paint in the accent colour (numbers always are).',
};
/** The emphasis words given to a tool, trimmed and capped as the clip API takes them; null when none. */
type SpokenCue = { start: number; text: string; words?: Array<{ w: string; s: number }> };

/** The words heard in a clip's first five seconds: what a stranger decides on. */
export function firstSeconds(cues: SpokenCue[], start: number, sec = 5): string {
  return cues
    .flatMap((c) => (c.words?.length ? c.words.filter((w) => w.s < start + sec).map((w) => w.w.trim()) : c.start < start + sec ? [c.text.trim()] : []))
    .filter(Boolean)
    .join(' ');
}

/** For the tools that set a clip's start. The clip is already saved, so a failed read only leaves the words out. */
async function opening(clip: { id: string; start: number }): Promise<{ first_5_seconds?: string }> {
  try {
    const { cues } = await call<{ cues: SpokenCue[] }>('GET', `/api/clips/${clip.id}/captions`);
    const heard = firstSeconds(cues, clip.start);
    return heard ? { first_5_seconds: heard } : {};
  } catch {
    return {};
  }
}

function emphasisOf(a: Record<string, unknown>): string[] | null {
  if (!Array.isArray(a.emphasis_words)) return null;
  const words = a.emphasis_words.map((w) => String(w).trim().slice(0, 60)).filter(Boolean).slice(0, 30);
  return words.length ? words : null;
}

type ProjectDto = { id: string; name: string; status: string; errorMessage?: string | null; clips?: Array<Record<string, unknown>>; video?: { durationSec?: number } | null };
/** GET /api/projects/:id answers { project, clips, ... }: the clips sit next to the project, not in it. */
type ProjectResponse = { project?: ProjectDto; clips?: Array<Record<string, unknown>> } & ProjectDto;
const clipsOf = (r: ProjectResponse) => r.clips ?? r.project?.clips ?? [];

export const TOOLS: Tool[] = [
  // The editor's own tools (mcp-editor.ts) come first: they are most of the work.
  ...EDITOR_TOOLS,
  // What the owner asked for through Lumi (src/agent).
  ...REQUEST_TOOLS,
  {
    name: 'get_editing_guide',
    description: 'How to pick and edit clips that hold a stranger: the rules to follow before calling create_clip. Read it once per session.',
    inputSchema: obj({}),
    run: async () => ({ guide: EDITING_GUIDE }),
  },
  {
    name: 'list_projects',
    description: 'List the ClipForge projects, newest first.',
    inputSchema: obj({}),
    run: async () => {
      const r = await call<{ items?: ProjectDto[]; projects?: ProjectDto[] }>('GET', '/api/projects?pageSize=50');
      return (r.items ?? r.projects ?? []).map((p) => ({ id: p.id, name: p.name, status: p.status }));
    },
  },
  {
    name: 'create_project_from_link',
    description:
      'Create a project from a video link (YouTube, Twitch VOD, Kick, TikTok...), download it and start the analysis. Returns at once; follow it with get_job_status.',
    inputSchema: obj(
      {
        url: str('Link to the video or stream VOD.'),
        name: str('Project name. Defaults to the video title.'),
        learning_preset: str('Optional learning preset id (list_learning_presets) to score and judge by.'),
        vod_mode: { type: 'string', enum: ['shorts', 'long'], description: 'For a stream VOD: vertical shorts or long horizontal cuts.' },
      },
      ['url'],
    ),
    run: async (a) => {
      const options = { ...DEFAULT_PROCESSING_OPTIONS, ...(a.learning_preset ? { learningPreset: String(a.learning_preset) } : {}) };
      const created = await call<{ project: { id: string } }>('POST', '/api/projects', {
        name: String(a.name || 'Imported video').slice(0, 120),
        options,
      });
      const id = created.project.id;
      // Downloading takes minutes: run it here, answer now.
      void call('POST', `/api/projects/${id}/import`, { url: a.url, ...(a.vod_mode ? { vodMode: a.vod_mode } : {}) })
        .then(() => call('POST', `/api/projects/${id}/process`, {}))
        .catch(async (err) => {
          // Nobody is waiting for this answer: leave it on the project, where get_job_status reads it.
          const message = (err as Error).message;
          console.warn('[mcp] import failed:', message);
          await prisma.project.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'FAILED', errorMessage: message.slice(0, 1000) } }).catch(() => {});
        });
      return { project_id: id, status: 'downloading, then processing' };
    },
  },
  {
    name: 'get_job_status',
    description: "A project's processing status, progress and latest log lines.",
    inputSchema: obj({ project_id: str('Project id.') }, ['project_id']),
    run: async (a) => {
      const [p, j] = await Promise.all([
        call<{ project?: ProjectDto } & ProjectDto>('GET', `/api/projects/${a.project_id}`),
        call<{ job: { status: string; progress: number; errorMessage?: string | null; logs?: Array<{ message: string }> } | null }>(
          'GET',
          `/api/projects/${a.project_id}/job`,
        ),
      ]);
      const project = p.project ?? p;
      return {
        project_status: project.status,
        ...(project.errorMessage ? { project_error: project.errorMessage } : {}),
        job: j.job ? { status: j.job.status, progress: Math.round(j.job.progress), error: j.job.errorMessage ?? null, log: (j.job.logs ?? []).slice(-8).map((l) => l.message) } : null,
      };
    },
  },
  {
    name: 'get_project',
    description: "A project's clips: id, title, start and end in seconds, score, and whether it was rendered.",
    inputSchema: obj({ project_id: str('Project id.') }, ['project_id']),
    run: async (a) => {
      const p = await call<ProjectResponse>('GET', `/api/projects/${a.project_id}`);
      const project = p.project ?? p;
      return {
        id: project.id,
        name: project.name,
        status: project.status,
        duration_sec: project.video?.durationSec ?? null,
        clips: clipsOf(p).map((c) => ({
          id: c.id,
          title: c.title,
          start: c.start,
          end: c.end,
          score: (c.score as { total?: number } | null)?.total ?? c.score,
          status: c.status,
        })),
      };
    },
  },
  {
    name: 'get_transcript',
    description: 'The transcript of a processed project with timestamps, one page at a time (500 lines per page; total_segments says how many there are).',
    inputSchema: obj({ project_id: str('Project id.'), page: num('Page, from 1.') }, ['project_id']),
    run: async (a) => {
      const page = Math.max(1, Number(a.page) || 1);
      const r = await call<{ segments: Array<{ start: number; end: number; text: string }>; total?: number; page?: number; pageSize?: number }>(
        'GET',
        `/api/projects/${a.project_id}/transcript?offset=${(page - 1) * TRANSCRIPT_PAGE}&limit=${TRANSCRIPT_PAGE}`,
      );
      return {
        page,
        total_segments: r.total ?? null,
        text: r.segments.map((s) => `[${clock(s.start)}–${clock(s.end)}] ${s.text}`).join('\n'),
      };
    },
  },
  {
    name: 'create_clip',
    description:
      'Make a clip of a project from start_sec to end_sec, with a title and the words its captions emphasise. Use it after reading the transcript to pick your own cuts (get_editing_guide says how). Answers with first_5_seconds, what is heard before most people decide to leave: if it does not say what the clip is about, move the start with update_clip. Framing, zooms, captions and the title are made for it; then edit it with edit_clip and look at it with view_clip. Works on a project that was only uploaded too (without captions until it is processed).',
    inputSchema: obj(
      {
        project_id: str('Project id.'),
        start_sec: num('Start, in seconds of the source: the first word of the hook.'),
        end_sec: num('End, in seconds of the source: just after the last word of the conclusion.'),
        title: str('Title for the clip. It is also drawn on screen for the whole clip, unless on_screen_title says otherwise.'),
        on_screen_title: { type: ['string', 'null'], description: 'Text on screen when it should differ from the title; *word* highlights a word; null for none.' },
        emphasis_words: EMPHASIS_SCHEMA,
      },
      ['project_id', 'start_sec', 'end_sec'],
    ),
    run: async (a) => {
      const start = Number(a.start_sec);
      const end = Number(a.end_sec);
      if (!(end > start)) throw new Error('end_sec must be after start_sec.');
      const emphasis = emphasisOf(a);
      const r = await call<{ clip: { id: string; start: number; end: number; title: string } }>('POST', `/api/projects/${a.project_id}/clips`, {
        start,
        end,
        ...(a.title ? { title: String(a.title).slice(0, 200) } : {}),
        ...(a.on_screen_title !== undefined ? { onScreenTitle: a.on_screen_title === null ? null : String(a.on_screen_title).slice(0, 300) } : {}),
        ...(emphasis ? { keywords: emphasis } : {}),
      });
      return { clip_id: r.clip.id, start: r.clip.start, end: r.clip.end, title: r.clip.title, ...(await opening(r.clip)) };
    },
  },
  {
    name: 'render_clip',
    description: 'Render a clip to MP4 (captions, framing, encoding).',
    inputSchema: obj({ clip_id: str('Clip id.') }, ['clip_id']),
    run: async (a) => call('POST', `/api/clips/${a.clip_id}/render`, {}),
  },
  {
    name: 'favorite_clip',
    description:
      'Star a clip (or unstar it with favorite false) so it shows on the Favoritos page, where the owner finds the clips picked for posting across all projects.',
    inputSchema: obj({ clip_id: str('Clip id.'), favorite: { type: 'boolean', description: 'true to star (default), false to unstar.' } }, ['clip_id']),
    run: async (a) => {
      await call('PATCH', `/api/clips/${a.clip_id}`, { favorite: a.favorite !== false });
      return { clip_id: a.clip_id, favorite: a.favorite !== false };
    },
  },
  {
    name: 'list_favorites',
    description: 'The starred clips from every project, newest first: id, project, title, length and render status.',
    inputSchema: obj({}),
    run: async () => {
      const r = await call<{ items: Array<Record<string, unknown>> }>('GET', '/api/clips?favorites=true&sort=favorited&pageSize=100');
      return r.items.map((c) => ({
        id: c.id,
        project: c.projectName,
        title: c.title,
        duration_sec: Math.round(Number(c.durationSec)),
        status: c.status,
      }));
    },
  },
  {
    name: 'list_learning_presets',
    description: 'The learning presets (Aprendizado): what each wants, its examples and its neurons (factor multipliers).',
    inputSchema: obj({}),
    run: async () => call('GET', '/api/learning'),
  },
  {
    name: 'get_learning_preset',
    description: 'One learning preset in full: summary, every factor neuron (value, learned value, set by hand) and its examples.',
    inputSchema: obj({ preset_id: str('Preset id.') }, ['preset_id']),
    run: async (a) => call('GET', `/api/learning/${a.preset_id}`),
  },
  {
    name: 'create_learning_preset',
    description: 'Create a learning preset.',
    inputSchema: obj({ name: str('Name.'), kind: { type: 'string', enum: ['shorts', 'long', 'any'] } }, ['name']),
    run: async (a) => call('POST', '/api/learning', { name: a.name, kind: a.kind ?? 'any' }),
  },
  {
    name: 'add_learning_example',
    description:
      'Teach a preset with an example: a link (a short, a clip or a long video) or a text, labelled "want" (results like this) or "avoid". Links are transcribed and rated in the background.',
    inputSchema: obj(
      { preset_id: str('Preset id.'), url: str('Link to a video.'), text: str('Text: a description, script or transcript.'), label: { type: 'string', enum: ['want', 'avoid'] } },
      ['preset_id'],
    ),
    run: async (a) => {
      if (!a.url && !a.text) throw new Error('Give a url or a text.');
      return call(
        'POST',
        `/api/learning/${a.preset_id}/examples`,
        a.url ? { type: 'url', url: a.url, label: a.label ?? 'want' } : { type: 'text', text: a.text, label: a.label ?? 'want' },
      );
    },
  },
  {
    name: 'set_neuron',
    description:
      'Set one factor neuron of a preset by hand: a multiplier from 0.25 to 2.5 on that factor\'s weight (1 = unchanged), or null to go back to the learned value.',
    inputSchema: obj(
      { preset_id: str('Preset id.'), factor: str('Factor key, e.g. hook, emotion, surprise, information.'), value: { type: ['number', 'null'] } },
      ['preset_id', 'factor', 'value'],
    ),
    run: async (a) => call('PATCH', `/api/learning/${a.preset_id}`, { overrides: { [String(a.factor)]: a.value ?? null } }),
  },
  {
    name: 'set_preset_params',
    description:
      'Set a preset\'s generation parameters, replacing the ones it has ({} clears them). Keys: clipMinSec, clipMaxSec, maxClips, minScore (0-95), ' +
      'zoomStrength (off|subtle|normal|strong), intensity (strict|balanced|broad), captions, headline; for long videos from a live: ' +
      'longMinMin, longMaxMin, longPerActivity (1-4), minActivityMin, skipOpening, skipClosing, skipBreaks.',
    inputSchema: obj({ preset_id: str('Preset id.'), params: { type: 'object', description: 'The parameters.' } }, ['preset_id', 'params']),
    run: async (a) => call('PATCH', `/api/learning/${a.preset_id}`, { params: a.params }),
  },
  {
    name: 'list_social_accounts',
    description:
      'The YouTube, TikTok and Instagram accounts connected in ClipForge (Settings > Social posting), and what each platform still restricts (unaudited apps post privately).',
    inputSchema: obj({}),
    run: async () => {
      const r = await call<{
        platforms: Array<{ id: string; label: string; notes: string[]; config: { ready: boolean } }>;
        accounts: Array<{ id: string; platform: string; name: string; handle: string | null; lastError: string | null }>;
      }>('GET', '/api/social');
      return {
        accounts: r.accounts.map((a) => ({ id: a.id, platform: a.platform, name: a.name, handle: a.handle, problem: a.lastError })),
        platforms: r.platforms.map((p) => ({ platform: p.id, label: p.label, app_configured: p.config.ready, notes: p.notes })),
      };
    },
  },
  {
    name: 'post_clip',
    description:
      'Post a rendered clip to YouTube Shorts, TikTok, Instagram Reels and/or Facebook Reels, now or at schedule_at. Each video can be posted only once per platform. ' +
      'Shared title/caption/hashtags apply to every platform unless per_platform overrides them. TikTok goes to everyone unless privacy says otherwise. ' +
      'Returns the queued posts; follow them with get_post_status. Only when the owner explicitly told you in chat to post this clip: otherwise submit_for_review and let the owner post from Revisão.',
    inputSchema: obj(
      {
        clip_id: str('Clip id (it must have a finished render).'),
        platforms: { type: 'array', items: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] }, description: 'Where to post.' },
        title: str('Title (YouTube title, max 100 characters; used as caption elsewhere when caption is empty).'),
        caption: str('Caption / description.'),
        hashtags: { type: 'array', items: { type: 'string' }, description: 'Hashtags, with or without #.' },
        privacy: str('public | unlisted | private (YouTube), public | private | friends | followers or a TikTok value such as SELF_ONLY. Instagram ignores it.'),
        per_platform: {
          type: 'object',
          description: 'Overrides per platform, e.g. { "tiktok": { "caption": "...", "privacy": "SELF_ONLY" }, "youtube": { "title": "...", "category_id": "20" } }.',
        },
        account_ids: { type: 'object', description: 'Optional account id per platform (list_social_accounts); default: the first account of that platform.' },
        schedule_at: str('Optional ISO 8601 time with offset, e.g. 2026-12-09T18:00:00-03:00. Omit to post now.'),
      },
      ['clip_id', 'platforms'],
    ),
    run: async (a) => {
      const platforms = (Array.isArray(a.platforms) ? a.platforms : [a.platforms]).map(String);
      if (!platforms.length) throw new Error('Name at least one platform.');
      const { accounts } = await call<{ accounts: Array<{ id: string; platform: string }> }>('GET', '/api/social');
      const chosen = (a.account_ids ?? {}) as Record<string, string>;
      const per = (a.per_platform ?? {}) as Record<string, Record<string, unknown>>;
      const targets = platforms.map((p) => {
        const accountId = chosen[p] ?? accounts.find((x) => x.platform === p)?.id;
        if (!accountId) throw new Error(`No ${p} account is connected. Connect one in ClipForge > Settings > Social posting.`);
        const o = per[p] ?? {};
        const tags = (o.hashtags ?? a.hashtags ?? []) as unknown[];
        return {
          accountId,
          title: String(o.title ?? a.title ?? ''),
          caption: String(o.caption ?? a.caption ?? ''),
          hashtags: tags.map(String),
          privacy: (o.privacy ?? a.privacy ?? null) as string | null,
          options: o.category_id ? { categoryId: String(o.category_id) } : {},
        };
      });
      const r = await call<{ posts: Array<Record<string, unknown>> }>('POST', '/api/social/posts', {
        clipId: a.clip_id,
        targets,
        ...(a.schedule_at ? { scheduleAt: String(a.schedule_at) } : {}),
      });
      return r.posts.map((p) => ({ post_id: p.id, platform: p.platform, account: p.accountName, status: p.status, scheduled_at: p.scheduledAt }));
    },
  },
  {
    name: 'submit_for_review',
    description:
      'Put a rendered clip in the owner\'s Revisão tab with the title, description and hashtags you propose for each platform (and an optional message). ' +
      'Submitting the same clip again updates the proposal and hands it back to the owner. This is how edited clips reach the owner; never post without their approval.',
    inputSchema: obj(
      {
        clip_id: str('Clip id (render it first with render_clip).'),
        texts: {
          type: 'object',
          description:
            'Write them as the top posts do (get_editing_guide, "Post text"): a friend\'s voice, one short line, 2 to 5 hashtags about the people and the subject; the campaign\'s tag goes first and into the YouTube title by itself. Per platform: { "youtube": { "title", "caption", "hashtags": [], "privacy": "public", "categoryId": "20" }, "tiktok": { "title", "caption", "hashtags": [] }, "instagram": { "caption", "hashtags": [] }, "facebook": { "caption", "hashtags": [] } }. Facebook Reels: 3 to 90 seconds, posted to the owner\'s Facebook Page. TikTok goes to everyone; never ask the owner who may see it. Any network but YouTube also takes "poll". ' + POLL_HELP,
        },
        message: str('Optional note to the owner about the clip or the fix you made.'),
      },
      ['clip_id'],
    ),
    run: async (a) => {
      const r = await call<{ item: { id: string; status: string } }>('POST', '/api/review', { clipId: a.clip_id, texts: a.texts ?? {}, message: a.message ?? null });
      return { review_id: r.item.id, status: r.item.status };
    },
  },
  {
    name: 'list_review_items',
    description:
      'The Revisão queue. status "fix_requested" lists the clips the owner sent back with notes for you to fix (the default); "pending" waits for the owner; ' +
      '"approved" are clips the owner approved for you to schedule (schedule_review_item); "open" is all three; "archived".',
    inputSchema: obj({ status: { type: 'string', enum: ['fix_requested', 'pending', 'approved', 'open', 'archived'] } }),
    run: async (a) => {
      const r = await call<{ items: Array<Record<string, unknown> & { notes: Array<Record<string, unknown>>; clip: Record<string, unknown> }> }>(
        'GET',
        `/api/review?status=${encodeURIComponent(String(a.status ?? 'fix_requested'))}`,
      );
      return r.items.map((i) => ({
        review_id: i.id,
        status: i.status,
        clip_id: i.clip.id,
        clip_title: i.clip.title,
        project_id: i.clip.projectId,
        open_notes: i.notes.filter((n) => n.status === 'open').map((n) => ({ note_id: n.id, at: n.atSec == null ? null : clock(Number(n.atSec)), at_sec: n.atSec, text: n.text })),
      }));
    },
  },
  {
    name: 'list_quick_responses',
    description:
      "The owner's quick responses: the fix notes they send most often, each a short title and the full note. They show what the owner keeps asking for, so avoid those problems before you submit_for_review.",
    inputSchema: obj({}),
    run: async () => (await call<{ notes: unknown[] }>('GET', '/api/review/quick-notes')).notes,
  },
  {
    name: 'get_review_item',
    description: 'One review item in full: the clip (start/end in the source), its latest render, the proposed texts, every note (open and resolved) and the posts per platform.',
    inputSchema: obj({ review_id: str('Review item id.') }, ['review_id']),
    run: async (a) => (await call<{ item: unknown }>('GET', `/api/review/${encodeURIComponent(String(a.review_id))}`)).item,
  },
  {
    name: 'save_social_handles',
    description:
      "Record creators' @ on each network in the owner's @ directory (Revisão suggests them while typing @, and «Copiar para as outras redes» swaps each @ for the same creator's @ on the target network). " +
      'The same creator usually has a different @ on YouTube, TikTok and Instagram: give each with the same name. Only handles you confirmed exist.',
    inputSchema: obj(
      {
        handles: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Creator name, the same on every network, e.g. "Aculturados".' },
              platform: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] },
              handle: { type: 'string', description: 'The @ on that network, with or without @.' },
            },
            required: ['name', 'platform', 'handle'],
          },
        },
      },
      ['handles'],
    ),
    run: async (a) => {
      const list = (Array.isArray(a.handles) ? a.handles : []) as Array<{ name: string; platform: string; handle: string }>;
      const saved = [];
      for (const h of list) {
        const r = await call<{ handle: { platform: string; handle: string; name: string } }>('POST', '/api/social/handles', {
          name: String(h.name),
          platform: String(h.platform),
          handle: String(h.handle),
        });
        saved.push(r.handle);
      }
      return saved.map((h) => ({ name: h.name, platform: h.platform, handle: `@${h.handle}` }));
    },
  },
  {
    name: 'get_posting_mode',
    description:
      'Who decides what gets posted. "manual": only the owner. "approved" (Regrado): ClipForge itself gives every clip approved in Revisão the next free time. "free" (Sem leis): every ready clip goes out, approved or not. Also the times of day, networks, what is queued by the mode (next), how many clips wait, and pace: how many posts a day each network takes now. held means that most of its last videos were hardly shown at all (under 60 views), the sign of an account posting more than the network accepts: schedule no more than pace.most a day there, even by hand, until a video passes 1,000. With "approved" or "free" on, do not schedule those clips yourself.',
    inputSchema: obj({}),
    run: () => call('GET', '/api/social/autopost'),
  },
  {
    name: 'get_self_likes',
    description:
      "Whether ClipForge likes the owner's own new posts, 2 minutes after they go out, on YouTube, Instagram and Facebook (TikTok gives apps no like): on or off, whether the login has the permission (granted), how many were liked, the last problem, and the same for the owner's other accounts (fans, up to 3 per network), which only the owner can connect in Settings, Curtidas.",
    inputSchema: obj({}),
    run: async () => noGuides(await call('GET', '/api/social/likes')),
  },
  {
    name: 'set_self_like',
    description:
      "Switch liking the owner's own new posts on or off on one network. Only when the owner asked for it. If granted is false afterwards, the owner must connect the account again in Settings, Curtidas.",
    inputSchema: obj({ platform: { type: 'string', enum: ['youtube', 'instagram', 'facebook'] }, on: { type: 'boolean' }, other_account: str('Id of one of the other accounts (fans in get_self_likes), instead of the one that posts.') }, ['platform', 'on']),
    run: async (a) => noGuides(await call('PUT', '/api/social/likes', { platform: a.platform, on: a.on, fan: a.other_account || undefined })),
  },
  {
    name: 'test_self_like',
    description: "Like the owner's newest post on one network right now, for real, and say whether it worked or why not. Only when the owner asked to like or to test it.",
    inputSchema: obj({ platform: { type: 'string', enum: ['youtube', 'instagram', 'facebook'] }, other_account: str('Id of one of the other accounts (fans in get_self_likes) to like from.') }, ['platform']),
    run: async (a) => noGuides(await call('POST', '/api/social/likes', { platform: a.platform, fan: a.other_account || undefined })),
  },
  {
    name: 'like_latest_posts',
    description: "Like the owner's newest posts on YouTube, Instagram and Facebook with every account that is switched on, a random pause between likes. Works in the background: get_self_likes shows the round's progress. Only when the owner asked for it.",
    inputSchema: obj({ count: { type: 'number', description: 'How many of the newest posts on each network, 1 to 20, default 10.' } }),
    run: (a) => call('POST', '/api/social/likes', { latest: a.count || 10 }),
  },
  {
    name: 'set_posting_mode',
    description:
      'Change the posting mode. It starts posting to the owner\'s real accounts by itself, so call it only when the owner explicitly asked for this mode. Changing anything plans the queue made by the mode again.',
    inputSchema: obj({
      mode: { type: 'string', enum: ['manual', 'approved', 'free'] },
      times: { type: 'array', items: { type: 'string' }, description: 'Times of day in Brasília, "HH:MM": one post per network at each.' },
      platforms: { type: 'array', items: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] } },
      min_score: { type: 'number', description: 'free: leave out unapproved clips scoring below this, 0 to 100.' },
      include_old: { type: 'boolean', description: 'free: also clips that were ready before.' },
      auto_render: { type: 'boolean', description: 'free: render new clips by itself.' },
    }),
    run: (a) => call('PUT', '/api/social/autopost', { mode: a.mode, times: a.times, platforms: a.platforms, minScore: a.min_score, includeOld: a.include_old, autoRender: a.auto_render }),
  },
  {
    name: 'schedule_review_item',
    description:
      'Schedule a clip the owner approved in Revisão (status "approved"), with the text the owner reviewed for each platform. ' +
      'You pick schedule_at: spread posts over the day, about 3 per campaign a day, and never two of the same campaign close together. ' +
      'platforms defaults to every connected platform that does not have the clip yet. Refused for items the owner has not approved.',
    inputSchema: obj(
      {
        review_id: str('Review item id (list_review_items with status "approved").'),
        schedule_at: str('ISO 8601 time with offset, e.g. 2026-12-09T18:00:00-03:00.'),
        platforms: { type: 'array', items: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] }, description: 'Optional; default: all that are left.' },
      },
      ['review_id', 'schedule_at'],
    ),
    run: async (a) => {
      const id = encodeURIComponent(String(a.review_id));
      const { item } = await call<{ item: { status: string } }>('GET', `/api/review/${id}`);
      if (item.status !== 'approved') throw new Error(`The owner has not approved this clip (status "${item.status}"). Only approved clips can be scheduled this way.`);
      const platforms = Array.isArray(a.platforms) && a.platforms.length ? a.platforms.map(String) : 'all';
      const r = await call<{ posts: Array<Record<string, unknown>> }>('POST', `/api/review/${id}/post`, { platforms, scheduleAt: String(a.schedule_at) });
      return r.posts.map((p) => ({ post_id: p.id, platform: p.platform, status: p.status, scheduled_at: p.scheduledAt }));
    },
  },
  {
    name: 'resolve_review_notes',
    description:
      'After fixing (update_clip, reframe_clip, edit_clip_captions, then render_clip), mark the owner\'s notes resolved with what you did. ' +
      'Without note_ids every open note is resolved. With no open note left the clip goes back to the owner for review.',
    inputSchema: obj(
      {
        review_id: str('Review item id.'),
        note_ids: { type: 'array', items: { type: 'string' }, description: 'Notes to resolve; omit for all open notes.' },
        resolution: str('What you changed, in the owner\'s language.'),
        message: str('Optional message shown on the item.'),
      },
      ['review_id', 'resolution'],
    ),
    run: async (a) => {
      const r = await call<{ item: { status: string } }>('POST', `/api/review/${encodeURIComponent(String(a.review_id))}/resolve`, {
        ...(Array.isArray(a.note_ids) ? { noteIds: a.note_ids.map(String) } : {}),
        resolution: String(a.resolution),
        ...(a.message !== undefined ? { message: String(a.message) } : {}),
      });
      return { status: r.item.status };
    },
  },
  {
    name: 'update_clip',
    description:
      'Re-cut a clip: new start and/or end in seconds of the source, a new title, and/or new emphasis words (which rebuilds its captions from the transcript, dropping caption edits). Render it again afterwards (render_clip).',
    inputSchema: obj(
      {
        clip_id: str('Clip id.'),
        start_sec: num('New start (source seconds).'),
        end_sec: num('New end (source seconds).'),
        title: str('New title.'),
        emphasis_words: EMPHASIS_SCHEMA,
      },
      ['clip_id'],
    ),
    run: async (a) => {
      const body: Record<string, unknown> = {};
      if (a.start_sec !== undefined) body.start = Number(a.start_sec);
      if (a.end_sec !== undefined) body.end = Number(a.end_sec);
      if (a.title) body.title = String(a.title).slice(0, 200);
      const emphasis = emphasisOf(a);
      if (emphasis) body.keywords = emphasis;
      if (!Object.keys(body).length) throw new Error('Give start_sec, end_sec, title or emphasis_words.');
      const r = await call<{ clip: { id: string; start: number; end: number; title: string } }>('PATCH', `/api/clips/${a.clip_id}`, body);
      // New emphasis shows only in captions built from the transcript again.
      if (emphasis) await call('DELETE', `/api/clips/${a.clip_id}/captions`);
      return { clip_id: r.clip.id, start: r.clip.start, end: r.clip.end, title: r.clip.title, ...(emphasis ? { emphasis_words: emphasis } : {}), ...(body.start !== undefined ? await opening(r.clip) : {}) };
    },
  },
  {
    name: 'reframe_clip',
    description:
      'Frame a clip again for vertical video: mode "auto" re-tracks faces and people; mode "manual" holds a fixed centre (center_x, center_y from 0 to 1 of the source frame). ' +
      'mode "keep" leaves the framing as it is. With any mode, "shots" frames stretches by hand on top of it, with a cut at each end: view "wide" shows the whole picture over a blurred copy of itself (a card, a scoreboard, several people), view "closed" with center_x holds one person, and "closed" alone takes a wide stretch away. Wide does not show in the react layout. Look with view_clip, then render again.',
    inputSchema: obj(
      {
        clip_id: str('Clip id.'),
        mode: { type: 'string', enum: ['auto', 'manual', 'keep'], description: 'Default: keep when shots are given, else auto.' },
        shots: {
          type: 'array',
          description: 'Stretches framed by hand, in clip seconds (0 = the clip\'s start in the source, before cuts and speed, as in edit_clip).',
          items: obj(
            {
              from: num('Start, clip seconds.'),
              to: num('End, clip seconds.'),
              view: { type: 'string', enum: ['wide', 'closed'] },
              center_x: num('Closed: horizontal centre to hold, 0-1 of the source frame.'),
              center_y: num('Closed: vertical centre, 0-1.'),
            },
            ['from', 'to', 'view'],
          ),
        },
        center_x: num('Manual: horizontal centre, 0-1.'), center_y: num('Manual: vertical centre, 0-1.'),
      },
      ['clip_id'],
    ),
    run: async (a) => {
      const shots = (Array.isArray(a.shots) ? (a.shots as Array<Record<string, unknown>>) : []).map((s) => ({
        from: Number(s.from),
        to: Number(s.to),
        view: s.view,
        ...(s.center_x !== undefined ? { centerX: Number(s.center_x) } : {}),
        ...(s.center_y !== undefined ? { centerY: Number(s.center_y) } : {}),
      }));
      const mode = a.mode ?? (shots.length ? 'keep' : 'auto');
      const manual = mode === 'manual';
      if (manual && (a.center_x === undefined || a.center_y === undefined)) throw new Error('Manual framing needs center_x and center_y.');
      await call('POST', `/api/clips/${a.clip_id}/reframe`, {
        mode,
        ...(manual ? { centerX: Number(a.center_x), centerY: Number(a.center_y) } : {}),
        ...(shots.length ? { shots } : {}),
      });
      return { clip_id: a.clip_id, reframed: mode, ...(shots.length ? { shots: shots.length } : {}) };
    },
  },
  {
    name: 'get_clip_captions',
    description: 'A clip\'s caption cues: index, start and end (seconds of the source) and text.',
    inputSchema: obj({ clip_id: str('Clip id.') }, ['clip_id']),
    run: async (a) => {
      const r = await call<{ cues: Array<{ start: number; end: number; text: string }> }>('GET', `/api/clips/${a.clip_id}/captions`);
      return r.cues.map((c, index) => ({ index, start: c.start, end: c.end, text: c.text }));
    },
  },
  {
    name: 'edit_clip_captions',
    description:
      'Correct caption text: a list of { index, text } from get_clip_captions. Word timings are kept when the word count stays the same. Render the clip again afterwards.',
    inputSchema: obj(
      { clip_id: str('Clip id.'), edits: { type: 'array', items: { type: 'object', properties: { index: { type: 'number' }, text: { type: 'string' } }, required: ['index', 'text'] } } },
      ['clip_id', 'edits'],
    ),
    run: async (a) => {
      const r = await call<{ cues: CaptionCueLike[] }>('GET', `/api/clips/${a.clip_id}/captions`);
      const cues = applyCaptionEdits(r.cues, (a.edits ?? []) as Array<{ index: number; text: string }>);
      await call('PUT', `/api/clips/${a.clip_id}/captions`, { cues });
      return { clip_id: a.clip_id, edited: (a.edits as unknown[]).length };
    },
  },
  {
    name: 'copy_scheduled_posts',
    description:
      'Put every clip that is scheduled on one platform but missing on another on that one too, with the same caption, hashtags and time ' +
      '(e.g. from "instagram" to "facebook" after the owner connects Facebook). Clips over the target\'s length limit (Facebook Reels: 90 s) are skipped. ' +
      'Only when the owner asked for it. dry_run lists what would be queued.',
    inputSchema: obj(
      {
        from: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] },
        to: { type: 'string', enum: ['youtube', 'tiktok', 'instagram', 'facebook'] },
        include_published: { type: 'boolean', description: 'Also copy clips already published on "from" (posted now on "to"). Default false.' },
        dry_run: { type: 'boolean' },
      },
      ['from', 'to'],
    ),
    run: (a) =>
      call('POST', '/api/social/posts/copy', { from: a.from, to: a.to, includePublished: a.include_published === true, dryRun: a.dry_run === true }),
  },
  {
    name: 'use_latest_render',
    description:
      'Make the posts of a clip that are already scheduled use its newest render. A scheduled post keeps the file it was approved with: ' +
      'after an edit and render_clip, wait for the render (get_job_status or list_clips) and call this. Text and times stay; the credit of the music is added to the caption. ' +
      'Only for changes the owner asked for.',
    inputSchema: obj({ clip_id: str('Clip id.') }, ['clip_id']),
    run: (a) => call('POST', '/api/social/posts/refresh', { clipId: a.clip_id }),
  },
  {
    name: 'get_post_status',
    description: 'The status of social posts: one post (post_id), every post of a clip (clip_id), or the latest 30. Shows the public link once published, or the error.',
    inputSchema: obj({ post_id: str('Post id.'), clip_id: str('Clip id.') }),
    run: async (a) => {
      const posts = a.post_id
        ? [(await call<{ post: Record<string, unknown> }>('GET', `/api/social/posts/${encodeURIComponent(String(a.post_id))}`)).post]
        : (await call<{ posts: Array<Record<string, unknown>> }>('GET', `/api/social/posts?${a.clip_id ? `clipId=${encodeURIComponent(String(a.clip_id))}&` : ''}limit=30`)).posts;
      return posts.map((p) => ({
        post_id: p.id,
        clip_id: p.clipId,
        platform: p.platform,
        account: p.accountName,
        status: p.status,
        scheduled_at: p.scheduledAt,
        published_at: p.publishedAt,
        url: p.url,
        error: p.error,
      }));
    },
  },
  // --- Metrics and the owner's overview ----------------------------------------
  ...ANALYTICS_TOOLS,
  ...RIVAL_TOOLS,
  {
    name: 'get_metrics',
    description:
      "Views over the last N days: total, change against the N days before, per day, per channel (TikTok, Instagram, YouTube, Kwai...) and posts. From the owner's Viewx account (every platform, Kwai too) and ClipForge's own posts. For likes, watch time, retention and the rest use list_video_analytics. Use it to see what is working before choosing the next clips.",
    inputSchema: obj({ days: num('Window in days; 0 = everything. Default 30.') }),
    run: async (a) => {
      const days = a.days === undefined ? 30 : Math.max(0, Number(a.days) || 0);
      const { metrics: m } = await call<{ metrics: Record<string, unknown> & { top: unknown[]; daily: unknown[] } }>('GET', `/api/metrics?days=${days}`);
      return { ...m, top: m.top.slice(0, 10), daily: m.daily };
    },
  },
  {
    name: 'list_top_videos',
    description:
      "The owner's videos with the most views, across platforms, with title (when ClipForge posted it), link, campaign and clip id. Filter by platform and window. Study the winners: what they open with, their length, their topic.",
    inputSchema: obj({
      days: num('Posted in the last N days; 0 = any time. Default 30.'),
      platform: str('tiktok, instagram, youtube, kwai, facebook... Default all.'),
      limit: num('How many, default 15, at most 50.'),
    }),
    run: async (a) => {
      const days = a.days === undefined ? 30 : Math.max(0, Number(a.days) || 0);
      const { metrics: m } = await call<{ metrics: { top: Array<{ platform: string }> } }>('GET', `/api/metrics?days=${days}`);
      const want = a.platform ? String(a.platform).toLowerCase() : null;
      return m.top.filter((v) => !want || v.platform === want).slice(0, Math.min(50, Math.max(1, Number(a.limit) || 15)));
    },
  },
  {
    name: 'get_dashboard',
    description:
      'The state of ClipForge at a glance: projects (processing, ready, failed), clips and renders, jobs running now, the review queue (waiting for the owner, waiting for fixes, approved) and posts scheduled or failed.',
    inputSchema: obj({}),
    run: async () => {
      const [d, review, posts] = await Promise.all([
        call<{ stats: Record<string, unknown>; activeJobs?: unknown[] }>('GET', '/api/dashboard'),
        call<{ items: Array<{ status: string }> }>('GET', '/api/review?status=open'),
        call<{ counts: Record<string, number>; posts: Array<{ status: string }> }>('GET', '/api/social/posts?limit=200'),
      ]);
      const by = <T,>(list: T[], key: (t: T) => string) => list.reduce<Record<string, number>>((m, t) => ((m[key(t)] = (m[key(t)] ?? 0) + 1), m), {});
      return {
        stats: d.stats,
        active_jobs: d.activeJobs ?? [],
        review: by(review.items, (i) => i.status),
        posts: posts.counts,
        failed_posts: posts.posts.filter((p) => p.status === 'failed').slice(0, 10),
      };
    },
  },
  {
    name: 'retry_post',
    description:
      'Queue a failed or cancelled post again, now or at schedule_at, with its own caption. When several failed, spread them out rather than posting all at once. Only when the owner asked for it.',
    inputSchema: obj({ post_id: str('Post id.'), schedule_at: str('Optional ISO 8601 time with offset, e.g. 2026-12-09T18:00:00-03:00. Omit for now.') }, ['post_id']),
    run: async (a) => {
      const { post } = await call<{ post: Record<string, unknown> }>('PATCH', `/api/social/posts/${encodeURIComponent(String(a.post_id))}`, {
        action: 'retry',
        ...(a.schedule_at ? { scheduleAt: String(a.schedule_at) } : {}),
      });
      return { post_id: post.id, platform: post.platform, status: post.status, scheduled_at: post.scheduledAt };
    },
  },
  {
    name: 'update_post',
    description:
      "Change a post that has not gone out yet: title, caption, hashtags, time, or several at once. What you leave out stays. Use it to fix wrong words or to move a post; look at the clip first (view_clip) when the words may not match the video. Only when the owner asked for it.",
    inputSchema: obj({
      post_id: str('Post id, from list_posts with status "scheduled".'), title: str('New title.'), caption: str('New caption, whole. A music credit it needs is kept by itself.'),
      hashtags: { type: 'array', items: { type: 'string' }, description: 'New hashtags, all of them, without #.' },
      poll: { type: 'array', items: { type: 'string' }, description: POLL_HELP },
      schedule_at: str('New ISO 8601 time with offset, e.g. 2026-12-09T18:00:00-03:00.'),
    }, ['post_id']),
    run: async (a) => {
      const { post } = await call<{ post: Record<string, unknown> }>('PATCH', `/api/social/posts/${encodeURIComponent(String(a.post_id))}`, {
        action: 'edit',
        ...(a.title !== undefined ? { title: String(a.title) } : {}),
        ...(a.caption !== undefined ? { caption: String(a.caption) } : {}),
        ...(Array.isArray(a.hashtags) ? { hashtags: a.hashtags.map((h) => String(h).replace(/^#+/, '')) } : {}),
        ...(Array.isArray(a.poll) ? { poll: a.poll.map(String) } : {}),
        ...(a.schedule_at ? { scheduleAt: String(a.schedule_at) } : {}),
      });
      return { post_id: post.id, platform: post.platform, status: post.status, title: post.title, caption: post.caption, hashtags: post.hashtags, poll: post.poll, scheduled_at: post.scheduledAt };
    },
  },
  {
    name: 'cancel_post',
    description: 'Cancel a post that has not gone out yet. It stays in the history and retry_post can queue it again. Only when the owner asked for it.',
    inputSchema: obj({ post_id: str('Post id.') }, ['post_id']),
    run: async (a) => {
      const { post } = await call<{ post: Record<string, unknown> }>('PATCH', `/api/social/posts/${encodeURIComponent(String(a.post_id))}`, { action: 'cancel' });
      return { post_id: post.id, platform: post.platform, status: post.status };
    },
  },
  {
    name: 'list_posts',
    description: 'Social posts, newest first (for status scheduled: the next to go out first), with platform, status, schedule, link, views and error. Filter by status (scheduled, posting, processing, published, failed, cancelled) and platform.',
    inputSchema: obj({ status: str('Only this status.'), platform: str('Only this platform.'), limit: num('How many, default 30, at most 200.') }),
    run: async (a) => {
      const { posts } = await call<{ posts: Array<Record<string, unknown>> }>('GET', '/api/social/posts?limit=200');
      const wanted = (v: unknown) => (v ? String(v).trim().toLowerCase() : '');
      const [status, platform] = [wanted(a.status), wanted(a.platform)];
      return posts
        .filter((p) => (!status || p.status === status) && (!platform || p.platform === platform))
        .sort((x, y) => (status === 'scheduled' ? String(x.scheduledAt).localeCompare(String(y.scheduledAt)) : 0))
        .slice(0, Math.min(200, Math.max(1, Number(a.limit) || 30)))
        .map((p) => ({
          post_id: p.id, clip_id: p.clipId, clip_title: p.clipTitle, platform: p.platform, status: p.status, title: p.title, caption: p.caption, hashtags: p.hashtags,
          scheduled_at: p.scheduledAt, published_at: p.publishedAt, url: p.url, views: p.views ?? null, error: p.error,
          ...((p.poll as string[] | undefined)?.length ? { poll: p.poll, poll_live: p.pollLive } : {}),
        }));
    },
  },
  {
    name: 'list_clips',
    description: 'Clips, of one project or across all, best score first (or newest, longest, favourites). Filter by status (DRAFT, READY, RENDERING, RENDERED, FAILED).',
    inputSchema: obj({
      project_id: str('Only this project.'),
      status: str('Only this status. Default all.'),
      sort: { type: 'string', enum: ['score', 'recent', 'duration', 'favorited'], description: 'Default score.' },
      limit: num('How many, default 20, at most 100.'),
    }),
    run: async (a) => {
      const q = new URLSearchParams({ pageSize: String(Math.min(100, Math.max(1, Number(a.limit) || 20))), sort: String(a.sort ?? 'score') });
      if (a.project_id) q.set('projectId', String(a.project_id));
      if (a.status) q.set('status', String(a.status).toUpperCase());
      const r = await call<{ items: Array<Record<string, unknown>> }>('GET', `/api/clips?${q}`);
      return r.items.map((c) => ({ id: c.id, project_id: c.projectId, title: c.title, status: c.status, start: c.start, end: c.end, score: (c.score as { total?: number } | null)?.total ?? null, favorite: Boolean(c.favoritedAt) }));
    },
  },
  // --- Viewx championships (src/viewx) -------------------------------------
  {
    name: 'viewx_sync',
    description:
      "Read the owner's Viewx account now (campaigns, leaderboards, balance, statement, daily views, positions, posts) and keep the snapshot. It also runs by itself every few hours; call it when fresh numbers matter.",
    inputSchema: obj({}),
    run: async () => (await call<{ sync: unknown }>('POST', '/api/viewx/sync')).sync,
  },
  {
    name: 'viewx_overview',
    description:
      "The owner's Viewx account from the latest snapshot: balance (available, incoming, paid), recent earnings and withdrawals, current position and prize in each joined campaign, views in the last 7 and 30 days, and the sync status.",
    inputSchema: obj({}),
    run: async () => {
      const r = await viewxReport({ horizonDays: 30 });
      const a = r.data?.account;
      const days = a?.viewsByDay ?? [];
      const sum = (n: number) => days.slice(-n).reduce((s, d) => s + d.views, 0);
      return {
        status: r.status,
        taken_at: r.takenAt,
        user: a?.user ?? null,
        balance: a?.balance ?? null,
        views_last_7_days: sum(7),
        views_last_30_days: sum(30),
        positions: (r.forecast?.campaigns ?? []).map((c) => ({ campaign: c.name, slug: c.slug, position: c.position, views: c.views, prize_now: c.prizeNow, days_left: c.daysLeft })),
        earnings: (a?.earnings ?? []).slice(0, 30),
        withdrawals: (a?.withdrawals ?? []).slice(0, 10),
        connected_accounts: a?.connectedAccounts ?? [],
      };
    },
  },
  {
    name: 'viewx_campaigns',
    description:
      'Viewx campaigns from the latest snapshot: payout model (LEADERBOARD prizes per position, or CPM pay per 1000 views), dates, platforms, required hashtags and mentions, participants, and whether the owner joined.',
    inputSchema: obj({ joined_only: { type: 'boolean', description: 'Only campaigns the owner takes part in.' } }),
    run: async (a) => {
      const r = await viewxReport({ horizonDays: 30 });
      return (r.data?.campaigns ?? [])
        .filter((c) => !a.joined_only || c.joined)
        .map((c) => ({
          slug: c.slug,
          name: c.name,
          image: c.image,
          joined: c.joined,
          status: c.status,
          model: c.model,
          start: c.startDate,
          end: c.periodEnd ?? c.endDate,
          prizes: c.prizes,
          cpm: c.cpm,
          platforms: c.platforms,
          hashtags: c.hashtags,
          mentions: c.mentions,
          participants: c.participantCount,
          active_posters: c.activePosterCount,
          url: `https://viewx.com.br/campanhas/${c.slug}`,
        }));
    },
  },
  {
    name: 'viewx_campaign_ranking',
    description:
      "One campaign's leaderboard from the latest snapshot (top 100: position, clipper, views, views gained, posts), the owner's own row, and the forecast for it: pace, projected final views, position and prize (low/base/high), and the views still needed for the next paid position.",
    inputSchema: obj({ slug: str('Campaign slug (viewx_campaigns).'), limit: num('Rows to return, default 20.') }, ['slug']),
    run: async (a) => {
      const r = await viewxReport({ horizonDays: 365 });
      const c = r.data?.campaigns.find((x) => x.slug === a.slug || x.id === a.slug);
      if (!c) throw new Error(`No Viewx campaign "${String(a.slug)}" in the latest snapshot. Try viewx_campaigns or viewx_sync.`);
      const board = r.data?.boards[c.id];
      return {
        campaign: { slug: c.slug, name: c.name, model: c.model, end: c.periodEnd ?? c.endDate, prizes: c.prizes },
        me: board?.me ?? null,
        outlook: r.forecast?.campaigns.find((o) => o.campaignId === c.id) ?? null,
        rows: (board?.rows ?? []).slice(0, Math.min(100, Math.max(1, Number(a.limit) || 20))),
      };
    },
  },
  {
    name: 'viewx_my_posts',
    description: "The owner's posts sent to Viewx campaigns (latest snapshot): platform, link, review status and counted views, best first.",
    inputSchema: obj({ slug: str('Only this campaign (slug).'), limit: num('Default 30.') }),
    run: async (a) => {
      const r = await viewxReport({ horizonDays: 30 });
      const byId = new Map((r.data?.campaigns ?? []).map((c) => [c.id, c]));
      return (r.data?.account?.submissions ?? [])
        .filter((s) => !a.slug || byId.get(s.campaignId ?? '')?.slug === a.slug)
        .sort((x, y) => y.views - x.views)
        .slice(0, Math.max(1, Number(a.limit) || 30))
        .map((s) => ({ ...s, campaign: byId.get(s.campaignId ?? '')?.name ?? null }));
    },
  },
  {
    name: 'viewx_forecast',
    description:
      'Forecast for the next N days: daily views (low/base/high), projected leaderboard position and prize per campaign, revenue expected inside the window, and profit after a monthly cost. Use it to decide which campaign deserves the next clips.',
    inputSchema: obj({ days: num('Window in days, 1-365. Default 30.'), monthly_cost: num('Costs per month in BRL (electricity, AI...), taken off as profit. Default 0.') }),
    run: async (a) => {
      const r = await viewxReport({ horizonDays: Number(a.days) || 30, monthlyCost: Number(a.monthly_cost) || 0 });
      if (!r.forecast) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      const f = r.forecast;
      return {
        window: { from: f.from, to: f.to, days: f.horizonDays },
        views_total: f.viewsTotal,
        revenue: f.revenue,
        cost: f.cost,
        profit: f.profit,
        recent_brl_per_day: f.recentPerDay,
        campaigns: f.campaigns,
        daily_views: f.views.filter((d) => d.views === null),
        notes: f.notes,
      };
    },
  },
  {
    name: 'viewx_advice',
    description:
      'For every Viewx campaign still running: whether to join, stay in, leave or skip it, the BRL expected at the owner\'s pace, BRL per 1000 views, the views a day the last paid place needs, and the reasons. Best first. Use it to pick where the next clips go.',
    inputSchema: obj({}),
    run: async () => {
      const r = await viewxReport({ horizonDays: 30 });
      if (!r.insights) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      return { my_averages: r.insights.stats, campaigns: r.insights.advice.map((c) => ({ ...c, image: r.data?.campaigns.find((x) => x.id === c.campaignId)?.image ?? null })) };
    },
  },
  {
    name: 'viewx_join',
    description:
      'Enter a Viewx campaign for the owner and put their approved accounts in it. Only when the owner asked to enter this campaign. The answer has the link to its rules: read them (hashtags, tags, which episodes count, what is forbidden) before clipping, and tell the owner what they must do themselves.',
    inputSchema: obj({ slug: str('Campaign slug (viewx_campaigns).') }, ['slug']),
    run: async (a) => call('POST', '/api/viewx/campaign', { slug: a.slug, action: 'join' }),
  },
  {
    name: 'viewx_leave',
    description:
      "Leave a Viewx campaign: the owner's views stop counting there. Only when the owner agreed to leave this one by name. They can enter again while it is open.",
    inputSchema: obj({ slug: str('Campaign slug (viewx_campaigns).') }, ['slug']),
    run: async (a) => call('POST', '/api/viewx/campaign', { slug: a.slug, action: 'leave' }),
  },
  {
    name: 'viewx_gains',
    description:
      'Views gained over the last N days: the account (total, per day, per platform) and, per campaign, every clipper on the leaderboard sorted by views gained, the owner marked. Shows who is growing fastest right now.',
    inputSchema: obj({ days: num('How many days back, 1-365. Default 7.'), campaign: str('Only this campaign (slug or id). Default all.'), limit: num('Rows per campaign, default 15.') }),
    run: async (a) => {
      const r = await viewxReport({ horizonDays: 30, gainDays: Number(a.days) || 7 });
      if (!r.insights || !r.data) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      const want = a.campaign ? String(a.campaign) : null;
      const byId = new Map(r.data.campaigns.map((c) => [c.id, c]));
      const limit = Math.max(1, Number(a.limit) || 15);
      return {
        days: r.insights.gains.days,
        account: r.insights.gains.account,
        campaigns: r.insights.gains.campaigns
          .filter((g) => !want || g.campaignId === want || byId.get(g.campaignId)?.slug === want)
          .map((g) => ({ ...g, name: byId.get(g.campaignId)?.name ?? null, slug: byId.get(g.campaignId)?.slug ?? null, rows: g.rows.slice(0, limit) })),
      };
    },
  },
  {
    name: 'viewx_simulate',
    description:
      'Simulate: if the owner brings N views a day (spread evenly over the chosen campaigns) for D days, where each campaign ends, what it pays inside the window and later, and the views a day each paid position needs. Tip: views a day = clips a day x views per clip (viewx_advice gives the averages).',
    inputSchema: obj(
      {
        views_per_day: num('Total views a day.'),
        days: num('Days to simulate, 1-365.'),
        campaigns: { type: 'array', items: { type: 'string' }, description: 'Campaign slugs or ids. Default: the ones the owner is in.' },
      },
      ['views_per_day', 'days'],
    ),
    run: async (a) => {
      const sim = await simulateViewx({
        viewsPerDay: Number(a.views_per_day) || 0,
        days: Number(a.days) || 30,
        campaignIds: Array.isArray(a.campaigns) ? a.campaigns.map(String) : undefined,
      });
      if (!sim) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      return sim;
    },
  },
  {
    name: 'viewx_clipper',
    description:
      'One clipper on the Viewx leaderboards against the owner: every campaign they are in with position, views, views gained and prize, the gap where both compete and in how many days the owner passes them at the current pace. Without a username: who gained the most over all campaigns, and the ones the owner follows.',
    inputSchema: obj({ username: str('The @ on Viewx. Leave out for the overall list.'), days: num('Days of gains, 1-90. Default 7.') }),
    run: async (a) => {
      const days = Math.min(90, Math.max(1, Math.round(Number(a.days) || 7)));
      const r = await viewxReport({ gainDays: days });
      if (!r.data) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      const name = (id: string) => r.data!.campaigns.find((c) => c.id === id)?.name ?? id;
      const say = (c: Clipper) => ({ username: c.username, image: c.avatar, mine: c.mine, followed: c.followed, viewsGained: c.gained, perDay: c.perDay, totalViews: c.totalViews, prizesNow: c.prizes, campaigns: c.places.map(({ campaignId, ...p }) => ({ name: name(campaignId), ...p })) });
      if (!a.username) {
        const all = r.insights?.clippers ?? [];
        return { days, clippers: all.slice(0, 15).map(say), me: all.filter((c) => c.mine).map(say)[0] ?? null, followed: all.filter((c) => c.followed).map(say) };
      }
      const found = await viewxClipper(String(a.username), days);
      if (!found) throw new Error('Nobody on the leaderboards read has that name.');
      return { days, clipper: say(found.clipper), me: found.me && say(found.me), shared: found.shared.map((s) => ({ name: name(s.campaignId), viewsAhead: s.gap, daysToPass: s.daysToPass })) };
    },
  },
  {
    name: 'viewx_best_split',
    description:
      "How to divide the owner's daily views over the running campaigns to earn the most: views a day, final position and prize for each, against spreading them evenly over the campaigns they are in. A forecast at everyone's current pace, not a promise.",
    inputSchema: obj({ views_per_day: num("Views a day to divide. Default: the owner's own average."), campaigns: { type: 'array', items: { type: 'string' }, description: 'Only these campaign slugs or ids.' } }),
    run: async (a) => {
      const split = await viewxBestSplit(a.views_per_day === undefined ? undefined : Number(a.views_per_day) || 0, Array.isArray(a.campaigns) ? a.campaigns.map(String) : undefined);
      if (!split) throw new Error('No Viewx snapshot yet. Run viewx_sync first.');
      return split;
    },
  },
  {
    name: 'viewx_goals',
    description:
      'Read the owner\'s Viewx goals with progress (earnings this month, views a day, target positions) and the pace still needed. Pass values to change them (only when the owner asks): monthly_earnings (BRL), daily_views, positions {campaign id or slug: position}; 0 clears one.',
    inputSchema: obj({
      monthly_earnings: num('BRL a month. 0 clears it.'),
      daily_views: num('Views a day. 0 clears it.'),
      positions: { type: 'object', description: 'Campaign id or slug -> position to finish at. Replaces the list.' },
    }),
    run: async (a) => {
      if (a.monthly_earnings !== undefined || a.daily_views !== undefined || a.positions !== undefined) {
        const now = await viewxGoals();
        const r0 = await viewxReport({ horizonDays: 30 });
        const idOf = (k: string) => r0.data?.campaigns.find((c) => c.id === k || c.slug === k)?.id ?? k;
        await setViewxGoals({
          monthlyEarnings: a.monthly_earnings !== undefined ? Number(a.monthly_earnings) : now.monthlyEarnings,
          dailyViews: a.daily_views !== undefined ? Number(a.daily_views) : now.dailyViews,
          positions: a.positions && typeof a.positions === 'object'
            ? Object.fromEntries(Object.entries(a.positions as Record<string, unknown>).map(([k, v]) => [idOf(k), Number(v)]))
            : now.positions,
        });
      }
      const r = await viewxReport({ horizonDays: 30 });
      return { goals: r.insights?.goals ?? (await viewxGoals()), progress: r.insights?.progress ?? [] };
    },
  },
  {
    name: 'viewx_query',
    description:
      "Call any read-only Viewx procedure with the owner's session and get Viewx's raw answer, for data the other viewx_ tools do not cover (e.g. leaderboard.listPeriods {campaignId}, leaderboard.getPeriodWinners {periodId}, campaigns.listCompletedWithWinners, connectedAccounts.getActivityHeatmap). Only get*/list*/count* procedures are allowed; payment profiles are refused.",
    inputSchema: obj({ procedure: str('group.procedure, e.g. leaderboard.listPeriods.'), input: { type: 'object', description: 'The procedure input. Default {}.' } }, ['procedure']),
    run: async (a) => {
      const path = String(a.procedure ?? '');
      if (!isReadProcedure(path)) throw new Error('Only read procedures (group.getX / group.listX / group.countX) can be called.');
      if (/payment ?profile|pix|cpf/i.test(path)) throw new Error('Payment details are not read.');
      return queryViewx(path, a.input ?? {});
    },
  },
];

// --- JSON-RPC --------------------------------------------------------------

interface RpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export const PROTOCOL_VERSION = '2025-06-18';

/** Answer one JSON-RPC message; null for a notification (no id). */
export async function handleRpc(msg: RpcRequest, context: RpcContext = {}): Promise<Record<string, unknown> | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null;

  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'clipforge', version: '2.2.0' },
        instructions:
          'ClipForge turns long videos and stream VODs into short clips on the owner\'s home server. The owner can send you work from inside the app: call list_owner_requests at the start and answer with answer_owner_request. To analyse a video yourself: create_project_from_link, wait with get_job_status until it is COMPLETED, read get_editing_guide and the whole get_transcript, then create_clip for each cut you choose (start on the hook, end on the conclusion, with emphasis_words) and render_clip. ClipForge is also a full video editor for you: import_media brings footage, pictures and sounds by link or data (create_upload_link for files, search_videos to find footage), get_edit_reference explains every edit, get_clip_timeline reads a clip, edit_clip changes layers, b-roll, layout, colour, effects, sounds, captions, cuts and speed in one call, and view_clip shows you frames of the result before you render: always look. Learning presets (Aprendizado) teach the built-in AI what the owner wants. Edited clips go to the owner through submit_for_review (Revisão), with proposed title, description and hashtags per platform; the owner posts from there. list_quick_responses shows the fixes the owner asks for most, so avoid them up front. When the owner asks for fixes, list_review_items shows the notes: fix with update_clip, reframe_clip, edit_clip_captions, render_clip, then resolve_review_notes. Clips the owner approves without posting (list_review_items status "approved") are yours to schedule with schedule_review_item at a good time, unless get_posting_mode says ClipForge does it by itself. Call post_clip only when the owner explicitly tells you to post; each video goes once per platform. The owner clips for Viewx championships (viewx.com.br): viewx_overview, viewx_campaigns, viewx_campaign_ranking, viewx_my_posts and viewx_forecast read their account and leaderboards (viewx_sync refreshes them); viewx_advice says which campaigns to join or leave, viewx_gains who gained most views lately, viewx_simulate runs "what if" paces and viewx_goals tracks their goals, so you can choose which campaign the next clips should go to. To learn what works, read get_analytics_guide, then list_video_analytics (every video, every number), get_video_analytics (one video: retention, sources, audience, transcript), compare_video_groups, get_channel_analytics and get_video_comments; get_analytics_access says which permissions are still off. Competitors: get_rivals_guide, then get_rival_brief says what to clip next (their winners matched with footage the owner already has); list_rival_videos, get_rival_video, get_rival_transcript, get_rival_comments and view_rival_covers study the winners, search_my_transcripts finds their footage on a subject, search_keyword and compare_titles come before you name a clip. get_metrics and list_top_videos show views per channel including Viewx; get_dashboard, list_posts and list_clips show where everything stands.',
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${String(msg.params?.name)}`);
      try {
        const result = await tool.run((msg.params?.arguments as Record<string, unknown>) ?? {}, context);
        // Pictures go as pictures, for the model to see, not as text.
        if (result && typeof result === 'object' && Array.isArray((result as { images?: unknown }).images)) {
          const { images, ...rest } = result as { images: string[] };
          return reply({
            content: [{ type: 'text', text: JSON.stringify(rest, null, 2) }, ...images.map((data) => ({ type: 'image', data, mimeType: 'image/jpeg' }))],
          });
        }
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: (err as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}
