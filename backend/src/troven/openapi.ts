// Original Troven API reference. Route inventory is generated from retained rc2 routers.
import * as validators from '@validate/validate.schema';
import catalog from './catalog.generated';

const paths: Record<string, any> = {};
const components: Record<string, any> = {};
const schemaIds = new Map<string, string>(
  Object.entries(validators)
    .filter(([, value]: any) => value && typeof value === 'object' && value.$id)
    .map(([name, value]: any) => [String(value.$id), name] as [string, string]),
);
function clean(schema: any, component: string): any {
  if (Array.isArray(schema)) return schema.map((item) => clean(item, component));
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !['$id', '$schema'].includes(key))
      .map(([key, value]) => {
        if (key === '$ref' && typeof value === 'string') {
          if (value.startsWith('#/')) return [key, '#/components/schemas/' + component + value.slice(1)];
          if (schemaIds.has(value)) return [key, '#/components/schemas/' + schemaIds.get(value)];
        }
        return [key, clean(value, component)];
      }),
  );
}
for (const [name, value] of Object.entries(validators))
  if (value && typeof value === 'object' && '$id' in value) components[name] = clean(value, name);
for (const route of catalog.operations) {
  const template = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  const parameters = [...route.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => ({
    name: match[1],
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
  const schema = route.schema && (validators as Record<string, any>)[route.schema];
  if (schema) components[route.schema] = clean(schema, route.schema);
  const operation: any = {
    operationId: route.method.toLowerCase() + template.replace(/[^a-zA-Z0-9]/g, '_'),
    tags: [route.path.split('/')[1] || 'system'],
    summary: route.method + ' ' + route.path,
    description:
      'Contrato preservado da base 2.4.0-rc2. Integrações externas exigem configuração própria. Uma rota inventariada não equivale a um teste funcional concluído.',
    parameters,
    security: route.guarded ? [{ apiKey: [] }] : [],
    responses: {
      '200': { description: 'Resposta da operação.' },
      '201': { description: 'Operação criada/enviada.' },
      '400': { description: 'Dados inválidos.' },
      '401': { description: 'Chave inválida ou ausente.' },
      '500': { description: 'Falha no processamento.' },
    },
    'x-source-file': route.source,
  };
  if (['POST', 'PUT', 'PATCH'].includes(route.method)) {
    operation.requestBody = {
      required: true,
      content: {
        'application/json': {
          schema: schema
            ? { $ref: '#/components/schemas/' + route.schema }
            : { type: 'object', additionalProperties: true },
        },
      },
    };
    if (route.schema && !schema) operation['x-schema-reference'] = route.schema;
  }
  paths[template] ||= {};
  paths[template][route.method.toLowerCase()] = operation;
}
export const apiCatalog = catalog;
// Browser account endpoints are separate from the preserved API-key REST inventory.
for (const [method, path, summary, fields, required, anonymous] of [
  ['get', '/console/auth/status', 'Check first-administrator setup', {}, [], true],
  [
    'post',
    '/console/auth/setup',
    'Create the first administrator once',
    {
      name: { type: 'string' },
      email: { type: 'string', format: 'email' },
      password: { type: 'string', minLength: 12, maxLength: 128, writeOnly: true },
      apiKey: { type: 'string', writeOnly: true },
    },
    ['name', 'email', 'password', 'apiKey'],
    true,
  ],
  [
    'post',
    '/console/auth/login',
    'Sign in to the team console',
    { email: { type: 'string', format: 'email' }, password: { type: 'string', writeOnly: true } },
    ['email', 'password'],
    true,
  ],
  ['get', '/console/auth/me', 'Restore the current account session', {}, [], false],
  ['post', '/console/auth/logout', 'Revoke the current session', {}, [], false],
  [
    'post',
    '/console/auth/password',
    'Change own password and revoke old sessions',
    {
      currentPassword: { type: 'string', writeOnly: true },
      password: { type: 'string', minLength: 12, maxLength: 128, writeOnly: true },
    },
    ['currentPassword', 'password'],
    false,
  ],
  ['get', '/console/auth/users', 'List team accounts (administrator)', {}, [], false],
  [
    'post',
    '/console/auth/users',
    'Create a team account (administrator)',
    {
      name: { type: 'string' },
      email: { type: 'string', format: 'email' },
      password: { type: 'string', minLength: 12, maxLength: 128, writeOnly: true },
      role: { type: 'string', enum: ['admin', 'member'] },
    },
    ['name', 'email', 'password', 'role'],
    false,
  ],
  [
    'patch',
    '/console/auth/users/{id}',
    'Activate or deactivate an account (administrator)',
    { active: { type: 'boolean' } },
    ['active'],
    false,
  ],
  [
    'post',
    '/console/auth/users/{id}/password',
    'Reset another account password (administrator)',
    { password: { type: 'string', minLength: 12, maxLength: 128, writeOnly: true } },
    ['password'],
    false,
  ],
] as [string, string, string, Record<string, any>, string[], boolean][]) {
  const operation: any = {
    tags: ['Troven team console'],
    summary,
    description:
      'Browser session boundary. Requests require x-troven-request: 1 and writes require the exact SERVER_URL Origin. Cookie sessions do not authenticate the external REST API or MCP. Team accounts share instance access. No public signup.',
    security: anonymous ? [] : [{ consoleSession: [] }],
    parameters: [
      { in: 'header', name: 'x-troven-request', required: true, schema: { type: 'string', const: '1' } },
      ...(path.includes('{id}') ? [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }] : []),
    ],
    responses: {
      '200': { description: 'Operation completed. Login/setup/password change set an HttpOnly session cookie.' },
      '201': { description: 'Team account created.' },
      '400': { description: 'Invalid input.' },
      '401': { description: 'Invalid credentials or expired session.' },
      '403': { description: 'Origin or permissions denied.' },
      '409': { description: 'Account exists or initial setup completed.' },
      '429': { description: 'Too many attempts.' },
    },
  };
  if (Object.keys(fields).length)
    operation.requestBody = {
      required: true,
      content: { 'application/json': { schema: { type: 'object', properties: fields, required } } },
    };
  paths[path] ||= {};
  paths[path][method] = operation;
}
export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Troven WPP API',
    version: '0.3.0',
    description:
      'Fork mantido pela Troven sobre 2.4.0-rc2. Autenticação por cabeçalho apikey. Operações REST preservadas; MCP em /mcp. WhatsApp, contas e integrações requerem validação funcional própria.',
  },
  servers: [{ url: '/' }],
  paths,
  components: {
    securitySchemes: {
      apiKey: { type: 'apiKey', in: 'header', name: 'apikey' },
      consoleSession: { type: 'apiKey', in: 'cookie', name: 'troven_session' },
    },
    schemas: components,
  },
};
