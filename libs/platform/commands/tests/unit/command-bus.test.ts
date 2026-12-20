import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { CommandBus, CommandRegistry, defineCommand, effectivePermissions, parityIssues, type CommandContext } from '../../src';

const T = '00000000-0000-7000-8000-000000000001';
const U = '00000000-0000-7000-8000-00000000000a';
const echo = defineCommand({
  name: 'test.echo',
  title: 'Echo',
  description: 'Returns its input',
  permission: 'write',
  readOnly: false,
  surfaces: { ui: 'Test', ai: true },
  input: z.object({ text: z.string().max(5) }),
  handler: (_ctx, i) => Promise.resolve(i.text),
});
const registry = new CommandRegistry().register(echo);
const user = (role: CommandContext['role']): CommandContext => ({ tenantId: T, actor: { type: 'user', id: U }, role });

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
  it('checks permissions by role', async () => {
    const audit: string[] = [];
    const bus = new CommandBus(registry, { record: (e) => audit.push(`${e.command}:${String(e.ok)}`) });
    expect(await bus.execute(user('member'), 'test.echo', { text: 'hi' })).toBe('hi');
    expect(await code(bus.execute(user('viewer'), 'test.echo', { text: 'hi' }))).toBe('FORBIDDEN');
    expect(audit).toEqual(['test.echo:true', 'test.echo:false']);
  });

  it('an agent gets the intersection of its scope and its user role', async () => {
    const bus = new CommandBus(registry);
    const agent = (role: CommandContext['role'], scope: CommandContext['agentScope']): CommandContext => ({
      tenantId: T,
      actor: { type: 'agent', id: 'helper', onBehalfOf: U },
      role,
      ...(scope ? { agentScope: scope } : {}),
    });
    expect(await code(bus.execute(agent('owner', ['read']), 'test.echo', { text: 'x' }))).toBe('FORBIDDEN');
    expect(await code(bus.execute(agent('viewer', ['read', 'write']), 'test.echo', { text: 'x' }))).toBe('FORBIDDEN');
    expect(await bus.execute(agent('member', ['read', 'write']), 'test.echo', { text: 'x' })).toBe('x');
    expect(effectivePermissions(agent('owner', undefined))).toEqual([]);
  });

  it('validates input and refuses unknown commands', async () => {
    const bus = new CommandBus(registry);
    expect(await code(bus.execute(user('owner'), 'test.echo', { text: 'too long' }))).toBe('VALIDATION_FAILED');
    expect(await code(bus.execute(user('owner'), 'test.nope', {}))).toBe('NOT_FOUND');
  });

  it('finds commands without a UI path or AI exposure', () => {
    const hidden = defineCommand({ ...echo, name: 'test.hidden', surfaces: { ui: '', ai: false } });
    expect(parityIssues(new CommandRegistry().register(echo, hidden))).toEqual([
      'test.hidden has no UI path',
      'test.hidden is not available to AI agents and MCP',
    ]);
  });
});
