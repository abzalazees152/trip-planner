import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTripPlannerMcpServer } from './mcpServer';
import type { McpToolMeta, ToolCallTrace } from '../src/types/trip';

let clientInstance: Client | null = null;
let connectPromise: Promise<Client> | null = null;
let connectionMode: 'in-memory' | 'external-http' = 'in-memory';

function categorizeTool(name: string): McpToolMeta['category'] {
  if (name === 'search_destination' || name === 'get_current_location') return 'location';
  if (['search_places', 'get_directions', 'calculate_distance', 'find_nearby_places'].includes(name)) {
    return 'maps';
  }
  if (['speech_to_text', 'text_to_speech'].includes(name)) return 'voice';
  return 'planning';
}

export async function getMcpClient(): Promise<Client> {
  if (clientInstance) return clientInstance;
  if (connectPromise) return connectPromise;

  connectPromise = (async () => {
    const client = new Client(
      {
        name: 'ai-smart-trip-planner-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    const externalUrl = process.env.MCP_SERVER_URL?.trim();
    if (externalUrl) {
      try {
        const parsed = new URL(externalUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          const headers: Record<string, string> = {};
          if (process.env.MCP_API_KEY?.trim()) {
            headers.Authorization = `Bearer ${process.env.MCP_API_KEY.trim()}`;
          }
          const transport = new StreamableHTTPClientTransport(parsed, {
            requestInit: { headers },
          });
          await client.connect(transport);
          connectionMode = 'external-http';
          clientInstance = client;
          return client;
        }
      } catch (err) {
        console.warn('External MCP server connection failed; falling back to built-in MCP server:', err);
      }
    }

    const mcpServer = createTripPlannerMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
    connectionMode = 'in-memory';
    clientInstance = client;
    return client;
  })();

  try {
    return await connectPromise;
  } catch (err) {
    connectPromise = null;
    throw err;
  }
}

export function getMcpConnectionMode(): 'in-memory' | 'external-http' {
  return connectionMode;
}

export async function listMcpTools(): Promise<McpToolMeta[]> {
  const client = await getMcpClient();
  const result = await client.listTools();
  return result.tools.map((t) => ({
    name: t.name,
    description: t.description || '',
    category: categorizeTool(t.name),
    inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
  }));
}

export async function callMcpTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>
): Promise<{ data: T; isError: boolean; trace: ToolCallTrace }> {
  const client = await getMcpClient();
  const startedAt = Date.now();
  const id = `${name}-${startedAt}-${Math.random().toString(36).slice(2, 7)}`;

  try {
    const response = await client.callTool({ name, arguments: args });
    const durationMs = Date.now() - startedAt;
    const textPart = Array.isArray(response.content)
      ? response.content.find((c: { type: string; text?: string }) => c.type === 'text')
      : undefined;

    let parsed: Record<string, unknown> = {};
    if (textPart && typeof textPart.text === 'string') {
      try {
        parsed = JSON.parse(textPart.text) as Record<string, unknown>;
      } catch {
        parsed = { raw: textPart.text };
      }
    }

    const isError = Boolean(response.isError);
    const summary = isError
      ? String(parsed.error || 'Tool returned an error.')
      : typeof parsed.count === 'number'
        ? `Returned ${parsed.count} result${parsed.count === 1 ? '' : 's'}.`
        : typeof parsed.formattedDistance === 'string'
          ? `${parsed.formattedDistance} · ${parsed.formattedDuration || ''}`.trim()
          : parsed.expenses && typeof (parsed.expenses as { total?: number }).total === 'number'
            ? `Estimated ₹${Math.round((parsed.expenses as { total: number }).total).toLocaleString('en-IN')}`
            : parsed.place
              ? `Geocoded ${String((parsed.place as { address?: string }).address || '')}`
              : 'Completed';

    return {
      data: parsed as T,
      isError,
      trace: {
        id,
        toolName: name,
        args,
        status: isError ? 'error' : 'ok',
        durationMs,
        summary,
        source: typeof parsed.source === 'string' ? parsed.source : connectionMode,
      },
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'MCP tool invocation failed.';
    return {
      data: { error: message } as T,
      isError: true,
      trace: {
        id,
        toolName: name,
        args,
        status: 'error',
        durationMs,
        summary: message,
        source: connectionMode,
      },
    };
  }
}
