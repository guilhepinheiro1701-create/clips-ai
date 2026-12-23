/** What the MCP tool files share: calling the app's own API and describing arguments. */
import 'server-only';

const base = () => `http://127.0.0.1:${process.env.PORT || 3000}`;

export async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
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

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, context?: RpcContext) => Promise<unknown>;
}

export interface RpcContext {
  /** Where the client reached this server, for links it can open. */
  origin?: string;
}

export const str = (description: string) => ({ type: 'string', description });
export const num = (description: string) => ({ type: 'number', description });
export const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
