import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { buildTrovenAccountsRouter } from '../../src/api/routes/troven-accounts.router';
import { digest, hashPassword, TrovenAccounts, verifyPassword } from '../../src/troven/accounts';

import { accountTestDb } from './account-fixture';

test('passwords use random salted scrypt hashes and reject invalid or wrong passwords', async () => {
  const a = await hashPassword('troven-test-password-only');
  const b = await hashPassword('troven-test-password-only');
  assert.notEqual(a, b);
  assert(!a.includes('troven-test-password-only'));
  assert(await verifyPassword('troven-test-password-only', a));
  assert.equal(await verifyPassword('wrong-password', a), false);
  await assert.rejects(hashPassword('short'));
});

test('persistent team sessions, first-admin setup, CSRF, permissions and revocation', async (t) => {
  const { db, users, sessions } = accountTestDb();
  const accounts = new TrovenAccounts(db);
  const rest = express.Router();
  rest.get('/instance/fetchInstances', (req, res) => {
    assert.equal(req.get('apikey'), 'ci-global-key');
    res.json([{ name: 'Shared', token: 'instance-token', Proxy: { password: 'secret' }, Chatwoot: { token: 'secret' } }]);
  });
  rest.get('/settings/find/:name', (_req, res) => res.json({ rejectCall: false }));
  rest.get('/proxy/find/:name', (_req, res) => res.json({ enabled: false }));
  rest.get('/chatwoot/find/:name', (_req, res) => res.json({ enabled: false }));
  rest.post('/message/:kind/:name', (req, res) => res.json({ size: String(req.body?.media || '').length }));
  const app = express();
  app.use(
    '/console',
    buildTrovenAccountsRouter({
      accounts,
      apiKey: 'ci-global-key',
      serverUrl: 'https://wpp.example',
      businessRouter: rest,
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + (server.address() as any).port + '/console';
  async function call(path: string, method = 'GET', body?: any, cookie = '', origin = 'https://wpp.example') {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-troven-request': '1',
        Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return {
      status: response.status,
      data: (await response.json()) as any,
      cookie: response.headers.get('set-cookie') || '',
    };
  }
  assert.equal((await call('/auth/status')).data.setupRequired, true);
  assert.equal((await call('/api/instance/fetchInstances')).status, 401);
  const payload = {
    name: 'Owner',
    email: 'OWNER@example.com',
    password: 'troven-test-password-only',
    apiKey: 'ci-global-key',
  };
  assert.equal((await call('/auth/setup', 'POST', { ...payload, apiKey: 'wrong' })).status, 401);
  assert.equal((await call('/auth/setup', 'POST', payload, '', 'https://evil.example')).status, 403);
  const setup = await call('/auth/setup', 'POST', payload);
  assert.equal(setup.status, 200);
  assert.equal(setup.data.user.email, 'owner@example.com');
  assert.equal(setup.data.user.role, 'owner');
  assert(!JSON.stringify(setup.data).includes('passwordHash'));
  for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/console', 'Max-Age=2592000'])
    assert(setup.cookie.includes(attribute), attribute);
  const ownerCookie = setup.cookie.split(';')[0];
  const rawToken = ownerCookie.split('=')[1];
  assert(sessions.has(digest(rawToken)));
  assert(!sessions.has(rawToken));
  // New HTTP request represents a reload; a new service instance represents a process restart.
  assert.equal((await call('/auth/me', 'GET', undefined, ownerCookie)).data.user.name, 'Owner');
  assert.equal((await new TrovenAccounts(db).authenticate(rawToken)).email, 'owner@example.com');
  assert.equal((await call('/auth/setup', 'POST', payload)).status, 409);
  const ownerInstances = await call('/api/instance/fetchInstances', 'GET', undefined, ownerCookie);
  assert.equal(ownerInstances.data[0].name, 'Shared');
  assert.equal(ownerInstances.data[0].token, 'instance-token');
  assert.equal((await call('/api/license/status', 'GET', undefined, ownerCookie)).status, 404);
  assert.equal((await call('/auth/users', 'GET', undefined, ownerCookie, 'https://evil.example')).status, 403);
  const created = await call(
    '/auth/users',
    'POST',
    { name: 'Member', email: 'member@example.com', password: payload.password, role: 'member' },
    ownerCookie,
  );
  assert.equal(created.status, 201);
  assert.equal((await call('/auth/users', 'POST', { ...payload, role: 'owner' }, ownerCookie)).status, 400);
  const login = await call('/auth/login', 'POST', { email: 'member@example.com', password: payload.password });
  const memberCookie = login.cookie.split(';')[0];
  assert.equal(login.status, 200);
  assert.equal((await call('/auth/users', 'GET', undefined, memberCookie)).status, 403);
  assert.equal((await call('/auth/users', 'POST', payload, memberCookie)).status, 403);
  // Accounts start with no permission at all.
  assert.equal((await call('/api/instance/fetchInstances', 'GET', undefined, memberCookie)).status, 403);
  assert.equal((await call('/api/message/sendText/Shared', 'POST', {}, memberCookie)).status, 403);
  // Accounts created before permissions existed (NULL) keep the access members always had.
  users.get(created.data.user.id).permissions = null;
  const memberInstances = await call('/api/instance/fetchInstances', 'GET', undefined, memberCookie);
  assert.equal(memberInstances.status, 200);
  assert.equal(memberInstances.data[0].name, 'Shared');
  assert.equal(memberInstances.data[0].token, undefined, 'Members never receive instance tokens');
  assert.equal(memberInstances.data[0].Proxy, undefined);
  assert.equal(memberInstances.data[0].Chatwoot, undefined);
  assert.equal((await call('/api/settings/find/Shared', 'GET', undefined, memberCookie)).status, 200);
  for (const kind of ['sendText', 'sendMedia', 'sendButtons', 'sendList', 'sendCarousel', 'sendPoll', 'sendReaction'])
    assert.equal((await call('/api/message/' + kind + '/Shared', 'POST', {}, memberCookie)).status, 200, kind);
  assert.equal((await call('/api/message/sendTemplate/Shared', 'POST', {}, memberCookie)).status, 404);
  // Only file routes accept payloads above 1 MB.
  const file = { media: 'A'.repeat(2 * 1024 * 1024) };
  assert.equal((await call('/api/message/sendMedia/Shared', 'POST', file, memberCookie)).data.size, file.media.length);
  assert.equal((await call('/api/message/sendText/Shared', 'POST', file, memberCookie)).status, 413);
  for (const path of ['/api/proxy/find/Shared', '/api/chatwoot/find/Shared']) {
    assert.equal((await call(path, 'GET', undefined, memberCookie)).status, 403);
    assert.equal((await call(path, 'GET', undefined, ownerCookie)).status, 200);
  }
  assert.equal((await call('/auth/users/' + setup.data.user.id, 'PATCH', { active: false }, ownerCookie)).status, 403);
  assert.equal(
    (await call('/auth/users/' + created.data.user.id, 'PATCH', { active: false }, ownerCookie)).status,
    200,
  );
  assert.equal((await call('/auth/me', 'GET', undefined, memberCookie)).status, 401);
  assert.equal(
    (await call('/auth/login', 'POST', { email: 'member@example.com', password: payload.password })).status,
    401,
  );
  const previousPasswordHash = users.get(setup.data.user.id).passwordHash;
  const changed = await call(
    '/auth/password',
    'POST',
    { currentPassword: payload.password, password: 'replacement-password-ci' },
    ownerCookie,
  );
  assert.equal(changed.status, 200);
  const racingLogin = await accounts.issue(setup.data.user.id, previousPasswordHash);
  await assert.rejects(
    accounts.authenticate(racingLogin.token),
    'Old-password login cannot survive a concurrent reset',
  );
  assert.equal((await call('/auth/me', 'GET', undefined, ownerCookie)).status, 401);
  const newCookie = changed.cookie.split(';')[0];
  assert.equal((await call('/auth/me', 'GET', undefined, newCookie)).status, 200);
  assert.equal((await call('/auth/logout', 'POST', {}, newCookie)).status, 200);
  assert.equal((await call('/auth/me', 'GET', undefined, newCookie)).status, 401);
  const expired = await accounts.issue(setup.data.user.id);
  sessions.get(digest(expired.token)).expiresAt = new Date(0);
  await assert.rejects(accounts.authenticate(expired.token));
  assert.equal(users.size, 2);
  for (let i = 0; i < 11; i++) {
    const result = await call('/auth/login', 'POST', { email: 'missing@example.com', password: 'no' });
    assert.equal(result.status, i < 10 ? 401 : 429);
  }
});

test('per-user permissions: module actions, escalation limits and protected accounts', async (t) => {
  const { db, users } = accountTestDb();
  const rest = express.Router();
  rest.get('/instance/fetchInstances', (_req, res) => res.json([{ name: 'Shared', token: 'instance-token' }]));
  rest.post('/instance/create', (req, res) => res.json({ sent: req.body, hash: 'instance-token' }));
  rest.get('/proxy/find/:name', (_req, res) => res.json({ enabled: false }));
  const app = express();
  app.use(
    '/console',
    buildTrovenAccountsRouter({
      accounts: new TrovenAccounts(db),
      apiKey: 'ci-global-key',
      serverUrl: 'https://wpp.example',
      businessRouter: rest,
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + (server.address() as any).port + '/console';
  async function call(path: string, method = 'GET', body?: any, cookie = '') {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-troven-request': '1', Origin: 'https://wpp.example', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: (await response.json()) as any, cookie: response.headers.get('set-cookie') || '' };
  }
  const password = 'troven-test-password-only';
  const owner = await call('/auth/setup', 'POST', { name: 'Owner', email: 'owner@example.com', password, apiKey: 'ci-global-key' });
  const ownerCookie = owner.cookie.split(';')[0];
  async function account(name: string) {
    const made = await call('/auth/users', 'POST', { name, email: name + '@example.com', password }, ownerCookie);
    assert.equal(made.status, 201);
    assert.equal(made.data.user.full, false);
    assert.deepEqual(made.data.user.permissions, {});
    const login = await call('/auth/login', 'POST', { email: name + '@example.com', password });
    return { id: made.data.user.id as string, cookie: login.cookie.split(';')[0] };
  }
  const ana = await account('ana');
  const bia = await account('bia');
  const carl = await account('carl');
  const grant = (who: { id: string }, permissions: any, full = false, cookie = ownerCookie) =>
    call('/auth/users/' + who.id + '/permissions', 'PUT', { full, permissions }, cookie);

  assert.equal((await call('/auth/users', 'GET', undefined, ana.cookie)).status, 403);
  assert.equal((await call('/auth/permission-modules', 'GET', undefined, ana.cookie)).data.modules.length, 10);
  // An action without "ver" is dropped.
  assert.deepEqual((await grant(bia, { instances: ['criar'] })).data.user.permissions, {});
  assert.equal(
    (await grant(ana, { users: ['ver', 'criar', 'editar', 'excluir'], permissions: ['ver', 'editar'], instances: ['ver', 'criar', 'ver_token'], bogus: ['ver'] })).status,
    200,
  );
  assert.deepEqual(Object.keys(users.get(ana.id) && JSON.parse(users.get(ana.id).permissions)).sort(), ['instances', 'permissions', 'users']);
  assert.equal((await call('/auth/users', 'GET', undefined, ana.cookie)).status, 200);

  // Instance tokens and creation payloads follow the instance permissions.
  const anaCreate = await call('/api/instance/create', 'POST', { instanceName: 'x', proxyHost: 'evil', token: 'chosen' }, ana.cookie);
  assert.equal(anaCreate.data.hash, 'instance-token');
  assert.deepEqual(anaCreate.data.sent, { instanceName: 'x' });
  assert.equal((await grant(bia, { instances: ['ver', 'criar'] })).status, 200);
  const biaCreate = await call('/api/instance/create', 'POST', { instanceName: 'y' }, bia.cookie);
  assert.equal(biaCreate.data.hash, undefined, 'No token without the token permission');
  assert.equal((await call('/api/instance/fetchInstances', 'GET', undefined, bia.cookie)).data[0].token, undefined);
  assert.equal((await call('/api/instance/fetchInstances', 'GET', undefined, ana.cookie)).data[0].token, 'instance-token');
  assert.equal((await call('/api/instance/delete/Shared', 'DELETE', undefined, bia.cookie)).status, 403);
  assert.equal((await call('/api/message/sendText/Shared', 'POST', {}, bia.cookie)).status, 403);
  assert.equal((await call('/api/webhook/set/Shared', 'POST', {}, bia.cookie)).status, 403);

  // Nobody hands out access they do not have, nor reaches the owner or full-access accounts.
  assert.equal((await grant(bia, { messages: ['ver'] }, false, ana.cookie)).status, 403, 'ana has no messages permission');
  assert.equal((await grant(bia, { instances: ['ver', 'ver_token'] }, false, ana.cookie)).status, 200);
  assert.equal((await grant(bia, {}, true, ana.cookie)).status, 403, 'only full access grants full access');
  assert.equal((await grant(ana, {}, false, ana.cookie)).status, 403, 'no editing own permissions');
  assert.equal((await grant(owner.data.user, {}, false, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users', 'POST', { name: 'Z', email: 'z@example.com', password, role: 'admin' }, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + owner.data.user.id, 'PATCH', { name: 'Hacked', email: 'owner@example.com' }, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + owner.data.user.id + '/password', 'POST', { password: 'another-long-password-1' }, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + owner.data.user.id, 'DELETE', undefined, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + ana.id, 'DELETE', undefined, ana.cookie)).status, 403, 'no deleting yourself');

  // Full access is a normal account that only other full-access accounts can touch.
  assert.equal((await grant(carl, {}, true)).data.user.role, 'admin');
  assert.equal((await call('/api/proxy/find/Shared', 'GET', undefined, carl.cookie)).status, 200);
  assert.equal((await call('/auth/users/' + carl.id + '/password', 'POST', { password: 'another-long-password-1' }, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + carl.id, 'DELETE', undefined, ana.cookie)).status, 403);
  assert.equal((await grant(carl, { messages: ['ver'] }, false, ana.cookie)).status, 403);

  // Profile edits: valid photo, invalid photo, duplicate e-mail.
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const edited = await call('/auth/users/' + bia.id, 'PATCH', { name: 'Bia Souza', email: 'bia@example.com', photo }, ana.cookie);
  assert.equal(edited.status, 200);
  assert.equal(edited.data.user.photo, photo);
  assert.equal((await call('/auth/users/' + bia.id, 'PATCH', { name: 'Bia', email: 'bia@example.com', photo: 'javascript:alert(1)' }, ana.cookie)).status, 400);
  assert.equal((await call('/auth/users/' + bia.id, 'PATCH', { name: 'Bia', email: 'ana@example.com' }, ana.cookie)).status, 409);

  // Deleting removes the account and its sessions.
  assert.equal((await call('/auth/users/' + bia.id, 'DELETE', undefined, ana.cookie)).status, 200);
  assert.equal((await call('/auth/me', 'GET', undefined, bia.cookie)).status, 401);
  assert.equal((await call('/auth/users/' + carl.id, 'DELETE', undefined, ownerCookie)).status, 200);
  assert.equal(users.size, 2);
  // Permission changes apply on the next request, without a new login.
  assert.equal((await grant(ana, { users: ['ver'] })).status, 200);
  assert.equal((await call('/api/instance/fetchInstances', 'GET', undefined, ana.cookie)).status, 403);
  assert.equal((await call('/auth/users/' + ana.id, 'PATCH', { name: 'Ana', email: 'ana@example.com' }, ana.cookie)).status, 403);
});
