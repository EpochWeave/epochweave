import { blueprintSchema, type Blueprint, type BlueprintChanges } from './blueprint';
import { sameName } from './keys';

type Part = NonNullable<BlueprintChanges['remove']>[number]['what'];

/** A blueprint with some of its parts new, changed or gone, and every other part as it was. Nothing when that is no blueprint. */
export function changeBlueprint(bp: Blueprint, changes: BlueprintChanges): Blueprint | undefined {
  const merged = <T>(part: Part | undefined, was: readonly T[] = [], now: readonly T[] = [], nameOf: (x: T) => string): T[] => {
    const gone = (x: T): boolean => (changes.remove ?? []).some((r) => r.what === part && sameName(r.name, nameOf(x)));
    const kept = was.filter((x) => !gone(x)).map((x) => now.find((n) => sameName(nameOf(n), nameOf(x))) ?? x);
    return [...kept, ...now.filter((n) => !kept.includes(n))];
  };
  const named = (x: { readonly name: string }): string => x.name;
  const some = <T>(key: string, list: readonly T[]): Record<string, readonly T[]> => (list.length > 0 ? { [key]: list } : {});
  return blueprintSchema.safeParse({
    summary: changes.summary ?? bp.summary,
    ...some(
      'requirements',
      merged(undefined, bp.requirements, changes.requirements, (r) => r.need),
    ),
    objects: merged('object', bp.objects, changes.objects, named),
    ...some('documents', merged('document', bp.documents, changes.documents, named)),
    ...some('reports', merged('report', bp.reports, changes.reports, named)),
    ...some('workflows', merged('workflow', bp.workflows, changes.workflows, named)),
    scenarios: merged('scenario', bp.scenarios, changes.scenarios, named),
  }).data;
}
