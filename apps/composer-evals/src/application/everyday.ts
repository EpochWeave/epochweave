import { isDeepStrictEqual } from 'node:util';
import { blueprintSchema, type Blueprint } from '@ew/composer/blueprint';
import type { Platform } from '@ew/runtime/server';
import { z } from 'zod';
import { evalWorkspace, setUpModel, type EvalModel } from './harness';

/** One thing people ask of the model besides building, and whether it came out right. */
export interface EverydayResult {
  readonly what: string;
  readonly ok: boolean;
  readonly got: string;
}

const field = (key: string, type: string, label: string, more: Readonly<Record<string, unknown>> = {}) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id: `field:custom.request.${key}`, type: 'field', props: { object: 'custom.request', key, type, label, ...more } },
});
const KINDS = [
  { id: 'fault', label: 'Something is broken' },
  { id: 'price', label: 'A question about a price' },
  { id: 'thanks', label: 'A thank you' },
];
const REQUESTS = [
  {
    title: 'Water pump',
    worth: 4000,
    text: 'Good morning, the pump you sold me on 3 March 2026 stopped. I paid 12500 for it. Please come today, we have no water!',
  },
  { title: 'Tank', worth: 9000, text: 'How much is a 5000 litre tank?' },
  { title: 'Pipes', worth: 2500, text: 'Thank you for the pipes.' },
];

const REPAIRS: Blueprint = blueprintSchema.parse({
  summary: 'Phone repairs.',
  objects: [
    {
      name: 'Repair',
      plural: 'Repairs',
      fields: [
        { name: 'Phone', type: 'text', required: true },
        { name: 'Price', type: 'money', currency: 'KES' },
        { name: 'Paid', type: 'money', currency: 'KES' },
        { name: 'Owed', type: 'money', currency: 'KES', calculated: { formula: '[Price] - [Paid]', emptyIsZero: true } },
      ],
      statusFlow: {
        name: 'Repair stages',
        start: 'In',
        states: [{ name: 'In' }, { name: 'Collected', final: true }],
        moves: [{ name: 'Collect', from: 'In', to: 'Collected' }],
      },
    },
    { name: 'Supplier', plural: 'Suppliers', fields: [{ name: 'Name', type: 'text', required: true }] },
  ],
  scenarios: [
    {
      name: 'What is owed',
      steps: [
        { do: 'create', object: 'Repair', as: 'repair1', values: { Phone: 'Tecno', Price: 3000, Paid: 1000 } },
        { do: 'check', record: 'repair1', field: 'Owed', equals: 2000 },
      ],
    },
  ],
});

const answerSchema = z.object({ answer: z.object({ text: z.string() }) });
const runSchema = z.object({ status: z.string(), steps: z.array(z.object({ path: z.string(), output: z.unknown() })) });
const listSchema = z.object({ records: z.array(z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) })) });

/** The assistant and a workflow's AI step with the real model: a few cents, and what no scripted model can show. */
export async function everyday(p: Platform, model: EvalModel | undefined): Promise<EverydayResult[]> {
  const ctx = await evalWorkspace(p, 'everyday');
  if (model) await setUpModel(p, ctx, model);
  const run = (name: string, input: unknown): Promise<unknown> => p.bus.execute(ctx, name, input);
  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Requests',
      source: 'user',
      ops: [
        {
          op: 'upsertEntry',
          entry: {
            op: 'define',
            id: 'object:custom.request',
            type: 'object',
            props: { key: 'custom.request', labelSingular: 'Request', labelPlural: 'Requests', titleField: 'title' },
          },
        },
        field('title', 'text', 'Title'),
        field('text', 'longText', 'What they wrote'),
        field('worth', 'integer', 'Worth'),
        field('kind', 'select', 'Kind', { options: KINDS }),
      ],
    },
  });
  for (const values of REQUESTS) await run('records.create', { object: 'custom.request', values });

  const said: string[] = [];
  const asked = answerSchema.parse(
    await p.bus.execute(
      {
        ...ctx,
        progress: ({ text }) => {
          if (typeof text === 'string') said.push(text);
        },
      },
      'assistant.ask',
      { message: 'Which request is worth the most, and how much are all of them worth together?' },
    ),
  ).answer.text;

  await run('workflows.save', {
    key: 'sort',
    workflow: {
      name: 'Sort requests',
      trigger: { type: 'manual', object: 'custom.request' },
      steps: [
        {
          id: 'read',
          type: 'aiAgent',
          instructions: 'These are messages of customers of a hardware shop. Amounts are in shillings.',
          input: { $formula: 'record.text' },
          questions: [
            { key: 'kind', label: 'What is it about?', type: 'choice', choices: KINDS },
            { key: 'urgent', label: 'Do they need someone today?', type: 'bool' },
            { key: 'paid', label: 'What they say they paid', type: 'number' },
            { key: 'bought', label: 'The day they bought it', type: 'date' },
            { key: 'phone', label: 'Their phone number', type: 'text' },
          ],
        },
        {
          id: 'put',
          type: 'recordUpdate',
          object: 'custom.request',
          record: { $formula: 'record.id' },
          values: { kind: { $formula: 'read.kind' } },
        },
      ],
    },
  });
  const { records } = listSchema.parse(await run('records.list', { object: 'custom.request' }));
  const pump = records.find((r) => r.values['title'] === 'Water pump');
  const { runId } = z
    .object({ runId: z.string() })
    .parse(await run('workflows.start', { workflow: 'workflow:custom.sort', recordId: pump?.id }));
  await p.workflows.tick();
  const done = runSchema.parse(await run('workflows.run', { runId }));
  const read = done.steps.find((s) => s.path === 'read')?.output;
  const right = { kind: 'fault', urgent: true, paid: '12500', bought: '2026-03-03', phone: null };

  const { blueprint: revised } = z.object({ blueprint: blueprintSchema }).parse(
    await run('composer.revise', {
      blueprint: REPAIRS,
      request: 'Nobody may collect a phone before it is fully paid. And note which day it came in.',
    }),
  );
  const [before, supplier] = REPAIRS.objects;
  const repair = revised.objects.find((o) => o.name === 'Repair');
  const kept =
    isDeepStrictEqual(
      revised.objects.find((o) => o.name === 'Supplier'),
      supplier,
    ) && before?.fields.every((f) => repair?.fields.some((x) => isDeepStrictEqual(x, f))) === true;
  const changed = repair?.rules?.some((r) => r.move === 'Collect') === true && repair.fields.some((f) => f.type === 'date');

  return [
    {
      what: 'A change to a draft changes that and nothing else',
      ok: kept && changed,
      got: JSON.stringify({ kept, changed, fields: repair?.fields.map((f) => f.name), rules: repair?.rules }),
    },
    { what: 'The assistant answers from the records', ok: /tank/i.test(asked) && /15[,. ]?500/.test(asked), got: asked },
    { what: 'Its answer arrives in pieces', ok: said.length > 2 && said.at(-1)?.trim() === asked, got: `${String(said.length)} pieces` },
    {
      what: 'A workflow reads a message',
      ok: isDeepStrictEqual(read, right),
      got: `${done.status}: ${JSON.stringify(read)}`,
    },
  ];
}
