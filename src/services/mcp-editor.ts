/**
 * The MCP tools of the editor: bring media in, edit a clip by named
 * operations, and look at the result. Written so that an AI can work as an
 * editor does: import, look, edit, preview, render.
 */
import 'server-only';
import { EFFECTS, ANIMATIONS } from '@/lib/design/schema';
import { LOOKS } from '@/lib/design/look';
import { OPERATIONS } from '@/lib/design/ops';
import { TEXT_FONTS, TEXT_PRESETS } from '@/lib/design/text';
import { SFX_ABOUT } from '@/lib/sfx';
import { call, num, obj, str, type Tool } from './mcp-kit';
import type { MediaDto } from './media';

const bool = (description: string) => ({ type: 'boolean', description });
const list = (description: string, items: Record<string, unknown> = { type: 'string' }) => ({ type: 'array', items, description });

const mediaOut = (m: MediaDto) => ({
  media_id: m.id, status: m.status, kind: m.kind || null, name: m.name, note: m.note, tags: m.tags,
  duration_sec: Math.round(m.durationSec * 100) / 100, width: m.width, height: m.height, has_audio: m.hasAudio,
  shots: m.shots.length, source_url: m.sourceUrl, ...(m.error ? { error: m.error } : {}),
});

const query = (o: Record<string, unknown>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) q.set(k, String(v));
  return q.size ? `?${q}` : '';
};
const FRAMES = {
  times: list('Exact seconds to see (up to 24). Without it, frames are spread evenly.', { type: 'number' }),
  from: num('Start of the stretch to look at, seconds.'),
  to: num('End of that stretch.'),
  count: num('How many frames, 1-24 (default 6). One comes large, for detail; many come small, on one sheet with their times.'),
  width: num('Width of each frame in pixels (120-1080), to read small things.'),
};
const framesArgs = (a: Record<string, unknown>) => ({ times: Array.isArray(a.times) ? a.times.join(',') : undefined, from: a.from, to: a.to, count: a.count, width: a.width });

export const EDIT_REFERENCE = `The ClipForge editor

HOW TO WORK
1. get_clip_timeline: what is on the clip, and every word with its second.
2. Get footage: search_videos, then import_media with from/to (only the part you need). view_media shows its frames and its shots.
3. edit_clip: all the edits in one call, all or nothing. Give preview_times to see the result at once.
4. view_clip until it looks right: is a face covered, is the text readable, does the image match what is being said?
5. render_clip, then submit_for_review. undo_edit takes back the last edit_clip.

COORDINATES AND TIME
- Times are clip seconds: 0 is the clip's start, before cuts and speed. The transcript in get_clip_timeline is in the same seconds, so to put an image on a word use that word's second. (view_clip shows seconds of the finished video; with clip_time true it takes clip seconds.)
- x and y are the centre of a layer from 0 to 1 of the frame (0.5, 0.5 = middle). w and h are shares of the frame too. The canvas is 1080 wide in 9:16; text size is in those pixels.
- Keep text inside x 0.08-0.92 and y 0.08-0.80: apps put their buttons on the right and their text at the bottom.
- Layers are drawn in order: the last is on top. over_captions puts one above the captions.

THE RECIPE THAT WORKS BEST (debate and opinion clips: speaker on top, what they talk about below)
- 13 to 45 seconds. The first 3 seconds hold a provocative claim, a comparison or a question; the clip ends on the punchline, with no goodbye.
- set_layout {kind:"react", share:0.43}: the speaker's face in the top panel.
- The lower panel is never empty: footage of exactly who or what is being named, a new shot every 4 to 7 seconds, switched when the subject changes. Goals and dribbles while praising a player, their misses while criticising. In a comparison, alternate both.
  import_media the compilation, then auto_broll {media_ids, every:5}, view_clip, and replace the wrong shots with update_broll. Prefer footage without big watermarks, other people's captions or black bars (zoom 1.1-1.3 with focus_x/focus_y crops them).
- set_look {target:"broll", preset:"vivo"} makes the footage pop. Its sound stays off (volume 0) or very low (0.05-0.1).
- set_title: 5 to 12 words, two lines, on the seam, the whole clip: who and what is at stake, with the key name between asterisks ("NEYMAR FOI MELHOR QUE *MESSI*?"). Write it in the language of the clip and never claim what the clip does not say.
- Captions: in react they sit low on the footage; hide them (set_captions {shown:false}) only if the speech is perfectly clear.

OTHER RECIPES THAT WIN (measured by campaign in get_editing_guide)
- Joke or laugh: one panel, the title in a bar on top, 8 to 20 seconds, cut dry on the laughter. add_effect bw on the punchline, with a known tune, only when the line has a double meaning.
- Game round or quiz: the whole table in the middle, title above in a friend's words, short captions, the absurd answer and the laughter.
- Money or explanation: the number spoken and written in the first 3 seconds, close face, big captions with the numbers painted, a small card for each sum.
- Reaction: the person and what they watch, both visible all the time.

OTHER MOVES, WHEN THEY HELP
- Name a person or thing: add_image with their picture on the word, in {type:"pop"}, for 1.5 to 3 seconds, with add_sound pop.
- Reveal or punchline: set_zooms punches on the word, or add_effect flash with add_sound boom. One or two per clip: when everything is stressed, nothing is.
- Irony or a fail: add_effect bw plus add_sound wrong. Tension: add_sound suspense low (0.3), or riser ending on the reveal.
- A swear word: set_voice mutes on it and add_sound beep over it.
- Long pauses kill retention: remove_silences {min_pause:0.4}. set_speed 1.05 to 1.15 for slow talkers.
- Music: the owner wants every clip on a quiet suspense bed, the classic tension of Shorts. New clips already get one; otherwise set_music {mood:"suspense", volume:0.3, duck:true, duck_level:0.65}, which picks among the tension beds chosen for that. Use another mood only when the owner asks. Only tracks from the library: famous songs (Hell N Back, Gone Gone / Thank You, Echo Sax End) belong to labels and get claimed. One track, low, never against a joke that needs silence; {media_id:null} only when the owner asks for the voice alone. Credits a licence asks for are added to the post by ClipForge.
- No sound is added by itself: add_sound only when the moment asks for it.
- Use footage and music the owner may use: when unsure, say in the review notes where it came from.

OPERATIONS (op, then its fields; snake_case; unknown fields are refused)
${Object.entries(OPERATIONS).map(([name, o]) => `- ${name}: ${o.help}`).join('\n')}
Trimming the clip's ends is update_clip (start_sec, end_sec): edits move with it.

TEXT PRESETS
${TEXT_PRESETS.map((p) => `- ${p.key}: ${p.description}`).join('\n')}
Fonts: ${TEXT_FONTS.join(', ')}.
ANIMATIONS: ${ANIMATIONS.join(', ')}. EFFECTS: ${EFFECTS.join(', ')}. LOOKS: ${Object.keys(LOOKS).join(', ')}.

BUILT-IN SOUNDS (add_sound sfx)
${Object.entries(SFX_ABOUT).map(([name, about]) => `- ${name}: ${about}`).join('\n')}`;

export const EDITOR_TOOLS: Tool[] = [
  {
    name: 'get_edit_reference',
    description: 'Every edit edit_clip can make, with its fields, the text styles, sounds and effects, and the recipes that work (speaker on top, footage below). Read it before your first edit.',
    inputSchema: obj({}),
    run: async () => ({ reference: EDIT_REFERENCE }),
  },
  {
    name: 'search_videos',
    description: 'Search YouTube for footage to use as b-roll. Then import_media the good one, with from and to.',
    inputSchema: obj({ query: str('What to look for, e.g. "Yamal dribles 2025 4k".'), limit: num('Up to 20 (default 10).') }, ['query']),
    run: async (a) => call('GET', `/api/media/search${query({ q: a.query, limit: a.limit })}`),
  },
  {
    name: 'import_media',
    description:
      'Add a video, picture (PNG, JPEG, WebP, GIF) or sound to the library, from a link (YouTube, TikTok, Instagram, X… or a direct file) or from base64 data. Take only the part you need of a long video with from and to. Waits for short imports; if it answers "processing", look again with list_media.',
    inputSchema: obj({
      url: str('Link to a video page or a file.'),
      from: num('Start of the part to take, seconds of that video.'),
      to: num('End of the part to take.'),
      audio_only: bool('Take only the sound (music, a voice).'),
      data: str('Instead of a url: the file in base64, for small ones. For larger files use create_upload_link.'),
      filename: str('File name, with data.'),
      name: str('What to call it.'),
      note: str('What it shows, to find and reuse it later.'),
      tags: list('Tags: the player, the team, the game…'),
    }),
    run: async (a) => {
      const r = await call<{ media: MediaDto }>('POST', '/api/media', {
        url: a.url, from: a.from, to: a.to, audioOnly: a.audio_only, data: a.data, filename: a.filename, name: a.name, note: a.note, tags: a.tags, wait: 50,
      });
      if (r.media.status === 'failed') throw new Error(`The import failed: ${r.media.error}`);
      return mediaOut(r.media);
    },
  },
  {
    name: 'create_upload_link',
    description:
      'A link that takes a file upload for two hours, for a file on your machine or the owner\'s: curl -T video.mp4 "LINK?name=video.mp4". It answers with the media_id; with as_project, the file becomes a new project (any length) and is analysed.',
    inputSchema: obj({ as_project: bool('Make a project of the file, to cut clips from it.'), name: str('Name for it.'), note: str('What it shows.'), tags: list('Tags.') }),
    run: async (a, context) => {
      const r = await call<{ path: string; expiresAt: string }>('POST', '/api/media/upload-link', { project: a.as_project, name: a.name, note: a.note, tags: a.tags });
      const url = (context?.origin ?? '') + r.path;
      return { url, expires_at: r.expiresAt, example: `curl -T file.mp4 "${url}?name=file.mp4"` };
    },
  },
  {
    name: 'list_media',
    description: 'The library: footage, pictures and sounds to lay on clips, newest first. Look here before importing: it may already be there.',
    inputSchema: obj({ search: str('Words in the name, note or tags.'), kind: { type: 'string', enum: ['video', 'image', 'audio'] }, media_id: str('Only this one, waiting for its import to finish.') }),
    run: async (a) => {
      if (a.media_id) return mediaOut((await call<{ media: MediaDto }>('GET', `/api/media/${a.media_id}?wait=50`)).media);
      const [r, music] = await Promise.all([
        call<{ media: MediaDto[] }>('GET', `/api/media${query({ q: a.search, kind: a.kind })}`),
        call<{ tracks: Array<{ id: string; name: string; durationSec: number; moods: string[]; credit: string }> }>('GET', '/api/music').catch(() => ({ tracks: [] })),
      ]);
      const wanted = String(a.search ?? '').toLowerCase();
      return {
        media: r.media.map(mediaOut),
        ...(a.kind && a.kind !== 'audio' ? {} : { music_tracks: music.tracks.filter((t) => `${t.name} ${t.moods.join(' ')}`.toLowerCase().includes(wanted)).map((t) => ({ media_id: t.id, name: t.name, duration_sec: t.durationSec, moods: t.moods, ...(t.credit ? { credit: t.credit } : {}) })) }),
      };
    },
  },
  {
    name: 'view_media',
    description: 'See a library video or picture: frames with their seconds, and where its shots begin (use those as "from" for b-roll).',
    inputSchema: obj({ media_id: str('Media id.'), ...FRAMES }, ['media_id']),
    run: async (a) => {
      const [m, f] = await Promise.all([
        call<{ media: MediaDto }>('GET', `/api/media/${a.media_id}`),
        call<{ times: number[]; images: string[] }>('GET', `/api/media/${a.media_id}/frames${query({ ...framesArgs(a), count: a.count ?? 12 })}`),
      ]);
      const inside = m.media.shots.filter((s) => s >= Number(a.from ?? 0) && s <= Number(a.to ?? Infinity));
      return { ...mediaOut(m.media), shot_starts: [0, ...inside].slice(0, 150), frame_times: f.times, images: f.images };
    },
  },
  {
    name: 'update_media',
    description: 'Rename a library item or describe it (note, tags) so it can be found again.',
    inputSchema: obj({ media_id: str('Media id.'), name: str('New name.'), note: str('What it shows.'), tags: list('Tags, replacing the old ones.') }, ['media_id']),
    run: async (a) => mediaOut((await call<{ media: MediaDto }>('PATCH', `/api/media/${a.media_id}`, { name: a.name, note: a.note, tags: a.tags })).media),
  },
  {
    name: 'delete_media',
    description: 'Delete a library item for good. Clips that use it lose it, so check first.',
    inputSchema: obj({ media_id: str('Media id.') }, ['media_id']),
    run: async (a) => call('DELETE', `/api/media/${a.media_id}`),
  },
  {
    name: 'create_project_from_media',
    description: 'Make a project whose source is a library video, to edit it whole or cut it. analyse (default true) transcribes it and lets the AI pick clips; without it, create_clip works at once but there are no captions.',
    inputSchema: obj({ media_id: str('Media id of a video.'), name: str('Project name.'), analyse: bool('Transcribe and analyse it (default true).') }, ['media_id']),
    run: async (a) => {
      const { projectId } = await call<{ projectId: string }>('POST', `/api/media/${a.media_id}/project`, { name: a.name });
      if (a.analyse !== false) await call('POST', `/api/projects/${projectId}/process`, {});
      return { project_id: projectId, status: a.analyse === false ? 'ready to cut' : 'processing' };
    },
  },
  {
    name: 'get_clip_timeline',
    description: 'Everything on a clip: layers, b-roll, layout, colour, effects, sounds, music, cuts, captions, and every spoken word with its second. Read it before editing.',
    inputSchema: obj({ clip_id: str('Clip id.') }, ['clip_id']),
    run: async (a) => call('GET', `/api/clips/${a.clip_id}/edit`),
  },
  {
    name: 'edit_clip',
    description:
      'Edit a clip: a list of operations applied in order, all or nothing. For example [{"op":"set_layout","kind":"react"},{"op":"auto_broll","media_ids":["…"],"every":5},{"op":"set_title","text":"YAMAL É O *MELHOR*?"}]. get_edit_reference lists every operation. Add preview_times to see the result. Render afterwards.',
    inputSchema: obj(
      {
        clip_id: str('Clip id.'),
        operations: list('The edits, in order.', { type: 'object', properties: { op: { type: 'string', enum: Object.keys(OPERATIONS) } }, required: ['op'], additionalProperties: true }),
        preview_times: list('Clip seconds to show frames of, after the edit.', { type: 'number' }),
      },
      ['clip_id', 'operations'],
    ),
    run: async (a) => {
      const r = await call<Record<string, unknown>>('POST', `/api/clips/${a.clip_id}/edit`, { operations: a.operations });
      if (!Array.isArray(a.preview_times) || !a.preview_times.length) return r;
      // The edit is saved either way: a preview that fails must not read as an edit that failed.
      const f = await call<{ times: number[]; images: string[] }>('GET', `/api/clips/${a.clip_id}/frames${query({ times: a.preview_times.join(','), clip: 1 })}`).catch((err: Error) => ({ preview_error: err.message }));
      return 'images' in f ? { ...r, preview_finished_seconds: f.times, images: f.images } : { ...r, ...f };
    },
  },
  {
    name: 'undo_edit',
    description: 'Take back the last edit_clip on a clip. Call it again to go further back.',
    inputSchema: obj({ clip_id: str('Clip id.') }, ['clip_id']),
    run: async (a) => call('DELETE', `/api/clips/${a.clip_id}/edit`),
  },
  {
    name: 'view_clip',
    description: 'See the clip exactly as it would be exported now (captions, layers, footage, effects), without rendering. Do it after editing and before render_clip.',
    inputSchema: obj({ clip_id: str('Clip id.'), ...FRAMES, clip_time: bool('Read times, from and to as clip seconds (the ones edits use) instead of seconds of the finished video.') }, ['clip_id']),
    run: async (a) => {
      const f = await call<{ times: number[]; images: string[]; duration_sec: number }>('GET', `/api/clips/${a.clip_id}/frames${query({ ...framesArgs(a), clip: a.clip_time ? 1 : undefined })}`);
      return { finished_duration_sec: f.duration_sec, frame_times: f.times, images: f.images };
    },
  },
  {
    name: 'join_clips',
    description: 'Join rendered clips of one project into a single video, in the order given.',
    inputSchema: obj({ project_id: str('Project id.'), clip_ids: list('Two or more rendered clips.'), transition: { type: 'string', enum: ['cut', 'fade'] }, name: str('Name for it.') }, ['project_id', 'clip_ids']),
    run: async (a) => call('POST', `/api/projects/${a.project_id}/montages`, { clipIds: a.clip_ids, transition: a.transition ?? 'cut', name: a.name }),
  },
];
