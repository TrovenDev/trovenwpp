// Per-user permissions: each module lists only the actions that exist in it.
// New users start with nothing; "full access" (owner/admin) allows everything.
export type PermissionMap = Record<string, string[]>;
export type PermissionModule = { key: string; label: string; category: string; actions: [string, string][] };

const VIEW: [string, string] = ['ver', 'Visualizar'];
const VIEW_EDIT: [string, string][] = [VIEW, ['editar', 'Editar']];

export const PERMISSION_MODULES: PermissionModule[] = [
  {
    key: 'instances',
    label: 'Instâncias',
    category: 'Instâncias',
    actions: [
      VIEW,
      ['criar', 'Criar'],
      ['conectar', 'Conectar e reiniciar'],
      ['excluir', 'Excluir'],
      ['ver_token', 'Ver token da API'],
    ],
  },
  { key: 'messages', label: 'Enviar mensagem', category: 'Instâncias', actions: [['ver', 'Enviar']] },
  {
    key: 'chat',
    label: 'Conversas',
    category: 'Instâncias',
    actions: [VIEW, ['editar', 'Arquivar e marcar'], ['excluir', 'Excluir']],
  },
  { key: 'behavior', label: 'Comportamento', category: 'Configurações', actions: VIEW_EDIT },
  { key: 'webhook', label: 'Webhook e WebSocket', category: 'Configurações', actions: VIEW_EDIT },
  { key: 'proxy', label: 'Proxy', category: 'Configurações', actions: VIEW_EDIT },
  { key: 'chatwoot', label: 'Chatwoot', category: 'Configurações', actions: VIEW_EDIT },
  { key: 'api', label: 'API e integrações', category: 'Integrações', actions: [VIEW] },
  {
    key: 'users',
    label: 'Usuários',
    category: 'Administração',
    actions: [VIEW, ['criar', 'Cadastrar'], ['editar', 'Editar'], ['excluir', 'Excluir']],
  },
  { key: 'permissions', label: 'Permissões', category: 'Administração', actions: VIEW_EDIT },
];

// What "member" accounts could do before permissions existed; kept for accounts that were never configured.
export const LEGACY_MEMBER: PermissionMap = {
  instances: ['ver', 'criar', 'conectar', 'excluir'],
  messages: ['ver'],
  behavior: ['ver', 'editar'],
  webhook: ['ver', 'editar'],
  api: ['ver'],
};

// Drops unknown modules/actions. Any action requires "ver".
export function sanitizePermissions(input: unknown): PermissionMap {
  const result: PermissionMap = {};
  for (const module of PERMISSION_MODULES) {
    const chosen = (input as any)?.[module.key];
    if (!Array.isArray(chosen) || !chosen.includes('ver')) continue;
    result[module.key] = module.actions.map(([action]) => action).filter((action) => chosen.includes(action));
  }
  return result;
}

export const hasFullAccess = (user: any) => user?.role === 'owner' || user?.role === 'admin';

export function permissionsOf(user: any): PermissionMap {
  if (hasFullAccess(user))
    return Object.fromEntries(PERMISSION_MODULES.map((m) => [m.key, m.actions.map(([action]) => action)]));
  if (user?.permissions === null || user?.permissions === undefined) return LEGACY_MEMBER;
  try {
    return sanitizePermissions(JSON.parse(user.permissions));
  } catch {
    return {};
  }
}

export function can(user: any, module: string, action = 'ver') {
  if (hasFullAccess(user)) return true;
  const granted = permissionsOf(user)[module];
  return !!granted && granted.includes('ver') && granted.includes(action);
}
