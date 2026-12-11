// In-memory Prisma boundary for HTTP/security tests; real migrations and persistence run in image CI.
export function accountTestDb() {
  const users = new Map<string, any>(),
    sessions = new Map<string, any>();
  let bootstrap = false,
    sequence = 0;
  const db: any = {
    trovenBootstrap: {
      findUnique: async () => (bootstrap ? { id: 'initialized' } : null),
      create: async () => {
        if (bootstrap) throw Object.assign(Error('duplicate'), { code: 'P2002' });
        bootstrap = true;
        return {};
      },
    },
    trovenUser: {
      findUnique: async ({ where }) =>
        [...users.values()].find((u) => (where.id ? u.id === where.id : u.email === where.email)) || null,
      findMany: async () => [...users.values()],
      create: async ({ data }) => {
        if ([...users.values()].some((u) => u.email === data.email))
          throw Object.assign(Error('duplicate'), { code: 'P2002' });
        const user = { id: String(++sequence), active: true, permissions: null, photo: null, createdAt: new Date(), ...data };
        users.set(user.id, user);
        return user;
      },
      update: async ({ where, data }) => {
        if (data.email && [...users.values()].some((u) => u.email === data.email && u.id !== where.id))
          throw Object.assign(Error('duplicate'), { code: 'P2002' });
        const user = { ...users.get(where.id), ...data };
        users.set(user.id, user);
        return user;
      },
      delete: async ({ where }) => {
        for (const [id, s] of sessions) if (s.userId === where.id) sessions.delete(id);
        users.delete(where.id);
        return {};
      },
    },
    trovenSession: {
      create: async ({ data }) => {
        sessions.set(data.id, data);
        return data;
      },
      findUnique: async ({ where }) => {
        const s = sessions.get(where.id);
        return s ? { ...s, user: users.get(s.userId) } : null;
      },
      deleteMany: async ({ where }) => {
        for (const [id, s] of sessions)
          if (where.id === id || where.userId === s.userId || (where.expiresAt && s.expiresAt < where.expiresAt.lt))
            sessions.delete(id);
        return {};
      },
    },
    $transaction: async (fn) => (typeof fn === 'function' ? fn(db) : Promise.all(fn)),
  };
  return { db, users, sessions };
}
