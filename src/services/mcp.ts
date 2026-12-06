/**
 * ClipForge as an MCP server, for Claude (Desktop, Code) or another MCP
 * client: import a video from a link and process it, read its transcript,
 * make and render clips, and teach the learning presets.
 *
 * Tools call the app's own HTTP API on 127.0.0.1, so they behave exactly as
 * the website does; that needs SINGLE_USER (the owner is every request).
 * Access is a bearer token made in Settings and stored only as a hash.
 */
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/db';
import { DEFAULT_PROCESSING_OPTIONS } from '@/types';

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

// --- Calling the app's own API ---------------------------------------------

const base = () => `http://127.0.0.1:${process.env.PORT || 3000}`;

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const error = json.error as { message?: string; action?: string } | undefined;
    throw new Error([error?.message ?? `HTTP ${res.status}`, error?.action].filter(Boolean).join(' '));
  }
  return json as T;
}

/** Segments per get_transcript page (the route's own maximum). */
const TRANSCRIPT_PAGE = 500;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// --- Tools -----------------------------------------------------------------

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<unknown>;
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

type ProjectDto = { id: string; name: string; status: string; clips?: Array<Record<string, unknown>>; video?: { durationSec?: number } | null };
/** GET /api/projects/:id answers { project, clips, ... }: the clips sit next to the project, not in it. */
type ProjectResponse = { project?: ProjectDto; clips?: Array<Record<string, unknown>> } & ProjectDto;
const clipsOf = (r: ProjectResponse) => r.clips ?? r.project?.clips ?? [];

export const TOOLS: Tool[] = [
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
        .catch((err) => console.warn('[mcp] import failed:', (err as Error).message));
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
      'Make a clip of a processed project from start_sec to end_sec, with a title. Use it after reading the transcript to pick your own cuts. Captions and framing follow the new times.',
    inputSchema: obj(
      { project_id: str('Project id.'), start_sec: num('Start, in seconds of the source.'), end_sec: num('End, in seconds of the source.'), title: str('Title for the clip.') },
      ['project_id', 'start_sec', 'end_sec'],
    ),
    run: async (a) => {
      const start = Number(a.start_sec);
      const end = Number(a.end_sec);
      if (!(end > start)) throw new Error('end_sec must be after start_sec.');
      const p = await call<ProjectResponse>('GET', `/api/projects/${a.project_id}`);
      const template = clipsOf(p)[0];
      if (!template) throw new Error('The project has no clip yet to start from: process it first (create_project_from_link).');
      const copy = await call<{ clip: { id: string } }>('POST', `/api/clips/${template.id}/duplicate`, {});
      await call('PATCH', `/api/clips/${copy.clip.id}`, { start, end, ...(a.title ? { title: String(a.title).slice(0, 200) } : {}) });
      return { clip_id: copy.clip.id, start, end };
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
export async function handleRpc(msg: RpcRequest): Promise<Record<string, unknown> | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null;

  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'clipforge', version: '1.7.0' },
        instructions:
          'ClipForge turns long videos and stream VODs into short clips on the owner\'s home server. To analyse a video yourself: create_project_from_link, wait with get_job_status until it is COMPLETED, read get_transcript, then create_clip for each cut you choose and render_clip. Learning presets (Aprendizado) teach the built-in AI what the owner wants.',
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${String(msg.params?.name)}`);
      try {
        const result = await tool.run((msg.params?.arguments as Record<string, unknown>) ?? {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: (err as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}
