/**
 * Connections against a local web server and a local SMTP server. Local addresses are refused by
 * default; the tests that talk to the servers use the development switch.
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { CONNECTIONS_MIGRATIONS, Connections, safeRequest } from '../../src';

const T = '00000000-0000-7000-8000-0000000000c1';
const actor = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000c2' };
let t: TestDatabase;
let web: http.Server;
let port = 0;
let smtp: SMTPServer;
let smtpPort = 0;
const mails: { from: string; to: string[]; data: string }[] = [];
const seen: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const box = new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1');
const dev = (): Connections => new Connections(t.db, box, { allowPrivateNetworks: true });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code ?? 'ERR'}: ${(e as Error).message}`;
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...CONNECTIONS_MIGRATIONS]);
  await t.db.provisionTenant(T, 'Conn');
  web = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      seen.push({ path: req.url ?? '', headers: req.headers, body });
      if (req.url?.startsWith('/api/redirect')) {
        res.writeHead(302, { location: `http://localhost:${port}/api/echo` }).end();
      } else if (req.url?.startsWith('/api/big')) {
        res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(2_000_000));
      } else if (req.url?.startsWith('/api/pieces')) {
        const word = Buffer.from('Karibu Åsa');
        res.writeHead(req.url.includes('refused') ? 400 : 200, { 'content-type': 'text/event-stream' });
        res.write(word.subarray(0, 8));
        setTimeout(() => res.end(word.subarray(8)), 50);
      } else if (req.url?.startsWith('/api/drips')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        let n = 0;
        const drip = setInterval(() => {
          n += 1;
          if (!req.url?.includes('stall') || n === 1) res.write('.');
          if (n === 8) {
            clearInterval(drip);
            res.end();
          }
        }, 100);
      } else if (req.url?.startsWith('/api/slow')) {
        setTimeout(() => res.end('late'), 3000);
      } else {
        res
          .writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'a=b' })
          .end(JSON.stringify({ path: req.url, auth: req.headers.authorization ?? null }));
      }
    });
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  port = (web.address() as AddressInfo).port;
  smtp = new SMTPServer({
    authOptional: false,
    disabledCommands: ['STARTTLS'],
    onAuth: (auth, _s, cb) => {
      if (auth.username === 'mailer' && auth.password === 'pw') cb(null, { user: 'mailer' });
      else cb(new Error('bad login'));
    },
    onData: (stream, session, cb) => {
      let data = '';
      stream.on('data', (c: Buffer) => (data += c.toString()));
      stream.on('end', () => {
        mails.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          data,
        });
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  smtpPort = (smtp.server.address() as AddressInfo).port;
});
afterAll(async () => {
  web.close();
  smtp.close();
  await t.drop();
});

describe('network guard', () => {
  it('refuses plain http, local and private addresses unless development allows them', async () => {
    expect(
      await code(safeRequest({ url: `http://127.0.0.1:${port}/api/x`, method: 'GET', timeoutMs: 1000, maxResponseBytes: 1000 })),
    ).toMatch(/^FORBIDDEN: Only https/);
    expect(await code(safeRequest({ url: `https://127.0.0.1:${port}/`, method: 'GET', timeoutMs: 1000, maxResponseBytes: 1000 }))).toMatch(
      /^FORBIDDEN: Requests to 127.0.0.1/,
    );
    expect(await code(safeRequest({ url: 'https://localhost/', method: 'GET', timeoutMs: 1000, maxResponseBytes: 1000 }))).toMatch(
      /^FORBIDDEN: Requests to localhost/,
    );
    expect(
      await code(safeRequest({ url: 'https://169.254.169.254/latest/meta-data/', method: 'GET', timeoutMs: 1000, maxResponseBytes: 1000 })),
    ).toMatch(/^FORBIDDEN/);
    expect(await code(safeRequest({ url: 'https://[::ffff:127.0.0.1]/', method: 'GET', timeoutMs: 1000, maxResponseBytes: 1000 }))).toMatch(
      /^FORBIDDEN/,
    );
  });

  it('caps time and size', async () => {
    expect(
      await code(
        safeRequest(
          { url: `http://127.0.0.1:${port}/api/big`, method: 'GET', timeoutMs: 2000, maxResponseBytes: 1000 },
          { allowPrivateNetworks: true },
        ),
      ),
    ).toMatch(/larger than 1000 bytes/);
    expect(
      await code(
        safeRequest(
          { url: `http://127.0.0.1:${port}/api/slow`, method: 'GET', timeoutMs: 300, maxResponseBytes: 1000 },
          { allowPrivateNetworks: true },
        ),
      ),
    ).toMatch(/No answer within 300 ms/);
  });
});

describe('answers as they arrive', () => {
  it('are heard in pieces, letters whole, and still come back in full; refusals are not heard', async () => {
    const ask = async (path: string): Promise<{ heard: string[]; body: string }> => {
      const heard: string[] = [];
      const r = await safeRequest(
        {
          url: `http://127.0.0.1:${port}/api/${path}`,
          method: 'GET',
          timeoutMs: 2000,
          maxResponseBytes: 1000,
          onText: (x) => heard.push(x),
        },
        { allowPrivateNetworks: true },
      );
      return { heard, body: r.body.toString('utf8') };
    };
    expect(await ask('pieces')).toEqual({ heard: ['Karibu ', 'Åsa'], body: 'Karibu Åsa' });
    expect(await ask('pieces?refused')).toEqual({ heard: [], body: 'Karibu Åsa' });
  });

  it('may take long while they keep arriving, and are given up on when they fall silent', async () => {
    const ask = (path: string, longestMs: number): Promise<string> =>
      code(
        safeRequest(
          {
            url: `http://127.0.0.1:${port}/api/${path}`,
            method: 'GET',
            timeoutMs: 300,
            longestMs,
            maxResponseBytes: 1000,
            onText: () => undefined,
          },
          { allowPrivateNetworks: true },
        ),
      );
    expect(await ask('drips', 5000)).toBe('OK');
    expect(await ask('drips-stall', 5000)).toContain('No answer within 300 ms');
    expect(await ask('drips', 400)).toContain('No answer within 400 ms');
  });
});

describe('web API connections', () => {
  it('keep secrets sealed and write-only, and add authentication to requests under the base URL', async () => {
    const conn = await dev().define(
      T,
      {
        key: 'shop',
        kind: 'http',
        name: 'Shop',
        config: { baseUrl: `http://127.0.0.1:${port}/api`, auth: { scheme: 'bearer' } },
        secrets: { token: 'tok-123' },
      },
      actor,
    );
    expect(conn).toMatchObject({ key: 'shop', secretsSet: ['token'], version: 1 });
    expect(JSON.stringify(await dev().list(T))).not.toContain('tok-123');
    const stored =
      (await t.owner.query<{ secrets: string }>("SELECT secrets FROM ew.connections WHERE key = 'shop'")).rows[0]?.secrets ?? '';
    expect(stored).not.toContain('tok-123');

    const r = await dev().http(T, 'shop', {
      method: 'POST',
      path: '/orders',
      query: { page: '2' },
      body: { a: 1 },
      idempotencyKey: 'run-1-step-a',
    });
    expect(r).toMatchObject({ status: 200, ok: true, body: { path: '/api/orders?page=2', auth: 'Bearer tok-123' } });
    expect(r.headers['set-cookie']).toBeUndefined();
    const last = seen.at(-1);
    expect(last?.headers['idempotency-key']).toBe('run-1-step-a');
    expect(last?.body).toBe('{"a":1}');

    // Changing the name keeps the stored secret.
    await dev().define(
      T,
      { key: 'shop', kind: 'http', name: 'The shop', config: { baseUrl: `http://127.0.0.1:${port}/api`, auth: { scheme: 'bearer' } } },
      actor,
      1,
    );
    expect((await dev().http(T, 'shop', { method: 'GET', path: '/x' })).body).toMatchObject({ auth: 'Bearer tok-123' });
  });

  it('cannot be pointed elsewhere: no full URLs, no escaping the base path, no owned headers; redirects drop credentials', async () => {
    expect(await code(dev().http(T, 'shop', { method: 'GET', path: 'https://evil.example/' }))).toMatch(/not a full URL/);
    expect(await code(dev().http(T, 'shop', { method: 'GET', path: '//evil.example/x' }))).toMatch(/not a full URL/);
    expect(await code(dev().http(T, 'shop', { method: 'GET', path: '../admin' }))).toMatch(/leaves the connection/);
    expect(await code(dev().http(T, 'shop', { method: 'GET', path: '/x', headers: { Authorization: 'Bearer stolen' } }))).toMatch(
      /comes from the connection/,
    );
    const r = await dev().http(T, 'shop', { method: 'GET', path: '/redirect' });
    expect(r.body).toMatchObject({ path: '/api/echo', auth: null });
    // Without the development switch the same connection is refused.
    expect(await code(new Connections(t.db, box).http(T, 'shop', { method: 'GET', path: '/x' }))).toMatch(/^FORBIDDEN/);
  });
});

describe('email connections', () => {
  it('send through SMTP with the sealed login, and check recipients', async () => {
    await dev().define(
      T,
      {
        key: 'mail',
        kind: 'smtp',
        name: 'Mail',
        config: { host: '127.0.0.1', port: smtpPort, secure: false, from: 'bot@acme.test', fromName: 'Acme' },
        secrets: { username: 'mailer', password: 'pw' },
      },
      actor,
    );
    const sent = await dev().email(T, 'mail', {
      to: ['ada@client.test'],
      subject: 'Your order',
      text: 'It shipped.',
      messageId: 'run-1-mail',
    });
    expect(sent.accepted).toEqual(['ada@client.test']);
    expect(mails.at(-1)?.from).toBe('bot@acme.test');
    expect(mails.at(-1)?.data).toContain('Subject: Your order');
    expect(mails.at(-1)?.data).toContain('Message-ID: <run-1-mail@epochweave>');
    expect(await code(dev().email(T, 'mail', { to: ['not-an-email'], subject: 's', text: 't' }))).toMatch(/Not email addresses/);
    expect(
      await code(dev().email(T, 'mail', { to: Array.from({ length: 51 }, (_, i) => `u${i}@x.test`), subject: 's', text: 't' })),
    ).toMatch(/At most 50/);
    expect(await code(dev().email(T, 'shop', { to: ['a@b.test'], subject: 's', text: 't' }))).toMatch(/is a http connection/);
    expect(await dev().test(T, 'mail')).toMatchObject({ ok: true });
  });
});
