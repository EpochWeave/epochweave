import { describe, expect, it } from 'vitest';
import { checkConnectorDefinition } from '../../src/domain/connector-check';
import { importOpenApi, ImportError } from '../../src/domain/openapi-import';

const PETS = {
  openapi: '3.0.3',
  info: { title: 'Pet Shop', description: 'Pets and orders. Very good API.' },
  externalDocs: { url: 'https://docs.pets.test' },
  servers: [{ url: 'https://api.pets.test/v1', description: 'Production' }],
  components: {
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        flows: {
          authorizationCode: {
            authorizationUrl: 'https://pets.test/authorize',
            tokenUrl: 'https://pets.test/token',
            scopes: { 'pets:read': 'Read pets', 'pets:write': 'Change pets' },
          },
        },
      },
    },
    schemas: {
      Pet: {
        type: 'object',
        required: ['name'],
        properties: {
          id: { type: 'string', readOnly: true },
          name: { type: 'string', description: 'What it is called' },
          kind: { type: 'string', enum: ['cat', 'dog'] },
          age: { type: 'integer' },
          born: { type: 'string', format: 'date' },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
  security: [{ oauth: ['pets:read'] }],
  tags: [{ name: 'Pets', description: 'Animals in the shop' }],
  paths: {
    '/pets': {
      get: {
        operationId: 'listPets',
        summary: 'List pets',
        tags: ['Pets'],
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
          { name: 'X-Trace', in: 'header', schema: { type: 'string' } },
          { name: 'Authorization', in: 'header', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Pet' } } } },
          },
        },
      },
      post: {
        operationId: 'create-pet',
        tags: ['Pets'],
        security: [{ oauth: ['pets:write'] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } },
        responses: { '201': { description: 'made', content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } } },
      },
    },
    '/pets/{petId}': {
      parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'string' } }],
      delete: { operationId: 'deletePet', tags: ['Care'], responses: { '204': { description: 'gone' } } },
    },
  },
};

describe('importing an OpenAPI description', () => {
  it('builds a definition that passes the check', () => {
    const r = importOpenApi(PETS);
    const checked = checkConnectorDefinition(r.definition);
    expect(checked.issues).toEqual([]);
    const d = checked.definition;
    if (!d) throw new Error('no definition');
    expect(d).toMatchObject({
      key: 'pet-shop',
      name: 'Pet Shop',
      summary: 'Pets and orders.',
      baseUrl: 'https://api.pets.test/v1',
      docs: 'https://docs.pets.test',
    });
    expect(d.auth).toMatchObject({
      type: 'oauth2',
      grant: 'authorizationCode',
      authorizeUrl: 'https://pets.test/authorize',
      tokenUrl: 'https://pets.test/token',
    });
    expect(d.permissions.map((p) => [p.key, p.label, p.scopes])).toEqual([
      ['pets_read', 'Read pets', ['pets:read']],
      ['pets_write', 'Change pets', ['pets:write']],
    ]);
    expect(r.operations.map((o) => [o.key, o.method, o.kind])).toEqual([
      ['listPets', 'GET', 'read'],
      ['create_pet', 'POST', 'write'],
      ['deletePet', 'DELETE', 'write'],
    ]);
    const [list, create, del] = d.actions;
    expect(list).toMatchObject({
      name: 'List pets',
      kind: 'read',
      permission: 'pets_read',
      request: { method: 'GET', path: '/pets', query: { limit: '{{input.limit}}' }, headers: { 'X-Trace': '{{input.X_Trace}}' } },
    });
    expect(list?.input.map((p) => [p.key, p.type])).toEqual([
      ['limit', 'integer'],
      ['X_Trace', 'text'],
    ]);
    expect(create).toMatchObject({ kind: 'write', permission: 'pets_write' });
    expect(create?.input.map((p) => [p.key, p.type, p.required === true])).toEqual([
      ['name', 'text', true],
      ['kind', 'select', false],
      ['age', 'integer', false],
      ['born', 'date', false],
      ['tags', 'list', false],
    ]);
    expect(create?.request.body).toEqual({
      name: '{{input.name}}',
      kind: '{{input.kind}}',
      age: '{{input.age}}',
      born: '{{input.born}}',
      tags: '{{input.tags}}',
    });
    expect(create?.output?.fields?.map((f) => f.key)).toEqual(['id', 'name', 'kind', 'age', 'born']);
    expect(del).toMatchObject({ destructive: true, request: { method: 'DELETE', path: '/pets/{{urlencode(input.petId)}}' } });
    expect(del?.input[0]).toMatchObject({ key: 'petId', required: true });
  });

  it('makes one group per tag, for the step panel', () => {
    const d = importOpenApi(PETS).definition;
    expect(d.groups).toEqual([
      { key: 'pets', name: 'Pets', description: 'Animals in the shop' },
      { key: 'care', name: 'Care' },
    ]);
    expect(d.actions?.map((a) => [a.key, a.group])).toEqual([
      ['listPets', 'pets'],
      ['create_pet', 'pets'],
      ['deletePet', 'care'],
    ]);
    expect(importOpenApi(PETS, { select: ['deletePet'] }).definition.groups).toEqual([{ key: 'care', name: 'Care' }]);
  });

  it('keeps only the selected operations', () => {
    expect(importOpenApi(PETS, { select: ['deletePet'] }).definition.actions?.map((a) => a.key)).toEqual(['deletePet']);
  });

  it('reads Swagger 2 with API keys and form bodies', () => {
    const r = importOpenApi({
      swagger: '2.0',
      info: { title: 'Old SMS' },
      host: 'sms.test',
      basePath: '/api',
      schemes: ['https'],
      securityDefinitions: { key: { type: 'apiKey', in: 'header', name: 'apiKey' } },
      paths: {
        '/messages': {
          post: {
            operationId: 'send',
            parameters: [
              { name: 'to', in: 'formData', type: 'string', required: true },
              { name: 'message', in: 'formData', type: 'string', required: true },
            ],
            responses: { '201': { description: 'sent', schema: { type: 'object', properties: { id: { type: 'string' } } } } },
          },
        },
      },
    });
    const checked = checkConnectorDefinition(r.definition);
    expect(checked.issues).toEqual([]);
    expect(checked.definition).toMatchObject({
      baseUrl: 'https://sms.test/api',
      auth: { type: 'apiKey', in: 'header', name: 'apiKey', value: '{{fields.apiKey}}' },
      fields: [{ key: 'apiKey', type: 'secret' }],
      actions: [{ key: 'send', request: { method: 'POST', bodyType: 'form', body: { to: '{{input.to}}', message: '{{input.message}}' } } }],
    });
  });

  it('refuses what is not an API description and warns about missing servers', () => {
    expect(() => importOpenApi({ hello: 1 })).toThrow(ImportError);
    expect(() => importOpenApi('x')).toThrow(ImportError);
    const r = importOpenApi({ openapi: '3.1.0', info: { title: 'X' }, servers: [{ url: 'http://localhost:8080' }], paths: {} });
    expect(r.warnings).toContain('No server address is a full https address, so people enter the address when they connect');
    expect(r.definition).toMatchObject({
      baseUrl: '{{fields.server}}',
      fields: [{ key: 'server', required: true, placeholder: 'http://localhost:8080' }],
    });
    expect(checkConnectorDefinition(r.definition).issues).toEqual([]);
  });
});
