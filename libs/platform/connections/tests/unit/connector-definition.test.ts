import { describe, expect, it } from 'vitest';
import type { ConnectorDefinitionInput } from '@ew/shared/contracts';
import { checkConnectorDefinition } from '../../src/domain/connector-check';
import { actionResult, buildRequest, ConnectorInputError, itemsAt, normalizeParams, renderVars } from '../../src/domain/connector-request';
import { formatDate, parseTemplate, readPath, render, renderJson, TemplateError, type TemplateScope } from '../../src/domain/template';

const scope = (values: Record<string, unknown>): TemplateScope => ({
  values,
  now: () => new Date('2026-12-26T05:04:03.021Z'),
  uuid: () => '00000000-0000-4000-8000-000000000001',
});

/** A payments API shaped like a mobile-money service: a token request, then signed pushes. */
export const PAYMENTS: ConnectorDefinitionInput = {
  schema: 1,
  key: 'payments-test',
  version: '1.0.0',
  name: 'Test payments',
  summary: 'Mobile money pushes for tests',
  category: 'payments',
  environments: [
    { key: 'sandbox', name: 'Sandbox', baseUrl: 'https://sandbox.example.test' },
    { key: 'production', name: 'Production', baseUrl: 'https://api.example.test' },
  ],
  fields: [
    { key: 'consumerKey', label: 'Consumer key', type: 'text', required: true },
    { key: 'consumerSecret', label: 'Consumer secret', type: 'secret', required: true },
    { key: 'shortcode', label: 'Shortcode', type: 'text', required: true },
    { key: 'passkey', label: 'Passkey', type: 'secret', required: true },
  ],
  auth: {
    type: 'tokenExchange',
    request: {
      method: 'GET',
      path: '/oauth/generate',
      query: { grant_type: 'client_credentials' },
      headers: { Authorization: 'Basic {{ base64(fields.consumerKey + ":" + fields.consumerSecret) }}' },
    },
    tokenPath: 'access_token',
    expiresInPath: 'expires_in',
  },
  permissions: [
    { key: 'collect', label: 'Ask customers to pay', description: 'Sends payment prompts to phones', required: true },
    { key: 'status', label: 'Check payments' },
  ],
  actions: [
    {
      key: 'push',
      name: 'Ask a customer to pay',
      kind: 'write',
      permission: 'collect',
      input: [
        { key: 'phone', label: 'Phone', type: 'text', required: true },
        { key: 'amount', label: 'Amount', type: 'integer', required: true },
        { key: 'reference', label: 'Reference', type: 'text' },
      ],
      vars: { timestamp: "{{ now('yyyyMMddHHmmss', 'Africa/Nairobi') }}" },
      request: {
        method: 'POST',
        path: '/stk/push',
        body: {
          BusinessShortCode: '{{fields.shortcode}}',
          Password: '{{ base64(fields.shortcode + fields.passkey + vars.timestamp) }}',
          Timestamp: '{{vars.timestamp}}',
          Amount: '{{input.amount}}',
          PhoneNumber: '{{input.phone}}',
          AccountReference: "{{input.reference ?? 'Invoice'}}",
        },
      },
      output: { fields: [{ key: 'requestId', label: 'Request', path: 'CheckoutRequestID' }] },
    },
    {
      key: 'payments',
      name: 'List payments',
      kind: 'read',
      permission: 'status',
      input: [{ key: 'since', label: 'Since', type: 'date' }],
      request: { method: 'GET', path: '/payments', query: { since: '{{input.since}}' } },
      paginate: { type: 'cursor', itemsPath: 'data', cursorPath: 'next', param: 'cursor', maxPages: 3 },
    },
  ],
  triggers: [
    {
      key: 'newPayment',
      name: 'New payment',
      kind: 'poll',
      request: { method: 'GET', path: '/payments', query: { since: '{{state.lastPolledAt}}' } },
      itemsPath: 'data',
      idPath: 'id',
      output: [{ key: 'amount', label: 'Amount', type: 'number' }],
    },
    {
      key: 'paid',
      name: 'Payment result',
      kind: 'webhook',
      itemsPath: 'Body.stkCallback',
      idPath: 'CheckoutRequestID',
      output: [{ key: 'resultCode', label: 'Result', type: 'number', path: 'ResultCode' }],
    },
  ],
};

describe('connector templates', () => {
  it('reads paths, joins text, falls back and keeps types for whole expressions', () => {
    const s = scope({ input: { amount: 250, name: 'Wanjiru', tags: ['a', 'b'] }, fields: { k: 'x' } });
    expect(render('{{input.amount}}', s)).toBe(250);
    expect(render('Pay {{input.amount}} KES', s)).toBe('Pay 250 KES');
    expect(render("{{ input.missing ?? 'none' }}", s)).toBe('none');
    expect(render('a{{input.missing}}b', s)).toBeUndefined();
    expect(render("{{ upper(input.name) + '-' + join(input.tags, '|') }}", s)).toBe('WANJIRU-a|b');
    expect(render('{{ base64(fields.k + ":y") }}', s)).toBe(Buffer.from('x:y').toString('base64'));
    expect(render("{{ input['name'] }}", s)).toBe('Wanjiru');
    expect(render('{{ uuid() }}', s)).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('formats dates in a time zone', () => {
    const d = new Date('2026-12-26T21:30:05.007Z');
    expect(formatDate(d, 'yyyyMMddHHmmss', 'Africa/Nairobi')).toBe('20261227003005');
    expect(formatDate(d, 'yyyy-MM-dd')).toBe('2026-12-26');
    expect(formatDate(d, 'unix')).toBe(String(Math.floor(d.getTime() / 1000)));
    expect(render("{{ now('yyyyMMddHHmmss', 'Africa/Nairobi') }}", scope({}))).toBe('20261226080403');
  });

  it('refuses unknown functions, the prototype chain and broken syntax', () => {
    expect(() => parseTemplate('{{ eval(1) }}')).toThrow(TemplateError);
    expect(() => parseTemplate('{{ input.__proto__ }}')).toThrow(TemplateError);
    expect(() => parseTemplate('{{ input["constructor"] }}')).toThrow(TemplateError);
    expect(() => parseTemplate('{{ input.a')).toThrow(TemplateError);
    expect(() => parseTemplate('{{ }}')).toThrow(TemplateError);
    expect(render('{{ input.toString }}', scope({ input: {} }))).toBeUndefined();
  });

  it('renders JSON, leaving out missing values, and reads dot paths', () => {
    const s = scope({ input: { a: 1 } });
    expect(renderJson({ a: '{{input.a}}', b: '{{input.b}}', c: ['{{input.a}}', '{{input.b}}'], d: 5 }, s)).toEqual({ a: 1, c: [1], d: 5 });
    expect(readPath({ data: { items: [{ id: 'x' }] } }, 'data.items[0].id')).toBe('x');
    expect(readPath({ a: 1 }, '')).toEqual({ a: 1 });
  });
});

describe('checking a definition', () => {
  it('accepts a definition with every part', () => {
    const r = checkConnectorDefinition(PAYMENTS);
    expect(r.issues).toEqual([]);
    expect(r.definition?.actions[0]?.kind).toBe('write');
  });

  it('reports unknown names, missing permissions, duplicates and http addresses with their place', () => {
    const bad = structuredClone(PAYMENTS) as ConnectorDefinitionInput & Record<string, unknown>;
    const actions = bad.actions ?? [];
    const push = actions[0];
    if (!push) throw new Error('no action');
    actions[0] = {
      ...push,
      permission: 'refund',
      request: { ...push.request, body: { Amount: '{{input.amout}}', Who: '{{secrets.x}}' } },
    };
    actions.push({ ...push, key: 'push' });
    actions.push({ ...push, key: 'grouped', group: 'calls' });
    bad.groups = [
      { key: 'payments', name: 'Payments' },
      { key: 'payments', name: 'Again' },
    ];
    bad.environments = [{ key: 'sandbox', name: 'Sandbox', baseUrl: 'http://sandbox.example.test' }];
    const r = checkConnectorDefinition(bad);
    const by = (p: string): string | undefined => r.issues.find((i) => i.path === p)?.message;
    expect(by('actions.0.permission')).toMatch(/no permission refund/);
    expect(by('actions.0.request.body.Amount')).toMatch(/input.amout does not exist/);
    expect(by('actions.0.request.body.Who')).toMatch(/secrets cannot be used here/);
    expect(by('actions.2.key')).toMatch(/used twice/);
    expect(by('environments.0.baseUrl')).toMatch(/https/);
    expect(by('actions.3.group')).toBe('There is no group calls');
    expect(by('groups.1.key')).toMatch(/used twice/);
    expect(r.definition).toBeUndefined();
  });

  it('reports shape problems from the schema', () => {
    const r = checkConnectorDefinition({ ...PAYMENTS, key: 'Bad Key', auth: { type: 'magic' } });
    expect(r.issues.map((i) => i.path)).toEqual(expect.arrayContaining(['key', 'auth.type']));
  });

  it('lets only the token request sign with an Authorization header', () => {
    const def = structuredClone(PAYMENTS);
    const push = def.actions?.[0];
    if (!push) throw new Error('no action');
    push.request.headers = { Authorization: 'Bearer x' };
    expect(checkConnectorDefinition(def).issues.map((i) => i.path)).toEqual(['actions.0.request.headers.Authorization']);
  });
});

describe('building requests', () => {
  const def = checkConnectorDefinition(PAYMENTS).definition;
  const push = def?.actions[0];
  if (!def || !push) throw new Error('fixture does not check');

  it('converts and checks inputs', () => {
    expect(normalizeParams(push.input, { phone: '254700000001', amount: '250', extra: 'dropped' })).toEqual({
      phone: '254700000001',
      amount: 250,
    });
    expect(() => normalizeParams(push.input, { amount: '2.5' })).toThrow(ConnectorInputError);
    try {
      normalizeParams(push.input, { amount: 'x' });
    } catch (e) {
      expect((e as ConnectorInputError).problems).toEqual(['Phone is required', 'Amount must be a whole number']);
    }
  });

  it('renders vars, body and query, and keeps requests on the base URL or declared hosts', () => {
    const s = scope({ fields: { shortcode: '174379', passkey: 'pk' }, input: { phone: '2547', amount: 5 } });
    const vars = renderVars(push.vars, s);
    expect(vars).toEqual({ timestamp: '20261226080403' });
    const r = buildRequest(push.request, { ...s, values: { ...s.values, vars } }, 'https://sandbox.example.test', []);
    expect(r.url.toString()).toBe('https://sandbox.example.test/stk/push');
    expect(JSON.parse(r.body ?? '')).toEqual({
      BusinessShortCode: '174379',
      Password: Buffer.from('174379pk20261226080403').toString('base64'),
      Timestamp: '20261226080403',
      Amount: 5,
      PhoneNumber: '2547',
      AccountReference: 'Invoice',
    });
    expect(r.headers['content-type']).toBe('application/json');
    expect(() => buildRequest({ method: 'GET', path: '/../../x' }, s, 'https://a.test/api', [])).toThrow(/leaves the base URL/);
    expect(() => buildRequest({ method: 'GET', path: 'https://evil.test/x' }, s, 'https://a.test', [])).toThrow(/not one of/);
    expect(buildRequest({ method: 'GET', path: 'https://files.a.test/x' }, s, 'https://a.test', ['files.a.test']).url.host).toBe(
      'files.a.test',
    );
    expect(buildRequest({ method: 'GET', path: '/x', query: { q: '{{input.none}}', p: 'y' } }, s, 'https://a.test', []).url.search).toBe(
      '?p=y',
    );
    const form = buildRequest(
      { method: 'POST', path: '/f', bodyType: 'form', body: { a: '{{input.amount}}', b: '{{input.none}}' } },
      s,
      'https://a.test',
      [],
    );
    expect(form.body).toBe('a=5');
  });

  it('reads results and items', () => {
    expect(actionResult(push, { CheckoutRequestID: 'ws_1', other: 1 })).toEqual({ requestId: 'ws_1' });
    expect(itemsAt({ Body: { stkCallback: { id: 1 } } }, 'Body.stkCallback')).toEqual([{ id: 1 }]);
    expect(itemsAt({ data: [1, 2] }, 'data')).toEqual([1, 2]);
    expect(itemsAt({}, 'data')).toEqual([]);
  });
});
