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
