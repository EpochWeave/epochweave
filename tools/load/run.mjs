#!/usr/bin/env node
// Load test for the customer API (ADR 0033). Signs up several workspaces, installs the showcase
// fixture module in each, seeds records, then runs a read-heavy mix of commands from many virtual
// users at once and reports latency percentiles, throughput and errors per command.
//
//   node tools/load/run.mjs [--base http://localhost:3000] [--workspaces 4] [--users 40]
//                           [--seconds 60] [--seed 200] [--out report.json]
//
// Run it against a disposable stack whose rate limits are raised for the test
// (COMMAND_READ_RATE_LIMIT, COMMAND_WRITE_RATE_LIMIT, WORKSPACE_RATE_LIMIT); never against production.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:3000' },
    workspaces: { type: 'string', default: '4' },
    users: { type: 'string', default: '40' },
    seconds: { type: 'string', default: '60' },
    seed: { type: 'string', default: '200' },
    out: { type: 'string' },
  },
});
const base = o.base.replace(/\/$/, '');
const NS = 'fixtureshowcase';
const MIX = [
  ['records.list', 0.5],
  ['records.get', 0.25],
  ['records.count', 0.1],
  ['records.create', 0.1],
  ['records.update', 0.05],
];

async function post(path, body, token) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, json: text === '' ? {} : JSON.parse(text) };
}

async function workspace(i) {
  const s = await post('/v1/auth/sign-up', {
    email: `load-${Date.now()}-${i}@load.test`,
    password: 'a long and memorable load-test passphrase',
    displayName: `Load ${i}`,
    workspaceName: `Load ${i}`,
  });
  if (s.status !== 201) throw new Error(`sign-up: ${JSON.stringify(s.json)}`);
  const w = { id: s.json.workspaceId, token: s.json.token, ids: [] };
  const install = await command(w, 'metadata.apply', {
    expectedVersion: 0,
    changeSet: { title: 'Install the showcase', source: 'user', ops: [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }] },
  });
  if (install.status !== 200) throw new Error(`install: ${JSON.stringify(install.json)}`);
  for (let n = 0; n < Number(o.seed); n++) {
    const r = await command(w, 'records.create', { object: `${NS}.company`, values: { name: `Company ${n}`, industry: 'retail' } });
    if (r.status !== 200) throw new Error(`seed: ${JSON.stringify(r.json)}`);
    w.ids.push({ id: r.json.result.id, version: 1 });
  }
  return w;
}

const command = (w, name, input) => post(`/v1/workspaces/${w.id}/commands/${name}`, input, w.token);

function inputFor(name, w) {
  const pick = w.ids[Math.floor(Math.random() * w.ids.length)];
  switch (name) {
    case 'records.list':
      return [{ object: `${NS}.company`, limit: 50 }];
    case 'records.get':
      return [{ object: `${NS}.company`, id: pick.id }];
    case 'records.count':
      return [{ object: `${NS}.company` }];
    case 'records.create':
      return [{ object: `${NS}.company`, values: { name: `Load ${Date.now()}`, industry: 'health' } }];
    default:
      return [{ object: `${NS}.company`, id: pick.id, version: pick.version, values: { website: `https://c${Date.now()}.example` } }, pick];
  }
}

function choose() {
  let r = Math.random();
  for (const [name, share] of MIX) if ((r -= share) <= 0) return name;
  return MIX[0][0];
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

console.log(`setting up ${o.workspaces} workspaces with ${o.seed} records each…`);
const spaces = [];
for (let i = 0; i < Number(o.workspaces); i++) spaces.push(await workspace(i));

const stats = new Map(MIX.map(([n]) => [n, { ms: [], errors: {} }]));
const until = Date.now() + Number(o.seconds) * 1000;
console.log(`running ${o.users} virtual users for ${o.seconds}s…`);
const started = Date.now();
await Promise.all(
  Array.from({ length: Number(o.users) }, async (_, u) => {
    const w = spaces[u % spaces.length];
    while (Date.now() < until) {
      const name = choose();
      const [input, pick] = inputFor(name, w);
      const t = performance.now();
      const r = await command(w, name, input).catch(() => ({ status: 0, json: {} }));
      const s = stats.get(name);
      s.ms.push(performance.now() - t);
      if (r.status !== 200) {
        const code = r.json.code ?? String(r.status);
        // Two users updating one record at once is expected; it is reported, not counted as a fault.
        s.errors[code] = (s.errors[code] ?? 0) + 1;
      } else if (pick) pick.version = r.json.result.version;
    }
  }),
);
const elapsed = (Date.now() - started) / 1000;

const report = { at: new Date().toISOString(), base, workspaces: spaces.length, users: Number(o.users), seconds: elapsed, commands: {} };
let total = 0;
for (const [name, s] of stats) {
  const sorted = [...s.ms].sort((a, b) => a - b);
  total += sorted.length;
  report.commands[name] = {
    requests: sorted.length,
    perSecond: +(sorted.length / elapsed).toFixed(1),
    p50: +pct(sorted, 50).toFixed(1),
    p95: +pct(sorted, 95).toFixed(1),
    p99: +pct(sorted, 99).toFixed(1),
    errors: s.errors,
  };
}
report.perSecond = +(total / elapsed).toFixed(1);
console.table(report.commands);
console.log(`total ${total} requests, ${report.perSecond}/s`);
if (o.out) writeFileSync(o.out, JSON.stringify(report, null, 2) + '\n');
