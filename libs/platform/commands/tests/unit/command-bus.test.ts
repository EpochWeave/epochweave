import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import type { Capability } from '@ew/platform/authz';
import { CommandBus, CommandRegistry, defineCommand, offeredTo, parityIssues, type CommandAccess, type CommandContext } from '../../src';

const T = '00000000-0000-7000-8000-000000000001';
const U = '00000000-0000-7000-8000-00000000000a';
const echo = defineCommand({
  name: 'test.echo',
  title: 'Echo',
  description: 'Returns its input',
  requires: 'manageMetadata',
  readOnly: false,
  ai: true,
  surfaces: { ui: 'Test', ai: true },
  input: z.object({ text: z.string().max(5) }),
  handler: (_ctx, i) => Promise.resolve(i.text),
});
const registry = new CommandRegistry().register(echo);
/** Access that grants exactly the listed capabilities; record checks are not used here. */
function access(caps: readonly Capability[]): CommandAccess {
  const no = (): Promise<never> => Promise.reject(new Error('not used'));
  return {
    can: (c) => Promise.resolve(caps.includes(c)),
    assertCan: no,
    canCreate: no,
    assertCanCreate: no,
    canRecord: no,
    assertRecord: no,
    readScope: no,
    hiddenFields: no,
    canRecords: (_object, records) => Promise.resolve(records.map(() => false)),
    share: no,
    unshare: no,
    shares: no,
    holdsRole: no,
    holdsAnyRole: no,
    actsOnSome: no,
  };
}
const user = (caps: readonly Capability[]): CommandContext => ({ tenantId: T, actor: { type: 'user', id: U }, access: access(caps) });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}

describe('command bus', () => {
  it('checks the required capability before running', async () => {
    const audit: string[] = [];
    const bus = new CommandBus(registry, { record: (e) => audit.push(`${e.command}:${String(e.ok)}`) });
    expect(await bus.execute(user(['manageMetadata']), 'test.echo', { text: 'hi' })).toBe('hi');
    expect(await code(bus.execute(user(['manageMembers']), 'test.echo', { text: 'hi' }))).toBe('FORBIDDEN');
    expect(audit).toEqual(['test.echo:true', 'test.echo:false']);
  });

  it('validates input and refuses unknown commands', async () => {
    const bus = new CommandBus(registry);
    expect(await code(bus.execute(user(['manageMetadata']), 'test.echo', { text: 'too long' }))).toBe('VALIDATION_FAILED');
    expect(await code(bus.execute(user(['manageMetadata']), 'test.nope', {}))).toBe('NOT_FOUND');
  });

  it('finds commands without a UI path or AI exposure', () => {
    const hidden = defineCommand({ ...echo, name: 'test.hidden', surfaces: { ui: '', ai: false } });
    expect(parityIssues(new CommandRegistry().register(echo, hidden))).toEqual([
      'test.hidden has no UI path',
      'test.hidden is not available to AI agents and MCP',
    ]);
  });

  it('refuses a command that deletes or takes away unless it says so', () => {
    const wipe = defineCommand({ ...echo, name: 'test.delete', readOnly: false });
    const marked = defineCommand({ ...wipe, name: 'test.remove', destructive: true });
    const reads = defineCommand({ ...wipe, name: 'test.deleted', readOnly: true });
    const undo = defineCommand({ ...wipe, name: 'test.cancelDeletion' });
    expect(parityIssues(new CommandRegistry().register(wipe, marked, reads, undo))).toEqual([
      'test.delete deletes or takes something away: mark it destructive',
    ]);
  });

  it('offers an AI app what its role can do, and nothing that is for people at a screen', async () => {
    const look = defineCommand({ ...echo, name: 'test.look', requires: 'member', readOnly: true });
    const write = defineCommand({ ...echo, name: 'test.write', requires: 'member', acts: 'update' as const });
    const wipe = defineCommand({ ...echo, name: 'test.wipe', requires: 'member', acts: 'delete' as const, destructive: true });
    const mine = defineCommand({ ...look, name: 'test.mine', forPeople: true });
    const all = new CommandRegistry().register(echo, look, write, wipe, mine);
    const names = async (caps: readonly Capability[], acts: readonly string[]): Promise<string[]> =>
      (await offeredTo(all, { ...access(caps), actsOnSome: (a) => Promise.resolve(acts.includes(a)) })).map((c) => c.name);
    expect(await names([], [])).toEqual(['test.look']);
    expect(await names([], ['update'])).toEqual(['test.look', 'test.write']);
    expect(await names(['manageMetadata'], ['update', 'delete'])).toEqual(['test.echo', 'test.look', 'test.wipe', 'test.write']);
  });
});
