import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import express from 'express';
import { buildTrovenMcpRouter } from '../../src/api/routes/troven-mcp.router';
import { apiCatalog, openapi } from '../../src/troven/openapi';

test('all 188 inventoried rc2 REST operations, schemas and guards are retained', () => {
  const baseline = JSON.parse(readFileSync('src/troven/rc2-baseline.json', 'utf8'));
  const added = ['DELETE /chat/deleteChat/:instanceName', 'POST /chat/searchMessages/:instanceName', 'POST /chat/resolveContacts/:instanceName'];
  const retained = apiCatalog.operations.filter((item) => !added.includes(item.method + ' ' + item.path));
  assert.deepEqual({ ...apiCatalog, operations: retained }, baseline);
  assert.equal(apiCatalog.operations.length, 188 + added.length);
  assert(openapi.paths['/message/sendButtons/{instanceName}']);
  assert(openapi.paths['/message/sendList/{instanceName}']);
  assert(openapi.paths['/webhook/set/{instanceName}'].post.requestBody);
  assert.equal(openapi.components.securitySchemes.apiKey.name, 'apikey');
  function refs(value: any) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string' && value.$ref.startsWith('#/')) {
      let target: any = openapi;
      for (const token of value.$ref.slice(2).split('/'))
        target = target?.[token.replaceAll('~1', '/').replaceAll('~0', '~')];
      assert.notEqual(target, undefined, value.$ref);
    }
    for (const item of Object.values(value)) refs(item);
  }
  refs(openapi);
});

test('Troven bootstrap loads local authentication, no external enrollment runtime', () => {
  const source = readFileSync('src/main.ts', 'utf8');
  assert(!source.includes('@licensing/'));
  assert(!source.includes('buildLicenseRouter'));
  assert(!source.includes('gateMiddleware'));
  assert(source.includes("authGuard['apikey']"));
  assert(source.includes('AUTHENTICATION_API_KEY must be configured'));
});

test('MCP protocol, real tool routing, auth and loopback restrictions', async (t) => {
  const calls: any[] = [];
  const rest = express();
  rest.use(express.json());
  rest.use((req, res, next) => {
    assert.equal(req.get('apikey'), 'test-troven-only');
    next();
  });
  rest.get('/instance/fetchInstances', (_req, res) => res.json([{ name: 'Test', connectionStatus: 'close' }]));
  rest.post('/webhook/set/:name', (req, res) => {
    calls.push(req.body);
    res.status(201).json(req.body);
  });
  rest.post('/message/sendText/:name', (req, res) => {
    calls.push(req.body);
    res.status(201).json({ key: { id: 'MOCK-ONLY' } });
  });
  const restServer = rest.listen(0, '127.0.0.1');
  await once(restServer, 'listening');
  t.after(() => restServer.close());
  const restPort = (restServer.address() as any).port;
  const app = express();
  app.use(express.json());
  app.use('/mcp', (req, res, next) => (req.get('apikey') === 'test-troven-only' ? next() : res.sendStatus(401)));
  app.use('/mcp', buildTrovenMcpRouter({ apiBase: 'http://127.0.0.1:' + restPort }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/mcp';
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    apikey: 'test-troven-only',
  };
  let id = 0;
  async function rpc(method: string, params: any = {}) {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    assert.equal(response.status, 200);
    return response.json() as Promise<any>;
  }
  const unauthorized = await fetch(url, { method: 'POST', body: '{}' });
  assert.equal(unauthorized.status, 401);
  const init = await rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'troven-test', version: '1' },
  });
  assert.equal(init.result.serverInfo.name, 'troven-wpp');
  const listed = await rpc('tools/list');
  assert(listed.result.tools.some((tool: any) => tool.name === 'set_webhook'));
  assert(listed.result.tools.some((tool: any) => tool.name === 'api_request'));
  const instances = await rpc('tools/call', { name: 'list_instances', arguments: {} });
  assert.equal(instances.result.isError, false);
  assert(instances.result.content[0].text.includes('Test'));
  const webhook = await rpc('tools/call', {
    name: 'set_webhook',
    arguments: { instanceName: 'Test', enabled: true, url: 'https://receiver.example/webhook' },
  });
  assert.equal(webhook.result.isError, false);
  assert.deepEqual(calls[0], {
    webhook: {
      enabled: true,
      url: 'https://receiver.example/webhook',
      events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
      byEvents: false,
      base64: false,
    },
  });
  const sent = await rpc('tools/call', {
    name: 'send_text',
    arguments: { instanceName: 'Test', number: '5511999999999', text: 'Local test only' },
  });
  assert.equal(sent.result.isError, false);
  assert.deepEqual(calls[1], { number: '5511999999999', text: 'Local test only' });
  const blocked = await rpc('tools/call', {
    name: 'api_request',
    arguments: { method: 'GET', path: '//attacker.invalid/instance/fetchInstances' },
  });
  assert.equal(blocked.result.isError, true);
  const recursive = await rpc('tools/call', {
    name: 'api_request',
    arguments: { method: 'POST', path: '/mcp', body: {} },
  });
  assert.equal(recursive.result.isError, true);
  assert.equal((await fetch(url, { headers })).status, 405);
});
