import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateSigningKey, parseConnectorPackage, verifyPackage } from '@ew/runtime/module-host';
import { packSigned, publishConnector, trial, validate } from '../src/connector-commands';

let server: http.Server;
let base = '';
const dir = mkdtempSync(join(tmpdir(), 'ew-conn-'));
const file = join(dir, 'sms.json');
const definition = (_base: string) => ({
  schema: 1,
  key: 'dev-sms',
  version: '0.1.0',
  name: 'Dev SMS',
  summary: 'Texts',
  category: 'messaging',
  baseUrl: '{{fields.server}}',
  fields: [
    { key: 'server', label: 'Server', required: true },
    { key: 'apiKey', label: 'API key', type: 'secret', required: true },
  ],
  auth: { type: 'bearer', token: '{{fields.apiKey}}' },
  actions: [
    {
      key: 'send',
      name: 'Send',
      kind: 'write',
      input: [{ key: 'to', label: 'To', required: true }],
      request: { method: 'POST', path: '/send', body: { to: '{{input.to}}' } },
    },
  ],
  test: { request: { method: 'GET', path: '/me' } },
});

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer k1') {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"No"}');
        return;
      }
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ path: req.url, body: body ? (JSON.parse(body) as unknown) : null }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  writeFileSync(file, JSON.stringify(definition(base)));
});
afterAll(() => {
  server.close();
});

describe('ew-module connector', () => {
  it('validates a file and lists every problem', () => {
    expect(validate(file)).toEqual({ ok: true, lines: ['dev-sms 0.1.0: checks, with 1 action(s) and 0 trigger(s)'] });
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify({ ...definition(base), key: 'Bad', actions: [] }));
    const r = validate(bad);
    expect(r.ok).toBe(false);
    expect(r.lines.join('\n')).toMatch(/key:/);
    writeFileSync(bad, '{');
    expect(validate(bad)).toEqual({ ok: false, lines: [`${bad} is not JSON`] });
  });

  it('tries the test request and an action against the service', async () => {
    const settings = join(dir, 'settings.json');
    writeFileSync(settings, JSON.stringify({ fields: { server: base }, secrets: { apiKey: 'k1' } }));
    expect((await trial(file, { settings })).lines[0]).toMatch(/^The test failed/);
    expect(await trial(file, { settings, allowPrivate: true })).toMatchObject({ ok: true });
    const sent = await trial(file, { settings, allowPrivate: true, action: 'send', input: '{"to":"+254700"}' });
    expect(sent.ok).toBe(true);
    expect(sent.lines.join('\n')).toContain('+254700');
    writeFileSync(settings, JSON.stringify({ fields: { server: base }, secrets: { apiKey: 'wrong' } }));
    expect((await trial(file, { settings, allowPrivate: true })).lines[0]).toBe('The test failed: Dev SMS answered 401: No');

    // An OAuth connector tried with a typed access token: a refused token is said as such.
    const oauth = join(dir, 'oauth.json');
    writeFileSync(
      oauth,
      JSON.stringify({
        ...definition(base),
        fields: [{ key: 'server', label: 'Server', required: true }],
        auth: {
          type: 'oauth2',
          grant: 'authorizationCode',
          authorizeUrl: 'https://auth.example.com/a',
          tokenUrl: 'https://auth.example.com/t',
        },
      }),
    );
    writeFileSync(settings, JSON.stringify({ fields: { server: base }, accessToken: 'stale' }));
    expect((await trial(oauth, { settings, allowPrivate: true })).lines[0]).toBe('The test failed: Dev SMS refused the access token');
    writeFileSync(settings, JSON.stringify({ fields: { server: base }, accessToken: 'k1' }));
    expect(await trial(oauth, { settings, allowPrivate: true })).toMatchObject({ ok: true });
  });

  it('packs, signs and publishes; shows the registry’s reasons when it refuses', async () => {
    const k = generateSigningKey();
    const keyFile = join(dir, 'publisher.key');
    writeFileSync(keyFile, k.privateKey);
    const packed = packSigned(file, keyFile, join(dir, 'dist'));
    expect(packed.file).toBe(join(dir, 'dist', 'dev-sms-0.1.0.ewconn'));
    const pkg = parseConnectorPackage(readFileSync(packed.file, 'utf8'));
    expect(verifyPackage(pkg, { publisher: [k.publicKey] }, ['publisher']).ok).toBe(true);
    const seen: string[] = [];
    const ok = (async (url: string) => {
      seen.push(url);
      return Promise.resolve(new Response(JSON.stringify({ key: 'dev-sms', version: '0.1.0', status: 'waiting' }), { status: 201 }));
    }) as unknown as typeof fetch;
    expect((await publishConnector(packed.file, 'https://reg.test/', 'tok', ok))[0]).toMatch(/waiting for review/);
    expect(seen).toEqual(['https://reg.test/v1/registry/connectors']);
    const no = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: 'did not pass the checks', details: { problems: ['Version exists'] } }), { status: 422 }),
      )) as unknown as typeof fetch;
    await expect(publishConnector(packed.file, 'https://reg.test', 'tok', no)).rejects.toThrow(/Version exists/);
  });
});
