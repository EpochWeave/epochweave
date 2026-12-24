import { describe, expect, it } from 'vitest';
import { diffTuples, grantTuples, grantsSchema } from '../../src';

const T = '00000000-0000-7000-8000-000000000001';

describe('grants as relationships', () => {
  it('turns grants into relationships on the workspace ("*") or one object', () => {
    const g = grantsSchema.parse({
      capabilities: ['manageRoles'],
      objects: { '*': { read: 'own' }, 'custom.deal': { read: 'all', create: true, update: 'own' } },
    });
    expect(grantTuples(T, 'sales', g).map((t) => `${t.relation} ${t.object}`)).toEqual([
      `role_manager workspace:${T}`,
      `own_reader workspace:${T}`,
      `reader object:${T}/custom.deal`,
      `creator object:${T}/custom.deal`,
      `own_editor object:${T}/custom.deal`,
    ]);
  });

  it('diffs relationship sets', () => {
    const a = grantTuples(T, 'r', grantsSchema.parse({ objects: { '*': { read: 'all', create: true } } }));
    const b = grantTuples(T, 'r', grantsSchema.parse({ objects: { '*': { read: 'all', delete: 'own' } } }));
    const d = diffTuples(a, b);
    expect(d.writes.map((t) => t.relation)).toEqual(['own_deleter']);
    expect(d.deletes.map((t) => t.relation)).toEqual(['creator']);
  });

  it('refuses unknown grant keys and bad object keys', () => {
    expect(grantsSchema.safeParse({ objects: { '*': { approve: true } } }).success).toBe(false);
    expect(grantsSchema.safeParse({ objects: { 'Not A Key': { read: 'all' } } }).success).toBe(false);
  });
});
