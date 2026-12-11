// Original Troven team accounts. Passwords and opaque sessions never leave the server.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

import { can, hasFullAccess, permissionsOf, sanitizePermissions } from './permissions';

export const SESSION_DAYS = 30;
export const publicUser = (user: any) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  active: user.active,
  full: hasFullAccess(user),
  permissions: permissionsOf(user),
  photo: user.photo || '',
  createdAt: user.createdAt,
});
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export class AccountError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}
export function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128)
    throw new AccountError(400, 'Use uma senha entre 12 e 128 caracteres.');
}
export async function hashPassword(password: string) {
  validatePassword(password);
  const salt = randomBytes(24).toString('hex');
  return `scrypt-v1:${salt}:${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: unknown, encoded: string) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const [version, salt, hash] = encoded.split(':');
  if (version !== 'scrypt-v1' || !/^[a-f0-9]{48}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash)) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex'));
}
export function profileInput(input: any) {
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    throw new AccountError(400, 'Informe um e-mail válido.');
  if (!name || name.length > 100) throw new AccountError(400, 'Informe um nome com até 100 caracteres.');
  return { email, name };
}
// Photos are small data URLs resized by the panel before upload.
export function photoInput(value: unknown) {
  if (value === undefined || value === null || value === '') return null;
  if (
    typeof value !== 'string' ||
    value.length > 60000 ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
  )
    throw new AccountError(400, 'Use uma foto PNG, JPG ou WebP de tamanho pequeno.');
  return value;
}
export function accountInput(input: any) {
  const profile = profileInput(input);
  validatePassword(input.password);
  return { ...profile, password: input.password as string };
}
// The first administrator is only changed by themselves; full-access accounts only by other full-access accounts.
function protect(actor: any, target: any) {
  if (target.role === 'owner' && actor.id !== target.id)
    throw new AccountError(403, 'O administrador inicial só pode ser alterado por ele mesmo.');
  if (hasFullAccess(target) && !hasFullAccess(actor))
    throw new AccountError(403, 'Somente quem tem permissão total altera esta conta.');
}

export class TrovenAccounts {
  // Limit expensive password derivations to two concurrent operations on the shared VPS.
  private hashing = 0;
  private dummyHash = '';
  constructor(public db: PrismaClient) {}
  async limited<T>(operation: () => Promise<T>): Promise<T> {
    if (this.hashing >= 2) throw new AccountError(429, 'Muitas tentativas simultâneas. Aguarde alguns segundos.');
    this.hashing++;
    try {
      return await operation();
    } finally {
      this.hashing--;
    }
  }
  async setupRequired() {
    return !(await this.db.trovenBootstrap.findUnique({ where: { id: 'initialized' } }));
  }
  async setup(input: any) {
    const data = accountInput(input);
    const passwordHash = await this.limited(() => hashPassword(data.password));
    try {
      return await this.db.$transaction(async (tx) => {
        // Unique singleton serializes competing first-admin registrations across replicas.
        await tx.trovenBootstrap.create({ data: { id: 'initialized' } });
        return tx.trovenUser.create({ data: { email: data.email, name: data.name, passwordHash, role: 'owner' } });
      });
    } catch (error) {
      if (error.code === 'P2002')
        throw new AccountError(409, 'O administrador inicial já foi criado. Entre com e-mail e senha.');
      throw error;
    }
  }
  async login(email: unknown, password: unknown) {
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128)
      throw new AccountError(401, 'E-mail ou senha incorretos.');
    const user = await this.db.trovenUser.findUnique({ where: { email: email.trim().toLowerCase() } });
    const valid = await this.limited(async () => {
      // Equal-cost work for unknown emails avoids a cheap account enumeration path.
      if (!this.dummyHash) this.dummyHash = await hashPassword(randomBytes(32).toString('hex'));
      return verifyPassword(password, user?.passwordHash || this.dummyHash);
    });
    if (!valid || !user?.active) throw new AccountError(401, 'E-mail ou senha incorretos.');
    return user;
  }
  async issue(userId: string, passwordHash?: string) {
    const observedHash = passwordHash || (await this.db.trovenUser.findUnique({ where: { id: userId } })).passwordHash;
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
    await this.db.trovenSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.db.trovenSession.create({
      data: { id: digest(token), userId, expiresAt, credentialStamp: digest(observedHash) },
    });
    return { token, expiresAt };
  }
  async authenticate(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token || '')) throw new AccountError(401, 'Entre para continuar.');
    const session = await this.db.trovenSession.findUnique({ where: { id: digest(token) }, include: { user: true } });
    if (
      !session ||
      session.expiresAt <= new Date() ||
      !session.user.active ||
      session.credentialStamp !== digest(session.user.passwordHash)
    )
      throw new AccountError(401, 'Sua sessão terminou. Entre novamente.');
    return session.user;
  }
  async logout(token: string) {
    await this.db.trovenSession.deleteMany({ where: { id: digest(token || '') } });
  }
  async create(actor: any, input: any) {
    const data = accountInput(input);
    const photo = photoInput(input.photo);
    const role = input.role === undefined ? 'member' : input.role;
    if (!['admin', 'member'].includes(role)) throw new AccountError(400, 'Perfil de conta inválido.');
    if (role === 'admin' && !hasFullAccess(actor))
      throw new AccountError(403, 'Somente quem tem permissão total cria outra conta com permissão total.');
    const passwordHash = await this.limited(() => hashPassword(data.password));
    try {
      return await this.db.trovenUser.create({
        // New accounts start without any permission.
        data: { name: data.name, email: data.email, passwordHash, role, photo, permissions: '{}' },
      });
    } catch (error) {
      if (error.code === 'P2002') throw new AccountError(409, 'Já existe uma conta com esse e-mail.');
      throw error;
    }
  }
  async find(id: string) {
    const user = await this.db.trovenUser.findUnique({ where: { id } });
    if (!user) throw new AccountError(404, 'Conta não encontrada.');
    return user;
  }
  async update(actor: any, id: string, input: any) {
    const target = await this.find(id);
    protect(actor, target);
    const data = { ...profileInput(input), photo: photoInput(input.photo) };
    try {
      return await this.db.trovenUser.update({ where: { id }, data });
    } catch (error) {
      if (error.code === 'P2002') throw new AccountError(409, 'Já existe uma conta com esse e-mail.');
      throw error;
    }
  }
  async remove(actor: any, id: string) {
    const target = await this.find(id);
    if (target.role === 'owner' || id === actor.id)
      throw new AccountError(403, 'Não é possível excluir o administrador inicial nem a própria conta.');
    protect(actor, target);
    await this.db.trovenUser.delete({ where: { id } });
  }
  async setPermissions(actor: any, id: string, input: any) {
    const target = await this.find(id);
    if (target.role === 'owner' || id === actor.id)
      throw new AccountError(403, 'Não é possível alterar as próprias permissões nem as do administrador inicial.');
    protect(actor, target);
    if (typeof input?.full !== 'boolean') throw new AccountError(400, 'Permissões inválidas.');
    const permissions = sanitizePermissions(input.permissions);
    if (!hasFullAccess(actor)) {
      // Nobody hands out access they do not have themselves.
      const current = permissionsOf(target);
      const exceeds = Object.entries(permissions).some(([module, actions]) =>
        actions.some((action) => !current[module]?.includes(action) && !can(actor, module, action)),
      );
      if (input.full || exceeds) throw new AccountError(403, 'Você só pode conceder permissões que você mesmo tem.');
    }
    return this.db.trovenUser.update({
      where: { id },
      data: { role: input.full ? 'admin' : 'member', permissions: JSON.stringify(permissions) },
    });
  }
  async changePassword(user: any, current: unknown, password: unknown) {
    validatePassword(password);
    const passwordHash = await this.limited(async () => {
      if (!(await verifyPassword(current, user.passwordHash))) throw new AccountError(401, 'Senha atual incorreta.');
      return hashPassword(password);
    });
    await this.db.$transaction([
      this.db.trovenUser.update({ where: { id: user.id }, data: { passwordHash } }),
      this.db.trovenSession.deleteMany({ where: { userId: user.id } }),
    ]);
    return this.db.trovenUser.findUnique({ where: { id: user.id } });
  }
  async manage(actor: any, id: string, action: 'active' | 'password', value: unknown) {
    const target = await this.find(id);
    if (target.role === 'owner' || id === actor.id)
      throw new AccountError(403, 'Use a alteração da própria senha. O administrador inicial não pode ser desativado.');
    protect(actor, target);
    let data: any;
    if (action === 'password') {
      validatePassword(value);
      data = { passwordHash: await this.limited(() => hashPassword(value)) };
    } else {
      if (typeof value !== 'boolean') throw new AccountError(400, 'Estado da conta inválido.');
      data = { active: value };
    }
    await this.db.$transaction([
      this.db.trovenUser.update({ where: { id }, data }),
      this.db.trovenSession.deleteMany({ where: { userId: id } }),
    ]);
  }
}
