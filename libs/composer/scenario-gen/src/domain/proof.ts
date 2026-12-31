import { keyOf, sameName, type Blueprint, type BlueprintObject, type BlueprintStep } from '@ew/composer/blueprint';
import { refusingRule } from './refusing-rule';

/** What the examples show: rules that refused, amounts that were checked, and refusals by no rule, such as a limit. */
interface Seen {
  readonly refused: Set<string>;
  readonly checked: Set<string>;
  readonly held: Set<string>;
}

/**
 * What a blueprint promises and none of its examples shows: a rule that never refuses anything, a worked-out
 * amount nobody checks, a limit that is never reached. A design can pass every example and still be wrong there.
 */
export function unproven(bp: Blueprint): string[] {
  const seen: Seen = { refused: new Set(), checked: new Set(), held: new Set() };
  for (const scenario of bp.scenarios) {
    const kinds = new Map<string, BlueprintObject>();
    for (const step of scenario.steps) {
      if (step.do === 'create' || step.do === 'cannotCreate') {
        const o = bp.objects.find((x) => sameName(x.name, step.object));
        if (o) kinds.set(step.as, o);
      }
      const o = kinds.get('record' in step ? step.record : step.as);
      if (o) note(bp, step, o, seen);
    }
  }
  return bp.objects.flatMap((o) => [
    ...(o.rules ?? [])
      .filter((r) => !seen.refused.has(at(o, r.name)))
      .map((r) => `${o.name}: no example shows the rule "${r.name}" refusing something ("because" names the rule)`),
    ...o.fields
      .filter((f) => f.calculated !== undefined && !seen.checked.has(at(o, f.name)))
      .map((f) => `${o.name}: no example checks what "${f.name}" is worked out to`),
    ...(o.limited !== undefined && seen.held.size === 0 ? [`${o.name}: no example shows more being refused than there is`] : []),
  ]);
}

const at = (o: BlueprintObject, name: string): string => `${keyOf(o.name)}/${keyOf(name)}`;

function note(bp: Blueprint, step: BlueprintStep, o: BlueprintObject, seen: Seen): void {
  if (step.do === 'check') seen.checked.add(at(o, step.field));
  else if (step.do === 'cannotCreate' || step.do === 'cannotMove' || step.do === 'cannotUpdate') {
    const found = step.because === undefined ? undefined : refusingRule(bp, o.name, step.because);
    if (found) seen.refused.add(at(found.owner, found.rule.name));
    else seen.held.add(o.name);
  }
}

const partsOf = (o: BlueprintObject): string[] => [
  o.name,
  o.plural,
  ...o.fields.flatMap((f) => [f.name, `${o.name}.${f.name}`]),
  ...(o.rules ?? []).flatMap((r) => [r.name, `${o.name}.${r.name}`]),
  ...(o.statusFlow
    ? [o.statusFlow.name, ...[...o.statusFlow.states, ...o.statusFlow.moves].flatMap((s) => [s.name, `${o.name}.${s.name}`])]
    : []),
  ...(o.limited !== undefined ? ['limited', `${o.name}.limited`] : []),
];

/** What the people asked for that the blueprint says it does, and does not show how. */
export function unmet(bp: Blueprint, known: readonly string[] = []): string[] {
  const names = [
    ...known,
    ...bp.objects.flatMap(partsOf),
    ...[...(bp.documents ?? []), ...(bp.reports ?? []), ...(bp.workflows ?? []), ...bp.scenarios].map((x) => x.name),
  ];
  return (bp.requirements ?? []).flatMap((r) => {
    if (r.by.length === 0 && r.missing === undefined) return [`"${r.need}": say what does it ("by"), or what is missing`];
    const gone = r.by.filter((name) => !names.some((n) => sameName(n, name)));
    return gone.map((name) => `"${r.need}" is said to be done by "${name}", which is not in the blueprint`);
  });
}

/**
 * Rules that look right and are not: one that compares a record with a total of the linked record in which it is
 * counted itself. It refuses later changes that are fine, and lets two people through who save at once.
 */
export function misplaced(bp: Blueprint): string[] {
  const objectNamed = (name: string | undefined): BlueprintObject | undefined =>
    bp.objects.find((o) => name !== undefined && (sameName(o.name, name) || sameName(o.plural, name)));
  const countsIn = (total: BlueprintObject, field: string, o: BlueprintObject, seen: readonly string[] = []): boolean => {
    const calculated = total.fields.find((f) => sameName(f.name, field))?.calculated;
    if (!calculated || seen.includes(field)) return false;
    if ((calculated.sums ?? []).some((s) => s.only === undefined && objectNamed(s.of) === o)) return true;
    return [...calculated.formula.matchAll(/\[([^\]]+)\]/g)].some((m) => countsIn(total, m[1] ?? '', o, [...seen, field]));
  };
  return bp.objects.flatMap((o) =>
    (o.rules ?? [])
      .filter((r) => r.move === undefined)
      .flatMap((r) =>
        r.conditions
          .flatMap((c) => [c.field, c.otherField])
          .flatMap((name) => {
            const [link = '', field, more] = name?.split('.') ?? [];
            const total =
              field === undefined || more !== undefined ? undefined : objectNamed(o.fields.find((f) => sameName(f.name, link))?.linksTo);
            if (!total || field === undefined || !countsIn(total, field, o)) return [];
            return [
              `${o.name}, rule "${r.name}": "${link}.${field}" already counts this ${o.name.toLowerCase()}. Put the rule on ${total.name} instead, about "${field}" itself (such as at least 0): the system then refuses any record that would break it, also when two people save at once`,
            ];
          }),
      ),
  );
}

const MOST_WORDS = 4;

/** Reports named with a sentence: the name has to fit the sidebar once somebody pins it. */
export function wordy(bp: Blueprint): string[] {
  return (bp.reports ?? [])
    .filter((r) => r.name.split(/\s+/).length > MOST_WORDS)
    .map((r) => `The report "${r.name}" needs a short name, one to three words, such as "Takings"`);
}

/** Fields copied once from the record they are part of: they stay as they were when that record changes. */
export function stale(bp: Blueprint): string[] {
  return bp.objects.flatMap((o) =>
    o.fields.flatMap((f) => {
      const [link = '', field = ''] = f.copiedFrom?.split('.') ?? [];
      if (o.fields.find((x) => sameName(x.name, link))?.partOf !== true) return [];
      return [
        `${o.name}: "${f.name}" is copied once and stays as it is when "${field}" of the ${link.toLowerCase()} changes. Use "${link}.${field}" itself in the formulas, rules and reports of ${o.name}, and leave the copy out`,
      ];
    }),
  );
}
