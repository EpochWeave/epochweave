import { describe, expect, it } from 'vitest';
import { moduleManifestSchema, type ModuleManifest } from '@ew/shared/contracts';
import { InstallPlanError, planInstall } from '../../src/domain/install-plan';
import { compareVersions } from '@ew/shared/contracts';
import { satisfies } from '../../src/domain/semver';

const m = (
  key: string,
  version: string,
  requires: Record<string, string> = {},
  tier: ModuleManifest['tier'] = 'official',
): ModuleManifest => moduleManifestSchema.parse({ key, name: key, version, tier, description: '', publisher: 'test', requires });

describe('semver', () => {
  it.each([
    ['1.2.3', '^1.0.0', true],
    ['2.0.0', '^1.0.0', false],
    ['0.2.5', '^0.2.0', true],
    ['0.3.0', '^0.2.0', false],
    ['1.2.9', '~1.2.0', true],
    ['1.3.0', '~1.2.0', false],
    ['1.0.0', '>=1.0.0 <2.0.0', true],
    ['1.0.0-beta', '>=1.0.0', false],
    ['3.1.4', '*', true],
    ['1.0.0', '1.0.0', true],
  ])('%s satisfies %s: %s', (v, r, ok) => {
    expect(satisfies(v, r)).toBe(ok);
  });

  it('orders pre-releases before releases', () => {
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBe(-1);
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
  });
});

describe('planInstall', () => {
  const registry = [
    m('core', '1.0.0', {}, 'system'),
    m('payroll', '1.0.0'),
    m('payroll', '1.4.0'),
    m('payroll', '2.0.0'),
    m('payroll-ke', '1.0.0', { payroll: '^1.0.0' }),
    m('ledger', '1.0.0'),
  ];

  it('pulls in requirements, picks the newest allowed version, and orders dependencies first', () => {
    const plan = planInstall(['payroll-ke'], registry);
    expect(plan.modules.map((x) => `${x.key}@${x.version}`)).toEqual(['core@1.0.0', 'payroll@1.4.0', 'payroll-ke@1.0.0']);
  });

  it('honours a range the workspace asks for', () => {
    expect(planInstall(['payroll@^2.0.0', 'ledger'], registry).modules.map((x) => `${x.key}@${x.version}`)).toEqual([
      'core@1.0.0',
      'ledger@1.0.0',
      'payroll@2.0.0',
    ]);
  });

  it('refuses ranges nothing meets', () => {
    expect(() => planInstall(['payroll@^2.0.0', 'payroll-ke'], registry)).toThrow(InstallPlanError);
  });

  it('refuses unknown modules, naming who needs them', () => {
    expect(() => planInstall(['ghost'], registry)).toThrow(/"ghost" \(needed by workspace\)/);
    expect(() => planInstall(['alpha'], [m('alpha', '1.0.0', { missing: '^1.0.0' })])).toThrow(/needed by alpha/);
  });

  it('refuses dependency cycles', () => {
    expect(() => planInstall(['alpha'], [m('alpha', '1.0.0', { beta: '*' }), m('beta', '1.0.0', { alpha: '*' })])).toThrow(
      /require each other/,
    );
  });
});
