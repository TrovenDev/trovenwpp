// Runs only against a fresh, isolated GitHub Actions stack; never points at a VPS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
  async function account(path, method='GET', body, cookie='') {
    const response=await fetch(base+'/console/auth'+path,{method,headers:{'Content-Type':'application/json','x-troven-request':'1',Origin:base,...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')||''};
  }
  const sessionFile='validation/troven-ci-session.json';
  if(process.argv.includes('--accounts-restart')) {
    const {cookie}=JSON.parse(fs.readFileSync(sessionFile,'utf8'));
    const restored=await account('/me','GET',undefined,cookie);
    assert.equal(restored.status,200,JSON.stringify(restored.data));
    assert.equal(restored.data.user.email,'owner-ci@example.com');
    assert.equal((await account('/status')).data.setupRequired,false);
    assert.equal((await account('/logout','POST',{},cookie)).status,200);
    assert.equal((await account('/me','GET',undefined,cookie)).status,401);
    fs.unlinkSync(sessionFile);
    console.log('PASS: account and session persist across actual API container restart; logout revokes persisted session.');
    return;
  }
  const denied = await call('/instance/fetchInstances', 'GET', undefined, false);
  assert.equal(denied.response.status, 401);
  const ui = await call('/manager/');
  assert(ui.text.includes('Tilinq')); assert(ui.text.includes('lucide.svg'));
  assert(!ui.text.includes('activation-code')); assert(ui.text.includes('webhook-form'));
  assert.equal((await call('/license/status')).response.status, 404);
  const spec = await call('/docs/openapi.json');
  assert.equal(spec.response.status, 200);
  assert.equal(JSON.parse(spec.text).info.title, 'Troven WPP API');
  const catalog = JSON.parse((await call('/docs/catalog.json')).text);
  assert.equal(catalog.operations.length, 191);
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
  // Conversation queries and deletion run real SQL; the instance is not paired, so only server data is touched.
  const chats = await call('/chat/findChats/' + encodeURIComponent(name), 'POST', {});
  assert.equal(chats.response.status, 200, chats.text); assert.deepEqual(JSON.parse(chats.text), []);
  for (const body of [{ text: '50%_off' }, { remoteJid: '5511999999999', text: 'oi', from: 0, to: 2000000000 }, { from: 1 }]) {
    const found = await call('/chat/searchMessages/' + encodeURIComponent(name), 'POST', body);
    assert.equal(found.response.status, 200, found.text); assert.deepEqual(JSON.parse(found.text), []);
  }
  const people = await call('/chat/resolveContacts/' + encodeURIComponent(name), 'POST', { jids: ['5511999999999@s.whatsapp.net', '123456789012345@lid'] });
  assert.equal(people.response.status, 200, people.text);
  assert.deepEqual(JSON.parse(people.text).map((item) => item.phone), ['5511999999999', null]);
  const archived = await call('/chat/archiveChat/' + encodeURIComponent(name), 'POST', { chat: '5511999999999', archive: true, panelOnly: true });
  assert.equal(archived.response.status, 201, archived.text);
  const unread = await call('/chat/markChatUnread/' + encodeURIComponent(name), 'POST', { chat: '5511999999999', panelOnly: true });
  assert.equal(unread.response.status, 201, unread.text);
  const erased = await call('/chat/deleteChat/' + encodeURIComponent(name), 'DELETE', { chat: '5511999999999' });
  assert.equal(erased.response.status, 200, erased.text); assert.equal(JSON.parse(erased.text).deletedOnPhone, false);
  const removed = await call('/instance/delete/' + encodeURIComponent(name), 'DELETE');
  assert.equal(removed.response.status, 200, removed.text);
  assert.equal((await account('/status')).data.setupRequired,true);
  const owner=await account('/setup','POST',{name:'CI owner',email:'owner-ci@example.com',password:'troven-ci-account-only',apiKey:key});
  assert.equal(owner.status,200,JSON.stringify(owner.data));
  assert(owner.cookie.includes('HttpOnly'));assert(owner.cookie.includes('SameSite=Strict'));
  const cookie=owner.cookie.split(';')[0];
  assert.equal((await account('/me','GET',undefined,cookie)).status,200);
  const member=await account('/users','POST',{name:'CI member',email:'member-ci@example.com',password:'troven-ci-account-only',role:'member'},cookie);
  assert.equal(member.status,201,JSON.stringify(member.data));
  const memberLogin=await account('/login','POST',{email:'member-ci@example.com',password:'troven-ci-account-only'});
  assert.equal(memberLogin.status,200);
  const memberCookie=memberLogin.cookie.split(';')[0];
  assert.equal((await account('/users','GET',undefined,memberCookie)).status,403);
  const memberHeaders={Cookie:memberCookie,'x-troven-request':'1'};
  assert.equal((await fetch(base+'/console/api/instance/fetchInstances',{headers:memberHeaders})).status,403,'new accounts start without permissions');
  const granted=await account('/users/'+member.data.user.id+'/permissions','PUT',{full:false,permissions:{instances:['ver']}},cookie);
  assert.equal(granted.status,200,JSON.stringify(granted.data));
  const consoleApi=await fetch(base+'/console/api/instance/fetchInstances',{headers:memberHeaders});
  assert.equal(consoleApi.status,200);
  assert.equal((await fetch(base+'/console/api/instance/delete/x',{method:'DELETE',headers:memberHeaders})).status,403);
  assert.equal((await fetch(base+'/instance/fetchInstances',{headers:{Cookie:memberCookie}})).status,401);
  assert.equal((await account('/users/'+member.data.user.id,'PATCH',{active:false},cookie)).status,200);
  assert.equal((await account('/me','GET',undefined,memberCookie)).status,401);
  fs.mkdirSync('validation',{recursive:true});fs.writeFileSync(sessionFile,JSON.stringify({cookie}),{mode:0o600});
  console.log('PASS: real database first-admin creation, account login, shared instances, member management denied and disable revokes sessions.');
  console.log('PASS: fresh DB startup without activation, API auth, Troven/Lucide UI, 191-route docs, instance create/delete, webhook persistence and MCP initialize. No WhatsApp account paired.');
})().catch(error => { console.error(error); process.exitCode = 1; });
