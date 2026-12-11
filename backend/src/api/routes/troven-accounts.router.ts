// Original Troven account and same-origin console boundary. Public REST/MCP keep API-key authentication.
import { timingSafeEqual } from 'node:crypto';
import { json, Request, Response, Router } from 'express';
import { AccountError, isAdmin, publicUser, SESSION_DAYS, TrovenAccounts } from '../../troven/accounts';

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
      return res.status(403).json({ message: 'Acesse pelo endereço do painel Troven.' });
    if (!['GET', 'HEAD'].includes(req.method) && req.get('origin') !== origin)
      return res.status(403).json({ message: 'Origem da solicitação inválida.' });
    next();
  });
  router.use('/auth', json({ limit: '16kb' }));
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
  router.use('/auth/users', (_req, res, next) => {
    if (!isAdmin(res.locals.trovenUser))
      return res.status(403).json({ message: 'Somente administradores gerenciam contas.' });
    next();
  });
  router.get(
    '/auth/users',
    handle(async (_req, res) => {
      const users = await accounts.db.trovenUser.findMany({ orderBy: { createdAt: 'asc' } });
      res.json({ users: users.map(publicUser) });
    }),
  );
  router.post(
    '/auth/users',
    handle(async (req, res) => {
      throttle('manage:' + res.locals.trovenUser.id, 30);
      res.status(201).json({ user: publicUser(await accounts.create(req.body)) });
    }),
  );
  router.patch(
    '/auth/users/:id',
    handle(async (req, res) => {
      await accounts.manage(res.locals.trovenUser, req.params.id, 'active', req.body?.active);
      res.json({ ok: true });
    }),
  );
  router.post(
    '/auth/users/:id/password',
    handle(async (req, res) => {
      throttle('manage:' + res.locals.trovenUser.id, 30);
      await accounts.manage(res.locals.trovenUser, req.params.id, 'password', req.body?.password);
      res.json({ ok: true });
    }),
  );
  // Narrow browser access to the operations exposed by this console; no global key is returned to JavaScript.
  const allowed = [
    ['GET', /^\/instance\/fetchInstances$/],
    ['POST', /^\/instance\/create$/],
    ['GET', /^\/instance\/(connect|connectionState)\/[^/]+$/],
    ['DELETE', /^\/instance\/delete\/[^/]+$/],
    [
      'POST',
      /^\/message\/(sendText|sendMedia|sendWhatsAppAudio|sendSticker|sendPtv|sendButtons|sendList|sendCarousel|sendPoll|sendLocation|sendContact|sendReaction)\/[^/]+$/,
    ],
    ['POST', /^\/instance\/restart\/[^/]+$/],
    ['DELETE', /^\/instance\/logout\/[^/]+$/],
    ['GET', /^\/(webhook|websocket|settings|proxy|chatwoot)\/find\/[^/]+$/],
    ['POST', /^\/(webhook|websocket|settings|proxy|chatwoot)\/set\/[^/]+$/],
  ] as const;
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
      if (!allowed.some(([method, pattern]) => method === req.method && pattern.test(req.path)))
        return res.status(404).json({ message: 'Operação indisponível no painel.' });
      req.headers.apikey = apiKey;
      // Proxy and Chatwoot settings hold third-party credentials: administrators only.
      const admin = isAdmin(res.locals.trovenUser);
      if (!admin && /^\/(proxy|chatwoot)\//.test(req.path))
        return res.status(403).json({ message: 'Somente administradores acessam esta configuração.' });
      // The instance list embeds integration credentials; members receive it without them.
      if (!admin && req.path === '/instance/fetchInstances') {
        const send = res.json.bind(res);
        const hidden = { token: undefined, Proxy: undefined, Chatwoot: undefined, Rabbitmq: undefined, Sqs: undefined, Nats: undefined };
        res.json = (body: any) =>
          send(Array.isArray(body) ? body.map((row) => (row && typeof row === 'object' ? { ...row, ...hidden } : row)) : body);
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
