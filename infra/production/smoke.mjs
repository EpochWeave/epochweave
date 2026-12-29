// The checks behind smoke.sh, against the running production stack. Three runs share state.json:
//   use       a new installation: pages, headers, health, sign-up, the console owner, an invitation
//   change    after the backup: a record the restore must not bring back, and a deleted file it must
//   restored  after the restore: the same people, permissions, records and files as at the backup
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { get, request as plainRequest } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const dir = process.env.SMOKE_DIR;
const ca = readFileSync(join(dir, 'ca.crt'));
const APP = 'app.localhost';
const CONSOLE = 'console.localhost';
const PASSWORD = 'a long and memorable smoke-test passphrase';

/** One HTTPS request to the proxy on this machine, with its certificate checked against Caddy's authority. */
function send(host, method, path, { body, token, cookie, headers = {} } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        servername: host,
        port: 443,
        path,
        method,
        ca,
        timeout: 30_000,
        headers: {
          host,
          ...(payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...(cookie === undefined ? {} : { cookie }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const json = /json/.test(res.headers['content-type'] ?? '') && text !== '' ? JSON.parse(text) : undefined;
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`${method} ${host}${path} timed out`)));
    req.on('error', reject);
    req.end(payload);
  });
}

async function expectStatus(status, host, method, path, options) {
  const r = await send(host, method, path, options);
  assert.equal(r.status, status, `${method} ${host}${path}: ${r.status} ${r.text.slice(0, 500)}`);
  return r;
}

const command = async (who, name, input, status = 200) =>
  (await expectStatus(status, APP, 'POST', `/v1/workspaces/${who.workspaceId}/commands/${name}`, { body: input, token: who.token })).json
    ?.result;

const ok = (what) => console.log(`ok: ${what}`);

function base32(text) {
  let bits = '';
  for (const c of text) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

/** An authenticator's code; `ahead` steps into the future, since each step's code works once. */
function authenticatorCode(secret, ahead = 0) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac('sha1', base32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function pagesAndHeaders() {
  const redirect = await new Promise((resolve, reject) =>
    get({ host: '127.0.0.1', port: 80, path: '/sign-in', headers: { host: APP } }, resolve).on('error', reject),
  );
  redirect.resume();
  assert.equal(redirect.statusCode, 308);
  assert.equal(redirect.headers.location, `https://${APP}/sign-in`);
  ok('HTTP redirects to HTTPS');

  for (const [host, path] of [
    [APP, '/'],
    [APP, '/sign-in'],
    [APP, '/v1/auth/sign-up'],
    [CONSOLE, '/'],
  ]) {
    const { headers } = await expectStatus(200, host, 'GET', path);
    assert.match(headers['strict-transport-security'] ?? '', /^max-age=31536000; includeSubDomains$/, `${host}${path} HSTS`);
    assert.equal(headers['x-content-type-options'], 'nosniff', `${host}${path}`);
    assert.equal(headers['x-frame-options'], 'DENY', `${host}${path}`);
    assert.match(headers['content-security-policy'] ?? '', /default-src '(self|none)'.*frame-ancestors 'none'/, `${host}${path} CSP`);
    assert.equal(headers.server, undefined, `${host}${path} names its server`);
  }
  ok('security headers, once each, on pages and API answers');

  // An interface's page is shown inside the app, so the proxy must leave its rules to the API (ADR 0051).
  const frame = (await expectStatus(404, APP, 'GET', '/v1/interfaces/acme.none/1.0.0/frame')).headers;
  assert.equal(
    frame['content-security-policy'],
    "default-src 'none'; frame-ancestors 'none'",
    'the proxy adds to the rules of an interface page',
  );
  assert.equal(frame['x-content-type-options'], 'nosniff');
  ok('the page of an interface has only the rules the API gives it');

  const page = (await expectStatus(200, APP, 'GET', '/')).text;
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1];
  assert.ok(script, 'the web app names its script');
  assert.match((await expectStatus(200, APP, 'GET', script)).headers['cache-control'] ?? '', /immutable/);
  ok('the web app and its assets are served');

  await expectStatus(200, APP, 'GET', '/health/ready');
  await expectStatus(200, CONSOLE, 'GET', '/health');
  ok('health of the app and the console');
}

const TASK = 'custom.task';
const taskObject = [
  { op: 'define', id: `object:${TASK}`, type: 'object', props: { key: TASK, labelSingular: 'Task', labelPlural: 'Tasks' } },
  {
    op: 'define',
    id: `field:${TASK}.title`,
    type: 'field',
    props: { object: TASK, key: 'title', type: 'text', label: 'Title', required: true },
  },
  { op: 'define', id: `field:${TASK}.papers`, type: 'field', props: { object: TASK, key: 'papers', type: 'file', label: 'Papers' } },
  { op: 'define', id: `document:${TASK}`, type: 'document', props: { name: 'Task sheet', object: TASK, signatures: ['Done by'] } },
].map((entry) => ({ op: 'upsertEntry', entry }));

/** One request to a signed storage link. Its name means this machine only inside the stack. */
function atStorage(method, link, bytes) {
  const url = new URL(link);
  return new Promise((resolve, reject) => {
    const headers = { host: url.host, ...(bytes === undefined ? {} : { 'content-length': bytes.length }) };
    const req = plainRequest(
      { host: '127.0.0.1', port: url.port, path: url.pathname + url.search, method, headers, timeout: 30_000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('timeout', () => req.destroy(new Error(`${method} ${url.pathname} timed out`)));
    req.on('error', reject);
    req.end(bytes);
  });
}

const PAPER = Buffer.from('%PDF-1.4\nA signed delivery note\n%%EOF');

const linkTo = async (who, record) =>
  Object.values((await command(who, 'files.links', { object: TASK, records: [record] })).files)[0]?.download;

async function addPaper(who, record) {
  const target = { object: TASK, field: 'papers' };
  const { id, upload } = await command(who, 'files.start', { ...target, record: record.id, name: 'note.pdf', size: PAPER.length });
  assert.equal((await atStorage('PUT', upload, PAPER)).status, 200, 'the upload link takes the file');
  await command(who, 'files.finish', { ...target, id });
  await command(who, 'records.update', { object: TASK, id: record.id, version: record.version, values: { papers: [{ id }] } });
  const got = await atStorage('GET', await linkTo(who, record.id));
  assert.deepEqual([got.status, got.text], [200, PAPER.toString()]);
  assert.match(got.headers['content-disposition'] ?? '', /^attachment/);
  const app = (await expectStatus(200, APP, 'GET', '/')).headers['content-security-policy'];
  assert.ok(app.includes(`connect-src 'self' ${new URL(upload).origin};`), 'pages may send files to storage');
  ok('a file goes to storage and comes back');
}

async function use() {
  await pagesAndHeaders();

  const signedUp = (
    await expectStatus(201, APP, 'POST', '/v1/auth/sign-up', {
      body: { email: 'vincent@example.test', password: PASSWORD, displayName: 'Vincent', workspaceName: 'Smoke Hire' },
    })
  ).json;
  const owner = { token: signedUp.token, workspaceId: signedUp.workspaceId };
  await command(owner, 'metadata.apply', { expectedVersion: 0, changeSet: { title: 'Tasks', source: 'user', ops: taskObject } });
  const record = await command(owner, 'records.create', { object: TASK, values: { title: 'Kept by the backup' } });
  ok('sign-up, a change to the system and a record');
  await addPaper(owner, record);
  const pdf = await command(owner, 'documents.render', { document: `document:${TASK}`, id: record.id });
  assert.match(Buffer.from(pdf.base64, 'base64').toString('latin1'), /^%PDF-[\s\S]*Roboto/, 'a document is a PDF with its font');
  ok('a record becomes a PDF');

  const { modules } = await command(owner, 'modules.available', {});
  assert.ok(
    modules.some((m) => m.key === 'accounting'),
    'the built modules load',
  );
  assert.ok(!modules.some((m) => m.key.startsWith('fixture-')), 'test modules are left out');
  ok('modules load as built JavaScript');

  const invite = new URL(process.env.CONSOLE_INVITE);
  assert.equal(invite.host, CONSOLE);
  const staff = { headers: { 'x-ew-staff': '1', origin: `https://${CONSOLE}` } };
  const token = invite.hash.slice(1);
  const { secret } = (await expectStatus(200, CONSOLE, 'POST', '/v1/invites/details', { ...staff, body: { token } })).json;
  const accepted = await expectStatus(200, CONSOLE, 'POST', '/v1/invites/accept', {
    ...staff,
    body: { token, password: PASSWORD, code: authenticatorCode(secret) },
  });
  const cookie = accepted.headers['set-cookie']?.[0] ?? '';
  assert.match(cookie, /; HttpOnly/i);
  assert.match(cookie, /; Secure/i);
  const session = { ...staff, cookie: cookie.split(';')[0] };
  await expectStatus(200, CONSOLE, 'POST', '/v1/platform/switches/signups', {
    ...session,
    body: { enabled: false, reason: 'Clients join by invitation', code: authenticatorCode(secret, 1) },
  });
  // The app reads switches at most every 10 seconds.
  const until = Date.now() + 20_000;
  while ((await expectStatus(200, APP, 'GET', '/v1/auth/sign-up')).json.open) {
    assert.ok(Date.now() < until, 'sign-up stays open after the console turned it off');
    await sleep(1_000);
  }
  ok('the console owner signs in with an authenticator and turns sign-up off');

  const invited = await command(owner, 'members.invite', { email: 'client@example.test', role: 'client' });
  const joined = (
    await expectStatus(201, APP, 'POST', '/v1/auth/invitations/join', {
      body: { token: invited.token, displayName: 'Client', password: PASSWORD },
    })
  ).json;
  const client = { token: joined.token, workspaceId: joined.workspaceId };
  assert.equal((await command(client, 'records.get', { object: TASK, id: record.id })).values.title, 'Kept by the backup');
  await command(client, 'metadata.apply', { expectedVersion: 1, changeSet: { title: 'No', source: 'user', ops: taskObject } }, 403);
  ok('a client joins by invitation with sign-up off, uses records and cannot change the setup');

  writeFileSync(join(dir, 'state.json'), JSON.stringify({ workspaceId: owner.workspaceId, recordId: record.id }));
}

const state = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));

async function signIn(email) {
  const r = await expectStatus(200, APP, 'POST', '/v1/auth/sign-in', { body: { email, password: PASSWORD } });
  return { token: r.json.token, workspaceId: state().workspaceId };
}

async function change() {
  const owner = await signIn('vincent@example.test');
  await command(owner, 'records.create', { object: TASK, values: { title: 'Made after the backup' } });
  const link = await linkTo(owner, state().recordId);
  const { version } = await command(owner, 'records.get', { object: TASK, id: state().recordId });
  await command(owner, 'records.update', { object: TASK, id: state().recordId, version, values: { papers: null } });
  const until = Date.now() + 30_000;
  while ((await atStorage('GET', link)).status !== 404) {
    assert.ok(Date.now() < until, 'a file taken off its record stays in storage');
    await sleep(500);
  }
  ok('a file taken off its record leaves storage');
}

async function restored() {
  const client = await signIn('client@example.test');
  const { records } = await command(client, 'records.list', { object: TASK });
  assert.deepEqual(
    records.map((r) => [r.id, r.values.title]),
    [[state().recordId, 'Kept by the backup']],
  );
  assert.equal((await atStorage('GET', await linkTo(client, state().recordId))).text, PAPER.toString(), 'the file came back');
  await command(client, 'metadata.apply', { expectedVersion: 1, changeSet: { title: 'No', source: 'user', ops: taskObject } }, 403);
  const owner = await signIn('vincent@example.test');
  await command(owner, 'records.create', { object: TASK, values: { title: 'Made after the restore' } });
  ok('the restored system has the people, permissions, records and files of the backup, and takes new ones');
}

const runs = { use, change, restored };
await runs[process.argv[2]]();
