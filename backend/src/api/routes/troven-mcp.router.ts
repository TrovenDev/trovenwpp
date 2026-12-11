// Original Troven MCP bridge. It calls the retained REST API and inherits its validation/permissions.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router } from 'express';
import { z } from 'zod';
import { apiCatalog, openapi } from '../../troven/openapi';

export function buildTrovenMcpRouter({ apiBase, fetcher = fetch }: { apiBase: string; fetcher?: typeof fetch }) {
  const base = new URL(apiBase);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('MCP API base must be loopback.');
  const rules = apiCatalog.operations.map((route) => ({
    method: route.method,
    pattern: new RegExp(
      '^' +
        route.path
          .split('/')
          .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
          .join('/') +
        '$',
    ),
  }));
  const router = Router();
  let active = 0;
  router.post('/', async (req, res) => {
    const key = req.get('apikey'); // The main app applies the existing API-key guard BEFORE this router.
    if (!key) return res.status(401).json({ error: 'apikey required' });
    if (active >= 8)
      return res.status(429).set('Retry-After', '2').json({ error: 'Muitas solicitações MCP simultâneas.' });
    active++;
    res.once('close', () => {
      active--;
    });
    const server = new McpServer({ name: 'troven-wpp', version: '0.3.0' });
    // Keep dual Zod v3/v4 SDK generics at this boundary. Runtime schemas and protocol tests
    // validate the tool contracts without repeatedly expanding SDK overloads in the full API build.
    const registerTool = server.registerTool.bind(server) as (
      name: string,
      config: Record<string, unknown>,
      handler: (...args: any[]) => any,
    ) => void;
    async function call(method: string, path: string, body?: unknown) {
      const url = new URL(path, base);
      if (
        url.origin !== base.origin ||
        !path.startsWith('/') ||
        path.startsWith('//') ||
        !rules.some((rule) => rule.method === method && rule.pattern.test(url.pathname))
      ) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: 'Operação fora do catálogo REST permitido.' }],
        };
      }
      try {
        const response = await fetcher(url, {
          method,
          headers: { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(25000),
        });
        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader) {
          try {
            for (;;) {
              const next = await reader.read();
              if (next.done) break;
              size += next.value.byteLength;
              if (size > 2 * 1024 * 1024) {
                await reader.cancel();
                return {
                  isError: true,
                  content: [
                    { type: 'text' as const, text: 'Resposta maior que 2 MB. Use filtros e paginação na API.' },
                  ],
                };
              }
              chunks.push(next.value);
            }
          } finally {
            reader.releaseLock();
          }
        }
        const result = Buffer.concat(chunks).toString('utf8');
        return {
          isError: !response.ok,
          content: [{ type: 'text' as const, text: JSON.stringify({ status: response.status, response: result }) }],
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: 'A API não respondeu. Confira o estado antes de repetir uma operação de envio.',
            },
          ],
        };
      }
    }
    registerTool(
      'list_instances',
      { description: 'Listar conexões da instalação Troven.', annotations: { readOnlyHint: true } },
      () => call('GET', '/instance/fetchInstances'),
    );
    registerTool(
      'create_instance',
      { description: 'Criar uma instância WhatsApp.', inputSchema: { instanceName: z.string().trim().min(1).max(60) } },
      ({ instanceName }) =>
        call('POST', '/instance/create', { instanceName, integration: 'WHATSAPP-BAILEYS', qrcode: true }),
    );
    for (const [name, action] of [
      ['connect_instance', 'connect'],
      ['connection_state', 'connectionState'],
    ] as const) {
      registerTool(
        name,
        {
          description: action === 'connect' ? 'Obter QR e conectar instância.' : 'Consultar estado da conexão.',
          inputSchema: { instanceName: z.string().min(1).max(60) },
          annotations: { readOnlyHint: action === 'connectionState' },
        },
        ({ instanceName }) => call('GET', '/instance/' + action + '/' + encodeURIComponent(instanceName)),
      );
    }
    registerTool(
      'send_text',
      {
        description: 'Enviar texto pelo WhatsApp. Produz uma mensagem real; não repetir automaticamente em timeout.',
        inputSchema: { instanceName: z.string().min(1), number: z.string().min(1), text: z.string().min(1) },
      },
      ({ instanceName, number, text }) =>
        call('POST', '/message/sendText/' + encodeURIComponent(instanceName), { number, text }),
    );
    registerTool(
      'set_webhook',
      {
        description: 'Configurar webhook de uma instância.',
        inputSchema: {
          instanceName: z.string().min(1),
          url: z.string().url(),
          enabled: z.boolean(),
          events: z.array(z.string()).default(['MESSAGES_UPSERT', 'CONNECTION_UPDATE']),
          byEvents: z.boolean().default(false),
          base64: z.boolean().default(false),
        },
      },
      ({ instanceName, ...webhook }) => call('POST', '/webhook/set/' + encodeURIComponent(instanceName), { webhook }),
    );
    registerTool(
      'get_webhook',
      {
        description: 'Consultar webhook de uma instância.',
        inputSchema: { instanceName: z.string().min(1) },
        annotations: { readOnlyHint: true },
      },
      ({ instanceName }) => call('GET', '/webhook/find/' + encodeURIComponent(instanceName)),
    );
    registerTool(
      'api_request',
      {
        description:
          'Executar qualquer operação REST do catálogo Troven: mensagens, botões, listas, mídia, grupos, chats e integrações. Consulte a documentação primeiro. Operações de escrita têm efeitos reais.',
        inputSchema: {
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
          path: z.string().startsWith('/').max(2048),
          body: z.record(z.unknown()).optional(),
        },
      },
      ({ method, path, body }) => call(method, path, body),
    );
    registerTool(
      'api_documentation',
      { description: 'Consultar especificação OpenAPI completa.', annotations: { readOnlyHint: true } },
      async () => ({ content: [{ type: 'text' as const, text: JSON.stringify(openapi) }] }),
    );
    server.registerResource('openapi', 'troven://api/openapi', { mimeType: 'application/json' }, async () => ({
      contents: [{ uri: 'troven://api/openapi', mimeType: 'application/json', text: JSON.stringify(openapi) }],
    }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent)
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Falha no servidor MCP.' }, id: null });
    }
  });
  router.get('/', (_req, res) => res.set('Allow', 'POST').status(405).end());
  router.delete('/', (_req, res) => res.set('Allow', 'POST').status(405).end());
  return router;
}
