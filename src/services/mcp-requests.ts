/** The MCP side of Lumi, the assistant in the app: what the owner asked Claude to do, and Claude's answer. */
import 'server-only';
import { call, obj, str, type Tool } from './mcp-kit';

export const REQUEST_TOOLS: Tool[] = [
  {
    name: 'list_owner_requests',
    description:
      'What the owner asked you to do through Lumi, the assistant inside ClipForge (each one confirmed by the owner before it was sent), oldest first. Look here at the start of a session and whenever the owner says they sent you something. Then answer with answer_owner_request.',
    inputSchema: obj({ status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Default open: waiting or being worked on.' } }),
    run: async (a) => (await call<{ requests: unknown }>('GET', `/api/agent/requests?status=${encodeURIComponent(String(a.status ?? 'open'))}`)).requests,
  },
  {
    name: 'answer_owner_request',
    description:
      'Tell the owner how a request is going: status "working" when you start, "done" when it is finished. The reply appears in their conversation with Lumi and as a notification on their phone, so write it in Portuguese, short, saying what is ready, where to see it (Revisão, a project) and what is missing. A question back is a reply with status "working".',
    inputSchema: obj({ request_id: str('From list_owner_requests.'), status: { type: 'string', enum: ['working', 'done'] }, reply: str('What to tell the owner. Optional with "working".') }, ['request_id', 'status']),
    run: (a) => call('PATCH', '/api/agent/requests', { id: String(a.request_id), status: a.status, reply: a.reply ? String(a.reply) : '' }),
  },
  {
    name: 'list_app_crashes',
    description:
      'Why the phone app fell on the owner\'s phone, newest first: when, which version, which screen was open and the stack trace. kind: "crash" (Kotlin), "native" (graphics or video code), "frozen" (no answer), "memory" and "system" (Android closed it), "caught" (an error it survived). Read this when the owner says the app crashes.',
    inputSchema: obj({}),
    run: async () => (await call<{ crashes: unknown }>('GET', '/api/app/crashes')).crashes,
  },
];
