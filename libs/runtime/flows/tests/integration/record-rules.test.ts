/**
 * Record rules on the real logic engine: a purchase-request flow (draft → submitted → approved or
 * rejected) with a guard, a role-limited transition, and validation on save and on transitions.
 * The business rules are fixture data, as a module or a tenant would write them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, type Engine } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { FieldProps } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { RecordRules, toXStateConfig } from '../../src';

const O = 'test.request';
const fields: FieldProps[] = [
  { object: O, key: 'title', type: 'text', label: 'Title' },
  { object: O, key: 'amount', type: 'money', label: 'Amount' },
  { object: O, key: 'reason', type: 'longText', label: 'Reason' },
  { object: O, key: 'status', type: 'status', label: 'Status' },
];

const component = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];

const components = new Map<string, ResolvedComponent>([
  component('flow:test.request', 'flow', {
    object: O,
    field: 'status',
    name: 'Request approval',
    initial: 'draft',
    states: {
      draft: { on: { submit: { target: 'submitted', guard: 'model:test.readyToSubmit', label: 'Submit' } } },
      submitted: { on: { approve: { target: 'approved', roles: ['approver'] }, reject: { target: 'rejected', roles: ['approver'] } } },
      approved: { type: 'final' },
      rejected: { type: 'final' },
    },
  }),
  component('model:test.readyToSubmit', 'model', {
    name: 'Ready to submit',
    object: O,
    purpose: 'validation',
    on: 'manual',
    elements: [
      { id: 'i1', kind: 'input', name: 'reason', type: 'text' },
      { id: 'c1', kind: 'check', name: 'hasReason', formula: 'NOT ISBLANK(reason)', message: 'Say why you need it' },
    ],
  }),
  component('model:test.onSave', 'model', {
    name: 'Amount rules',
    object: O,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'i1', kind: 'input', name: 'amount', type: 'money' },
      { id: 'i2', kind: 'input', name: 'title', type: 'text' },
      {
        id: 'c1',
        kind: 'check',
        name: 'positive',
        formula: 'ISBLANK(amount) OR amount > MONEY(0, CURRENCY(amount))',
        message: 'The amount must be positive',
      },
      { id: 'c2', kind: 'check', name: 'titled', formula: 'NOT ISBLANK(title)', message: 'Give it a title' },
    ],
  }),
  component('model:test.onTransition', 'model', {
    name: 'Approval limit',
    object: O,
    purpose: 'validation',
    on: 'transition',
    effectiveFrom: '2026-01-01',
    elements: [
      { id: 'i1', kind: 'input', name: 'amount', type: 'money' },
      { id: 'i2', kind: 'input', name: 'status', type: 'text' },
      {
        id: 'c1',
        kind: 'check',
        name: 'limit',
        formula: 'status <> "approved" OR amount <= MONEY(1000, CURRENCY(amount))',
        message: 'Over 1000 needs the board',
      },
    ],
  }),
]);

let engine: Engine;
let rules: RecordRules;
const approver = (roles: readonly string[]): Promise<boolean> => Promise.resolve(roles.includes('approver'));
const nobody = (): Promise<boolean> => Promise.resolve(false);
const kes = (amount: string) => ({ amount, currency: 'KES' });

async function code(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}

beforeAll(async () => {
  engine = await createNodeEngine();
  rules = new RecordRules(components, engine, new FixedClock(new Date('2026-12-23T08:00:00Z')));
});

describe('record rules', () => {
  it('new records start in the initial state and run the save rules with every failure', async () => {
    expect(rules.prepareCreate(O, fields, { title: 'Chairs', amount: kes('300') })).toMatchObject({ status: 'draft' });
    expect(await code(() => rules.prepareCreate(O, fields, { title: 'x', status: 'approved' }))).toBe('VALIDATION_FAILED');
    try {
      rules.prepareCreate(O, fields, { amount: kes('-5') });
      expect.unreachable();
    } catch (e) {
      expect((e as { details: { failures: { check: string }[] } }).details.failures.map((f) => f.check)).toEqual(['positive', 'titled']);
    }
  });

  it('status changes only through transitions', async () => {
    const current = { title: 'Chairs', amount: kes('300'), status: 'draft' };
    expect(
      await code(() => {
        rules.checkUpdate(O, fields, current, { status: 'approved' });
      }),
    ).toBe('VALIDATION_FAILED');
    expect(
      await code(() => {
        rules.checkUpdate(O, fields, current, { title: 'Desks' });
      }),
    ).toBe('OK');
  });

  it('guards, roles and transition rules decide each move, and options explain why not', async () => {
    const draft = { title: 'Chairs', amount: kes('300'), status: 'draft', reason: null };
    expect(await rules.options(O, fields, draft, approver)).toEqual([
      {
        field: 'status',
        event: 'submit',
        label: 'Submit',
        from: 'draft',
        to: 'submitted',
        allowed: false,
        reasons: ['Say why you need it'],
      },
    ]);
    expect(await code(rules.transition(O, fields, draft, 'submit', approver))).toBe('VALIDATION_FAILED');
    expect(await rules.transition(O, fields, { ...draft, reason: 'Team grew' }, 'submit', nobody)).toEqual({
      field: 'status',
      event: 'submit',
      from: 'draft',
      to: 'submitted',
    });

    const submitted = { ...draft, reason: 'Team grew', status: 'submitted' };
    expect(await code(rules.transition(O, fields, submitted, 'approve', nobody))).toBe('FORBIDDEN');
    expect(await code(rules.transition(O, fields, submitted, 'submit', approver))).toBe('CONFLICT');
    await expect(rules.transition(O, fields, submitted, 'submit', approver)).rejects.toThrow(
      /^"Submit" is not possible while the status is Submitted$/i,
    );
    expect((await rules.transition(O, fields, submitted, 'approve', approver)).to).toBe('approved');
    const big = { ...submitted, amount: kes('5000') };
    expect(await code(rules.transition(O, fields, big, 'approve', approver))).toBe('VALIDATION_FAILED');
    expect(await code(rules.transition(O, fields, big, 'reject', approver))).toBe('OK');
    expect(await rules.options(O, fields, { ...big, status: 'approved' }, approver)).toEqual([]);
  });

  it('rules outside their dates do not run', async () => {
    const early = new RecordRules(components, engine, new FixedClock(new Date('2025-06-01T00:00:00Z')));
    const big = { title: 'Car', amount: kes('5000'), status: 'submitted', reason: 'x' };
    expect((await early.transition(O, fields, big, 'approve', approver)).to).toBe('approved');
  });

  it('exports an XState machine config', () => {
    const [flow] = rules.flowsOf(O);
    expect(flow && toXStateConfig(flow)).toEqual({
      id: 'flow:test.request',
      initial: 'draft',
      states: {
        draft: { on: { submit: { target: 'submitted', guard: 'model:test.readyToSubmit', meta: { label: 'Submit' } } } },
        submitted: {
          on: {
            approve: { target: 'approved', meta: { roles: ['approver'] } },
            reject: { target: 'rejected', meta: { roles: ['approver'] } },
          },
        },
        approved: { type: 'final' },
        rejected: { type: 'final' },
      },
    });
  });
});
