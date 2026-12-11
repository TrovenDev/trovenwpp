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
export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Troven WPP API',
    version: '0.2.0',
    description:
      'Fork mantido pela Troven sobre 2.4.0-rc2. Autenticação por cabeçalho apikey. Operações REST preservadas; MCP em /mcp. WhatsApp, contas e integrações requerem validação funcional própria.',
  },
  servers: [{ url: '/' }],
  paths,
  components: { securitySchemes: { apiKey: { type: 'apiKey', in: 'header', name: 'apikey' } }, schemas: components },
};
