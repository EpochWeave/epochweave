import { Button, Input, OptionSelect } from '@ew/ui/components';
import {
  countsField,
  RULE_ACTIONS,
  sendWords,
  type FieldProps,
  type InterfaceManifest,
  type InterfaceRule,
  type RuleDo,
  type RuleEvent,
  type RuleOp,
} from '@ew/shared/contracts';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import type { Draft } from './domain/matching';

const DOES: Record<RuleDo, string> = {
  hide: 'hide it',
  label: 'put a label on it',
  stop: 'stop and say',
  off: 'take off, in %',
  add: 'add a charge of',
  set: 'change its',
  reduce: 'take what was sold off its',
};
const OPS: Record<RuleOp, string> = { is: 'is', isnt: 'is not', min: 'is at least', less: 'is less than' };
const ALWAYS = '~always';
const NUMERIC = new Set(['integer', 'decimal', 'money']);
const COMPARED = new Set(['text', 'integer', 'decimal', 'money', 'boolean', 'select', 'status']);

/** What a rule can look at: a field, or something about the order or an answer. */
interface Subject {
  readonly key: string;
  readonly label: string;
  readonly number: boolean;
  readonly choices?: readonly { readonly value: string; readonly label: string }[];
}

function subjectsFor(on: RuleEvent, fields: readonly FieldProps[], m: InterfaceManifest, d: Draft): Subject[] {
  const own = fields.flatMap<Subject>((f) =>
    COMPARED.has(f.type)
      ? [
          {
            key: f.key,
            label: f.label,
            number: NUMERIC.has(f.type),
            ...(f.options ? { choices: f.options.map((o) => ({ value: o.id, label: o.label })) } : {}),
            ...(f.type === 'boolean'
              ? {
                  choices: [
                    { value: 'true', label: 'Yes' },
                    { value: 'false', label: 'No' },
                  ],
                }
              : {}),
          },
        ]
      : [],
  );
  if (on === 'shown') return own;
  const order: Subject[] = m.sends?.order ? [{ key: '~quantity', label: 'Quantity of one item', number: true }] : [];
  if (on === 'added') return [...order, ...own];
  const answers = Object.entries(m.sends?.fields ?? {}).flatMap<Subject>(([k, f]) =>
    f.type === 'choice'
      ? [{ key: `~${k}`, label: f.label, number: false, choices: sendWords(m, d, k).map((w) => ({ value: w, label: w })) }]
      : [],
  );
  const total: Subject[] = m.sends?.order ? [{ key: '~total', label: 'Order total', number: true }] : [];
  return [...(on === 'total' ? order : []), ...total, ...answers, ...own];
}

/** When something happens, if a value fits, then do something: the workspace's own logic for this screen. */
export function Rules({
  manifest: m,
  draft,
  onChange,
}: {
  manifest: InterfaceManifest;
  draft: Draft;
  onChange: (d: Draft) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const fields = draft.object !== undefined ? meta.fields(draft.object).map((f) => f.props) : [];
  const saved = draft.saves ? meta.object(draft.saves.object)?.props.labelPlural : undefined;
  const put = (id: string, next: InterfaceRule | undefined): void => {
    onChange({ ...draft, rules: draft.rules.flatMap((r) => (r.id !== id ? [r] : next ? [next] : [])) });
  };
  /** An action with what it needs to be complete, so a new rule never starts out broken where that can be helped. */
  const act = (r: Pick<InterfaceRule, 'id' | 'on' | 'if'>, does: RuleDo): InterfaceRule => {
    const { takes, field } = RULE_ACTIONS[does];
    const may = fields.filter((f) => field?.includes(f.type));
    const counts = countsField(m, draft);
    const on = field ? (may.find((f) => f.key === counts) ?? may[0]) : undefined;
    return {
      id: r.id,
      on: r.on,
      ...(r.if ? { if: r.if } : {}),
      do: does,
      ...(takes ? { with: takes === 'choice' ? (on?.options?.[0]?.id ?? '') : '' } : {}),
      ...(field ? { field: on?.key ?? '' } : {}),
    };
  };
  return (
    <div className="flex flex-col gap-7">
      {(Object.entries(m.rules?.when ?? {}) as [RuleEvent, string][]).map(([on, title]) => {
        const actions = (Object.keys(DOES) as RuleDo[]).filter(
          (d) => RULE_ACTIONS[d].on.includes(on) && (!RULE_ACTIONS[d].field || fields.some((f) => RULE_ACTIONS[d].field?.includes(f.type))),
        );
        const subjects = subjectsFor(on, fields, m, draft);
        return (
          <section key={on} aria-label={`When ${title}`}>
            <h3 className="font-semibold">When {title}</h3>
            {on === 'sent' ? (
              <p className="mt-1 text-ink-muted">
                {saved !== undefined
                  ? `It is saved in ${saved}. To send a message or do more, make a workflow that starts when a record is made there.`
                  : 'Choose under Data where it is saved.'}
              </p>
            ) : null}
            <div className="mt-2.5 flex flex-col gap-3">
              {draft.rules
                .filter((r) => r.on === on)
                .map((r) => (
                  <Rule
                    key={r.id}
                    r={r}
                    subjects={subjects}
                    actions={actions}
                    fields={fields}
                    onAct={(does) => {
                      put(r.id, act(r, does));
                    }}
                    onPut={(next) => {
                      put(r.id, next);
                    }}
                  />
                ))}
              {actions[0] !== undefined ? (
                <Button
                  variant="outline"
                  className="self-start"
                  onClick={() => {
                    if (actions[0])
                      onChange({ ...draft, rules: [...draft.rules, act({ id: crypto.randomUUID().slice(0, 8), on }, actions[0])] });
                  }}
                >
                  <Plus aria-hidden />
                  Add a rule
                </Button>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Rule({
  r,
  subjects,
  actions,
  fields,
  onAct,
  onPut,
}: {
  r: InterfaceRule;
  subjects: readonly Subject[];
  actions: readonly RuleDo[];
  fields: readonly FieldProps[];
  onAct: (does: RuleDo) => void;
  onPut: (r: InterfaceRule | undefined) => void;
}): ReactElement {
  const { if: about, ...always } = r;
  const subject = subjects.find((s) => s.key === about?.field);
  const { takes, field: kinds } = RULE_ACTIONS[r.do];
  const changed = fields.find((f) => f.key === r.field);
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sunken p-3">
      <div className="flex items-center gap-2">
        <span className="w-9 shrink-0 text-ink-muted">If</span>
        <OptionSelect
          aria-label="If"
          className="min-w-0 flex-1 bg-paper"
          value={about?.field ?? ALWAYS}
          options={[{ value: ALWAYS, label: 'Always' }, ...subjects.map((s) => ({ value: s.key, label: s.label }))]}
          onValueChange={(k) => {
            const s = subjects.find((x) => x.key === k);
            onPut(
              s
                ? { ...always, if: { field: s.key, op: s.number ? 'min' : 'is', value: s.number ? '1' : (s.choices?.[0]?.value ?? '') } }
                : always,
            );
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Remove this rule"
          onClick={() => {
            onPut(undefined);
          }}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      {about && subject ? (
        <div className="flex gap-2 pl-11">
          <OptionSelect
            aria-label="Compared"
            className="w-32 shrink-0 bg-paper"
            value={about.op}
            options={(subject.number ? (['min', 'less', 'is'] as const) : (['is', 'isnt'] as const)).map((o) => ({
              value: o,
              label: OPS[o],
            }))}
            onValueChange={(o) => {
              const op = (Object.keys(OPS) as RuleOp[]).find((x) => x === o);
              if (op) onPut({ ...r, if: { ...about, op } });
            }}
          />
          {subject.choices ? (
            <OptionSelect
              aria-label="Value"
              className="min-w-0 flex-1 bg-paper"
              value={about.value}
              options={subject.choices}
              onValueChange={(value) => {
                onPut({ ...r, if: { ...about, value } });
              }}
            />
          ) : (
            <Input
              aria-label="Value"
              className="min-w-0 flex-1 bg-paper"
              inputMode={subject.number ? 'decimal' : 'text'}
              value={about.value}
              onChange={(e) => {
                onPut({ ...r, if: { ...about, value: e.target.value } });
              }}
            />
          )}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <span className="w-9 shrink-0 text-ink-muted">Then</span>
        <OptionSelect
          aria-label="Then"
          className="min-w-0 flex-1 bg-paper"
          value={r.do}
          options={actions.map((d) => ({ value: d, label: DOES[d] }))}
          onValueChange={(v) => {
            const does = actions.find((d) => d === v);
            if (does) onAct(does);
          }}
        />
      </div>
      {kinds ? (
        <OptionSelect
          aria-label="Field to change"
          className="ml-11 w-auto bg-paper"
          value={r.field}
          options={fields.filter((f) => kinds.includes(f.type)).map((f) => ({ value: f.key, label: f.label.toLowerCase() }))}
          onValueChange={(key) => {
            const f = fields.find((x) => x.key === key);
            onPut({ ...r, field: key, ...(takes === 'choice' ? { with: f?.options?.[0]?.id ?? '' } : {}) });
          }}
        />
      ) : null}
      {takes === 'choice' ? (
        <div className="flex items-center gap-2 pl-11">
          <span className="text-ink-muted">to</span>
          <OptionSelect
            aria-label="New value"
            className="min-w-0 flex-1 bg-paper"
            value={r.with}
            options={(changed?.options ?? []).map((o) => ({ value: o.id, label: o.label }))}
            onValueChange={(v) => {
              onPut({ ...r, with: v });
            }}
          />
        </div>
      ) : takes ? (
        <Input
          aria-label={DOES[r.do]}
          className="ml-11 w-auto bg-paper"
          inputMode={takes === 'words' ? 'text' : 'decimal'}
          value={r.with ?? ''}
          maxLength={200}
          onChange={(e) => {
            onPut({ ...r, with: e.target.value });
          }}
        />
      ) : null}
    </div>
  );
}
