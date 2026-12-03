/** Settings > MCP: whether it is on, a new token (shown once), or turn it off. */
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, route } from '@/lib/api';
import type { SessionUser } from '@/lib/auth';
import { TOOLS, mcpEnabled, newMcpToken, revokeMcpToken } from '@/services/mcp';

export const runtime = 'nodejs';

function assertOwner(user: SessionUser) {
  if (!env.SINGLE_USER) throw errors.validation('MCP is only offered with SINGLE_USER.');
  void user;
}

export const GET = route(async () =>
  json({ available: env.SINGLE_USER, enabled: env.SINGLE_USER && (await mcpEnabled()), tools: TOOLS.map((t) => t.name) }),
);

export const POST = route(async ({ user }) => {
  assertOwner(user);
  return json({ enabled: true, token: await newMcpToken() });
});

export const DELETE = route(async ({ user }) => {
  assertOwner(user);
  await revokeMcpToken();
  return json({ enabled: false });
});
