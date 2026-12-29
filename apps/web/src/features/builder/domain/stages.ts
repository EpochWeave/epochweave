import { checksModel, readChecks, type Check, type FieldProps, type FlowProps } from '@ew/shared/contracts';
import { changeProps, defineField, keyFromLabel, type ChangeOp } from '../../../shared/metadata/changes';
import { flowStates, type FieldInfo, type FlowInfo, type WorkspaceMeta } from '../../../shared/metadata/metadata';

/** A way out of a stage: the button people press, who may, and what must be so first. */
export interface Move {
  readonly event: string;
  readonly target: string;
  readonly label: string;
  /** Anybody who may edit the record when there are none. */
  readonly roles: readonly string[];
  readonly checks: readonly Check[];
  /** A condition that says more than the Builder shows; it is kept as it is. */
  readonly guard?: string;
}

export interface Stage {
  readonly key: string;
  readonly label: string;
  readonly color?: string;
  readonly lock: boolean;
  readonly moves: readonly Move[];
}

/** The colours a stage can have, by what they say. */
export const STAGE_COLOURS = [
  { value: 'gray', label: 'Grey, nothing special' },
  { value: 'blue', label: 'Blue, under way' },
  { value: 'amber', label: 'Amber, needs a look' },
  { value: 'green', label: 'Green, good' },
  { value: 'red', label: 'Red, stopped' },
] as const;

const fieldsOf = (meta: WorkspaceMeta, object: string): FieldProps[] => meta.allFields(object).map((f) => f.props);

const START: readonly Stage[] = [
  { key: 'new', label: 'New', color: 'gray', lock: false, moves: [move('inProgress', 'Start')] },
  { key: 'inProgress', label: 'In progress', color: 'blue', lock: false, moves: [move('done', 'Finish')] },
  { key: 'done', label: 'Done', color: 'green', lock: false, moves: [] },
];

function move(target: string, label: string): Move {
  return { event: `to${target.charAt(0).toUpperCase()}${target.slice(1)}`, target, label, roles: [], checks: [] };
}

export function readStages(meta: WorkspaceMeta, flow: FlowInfo | undefined): Stage[] {
  if (!flow) return [...START];
  const { object } = flow.props;
  return flowStates(flow).map(({ key, label, color }) => {
    const st = flow.props.states[key];
    return {
      key,
      label,
      ...(color !== undefined ? { color } : {}),
      lock: st?.lock === true,
      moves: Object.entries(st?.on ?? {}).map(([event, t]) => {
        const checks = t.guard === undefined ? [] : readChecks(meta.component(t.guard)?.props, fieldsOf(meta, object));
        return {
          event,
          target: t.target,
          label: t.label ?? '',
          roles: t.roles ?? [],
          checks: checks ?? [],
          ...(t.guard !== undefined && checks === undefined ? { guard: t.guard } : {}),
        };
      }),
    };
  });
}

/** A key no other stage has. */
export function stageKey(stages: readonly Stage[], label: string): string {
  const base = keyFromLabel(label) || 'stage';
  let key = base;
  for (let n = 2; stages.some((s) => s.key === key); n += 1) key = `${base.slice(0, 37)}${String(n)}`;
  return key;
}

/** One more stage before the ones where records end, reached from the stage in front of it. */
export function addStage(stages: readonly Stage[], label: string): Stage[] {
  const key = stageKey(stages, label);
  const firstEnd = stages.findIndex((s) => s.moves.length === 0);
  const at = firstEnd <= 0 ? stages.length : firstEnd;
  const next = stages[at]?.key;
  const made: Stage = { key, label, color: 'blue', lock: false, moves: next !== undefined ? [move(next, '')] : [] };
  const before = stages.slice(0, at).map((s, n) => (n === at - 1 ? { ...s, moves: [...s.moves, move(key, '')] } : s));
  return [...before, made, ...stages.slice(at)];
}

export function removeStage(stages: readonly Stage[], key: string): Stage[] {
  return stages.filter((s) => s.key !== key).map((s) => ({ ...s, moves: s.moves.filter((m) => m.target !== key) }));
}

/** Where a stage can still move: every other stage, and each once. */
export const nextFor = (stages: readonly Stage[], s: Stage): Stage[] =>
  stages.filter((x) => x.key !== s.key && !s.moves.some((m) => m.target === x.key));

export function addMove(s: Stage, target: string): Stage {
  const made = move(target, '');
  const taken = s.moves.some((m) => m.event === made.event);
  return { ...s, moves: [...s.moves, taken ? { ...made, event: `${made.event}2` } : made] };
}

/** Stages nobody can get to from the first one. */
export function unreachable(stages: readonly Stage[]): string[] {
  const reached = new Set<string>();
  const queue = stages.slice(0, 1).map((s) => s.key);
  for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
    if (reached.has(k)) continue;
    reached.add(k);
    queue.push(...(stages.find((s) => s.key === k)?.moves ?? []).map((m) => m.target));
  }
  return stages.filter((s) => !reached.has(s.key)).map((s) => s.label);
}

/** The changes that save the stages: the field they are kept in, the conditions, and the flow itself. */
export function saveStages(
  meta: WorkspaceMeta,
  object: string,
  stages: readonly Stage[],
  was: { readonly flow: FlowInfo | undefined; readonly field: FieldInfo | undefined },
): ChangeOp[] {
  const { flow, field } = was;
  const key = flow?.props.field ?? field?.props.key ?? freeStageField(meta, object);
  const one = meta.object(object)?.props.labelSingular ?? 'Record';
  const options = stages.map((s) => ({ id: s.key, label: s.label, ...(s.color !== undefined ? { color: s.color } : {}) }));
  const kept = new Set<string>();
  const models: ChangeOp[] = [];
  const states: FlowProps['states'] = Object.fromEntries(
    stages.map((s) => [
      s.key,
      {
        label: s.label,
        ...(s.color !== undefined ? { color: s.color } : {}),
        ...(s.lock ? { lock: true } : {}),
        ...(s.moves.length === 0
          ? { type: 'final' as const }
          : {
              on: Object.fromEntries(
                s.moves.map((m) => {
                  const own = `model:${object}.${key}.${s.key}.${m.event}`;
                  if (m.checks.length > 0) {
                    kept.add(own);
                    const to = stages.find((x) => x.key === m.target)?.label ?? m.target;
                    const props = checksModel(
                      m.checks,
                      { object, name: `${one}: ${s.label} to ${to}`, on: 'transition' },
                      fieldsOf(meta, object),
                    );
                    models.push({ op: 'upsertEntry', entry: { op: 'define', id: own, type: 'model', props: { ...props } } });
                  }
                  const guard = m.checks.length > 0 ? own : m.guard;
                  return [
                    m.event,
                    {
                      target: m.target,
                      ...(m.label.trim() !== '' ? { label: m.label.trim() } : {}),
                      ...(guard !== undefined ? { guard } : {}),
                      ...(m.roles.length > 0 ? { roles: [...m.roles] } : {}),
                    },
                  ];
                }),
              ),
            }),
      },
    ]),
  );
  const initial = stages[0]?.key ?? '';
  // Conditions that were taken off go with the change; nothing else uses them.
  const gone = meta.resolved.tenantEntries
    .filter((e) => e.id.startsWith(`model:${object}.${key}.`) && !kept.has(e.id))
    .map((e): ChangeOp => ({ op: 'removeEntry', id: e.id }));
  const fieldOps: ChangeOp[] = !field
    ? [defineField(object, { key, type: 'status', label: 'Stage', options })]
    : field.definedBy === 'tenant'
      ? [changeProps(meta, field, { options })]
      : [];
  const flowOp: ChangeOp = flow
    ? changeProps(meta, flow, { states, initial })
    : {
        op: 'upsertEntry',
        entry: { op: 'define', id: `flow:${object}.${key}`, type: 'flow', props: { object, field: key, name: one, initial, states } },
      };
  return [...fieldOps, ...models, flowOp, ...gone];
}

function freeStageField(meta: WorkspaceMeta, object: string): string {
  const taken = meta.allFields(object).map((f) => f.props.key);
  return ['stage', 'status', 'recordStage'].find((k) => !taken.includes(k)) ?? 'stageOfRecord';
}
