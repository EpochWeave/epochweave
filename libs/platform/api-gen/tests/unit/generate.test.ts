import { describe, expect, it } from 'vitest';
import { systemClock } from '@ew/shared/utils';
import type { FieldProps, ObjectProps } from '@ew/shared/contracts';
import {
  agentCommands,
  CommandRegistry,
  memberCommands,
  metadataCommands,
  parityIssues,
  recordCommands,
  roleCommands,
  workflowCommands,
  workspaceCommands,
  settingsCommands,
  ratesCommands,
  connectionCommands,
  type MetadataPipeline,
  type RecordStore,
  type RoleStore,
} from '@ew/platform/commands';
import { desiredTables, type ObjectModel } from '@ew/platform/data';
import { graphqlPlan, mcpTools, openApi } from '../../src';

// Generation reads definitions only; handlers never run here.
const unused = (): Promise<never> => Promise.reject(new Error('not used'));
const repo: RecordStore = {
  create: unused,
  update: unused,
  delete: unused,
  get: unused,
  list: unused,
  count: unused,
  latest: unused,
  restore: unused,
  deleted: unused,
  countEach: unused,
  createMany: () => Promise.resolve([]),
  saveMany: () => Promise.resolve([]),
  removeMany: unused,
  titles: unused,
  searchAll: unused,
  history: unused,
  transition: unused,
};
const roles: RoleStore = { roles: unused, defineRole: unused, removeRole: unused, settle: unused };
const pipeline: MetadataPipeline = { check: unused, apply: unused, history: unused, rollback: unused, resolved: unused, preview: unused };
const registry = new CommandRegistry().register(
  ...recordCommands({ repo, models: () => Promise.resolve(new Map()) }),
  ...metadataCommands({ pipeline }),
  ...roleCommands({ roles, models: () => Promise.resolve(new Map()) }),
  ...memberCommands({ members: { members: unused, invite: unused, setRole: unused }, roles }),
  ...agentCommands({ agents: { createAgent: unused, agents: unused, revokeAgent: unused }, roles }),
  ...workflowCommands({
    models: () => Promise.resolve(new Map()),
    workflows: {
      startManually: unused,
      rehearse: unused,
      tasks: unused,
      tasksFor: unused,
      answer: unused,
      runs: unused,
      activity: unused,
      run: unused,
      cancel: unused,
      tryAgain: unused,
      webhookSecret: unused,
      rotateWebhookSecret: unused,
    },
    clock: systemClock,
  }),
  ...workspaceCommands({
    settings: { get: unused, setTimeZone: unused, update: unused, logo: unused, setLogo: unused },
    preferences: { get: unused, set: unused },
  }),
  ...settingsCommands({ pipeline }),
  ...ratesCommands({
    settings: { get: unused },
    today: unused,
    rates: { latest: unused, currencies: unused, history: unused, set: unused, remove: unused },
  }),
  ...connectionCommands({ connections: { list: unused, define: unused, remove: unused, test: unused } }),
);

describe('API surfaces from one command registry', () => {
  it('every platform command has a UI path and is available to AI (parity)', () => {
    expect(parityIssues(registry)).toEqual([]);
  });

  it('MCP tools and REST operations cover the same commands with the same schemas', () => {
    const tools = mcpTools(registry.list());
    const doc = openApi(registry, { title: 'EpochWeave', version: '1' }) as {
      paths: Record<string, { post: { operationId: string; requestBody: { content: { 'application/json': { schema: unknown } } } } }>;
    };
    expect(tools.map((t) => t.name)).toEqual(Object.values(doc.paths).map((p) => p.post.operationId));
    const create = tools.find((t) => t.name === 'records_create');
    expect(create?.inputSchema).toEqual(doc.paths['/v1/commands/records.create']?.post.requestBody.content['application/json'].schema);
    expect(create?.inputSchema['required']).toEqual(['object', 'values']);
    expect(JSON.stringify(tools)).not.toContain('$schema');
  });

  it('MCP tools say which only read and which may delete, so that AI apps ask first', () => {
    const said = (name: string) => mcpTools(registry.list()).find((t) => t.name === name)?.annotations;
    expect(said('records_list')).toEqual({ readOnlyHint: true, destructiveHint: false });
    expect(said('records_create')).toEqual({ readOnlyHint: false, destructiveHint: false });
    expect(said('records_delete')).toEqual({ readOnlyHint: false, destructiveHint: true });
    expect(said('metadata_apply')).toEqual({ readOnlyHint: false, destructiveHint: true });
  });

  it('GraphQL types follow the metadata', () => {
    const customer: ObjectProps = { key: 'crm.customer', labelSingular: 'Customer', labelPlural: 'Customers' };
    const fields: FieldProps[] = [
      { object: 'crm.customer', key: 'name', type: 'text', label: 'Name', required: true },
      { object: 'crm.customer', key: 'credit', type: 'money', label: 'Credit' },
      { object: 'crm.customer', key: 'tags', type: 'multiSelect', label: 'Tags' },
    ];
    const [table] = desiredTables([customer], fields);
    if (!table) throw new Error('no table');
    const models = new Map<string, ObjectModel>([['crm.customer', { object: customer, fields, table }]]);
    const sdl = graphqlPlan(models).sdl;
    expect(sdl).toContain('type CrmCustomer {');
    expect(sdl).toContain('  name: String!');
    expect(sdl).toContain('  credit: Money');
    expect(sdl).toContain('  crmCustomerList(limit: Int, after: String): CrmCustomerPage!');
  });
});
