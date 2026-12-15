// Original Troven account and same-origin console boundary. Public REST/MCP keep API-key authentication.
import { timingSafeEqual } from 'node:crypto';
import { json, Request, Response, Router } from 'express';
import { AccountError, publicUser, SESSION_DAYS, TrovenAccounts } from '../../troven/accounts';
import { can, hasFullAccess, PERMISSION_MODULES } from '../../troven/permissions';

export function buildTrovenAccountsRouter({
  accounts,
  apiKey,
  serverUrl,
  businessRouter,
}: {
  accounts: TrovenAccounts;
  apiKey: string;
  serverUrl: string;
  businessRouter: Router;
}) {
  const router = Router();
  const origin = new URL(serverUrl).origin;
  const secure = new URL(serverUrl).protocol === 'https:';
  const cookie = 'troven_session';
  const cookieOptions = { httpOnly: true, secure, sameSite: 'strict' as const, path: '/console' };
  const buckets = new Map<string, { count: number; until: number }>();
  const token = (req: Request) => {
    const cookies = (req.headers.cookie || '').split(';').map((part) => part.trim().split('='));
    const matches = cookies.filter(([name]) => name === cookie);
    return matches.length === 1 ? matches[0][1] : '';
  };
  const handle = (fn: (req: Request, res: Response) => Promise<any>) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      next(error);
    }
  };
  function throttle(key: string, limit: number) {
    const now = Date.now();
    for (const [key, value] of buckets) if (value.until <= now) buckets.delete(key);
    if (buckets.size >= 10000 && !buckets.has(key)) throw new AccountError(429, 'Aguarde para tentar novamente.');
    const bucket = buckets.get(key) || { count: 0, until: now + 15 * 60000 };
    buckets.set(key, bucket);
    if (++bucket.count > limit) throw new AccountError(429, 'Muitas tentativas. Tente novamente em 15 minutos.');
  }
  async function setSession(req: Request, res: Response, user: any) {
    await accounts.logout(token(req));
    const session = await accounts.issue(user.id, user.passwordHash);
    res.cookie(cookie, session.token, {
      ...cookieOptions,
      expires: session.expiresAt,
      maxAge: SESSION_DAYS * 86400000,
    });
    return res.json({ user: publicUser(user) });
  }
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    // Custom header blocks HTML forms; exact Origin blocks credentialed cross-origin fetches.
    if (
      req.get('x-troven-request') !== '1' ||
      (req.get('origin') && req.get('origin') !== origin) ||
      req.get('sec-fetch-site') === 'cross-site'
    )
      return res.status(403).json({ message: 'Acesse pelo endereço do painel Tilinq.' });
    if (!['GET', 'HEAD'].includes(req.method) && req.get('origin') !== origin)
      return res.status(403).json({ message: 'Origem da solicitação inválida.' });
    next();
  });
  // Profile photos travel inside the account JSON.
  router.use('/auth', json({ limit: '96kb' }));
  router.get(
    '/auth/status',
    handle(async (_req, res) => res.json({ setupRequired: await accounts.setupRequired() })),
  );
  router.post(
    '/auth/setup',
    handle(async (req, res) => {
      throttle('setup', 10);
      const supplied = typeof req.body?.apiKey === 'string' ? Buffer.from(req.body.apiKey) : Buffer.alloc(0);
      const expected = Buffer.from(apiKey);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
        throw new AccountError(401, 'Chave de administrador incorreta.');
      if (!(await accounts.setupRequired())) throw new AccountError(409, 'O administrador inicial já foi criado.');
      await setSession(req, res, await accounts.setup(req.body));
    }),
  );
  router.post(
    '/auth/login',
    handle(async (req, res) => {
      throttle('login-total', 120);
      throttle(
        'login:' +
          String(req.body?.email || '')
            .trim()
            .toLowerCase()
            .slice(0, 254),
        10,
      );
      await setSession(req, res, await accounts.login(req.body?.email, req.body?.password));
    }),
  );
  router.post(
    '/auth/logout',
    handle(async (req, res) => {
      await accounts.logout(token(req));
      res.clearCookie(cookie, cookieOptions);
      res.json({ ok: true });
    }),
  );
  router.use(async (req, res, next) => {
    try {
      res.locals.trovenUser = await accounts.authenticate(token(req));
      next();
    } catch (error) {
      next(error);
    }
  });
  router.get('/auth/me', (req, res) => res.json({ user: publicUser(res.locals.trovenUser) }));
  router.post(
    '/auth/password',
    handle(async (req, res) => {
      throttle('password:' + res.locals.trovenUser.id, 10);
      const updated = await accounts.changePassword(
        res.locals.trovenUser,
        req.body?.currentPassword,
        req.body?.password,
      );
      await setSession(req, res, updated);
    }),
  );
  router.get('/auth/permission-modules', (_req, res) => res.json({ modules: PERMISSION_MODULES }));
  const allow =
    (...rules: [string, string][]) =>
    (_req: Request, res: Response, next) => {
      if (!rules.some(([module, action]) => can(res.locals.trovenUser, module, action)))
        return res.status(403).json({ message: 'Você não tem permissão para esta operação.' });
      next();
    };
  const manage = (_req: Request, res: Response, next) => {
    try {
      throttle('manage:' + res.locals.trovenUser.id, 60);
      next();
    } catch (error) {
      next(error);
    }
  };
  router.get(
    '/auth/users',
    allow(['users', 'ver'], ['permissions', 'ver']),
    handle(async (_req, res) => {
      const users = await accounts.db.trovenUser.findMany({ orderBy: { createdAt: 'asc' } });
      res.json({ users: users.map(publicUser) });
    }),
  );
  router.post(
    '/auth/users',
    allow(['users', 'criar']),
    manage,
    handle(async (req, res) => {
      res.status(201).json({ user: publicUser(await accounts.create(res.locals.trovenUser, req.body)) });
    }),
  );
  router.patch(
    '/auth/users/:id',
    allow(['users', 'editar']),
    manage,
    handle(async (req, res) => {
      if (typeof req.body?.active === 'boolean') {
        await accounts.manage(res.locals.trovenUser, req.params.id, 'active', req.body.active);
        return res.json({ ok: true });
      }
      res.json({ user: publicUser(await accounts.update(res.locals.trovenUser, req.params.id, req.body)) });
    }),
  );
  router.post(
    '/auth/users/:id/password',
    allow(['users', 'editar']),
    manage,
    handle(async (req, res) => {
      await accounts.manage(res.locals.trovenUser, req.params.id, 'password', req.body?.password);
      res.json({ ok: true });
    }),
  );
  router.delete(
    '/auth/users/:id',
    allow(['users', 'excluir']),
    manage,
    handle(async (req, res) => {
      await accounts.remove(res.locals.trovenUser, req.params.id);
      res.json({ ok: true });
    }),
  );
  router.put(
    '/auth/users/:id/permissions',
    allow(['permissions', 'editar']),
    manage,
    handle(async (req, res) => {
      res.json({ user: publicUser(await accounts.setPermissions(res.locals.trovenUser, req.params.id, req.body)) });
    }),
  );
  // Narrow browser access to the operations exposed by this console; no global key is returned to JavaScript.
  // Each operation also requires the matching user permission.
  const messages =
    /^\/message\/(sendText|sendMedia|sendWhatsAppAudio|sendSticker|sendPtv|sendButtons|sendList|sendCarousel|sendPoll|sendLocation|sendContact|sendReaction)\/[^/]+$/;
  const allowed: [string, RegExp, string, string][] = [
    ['GET', /^\/instance\/fetchInstances$/, 'instances', 'ver'],
    ['GET', /^\/instance\/connectionState\/[^/]+$/, 'instances', 'ver'],
    ['POST', /^\/instance\/create$/, 'instances', 'criar'],
    ['GET', /^\/instance\/connect\/[^/]+$/, 'instances', 'conectar'],
    ['POST', /^\/instance\/restart\/[^/]+$/, 'instances', 'conectar'],
    ['DELETE', /^\/instance\/logout\/[^/]+$/, 'instances', 'conectar'],
    ['DELETE', /^\/instance\/delete\/[^/]+$/, 'instances', 'excluir'],
    ['POST', messages, 'messages', 'ver'],
    ['GET', /^\/group\/(fetchAllGroups|participants)\/[^/]+$/, 'chat', 'ver'],
    ['POST', /^\/chat\/(findChats|findMessages|searchMessages|resolveContacts|fetchProfilePictureUrl|getBase64FromMediaMessage|markMessageAsRead)\/[^/]+$/, 'chat', 'ver'],
    ['POST', /^\/chat\/(archiveChat|markChatUnread)\/[^/]+$/, 'chat', 'editar'],
    ['DELETE', /^\/chat\/(deleteChat|deleteMessageForEveryone)\/[^/]+$/, 'chat', 'excluir'],
    ['POST', /^\/chat\/updateMessage\/[^/]+$/, 'messages', 'ver'],
    ['GET', /^\/settings\/find\/[^/]+$/, 'behavior', 'ver'],
    ['POST', /^\/settings\/set\/[^/]+$/, 'behavior', 'editar'],
    ['GET', /^\/(webhook|websocket)\/find\/[^/]+$/, 'webhook', 'ver'],
    ['POST', /^\/(webhook|websocket)\/set\/[^/]+$/, 'webhook', 'editar'],
    ['GET', /^\/proxy\/find\/[^/]+$/, 'proxy', 'ver'],
    ['POST', /^\/proxy\/set\/[^/]+$/, 'proxy', 'editar'],
    ['GET', /^\/chatwoot\/find\/[^/]+$/, 'chatwoot', 'ver'],
    ['POST', /^\/chatwoot\/set\/[^/]+$/, 'chatwoot', 'editar'],
  ];
  // File uploads travel as base64 inside the JSON body, so only those routes accept a large payload.
  const mediaBody = json({ limit: '24mb' });
  const smallBody = json({ limit: '1mb' });
  router.use(
    '/api',
    (req, res, next) =>
      (/^\/message\/(sendMedia|sendWhatsAppAudio|sendSticker|sendPtv)\//.test(req.path) ? mediaBody : smallBody)(
        req,
        res,
        next,
      ),
    (req, res, next) => {
      const rule = allowed.find(([method, pattern]) => method === req.method && pattern.test(req.path));
      if (!rule) return res.status(404).json({ message: 'Operação indisponível no painel.' });
      const user = res.locals.trovenUser;
      if (!can(user, rule[2], rule[3]))
        return res.status(403).json({ message: 'Você não tem permissão para esta operação.' });
      req.headers.apikey = apiKey;
      // Archiving and marking as unread from the console never touch the phone, whatever the browser sends.
      if (/^\/chat\/(archiveChat|markChatUnread)\//.test(req.path)) req.body = { ...req.body, panelOnly: true };
      const full = hasFullAccess(user);
      // Creation accepts many settings at once: limited users may only send what they are allowed to configure.
      if (!full && req.path === '/instance/create') {
        const { instanceName, integration, qrcode, webhook } = req.body || {};
        req.body = { instanceName, integration, qrcode, ...(can(user, 'webhook', 'editar') && { webhook }) };
      }
      // Instance responses embed the token and integration credentials; strip what the user may not see.
      if (!full && /^\/instance\/(fetchInstances|create)$/.test(req.path)) {
        const hidden: Record<string, undefined> = { Rabbitmq: undefined, Sqs: undefined, Nats: undefined };
        if (!can(user, 'instances', 'ver_token')) Object.assign(hidden, { token: undefined, hash: undefined });
        if (!can(user, 'proxy')) hidden.Proxy = undefined;
        if (!can(user, 'chatwoot')) hidden.Chatwoot = undefined;
        const strip = (row: any) => (row && typeof row === 'object' ? { ...row, ...hidden } : row);
        const send = res.json.bind(res);
        res.json = (body: any) => send(Array.isArray(body) ? body.map(strip) : strip(body));
      }
      next();
    },
    businessRouter,
  );
  router.use((_req, res) => res.status(404).json({ message: 'Rota não encontrada.' }));
  router.use((error, _req, res, _next) => {
    const status =
      error instanceof AccountError
        ? error.status
        : error.type === 'entity.too.large'
          ? 413
          : error.type === 'entity.parse.failed'
            ? 400
            : 500;
    if (status === 429) res.set('Retry-After', '900');
    res
      .status(status)
      .json({ message: status === 500 ? 'Não foi possível concluir. Tente novamente.' : error.message });
  });
  return router;
}
