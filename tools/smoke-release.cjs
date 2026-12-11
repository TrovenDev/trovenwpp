// Runs only against a fresh, isolated GitHub Actions stack; never points at a VPS.
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:18080';
const key = 'troven-ci-only-not-a-production-key';
async function call(path, method = 'GET', body, authenticated = true) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(authenticated ? { apikey: key } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  return { response, text: await response.text() };
}
(async () => {
  const deadline = Date.now() + 150000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const result = await call('/instance/fetchInstances'); if (result.response.ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  assert(ready, 'Fresh API did not become ready without external activation');
  const denied = await call('/instance/fetchInstances', 'GET', undefined, false);
  assert.equal(denied.response.status, 401);
  const ui = await call('/manager/');
  assert(ui.text.includes('Troven WPP')); assert(ui.text.includes('lucide.svg'));
  assert(!ui.text.includes('activation-code')); assert(ui.text.includes('webhook-dialog'));
  assert.equal((await call('/license/status')).response.status, 404);
  const spec = await call('/docs/openapi.json');
  assert.equal(spec.response.status, 200);
  assert.equal(JSON.parse(spec.text).info.title, 'Troven WPP API');
  const catalog = JSON.parse((await call('/docs/catalog.json')).text);
  assert.equal(catalog.operations.length, 188);
  const name = 'Troven smoke isolated';
  const created = await call('/instance/create', 'POST', { instanceName: name, integration: 'WHATSAPP-BAILEYS', qrcode: false });
  assert.equal(created.response.status, 201, created.text);
  const webhook = { enabled: true, url: 'https://receiver.example/webhook', events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'], base64: false, byEvents: false, headers: {} };
  const saved = await call('/webhook/set/' + encodeURIComponent(name), 'POST', { webhook });
  assert.equal(saved.response.status, 201, saved.text);
  const found = JSON.parse((await call('/webhook/find/' + encodeURIComponent(name))).text);
  assert.equal(found.url, webhook.url); assert.equal(found.enabled, true);
  const mcp = await fetch(base + '/mcp', { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } }) });
  assert.equal(mcp.status, 200); assert.equal((await mcp.json()).result.serverInfo.name, 'troven-wpp');
  const removed = await call('/instance/delete/' + encodeURIComponent(name), 'DELETE');
  assert.equal(removed.response.status, 200, removed.text);
  console.log('PASS: fresh DB startup without activation, API auth, Troven/Lucide UI, 188-route docs, instance create/delete, webhook persistence and MCP initialize. No WhatsApp account paired.');
})().catch(error => { console.error(error); process.exitCode = 1; });
