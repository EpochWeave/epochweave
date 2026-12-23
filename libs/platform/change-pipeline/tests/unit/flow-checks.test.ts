import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { flowIssues, recordModelIssues } from '../../src/domain/checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const base = [
  c('object:t.req', 'object', { key: 't.req', labelSingular: 'Req', labelPlural: 'Reqs' }),
  c('field:t.req.status', 'field', { object: 't.req', key: 'status', type: 'status', label: 'Status' }),
  c('field:t.req.title', 'field', { object: 't.req', key: 'title', type: 'text', label: 'Title' }),
  c('field:t.req.amount', 'field', { object: 't.req', key: 'amount', type: 'money', label: 'Amount' }),
  c('field:t.req.meta', 'field', { object: 't.req', key: 'meta', type: 'json', label: 'Meta' }),
  c('model:t.ok', 'model', {
    name: 'OK',
    object: 't.req',
    purpose: 'validation',
    elements: [{ id: 'i', kind: 'input', name: 'amount', type: 'money' }],
  }),
  c('model:t.calc', 'model', { name: 'Calc', purpose: 'calculation', elements: [] }),
];
const codes = (issues: { code: string; message: string }[]): string[] => issues.map((i) => `${i.code}: ${i.message}`);

describe('flow checks', () => {
  it('accepts a sound flow', () => {
    const flow = c('flow:t.req', 'flow', {
      object: 't.req',
      name: 'F',
      initial: 'a',
      states: { a: { on: { go: { target: 'b', guard: 'model:t.ok' } } }, b: { type: 'final' } },
    });
    expect(flowIssues(new Map([...base, flow]))).toEqual([]);
  });

  it('finds every kind of broken flow', () => {
    const flow = c('flow:t.req', 'flow', {
      object: 't.req',
      field: 'title',
      name: 'F',
      initial: 'start',
      states: {
        a: { on: { go: { target: 'nowhere', guard: 'model:t.calc' } } },
        b: { type: 'final', on: { back: { target: 'a', guard: 'model:t.missing' } } },
      },
    });
    const twin = c('flow:t.req2', 'flow', { object: 't.req', field: 'title', name: 'G', initial: 'a', states: { a: {} } });
    expect(codes(flowIssues(new Map([...base, flow, twin])))).toEqual([
      'FLOW_INVALID: flow:t.req drives "title", a text field; use a field of type status',
      'FLOW_INVALID: flow:t.req: the initial state "start" is not one of its states',
      'FLOW_INVALID: flow:t.req: a --go--> "nowhere", which is not a state',
      'FLOW_INVALID: flow:t.req: guard "model:t.calc" must be a validation model',
      'FLOW_INVALID: flow:t.req: "b" is final but has transitions',
      'BROKEN_REFERENCE: flow:t.req: b --back--> is guarded by "model:t.missing", which is not a model',
      'FLOW_UNREACHABLE: flow:t.req: state "a" cannot be reached from "start"',
      'FLOW_UNREACHABLE: flow:t.req: state "b" cannot be reached from "start"',
      'FLOW_INVALID: flow:t.req2 and flow:t.req both drive t.req.title; a field has one flow',
      'FLOW_INVALID: flow:t.req2 drives "title", a text field; use a field of type status',
    ]);
  });

  it('record models read fields with matching types', () => {
    const bad = c('model:t.bad', 'model', {
      name: 'Bad',
      object: 't.req',
      purpose: 'validation',
      elements: [
        { id: '1', kind: 'input', name: 'amount', type: 'number' },
        { id: '2', kind: 'input', name: 'ghost', type: 'text' },
        { id: '3', kind: 'input', name: 'meta', type: 'text' },
        { id: '4', kind: 'input', name: 'title', type: 'text' },
      ],
    });
    expect(codes(recordModelIssues(new Map([...base, bad])))).toEqual([
      'MODEL_INVALID: model:t.bad: input "amount" reads a money field, so its type must be "money"',
      'BROKEN_REFERENCE: model:t.bad: input "ghost" is not a field of t.req',
      'MODEL_INVALID: model:t.bad: input "meta" reads a json field, so its type must be unsupported (json fields cannot be inputs)',
    ]);
  });

  it('record models may read a link as the linked record, with its fields and types', () => {
    const linked = [
      c('object:t.vendor', 'object', { key: 't.vendor', labelSingular: 'Vendor', labelPlural: 'Vendors' }),
      c('field:t.vendor.limit', 'field', { object: 't.vendor', key: 'limit', type: 'money', label: 'Limit' }),
      c('field:t.req.vendor', 'field', { object: 't.req', key: 'vendor', type: 'relation', label: 'Vendor', target: 't.vendor' }),
    ];
    const good = c('model:t.good', 'model', {
      name: 'Good',
      object: 't.req',
      purpose: 'validation',
      elements: [{ id: '1', kind: 'input', name: 'vendor', type: { record: { id: 'text', limit: 'money' } } }],
    });
    expect(recordModelIssues(new Map([...base, ...linked, good]))).toEqual([]);
    const bad = c('model:t.bad', 'model', {
      name: 'Bad',
      object: 't.req',
      purpose: 'validation',
      elements: [{ id: '1', kind: 'input', name: 'vendor', type: { record: { id: 'text', limit: 'number', ghost: 'text' } } }],
    });
    expect(codes(recordModelIssues(new Map([...base, ...linked, bad])))).toEqual([
      'MODEL_INVALID: model:t.bad: input "vendor" reads "limit" of the linked record, so its type must be "money"',
      'MODEL_INVALID: model:t.bad: input "vendor" reads "ghost", which is not a field of t.vendor',
    ]);
  });
});
