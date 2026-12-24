import type { Engine, ModelDefinition } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import { expressionModel, type EngineType } from '@ew/shared/contracts';
import type { Issue } from '../domain/report';

type El = Record<string, unknown>;
const records = (v: unknown): El[] => (Array.isArray(v) ? v.filter((x): x is El => typeof x === 'object' && x !== null) : []);

/**
 * A report's formulas type in the platform's formula language, over the measures before them, and
 * give a number or an amount (ADR 0024). Measures are numbers, except sums, averages, minimums and
 * maximums of money, which are amounts.
 */
export function reportFormulaIssues(engine: Engine, components: ReadonlyMap<string, ResolvedComponent>, c: ResolvedComponent): Issue[] {
  const out: Issue[] = [];
  const datasets = (typeof c.props['datasets'] === 'object' && c.props['datasets'] !== null ? c.props['datasets'] : {}) as Record<
    string,
    El
  >;
  for (const [dsId, ds] of Object.entries(datasets)) {
    if (ds['kind'] !== 'groups') continue;
    const object = typeof ds['object'] === 'string' ? ds['object'] : '';
    const scope: Record<string, EngineType> = {};
    for (const m of records(ds['measures'])) {
      const id = String(m['id']);
      const field = components.get(`field:${object}.${String(m['field'])}`);
      const money = field?.props['type'] === 'money' && ['sum', 'avg', 'min', 'max'].includes(String(m['op']));
      scope[id] = money ? 'money' : 'number';
    }
    for (const fm of records(ds['formulas'])) {
      const id = String(fm['id']);
      const where = `${c.id}: dataset "${dsId}", formula "${id}"`;
      const { model, output } = expressionModel(String(fm['formula']), scope);
      const r = engine.check(model as unknown as ModelDefinition);
      if (!r.valid) {
        out.push({
          severity: 'error',
          code: 'INVALID_PROPS',
          componentId: c.id,
          message: `${where}: ${r.diagnostics.map((d) => d.message).join('; ')}`,
        });
        continue;
      }
      const t = r.types?.[output] as EngineType | undefined;
      if (t !== 'number' && t !== 'money') {
        out.push({
          severity: 'error',
          code: 'INVALID_PROPS',
          componentId: c.id,
          message: `${where} must give a number or an amount, but gives ${JSON.stringify(t)}`,
        });
        continue;
      }
      scope[id] = t;
    }
  }
  return out;
}
