/** The MCP server: its token and the JSON-RPC it answers. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const rows = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/db', () => ({
  prisma: {
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key)! } : null)),
      upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { value: string } }) => rows.set(where.key, create.value)),
      deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => rows.delete(where.key)),
    },
  },
}));

import { checkMcpToken, handleRpc, mcpEnabled, newMcpToken, revokeMcpToken, TOOLS } from '@/services/mcp';

describe('MCP token', () => {
  it('opens only with the latest token, which is stored only as a hash', async () => {
    expect(await mcpEnabled()).toBe(false);
    const first = await newMcpToken();
    expect(await checkMcpToken(`Bearer ${first}`)).toBe(true);
    expect([...rows.values()].some((v) => v.includes(first))).toBe(false);

    const second = await newMcpToken();
    expect(await checkMcpToken(`Bearer ${first}`)).toBe(false);
    expect(await checkMcpToken(`Bearer ${second}`)).toBe(true);
    expect(await checkMcpToken(second)).toBe(false);
    expect(await checkMcpToken(null)).toBe(false);

    await revokeMcpToken();
    expect(await checkMcpToken(`Bearer ${second}`)).toBe(false);
  });
});

describe('MCP JSON-RPC', () => {
  it('introduces itself with tool support', async () => {
    const r = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })) as {
      result: { protocolVersion: string; capabilities: { tools: object }; serverInfo: { name: string } };
    };
    expect(r.result.protocolVersion).toBe('2025-03-26');
    expect(r.result.capabilities.tools).toBeDefined();
    expect(r.result.serverInfo.name).toBe('clipforge');
  });

  it('lists every tool with a JSON schema', async () => {
    const r = (await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as { result: { tools: Array<{ name: string; inputSchema: { type: string } }> } };
    expect(r.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    expect(r.result.tools.every((t) => t.inputSchema.type === 'object')).toBe(true);
    expect(r.result.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['import_media', 'create_upload_link', 'edit_clip', 'view_clip', 'create_project_from_link', 'get_transcript', 'create_clip', 'set_neuron']));
  });

  it('names every tool once', () => expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length));

  it('reports a tool failure as a tool result, and unknown things as errors', async () => {
    const bad = (await handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_clip', arguments: { project_id: 'x', start_sec: 10, end_sec: 5 } } })) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toMatch(/after start_sec/);
    expect(await handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).toMatchObject({ error: { code: -32602 } });
    expect(await handleRpc({ jsonrpc: '2.0', id: 5, method: 'resources/list' })).toMatchObject({ error: { code: -32601 } });
    expect(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  });
});
