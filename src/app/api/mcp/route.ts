/**
 * The MCP endpoint (Streamable HTTP, stateless, JSON answers): POST one
 * JSON-RPC message or a batch. Not behind the app's session: a bearer token
 * from Settings > MCP opens it. See services/mcp.ts.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { checkMcpToken, handleRpc } from '@/services/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const error = (status: number, message: string) =>
  NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }, { status });

/** The address the client used, through whatever proxy is in front. */
function originOf(req: NextRequest): string {
  const first = (v: string | null) => v?.split(',')[0]?.trim() || null;
  const host = first(req.headers.get('x-forwarded-host')) ?? req.headers.get('host') ?? req.nextUrl.host;
  const proto = first(req.headers.get('x-forwarded-proto')) ?? req.nextUrl.protocol.replace(':', '');
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export async function POST(req: NextRequest) {
  if (!env.SINGLE_USER) return error(404, 'MCP needs SINGLE_USER (one owner, no sign-in).');
  if (!(await checkMcpToken(req.headers.get('authorization')))) {
    return error(401, 'A valid bearer token from Settings > MCP is needed.');
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return error(400, 'The body must be JSON-RPC.');
  }
  const messages = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(messages.map((m) => handleRpc(m, { origin: originOf(req) })))).filter(Boolean);
  if (!replies.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? replies : replies[0]);
}

/** No server-sent stream is offered; clients fall back to plain POST. */
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { allow: 'POST' } });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { allow: 'POST' } });
}
